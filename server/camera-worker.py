"""JSON-lines worker for ChArUco calibration and two-view SpinePose reconstruction."""
import base64
import contextlib
import json
import sys
from functools import lru_cache

import cv2
import numpy as np
import camera_geometry as geometry

estimator = None
lifting_estimator = None
SPINE = ['hip', 'spine_01', 'spine_02', 'spine_03', 'spine_04', 'spine_05',
         'neck', 'neck_02', 'neck_03']
BODY = [f'{side}_{part}' for side in ('left', 'right')
        for part in ('shoulder', 'elbow', 'wrist', 'hip', 'knee', 'ankle', 'heel')]
SIDE_CHAINS = [SPINE]
for side in ('left', 'right'):
    SIDE_CHAINS.extend([
        ['neck', *(f'{side}_{part}' for part in ('shoulder', 'elbow', 'wrist'))],
        ['hip', *(f'{side}_{part}' for part in ('hip', 'knee', 'ankle', 'heel', 'foot_front'))],
    ])
SIDE_NEIGHBORS = {}
for chain in SIDE_CHAINS:
    for first, second in zip(chain, chain[1:]):
        SIDE_NEIGHBORS.setdefault(first, set()).add(second)
        SIDE_NEIGHBORS.setdefault(second, set()).add(first)


def board():
    return cv2.aruco.CharucoBoard((5, 7), 0.03, 0.022,
                                 cv2.aruco.getPredefinedDictionary(cv2.aruco.DICT_4X4_50))


def decode(data):
    raw = base64.b64decode(data.split(',')[-1], validate=True)
    image = cv2.imdecode(np.frombuffer(raw, np.uint8), cv2.IMREAD_COLOR)
    if image is None or max(image.shape[:2]) > 2000:
        raise ValueError('Непідтримуваний кадр. Максимальна сторона — 2000 пікселів.')
    return image


def corners(image):
    detector = cv2.aruco.CharucoDetector(board())
    xy, ids, _, _ = detector.detectBoard(image)
    if ids is None or len(ids) < 8:
        raise ValueError('Дошку видно недостатньо чітко. Покажіть щонайменше 8 кутів обом камерам.')
    return {int(i): p.tolist() for i, p in zip(ids.flatten(), xy.reshape(-1, 2))}


def calibration(samples):
    if not 12 <= len(samples) <= 40:
        raise ValueError('Потрібно від 12 до 40 різних положень дошки.')
    sizes = samples[0]['sizes']
    objects, views = [], [[], []]
    template = board().getChessboardCorners()
    for sample in samples:
        if sample['sizes'] != sizes:
            raise ValueError('Роздільність камер змінилася. Зберіть калібрування знову.')
        first, second = sample['corners']
        shared = sorted(set(first) & set(second), key=int)
        if len(shared) < 8 or any(not 0 <= int(i) < len(template) for i in shared):
            raise ValueError('Недостатньо спільних кутів дошки.')
        objects.append(np.float32([template[int(i)] for i in shared]))
        for index, points in enumerate((first, second)):
            views[index].append(np.float32([points[i] for i in shared]))
    matrices, distortion, errors = [], [], []
    for index in range(2):
        rms, matrix, dist, _, _ = cv2.calibrateCamera(objects, views[index], tuple(sizes[index]), None, None)
        matrices.append(matrix)
        distortion.append(dist)
        errors.append(float(rms))
    rms, k1, d1, k2, d2, rotation, translation, _, _ = cv2.stereoCalibrate(
        objects, *views, matrices[0], distortion[0], matrices[1], distortion[1],
        tuple(sizes[0]), flags=cv2.CALIB_FIX_INTRINSIC)
    if not np.isfinite(rms) or rms > 3 or np.linalg.norm(translation) < 0.05:
        raise ValueError(f'Калібрування нестабільне (RMS {rms:.2f} px). Змініть нахили дошки, перевірте синхронізацію.')
    return dict(version=1, board='charuco-5x7-30mm-22mm-4x4_50', sizes=sizes,
                K=[k1.tolist(), k2.tolist()], D=[d1.tolist(), d2.tolist()],
                R=rotation.tolist(), T=translation.tolist(), rms=float(rms), cameraRms=errors)


def validate_calibration(value, sizes=None):
    legacy = value.get('version') == 1 and value.get('board') == 'charuco-5x7-30mm-22mm-4x4_50'
    human = value.get('version') == 2 and value.get('method') == 'human-keypoints'
    if not (legacy or human):
        raise ValueError('Невідомий формат калібрування.')
    if len(value.get('sizes', [])) != 2 or len(value.get('K', [])) != 2 or len(value.get('D', [])) != 2:
        raise ValueError('Потрібні параметри обох камер.')
    for size, matrix, distortion in zip(value['sizes'], value['K'], value['D']):
        geometry.validate_intrinsics(dict(size=size, K=matrix, D=distortion))
    if sizes is not None and sizes != value['sizes']:
        raise ValueError('Роздільність кадрів відрізняється від калібрування. Калібруйте ці джерела заново.')
    k = np.asarray(value['K'], dtype=float)
    d = [np.asarray(item, dtype=float) for item in value['D']]
    r = np.asarray(value['R'], dtype=float)
    t = np.asarray(value['T'], dtype=float).reshape(3, 1)
    if k.shape != (2, 3, 3) or r.shape != (3, 3) or len(d) != 2:
        raise ValueError('Некоректні матриці калібрування.')
    if not all(np.isfinite(a).all() for a in [k, r, t, *d]):
        raise ValueError('Некоректні числа в калібруванні.')
    if any(a.size not in (4, 5, 8, 12, 14) for a in d) or np.any(k[:, (0, 1), (0, 1)] <= 0):
        raise ValueError('Некоректні параметри камер.')
    if not np.allclose(r.T @ r, np.eye(3), atol=0.01) or np.linalg.det(r) < 0.99:
        raise ValueError('Некоректне обертання камер.')
    if np.linalg.norm(t) < 0.05:
        raise ValueError('Недостатня відстань між камерами.')
    if human:
        geometry.finite_number(value.get('rms'), 0, 5, 'Некоректна похибка калібрування.')
        baseline = geometry.finite_number(value.get('baseline'), .1, 15, 'Некоректна відстань між камерами.')
        if not np.isclose(np.linalg.norm(t), baseline, rtol=.001):
            raise ValueError('Масштаб зміщення не відповідає виміряній відстані.')
        verification = value.get('verification', {})
        if not isinstance(verification, dict):
            raise ValueError('Некоректний звіт перевірки.')
        if verification.get('passed'):
            for field, low, high in [('rms', 0, 4), ('validRatio', .8, 1), ('boneVariation', 0, .15), ('scaleError', 0, .15), ('poseCount', 4, 40)]:
                geometry.finite_number(verification.get(field), low, high, 'Звіт не відповідає порогам незалежної перевірки.')
    return k, d, r, t


@lru_cache(maxsize=1)
def point_indices():
    from spinepose.metainfo import metainfo
    indices = {item['name']: index for index, item in metainfo['keypoint_info'].items()}
    names = {name: name for name in SPINE + BODY}
    names.update({f'{side}_foot_front': f'{side}_big_toe' for side in ('left', 'right')})
    return {name: indices[source] for name, source in names.items()}


def visible_points(xy, confidence, indices, image_shape, threshold, side_view=False):
    valid = {name for name, i in indices.items()
             if confidence[i] >= threshold and np.isfinite(xy[i]).all()}
    if not side_view:
        return valid
    height, width = image_shape[:2]
    in_frame = {name for name, i in indices.items() if 0 <= xy[i, 0] < width and 0 <= xy[i, 1] < height}
    anchors = valid & in_frame
    valid = anchors.copy()
    spine_anchors = [i for i, name in enumerate(SPINE) if name in anchors]
    for start, end in zip(spine_anchors, spine_anchors[1:]):
        gap = SPINE[start + 1:end]
        if not 1 <= len(gap) <= 4 or not all(name in in_frame and confidence[indices[name]] >= .24 for name in gap):
            continue
        chain = xy[[indices[name] for name in SPINE[start:end + 1]]]
        axis = chain[-1] - chain[0]
        span = np.linalg.norm(axis)
        segments = np.diff(chain, axis=0)
        length = np.linalg.norm(segments, axis=1).sum()
        if span > 1e-6 and length <= 1.6 * span and np.all(segments @ axis >= 0):
            valid.update(gap)
    for name, i in indices.items():
        if name in valid or name not in in_frame or not (anchors & SIDE_NEIGHBORS.get(name, set())):
            continue
        side_threshold = .28 if name in SPINE else .31
        if confidence[i] >= side_threshold:
            valid.add(name)
    return valid


def detections(image, lifting=False, confidence_threshold=0.35, side_view=False, evidence=None):
    global estimator, lifting_estimator
    from spinepose import SpinePoseEstimator
    active = lifting_estimator if lifting else estimator
    if active is None:
        active = SpinePoseEstimator(model_version='v2', mode='small', detector='yolox',
                                    enable_lifting=lifting, estimate_metric_scale=False,
                                    hardware_acceleration=False)
        if lifting:
            lifting_estimator = active
        else:
            estimator = active
    boxes = active.detect(image)
    if evidence is not None:
        height, width = image.shape[:2]
        region = image
        if len(boxes) == 1:
            x1, y1, x2, y2 = map(int, boxes[0][:4])
            subject = image[max(0,y1):min(height,y2), max(0,x1):min(width,x2)]
            if subject.size:
                region = subject
        grey = cv2.cvtColor(region[::4, ::4], cv2.COLOR_BGR2GRAY)
        evidence.update(size=[width,height], light=float(np.mean(grey)), joints={})
    if len(boxes) != 1:
        return {}, {}
    result_data = active.estimate(image, boxes)
    xy, confidence = result_data[:2]
    if not len(xy):
        return {}, {}
    lifted = result_data[2] if lifting else None
    result, result_3d = {}, {}
    indices = point_indices()
    visible = visible_points(xy[0], confidence[0], indices, image.shape, confidence_threshold, side_view)
    for name, i in indices.items():
        if evidence is not None and np.isfinite(confidence[0,i]):
            position = xy[0,i].tolist() if np.isfinite(xy[0,i]).all() else [None,None]
            evidence['joints'][name] = [*position,float(confidence[0,i])]
        if name in visible:
            result[name] = xy[0, i].tolist()
            if lifted is not None and lifted.shape == (len(xy),xy.shape[1],3) and np.isfinite(lifted[0,i]).all():
                result_3d[name] = lifted[0,i].tolist()
    return result, result_3d


def pose(image):
    return detections(image)[0]


def triangulate(first, second, config, sizes):
    k, d, r, t = validate_calibration(config, sizes)
    names = sorted(first.keys() & second.keys())
    if not names:
        return {}
    pixels = [np.float64([points[n] for n in names]) for points in (first, second)]
    normalized = [cv2.undistortPoints(p.reshape(-1, 1, 2), matrix, dist).reshape(-1, 2)
                  for p, matrix, dist in zip(pixels, k, d)]
    homogeneous = cv2.triangulatePoints(np.eye(3, 4), np.hstack((r, t)), *[p.T for p in normalized])
    valid = np.abs(homogeneous[3]) > 1e-9
    xyz = np.zeros((len(names), 3))
    xyz[valid] = (homogeneous[:3, valid] / homogeneous[3, valid]).T
    other = (r @ xyz.T + t).T
    projected1 = cv2.projectPoints(xyz, np.zeros(3), np.zeros(3), k[0], d[0])[0].reshape(-1, 2)
    projected2 = cv2.projectPoints(xyz, cv2.Rodrigues(r)[0], t, k[1], d[1])[0].reshape(-1, 2)
    error = np.maximum(np.linalg.norm(projected1 - pixels[0], axis=1),
                       np.linalg.norm(projected2 - pixels[1], axis=1))
    valid &= (xyz[:, 2] > 0) & (other[:, 2] > 0) & (error < 8) & np.isfinite(xyz).all(axis=1)
    valid &= np.linalg.norm(xyz, axis=1) < 30
    return {name: point.tolist() for name, point, good in zip(names, xyz, valid) if good}


def handle(request):
    operation = request['operation']
    if operation == 'board':
        ok, png = cv2.imencode('.png', board().generateImage((1500, 2100), marginSize=0))
        return {'image': 'data:image/png;base64,' + base64.b64encode(png).decode()}
    if operation == 'calibrate':
        return {'calibration': calibration(request['samples'])}
    if operation == 'validate':
        validate_calibration(request['calibration'])
        return {'valid': True}
    if operation == 'validate_intrinsics':
        return {'profile': geometry.validate_intrinsics(request['profile'])}
    if operation == 'intrinsic_calibrate':
        return {'profile': geometry.calibrate_intrinsics(request['samples'], board())}
    if operation == 'human_calibrate':
        return {'calibration': geometry.human_calibration(
            request['samples'], request['profiles'], request.get('baseline'), request.get('expectedAngle', 90))}
    if operation == 'verify_calibration':
        config = request['calibration']
        validate_calibration(config)
        checked = geometry.verify_samples(request['samples'], config, request.get('measurement'))
        config = {**config, 'verification': checked['report'],
                  'verificationKeys': [geometry.sample_key(sample) for sample in request['samples']]}
        return {**checked, 'calibration': config}
    images = [decode(data) for data in request['frames']]
    if not 1 <= len(images) <= 2:
        raise ValueError('Потрібні один або два кадри.')
    sizes = [[im.shape[1], im.shape[0]] for im in images]
    if operation == 'intrinsic_capture':
        if len(images) != 1:
            raise ValueError('Для профілю виберіть одну камеру.')
        found = corners(images[0])
        return {'sample': {'size': sizes[0], 'corners': found}, 'corners': [found]}
    if operation in ('human_capture', 'verify_capture', 'preflight'):
        if len(images) != 2:
            raise ValueError('Потрібні обидва ракурси людини.')
        poses = [detections(image, confidence_threshold=.6)[0] for image in images]
        shared = set(poses[0]) & set(poses[1]) & set(geometry.ANCHORS)
        if len(shared) < 8:
            raise ValueError('Замало надійних спільних суглобів. Потрібна одна людина та щонайменше 8 суглобів у двох ракурсах.')
        sample = {'sizes': sizes, 'poses': poses}
        if request.get('bindings') is not None:
            sample['bindings'] = request['bindings']
        result = {'sample': sample, 'poses': poses, 'sizes': sizes}
        if operation != 'human_capture':
            validate_calibration(request['calibration'], sizes)
            result.update(geometry.verify_samples([sample], request['calibration'], quick=True))
        return result
    if operation == 'capture':
        if len(images) != 2:
            raise ValueError('Для калібрування потрібні обидва ракурси.')
        return {'sample': {'sizes': sizes, 'corners': [corners(im) for im in images]}}
    if operation != 'pose':
        raise ValueError('Невідома операція.')
    evidence = [{} for _ in images] if request.get('frameEvidence') is True else [None for _ in images]
    side_view = len(images) == 1 and request.get('profile') == 'live-side'
    poses = [detections(image,side_view=side_view,evidence=sample)[0] for image,sample in zip(images,evidence)]
    xyz = triangulate(*poses, request['calibration'], sizes) if len(poses) == 2 and request.get('calibration') else {}
    return {'poses': poses, 'points3d': xyz, 'sizes': sizes, 'spine': SPINE,
            **({'frameEvidence':evidence} if request.get('frameEvidence') is True else {})}


if __name__ == '__main__':
    for line in sys.stdin:
        try:
            with contextlib.redirect_stdout(sys.stderr):
                response = handle(json.loads(line))
            print(json.dumps({'ok': True, **response}, allow_nan=False), flush=True)
        except Exception as error:
            print(json.dumps({'ok': False, 'message': str(error)}, ensure_ascii=True), flush=True)

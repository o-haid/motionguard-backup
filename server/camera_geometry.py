"""Reusable intrinsics and robust, fixed-intrinsics calibration from human joints.

No metric dimensions or intrinsics are inferred from an assumed human body size.
Translation scale comes from the measured optical-centre baseline. Verification
uses independent poses and a separately measured segment length.
"""
import hashlib
import json

import cv2
import numpy as np

ANCHORS = [f'{side}_{joint}' for side in ('left', 'right')
           for joint in ('shoulder', 'elbow', 'wrist', 'hip', 'knee', 'ankle')]
BONES = [(f'{side}_{a}', f'{side}_{b}') for side in ('left', 'right')
         for a, b in [('shoulder', 'elbow'), ('elbow', 'wrist'), ('hip', 'knee'), ('knee', 'ankle')]]
SEGMENTS = dict(leftUpperArm=BONES[0], rightUpperArm=BONES[4],
                leftThigh=BONES[2], rightThigh=BONES[6])


def finite_number(value, low, high, message):
    if isinstance(value, bool) or not isinstance(value, (int, float)) or not np.isfinite(value) or not low <= value <= high:
        raise ValueError(message)
    return float(value)


def validate_intrinsics(profile, size=None):
    try:
        dimensions = profile['size']
        if (len(dimensions) != 2 or any(isinstance(x, bool) or not isinstance(x, int) or not 16 <= x <= 2000 for x in dimensions)):
            raise ValueError()
        k = np.asarray(profile['K'], dtype=float)
        d = np.asarray(profile['D'], dtype=float).reshape(-1)
        if (k.shape != (3, 3) or d.size not in (4, 5, 8, 12, 14) or
                not np.isfinite(k).all() or not np.isfinite(d).all() or
                not np.allclose(k[2], [0, 0, 1]) or not np.isclose(k[1, 0], 0) or
                not 1 < k[0, 0] < 100000 or not 1 < k[1, 1] < 100000 or
                not -dimensions[0] < k[0, 2] < 2*dimensions[0] or
                not -dimensions[1] < k[1, 2] < 2*dimensions[1]):
            raise ValueError()
    except (KeyError, TypeError, ValueError, OverflowError):
        raise ValueError('Некоректний профіль камери. Потрібні size [ширина, висота], K 3×3 та коефіцієнти D.') from None
    if size is not None and list(size) != dimensions:
        raise ValueError('Роздільність або орієнтація кадру не відповідає профілю камери.')
    result = dict(version=1, size=list(dimensions), K=k.tolist(), D=d.tolist())
    if 'rms' in profile:
        result['rms'] = finite_number(profile['rms'], 0, 3, 'Похибка профілю перевищує 3 px.')
    # Device settings identify the capture pipeline, rather than the camera position.
    binding = profile.get('binding', {})
    if not isinstance(binding, dict):
        raise ValueError('Некоректні налаштування джерела камери.')
    result['binding'] = {key: value for key, value in binding.items()
                         if key in ('deviceId', 'label', 'facingMode', 'width', 'height', 'zoom', 'focusMode')
                         and isinstance(value, (str, int, float)) and not isinstance(value, bool)
                         and (not isinstance(value, str) or len(value) <= 300)
                         and (isinstance(value, str) or np.isfinite(value))}
    return result


def calibrate_intrinsics(samples, board):
    if not isinstance(samples, list) or not 12 <= len(samples) <= 40:
        raise ValueError('Для профілю однієї камери потрібно 12–40 положень дошки.')
    size = samples[0]['size']
    template = board.getChessboardCorners()
    objects, views = [], []
    for sample in samples:
        if sample['size'] != size:
            raise ValueError('Роздільність змінилася. Зберіть кадри профілю заново.')
        ids = sorted(sample['corners'], key=int)
        if len(ids) < 8 or any(not 0 <= int(i) < len(template) for i in ids):
            raise ValueError('Недостатньо кутів дошки.')
        objects.append(np.float32([template[int(i)] for i in ids]))
        views.append(np.float32([sample['corners'][i] for i in ids]))
    # Diverse views are required even if a client bypasses duplicate detection.
    centres = np.array([points.mean(axis=0) for points in views])
    if np.linalg.norm(np.ptp(centres, axis=0)) < 20:
        raise ValueError('Переміщуйте дошку по кадру та змінюйте нахили й відстань.')
    rms, k, d, _, _ = cv2.calibrateCamera(objects, views, tuple(size), None, None)
    return validate_intrinsics(dict(size=size, K=k.tolist(), D=d.tolist(), rms=float(rms)))


def sample_key(sample):
    points = [{name: np.round(pose[name], 1).tolist() for name in ANCHORS if name in pose}
              for pose in sample['poses']]
    return hashlib.sha256(json.dumps(points, sort_keys=True).encode()).hexdigest()


def correspondences(samples, profiles, minimum):
    if not isinstance(samples, list) or not minimum <= len(samples) <= 40:
        raise ValueError(f'Потрібно {minimum}–40 різних поз людини.')
    pixels, labels = [[], []], []
    for frame, sample in enumerate(samples):
        if not isinstance(sample, dict) or not isinstance(sample.get('sizes'), list) or not isinstance(sample.get('poses'), list):
            raise ValueError('Некоректна пара кадрів.')
        if len(sample['sizes']) != 2 or len(sample['poses']) != 2:
            raise ValueError('Потрібні два ракурси кожної пози.')
        bindings = sample.get('bindings', [{}, {}])
        if not isinstance(bindings, list) or len(bindings) != 2 or not all(isinstance(x, dict) for x in bindings):
            raise ValueError('Некоректні параметри джерел кадрів.')
        for index in range(2):
            validate_intrinsics(profiles[index], sample['sizes'][index])
            actual = bindings[index]
            for key, value in profiles[index].get('binding', {}).items():
                if key != 'label' and key in actual and actual[key] != value:
                    raise ValueError(f'Джерело ракурсу {index+1} не відповідає профілю. Перевірте камеру, об’єктив і зум.')
        first, second = sample['poses']
        shared = [name for name in ANCHORS if name in first and name in second]
        if len(shared) < 8:
            raise ValueError('Потрібно щонайменше 8 спільних надійних суглобів. Змініть позу або ракурс.')
        for name in shared:
            for index, pose in enumerate((first, second)):
                point = np.asarray(pose[name], dtype=float)
                if point.shape != (2,) or not np.isfinite(point).all() or np.any(point < 0) or np.any(point >= sample['sizes'][index]):
                    raise ValueError('Некоректні координати суглобів.')
                pixels[index].append(point)
            labels.append((frame, name))
    return [np.float64(points) for points in pixels], labels


def reconstruct(pixels, config):
    k = np.asarray(config['K'], dtype=float)
    r, t = np.asarray(config['R'], dtype=float), np.asarray(config['T'], dtype=float).reshape(3, 1)
    normalized = [cv2.undistortPoints(p.reshape(-1, 1, 2), matrix, np.asarray(dist)).reshape(-1, 2)
                  for p, matrix, dist in zip(pixels, k, config['D'])]
    h = cv2.triangulatePoints(np.eye(3, 4), np.hstack((r, t)), *[p.T for p in normalized])
    valid = np.abs(h[3]) > 1e-9
    xyz = np.zeros((len(h.T), 3))
    xyz[valid] = (h[:3, valid] / h[3, valid]).T
    projected = [cv2.projectPoints(xyz, rotation, translation, matrix, np.asarray(dist))[0].reshape(-1, 2)
                 for rotation, translation, matrix, dist in zip(
                     (np.zeros(3), cv2.Rodrigues(r)[0]), (np.zeros(3), t), k, config['D'])]
    errors = np.maximum(*[np.linalg.norm(a-b, axis=1) for a, b in zip(projected, pixels)])
    valid &= (xyz[:, 2] > 0) & ((r @ xyz.T + t)[2] > 0) & np.isfinite(xyz).all(axis=1)
    valid &= np.linalg.norm(xyz, axis=1) < 30
    return xyz, errors, valid, projected


def human_calibration(samples, profiles, baseline, expected_angle=90):
    baseline = finite_number(baseline, 0.1, 15, 'Вкажіть виміряну відстань між центрами камер: 0,1–15 м.')
    expected_angle = finite_number(expected_angle, 60, 120, 'Початковий кут має бути від 60° до 120°.')
    if not isinstance(profiles, list) or len(profiles) != 2:
        raise ValueError('Оберіть профіль для кожної камери.')
    profiles = [validate_intrinsics(profile) for profile in profiles]
    pixels, labels = correspondences(samples, profiles, 8)
    if len({sample_key(sample) for sample in samples}) != len(samples):
        raise ValueError('Повторені кадри не є різними позами.')
    for index in range(2):
        centres = np.array([np.mean([point for point, label in zip(pixels[index], labels) if label[0] == frame], axis=0)
                            for frame in range(len(samples))])
        if np.linalg.norm(np.ptp(centres, axis=0)) < .04*np.linalg.norm(profiles[index]['size']):
            raise ValueError('Змінюйте положення в спільній області: зробіть крок убік і вперед, змінюйте пози рук.')
    k = np.asarray([profile['K'] for profile in profiles])
    normalized = [cv2.undistortPoints(p.reshape(-1, 1, 2), matrix, np.asarray(profile['D'])).reshape(-1, 2)
                  for p, matrix, profile in zip(pixels, k, profiles)]
    focal = float(np.mean(k[:, (0, 1), (0, 1)]))
    essential, mask = cv2.findEssentialMat(*normalized, np.eye(3), method=cv2.RANSAC,
                                          prob=.999, threshold=2.5/focal, maxIters=5000)
    if essential is None or essential.shape != (3, 3) or mask is None:
        raise ValueError('Не вдалося визначити геометрію. Зберіть більше різних поз.')
    # Refit using all RANSAC inliers, rather than retaining a noisy minimal sample.
    selected = mask.reshape(-1).astype(bool)
    if np.count_nonzero(selected) >= 12:
        fitted, _ = cv2.findFundamentalMat(normalized[0][selected], normalized[1][selected], cv2.FM_8POINT)
        if fitted is not None and fitted.shape == (3, 3):
            u, singular, vt = np.linalg.svd(fitted)
            scale = (singular[0]+singular[1])/2
            essential = u @ np.diag([scale, scale, 0]) @ vt
    _, rotation, direction, recovered = cv2.recoverPose(essential, *normalized, np.eye(3), mask=mask.copy())
    inliers = recovered.reshape(-1).astype(bool)
    if np.mean(inliers) < .65:
        raise ValueError('Замало узгоджених суглобів. Перевірте профілі, синхронізацію та видимість.')
    angle = float(np.degrees(np.arccos(np.clip(rotation[2, 2], -1, 1))))
    if abs(angle-expected_angle) > 25:
        raise ValueError(f'Отриманий кут {angle:.1f}° не відповідає встановленню. Перевірте порядок камер та профілі.')
    config = dict(version=2, method='human-keypoints', sizes=[p['size'] for p in profiles],
                  K=[p['K'] for p in profiles], D=[p['D'] for p in profiles],
                  R=rotation.tolist(), T=(direction*baseline).tolist(), baseline=baseline,
                  angle=angle, expectedAngle=expected_angle,
                  bindings=[p['binding'] for p in profiles],
                  sampleKeys=[sample_key(sample) for sample in samples])
    xyz, errors, valid, _ = reconstruct(pixels, config)
    good = inliers & valid & (errors < 5)
    if np.mean(good) < .65 or len({labels[i][0] for i in np.flatnonzero(good)}) < 6:
        raise ValueError('Калібрування нестабільне. Повторіть збір різних поз.')
    # A flat, repeated pose cannot constrain a reliable room-scale calibration.
    singular = np.linalg.svd(xyz[good]-xyz[good].mean(axis=0), compute_uv=False)
    if singular[-1]/max(singular[0], 1e-9) < .025:
        raise ValueError('Пози майже в одній площині. Зробіть крок уперед і змініть положення рук.')
    config.update(rms=float(np.sqrt(np.mean(errors[good]**2))),
                  inlierRatio=float(np.mean(good)), sampleCount=len(samples),
                  verification={'passed': False})
    return config


def verify_samples(samples, config, measurement=None, quick=False):
    profiles = [dict(size=size, K=k, D=d, binding=config.get('bindings', [{}, {}])[index])
                for index, (size, k, d) in enumerate(zip(config['sizes'], config['K'], config['D']))]
    pixels, labels = correspondences(samples, profiles, 1 if quick else 4)
    if not quick:
        keys = [sample_key(sample) for sample in samples]
        if len(set(keys)) != len(keys) or set(keys) & set(config.get('sampleKeys', [])):
            raise ValueError('Для перевірки зберіть інші пози, які не використовувалися в калібруванні.')
        for index in range(2):
            movement = []
            for first, second in zip(samples, samples[1:]):
                common = set(first['poses'][index]) & set(second['poses'][index]) & set(ANCHORS)
                movement.extend(np.linalg.norm(np.asarray(first['poses'][index][name])-second['poses'][index][name]) for name in common)
            if not movement or np.median(movement) < 10:
                raise ValueError('Перевірочні пози майже однакові. Змініть положення тіла та рук.')
    xyz, errors, valid, projected = reconstruct(pixels, config)
    good = valid & (errors < 8)
    by_frame = [{} for _ in samples]
    for i, (frame, name) in enumerate(labels):
        if good[i]:
            by_frame[frame][name] = xyz[i]
    lengths = {}
    for a, b in BONES:
        values = [float(np.linalg.norm(pose[a]-pose[b])) for pose in by_frame if a in pose and b in pose]
        if len(values) >= (1 if quick else 3):
            lengths[f'{a}:{b}'] = values
    # Report the error over ALL matches, not just the RANSAC/reprojection inliers.
    rms = float(np.sqrt(np.mean(np.minimum(np.nan_to_num(errors, nan=1000, posinf=1000, neginf=1000), 1000)**2)))
    ratio = float(np.mean(good))
    variation = max((float(np.std(values)/max(np.mean(values), 1e-9)) for values in lengths.values()), default=1.)
    report = dict(rms=rms, validRatio=ratio, boneVariation=variation, poseCount=len(samples),
                  boneLengths={name: float(np.median(values)) for name, values in lengths.items()})
    passed = rms <= 4 and ratio >= .8 and bool(lengths)
    if quick:
        reference = config.get('verification', {}).get('boneLengths', {})
        deviations = [abs(value-reference[name])/reference[name] for name, value in report['boneLengths'].items()
                      if name in reference and reference[name] > 0]
        report['boneDeviation'] = float(np.median(deviations)) if deviations else None
        passed &= not deviations or report['boneDeviation'] <= .15
    else:
        if not measurement or measurement.get('segment') not in SEGMENTS:
            raise ValueError('Оберіть виміряний сегмент тіла для незалежної перевірки масштабу.')
        length = finite_number(measurement.get('length'), .1, 1., 'Вкажіть виміряну довжину сегмента: 0,1–1 м.')
        a, b = SEGMENTS[measurement['segment']]
        values = lengths.get(f'{a}:{b}', [])
        if len(values) < 3:
            raise ValueError('Виміряний сегмент має бути видимий обом камерам щонайменше у трьох перевірочних позах.')
        measured = float(np.median(values))
        error = abs(measured-length)/length
        report.update(measurement=dict(segment=measurement['segment'], length=length),
                      reconstructedLength=measured, scaleError=error)
        passed &= variation <= .15 and error <= .15 and len(lengths) >= 4
    report['passed'] = bool(passed)
    # Latest frame overlays show observed (green) vs reprojected (pink) joints.
    overlays = [{}, {}]
    points = {}
    for i, (frame, name) in enumerate(labels):
        if frame == len(samples)-1 and valid[i]:
            for side in range(2):
                overlays[side][name] = projected[side][i].tolist()
            if good[i]:
                points[name] = xyz[i].tolist()
    return dict(report=report, reprojected=overlays, points3d=points)

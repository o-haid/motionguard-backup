"""Independent synthetic 90-degree rig checks, including noise and bad matches."""
import copy
import unittest

import cv2
import numpy as np

import camera_geometry as geometry


class HumanCalibrationTests(unittest.TestCase):
    def setUp(self):
        cv2.setRNGSeed(42)
        self.rng = np.random.default_rng(17)
        self.r = cv2.Rodrigues(np.array([0., np.pi/2, 0.]))[0]
        self.t = np.array([[-3.], [.03], [3.]])
        self.baseline = float(np.linalg.norm(self.t))
        self.profiles = [dict(size=[960, 720], K=[[820., 0, 480], [0, 815, 360], [0, 0, 1]], D=[.01, -.005, 0., 0., 0.]),
                         dict(size=[720, 960], K=[[760., 0, 360], [0, 765, 480], [0, 0, 1]], D=[-.01, .003, 0., 0., 0.])]
        self.truth = dict(K=[p['K'] for p in self.profiles], D=[p['D'] for p in self.profiles],
                          sizes=[p['size'] for p in self.profiles], R=self.r.tolist(), T=self.t.tolist())

    def samples(self, count=16, noise=0., outliers=False):
        result = []
        for frame in range(count):
            points = []
            for side in (-1, 1):
                shoulder = np.array([side*.22, -.5, 0.])
                elbow = shoulder + [side*.3*np.sin(frame*.3), .3*np.cos(frame*.3), 0.]
                wrist = elbow + [side*.27, 0., 0.]
                hip = np.array([side*.15, 0., 0.])
                knee = hip + [0., .42, 0.]
                ankle = knee + [0., .4, 0.]
                points.extend([shoulder, elbow, wrist, hip, knee, ankle])
            rotation = cv2.Rodrigues(np.array([.05*np.sin(frame), frame*.2, .03*np.cos(frame)]))[0]
            points = (rotation @ np.array(points).T).T + self.rng.uniform([-.4, -.2, 2.65], [.4, .1, 3.4])
            poses = []
            for index, profile in enumerate(self.profiles):
                pixels = cv2.projectPoints(points, np.zeros(3) if index == 0 else cv2.Rodrigues(self.r)[0],
                                           np.zeros(3) if index == 0 else self.t,
                                           np.asarray(profile['K']), np.asarray(profile['D']))[0].reshape(-1, 2)
                pixels += self.rng.normal(0, noise, pixels.shape)
                if outliers and index == 1:
                    pixels[frame % len(points)] += [45., -55.]
                poses.append(dict(zip(geometry.ANCHORS, pixels.tolist())))
            result.append(dict(sizes=self.truth['sizes'], poses=poses))
        return result

    def test_recovers_metric_orthogonal_rig_with_different_intrinsics(self):
        samples = self.samples()
        config = geometry.human_calibration(samples, self.profiles, self.baseline)
        np.testing.assert_allclose(config['R'], self.r, atol=1e-5)
        np.testing.assert_allclose(config['T'], self.t, atol=1e-5)
        self.assertAlmostEqual(config['angle'], 90, places=3)
        self.assertFalse(config['verification']['passed'])
        # These poses are generated separately; they did not participate in fitting.
        independent = self.samples(6)
        checked = geometry.verify_samples(independent, config, dict(segment='leftUpperArm', length=.3))
        self.assertTrue(checked['report']['passed'], checked['report'])
        self.assertLess(checked['report']['scaleError'], .001)

    def test_ransac_tolerates_noisy_observations_and_outliers(self):
        config = geometry.human_calibration(self.samples(noise=.25, outliers=True), self.profiles, self.baseline)
        error = np.degrees(np.arccos(np.clip((np.trace(np.asarray(config['R']) @ self.r.T)-1)/2, -1, 1)))
        self.assertLess(error, 2)
        self.assertLess(np.linalg.norm(np.asarray(config['T'])-self.t), .1)
        self.assertGreater(config['inlierRatio'], .8)

    def test_independent_verification_rejects_scale_and_pose_reuse(self):
        samples = self.samples()
        config = geometry.human_calibration(samples, self.profiles, self.baseline)
        with self.assertRaisesRegex(ValueError, 'інші пози'):
            geometry.verify_samples(samples[:4], config, dict(segment='leftUpperArm', length=.3))
        checked = geometry.verify_samples(self.samples(6), config, dict(segment='leftUpperArm', length=.5))
        self.assertFalse(checked['report']['passed'])
        self.assertGreater(checked['report']['scaleError'], .3)
        moved = copy.deepcopy(config)
        moved['T'][0][0] += .6
        self.assertFalse(geometry.verify_samples(self.samples(4), moved, quick=True)['report']['passed'])

    def test_invalid_profile_baseline_and_repeated_capture_are_rejected(self):
        samples = self.samples()
        for baseline in (0, float('nan'), True, 100):
            with self.assertRaises(ValueError):
                geometry.human_calibration(samples, self.profiles, baseline)
        with self.assertRaisesRegex(ValueError, 'Повторені'):
            geometry.human_calibration([samples[0]]*8, self.profiles, self.baseline)
        wrong = copy.deepcopy(self.profiles)
        wrong[1]['size'] = [960, 720]
        with self.assertRaisesRegex(ValueError, 'Роздільність'):
            geometry.human_calibration(samples, wrong, self.baseline)
        bad = copy.deepcopy(self.profiles[0])
        bad['D'][0] = float('inf')
        with self.assertRaises(ValueError):
            geometry.validate_intrinsics(bad)

    def test_single_camera_intrinsics_are_recovered_without_a_second_view(self):
        board = cv2.aruco.CharucoBoard((5, 7), .03, .022, cv2.aruco.getPredefinedDictionary(cv2.aruco.DICT_4X4_50))
        template = board.getChessboardCorners().astype(float)
        profile = self.profiles[0]
        samples = []
        for _ in range(20):
            rotation = self.rng.uniform(-.5, .5, 3)
            translation = self.rng.uniform([-.2, -.2, .6], [.1, .1, 1.2])
            pixels = cv2.projectPoints(template, rotation, translation, np.asarray(profile['K']), np.asarray(profile['D']))[0].reshape(-1, 2)
            samples.append(dict(size=profile['size'], corners={str(i): point.tolist() for i, point in enumerate(pixels)}))
        recovered = geometry.calibrate_intrinsics(samples, board)
        np.testing.assert_allclose(recovered['K'], profile['K'], atol=.02)
        np.testing.assert_allclose(recovered['D'], profile['D'], atol=.005)
        self.assertLess(recovered['rms'], .001)
        with self.assertRaisesRegex(ValueError, 'Переміщуйте'):
            geometry.calibrate_intrinsics([samples[0]]*12, board)

    def test_mismatched_camera_source_is_not_accepted(self):
        profiles = copy.deepcopy(self.profiles)
        profiles[0]['binding'] = {'deviceId': 'camera-a', 'zoom': 1}
        samples = self.samples()
        for sample in samples:
            sample['bindings'] = [{'deviceId': 'camera-b', 'zoom': 1}, {}]
        with self.assertRaisesRegex(ValueError, 'Джерело'):
            geometry.human_calibration(samples, profiles, self.baseline)


if __name__ == '__main__':
    unittest.main()

"""Regression checks for units, camera ordering and reprojection filtering."""
import importlib.util
from pathlib import Path
import unittest

import cv2
import numpy as np

spec = importlib.util.spec_from_file_location('camera_worker', Path(__file__).with_name('camera-worker.py'))
worker = importlib.util.module_from_spec(spec)
spec.loader.exec_module(worker)


class CameraGeometryTests(unittest.TestCase):
    def setUp(self):
        self.k = np.array([[800., 0, 480], [0, 800, 360], [0, 0, 1]])
        self.r = cv2.Rodrigues(np.array([0., 0.18, 0.]))[0]
        self.t = np.array([[-0.7], [0.01], [0.02]])
        self.config = dict(version=1, board='charuco-5x7-30mm-22mm-4x4_50',
                           sizes=[[960, 720], [960, 720]], K=[self.k.tolist()] * 2,
                           D=[np.zeros((1, 5)).tolist()] * 2, R=self.r.tolist(), T=self.t.tolist())

    def project(self, points, second=False):
        return cv2.projectPoints(points, cv2.Rodrigues(self.r)[0] if second else np.zeros(3),
                                 self.t if second else np.zeros(3), self.k, np.zeros(5))[0].reshape(-1, 2)

    def test_metric_reconstruction_and_bad_correspondence(self):
        points = np.array([[0., 0, 2], [0.1, -0.2, 2.3], [0.05, -0.3, 2.1]])
        first, second = self.project(points), self.project(points, True)
        names = ['hip', 'spine_01', 'neck']
        actual = worker.triangulate(dict(zip(names, first)), dict(zip(names, second)), self.config, self.config['sizes'])
        np.testing.assert_allclose([actual[name] for name in names], points, atol=1e-5)
        second[1, 1] += 100
        actual = worker.triangulate(dict(zip(names, first)), dict(zip(names, second)), self.config, self.config['sizes'])
        self.assertNotIn('spine_01', actual)

    def test_calibration_recovers_known_rig(self):
        rng = np.random.default_rng(42)
        template = worker.board().getChessboardCorners().astype(float)
        samples = []
        for _ in range(16):
            r = cv2.Rodrigues(rng.uniform(-0.5, 0.5, 3))[0]
            t = rng.uniform([-0.35, -0.3, 0.9], [0.2, 0.15, 1.7])
            xyz = (r @ template.T).T + t
            samples.append({'sizes': self.config['sizes'], 'corners': [
                {str(i): point.tolist() for i, point in enumerate(self.project(xyz, side))}
                for side in (False, True)]})
        result = worker.calibration(samples)
        self.assertLess(result['rms'], 0.01)
        np.testing.assert_allclose(result['T'], self.t, atol=0.002)
        np.testing.assert_allclose(result['R'], self.r, atol=0.002)

    def test_board_detection_and_resolution_guard(self):
        image = worker.board().generateImage((750, 1050))
        self.assertGreaterEqual(len(worker.corners(image)), 8)
        with self.assertRaises(ValueError):
            worker.validate_calibration(self.config, [[720, 960], [960, 720]])


    def test_side_pose_accepts_only_in_frame_points_next_to_a_reliable_joint(self):
        indices = dict(hip=0, spine_01=1, spine_02=2, right_elbow=3, right_wrist=4, left_wrist=5)
        points = np.array([[10, 20], [10, 18], [10, 16], [14, 18], [14, 10], [101, 15]])
        confidence = np.array([.90, .29, .29, .80, .31, .32])
        shape = (100, 100, 3)
        self.assertEqual(worker.visible_points(points, confidence, indices, shape, .35), {'hip', 'right_elbow'})
        self.assertEqual(worker.visible_points(points, confidence, indices, shape, .35, side_view=True),
                         {'hip', 'spine_01', 'right_elbow', 'right_wrist'})
        points[4, 0] = 105
        self.assertNotIn('right_wrist', worker.visible_points(points, confidence, indices, shape, .35, side_view=True))

    def test_side_spine_keeps_measured_points_between_reliable_anchors(self):
        indices = dict(hip=0, spine_01=1, spine_02=2, spine_03=3)
        points = np.array([[30, 70], [32, 62], [33, 54], [34, 46]])
        confidence = np.array([.90, .25, .24, .80])
        shape = (100, 100, 3)
        self.assertEqual(worker.visible_points(points, confidence, indices, shape, .35), {'hip', 'spine_03'})
        self.assertEqual(worker.visible_points(points, confidence, indices, shape, .35, side_view=True), set(indices))
        points[2, 0] = 80
        self.assertEqual(worker.visible_points(points, confidence, indices, shape, .35, side_view=True), {'hip', 'spine_03'})
        points[2, 0] = 100
        self.assertEqual(worker.visible_points(points, confidence, indices, shape, .35, side_view=True), {'hip', 'spine_03'})

    def test_side_spine_rejects_a_chain_that_moves_backwards_between_anchors(self):
        names = worker.SPINE[:6]
        indices = {name: index for index, name in enumerate(names)}
        points = np.array([[30, 70], [31, 65], [32, 60], [33, 55], [34, 50], [35, 45]])
        confidence = np.array([.90, .25, .25, .25, .25, .80])
        self.assertEqual(worker.visible_points(points, confidence, indices, (100, 100), .35, side_view=True), set(names))
        points[2, 1] = 67
        self.assertEqual(worker.visible_points(points, confidence, indices, (100, 100), .35, side_view=True), {names[0], names[-1]})


if __name__ == '__main__':
    unittest.main()

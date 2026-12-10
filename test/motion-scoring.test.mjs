import assert from 'node:assert/strict';
import test from 'node:test';
import { comparePhase, features } from '../server/motion.js';

test('knee angle is 0, 90 or 180 degrees for known coordinates', () => {
  const points = {left_hip: [0, 1], left_knee: [0, 0]};
  for (const [ankle, expected] of [
    [[0, 2], 0],
    [[1, 0], 90],
    [[0, -1], 180],
  ]) {
    const actual = features({...points, left_ankle: ankle}).leftKnee;
    assert.ok(Math.abs(actual - expected) < 1e-9, `Expected ${expected}°, received ${actual}°`);
  }
  assert.equal(features(points).leftKnee, undefined);
  assert.equal(features({...points, left_ankle: [0, 0]}).leftKnee, undefined);
});

const phase = {
  name: 'Knee flexion', start: 0, end: 2,
  criteria: [{metric: 'leftKnee', target: 90, tolerance: 10}],
};

test('angle tolerance includes both boundaries of the permitted range', () => {
  for (const [angle, hasError] of [[79, true], [80, false], [81, false], [90, false],
    [99, false], [100, false], [101, true]]) {
    const samples = [{features: {leftKnee: angle}}, {features: {leftKnee: angle}}];
    const {reliable, errors} = comparePhase(phase, samples, {
      observedDuration: 2, tempoTolerance: 25, time: 0,
    });
    assert.equal(reliable, true);
    assert.deepEqual(errors.map(error => error.type), hasError ? ['angle'] : [], `${angle}°`);
  }
});

test('tempo tolerance includes both boundaries of the permitted duration', () => {
  const samples = [{features: {leftKnee: 90}}, {features: {leftKnee: 90}}];
  for (const [duration, hasError] of [[1.4, true], [1.5, false], [1.6, false],
    [2.4, false], [2.5, false], [2.6, true]]) {
    const {reliable, errors} = comparePhase(phase, samples, {
      observedDuration: duration, tempoTolerance: 25, time: 0,
    });
    assert.equal(reliable, true);
    assert.deepEqual(errors.map(error => error.type), hasError ? ['tempo'] : [], `${duration} seconds`);
  }
});

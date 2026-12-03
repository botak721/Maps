import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CORRIDORS,
  buildTouringPoints,
  buildTouringPlan,
} from '../src/touring.js';

test('CORRIDORS includes Pantura with expected Java north coast cities', () => {
  const panturaLabels = CORRIDORS.pantura.waypoints.map((w) => w.label);
  assert.deepEqual(panturaLabels, ['Cirebon', 'Tegal', 'Pekalongan', 'Semarang']);
  assert.ok(CORRIDORS.tengah.waypoints.length >= 3);
  assert.ok(CORRIDORS.selatan.waypoints.length >= 3);
});

test('buildTouringPoints orders origin, corridor waypoints, and destination', () => {
  const origin = { lat: -6.1754, lng: 106.8272, label: 'Jakarta' };
  const destination = { lat: -7.7956, lng: 110.3695, label: 'Yogyakarta' };

  const pts = buildTouringPoints(origin, destination, 'pantura');
  assert.equal(pts[0].label, 'Jakarta');
  assert.equal(pts[pts.length - 1].label, 'Yogyakarta');
  assert.equal(pts.length, 6);

  const customPts = buildTouringPoints(origin, destination, 'custom', [
    { lat: -6.9175, lng: 107.6191, label: 'Bandung' },
  ]);
  assert.deepEqual(
    customPts.map((p) => p.label),
    ['Jakarta', 'Bandung', 'Yogyakarta']
  );
});

test('buildTouringPlan calculates per-etape totals and marks rest stops by interval', () => {
  const points = [
    { lat: -6.1754, lng: 106.8272, label: 'Jakarta' },
    { lat: -6.732, lng: 108.5523, label: 'Cirebon' },
    { lat: -6.8694, lng: 109.1402, label: 'Tegal' },
    { lat: -7.7956, lng: 110.3695, label: 'Yogyakarta' },
  ];
  const legs = [
    { distanceMeters: 215000, durationSec: 18000 }, // 300 min -> rest!
    { distanceMeters: 72000, durationSec: 5400 },   // 90 min -> rest!
    { distanceMeters: 210000, durationSec: 16200 }, // last leg
  ];

  const plan = buildTouringPlan(points, legs, 120);
  assert.equal(plan.stages.length, 3);
  assert.equal(plan.totalDistanceMeters, 497000);
  assert.equal(plan.totalDurationSec, 39600);
  assert.equal(plan.stages[0].restRecommended, true);
  assert.equal(plan.stages[1].restRecommended, false); // 90 < 120 after reset
  assert.equal(plan.stages[2].restRecommended, false); // destination (finish)
});

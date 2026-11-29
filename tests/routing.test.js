import test from 'node:test';
import assert from 'node:assert/strict';
import { parseLocationInput } from '../src/gmapsParser.js';
import {
  generateValidSequences,
  rankRoutes,
  buildFallbackMatrix,
} from '../src/routing.js';

test('parseLocationInput extracts coordinates from Google Maps URLs and raw coords', () => {
  assert.deepEqual(
    parseLocationInput('https://www.google.com/maps/place/Resto/@-6.2088,106.8456,17z'),
    { lat: -6.2088, lng: 106.8456 }
  );
  assert.deepEqual(
    parseLocationInput('https://maps.google.com/?q=-6.9175,107.6191'),
    { lat: -6.9175, lng: 107.6191 }
  );
  assert.deepEqual(
    parseLocationInput('https://www.google.com/maps/place/X/data=!3d-7.7956!4d110.3695'),
    { lat: -7.7956, lng: 110.3695 }
  );
  assert.deepEqual(parseLocationInput(' -6.2000, 106.8166 '), {
    lat: -6.2,
    lng: 106.8166,
  });
  assert.equal(parseLocationInput('Jl. Sudirman No. 10, Jakarta'), null);
});

test('generateValidSequences returns 6 valid permutations for 2 orders', () => {
  const orders = [
    { id: 'A', app: 'Gojek', type: 'makanan' },
    { id: 'B', app: 'Grab', type: 'barang' },
  ];
  const seqs = generateValidSequences(orders);
  assert.equal(seqs.length, 6);

  for (const seq of seqs) {
    const idxA1 = seq.findIndex((s) => s.orderId === 'A' && s.kind === 'pickup');
    const idxA2 = seq.findIndex((s) => s.orderId === 'A' && s.kind === 'dropoff');
    const idxB1 = seq.findIndex((s) => s.orderId === 'B' && s.kind === 'pickup');
    const idxB2 = seq.findIndex((s) => s.orderId === 'B' && s.kind === 'dropoff');
    assert.ok(idxA1 < idxA2, 'A pickup must precede A dropoff');
    assert.ok(idxB1 < idxB2, 'B pickup must precede B dropoff');
  }
});

test('rankRoutes distinguishes nearest-first vs shortest-total and flags food/passenger rules', () => {
  const driver = { lat: 0, lng: 0, label: 'Driver' };
  const orders = [
    {
      id: '1',
      app: 'Gojek',
      type: 'makanan',
      pickup: { lat: 0, lng: 0.01, label: 'Resto A' }, // ~1.11 km
      dropoff: { lat: 0, lng: 0.05, label: 'Rumah A' }, // ~5.56 km
    },
    {
      id: '2',
      app: 'Grab',
      type: 'barang',
      pickup: { lat: 0, lng: 0.015, label: 'Toko B' }, // ~1.67 km
      dropoff: { lat: 0, lng: 0.02, label: 'Kantor B' }, // ~2.22 km
    },
  ];

  const points = [driver, orders[0].pickup, orders[0].dropoff, orders[1].pickup, orders[1].dropoff];
  const matrix = buildFallbackMatrix(points);
  const result = rankRoutes(driver, orders, matrix, {
    mode: 'nearest',
    foodWaitLimitMin: 1, // tight limit to trigger warning
  });

  assert.equal(result.nearest.sequence.length, 4);
  assert.equal(result.shortest.sequence.length, 4);
  assert.ok(result.shortest.totalDistance <= result.nearest.totalDistance);
  assert.ok(result.warnings.some((w) => w.type === 'food_wait'));
});

test('rankRoutes flags passenger orders with "Selesaikan dulu"', () => {
  const driver = { lat: 0, lng: 0, label: 'Driver' };
  const orders = [
    {
      id: '1',
      app: 'Gojek',
      type: 'penumpang',
      pickup: { lat: 0, lng: 0.02, label: 'Jemput P1' },
      dropoff: { lat: 0, lng: 0.04, label: 'Antar P1' },
    },
    {
      id: '2',
      app: 'ShopeeFood',
      type: 'makanan',
      pickup: { lat: 0, lng: 0.01, label: 'Resto M2' },
      dropoff: { lat: 0, lng: 0.03, label: 'Rumah M2' },
    },
  ];
  const points = [driver, orders[0].pickup, orders[0].dropoff, orders[1].pickup, orders[1].dropoff];
  const matrix = buildFallbackMatrix(points);
  const result = rankRoutes(driver, orders, matrix, { mode: 'nearest' });

  assert.ok(result.warnings.some((w) => w.type === 'passenger_priority'));
});

test('generateValidSequences returns 90 valid permutations for 3 orders', () => {
  const orders = [
    { id: '1', app: 'Gojek', type: 'makanan' },
    { id: '2', app: 'Grab', type: 'barang' },
    { id: '3', app: 'ShopeeFood', type: 'makanan' },
  ];
  const seqs = generateValidSequences(orders);
  assert.equal(seqs.length, 90);
});

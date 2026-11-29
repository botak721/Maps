// Road factor approximates urban Indonesian road distance from straight-line distance when offline.
const ROAD_FACTOR = 1.35;
const AVG_SPEED_MPS = 25 / 3.6; // ~25 km/h urban motorcycle speed

export function haversineMeters(a, b) {
  const R = 6371000;
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const sinLat = Math.sin(dLat / 2);
  const sinLng = Math.sin(dLng / 2);
  const h =
    sinLat * sinLat +
    Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * sinLng * sinLng;
  return 2 * R * Math.asin(Math.sqrt(h));
}

/**
 * Build a fallback distance/duration matrix from coordinates.
 * points[0] = driver, points[1..] = order stops.
 */
export function buildFallbackMatrix(points) {
  const n = points.length;
  const distances = Array.from({ length: n }, () => Array(n).fill(0));
  const durations = Array.from({ length: n }, () => Array(n).fill(0));

  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      if (i === j) continue;
      const dist = haversineMeters(points[i], points[j]) * ROAD_FACTOR;
      distances[i][j] = Math.round(dist);
      durations[i][j] = Math.round(dist / AVG_SPEED_MPS);
    }
  }
  return { distances, durations, source: 'fallback' };
}

/**
 * Generate all valid stop sequences where each order's pickup precedes its dropoff.
 * For 2 orders (4 stops) this yields 6 sequences; for 3 orders (6 stops), 90 sequences.
 */
export function generateValidSequences(orders) {
  const results = [];
  const state = orders.map(() => 0); // 0 = pending pickup, 1 = picked up, 2 = dropped off
  const totalStops = orders.length * 2;

  function backtrack(current) {
    if (current.length === totalStops) {
      results.push([...current]);
      return;
    }
    for (let i = 0; i < orders.length; i++) {
      if (state[i] === 0) {
        state[i] = 1;
        current.push({ orderId: orders[i].id, orderIndex: i, kind: 'pickup' });
        backtrack(current);
        current.pop();
        state[i] = 0;
      } else if (state[i] === 1) {
        state[i] = 2;
        current.push({ orderId: orders[i].id, orderIndex: i, kind: 'dropoff' });
        backtrack(current);
        current.pop();
        state[i] = 1;
      }
    }
  }

  backtrack([]);
  return results;
}

function stopMatrixIndex(stop) {
  return 1 + stop.orderIndex * 2 + (stop.kind === 'dropoff' ? 1 : 0);
}

function evaluateSequence(sequence, orders, matrix) {
  let prevIdx = 0;
  let totalDistance = 0;
  let totalDuration = 0;
  const legs = [];
  const arrivalAt = {};

  for (const stop of sequence) {
    const nextIdx = stopMatrixIndex(stop);
    const distanceMeters = matrix.distances[prevIdx][nextIdx];
    const durationSec = matrix.durations[prevIdx][nextIdx];
    totalDistance += distanceMeters;
    totalDuration += durationSec;

    const order = orders[stop.orderIndex];
    const point = stop.kind === 'pickup' ? order.pickup : order.dropoff;
    const key = `${stop.orderId}:${stop.kind}`;
    arrivalAt[key] = totalDuration;

    legs.push({
      ...stop,
      app: order.app,
      type: order.type,
      point,
      matrixIndex: nextIdx,
      distanceMeters,
      durationSec,
      cumulativeDistance: totalDistance,
      cumulativeDuration: totalDuration,
    });
    prevIdx = nextIdx;
  }

  const delays = orders.map((order, idx) => {
    const pIdx = 1 + idx * 2;
    const dIdx = pIdx + 1;
    const soloDuration = matrix.durations[0][pIdx] + matrix.durations[pIdx][dIdx];
    const combinedDuration = arrivalAt[`${order.id}:dropoff`];
    const pickupDuration = arrivalAt[`${order.id}:pickup`];
    return {
      orderId: order.id,
      app: order.app,
      type: order.type,
      soloDurationSec: soloDuration,
      combinedDurationSec: combinedDuration,
      delaySec: Math.max(0, combinedDuration - soloDuration),
      waitAfterPickupSec: combinedDuration - pickupDuration,
    };
  });

  return { sequence: legs, totalDistance, totalDuration, delays };
}

function pickNearestGreedy(orders, matrix) {
  const state = orders.map(() => 0);
  let prevIdx = 0;
  const sequence = [];

  for (let step = 0; step < orders.length * 2; step++) {
    let bestStop = null;
    let bestDist = Infinity;

    for (let i = 0; i < orders.length; i++) {
      if (state[i] === 2) continue;
      const kind = state[i] === 0 ? 'pickup' : 'dropoff';
      const candidate = { orderId: orders[i].id, orderIndex: i, kind };
      const idx = stopMatrixIndex(candidate);
      const dist = matrix.distances[prevIdx][idx];
      if (dist < bestDist) {
        bestDist = dist;
        bestStop = { ...candidate, idx };
      }
    }

    state[bestStop.orderIndex] += 1;
    prevIdx = bestStop.idx;
    sequence.push({
      orderId: bestStop.orderId,
      orderIndex: bestStop.orderIndex,
      kind: bestStop.kind,
    });
  }

  return evaluateSequence(sequence, orders, matrix);
}

/**
 * Rank all valid multi-order routes and return nearest-first, shortest-total,
 * priority-order, comparison deltas, and food/passenger rule warnings.
 */
export function rankRoutes(driverPos, orders, matrix, options = {}) {
  const { mode = 'nearest', priorityOrderId = orders[0]?.id, foodWaitLimitMin = 15 } = options;

  const allEvaluated = generateValidSequences(orders).map((seq) =>
    evaluateSequence(seq, orders, matrix)
  );
  allEvaluated.sort((a, b) => a.totalDistance - b.totalDistance);

  const shortest = allEvaluated[0];
  const nearest = pickNearestGreedy(orders, matrix);

  // Priority mode: shortest valid route whose first pickup & dropoff belong to priorityOrderId,
  // or falls back to shortest route starting with priorityOrderId pickup.
  const priorityCompleteFirst = allEvaluated.find(
    (r) =>
      r.sequence[0].orderId === priorityOrderId &&
      r.sequence[1].orderId === priorityOrderId
  );
  const priorityStartFirst = allEvaluated.find(
    (r) => r.sequence[0].orderId === priorityOrderId
  );
  const priority = priorityCompleteFirst || priorityStartFirst || shortest;

  const selected =
    mode === 'shortest' ? shortest : mode === 'priority' ? priority : nearest;

  const warnings = [];
  for (const order of orders) {
    if (order.type === 'penumpang') {
      warnings.push({
        type: 'passenger_priority',
        orderId: order.id,
        message: `Order ${order.app} adalah penumpang: selesaikan dulu (tidak digabung).`,
      });
    }
  }

  const foodLimitSec = foodWaitLimitMin * 60;
  for (const delay of selected.delays) {
    if (delay.type === 'makanan' && delay.waitAfterPickupSec > foodLimitSec) {
      const waitMin = Math.round(delay.waitAfterPickupSec / 60);
      warnings.push({
        type: 'food_wait',
        orderId: delay.orderId,
        message: `Makanan ${delay.app} menunggu ~${waitMin} menit setelah diambil (batas ${foodWaitLimitMin} menit).`,
      });
    }
  }

  return {
    selected,
    nearest,
    shortest,
    priority,
    comparison: {
      distanceDiffMeters: nearest.totalDistance - shortest.totalDistance,
      durationDiffSec: nearest.totalDuration - shortest.totalDuration,
    },
    warnings,
    matrixSource: matrix.source || 'osrm',
  };
}

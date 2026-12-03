export const CORRIDORS = {
  pantura: {
    id: 'pantura',
    name: 'Pantura',
    description: 'Jalur arteri pantai utara Jawa (non-tol)',
    waypoints: [
      { lat: -6.732023, lng: 108.552316, label: 'Cirebon' },
      { lat: -6.8694, lng: 109.1402, label: 'Tegal' },
      { lat: -6.8898, lng: 109.6746, label: 'Pekalongan' },
      { lat: -6.966667, lng: 110.416664, label: 'Semarang' },
    ],
  },
  tengah: {
    id: 'tengah',
    name: 'Jalur Tengah',
    description: 'Lintas pegunungan Jawa Tengah',
    waypoints: [
      { lat: -7.4243, lng: 109.2302, label: 'Purwokerto' },
      { lat: -7.3632, lng: 109.9002, label: 'Wonosobo' },
      { lat: -7.4797, lng: 110.2177, label: 'Magelang' },
    ],
  },
  selatan: {
    id: 'selatan',
    name: 'Jalur Selatan',
    description: 'Lintas selatan Jawa via Priangan & Kebumen',
    waypoints: [
      { lat: -7.3274, lng: 108.2207, label: 'Tasikmalaya' },
      { lat: -7.3746, lng: 108.534, label: 'Banjar' },
      { lat: -7.6708, lng: 109.6512, label: 'Kebumen' },
      { lat: -7.7126, lng: 110.0085, label: 'Purworejo' },
    ],
  },
  custom: {
    id: 'custom',
    name: 'Waypoint Sendiri',
    description: 'Kunci kota pilihan sendiri',
    waypoints: [],
  },
};

export function buildTouringPoints(origin, destination, corridorId, customWaypoints = []) {
  const corridor = CORRIDORS[corridorId] || CORRIDORS.custom;
  const middle = corridorId === 'custom' ? customWaypoints : corridor.waypoints;
  return [origin, ...middle, destination];
}

/**
 * Build per-etape touring plan from ordered points and OSRM/fallback leg metrics.
 * Marks restRecommended when driving time since last rest reaches restIntervalMin (excluding final destination).
 */
export function buildTouringPlan(points, legs, restIntervalMin = 90) {
  const restThresholdSec = Math.max(15, Number(restIntervalMin) || 90) * 60;
  let totalDistanceMeters = 0;
  let totalDurationSec = 0;
  let sinceRestSec = 0;

  const stages = legs.map((leg, idx) => {
    totalDistanceMeters += leg.distanceMeters;
    totalDurationSec += leg.durationSec;
    sinceRestSec += leg.durationSec;

    const isFinal = idx === legs.length - 1;
    const restRecommended = !isFinal && sinceRestSec >= restThresholdSec;
    if (restRecommended) sinceRestSec = 0;

    return {
      index: idx + 1,
      from: points[idx],
      to: points[idx + 1],
      distanceMeters: leg.distanceMeters,
      durationSec: leg.durationSec,
      cumulativeDistanceMeters: totalDistanceMeters,
      cumulativeDurationSec: totalDurationSec,
      restRecommended,
    };
  });

  return {
    stages,
    totalDistanceMeters,
    totalDurationSec,
    restCount: stages.filter((s) => s.restRecommended).length,
  };
}

import { buildFallbackMatrix } from './routing.js';

const OSRM_BASE = 'https://router.project-osrm.org';
const NOMINATIM_BASE = 'https://nominatim.openstreetmap.org';

/**
 * Fetch real road distance/duration matrix from OSRM; falls back to Haversine matrix on error.
 */
export async function fetchDistanceMatrix(points) {
  const coords = points.map((p) => `${p.lng},${p.lat}`).join(';');
  const url = `${OSRM_BASE}/table/v1/driving/${coords}?annotations=distance,duration`;

  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(6000) });
    if (!res.ok) throw new Error(`OSRM HTTP ${res.status}`);
    const data = await res.json();
    if (data.code !== 'Ok' || !data.distances || !data.durations) {
      throw new Error('OSRM invalid matrix');
    }
    return {
      distances: data.distances.map((row) => row.map((v) => Math.round(v ?? 0))),
      durations: data.durations.map((row) => row.map((v) => Math.round(v ?? 0))),
      source: 'osrm',
    };
  } catch {
    return buildFallbackMatrix(points);
  }
}

/**
 * Fetch GeoJSON polyline for an ordered list of points from OSRM; returns straight segments on error.
 */
export async function fetchRouteGeometry(orderedPoints) {
  const coords = orderedPoints.map((p) => `${p.lng},${p.lat}`).join(';');
  const url = `${OSRM_BASE}/route/v1/driving/${coords}?overview=full&geometries=geojson`;

  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(6000) });
    if (!res.ok) throw new Error(`OSRM route HTTP ${res.status}`);
    const data = await res.json();
    if (data.code !== 'Ok' || !data.routes?.[0]?.geometry?.coordinates) {
      throw new Error('OSRM invalid route');
    }
    // GeoJSON is [lng, lat]; Leaflet expects [lat, lng].
    return data.routes[0].geometry.coordinates.map(([lng, lat]) => [lat, lng]);
  } catch {
    return orderedPoints.map((p) => [p.lat, p.lng]);
  }
}

/**
 * Geocode a text address in Indonesia using Nominatim OpenStreetMap.
 */
export async function geocodeAddress(query) {
  const url = `${NOMINATIM_BASE}/search?format=json&limit=1&countrycodes=id&q=${encodeURIComponent(query)}`;
  const res = await fetch(url, { signal: AbortSignal.timeout(6000) });
  if (!res.ok) throw new Error(`Nominatim HTTP ${res.status}`);
  const items = await res.json();
  if (!items.length) return null;
  return {
    lat: Number(items[0].lat),
    lng: Number(items[0].lon),
    label: items[0].display_name.split(',').slice(0, 2).join(',').trim(),
  };
}

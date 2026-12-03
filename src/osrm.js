import { buildFallbackMatrix, haversineMeters } from './routing.js';

const OSRM_BASE = 'https://router.project-osrm.org';
const PHOTON_BASE = 'https://photon.komoot.io/api/';
const NOMINATIM_BASE = 'https://nominatim.openstreetmap.org';
const OVERPASS_BASE = 'https://overpass-api.de/api/interpreter';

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

function formatPhotonLabel(props) {
  const parts = [props.name, props.street, props.district || props.city || props.county]
    .filter(Boolean);
  return [...new Set(parts)].slice(0, 3).join(', ') || 'Lokasi';
}

/**
 * Search places/addresses in Indonesia using Photon (biased near driver), with Nominatim fallback.
 */
export async function searchPlaces(query, near = { lat: -6.2, lng: 106.8 }) {
  const q = query.trim();
  if (q.length < 2) return [];

  try {
    const params = new URLSearchParams({
      q,
      limit: '5',
      lat: String(near.lat),
      lon: String(near.lng),
    });
    const res = await fetch(`${PHOTON_BASE}?${params}`, { signal: AbortSignal.timeout(5000) });
    if (res.ok) {
      const data = await res.json();
      const idFeatures = (data.features || []).filter(
        (f) => !f.properties?.countrycode || f.properties.countrycode === 'ID'
      );
      if (idFeatures.length) {
        return idFeatures.slice(0, 5).map((f) => ({
          lat: f.geometry.coordinates[1],
          lng: f.geometry.coordinates[0],
          label: formatPhotonLabel(f.properties || {}),
        }));
      }
    }
  } catch {
    // Fall through to Nominatim
  }

  try {
    const url = `${NOMINATIM_BASE}/search?format=json&limit=5&countrycodes=id&q=${encodeURIComponent(q)}`;
    const res = await fetch(url, { signal: AbortSignal.timeout(5000) });
    if (!res.ok) return [];
    const items = await res.json();
    return items.map((item) => ({
      lat: Number(item.lat),
      lng: Number(item.lon),
      label: item.display_name.split(',').slice(0, 3).join(', ').trim(),
    }));
  } catch {
    return [];
  }
}

/**
 * Geocode a single address/place name to its best matching point.
 */
export async function geocodeAddress(query, near) {
  const results = await searchPlaces(query, near);
  return results[0] || null;
}

/**
 * Fetch multi-waypoint route legs and polyline for motorcycle touring.
 * Tries OSRM (avoiding motorway where supported), falling back to straight-line estimation.
 */
export async function fetchTouringRoute(orderedPoints) {
  const coords = orderedPoints.map((p) => `${p.lng},${p.lat}`).join(';');
  const urls = [
    `${OSRM_BASE}/route/v1/driving/${coords}?overview=full&geometries=geojson&exclude=motorway`,
    `${OSRM_BASE}/route/v1/driving/${coords}?overview=full&geometries=geojson`,
  ];

  for (const url of urls) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(8000) });
      if (!res.ok) continue;
      const data = await res.json();
      const route = data.routes?.[0];
      if (data.code !== 'Ok' || !route?.legs?.length) continue;
      return {
        legs: route.legs.map((leg) => ({
          distanceMeters: Math.round(leg.distance),
          durationSec: Math.round(leg.duration),
        })),
        geometry: route.geometry.coordinates.map(([lng, lat]) => [lat, lng]),
        source: url.includes('exclude=motorway') ? 'osrm-nontol' : 'osrm',
      };
    } catch {
      // Try next URL or fallback
    }
  }

  const legs = [];
  for (let i = 0; i < orderedPoints.length - 1; i++) {
    const dist = Math.round(haversineMeters(orderedPoints[i], orderedPoints[i + 1]) * 1.35);
    legs.push({
      distanceMeters: dist,
      durationSec: Math.round(dist / (45 / 3.6)), // ~45 km/h touring average
    });
  }
  return {
    legs,
    geometry: orderedPoints.map((p) => [p.lat, p.lng]),
    source: 'fallback',
  };
}

const POI_FILTERS = {
  spbu: '["amenity"="fuel"]',
  masjid: '["amenity"="place_of_worship"]["religion"="muslim"]',
  makan: '["amenity"~"restaurant|cafe|fast_food"]',
  bengkel: '["shop"~"motorcycle|car_repair"]',
};

/**
 * Search helpful touring POIs (SPBU, Masjid, Makan, Bengkel) around route waypoints via Overpass.
 */
export async function fetchNearbyPois(points, kind = 'spbu') {
  const filter = POI_FILTERS[kind] || POI_FILTERS.spbu;
  // Query around up to 4 evenly spaced waypoints (5 km radius) to keep Overpass fast.
  const sample = points.length <= 4
    ? points
    : [points[0], points[Math.floor(points.length / 3)], points[Math.floor((2 * points.length) / 3)], points[points.length - 1]];

  const clauses = sample
    .map((p) => `node${filter}(around:5000,${p.lat},${p.lng});`)
    .join('');
  const query = `[out:json][timeout:10];(${clauses});out body 20;`;

  try {
    const res = await fetch(OVERPASS_BASE, {
      method: 'POST',
      body: `data=${encodeURIComponent(query)}`,
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      signal: AbortSignal.timeout(10000),
    });
    if (!res.ok) return [];
    const data = await res.json();
    return (data.elements || []).slice(0, 15).map((el) => ({
      lat: el.lat,
      lng: el.lon,
      label: el.tags?.name || el.tags?.brand || kind.toUpperCase(),
      kind,
    }));
  } catch {
    return [];
  }
}

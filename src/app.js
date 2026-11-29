import { parseLocationInput } from './gmapsParser.js';
import { rankRoutes } from './routing.js';
import { fetchDistanceMatrix, fetchRouteGeometry, geocodeAddress } from './osrm.js';

const DEFAULT_DRIVER = { lat: -6.1754, lng: 106.8272, label: 'Posisi Driver' };

const state = {
  driver: { ...DEFAULT_DRIVER },
  points: {
    'o1-pickup': null,
    'o1-dropoff': null,
    'o2-pickup': null,
    'o2-dropoff': null,
  },
  pickingTarget: null,
  mode: 'nearest',
  activeStopIndex: 0,
  lastResult: null,
};

// --- Map Setup ---
const map = L.map('map', { zoomControl: true }).setView([DEFAULT_DRIVER.lat, DEFAULT_DRIVER.lng], 13);
L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
  attribution: '&copy; OpenStreetMap',
  maxZoom: 19,
}).addTo(map);

const markers = {};
let routeLayer = null;

function markerStyle(key) {
  if (key === 'driver') return { color: '#f3f5f0', fillColor: '#f3f5f0', radius: 8 };
  if (key.startsWith('o1')) return { color: '#00e676', fillColor: '#00e676', radius: 8 };
  return { color: '#ffb800', fillColor: '#ffb800', radius: 8 };
}

function setMapMarker(key, point, popupText) {
  if (markers[key]) map.removeLayer(markers[key]);
  const style = markerStyle(key);
  markers[key] = L.circleMarker([point.lat, point.lng], {
    color: style.color,
    fillColor: style.fillColor,
    fillOpacity: 0.9,
    weight: 2,
    radius: style.radius,
  })
    .bindPopup(popupText)
    .addTo(map);
}

setMapMarker('driver', state.driver, 'Posisi Driver');

function fitMapBounds() {
  const pts = [state.driver, ...Object.values(state.points).filter(Boolean)];
  if (pts.length > 1) {
    map.fitBounds(pts.map((p) => [p.lat, p.lng]), { padding: [30, 30] });
  } else {
    map.setView([state.driver.lat, state.driver.lng], 14);
  }
}

// --- Pin Picking ---
const mapBanner = document.getElementById('map-banner');
const mapBannerText = document.getElementById('map-banner-text');

function startPinMode(target, labelText) {
  state.pickingTarget = target;
  mapBannerText.textContent = `Ketuk peta untuk: ${labelText}`;
  mapBanner.classList.add('active');
  document.querySelectorAll('.btn-pin').forEach((b) => b.classList.remove('picking'));
  const btn = document.querySelector(`[data-target="${target}"]`) || document.getElementById('btn-pin-driver');
  if (btn) btn.classList.add('picking');
}

function stopPinMode() {
  state.pickingTarget = null;
  mapBanner.classList.remove('active');
  document.querySelectorAll('.btn-pin').forEach((b) => b.classList.remove('picking'));
}

document.getElementById('btn-cancel-pin').addEventListener('click', stopPinMode);
document.getElementById('btn-pin-driver').addEventListener('click', () => startPinMode('driver', 'Posisi Driver'));

document.querySelectorAll('.btn-pin[data-target]').forEach((btn) => {
  btn.addEventListener('click', () => {
    const target = btn.dataset.target;
    startPinMode(target, target.replace('-', ' ').toUpperCase());
  });
});

map.on('click', (e) => {
  if (!state.pickingTarget) return;
  const { lat, lng } = e.latlng;
  const pt = { lat: Number(lat.toFixed(6)), lng: Number(lng.toFixed(6)), label: 'Pin Peta' };

  if (state.pickingTarget === 'driver') {
    setDriverLocation(pt, 'Pin Peta');
  } else {
    setPointLocation(state.pickingTarget, pt, `${pt.lat}, ${pt.lng}`);
    document.getElementById(`${state.pickingTarget}-input`).value = `${pt.lat}, ${pt.lng}`;
  }
  stopPinMode();
});

function setDriverLocation(pt, sourceLabel) {
  state.driver = { ...pt, label: 'Driver' };
  document.getElementById('driver-status').textContent = `${sourceLabel}: ${pt.lat.toFixed(5)}, ${pt.lng.toFixed(5)}`;
  document.getElementById('driver-status').className = 'loc-status tabular ok';
  setMapMarker('driver', state.driver, 'Posisi Driver');
  fitMapBounds();
}

function setPointLocation(target, pt, displayLabel) {
  state.points[target] = { ...pt, label: displayLabel || pt.label || target };
  const statusEl = document.getElementById(`${target}-status`);
  statusEl.textContent = `OK: ${state.points[target].label} (${pt.lat.toFixed(5)}, ${pt.lng.toFixed(5)})`;
  statusEl.className = 'loc-status tabular ok';
  setMapMarker(target, state.points[target], `${target.toUpperCase()}: ${state.points[target].label}`);
  fitMapBounds();
}

// --- GPS & Demo ---
document.getElementById('btn-gps').addEventListener('click', () => {
  if (!navigator.geolocation) {
    alert('Browser tidak mendukung GPS.');
    return;
  }
  navigator.geolocation.getCurrentPosition(
    (pos) => setDriverLocation({ lat: pos.coords.latitude, lng: pos.coords.longitude }, 'GPS'),
    () => alert('Gagal mengambil lokasi GPS. Gunakan Pin Peta.'),
    { enableHighAccuracy: true, timeout: 6000 }
  );
});

document.getElementById('btn-demo').addEventListener('click', () => {
  setDriverLocation({ lat: -6.1944, lng: 106.8229 }, 'Contoh (Thamrin)');
  document.getElementById('o1-app').value = 'Gojek';
  document.getElementById('o1-type').value = 'makanan';
  document.getElementById('o2-app').value = 'Grab';
  document.getElementById('o2-type').value = 'barang';

  const demo = {
    'o1-pickup': { lat: -6.1865, lng: 106.8235, label: 'Resto Sabang' },
    'o1-dropoff': { lat: -6.2297, lng: 106.8295, label: 'Rumah Kuningan' },
    'o2-pickup': { lat: -6.2015, lng: 106.8165, label: 'Toko Tanah Abang' },
    'o2-dropoff': { lat: -6.2088, lng: 106.8456, label: 'Kantor Tebet' },
  };
  for (const [k, pt] of Object.entries(demo)) {
    document.getElementById(`${k}-input`).value = `${pt.lat}, ${pt.lng}`;
    setPointLocation(k, pt, pt.label);
  }
});

// --- Input parsing / Geocoding ---
async function resolveInput(target) {
  const raw = document.getElementById(`${target}-input`).value.trim();
  const statusEl = document.getElementById(`${target}-status`);
  if (!raw) {
    state.points[target] = null;
    statusEl.textContent = 'Belum diisi';
    statusEl.className = 'loc-status tabular err';
    return null;
  }

  const parsed = parseLocationInput(raw);
  if (parsed) {
    setPointLocation(target, parsed, `${parsed.lat}, ${parsed.lng}`);
    return state.points[target];
  }

  // If already resolved to a pin/geocoded point and input wasn't changed to new text, keep it;
  // otherwise geocode the address via Nominatim.
  statusEl.textContent = 'Mencari alamat...';
  statusEl.className = 'loc-status tabular';
  try {
    const geo = await geocodeAddress(raw);
    if (!geo) {
      statusEl.textContent = 'Alamat tidak ditemukan. Coba Pin Peta.';
      statusEl.className = 'loc-status tabular err';
      return null;
    }
    setPointLocation(target, geo, geo.label);
    return state.points[target];
  } catch {
    statusEl.textContent = 'Gagal mencari alamat. Gunakan link Maps atau Pin Peta.';
    statusEl.className = 'loc-status tabular err';
    return null;
  }
}

for (const target of ['o1-pickup', 'o1-dropoff', 'o2-pickup', 'o2-dropoff']) {
  document.getElementById(`${target}-input`).addEventListener('change', () => resolveInput(target));
}

// --- Mode Selection ---
document.getElementById('mode-grid').addEventListener('click', (e) => {
  const btn = e.target.closest('.mode-btn');
  if (!btn) return;
  state.mode = btn.dataset.mode;
  document.querySelectorAll('.mode-btn').forEach((b) => b.classList.remove('active'));
  btn.classList.add('active');
  if (state.lastResult) computeAndRender();
});

// --- Calculate & Render ---
function formatKm(meters) {
  return `${(meters / 1000).toFixed(1)} km`;
}

function formatMin(sec) {
  return `${Math.max(1, Math.round(sec / 60))} mnt`;
}

function gmapsNavUrl(pt) {
  return `https://www.google.com/maps/dir/?api=1&destination=${pt.lat},${pt.lng}&travelmode=two-wheeler`;
}

function wazeNavUrl(pt) {
  return `https://waze.com/ul?ll=${pt.lat},${pt.lng}&navigate=yes`;
}

async function computeAndRender() {
  const calcBtn = document.getElementById('btn-calc');
  calcBtn.disabled = true;
  calcBtn.textContent = 'Menghitung rute...';

  try {
    for (const target of ['o1-pickup', 'o1-dropoff', 'o2-pickup', 'o2-dropoff']) {
      if (!state.points[target]) await resolveInput(target);
    }

    if (Object.values(state.points).some((p) => !p)) {
      alert('Lengkapi keempat titik jemput dan antar terlebih dahulu.');
      return;
    }

    const orders = [
      {
        id: '1',
        app: document.getElementById('o1-app').value,
        type: document.getElementById('o1-type').value,
        pickup: state.points['o1-pickup'],
        dropoff: state.points['o1-dropoff'],
      },
      {
        id: '2',
        app: document.getElementById('o2-app').value,
        type: document.getElementById('o2-type').value,
        pickup: state.points['o2-pickup'],
        dropoff: state.points['o2-dropoff'],
      },
    ];

    const points = [
      state.driver,
      orders[0].pickup,
      orders[0].dropoff,
      orders[1].pickup,
      orders[1].dropoff,
    ];

    const matrix = await fetchDistanceMatrix(points);
    const modeKey = state.mode.startsWith('priority') ? 'priority' : state.mode;
    const priorityOrderId = state.mode === 'priority-2' ? '2' : '1';
    const foodWaitLimitMin = Number(document.getElementById('food-limit').value) || 15;

    const result = rankRoutes(state.driver, orders, matrix, {
      mode: modeKey,
      priorityOrderId,
      foodWaitLimitMin,
    });

    state.lastResult = result;
    state.activeStopIndex = 0;

    // Draw polyline on map
    const orderedPts = [state.driver, ...result.selected.sequence.map((s) => s.point)];
    const latlngs = await fetchRouteGeometry(orderedPts);
    if (routeLayer) map.removeLayer(routeLayer);
    routeLayer = L.polyline(latlngs, { color: '#00e676', weight: 4, opacity: 0.9 }).addTo(map);
    fitMapBounds();

    renderResults(result);
  } finally {
    calcBtn.disabled = false;
    calcBtn.textContent = 'Hitung Rute Gabungan';
  }
}

function renderResults(result) {
  const card = document.getElementById('results-card');
  card.classList.remove('hidden');

  document.getElementById('matrix-source').textContent =
    result.matrixSource === 'osrm' ? 'DATA JALAN OSRM' : 'ESTIMASI OFFLINE';

  // Comparison strip
  const { nearest, shortest, comparison } = result;
  const diffKm = (comparison.distanceDiffMeters / 1000).toFixed(1);
  const diffMin = Math.round(comparison.durationDiffSec / 60);
  const diffText =
    comparison.distanceDiffMeters > 100
      ? `Total terpendek lebih hemat ${diffKm} km (~${diffMin} mnt) dibanding Terdekat dulu.`
      : 'Urutan Terdekat dulu dan Total terpendek menghasilkan jarak yang sama.';

  document.getElementById('compare-strip').innerHTML = `
    <div class="compare-box ${state.mode === 'nearest' ? 'active' : ''}">
      <div class="compare-label">Terdekat dulu</div>
      <div class="compare-val tabular">${formatKm(nearest.totalDistance)} · ${formatMin(nearest.totalDuration)}</div>
    </div>
    <div class="compare-box ${state.mode === 'shortest' ? 'active' : ''}">
      <div class="compare-label">Total terpendek</div>
      <div class="compare-val tabular">${formatKm(shortest.totalDistance)} · ${formatMin(shortest.totalDuration)}</div>
    </div>
    <div class="compare-diff tabular">${diffText}</div>
  `;

  // Warnings
  const warningsBox = document.getElementById('warnings-box');
  warningsBox.innerHTML = result.warnings
    .map(
      (w) =>
        `<div class="warning-item ${w.type === 'food_wait' ? 'food' : ''}">${w.message}</div>`
    )
    .join('');

  renderStopList();
}

function renderStopList() {
  const seq = state.lastResult.selected.sequence;
  const delays = state.lastResult.selected.delays;
  const stopList = document.getElementById('stop-list');

  stopList.innerHTML = seq
    .map((leg, idx) => {
      const isDone = idx < state.activeStopIndex;
      const isActive = idx === state.activeStopIndex;
      const badgeClass = leg.orderId === '1' ? 'badge-o1' : 'badge-o2';
      const actionLabel = leg.kind === 'pickup' ? 'JEMPUT' : 'ANTAR';
      const delayObj = leg.kind === 'dropoff' ? delays.find((d) => d.orderId === leg.orderId) : null;
      const delayNote =
        delayObj && delayObj.delaySec >= 60
          ? ` · Telat +${Math.round(delayObj.delaySec / 60)} mnt vs solo`
          : '';

      return `
        <div class="stop-card ${isActive ? 'active' : ''} ${isDone ? 'completed' : ''}">
          <div class="stop-top">
            <span class="stop-num tabular">#${idx + 1} ${actionLabel} — ${leg.point.label}</span>
            <span class="${badgeClass}">${leg.app} (${leg.type})</span>
          </div>
          <div class="stop-meta tabular">
            Kaki ini: ${formatKm(leg.distanceMeters)} (${formatMin(leg.durationSec)}) · Total: ${formatKm(leg.cumulativeDistance)}${delayNote}
          </div>
          ${
            isActive
              ? `<div class="stop-actions">
                  <button type="button" class="btn-nav" data-nav="gmaps" data-idx="${idx}">Mulai (Maps)</button>
                  <button type="button" data-nav="waze" data-idx="${idx}">Waze</button>
                  <button type="button" class="btn-done" data-done="${idx}">Selesai</button>
                </div>`
              : ''
          }
        </div>
      `;
    })
    .join('');
}

document.getElementById('stop-list').addEventListener('click', (e) => {
  const navBtn = e.target.closest('[data-nav]');
  if (navBtn) {
    const idx = Number(navBtn.dataset.idx);
    const pt = state.lastResult.selected.sequence[idx].point;
    const url = navBtn.dataset.nav === 'waze' ? wazeNavUrl(pt) : gmapsNavUrl(pt);
    window.open(url, '_blank', 'noopener');
    return;
  }

  const doneBtn = e.target.closest('[data-done]');
  if (doneBtn) {
    state.activeStopIndex += 1;
    renderStopList();
  }
});

document.getElementById('btn-calc').addEventListener('click', computeAndRender);

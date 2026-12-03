import { parseLocationInput } from './gmapsParser.js';
import { rankRoutes } from './routing.js';
import { CORRIDORS, buildTouringPoints, buildTouringPlan } from './touring.js';
import {
  fetchDistanceMatrix,
  fetchNearbyPois,
  fetchRouteGeometry,
  fetchTouringRoute,
  geocodeAddress,
  searchPlaces,
} from './osrm.js';

const DEFAULT_DRIVER = { lat: -6.1754, lng: 106.8272, label: 'Posisi Driver' };
const ORDER_COLORS = ['#10b981', '#f59e0b', '#38bdf8', '#a855f7'];
const MAX_ORDERS = 4;

const state = {
  activeTab: 'ojol', // 'ojol' | 'touring'
  driver: { ...DEFAULT_DRIVER },
  nextOrderSeq: 3,
  orders: [
    { id: '1', app: 'Gojek', type: 'makanan', pickup: null, dropoff: null, pickupText: '', dropoffText: '' },
    { id: '2', app: 'Grab', type: 'barang', pickup: null, dropoff: null, pickupText: '', dropoffText: '' },
  ],
  touring: {
    origin: null,
    destination: null,
    corridorId: 'pantura',
    customWaypoints: [],
    lastPoints: [],
    pois: [],
    activePoiKind: null,
  },
  pickingTarget: null,
  mode: 'nearest',
  priorityOrderId: 'none',
  activeStopIndex: 0,
  lastResult: null,
};

// --- Map Setup (OpenStreetMap standard tiles, zero API key required) ---
const map = L.map('map', { zoomControl: true }).setView([DEFAULT_DRIVER.lat, DEFAULT_DRIVER.lng], 13);
L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
  attribution: '&copy; OpenStreetMap contributors',
  maxZoom: 19,
}).addTo(map);

const markerLayer = L.layerGroup().addTo(map);
const poiLayer = L.layerGroup().addTo(map);
let routeLayer = null;
let altRouteLayer = null;

function createPinIcon(text, bg) {
  return L.divIcon({
    className: '',
    html: `<div class="pin-badge" style="background:${bg};">${text}</div>`,
    iconSize: [32, 32],
    iconAnchor: [16, 16],
  });
}

function clearRoutes() {
  if (routeLayer) map.removeLayer(routeLayer);
  if (altRouteLayer) map.removeLayer(altRouteLayer);
  routeLayer = null;
  altRouteLayer = null;
}

function redrawMarkers() {
  markerLayer.clearLayers();

  if (state.activeTab === 'ojol') {
    L.marker([state.driver.lat, state.driver.lng], {
      icon: createPinIcon('DRV', '#f8fafc'),
    })
      .bindPopup('Posisi Driver')
      .addTo(markerLayer);

    state.orders.forEach((order, idx) => {
      const color = ORDER_COLORS[idx % ORDER_COLORS.length];
      if (order.pickup) {
        L.marker([order.pickup.lat, order.pickup.lng], {
          icon: createPinIcon(`${idx + 1}J`, color),
        })
          .bindPopup(`Order ${idx + 1} (${order.app}) — Jemput: ${order.pickup.label}`)
          .addTo(markerLayer);
      }
      if (order.dropoff) {
        L.marker([order.dropoff.lat, order.dropoff.lng], {
          icon: createPinIcon(`${idx + 1}A`, color),
        })
          .bindPopup(`Order ${idx + 1} (${order.app}) — Antar: ${order.dropoff.label}`)
          .addTo(markerLayer);
      }
    });
    return;
  }

  // Touring markers
  const { origin, destination, corridorId, customWaypoints } = state.touring;
  const middle = corridorId === 'custom' ? customWaypoints : CORRIDORS[corridorId].waypoints;
  if (origin) {
    L.marker([origin.lat, origin.lng], { icon: createPinIcon('A', '#10b981') })
      .bindPopup(`Asal: ${origin.label}`)
      .addTo(markerLayer);
  }
  middle.forEach((wp, i) => {
    L.marker([wp.lat, wp.lng], { icon: createPinIcon(`${i + 1}`, '#38bdf8') })
      .bindPopup(`Waypoint: ${wp.label}`)
      .addTo(markerLayer);
  });
  if (destination) {
    L.marker([destination.lat, destination.lng], { icon: createPinIcon('Z', '#f59e0b') })
      .bindPopup(`Tujuan: ${destination.label}`)
      .addTo(markerLayer);
  }
}

function fitMapBounds() {
  const pts = [];
  if (state.activeTab === 'ojol') {
    pts.push(state.driver);
    for (const o of state.orders) {
      if (o.pickup) pts.push(o.pickup);
      if (o.dropoff) pts.push(o.dropoff);
    }
  } else {
    const { origin, destination, corridorId, customWaypoints } = state.touring;
    if (origin) pts.push(origin);
    if (destination) pts.push(destination);
    const middle = corridorId === 'custom' ? customWaypoints : CORRIDORS[corridorId].waypoints;
    if (origin || destination) pts.push(...middle);
  }

  if (pts.length > 1) {
    map.fitBounds(pts.map((p) => [p.lat, p.lng]), { padding: [36, 36] });
  } else if (pts.length === 1) {
    map.setView([pts[0].lat, pts[0].lng], 13);
  } else {
    map.setView([state.driver.lat, state.driver.lng], 13);
  }
}

redrawMarkers();

// --- Mobile Preview & Tabs ---
const btnMobilePreview = document.getElementById('btn-mobile-preview');
btnMobilePreview.addEventListener('click', () => {
  const active = document.body.classList.toggle('mobile-preview');
  btnMobilePreview.classList.toggle('active-toggle', active);
  setTimeout(() => map.invalidateSize(), 60);
});

document.getElementById('app-tabs').addEventListener('click', (e) => {
  const btn = e.target.closest('[data-tab]');
  if (!btn) return;
  state.activeTab = btn.dataset.tab;
  document.querySelectorAll('#app-tabs .tab-btn').forEach((b) => b.classList.remove('active'));
  btn.classList.add('active');
  document.getElementById('view-ojol').classList.toggle('hidden', state.activeTab !== 'ojol');
  document.getElementById('view-touring').classList.toggle('hidden', state.activeTab !== 'touring');
  clearRoutes();
  poiLayer.clearLayers();
  redrawMarkers();
  fitMapBounds();
});

// --- Pin Picking ---
const mapBanner = document.getElementById('map-banner');
const mapBannerText = document.getElementById('map-banner-text');

function startPinMode(target, labelText) {
  state.pickingTarget = target;
  mapBannerText.textContent = `Ketuk peta untuk: ${labelText}`;
  mapBanner.classList.add('active');
}

function stopPinMode() {
  state.pickingTarget = null;
  mapBanner.classList.remove('active');
}

document.getElementById('btn-cancel-pin').addEventListener('click', stopPinMode);
document.getElementById('btn-pin-driver').addEventListener('click', () =>
  startPinMode({ type: 'driver' }, 'Posisi Driver')
);

map.on('click', (e) => {
  if (!state.pickingTarget) return;
  const pt = {
    lat: Number(e.latlng.lat.toFixed(6)),
    lng: Number(e.latlng.lng.toFixed(6)),
    label: 'Pin Peta',
  };

  if (state.pickingTarget.type === 'driver') {
    setDriverLocation(pt, 'Pin Peta');
  } else if (state.pickingTarget.type === 'order') {
    const { orderId, field } = state.pickingTarget;
    const order = state.orders.find((o) => o.id === orderId);
    if (order) {
      order[field] = pt;
      order[`${field}Text`] = `${pt.lat}, ${pt.lng}`;
      renderOrders();
      redrawMarkers();
      fitMapBounds();
    }
  } else if (state.pickingTarget.type === 'tour') {
    setTourEndpoint(state.pickingTarget.field, pt, `${pt.lat}, ${pt.lng}`);
  }
  stopPinMode();
});

function setDriverLocation(pt, sourceLabel) {
  state.driver = { ...pt, label: 'Driver' };
  const el = document.getElementById('driver-status');
  el.textContent = `${sourceLabel}: ${pt.lat.toFixed(5)}, ${pt.lng.toFixed(5)}`;
  el.className = 'loc-status tabular ok';
  redrawMarkers();
  fitMapBounds();
}

// --- Shared Helpers ---
function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function formatKm(meters) {
  return `${(meters / 1000).toFixed(1)} km`;
}

function formatDuration(sec) {
  const mins = Math.max(1, Math.round(sec / 60));
  if (mins < 60) return `${mins} mnt`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return m ? `${h}j ${m}m` : `${h} jam`;
}

function gmapsNavUrl(pt) {
  return `https://www.google.com/maps/dir/?api=1&destination=${pt.lat},${pt.lng}&travelmode=two-wheeler`;
}

function wazeNavUrl(pt) {
  return `https://waze.com/ul?ll=${pt.lat},${pt.lng}&navigate=yes`;
}

// ==========================================
// TAB 1: MULTI-ORDER OJOL
// ==========================================
const ordersContainer = document.getElementById('orders-container');
const prioritySelect = document.getElementById('priority-select');
const btnAddOrder = document.getElementById('btn-add-order');

function syncPriorityOptions() {
  const prev = state.priorityOrderId;
  prioritySelect.innerHTML =
    `<option value="none">Tidak ada</option>` +
    state.orders
      .map((o, idx) => `<option value="${o.id}">Order ${idx + 1} (${o.app})</option>`)
      .join('');
  if (state.orders.some((o) => o.id === prev)) {
    prioritySelect.value = prev;
  } else {
    state.priorityOrderId = 'none';
    prioritySelect.value = 'none';
  }
}

function renderOrders() {
  ordersContainer.innerHTML = state.orders
    .map((order, idx) => {
      const color = ORDER_COLORS[idx % ORDER_COLORS.length];
      return `
        <div class="card order-card" data-order-id="${order.id}" style="--order-color: ${color};">
          <div class="card-head">
            <div class="card-title-row">
              <span class="order-dot"></span>
              <span class="card-title">Order ${idx + 1}</span>
            </div>
            ${
              state.orders.length > 2
                ? `<button type="button" class="btn-sm btn-ghost-danger" data-remove-order="${order.id}">Hapus</button>`
                : ''
            }
          </div>

          <div class="row-2">
            <div>
              <label>Aplikasi</label>
              <select data-field="app" data-order="${order.id}">
                ${['Gojek', 'Grab', 'ShopeeFood', 'Maxim', 'Lainnya']
                  .map((a) => `<option value="${a}" ${order.app === a ? 'selected' : ''}>${a}</option>`)
                  .join('')}
              </select>
            </div>
            <div>
              <label>Jenis Order</label>
              <select data-field="type" data-order="${order.id}">
                ${[
                  ['makanan', 'Makanan'],
                  ['barang', 'Barang'],
                  ['penumpang', 'Penumpang'],
                ]
                  .map(([v, lbl]) => `<option value="${v}" ${order.type === v ? 'selected' : ''}>${lbl}</option>`)
                  .join('')}
              </select>
            </div>
          </div>

          ${renderLocField(order, 'pickup', 'Jemput')}
          ${renderLocField(order, 'dropoff', 'Antar')}
        </div>
      `;
    })
    .join('');

  btnAddOrder.classList.toggle('hidden', state.orders.length >= MAX_ORDERS);
  syncPriorityOptions();
}

function renderLocField(order, field, label) {
  const pt = order[field];
  const text = order[`${field}Text`] || '';
  const statusClass = pt ? 'ok' : '';
  const statusText = pt
    ? `Siap: ${pt.label} (${pt.lat.toFixed(4)}, ${pt.lng.toFixed(4)})`
    : 'Ketik nama tempat/alamat, link Maps, atau pilih Pin';

  return `
    <div class="loc-field">
      <label>${label} (nama tempat, alamat, atau link Maps)</label>
      <div class="loc-input-row">
        <input
          type="text"
          value="${escapeHtml(text)}"
          placeholder="Contoh: Stasiun Gambir / Grand Indonesia..."
          data-loc-input="${order.id}:${field}"
        />
        <button type="button" class="btn-sm" data-search-btn="${order.id}:${field}">Cari</button>
        <button type="button" class="btn-sm btn-pin" data-pin-btn="${order.id}:${field}">Pin</button>
      </div>
      <div class="suggestions hidden" data-suggestions="${order.id}:${field}"></div>
      <div class="loc-status ${statusClass}" data-status="${order.id}:${field}">${statusText}</div>
    </div>
  `;
}

const searchTimers = {};

function showSuggestions(key, items) {
  const box = ordersContainer.querySelector(`[data-suggestions="${key}"]`);
  if (!box) return;
  if (!items.length) {
    box.classList.add('hidden');
    box.innerHTML = '';
    return;
  }
  box.innerHTML = items
    .map(
      (item, i) =>
        `<button type="button" class="suggestion-item" data-pick="${key}:${i}">${escapeHtml(item.label)}</button>`
    )
    .join('');
  box._items = items;
  box.classList.remove('hidden');
}

function applyPointToOrder(orderId, field, pt, textVal) {
  const order = state.orders.find((o) => o.id === orderId);
  if (!order) return;
  order[field] = pt;
  order[`${field}Text`] = textVal ?? pt.label;
  const statusEl = ordersContainer.querySelector(`[data-status="${orderId}:${field}"]`);
  const inputEl = ordersContainer.querySelector(`[data-loc-input="${orderId}:${field}"]`);
  if (inputEl) inputEl.value = order[`${field}Text`];
  if (statusEl) {
    statusEl.textContent = `Siap: ${pt.label} (${pt.lat.toFixed(4)}, ${pt.lng.toFixed(4)})`;
    statusEl.className = 'loc-status ok';
  }
  showSuggestions(`${orderId}:${field}`, []);
  redrawMarkers();
  fitMapBounds();
}

async function resolveFieldQuery(orderId, field, showDropdown = false) {
  const key = `${orderId}:${field}`;
  const inputEl = ordersContainer.querySelector(`[data-loc-input="${key}"]`);
  const statusEl = ordersContainer.querySelector(`[data-status="${key}"]`);
  const order = state.orders.find((o) => o.id === orderId);
  if (!inputEl || !order) return null;

  const raw = inputEl.value.trim();
  order[`${field}Text`] = raw;

  if (!raw) {
    order[field] = null;
    if (statusEl) {
      statusEl.textContent = 'Belum diisi';
      statusEl.className = 'loc-status err';
    }
    showSuggestions(key, []);
    return null;
  }

  if (/maps\.app\.goo\.gl|goo\.gl\/maps/i.test(raw)) {
    order[field] = null;
    if (statusEl) {
      statusEl.textContent = 'Link pendek Maps tidak bisa dibaca browser — ketik nama tempat atau link panjang.';
      statusEl.className = 'loc-status err';
    }
    return null;
  }

  const parsed = parseLocationInput(raw);
  if (parsed) {
    const pt = { ...parsed, label: `${parsed.lat.toFixed(4)}, ${parsed.lng.toFixed(4)}` };
    applyPointToOrder(orderId, field, pt, raw);
    return pt;
  }

  if (statusEl) {
    statusEl.textContent = 'Mencari tempat...';
    statusEl.className = 'loc-status';
  }

  const results = await searchPlaces(raw, state.driver);
  if (!results.length) {
    if (statusEl) {
      statusEl.textContent = 'Tempat tidak ditemukan. Coba kata lain atau Pin Peta.';
      statusEl.className = 'loc-status err';
    }
    showSuggestions(key, []);
    return null;
  }

  if (showDropdown) {
    showSuggestions(key, results);
    if (statusEl) {
      statusEl.textContent = 'Pilih salah satu hasil di atas.';
      statusEl.className = 'loc-status';
    }
    return null;
  }

  applyPointToOrder(orderId, field, results[0], results[0].label);
  return results[0];
}

ordersContainer.addEventListener('input', (e) => {
  const input = e.target.closest('[data-loc-input]');
  if (!input) return;
  const [orderId, field] = input.dataset.locInput.split(':');
  const key = `${orderId}:${field}`;
  const order = state.orders.find((o) => o.id === orderId);
  if (order) {
    order[`${field}Text`] = input.value;
    order[field] = null;
  }

  clearTimeout(searchTimers[key]);
  const raw = input.value.trim();
  if (raw.length < 3) {
    showSuggestions(key, []);
    return;
  }
  searchTimers[key] = setTimeout(() => resolveFieldQuery(orderId, field, true), 350);
});

ordersContainer.addEventListener('keydown', (e) => {
  if (e.key !== 'Enter') return;
  const input = e.target.closest('[data-loc-input]');
  if (!input) return;
  e.preventDefault();
  const [orderId, field] = input.dataset.locInput.split(':');
  resolveFieldQuery(orderId, field, false);
});

ordersContainer.addEventListener('change', (e) => {
  const sel = e.target.closest('select[data-field]');
  if (!sel) return;
  const order = state.orders.find((o) => o.id === sel.dataset.order);
  if (!order) return;
  order[sel.dataset.field] = sel.value;
  syncPriorityOptions();
});

ordersContainer.addEventListener('click', (e) => {
  const pickBtn = e.target.closest('[data-pick]');
  if (pickBtn) {
    const [orderId, field, idxStr] = pickBtn.dataset.pick.split(':');
    const box = ordersContainer.querySelector(`[data-suggestions="${orderId}:${field}"]`);
    const item = box?._items?.[Number(idxStr)];
    if (item) applyPointToOrder(orderId, field, item, item.label);
    return;
  }

  const searchBtn = e.target.closest('[data-search-btn]');
  if (searchBtn) {
    const [orderId, field] = searchBtn.dataset.searchBtn.split(':');
    resolveFieldQuery(orderId, field, true);
    return;
  }

  const pinBtn = e.target.closest('[data-pin-btn]');
  if (pinBtn) {
    const [orderId, field] = pinBtn.dataset.pinBtn.split(':');
    const orderIdx = state.orders.findIndex((o) => o.id === orderId);
    startPinMode(
      { type: 'order', orderId, field },
      `Order ${orderIdx + 1} (${field === 'pickup' ? 'Jemput' : 'Antar'})`
    );
    return;
  }

  const removeBtn = e.target.closest('[data-remove-order]');
  if (removeBtn) {
    const id = removeBtn.dataset.removeOrder;
    state.orders = state.orders.filter((o) => o.id !== id);
    renderOrders();
    redrawMarkers();
    fitMapBounds();
  }
});

btnAddOrder.addEventListener('click', () => {
  if (state.orders.length >= MAX_ORDERS) return;
  state.orders.push({
    id: String(state.nextOrderSeq++),
    app: 'ShopeeFood',
    type: 'makanan',
    pickup: null,
    dropoff: null,
    pickupText: '',
    dropoffText: '',
  });
  renderOrders();
});

document.getElementById('mode-grid').addEventListener('click', (e) => {
  const btn = e.target.closest('.mode-btn');
  if (!btn) return;
  state.mode = btn.dataset.mode;
  document.querySelectorAll('.mode-btn').forEach((b) => b.classList.remove('active'));
  btn.classList.add('active');
  if (state.lastResult) computeAndRender();
});

prioritySelect.addEventListener('change', () => {
  state.priorityOrderId = prioritySelect.value;
  if (state.lastResult) computeAndRender();
});

async function computeAndRender() {
  const calcBtn = document.getElementById('btn-calc');
  calcBtn.disabled = true;
  calcBtn.textContent = 'Menghitung rute...';

  try {
    for (const order of state.orders) {
      if (!order.pickup) await resolveFieldQuery(order.id, 'pickup', false);
      if (!order.dropoff) await resolveFieldQuery(order.id, 'dropoff', false);
    }

    if (state.orders.some((o) => !o.pickup || !o.dropoff)) {
      alert('Lengkapi semua titik jemput dan antar terlebih dahulu.');
      return;
    }

    const points = [state.driver];
    for (const o of state.orders) {
      points.push(o.pickup, o.dropoff);
    }

    const matrix = await fetchDistanceMatrix(points);
    const activeMode = state.priorityOrderId !== 'none' ? 'priority' : state.mode;
    const foodWaitLimitMin = Number(document.getElementById('food-limit').value) || 15;

    const result = rankRoutes(state.driver, state.orders, matrix, {
      mode: activeMode,
      priorityOrderId: state.priorityOrderId,
      foodWaitLimitMin,
    });

    state.lastResult = result;
    state.activeStopIndex = 0;

    const orderedPts = [state.driver, ...result.selected.sequence.map((s) => s.point)];
    const latlngs = await fetchRouteGeometry(orderedPts);
    clearRoutes();
    routeLayer = L.polyline(latlngs, { color: '#10b981', weight: 4, opacity: 0.9 }).addTo(map);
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
    result.matrixSource === 'osrm' ? 'Data Jalan OSRM' : 'Estimasi Offline';

  const { nearest, shortest, comparison } = result;
  const diffKm = (comparison.distanceDiffMeters / 1000).toFixed(1);
  const diffMin = Math.round(comparison.durationDiffSec / 60);
  const diffText =
    comparison.distanceDiffMeters > 100
      ? `Total terpendek lebih hemat ${diffKm} km (~${diffMin} mnt) dibanding Terdekat dulu.`
      : 'Urutan Terdekat dulu dan Total terpendek menghasilkan jarak yang sama.';

  document.getElementById('compare-strip').innerHTML = `
    <div class="compare-box ${state.mode === 'nearest' && state.priorityOrderId === 'none' ? 'active' : ''}">
      <div class="compare-label">Terdekat dulu</div>
      <div class="compare-val tabular">${formatKm(nearest.totalDistance)} · ${formatDuration(nearest.totalDuration)}</div>
    </div>
    <div class="compare-box ${state.mode === 'shortest' && state.priorityOrderId === 'none' ? 'active' : ''}">
      <div class="compare-label">Total terpendek</div>
      <div class="compare-val tabular">${formatKm(shortest.totalDistance)} · ${formatDuration(shortest.totalDuration)}</div>
    </div>
    <div class="compare-diff">${diffText}</div>
  `;

  document.getElementById('warnings-box').innerHTML = result.warnings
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
      const color = ORDER_COLORS[leg.orderIndex % ORDER_COLORS.length];
      const actionLabel = leg.kind === 'pickup' ? 'Jemput' : 'Antar';
      const delayObj = leg.kind === 'dropoff' ? delays.find((d) => d.orderId === leg.orderId) : null;
      const delayNote =
        delayObj && delayObj.delaySec >= 60
          ? ` · Telat +${Math.round(delayObj.delaySec / 60)} mnt vs solo`
          : '';

      return `
        <div class="stop-card ${isActive ? 'active' : ''} ${isDone ? 'completed' : ''}">
          <div class="stop-top">
            <span class="stop-num">#${idx + 1} ${actionLabel} — ${escapeHtml(leg.point.label)}</span>
            <span class="app-pill" style="color:${color};">${leg.app} · ${leg.type}</span>
          </div>
          <div class="stop-meta tabular">
            Kaki ini: ${formatKm(leg.distanceMeters)} (${formatDuration(leg.durationSec)}) · Total: ${formatKm(leg.cumulativeDistance)}${delayNote}
          </div>
          ${
            isActive
              ? `<div class="stop-actions">
                  <button type="button" class="btn-nav" data-nav="gmaps" data-idx="${idx}">Mulai (Maps)</button>
                  <button type="button" data-nav="waze" data-idx="${idx}">Waze</button>
                  <button type="button" data-done="${idx}">Selesai</button>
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

// ==========================================
// TAB 2: TOURING MOTOR
// ==========================================
const tourCorridorSelect = document.getElementById('tour-corridor');
const tourCustomBox = document.getElementById('tour-custom-box');
const tourChips = document.getElementById('tour-waypoints-chips');

function renderTourWaypoints() {
  const { corridorId, customWaypoints } = state.touring;
  tourCustomBox.classList.toggle('hidden', corridorId !== 'custom');
  const list = corridorId === 'custom' ? customWaypoints : CORRIDORS[corridorId].waypoints;
  tourChips.innerHTML = list
    .map(
      (wp, idx) => `
      <span class="chip">
        <span>${escapeHtml(wp.label)}</span>
        ${corridorId === 'custom' ? `<button type="button" data-del-wp="${idx}">&times;</button>` : ''}
      </span>
    `
    )
    .join('');
}

function setTourEndpoint(field, pt, inputText) {
  state.touring[field] = pt;
  document.getElementById(`tour-${field === 'origin' ? 'origin' : 'dest'}-input`).value = inputText ?? pt.label;
  const statusEl = document.getElementById(`tour-${field === 'origin' ? 'origin' : 'dest'}-status`);
  statusEl.textContent = `Siap: ${pt.label} (${pt.lat.toFixed(4)}, ${pt.lng.toFixed(4)})`;
  statusEl.className = 'loc-status ok';
  document.getElementById(`tour-${field === 'origin' ? 'origin' : 'dest'}-suggestions`).classList.add('hidden');
  redrawMarkers();
  fitMapBounds();
}

async function resolveTourInput(field, showDropdown = false) {
  const prefix = field === 'origin' ? 'origin' : 'dest';
  const input = document.getElementById(`tour-${prefix}-input`);
  const statusEl = document.getElementById(`tour-${prefix}-status`);
  const sugBox = document.getElementById(`tour-${prefix}-suggestions`);
  const raw = input.value.trim();

  if (!raw) {
    state.touring[field] = null;
    statusEl.textContent = 'Belum diisi';
    statusEl.className = 'loc-status err';
    return null;
  }

  const parsed = parseLocationInput(raw);
  if (parsed) {
    const pt = { ...parsed, label: `${parsed.lat.toFixed(4)}, ${parsed.lng.toFixed(4)}` };
    setTourEndpoint(field, pt, raw);
    return pt;
  }

  statusEl.textContent = 'Mencari kota/tempat...';
  statusEl.className = 'loc-status';
  const results = await searchPlaces(raw, { lat: -7.15, lng: 109.5 });
  if (!results.length) {
    statusEl.textContent = 'Lokasi tidak ditemukan.';
    statusEl.className = 'loc-status err';
    sugBox.classList.add('hidden');
    return null;
  }

  if (showDropdown) {
    sugBox.innerHTML = results
      .map((item, i) => `<button type="button" class="suggestion-item" data-tour-pick="${field}:${i}">${escapeHtml(item.label)}</button>`)
      .join('');
    sugBox._items = results;
    sugBox.classList.remove('hidden');
    statusEl.textContent = 'Pilih salah satu hasil di atas.';
    return null;
  }

  setTourEndpoint(field, results[0], results[0].label);
  return results[0];
}

for (const field of ['origin', 'destination']) {
  const prefix = field === 'origin' ? 'origin' : 'dest';
  const input = document.getElementById(`tour-${prefix}-input`);
  const sugBox = document.getElementById(`tour-${prefix}-suggestions`);

  input.addEventListener('input', () => {
    state.touring[field] = null;
    clearTimeout(searchTimers[`tour-${field}`]);
    if (input.value.trim().length < 3) {
      sugBox.classList.add('hidden');
      return;
    }
    searchTimers[`tour-${field}`] = setTimeout(() => resolveTourInput(field, true), 350);
  });

  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      resolveTourInput(field, false);
    }
  });

  document.getElementById(`tour-${prefix}-search`).addEventListener('click', () => resolveTourInput(field, true));
  document.getElementById(`tour-${prefix}-pin`).addEventListener('click', () =>
    startPinMode({ type: 'tour', field }, field === 'origin' ? 'Titik Asal Touring' : 'Titik Tujuan Touring')
  );

  sugBox.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-tour-pick]');
    if (!btn) return;
    const [, idxStr] = btn.dataset.tourPick.split(':');
    const item = sugBox._items?.[Number(idxStr)];
    if (item) setTourEndpoint(field, item, item.label);
  });
}

tourCorridorSelect.addEventListener('change', () => {
  state.touring.corridorId = tourCorridorSelect.value;
  renderTourWaypoints();
  redrawMarkers();
  fitMapBounds();
});

document.getElementById('tour-wp-add').addEventListener('click', async () => {
  const input = document.getElementById('tour-wp-input');
  const q = input.value.trim();
  if (!q) return;
  const pt = parseLocationInput(q) || (await geocodeAddress(q, { lat: -7.15, lng: 109.5 }));
  if (!pt) {
    alert('Kota waypoint tidak ditemukan.');
    return;
  }
  state.touring.customWaypoints.push({ ...pt, label: pt.label || q });
  input.value = '';
  renderTourWaypoints();
  redrawMarkers();
  fitMapBounds();
});

tourChips.addEventListener('click', (e) => {
  const btn = e.target.closest('[data-del-wp]');
  if (!btn) return;
  state.touring.customWaypoints.splice(Number(btn.dataset.delWp), 1);
  renderTourWaypoints();
  redrawMarkers();
  fitMapBounds();
});

async function runTouringPlan(compareMode = false) {
  const btn = document.getElementById('btn-tour-calc');
  btn.disabled = true;
  btn.textContent = 'Menyusun etape...';

  try {
    if (!state.touring.origin) await resolveTourInput('origin', false);
    if (!state.touring.destination) await resolveTourInput('destination', false);
    if (!state.touring.origin || !state.touring.destination) {
      alert('Isi titik asal dan tujuan touring terlebih dahulu.');
      return;
    }

    const restMin = Number(document.getElementById('tour-rest').value) || 90;
    const points = buildTouringPoints(
      state.touring.origin,
      state.touring.destination,
      state.touring.corridorId,
      state.touring.customWaypoints
    );
    state.touring.lastPoints = points;

    const routeData = await fetchTouringRoute(points);
    const plan = buildTouringPlan(points, routeData.legs, restMin);

    clearRoutes();
    routeLayer = L.polyline(routeData.geometry, { color: '#10b981', weight: 4, opacity: 0.9 }).addTo(map);

    let comparisonHtml = `
      <div class="compare-box active">
        <div class="compare-label">${CORRIDORS[state.touring.corridorId].name}</div>
        <div class="compare-val tabular">${formatKm(plan.totalDistanceMeters)} · ${formatDuration(plan.totalDurationSec)}</div>
      </div>
      <div class="compare-box">
        <div class="compare-label">Etape & Istirahat</div>
        <div class="compare-val tabular">${plan.stages.length} etape · ${plan.restCount}x rehat</div>
      </div>
    `;

    if (compareMode) {
      const altId = state.touring.corridorId === 'pantura' ? 'selatan' : 'pantura';
      const altPts = buildTouringPoints(state.touring.origin, state.touring.destination, altId);
      const altRoute = await fetchTouringRoute(altPts);
      const altPlan = buildTouringPlan(altPts, altRoute.legs, restMin);
      altRouteLayer = L.polyline(altRoute.geometry, {
        color: '#f59e0b',
        weight: 3,
        dashArray: '6 6',
        opacity: 0.8,
      }).addTo(map);
      comparisonHtml = `
        <div class="compare-box active">
          <div class="compare-label">${CORRIDORS[state.touring.corridorId].name} (Utama)</div>
          <div class="compare-val tabular">${formatKm(plan.totalDistanceMeters)} · ${formatDuration(plan.totalDurationSec)}</div>
        </div>
        <div class="compare-box">
          <div class="compare-label">${CORRIDORS[altId].name} (Pembanding)</div>
          <div class="compare-val tabular">${formatKm(altPlan.totalDistanceMeters)} · ${formatDuration(altPlan.totalDurationSec)}</div>
        </div>
      `;
    }

    document.getElementById('tour-results-card').classList.remove('hidden');
    document.getElementById('tour-source').textContent =
      routeData.source === 'osrm-nontol'
        ? 'OSRM Non-Tol'
        : routeData.source === 'osrm'
        ? 'OSRM Jalan Raya'
        : 'Estimasi Offline';
    document.getElementById('tour-summary').innerHTML = comparisonHtml;

    document.getElementById('tour-stages-list').innerHTML = plan.stages
      .map(
        (st) => `
        <div class="stop-card">
          <div class="stop-top">
            <span class="stop-num">Etape ${st.index}: ${escapeHtml(st.from.label)} &rarr; ${escapeHtml(st.to.label)}</span>
            ${st.restRecommended ? `<span class="rest-badge">Istirahat</span>` : ''}
          </div>
          <div class="stop-meta tabular">
            Jarak: ${formatKm(st.distanceMeters)} (${formatDuration(st.durationSec)}) · Kumulatif: ${formatKm(st.cumulativeDistanceMeters)}
          </div>
          <div class="stop-actions" style="grid-template-columns: 1fr;">
            <button type="button" class="btn-nav" data-stage-nav="${st.to.lat},${st.to.lng}">Buka Navigasi ke ${escapeHtml(st.to.label)}</button>
          </div>
        </div>
      `
      )
      .join('');

    redrawMarkers();
    fitMapBounds();
  } finally {
    btn.disabled = false;
    btn.textContent = 'Susun Rencana Per Etape';
  }
}

document.getElementById('btn-tour-calc').addEventListener('click', () => runTouringPlan(false));
document.getElementById('btn-tour-compare').addEventListener('click', () => runTouringPlan(true));

document.getElementById('tour-stages-list').addEventListener('click', (e) => {
  const btn = e.target.closest('[data-stage-nav]');
  if (!btn) return;
  const [lat, lng] = btn.dataset.stageNav.split(',');
  window.open(`https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}&travelmode=two-wheeler`, '_blank', 'noopener');
});

document.getElementById('poi-bar').addEventListener('click', async (e) => {
  const btn = e.target.closest('[data-poi]');
  if (!btn) return;
  const kind = btn.dataset.poi;
  const poiStatus = document.getElementById('poi-status');

  if (!state.touring.lastPoints.length) {
    poiStatus.textContent = 'Susun rute touring dulu sebelum mencari titik bantu.';
    return;
  }

  document.querySelectorAll('.poi-btn').forEach((b) => b.classList.remove('active'));
  btn.classList.add('active');
  poiStatus.textContent = `Mencari ${kind.toUpperCase()} di sekitar rute...`;
  poiLayer.clearLayers();

  const pois = await fetchNearbyPois(state.touring.lastPoints, kind);
  if (!pois.length) {
    poiStatus.textContent = `Tidak ditemukan data ${kind.toUpperCase()} di sekitar waypoint atau server sibuk.`;
    return;
  }

  pois.forEach((p) => {
    L.circleMarker([p.lat, p.lng], {
      color: '#ffffff',
      fillColor: '#f59e0b',
      fillOpacity: 0.95,
      weight: 2,
      radius: 7,
    })
      .bindPopup(`<b>${escapeHtml(p.label)}</b><br><a href="https://www.google.com/maps/dir/?api=1&destination=${p.lat},${p.lng}&travelmode=two-wheeler" target="_blank" rel="noopener">Buka di Maps</a>`)
      .addTo(poiLayer);
  });
  poiStatus.textContent = `Menampilkan ${pois.length} titik ${kind.toUpperCase()} di peta (ketuk pin untuk detail).`;
});

// --- Shared Header GPS & Contoh ---
document.getElementById('btn-gps').addEventListener('click', () => {
  if (!navigator.geolocation) {
    alert('Browser tidak mendukung GPS.');
    return;
  }
  navigator.geolocation.getCurrentPosition(
    (pos) => {
      const pt = { lat: pos.coords.latitude, lng: pos.coords.longitude, label: 'Lokasi Saya' };
      if (state.activeTab === 'ojol') {
        setDriverLocation(pt, 'GPS');
      } else {
        setTourEndpoint('origin', pt, `${pt.lat.toFixed(4)}, ${pt.lng.toFixed(4)}`);
      }
    },
    () => alert('Gagal mengambil lokasi GPS. Gunakan Pin Peta.'),
    { enableHighAccuracy: true, timeout: 6000 }
  );
});

document.getElementById('btn-demo').addEventListener('click', () => {
  if (state.activeTab === 'ojol') {
    setDriverLocation({ lat: -6.1944, lng: 106.8229 }, 'Contoh (Thamrin)');
    state.orders = [
      {
        id: '1',
        app: 'Gojek',
        type: 'makanan',
        pickup: { lat: -6.1865, lng: 106.8235, label: 'Resto Sabang' },
        dropoff: { lat: -6.2297, lng: 106.8295, label: 'Kuningan' },
        pickupText: 'Resto Sabang',
        dropoffText: 'Kuningan',
      },
      {
        id: '2',
        app: 'Grab',
        type: 'barang',
        pickup: { lat: -6.2015, lng: 106.8165, label: 'Tanah Abang' },
        dropoff: { lat: -6.2088, lng: 106.8456, label: 'Tebet' },
        pickupText: 'Tanah Abang',
        dropoffText: 'Tebet',
      },
    ];
    state.nextOrderSeq = 3;
    renderOrders();
    redrawMarkers();
    fitMapBounds();
    return;
  }

  // Touring demo: Jakarta -> Yogyakarta via Pantura
  tourCorridorSelect.value = 'pantura';
  state.touring.corridorId = 'pantura';
  renderTourWaypoints();
  setTourEndpoint('origin', { lat: -6.1754, lng: 106.8272, label: 'Jakarta' }, 'Jakarta');
  setTourEndpoint('destination', { lat: -7.7956, lng: 110.3695, label: 'Yogyakarta' }, 'Yogyakarta');
});

// Initial render
renderOrders();
renderTourWaypoints();

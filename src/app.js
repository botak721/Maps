import { parseLocationInput } from './gmapsParser.js';
import { rankRoutes } from './routing.js';
import {
  fetchDistanceMatrix,
  fetchRouteGeometry,
  geocodeAddress,
  searchPlaces,
} from './osrm.js';

const DEFAULT_DRIVER = { lat: -6.1754, lng: 106.8272, label: 'Posisi Driver' };
const ORDER_COLORS = ['#10b981', '#f59e0b', '#38bdf8', '#a855f7'];
const MAX_ORDERS = 4;

const state = {
  driver: { ...DEFAULT_DRIVER },
  nextOrderSeq: 3,
  orders: [
    { id: '1', app: 'Gojek', type: 'makanan', pickup: null, dropoff: null, pickupText: '', dropoffText: '' },
    { id: '2', app: 'Grab', type: 'barang', pickup: null, dropoff: null, pickupText: '', dropoffText: '' },
  ],
  pickingTarget: null, // { type: 'driver' } | { type: 'order', orderId, field }
  mode: 'nearest', // 'nearest' | 'shortest' | 'priority'
  priorityOrderId: 'none',
  activeStopIndex: 0,
  lastResult: null,
};

// --- Map Setup ---
const map = L.map('map', { zoomControl: true }).setView([DEFAULT_DRIVER.lat, DEFAULT_DRIVER.lng], 13);
L.tileLayer('https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png', {
  attribution: '&copy; OpenStreetMap &copy; CARTO',
  maxZoom: 19,
}).addTo(map);

let markerLayer = L.layerGroup().addTo(map);
let routeLayer = null;

function createPinIcon(text, bg) {
  return L.divIcon({
    className: '',
    html: `<div class="pin-badge" style="background:${bg};">${text}</div>`,
    iconSize: [32, 32],
    iconAnchor: [16, 16],
  });
}

function redrawMarkers() {
  markerLayer.clearLayers();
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
}

function fitMapBounds() {
  const pts = [state.driver];
  for (const o of state.orders) {
    if (o.pickup) pts.push(o.pickup);
    if (o.dropoff) pts.push(o.dropoff);
  }
  if (pts.length > 1) {
    map.fitBounds(pts.map((p) => [p.lat, p.lng]), { padding: [36, 36] });
  } else {
    map.setView([state.driver.lat, state.driver.lng], 14);
  }
}

redrawMarkers();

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
  } else {
    const { orderId, field } = state.pickingTarget;
    const order = state.orders.find((o) => o.id === orderId);
    if (order) {
      order[field] = pt;
      order[`${field}Text`] = `${pt.lat}, ${pt.lng}`;
      renderOrders();
      redrawMarkers();
      fitMapBounds();
    }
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

// --- Orders Rendering & Autocomplete ---
const ordersContainer = document.getElementById('orders-container');
const prioritySelect = document.getElementById('priority-select');
const btnAddOrder = document.getElementById('btn-add-order');

function syncPriorityOptions() {
  const prev = state.priorityOrderId;
  prioritySelect.innerHTML = `<option value="none">Tidak ada</option>` +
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

          ${renderLocField(order, idx, 'pickup', 'Jemput')}
          ${renderLocField(order, idx, 'dropoff', 'Antar')}
        </div>
      `;
    })
    .join('');

  btnAddOrder.classList.toggle('hidden', state.orders.length >= MAX_ORDERS);
  syncPriorityOptions();
}

function renderLocField(order, idx, field, label) {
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

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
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
});

// --- Mode & Priority ---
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
    const activeMode =
      state.priorityOrderId !== 'none' ? 'priority' : state.mode;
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
    if (routeLayer) map.removeLayer(routeLayer);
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
      <div class="compare-val tabular">${formatKm(nearest.totalDistance)} · ${formatMin(nearest.totalDuration)}</div>
    </div>
    <div class="compare-box ${state.mode === 'shortest' && state.priorityOrderId === 'none' ? 'active' : ''}">
      <div class="compare-label">Total terpendek</div>
      <div class="compare-val tabular">${formatKm(shortest.totalDistance)} · ${formatMin(shortest.totalDuration)}</div>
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
            Kaki ini: ${formatKm(leg.distanceMeters)} (${formatMin(leg.durationSec)}) · Total: ${formatKm(leg.cumulativeDistance)}${delayNote}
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

// Initial render
renderOrders();

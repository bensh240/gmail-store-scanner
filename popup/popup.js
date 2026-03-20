// ============================================================
// Popup JS — Full UI Logic
// ============================================================

// ── State ────────────────────────────────────────────────────
let state = {
  pendingStores: [],
  watchlist: [],
  blacklist: [],
  scanLog: [],
  settings: {},
};

// ── Init ────────────────────────────────────────────────────
document.addEventListener('DOMContentLoaded', async () => {
  await loadState();
  setupTabs();
  setupEventListeners();
  renderAll();
  setDefaultDates();
});

async function loadState() {
  const data = await chrome.storage.local.get([
    'pendingStores', 'watchlist', 'blacklist', 'scanLog', 'settings'
  ]);
  state.pendingStores = data.pendingStores || [];
  state.watchlist = data.watchlist || [];
  state.blacklist = data.blacklist || [];
  state.scanLog = data.scanLog || [];
  state.settings = data.settings || {};
}

// ── Tabs ─────────────────────────────────────────────────────
function setupTabs() {
  document.querySelectorAll('.tab').forEach(tab => {
    tab.addEventListener('click', () => {
      document.querySelectorAll('.tab').forEach(t => t.classList.remove('active'));
      document.querySelectorAll('.tab-content').forEach(c => c.classList.remove('active'));
      tab.classList.add('active');
      document.getElementById(`tab-${tab.dataset.tab}`).classList.add('active');
    });
  });
}

// ── Event Listeners ──────────────────────────────────────────
function setupEventListeners() {
  // Auto scan toggle
  document.getElementById('btnAutoScan').addEventListener('click', toggleAutoScan);

  // Quick scan
  document.getElementById('btnQuickScan').addEventListener('click', runQuickScan);

  // Date range scan
  document.getElementById('btnRangeScan').addEventListener('click', runRangeScan);

  // Pending actions
  document.getElementById('btnAddAll').addEventListener('click', addAllToWatchlist);
  document.getElementById('btnClearPending').addEventListener('click', clearPending);

  // Export
  document.getElementById('btnExport').addEventListener('click', exportCSV);

  // Settings
  document.getElementById('btnSaveKey').addEventListener('click', saveApiKey);
  document.getElementById('scanInterval').addEventListener('change', updateInterval);
}

// ── Render All ───────────────────────────────────────────────
function renderAll() {
  renderPending();
  renderWatchlist();
  renderBlacklist();
  renderScanLog();
  renderSettings();
  updateCounts();
  updateAutoScanBadge();
}

// ── Render Pending ───────────────────────────────────────────
function renderPending() {
  const list = document.getElementById('pendingList');
  const empty = document.getElementById('pendingEmpty');
  list.innerHTML = '';

  if (state.pendingStores.length === 0) {
    list.classList.add('hidden');
    empty.classList.remove('hidden');
    return;
  }

  list.classList.remove('hidden');
  empty.classList.add('hidden');

  state.pendingStores.forEach(store => {
    list.appendChild(createStoreItem(store, 'pending'));
  });
}

// ── Render Watchlist ─────────────────────────────────────────
function renderWatchlist() {
  const list = document.getElementById('watchlistList');
  const empty = document.getElementById('watchlistEmpty');
  list.innerHTML = '';

  if (state.watchlist.length === 0) {
    list.classList.add('hidden');
    empty.classList.remove('hidden');
    return;
  }

  list.classList.remove('hidden');
  empty.classList.add('hidden');

  state.watchlist.forEach(store => {
    list.appendChild(createStoreItem(store, 'watchlist'));
  });
}

// ── Render Blacklist ─────────────────────────────────────────
function renderBlacklist() {
  const list = document.getElementById('blacklistList');
  list.innerHTML = '';
  state.blacklist.forEach(store => {
    list.appendChild(createStoreItem(store, 'blacklist'));
  });
}

// ── Create Store Item ────────────────────────────────────────
function createStoreItem(store, context) {
  const item = document.createElement('div');
  item.className = 'store-item';

  const initials = store.name.slice(0, 2).toUpperCase();
  const category = store.category || 'other';
  const categoryEmoji = { fashion: '👗', food: '🍔', tech: '💻', other: '🏪' }[category] || '🏪';

  item.innerHTML = `
    <div class="store-icon">${initials}</div>
    <div class="store-info">
      <div class="store-name">${escapeHtml(store.name)}</div>
      <div class="store-meta">${categoryEmoji} ${category}${store.addedAt ? ` · ${formatDate(store.addedAt)}` : ''}</div>
    </div>
    <div class="store-actions">${getActionsHtml(context, store)}</div>
  `;

  // Wire up buttons
  if (context === 'pending') {
    item.querySelector('.btn-success').addEventListener('click', () => moveStore(store, 'pending', 'watchlist'));
    item.querySelector('.btn-danger').addEventListener('click', () => moveStore(store, 'pending', 'blacklist'));
  } else if (context === 'watchlist') {
    item.querySelector('.btn-danger').addEventListener('click', () => moveStore(store, 'watchlist', 'blacklist'));
  } else if (context === 'blacklist') {
    item.querySelector('.btn-success').addEventListener('click', () => moveStore(store, 'blacklist', 'watchlist'));
    item.querySelector('.btn-ghost').addEventListener('click', () => removeStore(store, 'blacklist'));
  }

  return item;
}

function getActionsHtml(context, store) {
  const emailBtn = store.gmailUrl
    ? `<a href="${store.gmailUrl}" target="_blank" class="btn btn-ghost btn-icon" title="Open source email">✉️</a>`
    : '';

  if (context === 'pending') {
    return `
      ${emailBtn}
      <button class="btn btn-success" title="Add to Watchlist">✓</button>
      <button class="btn btn-danger" title="Blacklist">✕</button>
    `;
  }
  if (context === 'watchlist') {
    return `
      ${emailBtn}
      <button class="btn btn-danger btn-icon" title="Blacklist">🚫</button>
    `;
  }
  if (context === 'blacklist') {
    return `
      ${emailBtn}
      <button class="btn btn-success btn-sm" title="Move to Watchlist">↩</button>
      <button class="btn btn-ghost btn-sm" title="Remove">✕</button>
    `;
  }
  return '';
}

// ── Store Actions ────────────────────────────────────────────
async function moveStore(store, from, to) {
  // Remove from source
  state[from === 'pending' ? 'pendingStores' : from] =
    (state[from === 'pending' ? 'pendingStores' : from]).filter(
      s => s.name.toLowerCase() !== store.name.toLowerCase()
    );

  // Add to destination
  const dest = to === 'pending' ? 'pendingStores' : to;
  if (!state[dest].find(s => s.name.toLowerCase() === store.name.toLowerCase())) {
    state[dest].push({ ...store, movedAt: new Date().toISOString() });
  }

  await saveState();
  renderAll();
}

async function removeStore(store, from) {
  const key = from === 'pending' ? 'pendingStores' : from;
  state[key] = state[key].filter(s => s.name.toLowerCase() !== store.name.toLowerCase());
  await saveState();
  renderAll();
}

async function addAllToWatchlist() {
  const toAdd = state.pendingStores.filter(
    s => !state.watchlist.find(w => w.name.toLowerCase() === s.name.toLowerCase())
  );
  state.watchlist = [...state.watchlist, ...toAdd.map(s => ({ ...s, movedAt: new Date().toISOString() }))];
  state.pendingStores = [];
  await saveState();
  renderAll();
}

async function clearPending() {
  state.pendingStores = [];
  await saveState();
  renderPending();
  updateCounts();
}

// ── Scan Actions ─────────────────────────────────────────────
async function runQuickScan() {
  const btn = document.getElementById('btnQuickScan');
  btn.disabled = true;
  btn.textContent = '⏳ Scanning...';

  try {
    const res = await chrome.runtime.sendMessage({ type: 'SCAN_NEW_EMAILS' });
    await loadState();
    renderAll();

    btn.textContent = res.newStores?.length > 0
      ? `✅ Found ${res.newStores.length} new store${res.newStores.length > 1 ? 's' : ''}!`
      : '✅ No new stores found';

    setTimeout(() => {
      btn.disabled = false;
      btn.textContent = '🔍 Scan New Emails';
    }, 2500);
  } catch (err) {
    btn.disabled = false;
    btn.textContent = '❌ Error — try again';
    console.error(err);
  }
}

async function runRangeScan() {
  const from = document.getElementById('scanFrom').value;
  const to = document.getElementById('scanTo').value;

  if (!from || !to) {
    alert('Please select both start and end dates.');
    return;
  }

  const btn = document.getElementById('btnRangeScan');
  const progress = document.getElementById('scanProgress');
  const progressLabel = document.getElementById('progressLabel');

  btn.disabled = true;
  progress.classList.remove('hidden');
  progressLabel.textContent = 'Scanning emails...';

  try {
    const res = await chrome.runtime.sendMessage({
      type: 'SCAN_DATE_RANGE',
      startDate: from,
      endDate: to,
    });

    progress.classList.add('hidden');
    await loadState();
    renderAll();

    btn.textContent = `✅ Found ${res.newStores?.length || 0} stores in ${res.emailsScanned || 0} emails`;
    setTimeout(() => {
      btn.disabled = false;
      btn.textContent = '📅 Scan Date Range';
    }, 3000);
  } catch (err) {
    progress.classList.add('hidden');
    btn.disabled = false;
    btn.textContent = '❌ Error — try again';
    console.error(err);
  }
}

// ── Scan Log ─────────────────────────────────────────────────
function renderScanLog() {
  const log = document.getElementById('scanLog');
  log.innerHTML = '';

  if (state.scanLog.length === 0) {
    log.innerHTML = '<p style="color:#444;font-size:11px">No scans yet.</p>';
    return;
  }

  state.scanLog.slice(0, 10).forEach(entry => {
    const item = document.createElement('div');
    item.className = 'log-item';
    item.innerHTML = `
      <span>${formatDate(entry.timestamp)} ${entry.isManual ? '· Manual' : '· Auto'}</span>
      <span class="log-found">+${entry.newStoresFound} stores · ${entry.emailsScanned} emails</span>
    `;
    log.appendChild(item);
  });
}

// ── Settings ─────────────────────────────────────────────────
function renderSettings() {
  if (state.settings.claudeApiKey) {
    document.getElementById('claudeApiKey').value = state.settings.claudeApiKey;
  }
  if (state.settings.scanIntervalMinutes) {
    document.getElementById('scanInterval').value = state.settings.scanIntervalMinutes;
  }
}

async function saveApiKey() {
  const key = document.getElementById('claudeApiKey').value.trim();
  state.settings.claudeApiKey = key;
  await chrome.storage.local.set({ settings: state.settings });

  const btn = document.getElementById('btnSaveKey');
  btn.textContent = '✅ Saved!';
  setTimeout(() => btn.textContent = 'Save Key', 2000);
}

async function updateInterval() {
  const minutes = parseInt(document.getElementById('scanInterval').value);
  state.settings.scanIntervalMinutes = minutes;
  await chrome.storage.local.set({ settings: state.settings });
  await chrome.runtime.sendMessage({ type: 'UPDATE_INTERVAL', minutes });
}

// ── Auto Scan Toggle ─────────────────────────────────────────
async function toggleAutoScan() {
  state.settings.autoScan = !state.settings.autoScan;
  await chrome.storage.local.set({ settings: state.settings });
  updateAutoScanBadge();
}

function updateAutoScanBadge() {
  const btn = document.getElementById('btnAutoScan');
  const on = state.settings.autoScan !== false;
  btn.textContent = `Auto: ${on ? 'ON' : 'OFF'}`;
  btn.className = `badge ${on ? 'badge-active' : 'badge-inactive'}`;
}

// ── Export CSV ───────────────────────────────────────────────
function exportCSV() {
  const rows = [['Name', 'Category', 'Added At']];
  state.watchlist.forEach(s => {
    rows.push([s.name, s.category || 'other', s.addedAt || '']);
  });
  const csv = rows.map(r => r.map(v => `"${v}"`).join(',')).join('\n');
  const blob = new Blob([csv], { type: 'text/csv' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'store-watchlist.csv';
  a.click();
}

// ── Helpers ──────────────────────────────────────────────────
async function saveState() {
  await chrome.storage.local.set({
    pendingStores: state.pendingStores,
    watchlist: state.watchlist,
    blacklist: state.blacklist,
  });
}

function updateCounts() {
  document.getElementById('pendingCount').textContent = state.pendingStores.length;
  document.getElementById('watchlistCount').textContent = state.watchlist.length;
  chrome.action.setBadgeText({ text: state.pendingStores.length > 0 ? String(state.pendingStores.length) : '' });
}

function setDefaultDates() {
  const today = new Date().toISOString().split('T')[0];
  const monthAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString().split('T')[0];
  document.getElementById('scanFrom').value = monthAgo;
  document.getElementById('scanTo').value = today;
}

function formatDate(iso) {
  const d = new Date(iso);
  return d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short' });
}

function escapeHtml(text) {
  const div = document.createElement('div');
  div.textContent = text;
  return div.innerHTML;
}
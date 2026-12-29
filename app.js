(() => {
  'use strict';

  /* ==========================================================================
     Config & State (Zero hardcoded URLs, keys, or sample suppliers)
     ========================================================================== */

  const STORAGE_KEY = 'rr_liquidation_suppliers_v1';
  const SYNC_CONFIG_KEY = 'rr_liquidation_sync_config_v1';
  const SYNC_META_KEY = 'rr_liquidation_sync_meta_v1';

  const DEFAULT_STATUS_LIST = [
    'Qualified',
    'Contacted',
    'Retry / No Answer',
    'Completed',
    'Uncontacted',
  ];

  const STREET_ABBR_MAP = {
    north: 'n',
    south: 's',
    east: 'e',
    west: 'w',
    street: 'st',
    avenue: 'ave',
    road: 'rd',
    drive: 'dr',
    boulevard: 'blvd',
    lane: 'ln',
    court: 'ct',
    place: 'pl',
    pike: 'pk',
    highway: 'hwy',
    suite: 'ste',
    unit: 'unit',
    pennsylvania: 'pa',
  };

  let suppliers = [];
  let filters = {
    search: '',
    status: 'All',
    town: 'All',
    manifestsOnly: false,
    inspectionOnly: false,
  };

  let syncConfig = {
    csvUrl: '',
    appsScriptUrl: '',
    apiKey: '',
    autoSyncOnOpen: true,
  };

  let syncMeta = {
    lastSyncedAt: '',
    lastSource: '',
    lastError: '',
    pendingCount: 0,
  };

  let isSyncing = false;
  let confirmCallback = null;
  let toastTimer = null;
  const noteTimers = new Map();
  const pushTimers = new Map();

  /* ==========================================================================
     DOM References
     ========================================================================== */

  const els = {
    csvFileInput: document.getElementById('csvFileInput'),
    headerImportBtn: document.getElementById('headerImportBtn'),
    emptyImportBtn: document.getElementById('emptyImportBtn'),
    emptySyncBtn: document.getElementById('emptySyncBtn'),
    headerSupplierCount: document.getElementById('headerSupplierCount'),
    headerSupplierLabel: document.getElementById('headerSupplierLabel'),
    menuToggleBtn: document.getElementById('menuToggleBtn'),
    headerMenu: document.getElementById('headerMenu'),
    menuSyncNowBtn: document.getElementById('menuSyncNowBtn'),
    menuSyncModeBadge: document.getElementById('menuSyncModeBadge'),
    menuSyncSettingsBtn: document.getElementById('menuSyncSettingsBtn'),
    menuImportCsvBtn: document.getElementById('menuImportCsvBtn'),
    menuExportCsvBtn: document.getElementById('menuExportCsvBtn'),
    menuClearAllBtn: document.getElementById('menuClearAllBtn'),
    syncDot: document.getElementById('syncDot'),
    syncStatusLabel: document.getElementById('syncStatusLabel'),
    lastSyncedLabel: document.getElementById('lastSyncedLabel'),
    syncNowBtn: document.getElementById('syncNowBtn'),
    syncNowLabel: document.getElementById('syncNowLabel'),
    openSyncSettingsBtn: document.getElementById('openSyncSettingsBtn'),
    statsGrid: document.getElementById('statsGrid'),
    statusPillsBar: document.getElementById('statusPillsBar'),
    searchInput: document.getElementById('searchInput'),
    clearSearchBtn: document.getElementById('clearSearchBtn'),
    townFilter: document.getElementById('townFilter'),
    filterManifestsBtn: document.getElementById('filterManifestsBtn'),
    filterInspectionBtn: document.getElementById('filterInspectionBtn'),
    countManifests: document.getElementById('countManifests'),
    countInspection: document.getElementById('countInspection'),
    resultsBar: document.getElementById('resultsBar'),
    resultsMeta: document.getElementById('resultsMeta'),
    resetFiltersBtn: document.getElementById('resetFiltersBtn'),
    exportCsvBtn: document.getElementById('exportCsvBtn'),
    clearAllBtn: document.getElementById('clearAllBtn'),
    emptyState: document.getElementById('emptyState'),
    noMatchesState: document.getElementById('noMatchesState'),
    noMatchesResetBtn: document.getElementById('noMatchesResetBtn'),
    suppliersGrid: document.getElementById('suppliersGrid'),
    syncModal: document.getElementById('syncModal'),
    syncModalCloseBtn: document.getElementById('syncModalCloseBtn'),
    syncSettingsForm: document.getElementById('syncSettingsForm'),
    sheetCsvUrlInput: document.getElementById('sheetCsvUrlInput'),
    appsScriptUrlInput: document.getElementById('appsScriptUrlInput'),
    appsScriptKeyInput: document.getElementById('appsScriptKeyInput'),
    autoSyncOnOpenInput: document.getElementById('autoSyncOnOpenInput'),
    syncTestResult: document.getElementById('syncTestResult'),
    testSyncBtn: document.getElementById('testSyncBtn'),
    clearSyncSettingsBtn: document.getElementById('clearSyncSettingsBtn'),
    confirmModal: document.getElementById('confirmModal'),
    confirmTitle: document.getElementById('confirmTitle'),
    confirmMessage: document.getElementById('confirmMessage'),
    confirmCancelBtn: document.getElementById('confirmCancelBtn'),
    confirmOkBtn: document.getElementById('confirmOkBtn'),
    toast: document.getElementById('toast'),
  };

  /* ==========================================================================
     Utilities & Sanitization
     ========================================================================== */

  function generateId() {
    if (window.crypto && typeof window.crypto.randomUUID === 'function') {
      return `sup_${window.crypto.randomUUID()}`;
    }
    return `sup_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
  }

  function escapeHtml(value) {
    return String(value ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function normalizeName(name) {
    return String(name || '')
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function normalizeAddress(address) {
    const cleaned = String(address || '')
      .toLowerCase()
      .replace(/,\s*usa\s*$/i, '')
      .replace(/\b(\d{5})-\d{4}\b/g, '$1')
      .replace(/[^a-z0-9\s]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();

    if (!cleaned) return '';
    return cleaned
      .split(' ')
      .map((token) => STREET_ABBR_MAP[token] || token)
      .join(' ');
  }

  function extractTown(address) {
    const raw = String(address || '').trim();
    if (!raw) return 'Other';

    const paMatch = raw.match(/,\s*([^,]+?)\s*,\s*PA(?:\s+\d{5}(?:-\d{4})?)?(?:\s*,\s*USA)?\s*$/i);
    if (paMatch && paMatch[1]) {
      return paMatch[1].trim();
    }

    const parts = raw
      .split(',')
      .map((p) => p.trim())
      .filter((p) => p && !/^usa$/i.test(p) && !/^united states$/i.test(p));

    if (parts.length >= 2) {
      const candidate = parts[parts.length - 2];
      if (candidate && !/^\d/.test(candidate)) {
        return candidate;
      }
    }

    return 'Other';
  }

  function sanitizeExternalUrl(rawUrl) {
    const trimmed = String(rawUrl || '').trim();
    if (!trimmed) return '';

    let candidate = trimmed;
    if (!/^https?:\/\//i.test(candidate)) {
      if (/^[a-z0-9.-]+\.[a-z]{2,}/i.test(candidate)) {
        candidate = `https://${candidate}`;
      } else {
        return '';
      }
    }

    try {
      const parsed = new URL(candidate);
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
        return parsed.href;
      }
    } catch {
      return '';
    }
    return '';
  }

  function formatWebsiteLabel(url) {
    try {
      const host = new URL(url).hostname.replace(/^www\./i, '');
      return host || 'Visit Website';
    } catch {
      return 'Visit Website';
    }
  }

  function sanitizeTelHref(phone) {
    const raw = String(phone || '').trim();
    if (!raw) return '';
    const cleaned = raw.replace(/[^\d+]/g, '');
    if (cleaned.replace(/\D/g, '').length < 7) return '';
    return `tel:${cleaned}`;
  }

  function buildDirectionsUrl(supplier) {
    const direct = sanitizeExternalUrl(supplier.directionsUrl);
    if (direct) return direct;

    const query = [supplier.name, supplier.address].filter(Boolean).join(', ');
    if (!query) return 'https://www.google.com/maps';
    return `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(query)}`;
  }

  function parseBooleanFlag(val) {
    const str = String(val ?? '').trim().toLowerCase();
    return str === 'true' || str === 'yes' || str === '1' || str === 'y' || str === 'checked';
  }

  function formatRating(rawRating) {
    const str = String(rawRating ?? '').trim();
    if (!str) return '';
    const num = Number(str);
    if (!Number.isFinite(num) || num <= 0 || num > 5) return str;
    return num.toFixed(1);
  }

  function canonicalStatus(rawStatus) {
    const trimmed = String(rawStatus ?? '').trim();
    if (!trimmed) return 'Uncontacted';
    const lower = trimmed.toLowerCase();
    if (lower === 'uncontacted' || lower === 'new' || lower === 'not contacted' || lower === 'none') {
      return 'Uncontacted';
    }
    if (lower === 'qualified') return 'Qualified';
    if (lower === 'contacted') return 'Contacted';
    if (lower === 'completed' || lower === 'complete' || lower === 'done') return 'Completed';
    if (lower.includes('retry') || lower.includes('no answer') || lower.includes('voicemail')) {
      return trimmed === 'Retry / No Answer' ? trimmed : 'Retry / No Answer';
    }
    if (lower === 'disqualified' || lower === 'not a fit') return 'Disqualified';
    return trimmed;
  }

  function statusBadgeClass(status) {
    const s = canonicalStatus(status).toLowerCase();
    if (s === 'qualified') return 'badge-status-qualified';
    if (s === 'contacted') return 'badge-status-contacted';
    if (s.includes('retry') || s.includes('no answer')) return 'badge-status-retry';
    if (s === 'completed') return 'badge-status-completed';
    if (s === 'disqualified' || s === 'not a fit') return 'badge-status-disqualified';
    return 'badge-status-uncontacted';
  }

  function statCardModifier(status) {
    const s = canonicalStatus(status).toLowerCase();
    if (s === 'qualified') return 'stat-card-qualified';
    if (s === 'contacted') return 'stat-card-contacted';
    if (s.includes('retry') || s.includes('no answer')) return 'stat-card-retry';
    if (s === 'completed') return 'stat-card-completed';
    return 'stat-card-uncontacted';
  }

  function formatRelativeTime(iso) {
    if (!iso) return 'Never synced yet';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return 'Last synced recently';
    const diffSec = Math.floor((Date.now() - d.getTime()) / 1000);
    if (diffSec < 45) return 'Last synced just now';
    if (diffSec < 3600) {
      const m = Math.floor(diffSec / 60);
      return `Last synced ${m} min ago`;
    }
    if (diffSec < 86400) {
      return `Last synced ${d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`;
    }
    return `Last synced ${d.toLocaleDateString([], { month: 'short', day: 'numeric' })} ${d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`;
  }

  function getAllKnownStatuses() {
    const present = new Set();
    for (const s of suppliers) {
      present.add(canonicalStatus(s.status));
    }
    const ordered = [];
    for (const base of DEFAULT_STATUS_LIST) {
      if (base !== 'Completed' || present.has('Completed')) {
        ordered.push(base);
      }
    }
    // Include any additional custom statuses from the Google Sheet so zero records are hidden
    const extras = Array.from(present)
      .filter((st) => !ordered.includes(st))
      .sort((a, b) => a.localeCompare(b));
    return ordered.concat(extras);
  }

  function getSelectStatusOptions(currentStatus) {
    const base = ['Uncontacted', 'Qualified', 'Contacted', 'Retry / No Answer', 'Completed', 'Disqualified'];
    const cur = canonicalStatus(currentStatus);
    if (!base.includes(cur)) base.push(cur);
    return base;
  }

  /* ==========================================================================
     Persistence (localStorage)
     ========================================================================== */

  function normalizeSupplierRecord(item) {
    const address = String(item.address || '').trim();
    return {
      id: item.id || generateId(),
      name: String(item.name || '').trim(),
      address,
      town: String(item.town || extractTown(address)).trim() || 'Other',
      phone: String(item.phone || '').trim(),
      website: sanitizeExternalUrl(item.website),
      rating: String(item.rating ?? '').trim(),
      directionsUrl: sanitizeExternalUrl(item.directionsUrl),
      status: canonicalStatus(item.status),
      callDate: String(item.callDate || '').trim(),
      sellsPallets: String(item.sellsPallets || '').trim(),
      providesManifests: Boolean(item.providesManifests),
      allowsInspection: Boolean(item.allowsInspection),
      minimumOrder: String(item.minimumOrder || '').trim(),
      hours: String(item.hours || '').trim(),
      notes: String(item.notes || ''),
    };
  }

  function loadSuppliers() {
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) return [];
      return parsed.map(normalizeSupplierRecord);
    } catch {
      return [];
    }
  }

  function saveSuppliers() {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(suppliers));
    } catch {
      showToast('Could not save to device storage (storage may be full).');
    }
  }

  function loadSyncConfig() {
    try {
      const raw = window.localStorage.getItem(SYNC_CONFIG_KEY);
      if (!raw) return { ...syncConfig };
      const parsed = JSON.parse(raw);
      return {
        csvUrl: sanitizeExternalUrl(parsed.csvUrl),
        appsScriptUrl: sanitizeExternalUrl(parsed.appsScriptUrl),
        apiKey: String(parsed.apiKey || '').trim(),
        autoSyncOnOpen: parsed.autoSyncOnOpen !== false,
      };
    } catch {
      return { ...syncConfig };
    }
  }

  function saveSyncConfig() {
    try {
      window.localStorage.setItem(SYNC_CONFIG_KEY, JSON.stringify(syncConfig));
    } catch {
      showToast('Could not save sync settings on this device.');
    }
  }

  function loadSyncMeta() {
    try {
      const raw = window.localStorage.getItem(SYNC_META_KEY);
      if (!raw) return { ...syncMeta };
      const parsed = JSON.parse(raw);
      return {
        lastSyncedAt: String(parsed.lastSyncedAt || ''),
        lastSource: String(parsed.lastSource || ''),
        lastError: String(parsed.lastError || ''),
        pendingCount: Number(parsed.pendingCount || 0),
      };
    } catch {
      return { ...syncMeta };
    }
  }

  function saveSyncMeta() {
    try {
      window.localStorage.setItem(SYNC_META_KEY, JSON.stringify(syncMeta));
    } catch {
      // Ignore metadata write failure
    }
  }

  /* ==========================================================================
     RFC-4180 CSV Parser, Merge & Export
     ========================================================================== */

  function parseCsvRows(text) {
    const cleaned = String(text || '').replace(/^\uFEFF/, '');
    const rows = [];
    let row = [];
    let cell = '';
    let inQuotes = false;

    for (let i = 0; i < cleaned.length; i += 1) {
      const ch = cleaned[i];
      const next = cleaned[i + 1];

      if (inQuotes) {
        if (ch === '"' && next === '"') {
          cell += '"';
          i += 1;
        } else if (ch === '"') {
          inQuotes = false;
        } else {
          cell += ch;
        }
      } else if (ch === '"') {
        inQuotes = true;
      } else if (ch === ',') {
        row.push(cell);
        cell = '';
      } else if (ch === '\r') {
        if (next === '\n') i += 1;
        row.push(cell);
        rows.push(row);
        row = [];
        cell = '';
      } else if (ch === '\n') {
        row.push(cell);
        rows.push(row);
        row = [];
        cell = '';
      } else {
        cell += ch;
      }
    }

    if (cell.length > 0 || row.length > 0) {
      row.push(cell);
      rows.push(row);
    }

    return rows.filter((r) => r.some((val) => val.trim() !== ''));
  }

  function normalizeHeader(header) {
    return String(header || '')
      .trim()
      .toLowerCase()
      .replace(/[\s-]+/g, '_');
  }

  function findColumnIndex(headers, aliases) {
    for (const alias of aliases) {
      const idx = headers.indexOf(alias);
      if (idx !== -1) return idx;
    }
    return -1;
  }

  function buildSupplierObjectsFromRows(headers, dataRows) {
    const normHeaders = headers.map(normalizeHeader);
    const col = {
      name: findColumnIndex(normHeaders, ['name', 'supplier_name', 'supplier', 'business_name']),
      address: findColumnIndex(normHeaders, ['address', 'formatted_address', 'street_address']),
      phone: findColumnIndex(normHeaders, ['phone', 'phone_number', 'telephone']),
      website: findColumnIndex(normHeaders, ['website', 'url', 'website_uri', 'site']),
      rating: findColumnIndex(normHeaders, ['rating', 'google_rating', 'stars']),
      directionsUrl: findColumnIndex(normHeaders, ['directions_url', 'directions', 'maps_url', 'google_maps_url']),
      town: findColumnIndex(normHeaders, ['town', 'city']),
      status: findColumnIndex(normHeaders, ['status', 'lead_status', 'call_status']),
      callDate: findColumnIndex(normHeaders, ['call_date', 'last_call_date', 'date_called']),
      sellsPallets: findColumnIndex(normHeaders, ['sells_pallets_to_resellers', 'sells_pallets', 'pallets']),
      providesManifests: findColumnIndex(normHeaders, ['provides_manifests', 'manifests']),
      allowsInspection: findColumnIndex(normHeaders, ['allows_inspection', 'inspection']),
      minimumOrder: findColumnIndex(normHeaders, ['minimum_order', 'min_order', 'minimum']),
      hours: findColumnIndex(normHeaders, ['hours', 'business_hours']),
      notes: findColumnIndex(normHeaders, ['call_notes', 'notes', 'note']),
    };

    if (col.name === -1 && col.address === -1) {
      return { error: 'Sheet/CSV must include "name" and "address" columns.', records: [], hasInspectionCol: false };
    }

    const getCell = (r, index) => (index >= 0 && index < r.length ? String(r[index] ?? '').trim() : '');
    const records = [];
    let skippedInvalid = 0;

    for (const r of dataRows) {
      const name = getCell(r, col.name);
      const address = getCell(r, col.address);
      if (!name && !address) {
        skippedInvalid += 1;
        continue;
      }
      const explicitTown = getCell(r, col.town);
      records.push({
        name: name || address,
        address,
        town: explicitTown || extractTown(address),
        phone: getCell(r, col.phone),
        website: sanitizeExternalUrl(getCell(r, col.website)),
        rating: getCell(r, col.rating),
        directionsUrl: sanitizeExternalUrl(getCell(r, col.directionsUrl)),
        status: canonicalStatus(col.status >= 0 ? getCell(r, col.status) : ''),
        callDate: getCell(r, col.callDate),
        sellsPallets: getCell(r, col.sellsPallets),
        providesManifests: col.providesManifests >= 0 ? parseBooleanFlag(getCell(r, col.providesManifests)) : false,
        allowsInspection: col.allowsInspection >= 0 ? parseBooleanFlag(getCell(r, col.allowsInspection)) : false,
        minimumOrder: getCell(r, col.minimumOrder),
        hours: getCell(r, col.hours),
        notes: getCell(r, col.notes),
      });
    }

    return {
      error: '',
      records,
      skippedInvalid,
      hasInspectionCol: col.allowsInspection >= 0,
      hasManifestsCol: col.providesManifests >= 0,
      hasStatusCol: col.status >= 0,
      hasNotesCol: col.notes >= 0,
    };
  }

  function mergeIncomingRecords(parsed, mode) {
    // mode: 'import' (skip dupes) | 'sync' (update existing from Sheet, preserve local-only fields)
    const byName = new Map();
    const byAddr = new Map();
    suppliers.forEach((s) => {
      const nn = normalizeName(s.name);
      const na = normalizeAddress(s.address);
      if (nn && !byName.has(nn)) byName.set(nn, s);
      if (na && !byAddr.has(na)) byAddr.set(na, s);
    });

    let added = 0;
    let updated = 0;
    let duplicates = 0;

    for (const rec of parsed.records) {
      const normName = normalizeName(rec.name);
      const normAddr = normalizeAddress(rec.address);
      const existing = (normName && byName.get(normName)) || (normAddr && byAddr.get(normAddr)) || null;

      if (existing) {
        if (mode === 'sync') {
          existing.name = rec.name || existing.name;
          existing.address = rec.address || existing.address;
          existing.town = rec.town || existing.town || extractTown(existing.address);
          existing.phone = rec.phone || existing.phone;
          existing.website = rec.website || existing.website;
          existing.rating = rec.rating !== '' ? rec.rating : existing.rating;
          existing.directionsUrl = rec.directionsUrl || existing.directionsUrl;
          if (parsed.hasStatusCol) existing.status = rec.status;
          existing.callDate = rec.callDate;
          existing.sellsPallets = rec.sellsPallets;
          if (parsed.hasManifestsCol) existing.providesManifests = rec.providesManifests;
          if (parsed.hasInspectionCol) existing.allowsInspection = rec.allowsInspection;
          existing.minimumOrder = rec.minimumOrder;
          existing.hours = rec.hours;
          if (parsed.hasNotesCol) existing.notes = rec.notes;
          updated += 1;
        } else {
          duplicates += 1;
        }
        continue;
      }

      const fresh = normalizeSupplierRecord(rec);
      suppliers.push(fresh);
      if (normName) byName.set(normName, fresh);
      if (normAddr) byAddr.set(normAddr, fresh);
      added += 1;
    }

    if (added > 0 || updated > 0) {
      saveSuppliers();
      render();
    }

    return { added, updated, duplicates, skippedInvalid: parsed.skippedInvalid || 0 };
  }

  function importCsvText(text) {
    const rows = parseCsvRows(text);
    if (rows.length < 2) {
      showToast('CSV appears empty or missing data rows.');
      return;
    }

    const parsed = buildSupplierObjectsFromRows(rows[0], rows.slice(1));
    if (parsed.error) {
      showToast(parsed.error);
      return;
    }

    const stats = mergeIncomingRecords(parsed, 'import');
    const parts = [`Imported ${stats.added} ${stats.added === 1 ? 'supplier' : 'suppliers'}`];
    if (stats.duplicates > 0) {
      parts.push(`${stats.duplicates} duplicate${stats.duplicates === 1 ? '' : 's'} skipped`);
    }
    if (stats.skippedInvalid > 0) {
      parts.push(`${stats.skippedInvalid} blank skipped`);
    }
    showToast(parts.join(' • '));
  }

  function csvCell(value) {
    const str = String(value ?? '');
    if (/[",\r\n]/.test(str)) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  }

  function exportCsv() {
    if (suppliers.length === 0) {
      showToast('No suppliers to export.');
      return;
    }

    const headers = [
      'name',
      'address',
      'phone',
      'website',
      'rating',
      'directions_url',
      'status',
      'call_date',
      'sells_pallets_to_resellers',
      'provides_manifests',
      'minimum_order',
      'hours',
      'call_notes',
      'allows_inspection',
      'town',
    ];

    const lines = [headers.join(',')];
    for (const s of suppliers) {
      lines.push(
        [
          csvCell(s.name),
          csvCell(s.address),
          csvCell(s.phone),
          csvCell(s.website),
          csvCell(s.rating),
          csvCell(buildDirectionsUrl(s)),
          csvCell(s.status === 'Uncontacted' ? '' : s.status),
          csvCell(s.callDate),
          csvCell(s.sellsPallets),
          csvCell(s.providesManifests ? 'Yes' : ''),
          csvCell(s.minimumOrder),
          csvCell(s.hours),
          csvCell(s.notes),
          csvCell(s.allowsInspection ? 'Yes' : ''),
          csvCell(s.town),
        ].join(',')
      );
    }

    const blob = new Blob([lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    const dateStamp = new Date().toISOString().slice(0, 10);
    link.href = url;
    link.download = `rr-liquidation-suppliers-${dateStamp}.csv`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    showToast(`Exported ${suppliers.length} suppliers.`);
  }

  /* ==========================================================================
     Google Sheet Live Sync (CSV Read-Only + Optional Apps Script Two-Way)
     ========================================================================== */

  function getActiveSyncMode() {
    if (syncConfig.appsScriptUrl) return '2-way';
    if (syncConfig.csvUrl) return 'csv';
    return 'none';
  }

  function updateSyncUI() {
    const mode = getActiveSyncMode();
    if (mode === '2-way') {
      els.menuSyncModeBadge.textContent = '2-Way';
    } else if (mode === 'csv') {
      els.menuSyncModeBadge.textContent = 'CSV';
    } else {
      els.menuSyncModeBadge.textContent = 'Off';
    }

    els.syncDot.className = 'sync-dot';
    els.syncNowBtn.classList.toggle('is-spinning', isSyncing);
    els.syncNowBtn.disabled = isSyncing;
    els.syncNowLabel.textContent = isSyncing ? 'Syncing…' : 'Sync Now';

    if (isSyncing) {
      els.syncDot.classList.add('sync-dot-syncing');
      els.syncStatusLabel.textContent = 'Syncing with Google Sheet…';
      els.lastSyncedLabel.textContent = mode === '2-way' ? 'Two-way Apps Script sync' : 'Published CSV sync';
      return;
    }

    if (mode === 'none') {
      els.syncDot.classList.add('sync-dot-idle');
      els.syncStatusLabel.textContent = 'Offline cache only';
      els.lastSyncedLabel.textContent = 'Configure Google Sheet sync in ⋮ Settings';
      return;
    }

    if (syncMeta.lastError) {
      els.syncDot.classList.add('sync-dot-error');
      els.syncStatusLabel.textContent = 'Sync issue — using offline cache';
      els.lastSyncedLabel.textContent = syncMeta.lastError;
      return;
    }

    els.syncDot.classList.add('sync-dot-ok');
    els.syncStatusLabel.textContent =
      mode === '2-way' ? 'Google Sheet connected (Two-way)' : 'Google Sheet connected (Read-only)';
    els.lastSyncedLabel.textContent = formatRelativeTime(syncMeta.lastSyncedAt);
  }

  function serializeSupplierForSheet(s) {
    return {
      name: s.name,
      address: s.address,
      phone: s.phone,
      website: s.website,
      rating: s.rating,
      directions_url: buildDirectionsUrl(s),
      status: s.status === 'Uncontacted' ? '' : s.status,
      call_date: s.callDate,
      sells_pallets_to_resellers: s.sellsPallets,
      provides_manifests: s.providesManifests ? 'Yes' : 'No',
      minimum_order: s.minimumOrder,
      hours: s.hours,
      call_notes: s.notes,
      allows_inspection: s.allowsInspection ? 'Yes' : 'No',
      town: s.town,
    };
  }

  function addCacheBuster(url) {
    try {
      const parsed = new URL(url);
      parsed.searchParams.set('_ts', String(Date.now()));
      return parsed.toString();
    } catch {
      return url;
    }
  }

  async function pullFromAppsScript(config) {
    const parsedUrl = new URL(config.appsScriptUrl);
    if (config.apiKey) parsedUrl.searchParams.set('key', config.apiKey);
    parsedUrl.searchParams.set('_ts', String(Date.now()));

    const resp = await fetch(parsedUrl.toString(), { method: 'GET', cache: 'no-store' });
    if (!resp.ok) throw new Error(`HTTP ${resp.status} from Apps Script`);
    const data = await resp.json();
    if (!data || !data.ok) {
      throw new Error((data && data.error) || 'Apps Script returned an error');
    }

    const headers = Array.isArray(data.headers) ? data.headers : [];
    const rows = Array.isArray(data.rows) ? data.rows : [];
    const matrixRows = rows.map((obj) => headers.map((h) => obj[h] ?? ''));
    const parsed = buildSupplierObjectsFromRows(headers, matrixRows);
    if (parsed.error) throw new Error(parsed.error);
    return { parsed, source: `Apps Script (${data.sheetName || 'Sheet'})` };
  }

  async function pullFromCsvUrl(config) {
    const resp = await fetch(addCacheBuster(config.csvUrl), { method: 'GET', cache: 'no-store' });
    if (!resp.ok) throw new Error(`HTTP ${resp.status} fetching CSV`);
    const text = await resp.text();
    const rows = parseCsvRows(text);
    if (rows.length < 2) throw new Error('Published CSV is empty or has no data rows.');
    const parsed = buildSupplierObjectsFromRows(rows[0], rows.slice(1));
    if (parsed.error) throw new Error(parsed.error);
    return { parsed, source: 'Published CSV' };
  }

  async function syncNow(options = {}) {
    const { silent = false } = options;
    const mode = getActiveSyncMode();
    if (mode === 'none') {
      if (!silent) openSyncModal();
      return;
    }
    if (!navigator.onLine) {
      syncMeta.lastError = 'Offline — showing saved device cache';
      saveSyncMeta();
      updateSyncUI();
      if (!silent) showToast('You appear offline. Using saved cache.');
      return;
    }
    if (isSyncing) return;

    isSyncing = true;
    updateSyncUI();

    try {
      const result =
        mode === '2-way'
          ? await pullFromAppsScript(syncConfig)
          : await pullFromCsvUrl(syncConfig);

      const stats = mergeIncomingRecords(result.parsed, 'sync');
      syncMeta.lastSyncedAt = new Date().toISOString();
      syncMeta.lastSource = result.source;
      syncMeta.lastError = '';
      saveSyncMeta();

      if (!silent) {
        const msg = [`Synced ${result.parsed.records.length} rows`];
        if (stats.added > 0) msg.push(`+${stats.added} new`);
        if (stats.updated > 0) msg.push(`${stats.updated} updated`);
        showToast(msg.join(' • '));
      }
    } catch (err) {
      syncMeta.lastError = err && err.message ? err.message : 'Sync failed';
      saveSyncMeta();
      if (!silent) showToast(`Sync failed: ${syncMeta.lastError}`);
    } finally {
      isSyncing = false;
      updateSyncUI();
    }
  }

  async function pushChangeToSheet(action, supplier) {
    if (getActiveSyncMode() !== '2-way' || !navigator.onLine) return;
    try {
      const payload = {
        action,
        key: syncConfig.apiKey || '',
        supplier: serializeSupplierForSheet(supplier),
      };
      // Using text/plain avoids CORS OPTIONS preflight which Apps Script Web Apps reject
      const resp = await fetch(syncConfig.appsScriptUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify(payload),
      });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const data = await resp.json();
      if (data && data.ok) {
        syncMeta.lastSyncedAt = new Date().toISOString();
        syncMeta.lastError = '';
        saveSyncMeta();
        updateSyncUI();
      } else {
        throw new Error((data && data.error) || 'Write failed');
      }
    } catch (err) {
      syncMeta.lastError = `Local saved (Sheet push failed: ${err.message})`;
      saveSyncMeta();
      updateSyncUI();
    }
  }

  function schedulePushUpsert(supplier) {
    if (getActiveSyncMode() !== '2-way') return;
    const id = supplier.id;
    const prev = pushTimers.get(id);
    if (prev) clearTimeout(prev);
    pushTimers.set(
      id,
      setTimeout(() => {
        pushTimers.delete(id);
        pushChangeToSheet('upsert', supplier);
      }, 600)
    );
  }

  /* ==========================================================================
     Filtering & Rendering
     ========================================================================== */

  function hasActiveFilters() {
    return (
      filters.search.trim() !== '' ||
      filters.status !== 'All' ||
      filters.town !== 'All' ||
      filters.manifestsOnly ||
      filters.inspectionOnly
    );
  }

  function getFilteredSuppliers() {
    const q = filters.search.trim().toLowerCase();

    return suppliers.filter((s) => {
      if (filters.status !== 'All' && canonicalStatus(s.status) !== filters.status) {
        return false;
      }
      if (filters.town !== 'All' && s.town !== filters.town) {
        return false;
      }
      if (filters.manifestsOnly && !s.providesManifests) {
        return false;
      }
      if (filters.inspectionOnly && !s.allowsInspection) {
        return false;
      }
      if (q) {
        const haystack = [
          s.name,
          s.address,
          s.town,
          s.phone,
          s.status,
          s.hours,
          s.minimumOrder,
          s.notes,
        ]
          .join(' ')
          .toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      return true;
    });
  }

  function syncTownOptions() {
    const towns = Array.from(
      new Set(suppliers.map((s) => s.town || 'Other').filter(Boolean))
    ).sort((a, b) => {
      if (a === 'Other') return 1;
      if (b === 'Other') return -1;
      return a.localeCompare(b);
    });

    if (filters.town !== 'All' && !towns.includes(filters.town)) {
      filters.town = 'All';
    }

    const optionsHtml = ['<option value="All">All Towns</option>']
      .concat(
        towns.map((town) => `<option value="${escapeHtml(town)}">${escapeHtml(town)}</option>`)
      )
      .join('');

    els.townFilter.innerHTML = optionsHtml;
    els.townFilter.value = filters.town;
  }

  function countByStatus() {
    const map = new Map();
    for (const s of suppliers) {
      const key = canonicalStatus(s.status);
      map.set(key, (map.get(key) || 0) + 1);
    }
    return map;
  }

  function renderStatsAndStatusPills() {
    const total = suppliers.length;
    const statusCounts = countByStatus();
    const statuses = getAllKnownStatuses();

    if (filters.status !== 'All' && !statuses.includes(filters.status)) {
      filters.status = 'All';
    }

    // Top clickable summary stat cards (Total + primary statuses)
    const primaryCardStatuses = ['Qualified', 'Contacted', 'Retry / No Answer', 'Uncontacted'];
    if (statusCounts.get('Completed') > 0) {
      primaryCardStatuses.splice(3, 0, 'Completed');
    }

    const cardsHtml = [
      `<button type="button" class="stat-card stat-card-total${filters.status === 'All' ? ' active' : ''}" data-status-filter="All" aria-pressed="${String(filters.status === 'All')}">
        <span class="stat-card-top">
          <span class="stat-card-label">Total</span>
          <span class="stat-card-dot" aria-hidden="true"></span>
        </span>
        <span class="stat-card-value">${total}</span>
      </button>`,
    ].concat(
      primaryCardStatuses.map((st) => {
        const count = statusCounts.get(st) || 0;
        const isActive = filters.status === st;
        return `<button type="button" class="stat-card ${statCardModifier(st)}${isActive ? ' active' : ''}" data-status-filter="${escapeHtml(st)}" aria-pressed="${String(isActive)}">
          <span class="stat-card-top">
            <span class="stat-card-label">${escapeHtml(st)}</span>
            <span class="stat-card-dot" aria-hidden="true"></span>
          </span>
          <span class="stat-card-value">${count}</span>
        </button>`;
      })
    );
    els.statsGrid.innerHTML = cardsHtml.join('');

    // Status filter pills covering every status in the app and Google Sheet
    const pillList = ['All'].concat(statuses);
    els.statusPillsBar.innerHTML = pillList
      .map((st) => {
        const count = st === 'All' ? total : statusCounts.get(st) || 0;
        const isActive = filters.status === st;
        return `<button type="button" class="status-pill${isActive ? ' active' : ''}" data-status-filter="${escapeHtml(st)}" aria-pressed="${String(isActive)}">
          <span>${escapeHtml(st)}</span>
          <span class="chip-count">${count}</span>
        </button>`;
      })
      .join('');
  }

  function updateHeaderAndCounts() {
    const total = suppliers.length;
    const manifestsCount = suppliers.filter((s) => s.providesManifests).length;
    const inspectionCount = suppliers.filter((s) => s.allowsInspection).length;

    els.headerSupplierCount.textContent = String(total);
    els.headerSupplierLabel.textContent = total === 1 ? 'Supplier' : 'Suppliers';
    els.countManifests.textContent = String(manifestsCount);
    els.countInspection.textContent = String(inspectionCount);

    els.filterManifestsBtn.classList.toggle('active', filters.manifestsOnly);
    els.filterManifestsBtn.setAttribute('aria-pressed', String(filters.manifestsOnly));
    els.filterInspectionBtn.classList.toggle('active', filters.inspectionOnly);
    els.filterInspectionBtn.setAttribute('aria-pressed', String(filters.inspectionOnly));

    els.clearSearchBtn.classList.toggle('hidden', filters.search.length === 0);
    renderStatsAndStatusPills();
  }

  function renderCard(supplier) {
    const telHref = sanitizeTelHref(supplier.phone);
    const directionsHref = buildDirectionsUrl(supplier);
    const formattedRating = formatRating(supplier.rating);
    const status = canonicalStatus(supplier.status);
    const isQualified = status === 'Qualified';
    const verified = supplier.providesManifests || supplier.allowsInspection;

    const ratingBadge = formattedRating
      ? `<span class="badge badge-rating" aria-label="Rating ${escapeHtml(formattedRating)} out of 5">&#9733; ${escapeHtml(formattedRating)}</span>`
      : `<span class="badge badge-rating badge-rating-none">No rating</span>`;

    const statusBadge = `<span class="badge ${statusBadgeClass(status)}" data-status-badge="${escapeHtml(supplier.id)}">${escapeHtml(status)}</span>`;

    const phoneMarkup = telHref
      ? `<a class="contact-pill contact-pill-link" href="${escapeHtml(telHref)}" aria-label="Call ${escapeHtml(supplier.name)}">
          <svg class="detail-icon" viewBox="0 0 20 20" width="16" height="16" fill="none" aria-hidden="true">
            <path d="M4.5 3.5h3l1.3 3.5-1.9 1.3a10.5 10.5 0 004.8 4.8l1.3-1.9 3.5 1.3v3a1.5 1.5 0 01-1.6 1.5A14.5 14.5 0 013 5.1 1.5 1.5 0 014.5 3.5z" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/>
          </svg>
          <span>${escapeHtml(supplier.phone)}</span>
        </a>`
      : `<span class="contact-pill contact-pill-muted">
          <svg class="detail-icon" viewBox="0 0 20 20" width="16" height="16" fill="none" aria-hidden="true">
            <path d="M4.5 3.5h3l1.3 3.5-1.9 1.3a10.5 10.5 0 004.8 4.8l1.3-1.9 3.5 1.3v3a1.5 1.5 0 01-1.6 1.5A14.5 14.5 0 013 5.1 1.5 1.5 0 014.5 3.5z" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/>
          </svg>
          <span>No phone listed</span>
        </span>`;

    const websiteMarkup = supplier.website
      ? `<a class="contact-pill contact-pill-link" href="${escapeHtml(supplier.website)}" target="_blank" rel="noopener noreferrer" aria-label="Open website for ${escapeHtml(supplier.name)}">
          <svg class="detail-icon" viewBox="0 0 20 20" width="16" height="16" fill="none" aria-hidden="true">
            <circle cx="10" cy="10" r="7" stroke="currentColor" stroke-width="1.8"/>
            <path d="M3 10h14M10 3a11 11 0 010 14M10 3a11 11 0 000 14" stroke="currentColor" stroke-width="1.5"/>
          </svg>
          <span>${escapeHtml(formatWebsiteLabel(supplier.website))}</span>
        </a>`
      : `<span class="contact-pill contact-pill-muted">
          <svg class="detail-icon" viewBox="0 0 20 20" width="16" height="16" fill="none" aria-hidden="true">
            <circle cx="10" cy="10" r="7" stroke="currentColor" stroke-width="1.8"/>
            <path d="M3 10h14" stroke="currentColor" stroke-width="1.5"/>
          </svg>
          <span>No website listed</span>
        </span>`;

    const metaItems = [];
    if (supplier.callDate) {
      metaItems.push(`<div class="vetting-item"><span class="vetting-label">Call Date</span><span class="vetting-value">${escapeHtml(supplier.callDate)}</span></div>`);
    }
    if (supplier.sellsPallets) {
      metaItems.push(`<div class="vetting-item"><span class="vetting-label">Sells Pallets</span><span class="vetting-value">${escapeHtml(supplier.sellsPallets)}</span></div>`);
    }
    if (supplier.minimumOrder) {
      metaItems.push(`<div class="vetting-item"><span class="vetting-label">Min Order</span><span class="vetting-value">${escapeHtml(supplier.minimumOrder)}</span></div>`);
    }
    if (supplier.hours) {
      metaItems.push(`<div class="vetting-item vetting-item-full"><span class="vetting-label">Hours</span><span class="vetting-value">${escapeHtml(supplier.hours)}</span></div>`);
    }
    const vettingHtml = metaItems.length > 0 ? `<div class="vetting-meta">${metaItems.join('')}</div>` : '';

    const statusOptionsHtml = getSelectStatusOptions(status)
      .map((opt) => `<option value="${escapeHtml(opt)}"${opt === status ? ' selected' : ''}>${escapeHtml(opt)}</option>`)
      .join('');

    return `
      <article class="supplier-card${verified ? ' is-verified' : ''}${isQualified ? ' is-qualified' : ''}" data-id="${escapeHtml(supplier.id)}">
        <div class="card-top">
          <div class="card-title-group">
            <h3 class="card-name">${escapeHtml(supplier.name)}</h3>
            <div class="card-badges">
              <span class="badge badge-town">${escapeHtml(supplier.town)}</span>
              ${ratingBadge}
              ${statusBadge}
            </div>
          </div>
          <button
            type="button"
            class="card-delete-btn"
            data-action="delete"
            data-id="${escapeHtml(supplier.id)}"
            aria-label="Remove ${escapeHtml(supplier.name)}"
            title="Remove supplier"
          >&times;</button>
        </div>

        <div class="card-details">
          <div class="detail-row">
            <svg class="detail-icon" viewBox="0 0 20 20" width="16" height="16" fill="none" aria-hidden="true">
              <path d="M10 17s5.5-4.7 5.5-9a5.5 5.5 0 10-11 0c0 4.3 5.5 9 5.5 9z" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/>
              <circle cx="10" cy="8" r="2" fill="currentColor"/>
            </svg>
            <span class="detail-text">${supplier.address ? escapeHtml(supplier.address) : '<span class="detail-muted">No address listed</span>'}</span>
          </div>

          <div class="contact-links-row">
            ${phoneMarkup}
            ${websiteMarkup}
          </div>
        </div>

        ${vettingHtml}

        <div class="status-row">
          <label class="status-row-label" for="status-${escapeHtml(supplier.id)}">Status</label>
          <select
            id="status-${escapeHtml(supplier.id)}"
            class="card-status-select"
            data-field="status"
            data-id="${escapeHtml(supplier.id)}"
          >${statusOptionsHtml}</select>
        </div>

        <a
          class="btn btn-gold btn-directions"
          href="${escapeHtml(directionsHref)}"
          target="_blank"
          rel="noopener noreferrer"
        >
          <svg viewBox="0 0 20 20" width="18" height="18" fill="none" aria-hidden="true">
            <path d="M10 2l8 8-8 8-8-8 8-8z" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/>
            <path d="M7.5 12V9.5h4.2m0 0L9.8 7.6m1.9 1.9l-1.9 1.9" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/>
          </svg>
          <span>Get Directions</span>
        </a>

        <div class="toggles-grid">
          <label class="toggle-check-card${supplier.providesManifests ? ' checked' : ''}">
            <input
              type="checkbox"
              data-field="providesManifests"
              data-id="${escapeHtml(supplier.id)}"
              ${supplier.providesManifests ? 'checked' : ''}
            >
            <span>Provides Manifests</span>
          </label>

          <label class="toggle-check-card${supplier.allowsInspection ? ' checked' : ''}">
            <input
              type="checkbox"
              data-field="allowsInspection"
              data-id="${escapeHtml(supplier.id)}"
              ${supplier.allowsInspection ? 'checked' : ''}
            >
            <span>Allows Inspection</span>
          </label>
        </div>

        <div class="notes-field">
          <div class="notes-head">
            <label class="notes-label" for="notes-${escapeHtml(supplier.id)}">Call Notes</label>
            <span class="notes-saved" id="saved-${escapeHtml(supplier.id)}">Saved</span>
          </div>
          <textarea
            id="notes-${escapeHtml(supplier.id)}"
            class="notes-input"
            rows="2"
            data-field="notes"
            data-id="${escapeHtml(supplier.id)}"
            placeholder="Minimum order, manifest fees, dock hours..."
          >${escapeHtml(supplier.notes)}</textarea>
        </div>
      </article>
    `;
  }

  function render() {
    syncTownOptions();
    updateHeaderAndCounts();
    updateSyncUI();

    const total = suppliers.length;
    if (total === 0) {
      els.emptyState.classList.remove('hidden');
      els.noMatchesState.classList.add('hidden');
      els.resultsBar.classList.add('hidden');
      els.suppliersGrid.innerHTML = '';
      return;
    }

    els.emptyState.classList.add('hidden');
    els.resultsBar.classList.remove('hidden');

    const filtered = getFilteredSuppliers();
    const active = hasActiveFilters();
    els.resetFiltersBtn.classList.toggle('hidden', !active);
    els.resultsMeta.textContent =
      filtered.length === total
        ? `Showing all ${total} ${total === 1 ? 'supplier' : 'suppliers'}`
        : `Showing ${filtered.length} of ${total} suppliers`;

    if (filtered.length === 0) {
      els.noMatchesState.classList.remove('hidden');
      els.suppliersGrid.innerHTML = '';
      return;
    }

    els.noMatchesState.classList.add('hidden');
    els.suppliersGrid.innerHTML = filtered.map(renderCard).join('');
  }

  /* ==========================================================================
     UI Feedback (Toast, Menu, Sync Modal, Confirm Modal)
     ========================================================================== */

  function showToast(message) {
    els.toast.textContent = message;
    els.toast.classList.remove('hidden');
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      els.toast.classList.add('hidden');
    }, 3600);
  }

  function closeMenu() {
    els.headerMenu.classList.add('hidden');
    els.menuToggleBtn.setAttribute('aria-expanded', 'false');
  }

  function toggleMenu() {
    const isHidden = els.headerMenu.classList.contains('hidden');
    els.headerMenu.classList.toggle('hidden', !isHidden);
    els.menuToggleBtn.setAttribute('aria-expanded', String(isHidden));
  }

  function openSyncModal() {
    closeMenu();
    els.sheetCsvUrlInput.value = syncConfig.csvUrl || '';
    els.appsScriptUrlInput.value = syncConfig.appsScriptUrl || '';
    els.appsScriptKeyInput.value = syncConfig.apiKey || '';
    els.autoSyncOnOpenInput.checked = syncConfig.autoSyncOnOpen !== false;
    els.syncTestResult.classList.add('hidden');
    els.syncTestResult.textContent = '';
    els.syncModal.classList.remove('hidden');
  }

  function closeSyncModal() {
    els.syncModal.classList.add('hidden');
  }

  function openConfirm(title, message, okLabel, onConfirm) {
    closeMenu();
    els.confirmTitle.textContent = title;
    els.confirmMessage.textContent = message;
    els.confirmOkBtn.textContent = okLabel;
    confirmCallback = onConfirm;
    els.confirmModal.classList.remove('hidden');
  }

  function closeConfirm() {
    confirmCallback = null;
    els.confirmModal.classList.add('hidden');
  }

  function resetFilters() {
    filters.search = '';
    filters.status = 'All';
    filters.town = 'All';
    filters.manifestsOnly = false;
    filters.inspectionOnly = false;
    els.searchInput.value = '';
    els.townFilter.value = 'All';
    render();
  }

  function triggerCsvPicker() {
    closeMenu();
    els.csvFileInput.value = '';
    els.csvFileInput.click();
  }

  function flashNoteSaved(id) {
    const badge = document.getElementById(`saved-${id}`);
    if (!badge) return;
    badge.classList.add('visible');
    clearTimeout(badge._hideTimer);
    badge._hideTimer = setTimeout(() => {
      badge.classList.remove('visible');
    }, 1200);
  }

  function handleStatusFilterClick(statusValue) {
    if (!statusValue) return;
    if (statusValue === 'All') {
      filters.status = 'All';
    } else {
      filters.status = filters.status === statusValue ? 'All' : statusValue;
    }
    render();
  }

  /* ==========================================================================
     Event Listeners
     ========================================================================== */

  function bindEvents() {
    els.headerImportBtn.addEventListener('click', triggerCsvPicker);
    els.emptyImportBtn.addEventListener('click', triggerCsvPicker);
    els.emptySyncBtn.addEventListener('click', openSyncModal);
    els.openSyncSettingsBtn.addEventListener('click', openSyncModal);
    els.syncNowBtn.addEventListener('click', () => syncNow({ silent: false }));

    // Overflow Menu
    els.menuToggleBtn.addEventListener('click', (event) => {
      event.stopPropagation();
      toggleMenu();
    });
    els.menuSyncNowBtn.addEventListener('click', () => {
      closeMenu();
      syncNow({ silent: false });
    });
    els.menuSyncSettingsBtn.addEventListener('click', openSyncModal);
    els.menuImportCsvBtn.addEventListener('click', triggerCsvPicker);
    els.menuExportCsvBtn.addEventListener('click', () => {
      closeMenu();
      exportCsv();
    });
    els.menuClearAllBtn.addEventListener('click', () => {
      els.clearAllBtn.click();
    });
    document.addEventListener('click', (event) => {
      if (!els.headerMenu.classList.contains('hidden') && !event.target.closest('.menu-wrap')) {
        closeMenu();
      }
    });

    // Clickable Stat Cards & Status Pills
    els.statsGrid.addEventListener('click', (event) => {
      const btn = event.target.closest('button[data-status-filter]');
      if (!btn) return;
      handleStatusFilterClick(btn.dataset.statusFilter);
    });
    els.statusPillsBar.addEventListener('click', (event) => {
      const btn = event.target.closest('button[data-status-filter]');
      if (!btn) return;
      handleStatusFilterClick(btn.dataset.statusFilter);
    });

    els.csvFileInput.addEventListener('change', (event) => {
      const file = event.target.files && event.target.files[0];
      if (!file) return;

      const reader = new FileReader();
      reader.onload = () => {
        importCsvText(String(reader.result || ''));
      };
      reader.onerror = () => {
        showToast('Failed to read the selected CSV file.');
      };
      reader.readAsText(file);
    });

    els.searchInput.addEventListener('input', (event) => {
      filters.search = event.target.value;
      render();
    });

    els.clearSearchBtn.addEventListener('click', () => {
      filters.search = '';
      els.searchInput.value = '';
      els.searchInput.focus();
      render();
    });

    els.townFilter.addEventListener('change', (event) => {
      filters.town = event.target.value;
      render();
    });

    els.filterManifestsBtn.addEventListener('click', () => {
      filters.manifestsOnly = !filters.manifestsOnly;
      render();
    });

    els.filterInspectionBtn.addEventListener('click', () => {
      filters.inspectionOnly = !filters.inspectionOnly;
      render();
    });

    els.resetFiltersBtn.addEventListener('click', resetFilters);
    els.noMatchesResetBtn.addEventListener('click', resetFilters);
    els.exportCsvBtn.addEventListener('click', exportCsv);

    els.clearAllBtn.addEventListener('click', () => {
      openConfirm(
        'Clear All Local Suppliers?',
        `This will permanently remove all ${suppliers.length} saved suppliers, checkboxes, and notes from this device. Your Google Sheet will NOT be changed.`,
        'Clear Local',
        () => {
          suppliers = [];
          saveSuppliers();
          resetFilters();
          showToast('All local suppliers cleared.');
        }
      );
    });

    // Delegated card interactions (status select, checkboxes)
    els.suppliersGrid.addEventListener('change', (event) => {
      const target = event.target;

      if (target instanceof HTMLSelectElement && target.dataset.field === 'status') {
        const id = target.dataset.id;
        const supplier = suppliers.find((s) => s.id === id);
        if (!supplier) return;

        supplier.status = canonicalStatus(target.value);
        saveSuppliers();
        schedulePushUpsert(supplier);

        const badge = els.suppliersGrid.querySelector(`[data-status-badge="${CSS.escape(id)}"]`);
        if (badge) {
          badge.textContent = supplier.status;
          badge.className = `badge ${statusBadgeClass(supplier.status)}`;
        }
        const card = target.closest('.supplier-card');
        if (card) {
          card.classList.toggle('is-qualified', supplier.status === 'Qualified');
        }
        updateHeaderAndCounts();
        if (filters.status !== 'All' && filters.status !== supplier.status) {
          render();
        }
        return;
      }

      if (!(target instanceof HTMLInputElement) || target.type !== 'checkbox') return;

      const id = target.dataset.id;
      const field = target.dataset.field;
      if (field !== 'providesManifests' && field !== 'allowsInspection') return;

      const supplier = suppliers.find((s) => s.id === id);
      if (!supplier) return;

      supplier[field] = target.checked;
      saveSuppliers();
      schedulePushUpsert(supplier);

      const label = target.closest('.toggle-check-card');
      if (label) label.classList.toggle('checked', target.checked);

      const card = target.closest('.supplier-card');
      if (card) {
        card.classList.toggle('is-verified', supplier.providesManifests || supplier.allowsInspection);
      }

      updateHeaderAndCounts();

      if (
        (field === 'providesManifests' && filters.manifestsOnly && !target.checked) ||
        (field === 'allowsInspection' && filters.inspectionOnly && !target.checked)
      ) {
        render();
      }
    });

    // Auto-save Notes field (debounced) + optional two-way Sheet push
    els.suppliersGrid.addEventListener('input', (event) => {
      const target = event.target;
      if (!(target instanceof HTMLTextAreaElement) || target.dataset.field !== 'notes') return;

      const id = target.dataset.id;
      const supplier = suppliers.find((s) => s.id === id);
      if (!supplier) return;

      supplier.notes = target.value;
      const existingTimer = noteTimers.get(id);
      if (existingTimer) clearTimeout(existingTimer);

      noteTimers.set(
        id,
        setTimeout(() => {
          saveSuppliers();
          flashNoteSaved(id);
          schedulePushUpsert(supplier);
          noteTimers.delete(id);
        }, 300)
      );
    });

    els.suppliersGrid.addEventListener(
      'blur',
      (event) => {
        const target = event.target;
        if (!(target instanceof HTMLTextAreaElement) || target.dataset.field !== 'notes') return;

        const id = target.dataset.id;
        const pending = noteTimers.get(id);
        if (pending) {
          clearTimeout(pending);
          noteTimers.delete(id);
          saveSuppliers();
          flashNoteSaved(id);
          const supplier = suppliers.find((s) => s.id === id);
          if (supplier) schedulePushUpsert(supplier);
        }
      },
      true
    );

    els.suppliersGrid.addEventListener('click', (event) => {
      const deleteBtn = event.target.closest('button[data-action="delete"]');
      if (!deleteBtn) return;

      const id = deleteBtn.dataset.id;
      const supplier = suppliers.find((s) => s.id === id);
      if (!supplier) return;

      openConfirm(
        'Remove Supplier?',
        `Remove "${supplier.name}" and its notes from this device?${getActiveSyncMode() === '2-way' ? ' This will also remove the matching row from your Google Sheet.' : ''}`,
        'Remove',
        () => {
          suppliers = suppliers.filter((s) => s.id !== id);
          saveSuppliers();
          render();
          pushChangeToSheet('delete', supplier);
          showToast(`Removed ${supplier.name}.`);
        }
      );
    });

    // Sync Modal Events
    els.syncModalCloseBtn.addEventListener('click', closeSyncModal);
    els.syncModal.addEventListener('click', (event) => {
      if (event.target === els.syncModal) closeSyncModal();
    });

    els.testSyncBtn.addEventListener('click', async () => {
      const tempConfig = {
        csvUrl: sanitizeExternalUrl(els.sheetCsvUrlInput.value),
        appsScriptUrl: sanitizeExternalUrl(els.appsScriptUrlInput.value),
        apiKey: els.appsScriptKeyInput.value.trim(),
      };
      els.syncTestResult.className = 'sync-test-result';
      els.syncTestResult.classList.remove('hidden');

      if (!tempConfig.appsScriptUrl && !tempConfig.csvUrl) {
        els.syncTestResult.classList.add('err');
        els.syncTestResult.textContent = 'Paste a Published CSV URL or Apps Script Web App URL first.';
        return;
      }

      els.syncTestResult.textContent = 'Testing connection…';
      try {
        if (tempConfig.appsScriptUrl) {
          const res = await pullFromAppsScript(tempConfig);
          els.syncTestResult.classList.add('ok');
          els.syncTestResult.textContent = `Connected via ${res.source}: ${res.parsed.records.length} rows found.`;
        } else {
          const res = await pullFromCsvUrl(tempConfig);
          els.syncTestResult.classList.add('ok');
          els.syncTestResult.textContent = `Connected via ${res.source}: ${res.parsed.records.length} rows found.`;
        }
      } catch (err) {
        els.syncTestResult.classList.add('err');
        els.syncTestResult.textContent = `Connection failed: ${err.message}`;
      }
    });

    els.syncSettingsForm.addEventListener('submit', (event) => {
      event.preventDefault();
      syncConfig = {
        csvUrl: sanitizeExternalUrl(els.sheetCsvUrlInput.value),
        appsScriptUrl: sanitizeExternalUrl(els.appsScriptUrlInput.value),
        apiKey: els.appsScriptKeyInput.value.trim(),
        autoSyncOnOpen: els.autoSyncOnOpenInput.checked,
      };
      saveSyncConfig();
      syncMeta.lastError = '';
      saveSyncMeta();
      closeSyncModal();
      updateSyncUI();
      if (getActiveSyncMode() !== 'none') {
        syncNow({ silent: false });
      } else {
        showToast('Sync settings saved (offline cache only).');
      }
    });

    els.clearSyncSettingsBtn.addEventListener('click', () => {
      syncConfig = { csvUrl: '', appsScriptUrl: '', apiKey: '', autoSyncOnOpen: true };
      syncMeta = { lastSyncedAt: '', lastSource: '', lastError: '', pendingCount: 0 };
      saveSyncConfig();
      saveSyncMeta();
      els.sheetCsvUrlInput.value = '';
      els.appsScriptUrlInput.value = '';
      els.appsScriptKeyInput.value = '';
      els.syncTestResult.classList.add('hidden');
      updateSyncUI();
      showToast('Sync URLs cleared from this device.');
    });

    // Confirm Modal
    els.confirmCancelBtn.addEventListener('click', closeConfirm);
    els.confirmOkBtn.addEventListener('click', () => {
      const fn = confirmCallback;
      closeConfirm();
      if (typeof fn === 'function') fn();
    });

    els.confirmModal.addEventListener('click', (event) => {
      if (event.target === els.confirmModal) closeConfirm();
    });

    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') {
        if (!els.syncModal.classList.contains('hidden')) closeSyncModal();
        if (!els.confirmModal.classList.contains('hidden')) closeConfirm();
        closeMenu();
      }
    });
  }

  /* ==========================================================================
     Service Worker Registration (with clean update detection)
     ========================================================================== */

  function registerServiceWorker() {
    if (!('serviceWorker' in navigator)) return;
    if (window.location.protocol !== 'https:' && window.location.protocol !== 'http:') return;

    let refreshed = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (refreshed) return;
      refreshed = true;
      showToast('App updated — reloading latest version…');
    });

    window.addEventListener('load', () => {
      navigator.serviceWorker
        .register('./sw.js', { updateViaCache: 'none' })
        .then((reg) => {
          if (reg && typeof reg.update === 'function') {
            reg.update().catch(() => {});
          }
        })
        .catch(() => {
          // Offline caching unavailable in this environment
        });
    });
  }

  /* ==========================================================================
     Init
     ========================================================================== */

  function init() {
    suppliers = loadSuppliers();
    syncConfig = loadSyncConfig();
    syncMeta = loadSyncMeta();
    bindEvents();
    render();
    registerServiceWorker();

    // Refresh relative "Last synced" timestamp every minute
    setInterval(updateSyncUI, 60000);

    // Auto-sync on app open if configured and online
    if (getActiveSyncMode() !== 'none' && syncConfig.autoSyncOnOpen && navigator.onLine) {
      syncNow({ silent: true });
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();

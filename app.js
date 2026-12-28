(() => {
  'use strict';

  /* ==========================================================================
     Config & State (Zero hardcoded sample suppliers)
     ========================================================================== */

  const STORAGE_KEY = 'rr_liquidation_suppliers_v1';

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
    town: 'All',
    manifestsOnly: false,
    inspectionOnly: false,
  };

  let confirmCallback = null;
  let toastTimer = null;
  const noteTimers = new Map();

  /* ==========================================================================
     DOM References
     ========================================================================== */

  const els = {
    csvFileInput: document.getElementById('csvFileInput'),
    headerImportBtn: document.getElementById('headerImportBtn'),
    emptyImportBtn: document.getElementById('emptyImportBtn'),
    headerSupplierCount: document.getElementById('headerSupplierCount'),
    headerSupplierLabel: document.getElementById('headerSupplierLabel'),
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

    // Standard Google Places format: "123 Main St, Harrisburg, PA 17101, USA"
    const paMatch = raw.match(/,\s*([^,]+?)\s*,\s*PA(?:\s+\d{5}(?:-\d{4})?)?(?:\s*,\s*USA)?\s*$/i);
    if (paMatch && paMatch[1]) {
      return paMatch[1].trim();
    }

    // Fallback: second-to-last non-country comma segment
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

  /* ==========================================================================
     Persistence (localStorage)
     ========================================================================== */

  function loadSuppliers() {
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) return [];
      return parsed.map((item) => ({
        id: item.id || generateId(),
        name: String(item.name || '').trim(),
        address: String(item.address || '').trim(),
        town: String(item.town || extractTown(item.address)).trim() || 'Other',
        phone: String(item.phone || '').trim(),
        website: sanitizeExternalUrl(item.website),
        rating: String(item.rating ?? '').trim(),
        directionsUrl: sanitizeExternalUrl(item.directionsUrl),
        providesManifests: Boolean(item.providesManifests),
        allowsInspection: Boolean(item.allowsInspection),
        notes: String(item.notes || ''),
      }));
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

  /* ==========================================================================
     RFC-4180 CSV Parser & Export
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

  function importCsvText(text) {
    const rows = parseCsvRows(text);
    if (rows.length < 2) {
      showToast('CSV appears empty or missing data rows.');
      return;
    }

    const headers = rows[0].map(normalizeHeader);
    const col = {
      name: findColumnIndex(headers, ['name', 'supplier_name', 'supplier', 'business_name']),
      address: findColumnIndex(headers, ['address', 'formatted_address', 'street_address']),
      phone: findColumnIndex(headers, ['phone', 'phone_number', 'telephone']),
      website: findColumnIndex(headers, ['website', 'url', 'website_uri', 'site']),
      rating: findColumnIndex(headers, ['rating', 'google_rating', 'stars']),
      directionsUrl: findColumnIndex(headers, ['directions_url', 'directions', 'maps_url', 'google_maps_url']),
      town: findColumnIndex(headers, ['town', 'city']),
      providesManifests: findColumnIndex(headers, ['provides_manifests', 'manifests']),
      allowsInspection: findColumnIndex(headers, ['allows_inspection', 'inspection']),
      notes: findColumnIndex(headers, ['notes', 'note']),
    };

    if (col.name === -1 || col.address === -1) {
      showToast('CSV must include "name" and "address" columns.');
      return;
    }

    // Track duplicates by normalized name and normalized address
    const existingNames = new Set(
      suppliers.map((s) => normalizeName(s.name)).filter(Boolean)
    );
    const existingAddresses = new Set(
      suppliers.map((s) => normalizeAddress(s.address)).filter(Boolean)
    );

    const getCell = (r, index) => (index >= 0 && index < r.length ? r[index].trim() : '');

    let added = 0;
    let duplicates = 0;
    let skippedInvalid = 0;

    for (let i = 1; i < rows.length; i += 1) {
      const r = rows[i];
      const name = getCell(r, col.name);
      const address = getCell(r, col.address);

      if (!name && !address) {
        skippedInvalid += 1;
        continue;
      }

      const normName = normalizeName(name);
      const normAddr = normalizeAddress(address);

      if (
        (normName && existingNames.has(normName)) ||
        (normAddr && existingAddresses.has(normAddr))
      ) {
        duplicates += 1;
        continue;
      }

      const phone = getCell(r, col.phone);
      const website = sanitizeExternalUrl(getCell(r, col.website));
      const rating = getCell(r, col.rating);
      const rawDirections = getCell(r, col.directionsUrl);
      const explicitTown = getCell(r, col.town);
      const town = explicitTown || extractTown(address);

      const newSupplier = {
        id: generateId(),
        name: name || address,
        address,
        town,
        phone,
        website,
        rating,
        directionsUrl: sanitizeExternalUrl(rawDirections),
        providesManifests: col.providesManifests >= 0 ? parseBooleanFlag(getCell(r, col.providesManifests)) : false,
        allowsInspection: col.allowsInspection >= 0 ? parseBooleanFlag(getCell(r, col.allowsInspection)) : false,
        notes: getCell(r, col.notes),
      };

      suppliers.push(newSupplier);
      if (normName) existingNames.add(normName);
      if (normAddr) existingAddresses.add(normAddr);
      added += 1;
    }

    if (added > 0) {
      saveSuppliers();
      render();
    }

    const parts = [`Imported ${added} ${added === 1 ? 'supplier' : 'suppliers'}`];
    if (duplicates > 0) {
      parts.push(`${duplicates} duplicate${duplicates === 1 ? '' : 's'} skipped`);
    }
    if (skippedInvalid > 0) {
      parts.push(`${skippedInvalid} blank skipped`);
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
      'town',
      'provides_manifests',
      'allows_inspection',
      'notes',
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
          csvCell(s.town),
          csvCell(s.providesManifests ? 'Yes' : 'No'),
          csvCell(s.allowsInspection ? 'Yes' : 'No'),
          csvCell(s.notes),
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
     Filtering & Rendering
     ========================================================================== */

  function hasActiveFilters() {
    return (
      filters.search.trim() !== '' ||
      filters.town !== 'All' ||
      filters.manifestsOnly ||
      filters.inspectionOnly
    );
  }

  function getFilteredSuppliers() {
    const q = filters.search.trim().toLowerCase();

    return suppliers.filter((s) => {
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
        const haystack = [s.name, s.address, s.town, s.phone, s.notes]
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
  }

  function renderCard(supplier) {
    const telHref = sanitizeTelHref(supplier.phone);
    const directionsHref = buildDirectionsUrl(supplier);
    const formattedRating = formatRating(supplier.rating);
    const verified = supplier.providesManifests || supplier.allowsInspection;

    const ratingBadge = formattedRating
      ? `<span class="badge badge-rating" aria-label="Rating ${escapeHtml(formattedRating)} out of 5">&#9733; ${escapeHtml(formattedRating)}</span>`
      : `<span class="badge badge-rating badge-rating-none">No rating</span>`;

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

    return `
      <article class="supplier-card${verified ? ' is-verified' : ''}" data-id="${escapeHtml(supplier.id)}">
        <div class="card-top">
          <div class="card-title-group">
            <h3 class="card-name">${escapeHtml(supplier.name)}</h3>
            <div class="card-badges">
              <span class="badge badge-town">${escapeHtml(supplier.town)}</span>
              ${ratingBadge}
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
            <label class="notes-label" for="notes-${escapeHtml(supplier.id)}">Notes</label>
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
     UI Feedback (Toast & Confirm Modal)
     ========================================================================== */

  function showToast(message) {
    els.toast.textContent = message;
    els.toast.classList.remove('hidden');
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      els.toast.classList.add('hidden');
    }, 3600);
  }

  function openConfirm(title, message, okLabel, onConfirm) {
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
    filters.town = 'All';
    filters.manifestsOnly = false;
    filters.inspectionOnly = false;
    els.searchInput.value = '';
    els.townFilter.value = 'All';
    render();
  }

  function triggerCsvPicker() {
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

  /* ==========================================================================
     Event Listeners
     ========================================================================== */

  function bindEvents() {
    els.headerImportBtn.addEventListener('click', triggerCsvPicker);
    els.emptyImportBtn.addEventListener('click', triggerCsvPicker);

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
        'Clear All Suppliers?',
        `This will permanently remove all ${suppliers.length} saved suppliers, checkboxes, and notes from this device.`,
        'Clear All',
        () => {
          suppliers = [];
          saveSuppliers();
          resetFilters();
          showToast('All suppliers cleared.');
        }
      );
    });

    // Delegated card interactions (checkboxes, delete button)
    els.suppliersGrid.addEventListener('change', (event) => {
      const target = event.target;
      if (!(target instanceof HTMLInputElement) || target.type !== 'checkbox') return;

      const id = target.dataset.id;
      const field = target.dataset.field;
      if (field !== 'providesManifests' && field !== 'allowsInspection') return;

      const supplier = suppliers.find((s) => s.id === id);
      if (!supplier) return;

      supplier[field] = target.checked;
      saveSuppliers();

      const label = target.closest('.toggle-check-card');
      if (label) label.classList.toggle('checked', target.checked);

      const card = target.closest('.supplier-card');
      if (card) {
        card.classList.toggle('is-verified', supplier.providesManifests || supplier.allowsInspection);
      }

      updateHeaderAndCounts();

      // Re-render list if a capability filter is actively hiding unchecked cards
      if (
        (field === 'providesManifests' && filters.manifestsOnly && !target.checked) ||
        (field === 'allowsInspection' && filters.inspectionOnly && !target.checked)
      ) {
        render();
      }
    });

    // Auto-save Notes field (debounced)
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
          noteTimers.delete(id);
        }, 250)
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
        `Remove "${supplier.name}" and its notes from this device?`,
        'Remove',
        () => {
          suppliers = suppliers.filter((s) => s.id !== id);
          saveSuppliers();
          render();
          showToast(`Removed ${supplier.name}.`);
        }
      );
    });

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
      if (event.key === 'Escape' && !els.confirmModal.classList.contains('hidden')) {
        closeConfirm();
      }
    });
  }

  /* ==========================================================================
     Service Worker Registration
     ========================================================================== */

  function registerServiceWorker() {
    if (!('serviceWorker' in navigator)) return;
    if (window.location.protocol !== 'https:' && window.location.protocol !== 'http:') return;

    window.addEventListener('load', () => {
      navigator.serviceWorker.register('./sw.js').catch(() => {
        // Offline caching unavailable in this environment
      });
    });
  }

  /* ==========================================================================
     Init
     ========================================================================== */

  function init() {
    suppliers = loadSuppliers();
    bindEvents();
    render();
    registerServiceWorker();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();

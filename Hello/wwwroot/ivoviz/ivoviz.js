(() => {
    const PAGE_SIZE = 50;
    const collator = new Intl.Collator('hu', { sensitivity: 'base' });

    const state = {
        year: null,
        years: [],
        categories: [],
        categoryMap: new Map(),
        settlements: [],
        filtered: [],
        sort: { field: 'name', dir: 'asc' },
        categoryFilter: '',
        activeAlpha: '',
        page: 1,
        modalPlace: null,
        modalYear: null,
        modalRequestSeq: 0,
    };

    const els = {
        headerSubtitle: document.getElementById('headerSubtitle'),
        yearSelect: document.getElementById('yearSelect'),
        themeBtn: document.getElementById('themeBtn'),
        themeIcon: document.getElementById('themeIcon'),
        themeText: document.getElementById('themeText'),
        errorBanner: document.getElementById('errorBanner'),
        loadingState: document.getElementById('loadingState'),
        appContent: document.getElementById('appContent'),
        statsContainer: document.getElementById('statsContainer'),
        barChart: document.getElementById('barChart'),
        pieChart: document.getElementById('pieChart'),
        pieLegend: document.getElementById('pieLegend'),
        searchInput: document.getElementById('searchInput'),
        filterChips: document.getElementById('filterChips'),
        resultCount: document.getElementById('resultCount'),
        alphaNav: document.getElementById('alphaNav'),
        tableBody: document.getElementById('tableBody'),
        pagination: document.getElementById('pagination'),
        modalOverlay: document.getElementById('modalOverlay'),
        modalHeader: document.getElementById('modalHeader'),
        modalBody: document.getElementById('modalBody'),
    };

    function escapeHtml(value) {
        return String(value ?? '')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    function normalizeText(str) {
        return String(str || '')
            .normalize('NFD')
            .replace(/[\u0300-\u036f]/g, '')
            .toLowerCase();
    }

    function categoryIcon(code) {
        switch (code) {
            case 'megfelelo': return '✓';
            case 'kifogasolt': return '!';
            case 'eseti-elteres': return '!';
            case 'nem-ihato': return '×';
            default: return '?';
        }
    }

    function formatPercent(val) {
        if (val == null || Number.isNaN(Number(val))) return '—';
        const num = Number(val);
        return (Number.isInteger(num) ? String(num) : num.toFixed(1).replace('.', ',')) + '%';
    }

    function updateUrl(changes, push = false) {
        const url = new URL(window.location.href);
        for (const [key, value] of Object.entries(changes)) {
            if (value == null || value === '') url.searchParams.delete(key);
            else url.searchParams.set(key, String(value));
        }
        if (push) window.history.pushState({}, '', url);
        else window.history.replaceState({}, '', url);
    }

    // Theme
    function applyTheme(dark) {
        document.documentElement.setAttribute('data-theme', dark ? 'dark' : '');
        els.themeIcon.textContent = dark ? '☀️' : '🌙';
        els.themeText.textContent = dark ? 'Világos mód' : 'Sötét mód';
    }

    function initTheme() {
        const stored = localStorage.getItem('ivoviz-theme') || localStorage.getItem('theme');
        const prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
        applyTheme(stored === 'dark' || (!stored && prefersDark));
    }

    els.themeBtn.addEventListener('click', () => {
        const isDark = document.documentElement.getAttribute('data-theme') === 'dark';
        applyTheme(!isDark);
        localStorage.setItem('ivoviz-theme', !isDark ? 'dark' : 'light');
    });

    function showError(message, retryFn) {
        els.errorBanner.innerHTML = '';
        const span = document.createElement('span');
        span.textContent = '⚠️ ' + message;
        els.errorBanner.appendChild(span);
        if (retryFn) {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'retry-btn';
            btn.textContent = 'Újrapróbálás';
            btn.addEventListener('click', retryFn);
            els.errorBanner.appendChild(btn);
        }
        els.errorBanner.hidden = false;
    }

    function clearError() {
        els.errorBanner.hidden = true;
        els.errorBanner.innerHTML = '';
    }

    async function loadYear(requestedYear) {
        clearError();
        els.loadingState.hidden = false;
        els.appContent.hidden = true;
        els.yearSelect.disabled = true;

        try {
            const qs = requestedYear ? '?year=' + encodeURIComponent(requestedYear) : '';
            const resp = await fetch('/api/ivoviz/summary' + qs, {
                headers: { Accept: 'application/json' },
            });
            if (!resp.ok) {
                throw new Error(`Az adatok betöltése sikertelen (HTTP ${resp.status}).`);
            }
            const data = await resp.json();

            state.year = data.year;
            state.years = data.years || [data.year];
            state.categories = data.categories || [];
            state.categoryMap = new Map(state.categories.map(c => [c.code, c]));
            state.settlements = (data.settlements || []).map(s => ({
                ...s,
                norm: normalizeText(s.name),
            }));

            document.title = `Magyarországi települések ivóvízminősége (${state.year}) — alb1.hu`;
            els.headerSubtitle.innerHTML = `Forrás: Országos ivóvízminőségi adatbázis (HUMVI) ${escapeHtml(state.year)} &mdash; NNGYK`;

            renderYearSelect();
            if (state.categoryFilter && !state.categoryMap.has(state.categoryFilter)) {
                state.categoryFilter = '';
            }

            buildStats();
            buildBarChart();
            buildPieChart();
            buildFilterChips();
            buildAlphaNav();
            applyFilters(false);
            updateSortArrows();

            els.loadingState.hidden = true;
            els.appContent.hidden = false;
            els.yearSelect.disabled = false;
        } catch (err) {
            els.loadingState.hidden = true;
            els.yearSelect.disabled = false;
            showError(err.message || 'Nem sikerült betölteni az adatokat.', () => loadYear(requestedYear));
        }
    }

    function renderYearSelect() {
        els.yearSelect.innerHTML = state.years
            .map(y => `<option value="${y}"${y === state.year ? ' selected' : ''}>${y}</option>`)
            .join('');
    }

    function buildStats() {
        const total = state.settlements.length || 1;
        let html = '';
        for (const cat of state.categories) {
            const pct = ((cat.count / total) * 100).toFixed(1).replace('.', ',');
            const active = state.categoryFilter === cat.code ? ' active' : '';
            html += `<button type="button" class="stat-card${active}" data-filter="${escapeHtml(cat.code)}" title="${escapeHtml(cat.label)}">
                <div class="stat-icon" style="background:${escapeHtml(cat.color)}">${categoryIcon(cat.code)}</div>
                <div class="stat-info">
                    <div class="stat-label">${escapeHtml(cat.shortLabel)}</div>
                    <div class="stat-count">${cat.count.toLocaleString('hu-HU')}</div>
                    <div class="stat-pct">${pct}%</div>
                </div>
            </button>`;
        }
        const allActive = state.categoryFilter === '' ? ' active' : '';
        html += `<button type="button" class="stat-card${allActive}" data-filter="">
            <div class="stat-icon" style="background:#6366f1">📊</div>
            <div class="stat-info">
                <div class="stat-label">Összes település</div>
                <div class="stat-count">${state.settlements.length.toLocaleString('hu-HU')}</div>
                <div class="stat-pct">100%</div>
            </div>
        </button>`;
        els.statsContainer.innerHTML = html;
    }

    function buildBarChart() {
        const total = state.settlements.length || 1;
        const maxCount = Math.max(1, ...state.categories.map(c => c.count));
        const ordered = [...state.categories].sort((a, b) => b.count - a.count);
        els.barChart.innerHTML = ordered.map(cat => {
            const pct = ((cat.count / total) * 100).toFixed(1).replace('.', ',');
            const width = (cat.count / maxCount) * 100;
            return `<div class="bar-row">
                <div class="bar-label" title="${escapeHtml(cat.label)}">${escapeHtml(cat.shortLabel)}</div>
                <div class="bar-track">
                    <div class="bar-fill" style="width:${width}%;background:${escapeHtml(cat.color)}">${pct}%</div>
                </div>
                <div class="bar-count">${cat.count.toLocaleString('hu-HU')}</div>
            </div>`;
        }).join('');
    }

    function buildPieChart() {
        const total = state.settlements.length || 1;
        const ordered = [...state.categories].sort((a, b) => b.count - a.count);
        let cumulative = 0;
        const parts = [];
        for (const cat of ordered) {
            const pct = (cat.count / total) * 100;
            parts.push(`${cat.color} ${cumulative}% ${cumulative + pct}%`);
            cumulative += pct;
        }
        els.pieChart.style.background = parts.length
            ? `conic-gradient(${parts.join(', ')})`
            : 'var(--border)';

        els.pieLegend.innerHTML = ordered.map(cat => {
            const pct = ((cat.count / total) * 100).toFixed(1).replace('.', ',');
            return `<div class="pie-legend-item">
                <span class="pie-legend-dot" style="background:${escapeHtml(cat.color)}"></span>
                <span>${escapeHtml(cat.shortLabel)}</span>
                <span class="pie-legend-count">${cat.count.toLocaleString('hu-HU')} (${pct}%)</span>
            </div>`;
        }).join('');
    }

    function buildFilterChips() {
        const ordered = [...state.categories].sort((a, b) => b.count - a.count);
        let html = `<button type="button" class="chip${state.categoryFilter === '' ? ' active' : ''}" data-filter="">Összes (${state.settlements.length.toLocaleString('hu-HU')})</button>`;
        for (const cat of ordered) {
            const active = state.categoryFilter === cat.code ? ' active' : '';
            html += `<button type="button" class="chip${active}" data-filter="${escapeHtml(cat.code)}">${escapeHtml(cat.shortLabel)} (${cat.count.toLocaleString('hu-HU')})</button>`;
        }
        els.filterChips.innerHTML = html;
    }

    function buildAlphaNav() {
        const letters = [];
        const seen = new Set();
        for (const s of state.settlements) {
            const first = s.name.charAt(0).toUpperCase();
            if (first && !seen.has(first)) {
                seen.add(first);
                letters.push(first);
            }
        }
        letters.sort((a, b) => collator.compare(a, b));
        els.alphaNav.innerHTML = letters
            .map(l => `<button type="button" class="alpha-btn" data-letter="${escapeHtml(l)}">${escapeHtml(l)}</button>`)
            .join('');
    }

    function syncFilterHighlights() {
        els.filterChips.querySelectorAll('.chip').forEach(btn => {
            btn.classList.toggle('active', btn.dataset.filter === state.categoryFilter);
        });
        els.statsContainer.querySelectorAll('.stat-card').forEach(card => {
            card.classList.toggle('active', card.dataset.filter === state.categoryFilter);
        });
    }

    function setFilter(code) {
        state.categoryFilter = code;
        state.activeAlpha = '';
        state.page = 1;
        syncFilterHighlights();
        syncAlphaHighlight();
        applyFilters(true);
    }

    function syncAlphaHighlight() {
        els.alphaNav.querySelectorAll('.alpha-btn').forEach(btn => {
            btn.classList.toggle('active-alpha', btn.dataset.letter === state.activeAlpha);
        });
    }

    function applyFilters(syncUrl = false) {
        const rawQuery = els.searchInput.value.trim();
        const normQuery = normalizeText(rawQuery);
        const lowerQuery = rawQuery.toLowerCase();

        state.filtered = state.settlements.filter(s => {
            if (state.categoryFilter && s.categoryCode !== state.categoryFilter) return false;
            if (rawQuery) {
                return s.name.toLowerCase().includes(lowerQuery) || s.norm.includes(normQuery);
            }
            return true;
        });

        sortData();
        renderTable();
        if (syncUrl) {
            updateUrl({
                ev: state.year,
                kereses: rawQuery || null,
                minosites: state.categoryFilter || null,
            });
        }
    }

    function sortData() {
        const dir = state.sort.dir === 'asc' ? 1 : -1;
        if (state.sort.field === 'status') {
            state.filtered.sort((a, b) => {
                const oa = state.categoryMap.get(a.categoryCode)?.order ?? 99;
                const ob = state.categoryMap.get(b.categoryCode)?.order ?? 99;
                if (oa !== ob) return (oa - ob) * dir;
                return collator.compare(a.name, b.name);
            });
        } else {
            state.filtered.sort((a, b) => collator.compare(a.name, b.name) * dir);
        }
    }

    function updateSortArrows() {
        document.querySelectorAll('.sort-arrow').forEach(el => { el.textContent = ''; });
        const arrow = state.sort.dir === 'asc' ? '↑' : '↓';
        const target = document.getElementById('sort-' + state.sort.field);
        if (target) target.textContent = arrow;
    }

    function jumpToLetter(letter) {
        els.searchInput.value = '';
        state.categoryFilter = '';
        state.activeAlpha = letter;
        state.sort = { field: 'name', dir: 'asc' };
        syncFilterHighlights();
        syncAlphaHighlight();
        updateSortArrows();

        state.filtered = [...state.settlements];
        sortData();

        const idx = state.filtered.findIndex(s => s.name.charAt(0).toUpperCase() === letter);
        state.page = idx >= 0 ? Math.floor(idx / PAGE_SIZE) + 1 : 1;
        renderTable();
        updateUrl({ ev: state.year, kereses: null, minosites: null });
    }

    function renderTable() {
        const totalPages = Math.ceil(state.filtered.length / PAGE_SIZE);
        if (state.page > totalPages) state.page = Math.max(1, totalPages);
        const start = (state.page - 1) * PAGE_SIZE;
        const pageRows = state.filtered.slice(start, start + PAGE_SIZE);

        if (pageRows.length === 0) {
            els.tableBody.innerHTML = `<tr><td colspan="2" class="empty-cell">Nincs a keresésnek megfelelő település.</td></tr>`;
            els.resultCount.textContent = 'Nincs találat';
        } else {
            els.tableBody.innerHTML = pageRows.map(s => {
                const cat = state.categoryMap.get(s.categoryCode);
                const shortLabel = cat?.shortLabel || s.categoryCode;
                const color = cat?.color || '#6b7280';
                return `<tr class="data-row" data-id="${escapeHtml(s.id)}" data-place-id="${escapeHtml(s.placeId)}" data-name="${escapeHtml(s.name)}" data-cat="${escapeHtml(s.categoryCode)}">
                    <td>${escapeHtml(s.name)}</td>
                    <td>
                        <span class="status-badge" style="background:${escapeHtml(color)}18;color:${escapeHtml(color)}">
                            <span class="dot" style="background:${escapeHtml(color)}"></span>
                            ${escapeHtml(shortLabel)}
                        </span>
                    </td>
                </tr>`;
            }).join('');

            const end = Math.min(start + PAGE_SIZE, state.filtered.length);
            els.resultCount.textContent = `${start + 1}–${end} / ${state.filtered.length.toLocaleString('hu-HU')} találat`;
        }

        renderPagination(totalPages);
    }

    function renderPagination(totalPages) {
        if (totalPages <= 1) {
            els.pagination.innerHTML = '';
            return;
        }
        const maxButtons = 7;
        let startPage = Math.max(1, state.page - Math.floor(maxButtons / 2));
        let endPage = Math.min(totalPages, startPage + maxButtons - 1);
        if (endPage - startPage < maxButtons - 1) {
            startPage = Math.max(1, endPage - maxButtons + 1);
        }

        let html = '';
        if (startPage > 1) {
            html += `<button type="button" class="page-btn" data-page="1">1</button>`;
            if (startPage > 2) html += `<span class="page-ellipsis">…</span>`;
        }
        for (let i = startPage; i <= endPage; i++) {
            html += `<button type="button" class="page-btn${i === state.page ? ' active' : ''}" data-page="${i}">${i}</button>`;
        }
        if (endPage < totalPages) {
            if (endPage < totalPages - 1) html += `<span class="page-ellipsis">…</span>`;
            html += `<button type="button" class="page-btn" data-page="${totalPages}">${totalPages}</button>`;
        }
        els.pagination.innerHTML = html;
    }

    // Detail modal
    function openModal(settlement, yearOverride = null, pushUrl = true) {
        const targetYear = yearOverride ?? state.year;
        state.modalPlace = {
            id: settlement.id,
            placeId: settlement.placeId,
            name: settlement.name,
            categoryCode: settlement.categoryCode,
        };
        state.modalYear = targetYear;

        els.modalOverlay.classList.add('open');
        document.body.style.overflow = 'hidden';

        if (pushUrl) {
            updateUrl({ ev: state.year, telepules: settlement.placeId }, false);
        }

        const cat = state.categoryMap.get(settlement.categoryCode);
        renderModalHeader({
            name: settlement.name,
            year: targetYear,
            shortLabel: cat?.shortLabel || '',
            categoryLabel: cat?.label || '',
            color: cat?.color || '#6b7280',
        });

        fetchAndRenderModalDetail(settlement, targetYear);
    }

    function renderModalHeader({ name, year, shortLabel, categoryLabel, color }) {
        const yearOpts = state.years
            .map(y => `<option value="${y}"${y === year ? ' selected' : ''}>${y}</option>`)
            .join('');
        const badgeHtml = shortLabel
            ? `<span class="modal-badge" style="background:${escapeHtml(color)}18;color:${escapeHtml(color)}">
                    <span class="dot" style="background:${escapeHtml(color)}"></span>${escapeHtml(shortLabel)}
               </span>`
            : '';
        const descHtml = categoryLabel && categoryLabel !== shortLabel
            ? `<div class="modal-cat-desc">${escapeHtml(categoryLabel)}</div>`
            : '';

        els.modalHeader.innerHTML = `<div class="modal-header-main">
            <div class="modal-title-row">
                <h2 id="modalTitle">${escapeHtml(name)}</h2>
                <select class="modal-year-select" id="modalYearSelect" aria-label="Év kiválasztása">${yearOpts}</select>
            </div>
            ${badgeHtml}
            ${descHtml}
        </div>
        <button type="button" class="modal-close" id="modalCloseBtn" aria-label="Bezárás">✕</button>`;

        document.getElementById('modalCloseBtn').addEventListener('click', closeModal);
        document.getElementById('modalYearSelect').addEventListener('change', e => {
            const newYear = Number(e.target.value);
            if (!state.modalPlace || !newYear) return;
            state.modalYear = newYear;
            fetchAndRenderModalDetail(state.modalPlace, newYear);
        });
    }

    async function fetchAndRenderModalDetail(settlement, targetYear) {
        const reqSeq = ++state.modalRequestSeq;
        els.modalBody.innerHTML = `<div class="modal-loader"><div class="spinner"></div> <span>Adatok betöltése…</span></div>`;

        try {
            const url = (targetYear === state.year && settlement.id)
                ? `/api/ivoviz/detail/${encodeURIComponent(settlement.id)}`
                : `/api/ivoviz/place/${encodeURIComponent(settlement.placeId)}?year=${encodeURIComponent(targetYear)}`;

            const resp = await fetch(url, { headers: { Accept: 'application/json' } });
            if (reqSeq !== state.modalRequestSeq) return;

            if (resp.status === 404) {
                renderModalHeader({
                    name: settlement.name,
                    year: targetYear,
                    shortLabel: 'Nincs adat',
                    categoryLabel: `Ehhez a településhez a(z) ${targetYear}. évben nincs rögzített adat.`,
                    color: '#6b7280',
                });
                els.modalBody.innerHTML = `<div class="modal-loader">Ehhez a településhez a(z) ${escapeHtml(targetYear)}. évben nincs adat.</div>`;
                return;
            }
            if (!resp.ok) throw new Error(`HTTP ${resp.status}`);

            const data = await resp.json();
            if (reqSeq !== state.modalRequestSeq) return;

            renderModalHeader({
                name: data.name || settlement.name,
                year: data.year || targetYear,
                shortLabel: data.shortLabel,
                categoryLabel: data.categoryLabel,
                color: data.color,
            });

            renderModalDetailBody(data);
        } catch (err) {
            if (reqSeq !== state.modalRequestSeq) return;
            els.modalBody.innerHTML = `<div class="modal-loader" style="color:#ef4444">
                ⚠️ Nem sikerült betölteni a részletes adatokat (${escapeHtml(err.message || 'ismeretlen hiba')}).
            </div>`;
        }
    }

    function buildParamRowsHtml(params, sectionPrefix) {
        return params.map((p, idx) => {
            const rowId = `${sectionPrefix}-${idx}`;
            const hasDesc = Boolean(p.description);
            const classes = ['param-row'];
            if (p.hasViolation) classes.push('violation');
            if (hasDesc) classes.push('has-desc');

            const unitHtml = p.unit ? `<span class="param-unit">[${escapeHtml(p.unit)}]</span>` : '';
            const infoIcon = hasDesc ? `<span class="param-info-icon" title="Paraméter leírása">i</span>` : '';

            const samplesHtml = p.samples > 0 ? escapeHtml(p.samples) : '<span class="param-na">—</span>';
            const violationsHtml = p.samples > 0
                ? (p.violations > 0
                    ? `<span class="param-violation">${escapeHtml(p.violations)}</span>`
                    : `<span class="param-compliant">${escapeHtml(p.violations ?? 0)}</span>`)
                : '<span class="param-na">—</span>';

            let complianceHtml = '<span class="param-na">—</span>';
            if (p.samples > 0 && p.compliancePercent != null) {
                const formatted = formatPercent(p.compliancePercent);
                complianceHtml = p.compliancePercent < 100
                    ? `<span class="param-violation">${escapeHtml(formatted)}</span>`
                    : escapeHtml(formatted);
            }

            const medianHtml = p.median != null ? escapeHtml(p.median) : '<span class="param-na">—</span>';
            const maxHtml = p.maximum != null ? escapeHtml(p.maximum) : '<span class="param-na">—</span>';

            let html = `<tr class="${classes.join(' ')}"${hasDesc ? ` data-desc-target="${rowId}"` : ''}>
                <td>${escapeHtml(p.name)}${unitHtml}${infoIcon}</td>
                <td>${samplesHtml}</td>
                <td>${violationsHtml}</td>
                <td>${complianceHtml}</td>
                <td>${medianHtml}</td>
                <td>${maxHtml}</td>
            </tr>`;

            if (hasDesc) {
                html += `<tr class="param-desc-row" id="${rowId}" hidden>
                    <td colspan="6">${escapeHtml(p.description)}</td>
                </tr>`;
            }
            return html;
        }).join('');
    }

    function renderModalDetailBody(data) {
        const params = data.params || [];
        const violating = params.filter(p => p.hasViolation);
        const measured = params.filter(p => p.samples > 0);
        const untested = params.filter(p => p.samples === 0);

        let html = '';

        if (violating.length > 0) {
            html += `<div class="detail-section">
                <h4 style="color:#ef4444">🚩 Kifogásolt paraméterek (${violating.length})</h4>
                <div class="table-scroll">
                <table class="detail-table">
                    <thead><tr><th>Paraméter</th><th>Minták</th><th>Kifogás</th><th>Megfelel</th><th>Medián</th><th>Max</th></tr></thead>
                    <tbody>${buildParamRowsHtml(violating, 'viol')}</tbody>
                </table>
                </div>
            </div>`;
        }

        html += `<div class="detail-section">
            <h4>📋 Vizsgált paraméterek (${measured.length})</h4>
            <div class="detail-hint">Kattints bármelyik paraméter sorára az NNGYK hivatalos magyarázatához.</div>`;

        if (measured.length === 0) {
            html += `<div class="modal-loader">Nincs részletes mérési adat.</div>`;
        } else {
            html += `<div class="table-scroll">
                <table class="detail-table">
                    <thead><tr><th>Paraméter</th><th>Minták</th><th>Kifogás</th><th>Megfelel</th><th>Medián</th><th>Max</th></tr></thead>
                    <tbody>${buildParamRowsHtml(measured, 'meas')}</tbody>
                </table>
            </div>`;
        }
        html += `</div>`;

        if (untested.length > 0) {
            html += `<details class="untested-details">
                <summary>Nem vizsgált paraméterek (${untested.length})</summary>
                <div class="table-scroll">
                <table class="detail-table">
                    <thead><tr><th>Paraméter</th><th>Minták</th><th>Kifogás</th><th>Megfelel</th><th>Medián</th><th>Max</th></tr></thead>
                    <tbody>${buildParamRowsHtml(untested, 'untest')}</tbody>
                </table>
                </div>
            </details>`;
        }

        els.modalBody.innerHTML = html;
    }

    function closeModal() {
        els.modalOverlay.classList.remove('open');
        document.body.style.overflow = '';
        state.modalPlace = null;
        state.modalYear = null;
        updateUrl({ telepules: null }, false);
    }

    // Event bindings
    els.yearSelect.addEventListener('change', async () => {
        const nextYear = Number(els.yearSelect.value);
        if (!nextYear || nextYear === state.year) return;
        state.page = 1;
        state.activeAlpha = '';
        updateUrl({ ev: nextYear, telepules: null }, false);
        await loadYear(nextYear);
    });

    els.statsContainer.addEventListener('click', e => {
        const card = e.target.closest('.stat-card');
        if (!card) return;
        const code = card.dataset.filter ?? '';
        setFilter(state.categoryFilter === code && code !== '' ? '' : code);
    });

    els.filterChips.addEventListener('click', e => {
        const chip = e.target.closest('.chip');
        if (!chip) return;
        setFilter(chip.dataset.filter ?? '');
    });

    els.alphaNav.addEventListener('click', e => {
        const btn = e.target.closest('.alpha-btn');
        if (!btn) return;
        jumpToLetter(btn.dataset.letter);
    });

    els.searchInput.addEventListener('input', () => {
        state.page = 1;
        state.activeAlpha = '';
        syncAlphaHighlight();
        applyFilters(true);
    });

    document.querySelectorAll('th[data-sort]').forEach(th => {
        th.addEventListener('click', () => {
            const field = th.dataset.sort;
            if (state.sort.field === field) {
                state.sort.dir = state.sort.dir === 'asc' ? 'desc' : 'asc';
            } else {
                state.sort.field = field;
                state.sort.dir = 'asc';
            }
            sortData();
            renderTable();
            updateSortArrows();
        });
    });

    els.tableBody.addEventListener('click', e => {
        const row = e.target.closest('tr.data-row');
        if (!row) return;
        openModal({
            id: row.dataset.id,
            placeId: row.dataset.placeId,
            name: row.dataset.name,
            categoryCode: row.dataset.cat,
        });
    });

    els.pagination.addEventListener('click', e => {
        const btn = e.target.closest('.page-btn');
        if (!btn) return;
        state.page = Number(btn.dataset.page);
        renderTable();
        const wrap = document.querySelector('.table-wrap');
        if (wrap) {
            window.scrollTo({ top: Math.max(0, wrap.offsetTop - 96), behavior: 'smooth' });
        }
    });

    els.modalOverlay.addEventListener('click', e => {
        if (e.target === els.modalOverlay) closeModal();
    });

    els.modalBody.addEventListener('click', e => {
        const row = e.target.closest('tr.param-row.has-desc');
        if (!row) return;
        const target = document.getElementById(row.dataset.descTarget);
        if (target) target.hidden = !target.hidden;
    });

    document.addEventListener('keydown', e => {
        if (e.key === 'Escape' && els.modalOverlay.classList.contains('open')) {
            closeModal();
        }
    });

    // Init from URL
    async function init() {
        initTheme();
        const params = new URL(window.location.href).searchParams;
        const requestedYear = Number(params.get('ev')) || null;
        const initialSearch = params.get('kereses') || '';
        const initialCategory = params.get('minosites') || '';
        const initialPlace = params.get('telepules') || '';

        if (initialSearch) els.searchInput.value = initialSearch;
        if (initialCategory) state.categoryFilter = initialCategory;

        await loadYear(requestedYear);

        if (initialPlace) {
            const match = state.settlements.find(
                s => s.placeId === initialPlace || s.id === initialPlace || normalizeText(s.name) === normalizeText(initialPlace)
            );
            if (match) {
                openModal(match, state.year, false);
            }
        }
    }

    init();
})();

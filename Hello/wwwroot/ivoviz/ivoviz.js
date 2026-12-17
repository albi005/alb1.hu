(() => {
    const HUNGARY_CENTER = { lat: 47.16, lng: 19.45 };
    const TILE_SIZE = 256;
    const MIN_ZOOM = 6.2;
    const MAX_ZOOM = 14.5;
    const LIST_BATCH = 160;
    const HARDNESS_PARAM_ID = 'parameter-a95e563264f25f3a';

    const collator = new Intl.Collator('hu', { sensitivity: 'base' });

    const CATEGORY_ORDER = {
        'nem-ihato': 0,
        'eseti-elteres': 1,
        'kifogasolt': 2,
        'megfelelo': 3,
    };

    const DRAW_ORDER = ['megfelelo', 'kifogasolt', 'eseti-elteres', 'nem-ihato'];

    const THEME_COLORS = {
        light: {
            megfelelo: '#16875a',
            kifogasolt: '#c78500',
            'eseti-elteres': '#d95b16',
            'nem-ihato': '#c62828',
            halo: '#ffffff',
            labelBg: 'rgba(255, 255, 255, 0.94)',
            labelInk: '#17191c',
            labelBorder: 'rgba(23, 25, 28, 0.16)',
        },
        dark: {
            megfelelo: '#2bb673',
            kifogasolt: '#eab308',
            'eseti-elteres': '#f97316',
            'nem-ihato': '#f05252',
            halo: '#111318',
            labelBg: 'rgba(21, 24, 32, 0.94)',
            labelInk: '#eceef2',
            labelBorder: 'rgba(255, 255, 255, 0.16)',
        },
    };

    const state = {
        theme: 'light',
        year: null,
        years: [],
        categories: [],
        categoryMap: new Map(),
        settlements: [],
        filtered: [],
        filteredIds: new Set(),
        renderedCount: 0,
        categoryFilter: '',
        sortMode: 'name', // 'name' | 'severity'
        kbdIndex: -1,
        hovered: null,
        selected: null,
        detailYear: null,
        detailSeq: 0,
        historySeq: 0,
    };

    const els = {
        appShell: document.getElementById('appShell'),
        yearSelect: document.getElementById('yearSelect'),
        themeBtn: document.getElementById('themeBtn'),
        errorBanner: document.getElementById('errorBanner'),
        listView: document.getElementById('listView'),
        detailView: document.getElementById('detailView'),
        searchInput: document.getElementById('searchInput'),
        clearSearchBtn: document.getElementById('clearSearchBtn'),
        searchKbd: document.getElementById('searchKbd'),
        distBar: document.getElementById('distBar'),
        filterPills: document.getElementById('filterPills'),
        listCount: document.getElementById('listCount'),
        sortToggleBtn: document.getElementById('sortToggleBtn'),
        listScroll: document.getElementById('listScroll'),
        listLoader: document.getElementById('listLoader'),
        settlementList: document.getElementById('settlementList'),
        backBtn: document.getElementById('backBtn'),
        detailCoords: document.getElementById('detailCoords'),
        detailScroll: document.getElementById('detailScroll'),
        detailHead: document.getElementById('detailHead'),
        historyStripWrap: document.getElementById('historyStripWrap'),
        detailContent: document.getElementById('detailContent'),
        mapCanvas: document.getElementById('mapCanvas'),
        mapTooltip: document.getElementById('mapTooltip'),
        zoomInBtn: document.getElementById('zoomInBtn'),
        zoomOutBtn: document.getElementById('zoomOutBtn'),
        resetViewBtn: document.getElementById('resetViewBtn'),
        locateBtn: document.getElementById('locateBtn'),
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

    function palette() {
        return THEME_COLORS[state.theme] || THEME_COLORS.light;
    }

    function statusColor(code) {
        const pal = palette();
        return pal[code] || state.categoryMap.get(code)?.color || '#7c8594';
    }

    function statusCssColor(code) {
        if (CATEGORY_ORDER[code] !== undefined) return `var(--st-${code})`;
        return state.categoryMap.get(code)?.color || '#7c8594';
    }

    function shortStatus(code) {
        return state.categoryMap.get(code)?.shortLabel || code;
    }

    function formatPercent(val) {
        if (val == null || Number.isNaN(Number(val))) return '—';
        const num = Number(val);
        return (Number.isInteger(num) ? String(num) : num.toFixed(1).replace('.', ',')) + '%';
    }

    function formatHuNumber(val, decimals = 1) {
        if (val == null || Number.isNaN(Number(val))) return '—';
        const num = Number(val);
        const s = Number.isInteger(num) ? String(num) : num.toFixed(decimals);
        return s.replace('.', ',');
    }

    function classifyHardness(caoMgL) {
        if (caoMgL < 40) return 'Nagyon lágy';
        if (caoMgL < 80) return 'Lágy';
        if (caoMgL < 180) return 'Közepesen kemény';
        if (caoMgL < 300) return 'Kemény';
        return 'Nagyon kemény';
    }

    function updateUrl(changes, push = false) {
        const url = new URL(window.location.href);
        for (const [k, v] of Object.entries(changes)) {
            if (v == null || v === '') url.searchParams.delete(k);
            else url.searchParams.set(k, String(v));
        }
        if (push) window.history.pushState({}, '', url);
        else window.history.replaceState({}, '', url);
    }

    function showError(message, retryFn) {
        els.errorBanner.innerHTML = '';
        const span = document.createElement('span');
        span.textContent = message;
        els.errorBanner.appendChild(span);
        if (retryFn) {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'retry-btn';
            btn.textContent = 'Újra';
            btn.addEventListener('click', retryFn);
            els.errorBanner.appendChild(btn);
        }
        els.errorBanner.hidden = false;
    }

    function clearError() {
        els.errorBanner.hidden = true;
        els.errorBanner.innerHTML = '';
    }

    // -------------------------------------------------------------------------
    // Lightweight Web-Mercator Slippy Canvas Map
    // -------------------------------------------------------------------------
    class WaterMap {
        constructor(canvas) {
            this.canvas = canvas;
            this.ctx = canvas.getContext('2d');
            this.dpr = Math.min(window.devicePixelRatio || 1, 2);
            this.width = 0;
            this.height = 0;

            this.centerLat = HUNGARY_CENTER.lat;
            this.centerLng = HUNGARY_CENTER.lng;
            this.zoom = 7.2;

            this.tiles = new Map();
            this.maxTiles = 220;
            this.rafId = 0;
            this.anim = null;

            this.dragging = false;
            this.dragMoved = false;
            this.lastPointer = null;
            this.pointers = new Map();
            this.pinchStartDist = 0;
            this.pinchStartZoom = 0;

            this.bindEvents();
            this.resize(true);
        }

        lngToWorldX(lng, z) {
            return ((lng + 180) / 360) * TILE_SIZE * Math.pow(2, z);
        }

        latToWorldY(lat, z) {
            const rad = (lat * Math.PI) / 180;
            const n = Math.log(Math.tan(Math.PI / 4 + rad / 2));
            return ((1 - n / Math.PI) / 2) * TILE_SIZE * Math.pow(2, z);
        }

        worldToLng(x, z) {
            return (x / (TILE_SIZE * Math.pow(2, z))) * 360 - 180;
        }

        worldToLat(y, z) {
            const n = Math.PI - (2 * Math.PI * y) / (TILE_SIZE * Math.pow(2, z));
            return (180 / Math.PI) * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n)));
        }

        project(lat, lng) {
            const cx = this.lngToWorldX(this.centerLng, this.zoom);
            const cy = this.latToWorldY(this.centerLat, this.zoom);
            return {
                x: this.lngToWorldX(lng, this.zoom) - cx + this.width / 2,
                y: this.latToWorldY(lat, this.zoom) - cy + this.height / 2,
            };
        }

        unproject(sx, sy) {
            const cx = this.lngToWorldX(this.centerLng, this.zoom);
            const cy = this.latToWorldY(this.centerLat, this.zoom);
            return {
                lat: this.worldToLat(cy + (sy - this.height / 2), this.zoom),
                lng: this.worldToLng(cx + (sx - this.width / 2), this.zoom),
            };
        }

        fitHungary(animate = false) {
            // Hungary spans ~16.1°E–22.9°E (6.8°) and ~45.7°N–48.6°N (2.9°)
            const targetW = Math.max(240, this.width - 48);
            const targetH = Math.max(180, this.height - 48);
            const zx = Math.log2((targetW * 360) / (TILE_SIZE * 7.2));
            const zy = Math.log2((targetH * 180) / (TILE_SIZE * 4.4));
            const z = Math.max(MIN_ZOOM, Math.min(8.4, Math.min(zx, zy)));
            if (animate) {
                this.flyTo(HUNGARY_CENTER.lat, HUNGARY_CENTER.lng, z);
            } else {
                this.anim = null;
                this.centerLat = HUNGARY_CENTER.lat;
                this.centerLng = HUNGARY_CENTER.lng;
                this.zoom = z;
                this.requestDraw();
            }
        }

        flyTo(lat, lng, targetZoom) {
            const z = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, targetZoom));
            this.anim = {
                startTime: performance.now(),
                duration: 380,
                fromLat: this.centerLat,
                fromLng: this.centerLng,
                fromZoom: this.zoom,
                toLat: lat,
                toLng: lng,
                toZoom: z,
            };
            this.requestDraw();
        }

        zoomBy(delta, anchorX = this.width / 2, anchorY = this.height / 2) {
            this.anim = null;
            const nextZoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, this.zoom + delta));
            if (nextZoom === this.zoom) return;
            const before = this.unproject(anchorX, anchorY);
            this.zoom = nextZoom;
            const after = this.project(before.lat, before.lng);
            const cx = this.lngToWorldX(this.centerLng, this.zoom) + (after.x - anchorX);
            const cy = this.latToWorldY(this.centerLat, this.zoom) + (after.y - anchorY);
            this.centerLng = this.worldToLng(cx, this.zoom);
            this.centerLat = this.clampLat(this.worldToLat(cy, this.zoom));
            this.requestDraw();
        }

        clampLat(lat) {
            return Math.max(43.5, Math.min(50.5, lat));
        }

        clampLng(lng) {
            return Math.max(13.0, Math.min(26.0, lng));
        }

        resize(fitInitial = false) {
            const rect = this.canvas.parentElement.getBoundingClientRect();
            this.dpr = Math.min(window.devicePixelRatio || 1, 2);
            this.width = Math.max(1, Math.round(rect.width));
            this.height = Math.max(1, Math.round(rect.height));
            this.canvas.width = Math.round(this.width * this.dpr);
            this.canvas.height = Math.round(this.height * this.dpr);
            if (fitInitial) this.fitHungary(false);
            else this.requestDraw();
        }

        tileLayers() {
            return state.theme === 'dark'
                ? ['Canvas/World_Dark_Gray_Base', 'Canvas/World_Dark_Gray_Reference']
                : ['Canvas/World_Light_Gray_Base', 'Canvas/World_Light_Gray_Reference'];
        }

        getTile(layer, z, x, y) {
            const key = `${layer}/${z}/${y}/${x}`;
            let entry = this.tiles.get(key);
            if (entry) {
                entry.used = performance.now();
                return entry;
            }
            const img = new Image();
            img.crossOrigin = 'anonymous';
            entry = { img, loaded: false, failed: false, used: performance.now() };
            img.onload = () => {
                entry.loaded = true;
                this.requestDraw();
            };
            img.onerror = () => {
                entry.failed = true;
            };
            img.src = `https://server.arcgisonline.com/ArcGIS/rest/services/${layer}/MapServer/tile/${z}/${y}/${x}`;
            this.tiles.set(key, entry);

            if (this.tiles.size > this.maxTiles * 2) {
                const oldest = [...this.tiles.entries()]
                    .sort((a, b) => a[1].used - b[1].used)
                    .slice(0, 80);
                for (const [k] of oldest) this.tiles.delete(k);
            }
            return entry;
        }

        drawTileLayer(ctx, layer, tileZ, scale, scaledTile, cx, cy, minX, maxX, minY, maxY) {
            for (let x = minX; x <= maxX; x++) {
                for (let y = minY; y <= maxY; y++) {
                    const dx = (x * TILE_SIZE - cx) * scale + this.width / 2;
                    const dy = (y * TILE_SIZE - cy) * scale + this.height / 2;
                    const tile = this.getTile(layer, tileZ, x, y);
                    if (tile.loaded) {
                        ctx.drawImage(tile.img, dx, dy, scaledTile + 0.5, scaledTile + 0.5);
                    } else if (tileZ > 5) {
                        const pz = tileZ - 1;
                        const px = Math.floor(x / 2);
                        const py = Math.floor(y / 2);
                        const parent = this.tiles.get(`${layer}/${pz}/${py}/${px}`);
                        if (parent && parent.loaded) {
                            const sw = parent.img.naturalWidth / 2;
                            const sh = parent.img.naturalHeight / 2;
                            const sx = (x % 2) * sw;
                            const sy = (y % 2) * sh;
                            ctx.drawImage(parent.img, sx, sy, sw, sh, dx, dy, scaledTile + 0.5, scaledTile + 0.5);
                        }
                    }
                }
            }
        }

        requestDraw() {
            if (this.rafId) return;
            this.rafId = requestAnimationFrame(now => {
                this.rafId = 0;
                this.tick(now);
            });
        }

        tick(now) {
            if (this.anim) {
                const t = Math.min(1, (now - this.anim.startTime) / this.anim.duration);
                const ease = 1 - Math.pow(1 - t, 3);
                this.centerLat = this.anim.fromLat + (this.anim.toLat - this.anim.fromLat) * ease;
                this.centerLng = this.anim.fromLng + (this.anim.toLng - this.anim.fromLng) * ease;
                this.zoom = this.anim.fromZoom + (this.anim.toZoom - this.anim.fromZoom) * ease;
                if (t >= 1) this.anim = null;
                else this.requestDraw();
            }
            this.draw();
        }

        draw() {
            const ctx = this.ctx;
            ctx.save();
            ctx.scale(this.dpr, this.dpr);

            // Background
            ctx.fillStyle = getComputedStyle(document.documentElement).getPropertyValue('--map-bg').trim() || '#e7e9eb';
            ctx.fillRect(0, 0, this.width, this.height);

            // Tiles
            const tileZ = Math.max(5, Math.min(15, Math.round(this.zoom)));
            const scale = Math.pow(2, this.zoom - tileZ);
            const scaledTile = TILE_SIZE * scale;
            const maxIndex = Math.pow(2, tileZ);

            const cx = this.lngToWorldX(this.centerLng, tileZ);
            const cy = this.latToWorldY(this.centerLat, tileZ);
            const halfW = this.width / (2 * scale);
            const halfH = this.height / (2 * scale);

            const minX = Math.max(0, Math.floor((cx - halfW) / TILE_SIZE));
            const maxX = Math.min(maxIndex - 1, Math.floor((cx + halfW) / TILE_SIZE));
            const minY = Math.max(0, Math.floor((cy - halfH) / TILE_SIZE));
            const maxY = Math.min(maxIndex - 1, Math.floor((cy + halfH) / TILE_SIZE));

            const [baseLayer, refLayer] = this.tileLayers();
            this.drawTileLayer(ctx, baseLayer, tileZ, scale, scaledTile, cx, cy, minX, maxX, minY, maxY);
            this.drawTileLayer(ctx, refLayer, tileZ, scale, scaledTile, cx, cy, minX, maxX, minY, maxY);

            // Settlement points
            this.drawSettlements(ctx);
            ctx.restore();
        }

        drawSettlements(ctx) {
            if (!state.settlements.length) return;
            const pal = palette();
            const isFiltered = Boolean(state.categoryFilter || els.searchInput.value.trim());
            const zFactor = Math.max(0, Math.min(1, (this.zoom - 6.5) / 5));

            const buckets = {
                dim: [],
                megfelelo: [],
                kifogasolt: [],
                'eseti-elteres': [],
                'nem-ihato': [],
            };

            const pad = 20;
            for (const s of state.settlements) {
                if (s.lat == null || s.lng == null) continue;
                const p = this.project(s.lat, s.lng);
                if (p.x < -pad || p.x > this.width + pad || p.y < -pad || p.y > this.height + pad) continue;
                const item = { s, x: p.x, y: p.y };
                if (isFiltered && !state.filteredIds.has(s.id)) {
                    buckets.dim.push(item);
                } else {
                    const key = buckets[s.categoryCode] ? s.categoryCode : 'megfelelo';
                    buckets[key].push(item);
                }
            }

            // Dimmed context dots
            if (buckets.dim.length) {
                ctx.fillStyle = state.theme === 'dark' ? 'rgba(148, 163, 184, 0.16)' : 'rgba(100, 110, 125, 0.15)';
                const r = 1.8 + zFactor * 1.4;
                ctx.beginPath();
                for (const item of buckets.dim) {
                    ctx.moveTo(item.x + r, item.y);
                    ctx.arc(item.x, item.y, r, 0, Math.PI * 2);
                }
                ctx.fill();
            }

            // Active dots in severity Z-order
            for (const code of DRAW_ORDER) {
                const list = buckets[code];
                if (!list.length) continue;

                const isSevere = code === 'nem-ihato';
                const isWarn = code === 'eseti-elteres';
                const isMild = code === 'kifogasolt';

                const r = isSevere
                    ? 4.2 + zFactor * 3.2
                    : isWarn
                        ? 3.3 + zFactor * 2.8
                        : isMild
                            ? 2.7 + zFactor * 2.7
                            : 2.3 + zFactor * 2.6;

                ctx.globalAlpha = code === 'megfelelo' ? (0.72 + zFactor * 0.24) : 0.94;
                ctx.fillStyle = statusColor(code);

                ctx.beginPath();
                for (const item of list) {
                    ctx.moveTo(item.x + r, item.y);
                    ctx.arc(item.x, item.y, r, 0, Math.PI * 2);
                }
                ctx.fill();

                if (isSevere || isWarn || zFactor > 0.35) {
                    ctx.globalAlpha = isSevere ? 0.9 : 0.65;
                    ctx.strokeStyle = pal.halo;
                    ctx.lineWidth = isSevere ? 1.5 : 1;
                    ctx.stroke();
                }
            }

            ctx.globalAlpha = 1;

            // Highlight hovered and selected settlements
            if (state.hovered && (!state.selected || state.hovered.placeId !== state.selected.placeId)) {
                this.drawEmphasisMarker(ctx, state.hovered, false);
            }
            if (state.selected) {
                this.drawEmphasisMarker(ctx, state.selected, true);
            }
        }

        drawEmphasisMarker(ctx, settlement, showLabel) {
            if (settlement.lat == null || settlement.lng == null) return;
            const p = this.project(settlement.lat, settlement.lng);
            if (p.x < -40 || p.x > this.width + 40 || p.y < -40 || p.y > this.height + 40) return;

            const pal = palette();
            const color = statusColor(settlement.categoryCode);

            // Outer ring
            ctx.beginPath();
            ctx.arc(p.x, p.y, showLabel ? 11 : 9, 0, Math.PI * 2);
            ctx.fillStyle = color + '28';
            ctx.fill();

            // Core marker
            ctx.beginPath();
            ctx.arc(p.x, p.y, showLabel ? 6 : 5, 0, Math.PI * 2);
            ctx.fillStyle = color;
            ctx.fill();
            ctx.lineWidth = 2.2;
            ctx.strokeStyle = pal.halo;
            ctx.stroke();

            if (showLabel) {
                ctx.font = '600 12px "IBM Plex Sans", sans-serif';
                const text = settlement.name;
                const tw = ctx.measureText(text).width;
                const padX = 8;
                const boxW = tw + padX * 2;
                const boxH = 24;
                const bx = Math.round(p.x - boxW / 2);
                const by = Math.round(p.y - 16 - boxH);

                ctx.fillStyle = pal.labelBg;
                ctx.strokeStyle = pal.labelBorder;
                ctx.lineWidth = 1;
                this.roundRect(ctx, bx, by, boxW, boxH, 5);
                ctx.fill();
                ctx.stroke();

                ctx.fillStyle = pal.labelInk;
                ctx.textAlign = 'center';
                ctx.textBaseline = 'middle';
                ctx.fillText(text, p.x, by + boxH / 2 + 0.5);
            }
        }

        roundRect(ctx, x, y, w, h, r) {
            ctx.beginPath();
            ctx.moveTo(x + r, y);
            ctx.arcTo(x + w, y, x + w, y + h, r);
            ctx.arcTo(x + w, y + h, x, y + h, r);
            ctx.arcTo(x, y + h, x, y, r);
            ctx.arcTo(x, y, x + w, y, r);
            ctx.closePath();
        }

        hitTest(sx, sy) {
            const isFiltered = Boolean(state.categoryFilter || els.searchInput.value.trim());
            const list = isFiltered ? state.filtered : state.settlements;
            let best = null;
            let bestScore = Infinity;
            const threshold = 13;

            for (const s of list) {
                if (s.lat == null || s.lng == null) continue;
                const p = this.project(s.lat, s.lng);
                const dx = p.x - sx;
                const dy = p.y - sy;
                const dist = Math.hypot(dx, dy);
                if (dist <= threshold) {
                    // Slight preference for higher-severity overlapping dots
                    const sevBonus = (CATEGORY_ORDER[s.categoryCode] ?? 3) * 0.6;
                    const score = dist + sevBonus;
                    if (score < bestScore) {
                        bestScore = score;
                        best = { s, x: p.x, y: p.y };
                    }
                }
            }
            return best;
        }

        bindEvents() {
            const c = this.canvas;

            c.addEventListener('pointerdown', e => {
                this.anim = null;
                c.setPointerCapture(e.pointerId);
                this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

                if (this.pointers.size === 1) {
                    this.dragging = true;
                    this.dragMoved = false;
                    this.lastPointer = { x: e.clientX, y: e.clientY };
                    c.classList.add('dragging');
                } else if (this.pointers.size === 2) {
                    const pts = [...this.pointers.values()];
                    this.pinchStartDist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
                    this.pinchStartZoom = this.zoom;
                }
            });

            c.addEventListener('pointermove', e => {
                const rect = c.getBoundingClientRect();
                const sx = e.clientX - rect.left;
                const sy = e.clientY - rect.top;

                if (this.pointers.has(e.pointerId)) {
                    this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
                }

                if (this.pointers.size === 2) {
                    const pts = [...this.pointers.values()];
                    const dist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
                    if (this.pinchStartDist > 0) {
                        const midX = (pts[0].x + pts[1].x) / 2 - rect.left;
                        const midY = (pts[0].y + pts[1].y) / 2 - rect.top;
                        const targetZ = this.pinchStartZoom + Math.log2(dist / this.pinchStartDist);
                        this.zoomBy(targetZ - this.zoom, midX, midY);
                        this.dragMoved = true;
                    }
                    return;
                }

                if (this.dragging && this.lastPointer) {
                    const dx = e.clientX - this.lastPointer.x;
                    const dy = e.clientY - this.lastPointer.y;
                    if (Math.hypot(dx, dy) > 2) this.dragMoved = true;
                    this.lastPointer = { x: e.clientX, y: e.clientY };

                    const cx = this.lngToWorldX(this.centerLng, this.zoom) - dx;
                    const cy = this.latToWorldY(this.centerLat, this.zoom) - dy;
                    this.centerLng = this.clampLng(this.worldToLng(cx, this.zoom));
                    this.centerLat = this.clampLat(this.worldToLat(cy, this.zoom));
                    this.hideTooltip();
                    this.requestDraw();
                    return;
                }

                // Hover hit test
                if (e.pointerType === 'mouse') {
                    const hit = this.hitTest(sx, sy);
                    const prev = state.hovered;
                    state.hovered = hit ? hit.s : null;
                    c.classList.toggle('hovering', Boolean(hit));
                    if (hit) {
                        this.showTooltip(hit.s, hit.x, hit.y);
                    } else {
                        this.hideTooltip();
                    }
                    if (prev !== state.hovered) this.requestDraw();
                }
            });

            const endPointer = e => {
                const wasDragMoved = this.dragMoved;
                this.pointers.delete(e.pointerId);
                if (this.pointers.size < 2) this.pinchStartDist = 0;

                if (this.pointers.size === 0) {
                    this.dragging = false;
                    this.lastPointer = null;
                    c.classList.remove('dragging');

                    if (!wasDragMoved && e.type === 'pointerup') {
                        const rect = c.getBoundingClientRect();
                        const hit = this.hitTest(e.clientX - rect.left, e.clientY - rect.top);
                        if (hit) {
                            this.hideTooltip();
                            selectSettlement(hit.s, { fly: true, pushUrl: true });
                        }
                    }
                }
            };

            c.addEventListener('pointerup', endPointer);
            c.addEventListener('pointercancel', endPointer);
            c.addEventListener('pointerleave', () => {
                if (!this.dragging) {
                    state.hovered = null;
                    this.hideTooltip();
                    this.requestDraw();
                }
            });

            c.addEventListener('wheel', e => {
                e.preventDefault();
                const rect = c.getBoundingClientRect();
                const sx = e.clientX - rect.left;
                const sy = e.clientY - rect.top;
                const delta = -e.deltaY * (e.deltaMode === 1 ? 0.04 : 0.0018);
                this.zoomBy(Math.max(-0.9, Math.min(0.9, delta)), sx, sy);
            }, { passive: false });

            c.addEventListener('dblclick', e => {
                const rect = c.getBoundingClientRect();
                this.zoomBy(1.2, e.clientX - rect.left, e.clientY - rect.top);
            });
        }

        showTooltip(settlement, x, y) {
            const color = statusCssColor(settlement.categoryCode);
            els.mapTooltip.innerHTML = `<span class="tooltip-dot" style="background:${escapeHtml(color)}"></span>
                <span class="tooltip-name">${escapeHtml(settlement.name)}</span>
                <span class="tooltip-status">${escapeHtml(shortStatus(settlement.categoryCode))}</span>`;
            els.mapTooltip.style.left = `${Math.round(x)}px`;
            els.mapTooltip.style.top = `${Math.round(y)}px`;
            els.mapTooltip.hidden = false;
        }

        hideTooltip() {
            els.mapTooltip.hidden = true;
        }
    }

    const map = new WaterMap(els.mapCanvas);
    new ResizeObserver(() => map.resize(false)).observe(els.mapCanvas.parentElement);

    // -------------------------------------------------------------------------
    // Theme
    // -------------------------------------------------------------------------
    function applyTheme(theme) {
        state.theme = theme;
        document.documentElement.setAttribute('data-theme', theme === 'dark' ? 'dark' : '');
        map.requestDraw();
    }

    function initTheme() {
        const stored = localStorage.getItem('ivoviz-theme') || localStorage.getItem('theme');
        const prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
        applyTheme(stored === 'dark' || (!stored && prefersDark) ? 'dark' : 'light');
    }

    els.themeBtn.addEventListener('click', () => {
        const next = state.theme === 'dark' ? 'light' : 'dark';
        localStorage.setItem('ivoviz-theme', next);
        applyTheme(next);
    });

    // -------------------------------------------------------------------------
    // Data Loading
    // -------------------------------------------------------------------------
    async function loadYear(requestedYear) {
        clearError();
        els.yearSelect.disabled = true;
        els.listLoader.hidden = false;

        try {
            const qs = requestedYear ? '?year=' + encodeURIComponent(requestedYear) : '';
            const resp = await fetch('/api/ivoviz/summary' + qs, {
                headers: { Accept: 'application/json' },
            });
            if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
            const data = await resp.json();

            state.year = data.year;
            state.years = data.years || [data.year];
            state.categories = data.categories || [];
            state.categoryMap = new Map(state.categories.map(c => [c.code, c]));
            state.settlements = (data.settlements || []).map(s => ({
                ...s,
                norm: normalizeText(s.name),
            }));

            document.title = `Magyarországi ivóvízminőség (${state.year}) — alb1.hu`;
            els.yearSelect.innerHTML = state.years
                .map(y => `<option value="${y}"${y === state.year ? ' selected' : ''}>${y}</option>`)
                .join('');
            els.yearSelect.disabled = false;

            if (state.categoryFilter && !state.categoryMap.has(state.categoryFilter)) {
                state.categoryFilter = '';
            }

            renderDistribution();
            renderFilterPills();
            applyFilters(false);
            els.listLoader.hidden = true;
            map.requestDraw();

            // If a settlement is currently open, refresh it for the newly chosen year
            if (state.selected) {
                const match = state.settlements.find(s => s.placeId === state.selected.placeId);
                if (match) {
                    state.selected = match;
                    state.detailYear = state.year;
                    loadDetail(match, state.year);
                } else {
                    state.detailYear = state.year;
                    loadDetail(state.selected, state.year);
                }
            }
        } catch (err) {
            els.listLoader.hidden = true;
            els.yearSelect.disabled = false;
            showError('Nem sikerült betölteni az NNGYK adatokat.', () => loadYear(requestedYear));
        }
    }

    // -------------------------------------------------------------------------
    // Distribution Bar + Filter Pills + List
    // -------------------------------------------------------------------------
    function renderDistribution() {
        const total = state.settlements.length || 1;
        els.distBar.innerHTML = state.categories.map(cat => {
            const pct = (cat.count / total) * 100;
            const dimmed = state.categoryFilter && state.categoryFilter !== cat.code ? ' dimmed' : '';
            const title = `${cat.shortLabel}: ${cat.count.toLocaleString('hu-HU')} (${pct.toFixed(1).replace('.', ',')}%)`;
            return `<div class="dist-seg${dimmed}" data-filter="${escapeHtml(cat.code)}" style="width:${pct}%;background:${escapeHtml(statusCssColor(cat.code))}" title="${escapeHtml(title)}"></div>`;
        }).join('');
    }

    function renderFilterPills() {
        els.filterPills.innerHTML = state.categories.map(cat => {
            const active = state.categoryFilter === cat.code ? ' active' : '';
            const dimmed = state.categoryFilter && state.categoryFilter !== cat.code ? ' dimmed' : '';
            const color = statusCssColor(cat.code);
            return `<button type="button" class="filter-pill${active}${dimmed}" data-filter="${escapeHtml(cat.code)}" style="--pill-color:${escapeHtml(color)}" title="${escapeHtml(cat.label)}">
                <span class="pill-left">
                    <span class="pill-dot"></span>
                    <span class="pill-name">${escapeHtml(cat.shortLabel)}</span>
                </span>
                <span class="pill-count">${cat.count.toLocaleString('hu-HU')}</span>
            </button>`;
        }).join('');
    }

    function toggleCategoryFilter(code) {
        state.categoryFilter = state.categoryFilter === code ? '' : code;
        renderDistribution();
        renderFilterPills();
        applyFilters(true);
    }

    function applyFilters(syncUrl = false) {
        const raw = els.searchInput.value.trim();
        const norm = normalizeText(raw);
        els.clearSearchBtn.hidden = !raw;
        els.searchKbd.hidden = Boolean(raw);

        let list = state.settlements.filter(s => {
            if (state.categoryFilter && s.categoryCode !== state.categoryFilter) return false;
            if (norm) return s.norm.includes(norm);
            return true;
        });

        if (norm) {
            list.sort((a, b) => {
                const aStarts = a.norm.startsWith(norm) ? 0 : 1;
                const bStarts = b.norm.startsWith(norm) ? 0 : 1;
                if (aStarts !== bStarts) return aStarts - bStarts;
                return collator.compare(a.name, b.name);
            });
        } else if (state.sortMode === 'severity') {
            list.sort((a, b) => {
                const oa = CATEGORY_ORDER[a.categoryCode] ?? 9;
                const ob = CATEGORY_ORDER[b.categoryCode] ?? 9;
                if (oa !== ob) return oa - ob;
                return collator.compare(a.name, b.name);
            });
        } else {
            list.sort((a, b) => collator.compare(a.name, b.name));
        }

        state.filtered = list;
        state.filteredIds = new Set(list.map(s => s.id));
        state.kbdIndex = norm && list.length ? 0 : -1;

        const total = state.settlements.length;
        els.listCount.textContent = list.length === total
            ? `${total.toLocaleString('hu-HU')} település`
            : `${list.length.toLocaleString('hu-HU')} / ${total.toLocaleString('hu-HU')} település`;

        els.settlementList.innerHTML = '';
        state.renderedCount = 0;
        els.listScroll.scrollTop = 0;

        if (list.length === 0) {
            els.settlementList.innerHTML = `<div class="state-placeholder">Nincs a keresésnek megfelelő település.</div>`;
        } else {
            appendListBatch();
        }

        map.requestDraw();

        if (syncUrl) {
            updateUrl({
                ev: state.year,
                kereses: raw || null,
                minosites: state.categoryFilter || null,
            });
        }
    }

    function appendListBatch() {
        if (state.renderedCount >= state.filtered.length) return;
        const nextEnd = Math.min(state.filtered.length, state.renderedCount + LIST_BATCH);
        const frag = document.createDocumentFragment();

        for (let i = state.renderedCount; i < nextEnd; i++) {
            const s = state.filtered[i];
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'settlement-row' + (i === state.kbdIndex ? ' kbd-active' : '');
            btn.dataset.index = String(i);
            btn.dataset.id = s.id;
            btn.dataset.placeId = s.placeId;

            const statusCls = s.categoryCode === 'nem-ihato'
                ? ' severe'
                : s.categoryCode === 'eseti-elteres'
                    ? ' warn'
                    : '';

            btn.innerHTML = `<span class="row-main">
                <span class="row-dot" style="background:${escapeHtml(statusCssColor(s.categoryCode))}"></span>
                <span class="row-name">${escapeHtml(s.name)}</span>
            </span>
            <span class="row-status${statusCls}">${escapeHtml(shortStatus(s.categoryCode))}</span>`;
            frag.appendChild(btn);
        }

        els.settlementList.appendChild(frag);
        state.renderedCount = nextEnd;
    }

    function updateKbdHighlight() {
        els.settlementList.querySelectorAll('.settlement-row.kbd-active').forEach(el => el.classList.remove('kbd-active'));
        if (state.kbdIndex < 0) return;
        const target = els.settlementList.querySelector(`.settlement-row[data-index="${state.kbdIndex}"]`);
        if (target) {
            target.classList.add('kbd-active');
            target.scrollIntoView({ block: 'nearest' });
            state.hovered = state.filtered[state.kbdIndex] || null;
            map.requestDraw();
        }
    }

    // -------------------------------------------------------------------------
    // Settlement Report View
    // -------------------------------------------------------------------------
    function selectSettlement(settlement, { fly = true, pushUrl = true } = {}) {
        state.selected = settlement;
        state.detailYear = state.year;
        els.listView.hidden = true;
        els.detailView.hidden = false;
        els.appShell.classList.add('detail-open');
        els.detailScroll.scrollTop = 0;

        if (pushUrl) {
            updateUrl({ ev: state.year, telepules: settlement.placeId }, true);
        }

        if (fly && settlement.lat != null && settlement.lng != null) {
            map.flyTo(settlement.lat, settlement.lng, Math.max(map.zoom, 10.6));
        } else {
            map.requestDraw();
        }

        renderDetailCoords(settlement.lat, settlement.lng);
        renderDetailHead({
            name: settlement.name,
            year: state.year,
            categoryCode: settlement.categoryCode,
            shortLabel: shortStatus(settlement.categoryCode),
            categoryLabel: state.categoryMap.get(settlement.categoryCode)?.label || '',
        });

        loadDetail(settlement, state.year);
        loadHistory(settlement.placeId);
    }

    function closeDetail(pushUrl = true) {
        state.selected = null;
        state.detailYear = null;
        els.detailView.hidden = true;
        els.listView.hidden = false;
        els.appShell.classList.remove('detail-open');
        if (pushUrl) {
            updateUrl({ telepules: null }, true);
        }
        map.requestDraw();
    }

    function renderDetailCoords(lat, lng) {
        if (lat == null || lng == null) {
            els.detailCoords.hidden = true;
            return;
        }
        els.detailCoords.textContent = `${lat.toFixed(4)}° N, ${lng.toFixed(4)}° E`;
        els.detailCoords.href = `https://www.openstreetmap.org/?mlat=${lat}&mlon=${lng}#map=13/${lat}/${lng}`;
        els.detailCoords.hidden = false;
    }

    function renderDetailHead({ name, year, categoryCode, shortLabel, categoryLabel }) {
        const color = statusCssColor(categoryCode);
        const desc = categoryLabel && categoryLabel !== shortLabel
            ? `<div class="verdict-desc">${escapeHtml(categoryLabel)}</div>`
            : '';
        els.detailHead.innerHTML = `<h2 class="detail-title">${escapeHtml(name)}</h2>
            <div class="verdict-box" style="--verdict-color:${escapeHtml(color)}">
                <div class="verdict-label">
                    <span>${escapeHtml(shortLabel)}</span>
                    <span class="verdict-year">${escapeHtml(year)}</span>
                </div>
                ${desc}
            </div>`;
    }

    async function loadHistory(placeId) {
        const seq = ++state.historySeq;
        const sortedYears = [...state.years].sort((a, b) => a - b);
        els.historyStripWrap.innerHTML = `<div class="section-kicker">Éves minősítés (${sortedYears[0]}–${sortedYears[sortedYears.length - 1]})</div>
            <div class="history-strip">${sortedYears.map(y => `<div class="history-cell empty"><span class="history-bar"></span><span class="history-yr">${y}</span></div>`).join('')}</div>`;

        try {
            const resp = await fetch(`/api/ivoviz/history/${encodeURIComponent(placeId)}`, {
                headers: { Accept: 'application/json' },
            });
            if (!resp.ok || seq !== state.historySeq) return;
            const data = await resp.json();
            if (seq !== state.historySeq) return;

            const byYear = new Map((data.history || []).map(h => [h.year, h]));
            els.historyStripWrap.innerHTML = `<div class="section-kicker">Éves minősítés (${sortedYears[0]}–${sortedYears[sortedYears.length - 1]})</div>
                <div class="history-strip">${sortedYears.map(y => {
                    const entry = byYear.get(y);
                    const isActive = y === state.detailYear;
                    if (!entry) {
                        return `<div class="history-cell empty" title="${y}: nincs adat">
                            <span class="history-bar"></span>
                            <span class="history-yr">${y}</span>
                        </div>`;
                    }
                    const color = statusCssColor(entry.categoryCode);
                    return `<button type="button" class="history-cell${isActive ? ' active' : ''}" data-history-year="${y}" data-history-id="${escapeHtml(entry.id)}" style="--cell-color:${escapeHtml(color)}" title="${y}: ${escapeHtml(entry.shortLabel)}">
                        <span class="history-bar"></span>
                        <span class="history-yr">${y}</span>
                    </button>`;
                }).join('')}</div>`;
        } catch {
            if (seq === state.historySeq) els.historyStripWrap.innerHTML = '';
        }
    }

    async function loadDetail(settlement, targetYear, explicitId = null) {
        const seq = ++state.detailSeq;
        els.detailContent.innerHTML = `<div class="state-placeholder"><span class="loader-ring"></span><span>Mérési adatok betöltése…</span></div>`;

        try {
            const url = explicitId
                ? `/api/ivoviz/detail/${encodeURIComponent(explicitId)}`
                : (targetYear === state.year && settlement.id)
                    ? `/api/ivoviz/detail/${encodeURIComponent(settlement.id)}`
                    : `/api/ivoviz/place/${encodeURIComponent(settlement.placeId)}?year=${encodeURIComponent(targetYear)}`;

            const resp = await fetch(url, { headers: { Accept: 'application/json' } });
            if (seq !== state.detailSeq) return;

            if (resp.status === 404) {
                renderDetailHead({
                    name: settlement.name,
                    year: targetYear,
                    categoryCode: 'unknown',
                    shortLabel: 'Nincs adat',
                    categoryLabel: `Ehhez a településhez a(z) ${targetYear}. évben nincs rögzített mérés.`,
                });
                els.detailContent.innerHTML = `<div class="state-placeholder">Nincs mérési adat ebben az évben.</div>`;
                return;
            }
            if (!resp.ok) throw new Error(`HTTP ${resp.status}`);

            const data = await resp.json();
            if (seq !== state.detailSeq) return;

            state.detailYear = data.year || targetYear;
            renderDetailCoords(data.lat ?? settlement.lat, data.lng ?? settlement.lng);
            renderDetailHead({
                name: data.name || settlement.name,
                year: state.detailYear,
                categoryCode: data.categoryCode,
                shortLabel: data.shortLabel,
                categoryLabel: data.categoryLabel,
            });
            syncHistoryActiveCell();
            renderDetailMeasurements(data);
        } catch (err) {
            if (seq !== state.detailSeq) return;
            els.detailContent.innerHTML = `<div class="state-placeholder">Nem sikerült betölteni a mérési adatokat (${escapeHtml(err.message)}).</div>`;
        }
    }

    function syncHistoryActiveCell() {
        els.historyStripWrap.querySelectorAll('.history-cell[data-history-year]').forEach(el => {
            el.classList.toggle('active', Number(el.dataset.historyYear) === state.detailYear);
        });
    }

    function buildHardnessCard(params) {
        const h = params.find(p => p.id === HARDNESS_PARAM_ID && p.samples > 0 && p.medianValue != null);
        if (!h) return '';

        const cao = h.medianValue;
        const nk = cao / 10;
        const cls = classifyHardness(cao);
        const pct = Math.max(2, Math.min(98, (cao / 360) * 100));
        const maxPart = h.maximum != null ? ` · max: ${escapeHtml(h.maximum)}` : '';

        return `<div class="hardness-card">
            <div class="section-kicker">Vízkeménység</div>
            <div class="hardness-top">
                <span class="hardness-reading">${escapeHtml(formatHuNumber(cao, 1))} mg/l CaO</span>
                <span class="hardness-class">${escapeHtml(cls)}</span>
            </div>
            <div class="hardness-sub">${escapeHtml(formatHuNumber(nk, 1))} nk°${maxPart} · határérték: 50–350 mg/l</div>
            <div class="hardness-scale">
                <div class="hardness-marker" style="left:${pct.toFixed(1)}%"></div>
            </div>
            <div class="hardness-ticks">
                <span>Lágy</span>
                <span>Közepes</span>
                <span>Kemény</span>
                <span>Nagyon kemény</span>
            </div>
        </div>`;
    }

    function buildParamTableHtml(params, prefix) {
        const chevronSvg = `<svg class="param-chevron" width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m9 18 6-6-6-6"/></svg>`;

        const rows = params.map((p, idx) => {
            const descId = `pdesc-${prefix}-${idx}`;
            const hasDesc = Boolean(p.description);
            const classes = ['param-row'];
            if (p.hasViolation) classes.push('violation');
            if (hasDesc) classes.push('has-desc');

            const unitHtml = p.unit ? `<span class="param-unit">${escapeHtml(p.unit)}</span>` : '';
            const samplesHtml = p.samples > 0 ? escapeHtml(p.samples) : '<span class="val-muted">—</span>';

            let compHtml = '<span class="val-muted">—</span>';
            if (p.samples > 0 && p.compliancePercent != null) {
                const text = formatPercent(p.compliancePercent);
                const vioNote = p.violations > 0 ? ` (${p.violations})` : '';
                compHtml = p.hasViolation
                    ? `<span class="val-bad">${escapeHtml(text + vioNote)}</span>`
                    : `<span class="val-ok">${escapeHtml(text)}</span>`;
            }

            let valHtml = '<span class="val-muted">—</span>';
            if (p.samples > 0 && (p.median != null || p.maximum != null)) {
                if (p.median != null && p.maximum != null && p.median !== p.maximum) {
                    valHtml = `${escapeHtml(p.median)} <span class="val-muted">/ ${escapeHtml(p.maximum)}</span>`;
                } else {
                    valHtml = escapeHtml(p.median ?? p.maximum);
                }
            }

            let html = `<tr class="${classes.join(' ')}"${hasDesc ? ` data-desc-id="${descId}"` : ''}>
                <td><span class="param-name">${escapeHtml(p.name)}</span>${unitHtml}${hasDesc ? chevronSvg : ''}</td>
                <td class="num">${samplesHtml}</td>
                <td class="num">${compHtml}</td>
                <td class="num">${valHtml}</td>
            </tr>`;

            if (hasDesc) {
                html += `<tr class="param-desc-row" id="${descId}" hidden>
                    <td colspan="4">${escapeHtml(p.description)}</td>
                </tr>`;
            }
            return html;
        }).join('');

        return `<table class="param-table">
            <thead>
                <tr>
                    <th>Paraméter</th>
                    <th class="num">Minta</th>
                    <th class="num">Megfelel</th>
                    <th class="num">Med / Max</th>
                </tr>
            </thead>
            <tbody>${rows}</tbody>
        </table>`;
    }

    function renderDetailMeasurements(data) {
        const params = data.params || [];
        const violating = params.filter(p => p.hasViolation);
        const measured = params.filter(p => p.samples > 0);
        const untested = params.filter(p => p.samples === 0);

        let html = buildHardnessCard(params);

        if (violating.length > 0) {
            html += `<div class="param-group">
                <div class="group-heading violation-heading">
                    <span>Kifogásolt paraméterek</span>
                    <span>${violating.length}</span>
                </div>
                ${buildParamTableHtml(violating, 'viol')}
            </div>`;
        }

        const groups = [
            { key: 'micro', title: 'Mikrobiológiai' },
            { key: 'chemical', title: 'Kémiai és egészségügyi' },
            { key: 'indicator', title: 'Indikátor és esztétikai' },
        ];

        for (const g of groups) {
            const items = measured.filter(p => p.group === g.key);
            if (!items.length) continue;
            html += `<div class="param-group">
                <div class="group-heading">
                    <span>${g.title}</span>
                    <span>${items.length}</span>
                </div>
                ${buildParamTableHtml(items, g.key)}
            </div>`;
        }

        if (measured.length === 0) {
            html += `<div class="state-placeholder">Nincs részletes mérési adat.</div>`;
        }

        if (untested.length > 0) {
            html += `<details class="untested-box">
                <summary>Nem vizsgált paraméterek (${untested.length})</summary>
                ${buildParamTableHtml(untested, 'untest')}
            </details>`;
        }

        els.detailContent.innerHTML = html;
    }

    // -------------------------------------------------------------------------
    // Geolocation -> Nearest Settlement
    // -------------------------------------------------------------------------
    function haversineKm(lat1, lng1, lat2, lng2) {
        const R = 6371;
        const dLat = ((lat2 - lat1) * Math.PI) / 180;
        const dLng = ((lng2 - lng1) * Math.PI) / 180;
        const a = Math.sin(dLat / 2) ** 2
            + Math.cos((lat1 * Math.PI) / 180) * Math.cos((lat2 * Math.PI) / 180) * Math.sin(dLng / 2) ** 2;
        return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    }

    els.locateBtn.addEventListener('click', () => {
        if (!navigator.geolocation) {
            showError('A böngésző nem támogatja a helymeghatározást.');
            return;
        }
        els.locateBtn.classList.add('locating');
        navigator.geolocation.getCurrentPosition(
            pos => {
                els.locateBtn.classList.remove('locating');
                const { latitude, longitude } = pos.coords;
                let nearest = null;
                let minDist = Infinity;
                for (const s of state.settlements) {
                    if (s.lat == null || s.lng == null) continue;
                    const d = haversineKm(latitude, longitude, s.lat, s.lng);
                    if (d < minDist) {
                        minDist = d;
                        nearest = s;
                    }
                }
                if (nearest) {
                    selectSettlement(nearest, { fly: true, pushUrl: true });
                }
            },
            () => {
                els.locateBtn.classList.remove('locating');
                showError('A helymeghatározás nem engedélyezett vagy sikertelen.');
            },
            { enableHighAccuracy: false, timeout: 10000 }
        );
    });

    // -------------------------------------------------------------------------
    // Event Bindings
    // -------------------------------------------------------------------------
    els.yearSelect.addEventListener('change', async () => {
        const next = Number(els.yearSelect.value);
        if (!next || next === state.year) return;
        updateUrl({ ev: next }, false);
        await loadYear(next);
    });

    els.distBar.addEventListener('click', e => {
        const seg = e.target.closest('.dist-seg');
        if (seg) toggleCategoryFilter(seg.dataset.filter);
    });

    els.filterPills.addEventListener('click', e => {
        const pill = e.target.closest('.filter-pill');
        if (pill) toggleCategoryFilter(pill.dataset.filter);
    });

    els.sortToggleBtn.addEventListener('click', () => {
        state.sortMode = state.sortMode === 'name' ? 'severity' : 'name';
        els.sortToggleBtn.textContent = state.sortMode === 'name' ? 'A–Z' : 'Eltérés elöl';
        applyFilters(false);
    });

    els.searchInput.addEventListener('input', () => applyFilters(true));

    els.clearSearchBtn.addEventListener('click', () => {
        els.searchInput.value = '';
        applyFilters(true);
        els.searchInput.focus();
    });

    els.searchInput.addEventListener('keydown', e => {
        if (!state.filtered.length) return;
        if (e.key === 'ArrowDown') {
            e.preventDefault();
            state.kbdIndex = Math.min(state.filtered.length - 1, state.kbdIndex + 1);
            if (state.kbdIndex >= state.renderedCount) appendListBatch();
            updateKbdHighlight();
        } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            state.kbdIndex = Math.max(0, state.kbdIndex - 1);
            updateKbdHighlight();
        } else if (e.key === 'Enter' && state.kbdIndex >= 0) {
            e.preventDefault();
            const target = state.filtered[state.kbdIndex];
            if (target) selectSettlement(target, { fly: true, pushUrl: true });
        }
    });

    els.listScroll.addEventListener('scroll', () => {
        if (els.listScroll.scrollTop + els.listScroll.clientHeight >= els.listScroll.scrollHeight - 240) {
            appendListBatch();
        }
    });

    els.settlementList.addEventListener('click', e => {
        const row = e.target.closest('.settlement-row');
        if (!row) return;
        const s = state.filtered[Number(row.dataset.index)];
        if (s) selectSettlement(s, { fly: true, pushUrl: true });
    });

    els.settlementList.addEventListener('mouseover', e => {
        const row = e.target.closest('.settlement-row');
        if (!row) return;
        const s = state.filtered[Number(row.dataset.index)];
        if (s && state.hovered !== s) {
            state.hovered = s;
            map.requestDraw();
        }
    });

    els.settlementList.addEventListener('mouseleave', () => {
        if (state.hovered) {
            state.hovered = null;
            map.requestDraw();
        }
    });

    els.backBtn.addEventListener('click', () => closeDetail(true));

    els.historyStripWrap.addEventListener('click', e => {
        const cell = e.target.closest('.history-cell[data-history-year]');
        if (!cell || !state.selected) return;
        const yr = Number(cell.dataset.historyYear);
        const id = cell.dataset.historyId;
        state.detailYear = yr;
        syncHistoryActiveCell();
        loadDetail(state.selected, yr, id);
    });

    els.detailContent.addEventListener('click', e => {
        const row = e.target.closest('tr.param-row.has-desc');
        if (!row) return;
        const desc = document.getElementById(row.dataset.descId);
        if (!desc) return;
        const open = desc.hidden;
        desc.hidden = !open;
        row.classList.toggle('expanded', open);
    });

    els.zoomInBtn.addEventListener('click', () => map.zoomBy(1));
    els.zoomOutBtn.addEventListener('click', () => map.zoomBy(-1));
    els.resetViewBtn.addEventListener('click', () => map.fitHungary(true));

    document.addEventListener('keydown', e => {
        if (e.key === '/' && document.activeElement !== els.searchInput && !e.metaKey && !e.ctrlKey && !e.altKey) {
            e.preventDefault();
            if (state.selected) closeDetail(true);
            els.searchInput.focus();
            els.searchInput.select();
        } else if (e.key === 'Escape') {
            if (state.selected) {
                closeDetail(true);
            } else if (els.searchInput.value) {
                els.searchInput.value = '';
                applyFilters(true);
            }
        }
    });

    window.addEventListener('popstate', () => {
        const params = new URL(window.location.href).searchParams;
        const place = params.get('telepules');
        if (place) {
            const match = state.settlements.find(s => s.placeId === place || s.id === place);
            if (match) selectSettlement(match, { fly: true, pushUrl: false });
        } else if (state.selected) {
            closeDetail(false);
        }
    });

    // -------------------------------------------------------------------------
    // Init
    // -------------------------------------------------------------------------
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
                selectSettlement(match, { fly: true, pushUrl: false });
            }
        } else if (window.innerWidth > 860) {
            els.searchInput.focus();
        }
    }

    init();
})();

// ==================== PAPERS FROM BACKEND ====================
const papers = typeof window.PAPERS_FROM_BACKEND !== 'undefined'
  ? window.PAPERS_FROM_BACKEND
  : [];

// ==================== VIEW PAPERS PAGE FUNCTIONALITY ====================
if (document.getElementById('semFolders')) {
    const papersGrid         = document.getElementById('papersGrid');
    const noResults          = document.getElementById('noResults');
    const resultsCount       = document.getElementById('resultsCount');
    const semesterFilter     = document.getElementById('semesterFilter');
    const semFolders         = document.getElementById('semFolders');
    const folderPapersView   = document.getElementById('folderPapersView');
    const btnBackFolders     = document.getElementById('btnBackFolders');
    const folderPapersHeader = document.getElementById('folderPapersHeader');

    let activeSem  = null;
    let activeType = null;
    let skipHashUpdate = false;

    const isFiveYear = window.CURRENT_DEPARTMENT_STREAM === '5year';
    const EXAM_TYPES  = isFiveYear
        ? ['CA-1', 'CA-2', 'CA-3', 'SEM-Final']
        : ['SEA I', 'SEA II', 'ISA'];

    const EXAM_ICONS  = {
        'SEA I': '📄', 'SEA II': '📋', 'ISA': '📝',
        'CA-1': '📄', 'CA-2': '📋', 'CA-3': '📝', 'SEM-Final': '🎓'
    };

    const EXAM_COLORS = {
        'SEA I': 'blue', 'SEA II': 'purple', 'ISA': 'green',
        'CA-1': 'blue', 'CA-2': 'purple', 'CA-3': 'orange', 'SEM-Final': 'green'
    };

    const SLUG_TO_EXAM_TYPE = {
        'sea-i': 'SEA I', 'sea-ii': 'SEA II', 'isa': 'ISA',
        'ca-1': 'CA-1', 'ca-2': 'CA-2', 'ca-3': 'CA-3', 'sem-final': 'SEM-Final'
    };

    function examTypeToSlug(type) {
        return type.toLowerCase().replace(/\s+/g, '-');
    }

    function syncHash() {
        if (skipHashUpdate) return;
        let hash = '';
        if (activeSem != null) {
            hash = activeType
                ? `#sem-${activeSem}-${examTypeToSlug(activeType)}`
                : `#sem-${activeSem}`;
        }
        const nextUrl = window.location.pathname + window.location.search + hash;
        const currentUrl = window.location.pathname + window.location.search + window.location.hash;
        if (nextUrl === currentUrl) return;
        history.pushState({ sem: activeSem, type: activeType }, '', nextUrl);
    }

    function parseHash() {
        const raw = location.hash.replace(/^#/, '');
        if (!raw) return { level: 'folders' };
        const match = raw.match(/^sem-(\d+)(?:-(.+))?$/);
        if (!match) return { level: 'folders' };
        const sem = parseInt(match[1], 10);
        const typeSlug = match[2];
        if (typeSlug) {
            const type = SLUG_TO_EXAM_TYPE[typeSlug.toLowerCase()];
            if (type) return { level: 'papers', sem, type };
        }
        return { level: 'semester', sem };
    }

    function applyHash() {
        const parsed = parseHash();
        skipHashUpdate = true;
        try {
            if (parsed.level === 'folders') {
                activeSem = null;
                activeType = null;
                semesterFilter.value = '';
                renderFolders();
            } else if (parsed.level === 'semester') {
                openFolder(parsed.sem);
            } else if (parsed.level === 'papers') {
                openExamType(parsed.sem, parsed.type);
            }
        } finally {
            skipHashUpdate = false;
        }
    }

    window.addEventListener('popstate', applyHash);

    // ---- Render semester folders ----
    function renderFolders() {
        semFolders.style.display = 'grid';
        folderPapersView.style.display = 'none';
        const maxSem = isFiveYear ? 10 : 8;
        const sems = Array.from({ length: maxSem }, (_, i) => i + 1);
        semFolders.innerHTML = sems.map(sem => {
            const count = papers.filter(p => String(p.semester) === String(sem)).length;
            const isEmpty = count === 0;
            return `
                <div class="sem-folder-card ${isEmpty ? 'sem-folder-empty' : ''}"
                     onclick="${isEmpty ? '' : `openFolder(${sem})`}">
                    ${!isEmpty ? `
                    <button class="sem-folder-download-btn"
                            onclick="event.stopPropagation(); downloadSemester(${sem})"
                            title="Download all Semester ${sem} papers"
                            aria-label="Download all Semester ${sem} papers">
                        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                            <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path>
                            <polyline points="7 10 12 15 17 10"></polyline>
                            <line x1="12" y1="15" x2="12" y2="3"></line>
                        </svg>
                    </button>` : ''}
                    <div class="sem-folder-icon-wrap">
                        <svg viewBox="0 0 64 56" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
                            <defs>
                                <linearGradient id="semBack_${sem}" x1="4" y1="8" x2="60" y2="48" gradientUnits="userSpaceOnUse">
                                    <stop offset="0%" stop-color="${isEmpty ? '#CBD5E1' : '#60A5FA'}"/>
                                    <stop offset="100%" stop-color="${isEmpty ? '#94A3B8' : '#3B82F6'}"/>
                                </linearGradient>
                                <linearGradient id="semFront_${sem}" x1="8" y1="18" x2="58" y2="50" gradientUnits="userSpaceOnUse">
                                    <stop offset="0%" stop-color="${isEmpty ? '#E2E8F0' : '#3B82F6'}"/>
                                    <stop offset="100%" stop-color="${isEmpty ? '#CBD5E1' : '#2563EB'}"/>
                                </linearGradient>
                            </defs>
                            <path d="M4 13.5C4 10.46 6.46 8 9.5 8H21.8C23.59 8 25.27 8.87 26.3 10.33L28.2 13H54.5C57.54 13 60 15.46 60 18.5V43.5C60 46.54 57.54 49 54.5 49H9.5C6.46 49 4 46.54 4 43.5V13.5Z" fill="url(#semBack_${sem})"/>
                            <g class="sem-folder-sheet">
                                <rect x="12" y="11.5" width="40" height="27" rx="3.5" fill="#FFFFFF" stroke="${isEmpty ? '#CBD5E1' : '#BFDBFE'}" stroke-width="1"/>
                                <line x1="18" y1="17.5" x2="37" y2="17.5" stroke="${isEmpty ? '#94A3B8' : '#3B82F6'}" stroke-width="2.2" stroke-linecap="round" opacity="0.8"/>
                                <line x1="18" y1="22.5" x2="29" y2="22.5" stroke="#CBD5E1" stroke-width="2" stroke-linecap="round"/>
                            </g>
                            <g class="sem-folder-flap">
                                <path d="M4 23.5C4 20.46 6.46 18 9.5 18H54.5C57.54 18 60 20.46 60 23.5V43.5C60 46.54 57.54 49 54.5 49H9.5C6.46 49 4 46.54 4 43.5V23.5Z" fill="url(#semFront_${sem})"/>
                                <path d="M5 23.5C5 21.01 7.01 19 9.5 19H54.5C56.99 19 59 21.01 59 23.5" stroke="rgba(255,255,255,0.48)" stroke-width="1.2" stroke-linecap="round"/>
                                <rect x="24" y="32" width="16" height="3" rx="1.5" fill="#FFFFFF" opacity="0.34"/>
                            </g>
                        </svg>
                    </div>
                    <div class="sem-folder-name">Semester ${sem}</div>
                    <div class="sem-folder-count">${count} ${count === 1 ? 'paper' : 'papers'}</div>
                    ${isEmpty ? `
                    <a href="/user-upload" class="upload-hint-btn" onclick="event.stopPropagation()" title="No papers yet — be the first to upload!">
                        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5">
                            <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/>
                            <polyline points="17 8 12 3 7 8"/>
                            <line x1="12" y1="3" x2="12" y2="15"/>
                        </svg>
                        Upload
                    </a>` : ''}
                </div>
            `;
        }).join('');
        syncHash();
    }

    // ---- Open semester → show exam type cards ----
    window.openFolder = function(sem) {
        activeSem  = sem;
        activeType = null;
        semFolders.style.display = 'none';
        folderPapersView.style.display = 'block';

        const typeCards = EXAM_TYPES.map(type => {
            const count = papers.filter(p =>
                String(p.semester) === String(sem) &&
                (p.examType || '').toUpperCase() === type.toUpperCase()
            ).length;
            const isEmpty = count === 0;
            const color   = EXAM_COLORS[type];
            return `
                <div class="exam-type-card exam-type-${color} ${isEmpty ? 'exam-type-empty' : ''}"
                     onclick="${isEmpty ? '' : `openExamType(${sem}, '${type}')`}">
                    <div class="exam-type-icon">${EXAM_ICONS[type]}</div>
                    <div class="exam-type-name">${type}</div>
                    <div class="exam-type-count">${count} ${count === 1 ? 'paper' : 'papers'}</div>
                    ${isEmpty ? `
                    <a href="/user-upload" class="upload-hint-btn upload-hint-sm" onclick="event.stopPropagation()" title="No papers yet — be the first to upload!">
                        <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5">
                            <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/>
                            <polyline points="17 8 12 3 7 8"/>
                            <line x1="12" y1="3" x2="12" y2="15"/>
                        </svg>
                        Upload
                    </a>` : ''}
                </div>
            `;
        }).join('');

        const totalCount = papers.filter(p => String(p.semester) === String(sem)).length;
        folderPapersHeader.innerHTML = `
            <div class="folder-breadcrumb">
                <button class="breadcrumb-btn" onclick="renderFolders()">All Semesters</button>
                <span class="breadcrumb-sep">›</span>
                <span class="breadcrumb-current">Semester ${sem}</span>
            </div>
            <div class="folder-title-row">
                <h2>📂 Semester ${sem}</h2>
                <div style="display:flex; align-items:center; gap:0.6rem; flex-wrap:wrap;">
                    <span class="folder-total-badge">${totalCount} total papers</span>
                    ${totalCount > 0 ? `
                    <button class="btn btn-secondary" onclick="downloadSemester(${sem})" style="display:inline-flex; align-items:center; gap:0.4rem; font-size:0.8rem; padding:0.35rem 0.75rem; border-radius:8px;">
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                            <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path>
                            <polyline points="7 10 12 15 17 10"></polyline>
                            <line x1="12" y1="15" x2="12" y2="3"></line>
                        </svg>
                        Download Sem ${sem} ZIP
                    </button>` : ''}
                </div>
            </div>
            <div class="exam-type-grid" id="examTypeGrid">${typeCards}</div>
        `;

        papersGrid.style.display = 'none';
        noResults.style.display  = 'none';
        resultsCount.textContent = '';
        syncHash();
    };

    // ---- Open exam type → show papers ----
    window.openExamType = function(sem, type) {
        activeSem  = sem;
        activeType = type;
        semesterFilter.value = String(sem);
        semFolders.style.display = 'none';
        folderPapersView.style.display = 'block';

        folderPapersHeader.innerHTML = `
            <div class="folder-breadcrumb">
                <button class="breadcrumb-btn" onclick="renderFolders()">All Semesters</button>
                <span class="breadcrumb-sep">›</span>
                <button class="breadcrumb-btn" onclick="openFolder(${sem})">Semester ${sem}</button>
                <span class="breadcrumb-sep">›</span>
                <span class="breadcrumb-current">${type}</span>
            </div>
            <div class="folder-title-row">
                <h2>${EXAM_ICONS[type]} ${type} — Semester ${sem}</h2>
            </div>
        `;

        renderPapers(type);
        syncHash();
    };

    // ---- Back button (uses browser history when hash nav is active) ----
    function goBackInBrowse() {
        if (activeSem != null || activeType != null) {
            history.back();
            return;
        }
        renderFolders();
    }

    btnBackFolders.addEventListener('click', goBackInBrowse);

    // ---- Floating back button (optional null check) ----
    const btnBackFloat = document.getElementById('btnBackFloat');
    if (btnBackFloat) {
        btnBackFloat.addEventListener('click', goBackInBrowse);
        window.addEventListener('scroll', () => {
            if (folderPapersView.style.display === 'none') {
                btnBackFloat.classList.remove('visible');
                return;
            }
            const rect = btnBackFolders.getBoundingClientRect();
            btnBackFloat.classList.toggle('visible', rect.bottom < 0);
        }, { passive: true });
    }

    // ---- Render papers (folder/exam-type driven, no legacy filter dropdowns) ----
    function renderPapers(forceType) {
        const semesterValue = semesterFilter.value;
        const typeValue     = forceType || activeType;
        const filteredPapers = papers.filter(paper => {
            const matchSemester = !semesterValue || String(paper.semester) === String(semesterValue);
            const matchType     = !typeValue     || (paper.examType || '').toUpperCase() === typeValue.toUpperCase();
            return matchSemester && matchType;
        });
        filteredPapers.sort((a, b) => (a.subject || '').localeCompare(b.subject || '', undefined, { sensitivity: 'base', numeric: true }));
        renderPaperCards(filteredPapers);
    }

    // ---- Shared paper-card renderer (used by both folder browse and unified search) ----
    function renderPaperCards(list) {
        const count = list.length;
        resultsCount.textContent = `Showing ${count} ${count === 1 ? 'paper' : 'papers'}`;

        if (list.length === 0) {
            papersGrid.style.display = 'none';
            noResults.style.display  = 'block';
            return;
        }
        papersGrid.style.display = 'grid';
        noResults.style.display  = 'none';
        papersGrid.innerHTML = list.map(paper => {
            const cType = (paper.course_type || 'CORE').toUpperCase();
            const badgeHtml = cType !== 'CORE'
                ? `<span class="course-type-badge badge-${cType.toLowerCase()}">${escapeHtml(cType)}</span>`
                : '';
            return `
            <div class="paper-card">
                <div class="paper-info">
                    <div class="info-item">
                        <span class="info-label">Subject</span>
                        <span class="info-value" style="display:inline-flex; align-items:center; gap:6px; flex-wrap:wrap;">
                            <span>${escapeHtml(paper.subject)}</span>
                            ${badgeHtml}
                        </span>
                    </div>
                    <div class="info-item">
                        <span class="info-label">Year</span>
                        <span class="info-value">${escapeHtml(String(paper.year))}</span>
                    </div>
                    <div class="info-item">
                        <span class="info-label">Semester</span>
                        <span class="info-value">Sem ${escapeHtml(String(paper.semester || ''))}</span>
                    </div>
                    <div class="info-item">
                        <span class="info-label">Exam Type</span>
                        <span class="info-value">${escapeHtml(paper.examType || '—')}</span>
                    </div>
                </div>
                                <div class="paper-card-actions">
                    <a href="${escapeHtml(safePaperUrl(paper.file_url || ''))}" class="btn-view-paper" target="_blank" rel="noopener noreferrer">
                        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                            <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"></path>
                            <circle cx="12" cy="12" r="3"></circle>
                        </svg>
                        View
                    </a>
                    <button class="btn-download-paper" data-url="${escapeHtml(safePaperUrl(paper.file_url || ''))}" data-filename="${escapeHtml((paper.subject || 'paper').trim().replace(/\s+/g, '_') + '_' + (paper.examType && paper.examType !== '—' ? paper.examType.trim().replace(/\s+/g, '_') + '_' : '') + String(paper.year) + '.pdf')}" onclick="forceDownload(this.dataset.url, this.dataset.filename)">
                        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                            <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path>
                            <polyline points="7 10 12 15 17 10"></polyline>
                            <line x1="12" y1="15" x2="12" y2="3"></line>
                        </svg>
                        Download
                    </button>
                    <button class="btn-analyse-paper" data-id="${paper.paper_id}" data-subject="${escapeHtml(paper.subject || '')}" onclick="analysePaper(Number(this.dataset.id), this.dataset.subject)">
                        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                             <circle cx="12" cy="12" r="10"/><path d="M12 8v4l3 3"/>
                        </svg>
                        Analyse
                    </button>
                </div>
            </div>
        `;
        }).join('');
    }

    let analyseController = null;

window.analysePaper = async function(paperId, subject) {
    if (analyseController) analyseController.abort();
    analyseController = new AbortController();

    document.getElementById('analyseSubject').textContent = subject;
    document.getElementById('analyseResult').innerHTML = `
        <div style="display:flex; flex-direction:column; align-items:center;
                    justify-content:center; padding:3rem; gap:1rem; color:#6B7280;">
            <svg style="animation:spin 1s linear infinite" width="36" height="36"
                 viewBox="0 0 24 24" fill="none" stroke="#8B5CF6" stroke-width="2">
                <path d="M21 12a9 9 0 1 1-6.219-8.56"/>
            </svg>
            <span style="font-weight:600;">Analysing paper with AI…</span>
            <span style="font-size:0.8rem;">This may take 15–20 seconds</span>
            <button onclick="closeAnalyseModal()"
                style="margin-top:0.5rem; padding:0.4rem 1.2rem; border-radius:8px;
                       border:1px solid #E5E7EB; background:white; cursor:pointer;
                       font-family:inherit; font-size:0.85rem; color:#6B7280;">
                Cancel
            </button>
        </div>`;
    document.getElementById('analyseModal').style.display = 'flex';

    try {
        const res = await fetch(`/analyze/${paperId}`, {
            signal: analyseController.signal,
            headers: { 'Accept': 'application/json' }
        });
        if (res.status === 401) {
            window.location.href = '/login?next=' + encodeURIComponent(window.location.href);
            return;
        }
        const data = await res.json();
        if (data.error) {
            const errP = document.createElement('p');
            errP.style.color = '#EF4444';
            errP.textContent = '⚠️ ' + String(data.error);
            const resEl = document.getElementById('analyseResult');
            resEl.innerHTML = '';
            resEl.appendChild(errP);
            return;
        }
        document.getElementById('analyseSubject').textContent =
            data.subject + ' — ' + data.exam_type + ' ' + data.year;
        const safeMarkdown = String(data.predictions || '')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;');
        const renderedHtml = marked.parse(safeMarkdown);
        const tmpDoc = new DOMParser().parseFromString(renderedHtml, 'text/html');
        tmpDoc.querySelectorAll('a[href]').forEach(a => {
            const href = (a.getAttribute('href') || '').trim();
            if (!/^(https?:\/\/|\/)/i.test(href)) {
                a.removeAttribute('href');
            } else {
                a.setAttribute('rel', 'noopener noreferrer');
                a.setAttribute('target', '_blank');
            }
        });
        tmpDoc.querySelectorAll('script,iframe,object,embed').forEach(el => el.remove());
        tmpDoc.querySelectorAll('*').forEach(el => {
            Array.from(el.attributes).forEach(attr => {
                if (attr.name.toLowerCase().startsWith('on')) el.removeAttribute(attr.name);
            });
        });
        const resContainer = document.getElementById('analyseResult');
        resContainer.innerHTML = '';
        while (tmpDoc.body.firstChild) {
            resContainer.appendChild(tmpDoc.body.firstChild);
        }
    } catch(e) {
        if (e.name === 'AbortError') return;
        document.getElementById('analyseResult').innerHTML =
            `<p style="color:#EF4444;">⚠️ Analysis failed. Please try again.</p>`;
    }
};

window.closeAnalyseModal = function() {
    if (analyseController) { analyseController.abort(); analyseController = null; }
    document.getElementById('analyseModal').style.display = 'none';
};

    function safePaperUrl(u) {
        const s = String(u || '').trim();
        return /^(https?:\/\/|\/)/i.test(s) ? s : '#';
    }

    function escapeHtml(text) {
        if (text == null) return '';
        return String(text)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    // ---- View toggle ----
    const viewBtns = document.querySelectorAll('.view-btn');
    viewBtns.forEach(btn => {
        btn.addEventListener('click', () => {
            viewBtns.forEach(b => b.classList.remove('active'));
            btn.classList.add('active');
            const view = btn.dataset.view;
            if (view === 'list') {
                papersGrid.style.gridTemplateColumns = '1fr';
                papersGrid.classList.add('view-list');
                papersGrid.classList.remove('view-grid');
            } else {
                papersGrid.style.gridTemplateColumns = '';
                papersGrid.classList.add('view-grid');
                papersGrid.classList.remove('view-list');
            }
        });
    });

    // ---- Bulk semester download (JSZip — single ZIP file, works in all browsers) ----
    // Fetches all PDFs as blobs in batches, bundles them into one ZIP, single download.
    let isDownloadingSem = false;

    function saveZipBlob(blob, filename) {
        if (typeof window.saveAs === 'function') {
            try {
                window.saveAs(blob, filename);
                return;
            } catch (e) {
                console.warn('saveAs failed, falling back to URL.createObjectURL', e);
            }
        }
        const url = window.URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.style.display = 'none';
        a.href = url;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        setTimeout(() => {
            if (a.parentNode) a.parentNode.removeChild(a);
            window.URL.revokeObjectURL(url);
        }, 2000);
    }

    window.downloadSemester = async function(sem) {
        if (isDownloadingSem) return;
        const semPapers = papers.filter(p => String(p.semester) === String(sem) && (p.file_url || p.paper_id));
        if (semPapers.length === 0) {
            showToast(`No papers found for Semester ${sem}.`, 3000, 'warning');
            return;
        }

        if (!window.JSZip) {
            showToast('Download tools are still loading. Please try again in a moment.', 3000, 'warning');
            return;
        }

        isDownloadingSem = true;
        try {
            const startedAt = performance.now();
            const zip = new JSZip();
            let done = 0;
            let skipped = 0;
            let authRedirected = false;
            showToast(`Preparing ${semPapers.length} paper${semPapers.length === 1 ? '' : 's'}…`, 0, 'download', 5);

            const BATCH_SIZE = 4;
            for (let i = 0; i < semPapers.length && !authRedirected; i += BATCH_SIZE) {
                const batch = semPapers.slice(i, i + BATCH_SIZE);
                await Promise.all(batch.map(async (p) => {
                    if (authRedirected) return;
                    const baseFilename = `${sanitizeFilename(p.subject)}_${sanitizeFilename(p.examType || 'paper')}_${p.year || 'paper'}.pdf`;
                    try {
                        const targetUrl = '/paper/' + p.paper_id + '/view';
                        const res = await fetch(targetUrl, {
                            credentials: 'same-origin',
                            headers: { 'X-Requested-With': 'XMLHttpRequest' }
                        });
                        if (res.status === 401 || (res.redirected && res.url && res.url.includes('/login'))) {
                            if (!authRedirected) {
                                authRedirected = true;
                                window.location.href = '/login?next=' + encodeURIComponent(window.location.href);
                            }
                            return;
                        }
                        if (!res.ok) throw new Error(`HTTP ${res.status}`);
                        const ctype = (res.headers.get('content-type') || '').toLowerCase();
                        if (!ctype.includes('application/pdf')) {
                            throw new Error(`Non-PDF content-type: ${ctype}`);
                        }
                        const blob = await res.blob();
                        if (!blob || blob.size === 0) {
                            throw new Error('Empty PDF blob');
                        }

                        let uniqueFilename = baseFilename;
                        let counter = 1;
                        while (zip.file(uniqueFilename)) {
                            uniqueFilename = `${sanitizeFilename(p.subject)}_${sanitizeFilename(p.examType || 'paper')}_${p.year || 'paper'}_(${counter}).pdf`;
                            counter++;
                        }
                        zip.file(uniqueFilename, blob);
                    } catch (err) {
                        skipped++;
                        console.warn(`Skipped ${baseFilename}:`, err);
                    }
                    if (!authRedirected) {
                        done++;
                        const fetchPct = Math.max(8, Math.round((done / semPapers.length) * 80));
                        showToast(`Fetching ${done} of ${semPapers.length} papers…`, 0, 'download', fetchPct);
                    }
                }));
            }

            if (authRedirected) return;

            const fileCount = Object.keys(zip.files).length;
            if (fileCount === 0) {
                showToast('No papers could be fetched. Please check your connection.', 3500, 'warning');
                return;
            }

            showToast('Packaging ZIP…', 0, 'package', 82);
            const zipBlob = await zip.generateAsync(
                { type: 'blob', compression: 'STORE' },
                (meta) => {
                    const zipPct = 82 + Math.round((meta.percent || 0) * 0.16);
                    showToast('Packaging ZIP…', 0, 'package', zipPct);
                }
            );

            saveZipBlob(zipBlob, `Semester_${sem}_Papers.zip`);
            const skipNote = skipped > 0 ? ` (${skipped} unavailable)` : '';
            const fast = (performance.now() - startedAt) < 700;
            showToast(`Semester ${sem} — ${fileCount} paper${fileCount === 1 ? '' : 's'} downloaded${skipNote}!`, fast ? 1300 : 1800, 'success', 100);
        } catch (err) {
            console.error('Error downloading semester papers:', err);
            showToast('Failed to generate ZIP. Please try again.', 3500, 'warning');
        } finally {
            isDownloadingSem = false;
        }
    };

    function sanitizeFilename(name) {
        return String(name || 'Subject')
            .replace(/[\/\\?%*:|"<>]/g, '-')
            .replace(/\s+/g, '_')
            .trim();
    }

    // ---- Unified search (replaces old Subject/Year/Search filter dropdowns) ----
    // Deliberately never touches location.hash — transient in-memory view.
    // Clearing the box calls applyHash() to restore the prior hash-based view.
    const unifiedSearch = document.getElementById('unifiedSearch');
    let searchDebounceTimer = null;

    if (unifiedSearch) {
        unifiedSearch.addEventListener('input', () => {
            clearTimeout(searchDebounceTimer);
            searchDebounceTimer = setTimeout(() => {
                const q = unifiedSearch.value.trim().toLowerCase();
                if (!q) {
                    applyHash(); // restore whatever folder level the hash points to
                    return;
                }
                renderSearchResults(q);
            }, 120);
        });
    }

    function renderSearchResults(q) {
        const matches = papers.filter(p =>
            (p.subject  && p.subject.toLowerCase().includes(q))  ||
            (p.examType && p.examType.toLowerCase().includes(q)) ||
            String(p.year     || '').includes(q) ||
            String(p.semester || '').includes(q)
        );
        matches.sort((a, b) => (a.subject || '').localeCompare(b.subject || '', undefined, { sensitivity: 'base', numeric: true }));
        semFolders.style.display = 'none';
        folderPapersView.style.display = 'block';
        folderPapersHeader.innerHTML = `
            <div class="folder-title-row">
                <h2>🔍 Search results for "${escapeHtml(q)}"</h2>
                <span class="folder-total-badge">${matches.length} found</span>
            </div>`;
        renderPaperCards(matches);
    }

    // ---- Initial render (restore from hash if present) ----
    applyHash();
}

// ==================== SMOOTH SCROLL ====================
document.querySelectorAll('a[href^="#"]').forEach(anchor => {
    anchor.addEventListener('click', function(e) {
        const href = this.getAttribute('href');
        if (href !== '#' && href !== '') {
            e.preventDefault();
            const target = document.querySelector(href);
            if (target) target.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }
    });
});

// ==================== MOBILE MENU TOGGLE ====================
document.addEventListener('DOMContentLoaded', function() {
    const mobileMenuToggle = document.getElementById('mobileMenuToggle');
    const mobileNav = document.getElementById('mobileNav');

    if (mobileMenuToggle && mobileNav) {
        mobileMenuToggle.addEventListener('click', function(e) {
            e.preventDefault();
            e.stopPropagation();
            this.classList.toggle('active');
            mobileNav.classList.toggle('active');
            const isOpen = mobileNav.classList.contains('active');
            this.setAttribute('aria-expanded', isOpen ? 'true' : 'false');
            document.body.style.overflow = isOpen ? 'hidden' : '';
        });

        mobileNav.querySelectorAll('.mobile-nav-link').forEach(link => {
            link.addEventListener('click', function() {
                mobileMenuToggle.classList.remove('active');
                mobileNav.classList.remove('active');
                mobileMenuToggle.setAttribute('aria-expanded', 'false');
                document.body.style.overflow = '';
            });
        });

        document.addEventListener('click', function(e) {
            if (mobileNav.classList.contains('active') &&
                !mobileMenuToggle.contains(e.target) &&
                !mobileNav.contains(e.target)) {
                mobileMenuToggle.classList.remove('active');
                mobileNav.classList.remove('active');
                mobileMenuToggle.setAttribute('aria-expanded', 'false');
                document.body.style.overflow = '';
            }
        });
    }

    const currentPath = window.location.pathname;
    document.querySelectorAll('.nav-link, .mobile-nav-link').forEach(link => {
        const href = link.getAttribute('href');
        if (href && (href === currentPath || currentPath.includes(href.split('?')[0]))) {
            link.classList.add('active');
        }
    });
});

/* ==================== UNIFIED CONTACT POPUP ==================== */
const _popupData = {
    help: {
        icon:   '🎓',
        iconBg: 'rgba(59,130,246,0.1)',
        title:  'Need Help?',
        desc:   'Having trouble finding papers or using the portal? Drop us an email and we\'ll get back to you as soon as possible.',
        mail:   'mailto:pyqportalhelp@gmail.com?subject=Help Request - PYQ Portal',
        label:  'pyqportalhelp@gmail.com'
    }
};

function openPopup(type) {
    const d = _popupData[type] || _popupData.help;
    const icon = document.getElementById('popupIcon');
    const title = document.getElementById('popupTitle');
    const desc = document.getElementById('popupDesc');
    const mailBtn = document.getElementById('popupMailBtn');
    const mailLabel = document.getElementById('popupMailLabel');
    const overlay = document.getElementById('popupOverlay');
    if (!overlay) return;
    if (icon) {
        icon.textContent = d.icon;
        icon.style.background = d.iconBg;
    }
    if (title) title.textContent = d.title;
    if (desc) desc.textContent = d.desc;
    if (mailBtn) mailBtn.href = d.mail;
    if (mailLabel) mailLabel.textContent = d.label;
    overlay.classList.add('active');
    document.body.style.overflow = 'hidden';
}

function closePopup() {
    const overlay = document.getElementById('popupOverlay');
    if (overlay) overlay.classList.remove('active');
    document.body.style.overflow = '';
}

document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') closePopup();
});

/* ==================== UNIFIED SCROLL REVEAL ==================== */
(function initUnifiedScrollReveal() {
    const els = document.querySelectorAll('.reveal, .reveal-left, .reveal-right');
    if (!els.length) return;
    const obs = new IntersectionObserver((entries) => {
        entries.forEach(entry => {
            if (entry.isIntersecting) entry.target.classList.add('visible');
        });
    }, { threshold: 0.08 });
    els.forEach(el => {
        const delay = el.getAttribute('data-reveal-delay');
        if (delay) el.style.transitionDelay = delay + 'ms';
        obs.observe(el);
    });
})();

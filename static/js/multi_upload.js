/* =====================================================================
   multi_upload.js — Shared Multi-Paper Upload Controller (/user-upload & /upload)
   Supports 1..4 papers per batch, field autofill + reset, intra-batch
   duplicate/same-PDF checks, instant PDF memory release, and resumable
   sequential AJAX submission.
   ===================================================================== */
(function () {
    'use strict';

    const MAX_PDF_BYTES = 5 * 1024 * 1024;
    const REQUEST_TIMEOUT_MS = 90000;

    function normExamType(v) {
        return String(v || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    }

    function hasOptionValue(selectEl, val) {
        if (!selectEl || val === null || val === undefined || val === '') return false;
        const target = String(val);
        return Array.from(selectEl.options).some(o => String(o.value) === target);
    }

    function formatBytes(bytes) {
        if (!bytes) return '0 B';
        if (bytes >= 1024 * 1024) return (bytes / (1024 * 1024)).toFixed(2) + ' MB';
        return Math.max(1, Math.round(bytes / 1024)) + ' KB';
    }

    function truncateFilename(name, maxLen = 48) {
        const str = String(name || '').trim();
        if (!str) return 'question_paper.pdf';
        if (str.length <= maxLen) return str;
        const dot = str.lastIndexOf('.');
        const ext = dot > 0 && (str.length - dot) <= 8 ? str.slice(dot) : '.pdf';
        const keep = Math.max(8, maxLen - ext.length - 3);
        const head = Math.ceil(keep * 0.65);
        const tail = Math.max(2, keep - head);
        return `${str.slice(0, head)}...${str.slice(str.length - ext.length - tail, str.length - ext.length)}${ext}`;
    }

    async function hasPdfMagicHeader(file) {
        if (!file || typeof file.slice !== 'function') return true;
        try {
            let buf = await file.slice(0, 1024).arrayBuffer();
            const bytes = new Uint8Array(buf);
            buf = null;
            for (let i = 0; i <= bytes.length - 5; i++) {
                if (
                    bytes[i] === 0x25 && // %
                    bytes[i + 1] === 0x50 && // P
                    bytes[i + 2] === 0x44 && // D
                    bytes[i + 3] === 0x46 && // F
                    bytes[i + 4] === 0x2d // -
                ) {
                    return true;
                }
            }
            return false;
        } catch (_) {
            return true;
        }
    }

    async function computeFileHash(file) {
        if (!file) return null;
        if (!window.crypto || !window.crypto.subtle || typeof file.arrayBuffer !== 'function') {
            return `${file.size}:${file.name || ''}:${file.lastModified || 0}`;
        }
        try {
            let buf = await file.arrayBuffer();
            const digest = await window.crypto.subtle.digest('SHA-256', buf);
            buf = null;
            return Array.from(new Uint8Array(digest))
                .map(b => b.toString(16).padStart(2, '0'))
                .join('');
        } catch (_) {
            return `${file.size}:${file.name || ''}:${file.lastModified || 0}`;
        }
    }

    function ensureFallbackConfirmModal() {
        let overlay = document.getElementById('mpConfirmModal');
        if (overlay) return overlay;
        overlay = document.createElement('div');
        overlay.id = 'mpConfirmModal';
        overlay.className = 'mp-confirm-overlay';
        overlay.setAttribute('role', 'dialog');
        overlay.setAttribute('aria-modal', 'true');
        overlay.setAttribute('aria-labelledby', 'mpConfirmTitle');
        overlay.innerHTML =
            '<div class="mp-confirm-card">' +
                '<h3 class="mp-confirm-title" id="mpConfirmTitle"></h3>' +
                '<p class="mp-confirm-msg" id="mpConfirmMsg"></p>' +
                '<div class="mp-confirm-actions">' +
                    '<button type="button" class="mp-confirm-stay" id="mpConfirmStayBtn"></button>' +
                    '<button type="button" class="mp-confirm-discard" id="mpConfirmDiscardBtn"></button>' +
                '</div>' +
            '</div>';
        document.body.appendChild(overlay);
        return overlay;
    }

    function showConfirmModal(opts = {}) {
        if (window.PyqDocScanner && typeof window.PyqDocScanner.confirm === 'function') {
            return window.PyqDocScanner.confirm(opts);
        }
        const overlay = ensureFallbackConfirmModal();
        const cardEl = overlay.querySelector('.mp-confirm-card');
        const titleEl = document.getElementById('mpConfirmTitle');
        const msgEl = document.getElementById('mpConfirmMsg');
        const stayBtn = document.getElementById('mpConfirmStayBtn');
        const discardBtn = document.getElementById('mpConfirmDiscardBtn');

        if (!overlay || !stayBtn || !discardBtn) {
            return Promise.resolve(window.confirm(opts.message || 'Are you sure?'));
        }

        if (cardEl) cardEl.classList.toggle('is-primary', opts.confirmVariant === 'primary');
        if (titleEl) titleEl.textContent = opts.title || 'Confirm action';
        if (msgEl) msgEl.textContent = opts.message || 'Are you sure?';
        stayBtn.textContent = opts.stayText || 'Cancel';
        discardBtn.textContent = opts.discardText || 'Continue';

        overlay.classList.remove('is-open');
        overlay.style.display = 'flex';
        requestAnimationFrame(() => {
            requestAnimationFrame(() => overlay.classList.add('is-open'));
        });

        return new Promise((resolve) => {
            let done = false;
            const cleanup = (result) => {
                if (done) return;
                done = true;
                stayBtn.removeEventListener('click', onStay);
                discardBtn.removeEventListener('click', onDiscard);
                overlay.removeEventListener('click', onBackdrop);
                window.removeEventListener('keydown', onEsc, true);
                overlay.classList.remove('is-open');
                setTimeout(() => {
                    overlay.style.display = 'none';
                    resolve(result);
                }, 180);
            };
            const onStay = () => cleanup(false);
            const onDiscard = () => cleanup(true);
            const onBackdrop = (e) => { if (e.target === overlay) cleanup(false); };
            const onEsc = (e) => {
                if (e.key === 'Escape') {
                    e.preventDefault();
                    e.stopPropagation();
                    cleanup(false);
                }
            };
            stayBtn.addEventListener('click', onStay);
            discardBtn.addEventListener('click', onDiscard);
            overlay.addEventListener('click', onBackdrop);
            window.addEventListener('keydown', onEsc, true);
        });
    }

    function getCsrfToken(formEl) {
        const meta = document.querySelector('meta[name="csrf-token"]');
        if (meta && meta.content) return meta.content;
        const input = formEl ? formEl.querySelector('input[name="csrf_token"]') : null;
        return (input && input.value) || '';
    }

    function init(userConfig) {
        const config = Object.assign({
            mode: 'user',
            endpoint: '/user-upload',
            includePending: true,
            maxPapers: 4,
            prefsKey: 'pyq_upload_prefs:guest',
            initial: {},
            onRequestSubject: null
        }, userConfig || {});

        const form = document.getElementById('uploadForm');
        const cardsContainer = document.getElementById('uploadCardsContainer');
        const cardTemplate = document.getElementById('paperCardTemplate');
        const addPaperBtn = document.getElementById('addPaperCardBtn');
        const addPaperText = document.getElementById('addPaperCardText');
        const submitBtn = document.getElementById('submitBtn');
        const submitBtnText = document.getElementById('submitBtnText');
        const errorAlert = document.getElementById('uploadErrorAlert');
        const errorAlertText = document.getElementById('uploadErrorAlertText');
        const progressBanner = document.getElementById('batchProgressBanner');
        const progressLabel = document.getElementById('batchProgressLabel');
        const progressPct = document.getElementById('batchProgressPct');
        const progressFill = document.getElementById('batchProgressFill');
        const formWrapper = document.getElementById('uploadFormWrapper');
        const successView = document.getElementById('batchSuccessView');
        const successTitle = document.getElementById('batchSuccessTitle');
        const successDesc = document.getElementById('batchSuccessDesc');
        const successList = document.getElementById('batchSuccessList');

        if (!form || !cardsContainer || !cardTemplate) return null;

        // Extract subject options once from <template> so cloning stays lightweight
        const tplSubjSel = cardTemplate.content.querySelector('[data-field="subject_id"]');
        const masterSubjectOptions = tplSubjSel
            ? Array.from(tplSubjSel.querySelectorAll('option[value]:not([value=""])')).map(o => o.cloneNode(true))
            : [];
        if (tplSubjSel) {
            while (tplSubjSel.options.length > 1) tplSubjSel.remove(1);
        }

        let cardUidSeq = 0;
        const cards = [];
        let isBatchSubmitting = false;

        function getCardNumber(card) {
            const idx = cards.indexOf(card);
            return idx >= 0 ? idx + 1 : 1;
        }

        function showGlobalError(msg) {
            if (errorAlert && errorAlertText) {
                errorAlertText.textContent = msg;
                errorAlert.style.display = 'flex';
                errorAlert.scrollIntoView({ behavior: 'smooth', block: 'center' });
            } else {
                try { alert(msg); } catch (_) {}
            }
        }

        function hideGlobalError() {
            if (errorAlert) errorAlert.style.display = 'none';
        }

        function ensureYearDropdown(yrSel) {
            if (!yrSel) return;
            const startYear = Number((config.initial && config.initial.min_paper_year) || 2024);
            const maxYear = new Date().getFullYear() + 1;
            const existing = new Set(Array.from(yrSel.options).map(o => parseInt(o.value, 10)).filter(Boolean));
            for (let y = startYear; y <= maxYear; y++) {
                if (!existing.has(y)) {
                    const opt = document.createElement('option');
                    opt.value = String(y);
                    opt.textContent = String(y);
                    yrSel.appendChild(opt);
                }
            }
        }

        function assignUniqueCardIds(rootEl, uid) {
            const idMap = new Map();
            rootEl.querySelectorAll('[id]').forEach(el => {
                const oldId = el.getAttribute('id');
                if (!oldId) return;
                const newId = `${oldId}_p${uid}`;
                idMap.set(oldId, newId);
                el.setAttribute('id', newId);
            });
            rootEl.querySelectorAll('label[for]').forEach(lbl => {
                const oldFor = lbl.getAttribute('for');
                if (oldFor && idMap.has(oldFor)) {
                    lbl.setAttribute('for', idMap.get(oldFor));
                }
            });
        }

        function updateBatchHeaderAndControls() {
            const total = cards.length;
            const uploadedCount = cards.filter(c => c.status === 'uploaded').length;
            const pendingCount = total - uploadedCount;

            cards.forEach((card, i) => {
                if (card.numLabel) {
                    card.numLabel.textContent = `Paper ${i + 1}`;
                }
                if (card.removeBtn) {
                    card.removeBtn.style.display = (total > 1 && card.status !== 'uploaded') ? 'inline-flex' : 'none';
                    card.removeBtn.disabled = isBatchSubmitting;
                }
                if (card.resetBtn) {
                    card.resetBtn.style.display = card.status === 'uploaded' ? 'none' : 'inline-flex';
                    card.resetBtn.disabled = isBatchSubmitting;
                }
            });

            if (addPaperBtn) {
                const atLimit = total >= config.maxPapers;
                addPaperBtn.disabled = isBatchSubmitting || atLimit;
                if (addPaperText) {
                    addPaperText.textContent = atLimit
                        ? `Maximum ${config.maxPapers} Papers Reached`
                        : `Add Another Paper (${total} / ${config.maxPapers})`;
                }
            }

            if (submitBtn && submitBtnText) {
                if (isBatchSubmitting) return;
                if (uploadedCount > 0 && pendingCount > 0) {
                    submitBtnText.textContent = pendingCount === 1
                        ? 'Retry Remaining (1 Paper)'
                        : `Retry Remaining (${pendingCount} Papers)`;
                } else if (total > 1) {
                    submitBtnText.textContent = config.mode === 'admin'
                        ? `Upload ${total} Papers`
                        : `Submit ${total} Papers for Review`;
                } else {
                    submitBtnText.textContent = config.mode === 'admin'
                        ? 'Upload Paper'
                        : 'Submit for Review';
                }
            }
        }

        function refreshBatchCrossChecks() {
            // 1. Intra-batch (subject_id, year, exam_type) duplicate check across ALL cards
            const seenKeys = new Map();
            cards.forEach(card => {
                card.isBatchDuplicate = false;
                card.batchDuplicateMsg = '';
            });

            cards.forEach(card => {
                const subId = card.subjectSel ? card.subjectSel.value.trim() : '';
                const yr = card.yearSel ? card.yearSel.value.trim() : '';
                const ex = card.examTypeSel ? normExamType(card.examTypeSel.value) : '';
                if (!subId || !yr || !ex) return;

                const key = `${subId}|${yr}|${ex}`;
                if (seenKeys.has(key)) {
                    const firstCard = seenKeys.get(key);
                    const firstNum = getCardNumber(firstCard);
                    const msg = firstCard.status === 'uploaded'
                        ? `Already uploaded in Paper ${firstNum} during this batch.`
                        : `Duplicate in this batch: matches Paper ${firstNum}. Change subject, year, or exam type.`;
                    card.isBatchDuplicate = true;
                    card.batchDuplicateMsg = msg;
                    if (firstCard.status !== 'uploaded') {
                        firstCard.isBatchDuplicate = true;
                        firstCard.batchDuplicateMsg = `Duplicate in this batch: matches Paper ${getCardNumber(card)}.`;
                    }
                } else {
                    seenKeys.set(key, card);
                }
            });

            // 2. Same-PDF SHA-256 hash warning across active unsubmitted cards
            const hashMap = new Map();
            cards.forEach(card => {
                card.samePdfWarning = '';
                if (card.status === 'uploaded' || !card.attachedHash) return;
                if (hashMap.has(card.attachedHash)) {
                    hashMap.get(card.attachedHash).push(card);
                } else {
                    hashMap.set(card.attachedHash, [card]);
                }
            });

            hashMap.forEach(group => {
                if (group.length < 2) return;
                group.forEach(card => {
                    const others = group
                        .filter(c => c !== card)
                        .map(c => `Paper ${getCardNumber(c)}`)
                        .join(', ');
                    const file = card.getFile();
                    const fname = (file && file.name) ? ` (${file.name})` : '';
                    card.samePdfWarning = `Identical PDF attached as ${others}${fname}. Make sure you attached the right question paper for this subject.`;
                });
            });

            cards.forEach(card => card.renderAlertsAndBlockers());
        }

        function savePrefsFromCard(card) {
            if (!card || !card.deptSel || !card.deptSel.value) return;
            try {
                localStorage.setItem(config.prefsKey, JSON.stringify({
                    department: card.deptSel.value || '',
                    course_type: card.courseTypeSel ? (card.courseTypeSel.value || '') : '',
                    semester: card.semSel ? (card.semSel.value || '') : '',
                    year: card.yearSel ? (card.yearSel.value || '') : '',
                    exam_type: card.examTypeSel ? (card.examTypeSel.value || '') : ''
                }));
            } catch (_) {}
        }

        function loadSavedPrefs() {
            try {
                const raw = localStorage.getItem(config.prefsKey);
                return raw ? JSON.parse(raw) : null;
            } catch (_) {
                return null;
            }
        }

        function clearSavedPrefs() {
            try { localStorage.removeItem(config.prefsKey); } catch (_) {}
        }

        function buildPaperCard(seedValues = null, meta = {}) {
            const uid = ++cardUidSeq;
            const frag = cardTemplate.content.cloneNode(true);
            const cardEl = frag.querySelector('[data-paper-card]');
            assignUniqueCardIds(cardEl, uid);

            const deptSel = cardEl.querySelector('[data-field="department"]');
            const deptGroup = cardEl.querySelector('[data-role="dept-group"]');
            const courseTypeGroup = cardEl.querySelector('[data-role="course-type-group"]');
            const courseTypeSel = cardEl.querySelector('[data-field="course_type"]');
            const semSel = cardEl.querySelector('[data-field="semester"]');
            const subjectSel = cardEl.querySelector('[data-field="subject_id"]');
            const yearSel = cardEl.querySelector('[data-field="year"]');
            const examTypeSel = cardEl.querySelector('[data-field="exam_type"]');
            const fileInput = cardEl.querySelector('[data-field="file"]');

            const dropzone = cardEl.querySelector('[data-role="dropzone"]');
            const splitGrid = cardEl.querySelector('[data-role="split-grid"]');
            const dzIcon = cardEl.querySelector('[data-role="dz-icon"]');
            const dzTitle = cardEl.querySelector('[data-role="dz-title"]');
            const dzHint = cardEl.querySelector('[data-role="dz-hint"]');
            const dzFileWrap = cardEl.querySelector('[data-role="dz-file"]');
            const dzFilename = cardEl.querySelector('[data-role="dz-filename"]');
            const dzFileMeta = cardEl.querySelector('[data-role="dz-filemeta"]');
            const dzRemoveBtn = cardEl.querySelector('[data-action="remove-file"]');

            const hoopBtn = cardEl.querySelector('[data-action="open-hoop"]');
            const scanBtn = cardEl.querySelector('[data-action="open-scanner"]');
            const scanBtnText = cardEl.querySelector('[data-role="scan-btn-text"]');
            const reqSubjectBtn = cardEl.querySelector('[data-action="request-subject"]');

            const numLabel = cardEl.querySelector('[data-role="card-number"]');
            const statusBadge = cardEl.querySelector('[data-role="status-badge"]');
            const resetBtn = cardEl.querySelector('[data-action="reset-card"]');
            const removeBtn = cardEl.querySelector('[data-action="remove-card"]');
            const inheritedBar = cardEl.querySelector('[data-role="inherited-bar"]');
            const inheritedText = cardEl.querySelector('[data-role="inherited-text"]');

            const dupAlert = cardEl.querySelector('[data-role="dup-alert"]');
            const dupAlertText = cardEl.querySelector('[data-role="dup-alert-text"]');
            const warnAlert = cardEl.querySelector('[data-role="warn-alert"]');
            const warnAlertText = cardEl.querySelector('[data-role="warn-alert-text"]');
            const errAlert = cardEl.querySelector('[data-role="card-error"]');
            const errAlertText = cardEl.querySelector('[data-role="card-error-text"]');
            const uploadedSummaryTitle = cardEl.querySelector('[data-role="uploaded-summary-title"]');
            const uploadedSummaryMeta = cardEl.querySelector('[data-role="uploaded-summary-meta"]');

            if (scanBtnText && window.PyqDocScanner && typeof window.PyqDocScanner.getButtonLabel === 'function') {
                scanBtnText.textContent = window.PyqDocScanner.getButtonLabel();
            }

            ensureYearDropdown(yearSel);

            const card = {
                uid,
                el: cardEl,
                status: 'draft', // 'draft' | 'ready' | 'uploading' | 'uploaded' | 'failed'
                deptSel,
                deptGroup,
                courseTypeGroup,
                courseTypeSel,
                semSel,
                subjectSel,
                yearSel,
                examTypeSel,
                fileInput,
                dropzone,
                splitGrid,
                dzIcon,
                dzTitle,
                dzHint,
                dzFileWrap,
                dzFilename,
                dzFileMeta,
                dzRemoveBtn,
                hoopBtn,
                scanBtn,
                numLabel,
                statusBadge,
                resetBtn,
                removeBtn,
                inheritedBar,
                inheritedText,
                dupAlert,
                dupAlertText,
                warnAlert,
                warnAlertText,
                errAlert,
                errAlertText,
                uploadedSummaryTitle,
                uploadedSummaryMeta,

                attachedFile: null,
                attachedHash: null,
                hashSeq: 0,
                isDbDuplicate: false,
                dbDuplicateMsg: '',
                isBatchDuplicate: false,
                batchDuplicateMsg: '',
                samePdfWarning: '',
                lastCheckedDupKey: '',
                _dupAbortController: null,
                _dupRequestSeq: 0,
                _dupTimer: null,
                hasUserModified: false,
                wasPrefilledFromStorage: Boolean(meta.fromStorage),

                getFile() {
                    if (card.attachedFile) return card.attachedFile;
                    if (fileInput && fileInput.files && fileInput.files[0]) return fileInput.files[0];
                    return null;
                },

                hasAnyInputValue() {
                    return Boolean(
                        (deptSel && deptSel.value) ||
                        (courseTypeSel && courseTypeSel.value) ||
                        (semSel && semSel.value) ||
                        (subjectSel && subjectSel.value) ||
                        (yearSel && yearSel.value) ||
                        (examTypeSel && examTypeSel.value) ||
                        card.getFile()
                    );
                },

                releaseFileMemory(clearInputElement = true) {
                    card.attachedFile = null;
                    card.attachedHash = null;
                    card.samePdfWarning = '';
                    card.hashSeq += 1;
                    if (clearInputElement && fileInput) {
                        try { fileInput.value = ''; } catch (_) {}
                    }
                },

                showCardError(msg) {
                    if (errAlert && errAlertText) {
                        errAlertText.textContent = msg;
                        errAlert.classList.add('is-visible');
                    }
                },

                hideCardError() {
                    if (errAlert) errAlert.classList.remove('is-visible');
                    if (errAlertText) errAlertText.textContent = '';
                },

                updateStatusBadge() {
                    if (!statusBadge) return;
                    cardEl.classList.remove('is-ready', 'is-uploading', 'is-uploaded', 'is-failed', 'is-locked');
                    statusBadge.classList.remove('status-ready', 'status-uploading', 'status-uploaded', 'status-failed');

                    if (card.status === 'uploaded') {
                        statusBadge.textContent = 'Uploaded';
                        statusBadge.classList.add('status-uploaded');
                        cardEl.classList.add('is-uploaded', 'is-locked');
                        return;
                    }
                    if (card.status === 'uploading') {
                        statusBadge.textContent = 'Uploading...';
                        statusBadge.classList.add('status-uploading');
                        cardEl.classList.add('is-uploading', 'is-locked');
                        return;
                    }
                    if (card.status === 'failed') {
                        statusBadge.textContent = 'Failed';
                        statusBadge.classList.add('status-failed');
                        cardEl.classList.add('is-failed');
                        return;
                    }

                    const complete = Boolean(
                        deptSel && deptSel.value &&
                        (deptSel.value !== 'General' || (courseTypeSel && courseTypeSel.value)) &&
                        semSel && semSel.value &&
                        subjectSel && subjectSel.value &&
                        yearSel && yearSel.value &&
                        examTypeSel && examTypeSel.value &&
                        card.getFile() &&
                        !card.isDbDuplicate &&
                        !card.isBatchDuplicate
                    );

                    card.status = complete ? 'ready' : 'draft';
                    if (complete) {
                        statusBadge.textContent = 'Ready';
                        statusBadge.classList.add('status-ready');
                        cardEl.classList.add('is-ready');
                    } else {
                        statusBadge.textContent = 'Draft';
                    }
                },

                renderAlertsAndBlockers() {
                    const isDup = card.isDbDuplicate || card.isBatchDuplicate;
                    const dupMsg = card.isBatchDuplicate ? card.batchDuplicateMsg : card.dbDuplicateMsg;
                    if (dupAlert && dupAlertText) {
                        if (isDup && dupMsg) {
                            dupAlertText.textContent = dupMsg;
                            dupAlert.classList.add('is-visible');
                        } else {
                            dupAlert.classList.remove('is-visible');
                            dupAlertText.textContent = '';
                        }
                    }

                    if (warnAlert && warnAlertText) {
                        if (card.samePdfWarning && card.status !== 'uploaded') {
                            warnAlertText.textContent = card.samePdfWarning;
                            warnAlert.classList.add('is-visible');
                        } else {
                            warnAlert.classList.remove('is-visible');
                            warnAlertText.textContent = '';
                        }
                    }

                    // Lock upload triggers when DB duplicate hits (never disable <input type="file">)
                    const blockUploadUi = card.isDbDuplicate && card.status !== 'uploaded';
                    const hasAttachedPdf = Boolean(card.getFile()) && card.status !== 'uploaded';
                    const applyBlock = (el, isBlocked, title) => {
                        if (!el) return;
                        if ('disabled' in el && el.tagName === 'BUTTON') el.disabled = isBlocked;
                        el.setAttribute('aria-disabled', isBlocked ? 'true' : 'false');
                        el.style.pointerEvents = isBlocked ? 'none' : '';
                        el.style.opacity = isBlocked ? '0.45' : '';
                        el.style.filter = isBlocked ? 'grayscale(1)' : '';
                        el.title = isBlocked ? title : '';
                    };
                    applyBlock(dropzone, blockUploadUi, 'Upload blocked: this paper already exists or is queued for review.');
                    applyBlock(hoopBtn, blockUploadUi, 'Upload blocked: duplicate paper.');
                    applyBlock(
                        scanBtn,
                        blockUploadUi || hasAttachedPdf,
                        blockUploadUi
                            ? 'Scanner blocked: duplicate paper.'
                            : 'Remove the attached PDF first to scan pages.'
                    );

                    card.updateStatusBadge();
                },

                updateSemesterOptions(preferredSem = '') {
                    if (!deptSel || !semSel) return;
                    const isGeneral = deptSel.value === 'General';
                    const curVal = preferredSem || semSel.value || '';

                    if (isGeneral) {
                        if (deptGroup) deptGroup.classList.add('full');
                        if (courseTypeGroup) courseTypeGroup.style.display = config.mode === 'admin' ? 'block' : 'flex';
                        if (courseTypeSel) courseTypeSel.required = true;
                        const cType = courseTypeSel ? courseTypeSel.value : '';

                        if (!cType) {
                            semSel.innerHTML = '<option value="">Select course type first</option>';
                            semSel.disabled = true;
                            return;
                        }

                        semSel.disabled = false;
                        semSel.innerHTML = '<option value="">Select semester</option>';
                        const allowed = (cType === 'AEC' || cType === 'MDC') ? [1, 2] : (cType === 'VAC' ? [3, 4] : [1, 2]);
                        allowed.forEach(s => {
                            const o = document.createElement('option');
                            o.value = String(s);
                            o.textContent = `Semester ${s}`;
                            if (String(curVal) === String(s)) o.selected = true;
                            semSel.appendChild(o);
                        });
                    } else {
                        if (deptGroup) deptGroup.classList.remove('full');
                        if (courseTypeGroup) courseTypeGroup.style.display = 'none';
                        if (courseTypeSel) {
                            courseTypeSel.required = false;
                            courseTypeSel.value = '';
                        }
                        semSel.disabled = false;

                        const selOpt = deptSel.options[deptSel.selectedIndex];
                        const stream = selOpt ? (selOpt.getAttribute('data-stream') || 'FYUGP') : 'FYUGP';
                        const maxSem = stream === '5year' ? 10 : 8;
                        semSel.innerHTML = '<option value="">Select semester</option>';
                        for (let s = 1; s <= maxSem; s++) {
                            const o = document.createElement('option');
                            o.value = String(s);
                            o.textContent = `Semester ${s}`;
                            if (String(curVal) === String(s)) o.selected = true;
                            semSel.appendChild(o);
                        }
                    }
                },

                updateExamTypes(preferredExam = '') {
                    if (!deptSel || !examTypeSel) return;
                    const selOpt = deptSel.options[deptSel.selectedIndex];
                    const stream = selOpt ? (selOpt.getAttribute('data-stream') || 'FYUGP') : 'FYUGP';
                    const curVal = preferredExam || examTypeSel.value || '';
                    const curNorm = normExamType(curVal);
                    const types = stream === '5year'
                        ? ['CA-1', 'CA-2', 'CA-3', 'SEM-Final']
                        : ['SEA I', 'SEA II', 'ISA'];

                    examTypeSel.innerHTML = '<option value="">Select exam type</option>';
                    types.forEach(t => {
                        const o = document.createElement('option');
                        o.value = t;
                        o.textContent = t;
                        if (t === curVal || (curNorm && normExamType(t) === curNorm)) o.selected = true;
                        examTypeSel.appendChild(o);
                    });
                },

                filterSubjects(preferredSubjectId = '') {
                    if (!deptSel || !semSel || !subjectSel) return;
                    const dept = deptSel.value;
                    const sem = semSel.value;
                    const isGeneral = dept === 'General';
                    const cType = courseTypeSel ? courseTypeSel.value : '';

                    while (subjectSel.options.length > 1) subjectSel.remove(1);

                    if (!dept) {
                        subjectSel.disabled = true;
                        subjectSel.options[0].textContent = 'Select department first';
                        subjectSel.value = '';
                        return;
                    }
                    if (isGeneral && !cType) {
                        subjectSel.disabled = true;
                        subjectSel.options[0].textContent = 'Select course type first';
                        subjectSel.value = '';
                        return;
                    }
                    if (!sem) {
                        subjectSel.disabled = true;
                        subjectSel.options[0].textContent = 'Select semester first';
                        subjectSel.value = '';
                        return;
                    }

                    const filtered = masterSubjectOptions.filter(opt => {
                        const optDept = opt.getAttribute('data-department') || '';
                        const optSem = opt.getAttribute('data-semester') || '';
                        const optCType = (opt.getAttribute('data-course-type') || 'CORE').toUpperCase();
                        if (isGeneral) {
                            return optDept === 'General' && optCType === cType && String(optSem) === String(sem);
                        }
                        return optDept === dept && String(optSem) === String(sem) && optCType === 'CORE';
                    });

                    if (filtered.length === 0) {
                        subjectSel.disabled = true;
                        subjectSel.options[0].textContent = `— No subjects for Sem ${sem}${isGeneral ? ` (${cType})` : ''} —`;
                        subjectSel.value = '';
                    } else {
                        subjectSel.disabled = false;
                        subjectSel.options[0].textContent = 'Select subject';
                        filtered.forEach(opt => subjectSel.appendChild(opt.cloneNode(true)));
                        if (preferredSubjectId && hasOptionValue(subjectSel, preferredSubjectId)) {
                            subjectSel.value = String(preferredSubjectId);
                        } else {
                            subjectSel.value = '';
                        }
                    }
                },

                async checkDuplicateDb() {
                    const subId = subjectSel ? subjectSel.value : '';
                    const yr = yearSel ? yearSel.value.trim() : '';
                    const exType = examTypeSel ? examTypeSel.value.trim() : '';

                    if (card._dupAbortController) {
                        try { card._dupAbortController.abort(); } catch (_) {}
                    }

                    if (!subId || !yr || yr.length < 4 || !exType) {
                        card.isDbDuplicate = false;
                        card.dbDuplicateMsg = '';
                        card.lastCheckedDupKey = '';
                        refreshBatchCrossChecks();
                        return false;
                    }

                    const reqKey = `${subId}|${yr}|${normExamType(exType)}`;
                    const reqSeq = ++card._dupRequestSeq;
                    card._dupAbortController = new AbortController();

                    try {
                        const res = await fetch(
                            `/api/check-paper-duplicate?include_pending=${config.includePending ? 'true' : 'false'}&subject_id=${encodeURIComponent(subId)}&year=${encodeURIComponent(yr)}&exam_type=${encodeURIComponent(exType)}`,
                            { signal: card._dupAbortController.signal, credentials: 'same-origin' }
                        );
                        if (reqSeq !== card._dupRequestSeq) return card.isDbDuplicate;
                        const data = await res.json();
                        if (reqSeq !== card._dupRequestSeq) return card.isDbDuplicate;

                        card.lastCheckedDupKey = reqKey;
                        if (data && data.is_duplicate) {
                            card.isDbDuplicate = true;
                            card.dbDuplicateMsg = data.message || 'Already this paper is uploaded.';
                        } else {
                            card.isDbDuplicate = false;
                            card.dbDuplicateMsg = '';
                        }
                        refreshBatchCrossChecks();
                        return card.isDbDuplicate;
                    } catch (err) {
                        if (err && err.name === 'AbortError') return card.isDbDuplicate;
                        return false;
                    }
                },

                triggerDuplicateCheck() {
                    clearTimeout(card._dupTimer);
                    refreshBatchCrossChecks();
                    card._dupTimer = setTimeout(() => card.checkDuplicateDb(), 180);
                },

                setFile(file, source = 'drop') {
                    if (!file || card.status === 'uploaded') return;
                    const nameLower = (file.name || '').toLowerCase();
                    const isPdf = (file.type && file.type.toLowerCase().includes('pdf')) || nameLower.endsWith('.pdf');
                    if (!isPdf) {
                        card.showCardError('Only PDF files are allowed.');
                        card.clearFile();
                        return;
                    }
                    if (file.size > MAX_PDF_BYTES) {
                        card.showCardError('File too large. Maximum PDF size is 5 MB.');
                        card.clearFile();
                        return;
                    }

                    // Release previous PDF references cleanly BEFORE attaching new file
                    card.releaseFileMemory(source !== 'input');
                    const opSeq = ++card.hashSeq;
                    card.attachedFile = file;
                    card.hideCardError();

                    const sizeText = formatBytes(file.size);
                    if (dzFilename) {
                        dzFilename.textContent = truncateFilename(file.name, 48);
                        dzFilename.title = file.name || '';
                    }
                    if (dzFileMeta) {
                        dzFileMeta.textContent = config.mode === 'admin' ? sizeText : `PDF · ${sizeText}`;
                    }
                    if (splitGrid) splitGrid.classList.add('has-file');
                    if (dzFileWrap) {
                        dzFileWrap.classList.add('visible');
                        dzFileWrap.style.display = 'flex';
                    }
                    if (dropzone) dropzone.classList.add('has-file');
                    if (dzIcon) dzIcon.style.display = 'none';
                    if (dzTitle) dzTitle.style.display = 'none';
                    if (dzHint) dzHint.style.display = 'none';
                    if (dzRemoveBtn) dzRemoveBtn.style.display = 'inline-flex';
                    if (card.status === 'failed') card.status = 'draft';

                    refreshBatchCrossChecks();

                    // Async header verification (%PDF-) + isolated hoop copy + SHA-256 hash
                    (async () => {
                        const validHeader = await hasPdfMagicHeader(file);
                        if (opSeq !== card.hashSeq || card.getFile() !== file) return;
                        if (!validHeader) {
                            card.showCardError('Invalid PDF file. Please select a genuine PDF document.');
                            card.clearFile();
                            return;
                        }
                        let hash = null;
                        if (source === 'hoop' && typeof file.arrayBuffer === 'function') {
                            try {
                                let buf = await file.arrayBuffer();
                                if (opSeq !== card.hashSeq || card.getFile() !== file) {
                                    buf = null;
                                    return;
                                }
                                if (window.crypto && window.crypto.subtle) {
                                    const digest = await window.crypto.subtle.digest('SHA-256', buf);
                                    hash = Array.from(new Uint8Array(digest))
                                        .map(b => b.toString(16).padStart(2, '0'))
                                        .join('');
                                }
                                card.attachedFile = new File([buf], file.name || 'hoop_paper.pdf', {
                                    type: 'application/pdf',
                                    lastModified: file.lastModified || Date.now()
                                });
                                buf = null;
                            } catch (_) {}
                        }
                        const currentFile = card.getFile();
                        if (!hash) {
                            hash = await computeFileHash(currentFile);
                        }
                        if (opSeq !== card.hashSeq || card.getFile() !== currentFile) return;
                        card.attachedHash = hash;
                        refreshBatchCrossChecks();
                    })();
                },

                clearFile() {
                    card.releaseFileMemory(true);
                    if (splitGrid) splitGrid.classList.remove('has-file');
                    if (dzFilename) {
                        dzFilename.textContent = '';
                        dzFilename.title = '';
                    }
                    if (dzFileMeta) dzFileMeta.textContent = config.mode === 'admin' ? '' : 'PDF Ready';
                    if (dzFileWrap) {
                        dzFileWrap.classList.remove('visible');
                        dzFileWrap.style.display = '';
                    }
                    if (dropzone) dropzone.classList.remove('has-file');
                    if (dzIcon) dzIcon.style.display = '';
                    if (dzTitle) dzTitle.style.display = '';
                    if (dzHint) dzHint.style.display = '';
                    if (dzRemoveBtn) dzRemoveBtn.style.display = 'none';
                    if (card.status === 'failed') card.status = 'draft';
                    refreshBatchCrossChecks();
                },

                applySeedValues(values, labelText = '') {
                    if (!values) return;
                    if (deptSel && values.department && hasOptionValue(deptSel, values.department)) {
                        deptSel.value = values.department;
                    }
                    if (deptSel && deptSel.value === 'General' && courseTypeSel && values.course_type && hasOptionValue(courseTypeSel, values.course_type)) {
                        courseTypeSel.value = values.course_type;
                    }
                    card.updateSemesterOptions(values.semester || '');
                    card.updateExamTypes(values.exam_type || '');
                    if (deptSel && deptSel.value && values.semester && hasOptionValue(semSel, values.semester)) {
                        semSel.value = String(values.semester);
                        card.filterSubjects(meta.keepSubject ? (values.subject_id || '') : '');
                    } else {
                        card.filterSubjects('');
                    }
                    if (yearSel && values.year && hasOptionValue(yearSel, values.year)) {
                        yearSel.value = String(values.year);
                    }
                    if (examTypeSel && values.exam_type) {
                        const match = Array.from(examTypeSel.options).find(o =>
                            o.value === values.exam_type || normExamType(o.value) === normExamType(values.exam_type)
                        );
                        if (match) examTypeSel.value = match.value;
                    }
                    if (labelText && inheritedBar && inheritedText && (deptSel.value || yearSel.value || examTypeSel.value)) {
                        inheritedText.textContent = labelText;
                        inheritedBar.classList.add('is-visible');
                    }
                },

                resetCard(clearStored = false) {
                    if (card.status === 'uploaded') return;
                    if (clearStored && card.wasPrefilledFromStorage) {
                        clearSavedPrefs();
                        card.wasPrefilledFromStorage = false;
                    }
                    if (deptSel) deptSel.value = '';
                    if (courseTypeSel) courseTypeSel.value = '';
                    card.updateSemesterOptions('');
                    if (semSel) semSel.value = '';
                    card.filterSubjects('');
                    card.updateExamTypes('');
                    if (yearSel) yearSel.value = '';
                    if (examTypeSel) examTypeSel.value = '';
                    if (inheritedBar) inheritedBar.classList.remove('is-visible');
                    card.hideCardError();
                    card.isDbDuplicate = false;
                    card.dbDuplicateMsg = '';
                    card.lastCheckedDupKey = '';
                    card.status = 'draft';
                    card.hasUserModified = false;
                    card.clearFile();
                },

                exportContextValues() {
                    return {
                        department: deptSel ? deptSel.value : '',
                        course_type: courseTypeSel ? courseTypeSel.value : '',
                        semester: semSel ? semSel.value : '',
                        year: yearSel ? yearSel.value : '',
                        exam_type: examTypeSel ? examTypeSel.value : ''
                    };
                },

                markUploaded(paperInfo) {
                    const subjText = (paperInfo && paperInfo.subject_name) ||
                        (subjectSel && subjectSel.options[subjectSel.selectedIndex] ? subjectSel.options[subjectSel.selectedIndex].textContent.trim() : 'Subject');
                    const yrText = (paperInfo && paperInfo.year) || (yearSel ? yearSel.value : '');
                    const exText = (paperInfo && paperInfo.exam_type) || (examTypeSel ? examTypeSel.value : '');
                    const f = card.getFile();
                    const fName = (paperInfo && paperInfo.file_name) || (f && f.name) || 'paper.pdf';

                    card.status = 'uploaded';
                    card.hideCardError();
                    card.isDbDuplicate = false;
                    card.isBatchDuplicate = false;
                    card.samePdfWarning = '';

                    // Free PDF file memory cleanly right after server confirms commit
                    card.releaseFileMemory(true);

                    if (uploadedSummaryTitle) {
                        uploadedSummaryTitle.textContent = `${subjText} · ${yrText} (${exText})`;
                    }
                    if (uploadedSummaryMeta) {
                        const shortName = truncateFilename(fName, 48);
                        uploadedSummaryMeta.textContent = config.mode === 'admin'
                            ? `${shortName} — Published to archive`
                            : `${shortName} — Saved to review queue`;
                        uploadedSummaryMeta.title = fName;
                    }
                    card.renderAlertsAndBlockers();
                    updateBatchHeaderAndControls();
                    refreshBatchCrossChecks();
                    return {
                        subject_name: subjText,
                        year: yrText,
                        exam_type: exText,
                        file_name: fName,
                        paper_id: paperInfo && (paperInfo.paper_id || paperInfo.pending_id)
                    };
                }
            };

            // Wire cascading & user modification listeners
            if (deptSel) {
                deptSel.addEventListener('change', () => {
                    card.hasUserModified = true;
                    card.hideCardError();
                    card.updateSemesterOptions('');
                    if (semSel) semSel.value = '';
                    card.filterSubjects('');
                    card.updateExamTypes('');
                    card.triggerDuplicateCheck();
                });
            }
            if (courseTypeSel) {
                courseTypeSel.addEventListener('change', () => {
                    card.hasUserModified = true;
                    card.hideCardError();
                    card.updateSemesterOptions('');
                    if (semSel) semSel.value = '';
                    card.filterSubjects('');
                    card.triggerDuplicateCheck();
                });
            }
            if (semSel) {
                semSel.addEventListener('change', () => {
                    card.hasUserModified = true;
                    card.hideCardError();
                    card.filterSubjects('');
                    card.triggerDuplicateCheck();
                });
            }
            if (subjectSel) {
                subjectSel.addEventListener('change', () => {
                    card.hasUserModified = true;
                    card.hideCardError();
                    card.triggerDuplicateCheck();
                });
            }
            if (yearSel) {
                yearSel.addEventListener('change', () => {
                    card.hasUserModified = true;
                    card.hideCardError();
                    card.triggerDuplicateCheck();
                });
            }
            if (examTypeSel) {
                examTypeSel.addEventListener('change', () => {
                    card.hasUserModified = true;
                    card.hideCardError();
                    card.triggerDuplicateCheck();
                });
            }

            // File input & dropzone
            if (fileInput) {
                fileInput.addEventListener('change', () => {
                    card.hasUserModified = true;
                    if (fileInput.files && fileInput.files.length) {
                        card.setFile(fileInput.files[0], 'input');
                    }
                });
            }

            if (dzRemoveBtn) {
                dzRemoveBtn.addEventListener('click', async (e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    if (isBatchSubmitting || card.status === 'uploaded') return;
                    const ok = await showConfirmModal({
                        title: 'Remove selected PDF?',
                        message: `Are you sure you want to remove the PDF from Paper ${getCardNumber(card)}?`,
                        stayText: 'Keep File',
                        discardText: 'Remove'
                    });
                    if (ok) {
                        card.clearFile();
                    }
                });
            }

            if (dropzone) {
                dropzone.addEventListener('click', (e) => {
                    if (dzRemoveBtn && (e.target === dzRemoveBtn || dzRemoveBtn.contains(e.target))) {
                        e.preventDefault();
                        e.stopPropagation();
                        return;
                    }
                    if (dropzone.classList.contains('has-file')) {
                        e.preventDefault();
                        return;
                    }
                    if (fileInput) {
                        try { fileInput.value = ''; } catch (_) {}
                    }
                });
                dropzone.addEventListener('dragover', (e) => {
                    e.preventDefault();
                    dropzone.classList.add('drag-over');
                });
                dropzone.addEventListener('dragleave', () => dropzone.classList.remove('drag-over'));
                dropzone.addEventListener('drop', (e) => {
                    e.preventDefault();
                    dropzone.classList.remove('drag-over');
                    if (isBatchSubmitting || card.status === 'uploaded' || card.isDbDuplicate) return;
                    const dropped = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
                    if (dropped) {
                        card.hasUserModified = true;
                        card.setFile(dropped, 'drop');
                    }
                });
            }

            // Card Reset & Remove
            if (resetBtn) {
                resetBtn.addEventListener('click', () => {
                    if (isBatchSubmitting || card.status === 'uploaded') return;
                    hideGlobalError();
                    card.resetCard(card === cards[0]);
                    updateBatchHeaderAndControls();
                    refreshBatchCrossChecks();
                });
            }

            if (removeBtn) {
                removeBtn.addEventListener('click', async () => {
                    if (isBatchSubmitting || cards.length <= 1 || card.status === 'uploaded') return;
                    if (card.getFile() || (subjectSel && subjectSel.value)) {
                        const ok = await showConfirmModal({
                            title: `Remove Paper ${getCardNumber(card)}?`,
                            message: 'Discard this paper entry and any attached PDF?',
                            stayText: 'Keep Paper',
                            discardText: 'Remove'
                        });
                        if (!ok) return;
                    }
                    hideGlobalError();
                    card.releaseFileMemory(true);
                    if (card._dupAbortController) {
                        try { card._dupAbortController.abort(); } catch (_) {}
                    }
                    const idx = cards.indexOf(card);
                    if (idx >= 0) cards.splice(idx, 1);
                    cardEl.remove();
                    updateBatchHeaderAndControls();
                    refreshBatchCrossChecks();
                    if (cards.length > 0 && cards.every(c => c.status === 'uploaded')) {
                        hideProgressBanner();
                        showCompletionSummary();
                    }
                });
            }

            // Optional Hoop Game / Camera Scanner / Missing Subject triggers on user-upload
            if (hoopBtn) {
                hoopBtn.addEventListener('click', () => {
                    if (isBatchSubmitting || card.status === 'uploaded' || card.isDbDuplicate) return;
                    if (window.PyqHoopGame && typeof window.PyqHoopGame.open === 'function') {
                        window.PyqHoopGame.open({
                            onSelectFile: (file) => {
                                card.hasUserModified = true;
                                card.setFile(file, 'hoop');
                            }
                        });
                    }
                });
            }

            if (scanBtn) {
                scanBtn.addEventListener('click', () => {
                    if (isBatchSubmitting || card.status === 'uploaded' || card.isDbDuplicate || card.getFile()) return;
                    if (window.PyqDocScanner && typeof window.PyqDocScanner.triggerCameraScan === 'function') {
                        window.PyqDocScanner.triggerCameraScan((file) => {
                            card.hasUserModified = true;
                            card.setFile(file, 'scanner');
                        });
                    }
                });
            }

            if (reqSubjectBtn && typeof config.onRequestSubject === 'function') {
                reqSubjectBtn.addEventListener('click', () => {
                    config.onRequestSubject(card);
                });
            }

            cardsContainer.appendChild(frag);
            cards.push(card);

            // Seed initial state before initializing custom dropdown UI
            card.updateSemesterOptions('');
            card.updateExamTypes('');
            card.filterSubjects('');
            if (seedValues) {
                card.applySeedValues(seedValues, meta.labelText || '');
            }

            if (typeof window.refreshCustomSelects === 'function') {
                window.refreshCustomSelects();
            }

            if (seedValues && seedValues.year && examTypeSel && examTypeSel.value && subjectSel && subjectSel.value) {
                card.checkDuplicateDb();
            }

            updateBatchHeaderAndControls();
            refreshBatchCrossChecks();
            return card;
        }

        // Seed Card #1 from Initial Server Values -> URL Params -> Saved localStorage Prefs
        (function initFirstCard() {
            const init = config.initial || {};
            const params = new URLSearchParams(window.location.search);
            const hasInit = Boolean(init.department || init.semester || init.subject_id || init.year || init.exam_type);
            const qp = {
                department: params.get('department') || '',
                course_type: params.get('course_type') || '',
                semester: params.get('semester') || '',
                year: params.get('year') || '',
                exam_type: params.get('exam_type') || ''
            };
            const hasQp = Boolean(qp.department || qp.semester || qp.year || qp.exam_type);
            const saved = (!hasInit && !hasQp) ? loadSavedPrefs() : null;

            if (hasInit) {
                buildPaperCard(init, { keepSubject: true });
            } else if (hasQp) {
                buildPaperCard(qp, { keepSubject: false });
            } else if (saved) {
                buildPaperCard(saved, {
                    keepSubject: false,
                    fromStorage: true,
                    labelText: 'Pre-filled from your last upload'
                });
            } else {
                buildPaperCard(null, {});
            }
        })();

        // Add Another Paper (max 4, copies metadata from last card)
        if (addPaperBtn) {
            addPaperBtn.addEventListener('click', () => {
                if (isBatchSubmitting || cards.length >= config.maxPapers) return;
                const prevCard = cards[cards.length - 1];
                const inherited = prevCard ? prevCard.exportContextValues() : null;
                const hasInherited = inherited && Boolean(inherited.department || inherited.semester || inherited.year || inherited.exam_type);
                const newCard = buildPaperCard(inherited, {
                    keepSubject: false,
                    labelText: hasInherited ? `Copied details from Paper ${getCardNumber(prevCard)} (pick subject & PDF)` : ''
                });
                if (newCard && newCard.el && typeof newCard.el.scrollIntoView === 'function') {
                    newCard.el.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
                }
            });
        }

        function setSubmittingState(active) {
            isBatchSubmitting = active;
            if (submitBtn) {
                submitBtn.classList.toggle('loading', active);
                submitBtn.style.pointerEvents = active ? 'none' : '';
            }
            cards.forEach(c => {
                c.el.classList.toggle('is-locked', active || c.status === 'uploaded');
            });
            updateBatchHeaderAndControls();
        }

        function updateProgressBanner(currentIdx, totalCount, labelText) {
            if (!progressBanner) return;
            progressBanner.classList.add('is-visible');
            const pct = totalCount > 0 ? Math.min(100, Math.round((currentIdx / totalCount) * 100)) : 0;
            if (progressLabel) progressLabel.textContent = labelText;
            if (progressPct) progressPct.textContent = `${currentIdx} / ${totalCount}`;
            if (progressFill) progressFill.style.width = `${pct}%`;
        }

        function hideProgressBanner() {
            if (progressBanner) progressBanner.classList.remove('is-visible');
        }

        async function fetchRemainingQuota() {
            if (config.mode !== 'user') return null;
            try {
                const res = await fetch('/api/upload-quota', { credentials: 'same-origin' });
                if (!res.ok) return null;
                return await res.json();
            } catch (_) {
                return null;
            }
        }

        async function validatePendingCards(pendingCards) {
            refreshBatchCrossChecks();
            let firstInvalidCard = null;

            for (const card of pendingCards) {
                card.hideCardError();
                const dept = card.deptSel ? card.deptSel.value.trim() : '';
                const cType = card.courseTypeSel ? card.courseTypeSel.value.trim() : '';
                const sem = card.semSel ? card.semSel.value.trim() : '';
                const subId = card.subjectSel ? card.subjectSel.value.trim() : '';
                const yr = parseInt(card.yearSel ? card.yearSel.value : '', 10);
                const exType = card.examTypeSel ? card.examTypeSel.value.trim() : '';
                const file = card.getFile();

                let err = '';
                if (!dept) err = 'Please select a department.';
                else if (dept === 'General' && !cType) err = 'Please select a course type (AEC, MDC, or VAC).';
                else if (!sem) err = 'Please select a semester.';
                else if (!subId) err = 'Please select a subject.';
                else if (!yr || yr < 2000 || yr > 2100) err = 'Please select a valid exam year.';
                else if (!exType) err = 'Please select an exam type.';
                else if (card.isBatchDuplicate) err = card.batchDuplicateMsg || 'Duplicate paper inside this batch.';
                else if (!file) err = 'Please attach a PDF file.';
                else if (file.size > MAX_PDF_BYTES) err = 'PDF size exceeds 5 MB limit.';

                if (!err) {
                    const dupKey = `${subId}|${yr}|${normExamType(exType)}`;
                    if (card.lastCheckedDupKey !== dupKey) {
                        await card.checkDuplicateDb();
                    }
                    if (card.isDbDuplicate) {
                        err = card.dbDuplicateMsg || 'Already this paper is uploaded.';
                    }
                }

                if (err) {
                    card.status = 'failed';
                    card.showCardError(err);
                    card.updateStatusBadge();
                    if (!firstInvalidCard) firstInvalidCard = card;
                }
            }

            if (firstInvalidCard) {
                firstInvalidCard.el.scrollIntoView({ behavior: 'smooth', block: 'center' });
                return false;
            }
            return true;
        }

        async function uploadSingleCard(card, csrfToken) {
            const pdfFile = card.getFile();
            const fd = new FormData();
            if (csrfToken) fd.append('csrf_token', csrfToken);
            fd.append('department', card.deptSel ? card.deptSel.value : '');
            if (card.deptSel && card.deptSel.value === 'General' && card.courseTypeSel) {
                fd.append('course_type', card.courseTypeSel.value || '');
            }
            fd.append('semester', card.semSel ? card.semSel.value : '');
            fd.append('subject_id', card.subjectSel ? card.subjectSel.value : '');
            fd.append('year', card.yearSel ? card.yearSel.value : '');
            fd.append('exam_type', card.examTypeSel ? card.examTypeSel.value : '');
            fd.append('examType', card.examTypeSel ? card.examTypeSel.value : '');
            fd.append('file', pdfFile, pdfFile.name || 'question_paper.pdf');

            const controller = new AbortController();
            const timerId = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

            try {
                const res = await fetch(config.endpoint, {
                    method: 'POST',
                    body: fd,
                    headers: {
                        'X-Requested-With': 'XMLHttpRequest',
                        'Accept': 'application/json',
                        'X-CSRFToken': csrfToken
                    },
                    credentials: 'same-origin',
                    signal: controller.signal
                });
                let data = null;
                try { data = await res.json(); } catch (_) { data = null; }
                return { ok: res.ok && Boolean(data && data.success), status: res.status, data };
            } finally {
                clearTimeout(timerId);
            }
        }

        const completedPapers = [];

        function showCompletionSummary() {
            if (window.PyqDocScanner && typeof window.PyqDocScanner.clearPages === 'function') {
                window.PyqDocScanner.clearPages();
            }
            window.isNavigatingAway = true;

            if (formWrapper) formWrapper.style.display = 'none';
            if (successView) {
                const count = completedPapers.length;
                if (successTitle) {
                    successTitle.textContent = count > 1
                        ? `${count} Question Papers Submitted!`
                        : (config.mode === 'admin' ? 'Paper Published Successfully!' : 'Submission Received!');
                }
                if (successDesc) {
                    successDesc.textContent = config.mode === 'admin'
                        ? (count > 1
                            ? `All ${count} question papers are now live in the archive.`
                            : 'The question paper is now live in the archive.')
                        : (count > 1
                            ? `All ${count} papers have been sent for admin review and will appear in the library once approved.`
                            : 'Your paper has been sent for review. Once approved by an admin, it will appear in the public library.');
                }
                if (successList) {
                    successList.innerHTML = '';
                    completedPapers.forEach((p, idx) => {
                        const row = document.createElement('div');
                        row.className = 'mp-success-item';
                        row.innerHTML =
                            '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
                                '<polyline points="20 6 9 17 4 12"></polyline>' +
                            '</svg>';
                        const body = document.createElement('div');
                        const title = document.createElement('div');
                        title.className = 'mp-success-item-title';
                        title.textContent = `${idx + 1}. ${p.subject_name} · ${p.year} (${p.exam_type})`;
                        const meta = document.createElement('div');
                        meta.className = 'mp-success-item-meta';
                        meta.textContent = truncateFilename(p.file_name, 56);
                        meta.title = p.file_name || '';
                        body.appendChild(title);
                        body.appendChild(meta);
                        row.appendChild(body);
                        successList.appendChild(row);
                    });
                }
                successView.style.display = 'block';
                successView.scrollIntoView({ behavior: 'smooth', block: 'center' });
            }
        }

        form.addEventListener('submit', async (e) => {
            e.preventDefault();
            if (isBatchSubmitting) return;
            hideGlobalError();

            try {
            const pendingCards = cards.filter(c => c.status !== 'uploaded');
            if (!pendingCards.length) {
                showCompletionSummary();
                return;
            }

            const valid = await validatePendingCards(pendingCards);
            if (!valid) return;

            // Warn if any two unsubmitted cards have identical PDF SHA-256 bytes
            const hasSamePdfWarning = pendingCards.some(c => Boolean(c.samePdfWarning));
            if (hasSamePdfWarning) {
                const proceedSame = await showConfirmModal({
                    title: 'Same PDF attached twice',
                    message: 'Two or more papers in this batch use the exact same PDF file. Continue submitting anyway?',
                    stayText: 'Review Papers',
                    discardText: 'Submit Anyway',
                    confirmVariant: 'primary'
                });
                if (!proceedSame) return;
            }

            // Student hourly quota check before starting batch
            const quota = await fetchRemainingQuota();
            if (quota && typeof quota.remaining === 'number') {
                if (quota.remaining <= 0) {
                    showGlobalError(`Hourly upload limit reached (${quota.limit} papers/hour). Your attached files stay here safely — try again in a few minutes.`);
                    return;
                }
                if (quota.remaining < pendingCards.length) {
                    const proceedPartial = await showConfirmModal({
                        title: 'Hourly Upload Quota Warning',
                        message: `You can upload ${quota.remaining} more paper(s) right now (limit: ${quota.limit}/hour). The first ${quota.remaining} paper(s) will upload cleanly and the remaining will stay ready here. Continue?`,
                        stayText: 'Wait',
                        discardText: `Upload ${quota.remaining} Now`,
                        confirmVariant: 'primary'
                    });
                    if (!proceedPartial) return;
                }
            }

            savePrefsFromCard(pendingCards[pendingCards.length - 1]);
            const csrfToken = getCsrfToken(form);

            setSubmittingState(true);
            let uploadedInRun = 0;

            for (let i = 0; i < pendingCards.length; i++) {
                const card = pendingCards[i];
                const paperNum = getCardNumber(card);
                card.status = 'uploading';
                card.hideCardError();
                card.updateStatusBadge();

                const subjOpt = card.subjectSel && card.subjectSel.options[card.subjectSel.selectedIndex];
                const subjTitle = subjOpt ? subjOpt.textContent.trim() : `Paper ${paperNum}`;
                updateProgressBanner(i, pendingCards.length, `Uploading Paper ${paperNum} — ${subjTitle}...`);

                let result;
                try {
                    result = await uploadSingleCard(card, csrfToken);
                } catch (netErr) {
                    const isTimeout = netErr && netErr.name === 'AbortError';
                    const msg = isTimeout
                        ? 'Upload timed out (90s). Check your connection and click Retry Remaining.'
                        : 'Network error while uploading. Any previously uploaded papers in this batch are saved — click Retry Remaining.';
                    card.status = 'failed';
                    card.showCardError(msg);
                    card.updateStatusBadge();
                    showGlobalError(
                        uploadedInRun > 0
                            ? `${uploadedInRun} paper(s) uploaded cleanly. Stopped at Paper ${paperNum}: ${msg}`
                            : msg
                    );
                    updateProgressBanner(i, pendingCards.length, `Paused at Paper ${paperNum} (${uploadedInRun} uploaded)`);
                    card.el.scrollIntoView({ behavior: 'smooth', block: 'center' });
                    return;
                }

                if (result.ok) {
                    uploadedInRun += 1;
                    const summary = card.markUploaded(result.data && result.data.paper);
                    completedPapers.push(summary);
                    updateProgressBanner(i + 1, pendingCards.length, `Uploaded Paper ${paperNum} (${i + 1} of ${pendingCards.length})`);
                    continue;
                }

                // Server rejected cleanly (401 / 409 / 413 / 429 / 5xx)
                let fallbackHttpMsg = `Upload failed (HTTP ${result.status}).`;
                if (result.status === 413) fallbackHttpMsg = 'File is too large. Maximum PDF size is 5 MB.';
                else if (result.status === 502 || result.status === 503 || result.status === 504) {
                    fallbackHttpMsg = 'Server temporarily unavailable. Your unsubmitted papers are intact — click Retry Remaining.';
                }
                const serverErr = (result.data && result.data.error) || fallbackHttpMsg;
                if (result.status === 409 || (result.data && result.data.code === 'DUPLICATE')) {
                    card.isDbDuplicate = true;
                    card.dbDuplicateMsg = serverErr;
                }
                card.status = 'failed';
                card.showCardError(serverErr);
                card.renderAlertsAndBlockers();

                if (result.status === 401) {
                    showGlobalError('Your session expired. Sign in again in another tab and click Retry Remaining — your unsubmitted papers are still intact.');
                } else if (result.status === 429) {
                    showGlobalError(
                        uploadedInRun > 0
                            ? `${uploadedInRun} paper(s) uploaded. Stopped at Paper ${paperNum}: ${serverErr}`
                            : serverErr
                    );
                } else {
                    showGlobalError(
                        uploadedInRun > 0
                            ? `${uploadedInRun} paper(s) uploaded cleanly. Fix Paper ${paperNum} below or click Retry Remaining.`
                            : serverErr
                    );
                }
                updateProgressBanner(i, pendingCards.length, `Paused at Paper ${paperNum}`);
                card.el.scrollIntoView({ behavior: 'smooth', block: 'center' });
                return;
            }

            // All pending cards uploaded cleanly!
            if (cards.every(c => c.status === 'uploaded')) {
                updateProgressBanner(pendingCards.length, pendingCards.length, 'All papers uploaded!');
                showCompletionSummary();
            }
            } catch (_) {
                showGlobalError('Unexpected error while preparing upload. Your papers are still intact — please try again.');
            } finally {
                setSubmittingState(false);
                updateBatchHeaderAndControls();
                if (cards.every(c => c.status === 'uploaded')) {
                    hideProgressBanner();
                }
            }
        });

        if (config.mode === 'admin') {
            window.isNavigatingAway = false;
            window.addEventListener('beforeunload', (e) => {
                if (window.isNavigatingAway) return;
                if (cards.some(c => c.status !== 'uploaded' && Boolean(c.getFile()))) {
                    e.preventDefault();
                    e.returnValue = '';
                    return '';
                }
            });
        }

        return {
            getCards: () => cards.slice(),
            hasDirtyUnsubmittedState: () => {
                return cards.some(card => {
                    if (card.status === 'uploaded') return false;
                    if (card.getFile()) return true;
                    if (cards.length > 1) return true;
                    if (card.subjectSel && card.subjectSel.value) return true;
                    return card.hasUserModified && card.hasAnyInputValue();
                });
            },
            hasDirtyFilesOnly: () => cards.some(c => c.status !== 'uploaded' && Boolean(c.getFile())),
            populateSubjectOnCard: (targetCard, { department, course_type, semester, subject_id }) => {
                const c = targetCard && cards.includes(targetCard) ? targetCard : cards[0];
                if (!c || c.status === 'uploaded') return;
                c.hasUserModified = true;
                if (c.deptSel) c.deptSel.value = course_type !== 'CORE' ? 'General' : department;
                c.updateSemesterOptions(String(semester));
                if (course_type !== 'CORE' && c.courseTypeSel) {
                    c.courseTypeSel.value = course_type;
                    c.updateSemesterOptions(String(semester));
                }
                if (c.semSel) c.semSel.value = String(semester);
                c.filterSubjects(String(subject_id));
                c.updateExamTypes(c.examTypeSel ? c.examTypeSel.value : '');
                c.triggerDuplicateCheck();
            },
            getCardContext: (targetCard) => {
                const c = targetCard && cards.includes(targetCard) ? targetCard : cards[0];
                return c ? c.exportContextValues() : { department: '', course_type: '', semester: '' };
            },
            getSubjectOptions: () => masterSubjectOptions
        };
    }

    window.PyqMultiUpload = { init };
})();

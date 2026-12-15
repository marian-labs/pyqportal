/* =====================================================================
   user_upload.js — Student Upload Page Controller
   Wires PyqMultiUpload (1..4 cards), Back/Unload guard, and Subject Request
   modal scoped to the triggering paper card.
   ===================================================================== */
(function () {
    'use strict';

    const initData = window.USER_UPLOAD_INITIAL || {};
    const prefsKey = 'pyq_upload_prefs:' + String(initData.user_key || 'guest');

    let multiInstance = null;
    let openSubjectModalForCard = null;

    // ── Legacy fallback bridge if single-card callers invoke PyqUploadBridge ──
    window.PyqUploadBridge = {
        setScannedPdf: function (scannedFile) {
            if (!multiInstance) return;
            const cards = multiInstance.getCards();
            const target = cards.find(c => c.status !== 'uploaded') || cards[0];
            if (target) {
                target.hasUserModified = true;
                target.setFile(scannedFile, 'bridge');
            }
        }
    };

    // ── Missing Subject Request Modal (scoped to triggering card) ──
    (function initMissingSubjectRequest() {
        const closeBtn = document.getElementById('closeSubjectRequestBtn');
        const closeIconBtn = document.getElementById('closeSubjectRequestIconBtn');
        const modal = document.getElementById('subjectRequestModal');
        const contextEl = document.getElementById('reqSubjectContext');
        const reqDeptEl = document.getElementById('reqSubjectDept');
        const reqDeptField = document.getElementById('reqSubjectDeptField');
        const reqCtypeEl = document.getElementById('reqSubjectCourseType');
        const reqSemEl = document.getElementById('reqSubjectSem');
        const nameInput = document.getElementById('reqSubjectName');
        const submitBtn = document.getElementById('reqSubjectSubmitBtn');
        const feedbackEl = document.getElementById('reqSubjectFeedback');
        if (!modal || !nameInput || !submitBtn || !feedbackEl || !reqCtypeEl || !reqSemEl || !reqDeptEl) return;

        const sessionSubmitted = new Set();
        let activeTargetCard = null;

        function norm(s) {
            return String(s || '').trim().replace(/\s+/g, ' ').toLowerCase();
        }

        function escHtml(s) {
            return String(s == null ? '' : s)
                .replace(/&/g, '&amp;')
                .replace(/</g, '&lt;')
                .replace(/>/g, '&gt;')
                .replace(/"/g, '&quot;')
                .replace(/'/g, '&#39;');
        }

        function getModalDeptMeta() {
            const ctype = (reqCtypeEl.value || 'CORE').trim().toUpperCase();
            if (ctype !== 'CORE') {
                return { dept: 'General', isGeneral: true, stream: 'FYUGP', allowMdcVac: true };
            }
            const dept = (reqDeptEl.value || '').trim();
            const isGeneral = dept.toLowerCase() === 'general';
            const selOpt = reqDeptEl.selectedIndex >= 0 ? reqDeptEl.options[reqDeptEl.selectedIndex] : null;
            const stream = selOpt ? (selOpt.getAttribute('data-stream') || 'FYUGP') : 'FYUGP';
            const allowMdcVac = selOpt ? (selOpt.getAttribute('data-allow-mdc-vac') !== 'false') : true;
            return { dept, isGeneral, stream, allowMdcVac };
        }

        function syncModalFields() {
            const ctype = (reqCtypeEl.value || 'CORE').trim().toUpperCase();
            if (ctype !== 'CORE') {
                reqDeptEl.value = 'General';
                reqDeptEl.disabled = true;
                if (reqDeptField) reqDeptField.style.opacity = '0.75';
                contextEl.style.display = 'block';
                contextEl.textContent = `${ctype} subjects are common across departments (General / Common).`;
            } else {
                reqDeptEl.disabled = false;
                if (reqDeptField) reqDeptField.style.opacity = '1';
                Array.from(reqDeptEl.options).forEach(opt => {
                    if (opt.value === 'General') opt.disabled = true;
                });
                if (reqDeptEl.value === 'General') reqDeptEl.value = '';
                contextEl.style.display = 'none';
            }

            const meta = getModalDeptMeta();
            const allowedSems = (ctype === 'AEC' || ctype === 'MDC')
                ? [1, 2]
                : (ctype === 'VAC' ? [3, 4] : Array.from({ length: meta.stream === '5year' ? 10 : 8 }, (_, i) => i + 1));

            const prevSem = reqSemEl.value;
            reqSemEl.innerHTML = '<option value="">Select semester</option>';
            allowedSems.forEach(s => {
                const o = document.createElement('option');
                o.value = String(s);
                o.textContent = `Semester ${s}`;
                if (String(prevSem) === String(s)) o.selected = true;
                reqSemEl.appendChild(o);
            });
        }

        function prefillFromCard(card) {
            const ctx = multiInstance ? multiInstance.getCardContext(card) : {};
            const mainDept = (ctx.department || '').trim();
            const mainCtype = (ctx.course_type || '').trim().toUpperCase();
            const mainSem = (ctx.semester || '').trim();

            if (mainDept === 'General' && mainCtype) {
                reqCtypeEl.value = mainCtype;
            } else {
                reqCtypeEl.value = 'CORE';
                reqDeptEl.value = mainDept && mainDept !== 'General' ? mainDept : '';
            }
            syncModalFields();
            if (mainSem) {
                const hasOpt = Array.from(reqSemEl.options).some(o => o.value === String(mainSem));
                if (hasOpt) reqSemEl.value = String(mainSem);
            }
        }

        function showFeedback(html, isError) {
            feedbackEl.style.display = 'block';
            feedbackEl.style.color = isError ? '#b91c1c' : '#047857';
            feedbackEl.innerHTML = html;
        }

        function clearFeedback() {
            feedbackEl.style.display = 'none';
            feedbackEl.innerHTML = '';
        }

        function findExistingSubject(typedName, dept, ctype, sem) {
            const target = norm(typedName);
            if (!target) return null;
            const isGeneral = ctype !== 'CORE' || dept.toLowerCase() === 'general';
            const pool = multiInstance ? multiInstance.getSubjectOptions() : [];

            for (const opt of pool) {
                if (!opt.value) continue;
                const optDept = (opt.getAttribute('data-department') || '').trim();
                const optSem = (opt.getAttribute('data-semester') || '').trim();
                const optCtype = (opt.getAttribute('data-course-type') || 'CORE').trim().toUpperCase();
                const cleanLabel = opt.textContent.replace(/\s*\[(AEC|MDC|VAC)\]\s*$/i, '');
                if (norm(cleanLabel) !== target) continue;

                const deptMatch = isGeneral
                    ? optCtype === ctype
                    : (optDept.toLowerCase() === dept.toLowerCase() && optCtype === 'CORE');
                const semMatch = !sem || optSem === String(sem);
                if (deptMatch && semMatch) {
                    return { id: opt.value, name: cleanLabel.trim() };
                }
            }
            return null;
        }

        function validateLive() {
            const ctype = (reqCtypeEl.value || 'CORE').trim().toUpperCase();
            const meta = getModalDeptMeta();
            const sem = reqSemEl.value || '';

            if ((ctype === 'CORE' && !meta.dept) || !sem) {
                submitBtn.disabled = true;
                submitBtn.style.opacity = '0.55';
                clearFeedback();
                return false;
            }

            const val = nameInput.value.trim();
            if (!val) {
                submitBtn.disabled = true;
                submitBtn.style.opacity = '0.55';
                clearFeedback();
                return false;
            }

            const existing = findExistingSubject(val, meta.dept, ctype, sem);
            if (existing) {
                submitBtn.disabled = true;
                submitBtn.style.opacity = '0.55';
                showFeedback(
                    `<strong>Already present:</strong> "${escHtml(existing.name)}" is already listed for Semester ${escHtml(sem)} (case-insensitive match). ` +
                    `<button type="button" id="reqUseExistingBtn" style="background:none;border:none;padding:0;margin-left:4px;color:#2563eb;font-weight:700;cursor:pointer;text-decoration:underline;">Use it</button>`,
                    true
                );
                const useBtn = document.getElementById('reqUseExistingBtn');
                if (useBtn && multiInstance) {
                    useBtn.onclick = () => {
                        multiInstance.populateSubjectOnCard(activeTargetCard, {
                            department: meta.dept,
                            course_type: ctype,
                            semester: sem,
                            subject_id: existing.id
                        });
                        nameInput.value = '';
                        closeSubjectModal();
                    };
                }
                return false;
            }

            const scopeLabel = ctype !== 'CORE' ? `General (${ctype})` : meta.dept;
            const key = `${scopeLabel.toLowerCase()}|${ctype}|${sem}|${norm(val)}`;
            if (sessionSubmitted.has(key)) {
                submitBtn.disabled = true;
                submitBtn.style.opacity = '0.55';
                showFeedback('Already requested for admin review in this session.', true);
                return false;
            }

            if (val.length < 2) {
                submitBtn.disabled = true;
                submitBtn.style.opacity = '0.55';
                clearFeedback();
                return false;
            }

            clearFeedback();
            submitBtn.disabled = false;
            submitBtn.style.opacity = '1';
            return true;
        }

        function openSubjectModal(card) {
            activeTargetCard = card || null;
            prefillFromCard(card);
            validateLive();
            modal.classList.add('open');
            document.body.style.overflow = 'hidden';
            setTimeout(() => nameInput.focus(), 50);
        }

        function closeSubjectModal() {
            modal.classList.remove('open');
            document.body.style.overflow = '';
            clearFeedback();
            activeTargetCard = null;
        }

        openSubjectModalForCard = openSubjectModal;

        if (closeBtn) closeBtn.addEventListener('click', closeSubjectModal);
        if (closeIconBtn) closeIconBtn.addEventListener('click', closeSubjectModal);
        modal.addEventListener('click', (e) => {
            if (e.target === modal) closeSubjectModal();
        });
        document.addEventListener('keydown', (e) => {
            if (e.key === 'Escape' && modal.classList.contains('open')) closeSubjectModal();
        });

        reqCtypeEl.addEventListener('change', () => { syncModalFields(); validateLive(); });
        reqDeptEl.addEventListener('change', () => { syncModalFields(); validateLive(); });
        reqSemEl.addEventListener('change', validateLive);
        nameInput.addEventListener('input', validateLive);

        submitBtn.addEventListener('click', async () => {
            if (!validateLive()) return;
            const ctype = (reqCtypeEl.value || 'CORE').trim().toUpperCase();
            const meta = getModalDeptMeta();
            const sem = reqSemEl.value;
            const subjectName = nameInput.value.trim().replace(/\s+/g, ' ');
            const csrfMeta = document.querySelector('meta[name="csrf-token"]');
            const csrfInput = document.querySelector('input[name="csrf_token"]');
            const csrf = (csrfMeta && csrfMeta.content) || (csrfInput && csrfInput.value) || '';

            submitBtn.disabled = true;
            const origText = submitBtn.textContent;
            submitBtn.textContent = 'Submitting…';
            try {
                const res = await fetch('/api/request-subject', {
                    method: 'POST',
                    headers: {
                        'Content-Type': 'application/json',
                        'X-CSRFToken': csrf,
                        'X-Requested-With': 'XMLHttpRequest',
                    },
                    body: JSON.stringify({
                        subject_name: subjectName,
                        department: ctype !== 'CORE' ? 'General' : meta.dept,
                        course_type: ctype,
                        semester: parseInt(sem, 10),
                    }),
                });
                const data = await res.json();
                if (!res.ok) {
                    showFeedback(escHtml(data.error || 'Could not submit subject request.'), true);
                    return;
                }
                const scopeLabel = ctype !== 'CORE' ? `General (${ctype})` : meta.dept;
                sessionSubmitted.add(`${scopeLabel.toLowerCase()}|${ctype}|${sem}|${norm(subjectName)}`);
                nameInput.value = '';
                showFeedback('Submitted for admin review. Once approved, it will appear in the subject list.', false);
            } catch (_) {
                showFeedback('Network error. Please try again.', true);
            } finally {
                submitBtn.textContent = origText;
                validateLive();
            }
        });
    })();

    // Initialize shared multi-card controller
    if (window.PyqMultiUpload && document.getElementById('uploadForm')) {
        multiInstance = window.PyqMultiUpload.init({
            mode: 'user',
            endpoint: '/user-upload',
            includePending: true,
            maxPapers: 4,
            prefsKey,
            initial: initData,
            onRequestSubject: (card) => {
                if (typeof openSubjectModalForCard === 'function') {
                    openSubjectModalForCard(card);
                }
            }
        });
        window.PyqMultiUploadInstance = multiInstance;
    }

    // =================================================================
    // BACK NAVIGATION & UNSAVED CHANGES GUARD
    // =================================================================
    (function initBackNavigationGuard() {
        const formEl = document.getElementById('uploadForm');
        if (!formEl) return;

        window.isNavigatingAway = false;

        function isFormDirty() {
            const hasMultiDirty = Boolean(multiInstance && multiInstance.hasDirtyUnsubmittedState());
            const hasHoopFile = Boolean(window.PyqHoopGame && typeof window.PyqHoopGame.hasFile === 'function' && window.PyqHoopGame.hasFile());
            const hasScanned = Boolean(window.PyqDocScanner && window.PyqDocScanner.getPageCount() > 0);
            return hasMultiDirty || hasHoopFile || hasScanned;
        }

        try {
            if (window.location.hash === '#hoop') {
                history.replaceState({ formGuard: true }, '', window.location.pathname + window.location.search);
            }
            history.pushState({ formGuard: true }, '');
        } catch (_) {}

        function askConfirm(opts) {
            if (window.PyqDocScanner && typeof window.PyqDocScanner.confirm === 'function') {
                return window.PyqDocScanner.confirm(opts);
            }
            return Promise.resolve(window.confirm(opts.message || 'Are you sure?'));
        }

        window.addEventListener('popstate', async () => {
            if (window.isNavigatingAway) return;
            if (window.__ignoringHoopPopstate) {
                window.__ignoringHoopPopstate = false;
                return;
            }

            const cropModal = document.getElementById('cropModal');
            const isCropOpen = cropModal && cropModal.style.display !== 'none';
            const scannerModal = document.getElementById('scannerModal');
            const isScanOpen = scannerModal && scannerModal.style.display !== 'none';

            if (window.PyqHoopGame && window.PyqHoopGame.isOpen()) {
                if (window.PyqHoopGame.hasFile && window.PyqHoopGame.hasFile()) {
                    try { history.pushState({ formGuard: true, hoopModal: true }, '', '#hoop'); } catch (_) {}
                    await window.PyqHoopGame.close(false);
                } else {
                    await window.PyqHoopGame.close(false, { fromPopstate: true });
                }
                return;
            }

            if (window.location.hash === '#hoop') {
                try { history.replaceState({ formGuard: true }, '', window.location.pathname + window.location.search); } catch (_) {}
                return;
            }

            if (isCropOpen) {
                try { history.pushState({ formGuard: true }, ''); } catch (_) {}
                const discard = await askConfirm({
                    title: 'Discard cropped photo?',
                    message: 'You are adjusting a cropped page. Discard this photo and return to the scanner?',
                    stayText: 'Keep Cropping',
                    discardText: 'Discard Photo'
                });
                if (discard) {
                    if (typeof window.cancelCurrentCrop === 'function') {
                        window.cancelCurrentCrop();
                    } else if (cropModal) {
                        cropModal.style.display = 'none';
                        if (window.PyqDocScanner) window.PyqDocScanner.openScanModal();
                    }
                }
                return;
            }

            if (isScanOpen) {
                try { history.pushState({ formGuard: true }, ''); } catch (_) {}
                const scanCnt = window.PyqDocScanner ? window.PyqDocScanner.getPageCount() : 0;
                if (scanCnt > 0) {
                    const discard = await askConfirm({
                        title: 'Discard scanned pages?',
                        message: `You have ${scanCnt} scanned page(s). Are you sure you want to discard them and close the scanner?`,
                        stayText: 'Keep Scanning',
                        discardText: 'Discard Pages'
                    });
                    if (discard) {
                        window.PyqDocScanner.clearPages();
                        window.PyqDocScanner.closeScanModal();
                    }
                } else if (window.PyqDocScanner) {
                    window.PyqDocScanner.closeScanModal();
                }
                return;
            }

            if (isFormDirty()) {
                const count = window.PyqDocScanner ? window.PyqDocScanner.getPageCount() : 0;
                const msg = count > 0
                    ? `You have ${count} scanned page(s) and unsubmitted papers. Discard and leave this page?`
                    : 'You have unsubmitted paper details or attached PDFs. Are you sure you want to leave this page?';

                const leave = await askConfirm({
                    title: 'Leave upload page?',
                    message: msg,
                    stayText: 'Stay Here',
                    discardText: 'Discard & Leave'
                });
                if (!leave) {
                    try { history.pushState({ formGuard: true }, ''); } catch (_) {}
                    return;
                }
            }

            window.isNavigatingAway = true;
            history.back();
        });

        window.addEventListener('beforeunload', (e) => {
            if (window.isNavigatingAway) return;
            const cropModal = document.getElementById('cropModal');
            const isCrop = cropModal && cropModal.style.display !== 'none';
            const scannerModal = document.getElementById('scannerModal');
            const isScan = scannerModal && scannerModal.style.display !== 'none';
            if (isFormDirty() || isCrop || isScan) {
                e.preventDefault();
                e.returnValue = '';
                return '';
            }
        });

        document.querySelectorAll('a[href]').forEach(link => {
            link.addEventListener('click', async (e) => {
                const href = link.getAttribute('href');
                if (!href || href.startsWith('#') || href.startsWith('javascript:')) return;
                if (link.target === '_blank') return;
                if (window.isNavigatingAway) return;

                const cropModal = document.getElementById('cropModal');
                const isCrop = cropModal && cropModal.style.display !== 'none';
                const scannerModal = document.getElementById('scannerModal');
                const isScan = scannerModal && scannerModal.style.display !== 'none';

                if (isFormDirty() || isCrop || isScan) {
                    e.preventDefault();
                    e.stopPropagation();
                    let msg = 'You have unsubmitted papers in your form. Are you sure you want to leave this page?';
                    const count = window.PyqDocScanner ? window.PyqDocScanner.getPageCount() : 0;
                    if (count > 0) {
                        msg = `You have ${count} scanned page(s) and unsaved details. Discard and leave this page?`;
                    } else if (isCrop) {
                        msg = 'You are currently cropping a photo. Discard and leave this page?';
                    }

                    const leave = await askConfirm({
                        title: 'Leave upload page?',
                        message: msg,
                        stayText: 'Stay Here',
                        discardText: 'Discard & Leave'
                    });
                    if (leave) {
                        window.isNavigatingAway = true;
                        window.location.href = link.href;
                    }
                }
            });
        });
    })();
})();

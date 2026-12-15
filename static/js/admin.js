// ===== NAVIGATION =====
const pageTitles = {
    dashboard:   ['Dashboard',         'Overview of your portal activity'],
    departments: ['Departments',       'Manage academic departments'],
    subjects:    ['Subjects',          'Manage academic subjects'],
    papers:      ['Question Papers',   'View and manage uploaded papers'],
    pending:     ['Pending Reviews',   'Approve or reject user-submitted papers'],
    users:       ['Registered Users',  'View all registered users and account activity'],
};

const VALID_SECTIONS = new Set(['dashboard', 'departments', 'subjects', 'papers', 'pending', 'users']);
const _SECTION_TTL_MS = 60 * 1000;
const _sectionCache = {
    dashboard:   { loadedAt: 0, dirty: true },
    departments: { loadedAt: 0, dirty: true },
    subjects:    { loadedAt: 0, dirty: true },
    papers:      { loadedAt: 0, dirty: true },
    pending:     { loadedAt: 0, dirty: true },
    users:       { loadedAt: 0, dirty: true },
};

function markSectionDirty(...names) {
    names.forEach(n => { if (_sectionCache[n]) _sectionCache[n].dirty = true; });
}

function isSectionFresh(name) {
    const c = _sectionCache[name];
    return !!(c && !c.dirty && c.loadedAt > 0 && (Date.now() - c.loadedAt) < _SECTION_TTL_MS);
}

function markSectionLoaded(name) {
    if (_sectionCache[name]) {
        _sectionCache[name].loadedAt = Date.now();
        _sectionCache[name].dirty = false;
    }
}

function showSection(name, pushState = false) {
    if (!VALID_SECTIONS.has(name)) name = 'dashboard';

    document.querySelectorAll('.section').forEach(s => s.classList.remove('active'));
    document.querySelectorAll('.nav-link').forEach(l => l.classList.remove('active'));

    const sectionEl = document.getElementById('section-' + name);
    if (sectionEl) sectionEl.classList.add('active');

    document.querySelectorAll('.nav-link[data-section]').forEach(l => {
        if (l.dataset.section === name) l.classList.add('active');
    });

    const [title, sub] = pageTitles[name] || [name, ''];
    document.getElementById('pageTitle').textContent = title;
    document.getElementById('pageSubtitle').textContent = sub;
    closeSidebar();

    // Update URL hash without triggering hashchange again
    if (location.hash !== '#' + name) {
        history.pushState(null, '', '#' + name);
    }

    if (name === 'dashboard')   loadStats();
    if (name === 'departments') loadDepartments();
    if (name === 'subjects')    loadSubjects();
    if (name === 'papers')      loadPapers();
    if (name === 'pending')     { loadPending(); loadPendingSubjects(); }
    if (name === 'users')       loadUsers();

    requestAnimationFrame(() => refreshAllSegSliders(false));
}

function updateSegSlider(container, animate = true) {
    if (!container) return;
    const activeBtn = container.querySelector('.seg-tab.active');
    if (!activeBtn) return;
    let slider = container.querySelector('.seg-slider');
    if (!slider) {
        slider = document.createElement('span');
        slider.className = 'seg-slider';
        slider.setAttribute('aria-hidden', 'true');
        container.prepend(slider);
        container.classList.add('has-slider');
        animate = false;
    }
    const left = activeBtn.offsetLeft;
    const width = activeBtn.offsetWidth;
    if (width <= 0) return;
    if (!animate) {
        const prev = slider.style.transition;
        slider.style.transition = 'none';
        slider.style.width = width + 'px';
        slider.style.transform = `translateX(${left}px)`;
        slider.offsetHeight; // force reflow
        slider.style.transition = prev || '';
    } else {
        slider.style.width = width + 'px';
        slider.style.transform = `translateX(${left}px)`;
    }
}

function refreshAllSegSliders(animate = false) {
    document.querySelectorAll('.seg-tabs').forEach(c => updateSegSlider(c, animate));
}
window.addEventListener('resize', () => refreshAllSegSliders(false));

function navigateTo(name) {
    showSection(name);
}

// ===== DEPARTMENTS MANAGEMENT =====
async function loadDepartments(force = false) {
    if (!force && isSectionFresh('departments')) return;
    const tbody = document.getElementById('departmentsTableBody');
    if (!tbody) return;
    try {
        const res = await fetch('/admin/api/departments');
        if (!res.ok) throw new Error('Failed to load departments');
        const depts = await res.json();
        markSectionLoaded('departments');

        const badge = document.getElementById('departmentCountBadge');
        if (badge) {
            badge.textContent = depts.length + ' total';
            badge.style.display = 'inline-flex';
        }

        if (!depts || depts.length === 0) {
            tbody.innerHTML = '<tr><td colspan="8" style="text-align:center;padding:2rem;color:var(--text-secondary)">No departments found.</td></tr>';
            return;
        }

        tbody.innerHTML = depts.map(d => `
            <tr>
                <td>
                    <span style="display:inline-flex;align-items:center;font-weight:600;padding:0.25rem 0.65rem 0.25rem 0.55rem;border-radius:7px;background:#f8fafc;border:1px solid #e2e8f0;border-left:3.5px solid ${escAttr(d.folder_color || '#3b82f6')};color:var(--text-primary);">${escHtml(d.name)}</span>
                </td>
                <td><code style="font-size:.8125rem;background:var(--bg-secondary);padding:.2rem .4rem;border-radius:4px;">${escHtml(d.slug)}</code></td>
                <td><strong>${escHtml(d.code || d.name)}</strong></td>
                <td>
                    <span class="clean-label">${d.stream === '5year' ? '5 Year' : 'FYUGP'}</span>
                </td>
                <td style="font-size:.875rem;color:var(--text-secondary);">${escHtml(d.description || '—')}</td>
                <td><span class="clean-label-muted">${d.paper_count || 0} papers</span></td>
                <td>
                    ${d.is_active !== false
                        ? '<span class="clean-label"><svg class="clean-tick-icon" viewBox="0 0 24 24" fill="none"><polyline points="20 6 9 17 4 12"/></svg>Active</span>'
                        : '<span class="clean-label-muted">Inactive</span>'}
                </td>
                <td>
                    <div class="td-actions">
                        <button class="btn-icon edit" title="Edit Department" onclick="openEditDepartmentModal(${JSON.stringify(d).replace(/"/g, '&quot;')})">
                            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>
                        </button>
                        <button class="btn-icon delete" title="Delete Department" data-dept-id="${d.id}" data-dept-name="${escAttr(d.name || '')}" onclick="confirmDeleteDepartment(Number(this.dataset.deptId), this.dataset.deptName)">
                            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor"><polyline points="3,6 5,6 21,6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6"/><path d="M14 11v6"/><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/></svg>
                        </button>
                    </div>
                </td>
            </tr>
        `).join('');
    } catch (err) {
        tbody.innerHTML = `<tr><td colspan="8" style="text-align:center;color:var(--accent-red);padding:2rem;">Error: ${escHtml(err.message)}</td></tr>`;
    }
}

function openAddDepartmentModal() {
    document.getElementById('deptModalTitle').textContent = 'Add New Department';
    document.getElementById('deptFormId').value = '';
    document.getElementById('deptFormName').value = '';
    document.getElementById('deptFormSlug').value = '';
    document.getElementById('deptFormSlug').readOnly = false;
    document.getElementById('deptFormCode').value = '';
    document.getElementById('deptFormStream').value = 'FYUGP';
    document.getElementById('deptFormDesc').value = '';
    const colorEl = document.getElementById('deptFormColor');
    if (colorEl) colorEl.value = '#3b82f6';
    document.getElementById('deptFormActive').checked = true;
    openModal('modalDepartment');
}

function openEditDepartmentModal(d) {
    document.getElementById('deptModalTitle').textContent = 'Edit Department: ' + d.name;
    document.getElementById('deptFormId').value = d.id || '';
    document.getElementById('deptFormName').value = d.name || '';
    document.getElementById('deptFormSlug').value = d.slug || '';
    document.getElementById('deptFormSlug').readOnly = true;
    document.getElementById('deptFormCode').value = d.code || '';
    document.getElementById('deptFormStream').value = d.stream || 'FYUGP';
    document.getElementById('deptFormDesc').value = d.description || '';
    const colorEl = document.getElementById('deptFormColor');
    if (colorEl) colorEl.value = d.folder_color || '#3b82f6';
    document.getElementById('deptFormActive').checked = d.is_active !== false;
    openModal('modalDepartment');
}

async function submitDepartment(e) {
    e.preventDefault();
    const deptId = document.getElementById('deptFormId').value;
    const csrfToken = getCsrf();
    const data = {
        csrf_token: csrfToken,
        id: deptId ? parseInt(deptId) : null,
        name: document.getElementById('deptFormName').value.trim(),
        slug: document.getElementById('deptFormSlug').value.trim().toLowerCase(),
        code: document.getElementById('deptFormCode').value.trim(),
        stream: document.getElementById('deptFormStream').value,
        description: document.getElementById('deptFormDesc').value.trim(),
        folder_color: document.getElementById('deptFormColor')?.value || '',
        is_active: document.getElementById('deptFormActive').checked
    };

    try {
        const res = await fetch('/admin/api/departments', {
            method: 'POST',
            headers: { 
                'Content-Type': 'application/json',
                'X-CSRFToken': csrfToken,
                'X-CSRF-Token': csrfToken
            },
            body: JSON.stringify(data)
        });
        const result = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(result.error || 'Failed to save department');

        toast(result.message || 'Department saved successfully!');
        closeModal('modalDepartment');
        markSectionDirty('departments', 'dashboard');
        loadDepartments(true);
        refreshDepartmentDropdowns();
    } catch (err) {
        alert(err.message);
    }
}

let _cancelPendingPinPrompt = null;
let _deleteUnlockedUntil = Number(document.getElementById('modalConfirmDelete')?.dataset.deleteUnlockedUntil || 0);
let _pinInputKeyHandler = null;

function isDeletePinUnlockedClient() {
    return _deleteUnlockedUntil > (Math.floor(Date.now() / 1000) + 5);
}

function resetConfirmDeletePinState() {
    if (typeof _cancelPendingPinPrompt === 'function') {
        const cb = _cancelPendingPinPrompt;
        _cancelPendingPinPrompt = null;
        cb();
    }
    const pinWrap = document.getElementById('confirmDeletePinWrap');
    const input = document.getElementById('deletePinInput');
    const errEl = document.getElementById('deletePinError');
    if (input && _pinInputKeyHandler) {
        input.removeEventListener('keydown', _pinInputKeyHandler);
        _pinInputKeyHandler = null;
    }
    if (pinWrap) pinWrap.style.display = 'none';
    if (input) input.value = '';
    if (errEl) { errEl.textContent = ''; errEl.style.display = 'none'; }
}

async function verifyAdminDeletePinValue(pin) {
    const res = await fetch('/admin/api/verify-delete-pin', {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            'X-CSRFToken': getCsrf()
        },
        body: JSON.stringify({ pin })
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok && data.verified) {
        _deleteUnlockedUntil = Number(data.unlocked_until) || (Math.floor(Date.now() / 1000) + 900);
        return { ok: true, data };
    }
    return { ok: false, error: data.error || 'Incorrect security PIN.' };
}

function prepareDeleteConfirmModal({ title, body, onDelete }) {
    const btn = document.getElementById('confirmDeleteBtn');
    const pinWrap = document.getElementById('confirmDeletePinWrap');
    const input = document.getElementById('deletePinInput');
    const errEl = document.getElementById('deletePinError');
    openModal('modalConfirmDelete');

    document.getElementById('deleteModalTitle').textContent = title;
    document.getElementById('deleteModalBody').textContent = body;
    btn.className = 'btn btn-danger';
    btn.disabled = false;

    const needsPin = !isDeletePinUnlockedClient();
    if (needsPin && pinWrap && input) {
        pinWrap.style.display = 'block';
        btn.textContent = 'Verify & Delete';
        setTimeout(() => input.focus(), 60);
    } else {
        if (pinWrap) pinWrap.style.display = 'none';
        btn.textContent = 'Yes, Delete';
    }

    const executeAction = async () => {
        if (btn.disabled) return;
        const pinNeededNow = pinWrap && pinWrap.style.display !== 'none';
        if (pinNeededNow && input) {
            const pin = input.value.trim();
            input.value = '';
            if (!pin) {
                if (errEl) { errEl.textContent = 'Please enter your security PIN.'; errEl.style.display = 'block'; }
                input.focus();
                return;
            }
            if (errEl) { errEl.textContent = ''; errEl.style.display = 'none'; }
            btn.disabled = true;
            btn.textContent = 'Verifying…';
            try {
                const v = await verifyAdminDeletePinValue(pin);
                if (!v.ok) {
                    if (errEl) { errEl.textContent = v.error; errEl.style.display = 'block'; }
                    btn.disabled = false;
                    btn.textContent = 'Verify & Delete';
                    input.focus();
                    return;
                }
                pinWrap.style.display = 'none';
            } catch (_) {
                if (errEl) { errEl.textContent = 'Network error. Please try again.'; errEl.style.display = 'block'; }
                btn.disabled = false;
                btn.textContent = 'Verify & Delete';
                return;
            }
        }

        btn.disabled = true;
        btn.textContent = 'Deleting…';
        try {
            await onDelete();
        } finally {
            btn.disabled = false;
            btn.textContent = (pinWrap && pinWrap.style.display !== 'none') ? 'Verify & Delete' : 'Yes, Delete';
        }
    };

    if (needsPin && input) {
        _pinInputKeyHandler = (e) => {
            if (e.key === 'Enter') {
                e.preventDefault();
                executeAction();
            }
        };
        input.addEventListener('keydown', _pinInputKeyHandler);
    }
    btn.onclick = executeAction;
}

function promptAdminDeletePin() {
    const modal = document.getElementById('modalConfirmDelete');
    const pinWrap = document.getElementById('confirmDeletePinWrap');
    const input = document.getElementById('deletePinInput');
    const errEl = document.getElementById('deletePinError');
    const btn = document.getElementById('confirmDeleteBtn');
    if (!modal || !pinWrap || !input || !btn) {
        return Promise.resolve(false);
    }

    _deleteUnlockedUntil = 0;
    const prevOnClick = btn.onclick;
    pinWrap.style.display = 'block';
    input.value = '';
    if (errEl) { errEl.textContent = ''; errEl.style.display = 'none'; }
    btn.disabled = false;
    btn.textContent = 'Verify & Delete';
    modal.classList.add('open');
    setTimeout(() => input.focus(), 60);

    return new Promise((resolve) => {
        let settled = false;
        const finish = (ok) => {
            if (settled) return;
            settled = true;
            _cancelPendingPinPrompt = null;
            input.value = '';
            if (_pinInputKeyHandler) {
                input.removeEventListener('keydown', _pinInputKeyHandler);
                _pinInputKeyHandler = null;
            }
            btn.onclick = prevOnClick;
            if (ok) {
                pinWrap.style.display = 'none';
                if (errEl) { errEl.textContent = ''; errEl.style.display = 'none'; }
                btn.disabled = true;
                btn.textContent = 'Deleting…';
            }
            resolve(ok);
        };
        _cancelPendingPinPrompt = () => finish(false);

        const verifyAndContinue = async () => {
            if (btn.disabled) return;
            const pin = input.value.trim();
            input.value = '';
            if (!pin) {
                if (errEl) { errEl.textContent = 'Please enter your security PIN.'; errEl.style.display = 'block'; }
                input.focus();
                return;
            }
            if (errEl) { errEl.textContent = ''; errEl.style.display = 'none'; }
            btn.disabled = true;
            btn.textContent = 'Verifying…';
            try {
                const v = await verifyAdminDeletePinValue(pin);
                if (v.ok) {
                    finish(true);
                    return;
                }
                if (errEl) {
                    errEl.textContent = v.error;
                    errEl.style.display = 'block';
                }
                btn.disabled = false;
                btn.textContent = 'Verify & Delete';
                input.focus();
            } catch (_) {
                if (errEl) {
                    errEl.textContent = 'Network error. Please try again.';
                    errEl.style.display = 'block';
                }
                btn.disabled = false;
                btn.textContent = 'Verify & Delete';
            }
        };

        _pinInputKeyHandler = (e) => {
            if (e.key === 'Enter') {
                e.preventDefault();
                verifyAndContinue();
            }
        };
        input.addEventListener('keydown', _pinInputKeyHandler);
        btn.onclick = verifyAndContinue;
    });
}

async function adminDeleteRequest(url) {
    let res = await fetch(url, {
        method: 'DELETE',
        headers: { 'X-CSRFToken': getCsrf() }
    });
    let data = await res.json().catch(() => ({}));
    if (res.status === 403 && data && data.code === 'PIN_REQUIRED') {
        const unlocked = await promptAdminDeletePin();
        if (!unlocked) {
            return { cancelled: true, ok: false, data: {} };
        }
        res = await fetch(url, {
            method: 'DELETE',
            headers: { 'X-CSRFToken': getCsrf() }
        });
        data = await res.json().catch(() => ({}));
    }
    return { cancelled: false, ok: res.ok, status: res.status, data };
}

function confirmDeleteDepartment(id, name) {
    prepareDeleteConfirmModal({
        title: 'Delete Department',
        body: `Are you sure you want to delete department "${name}"? This cannot be undone.`,
        onDelete: async () => {
            try {
                const delRes = await adminDeleteRequest(`/admin/api/departments/${id}`);
                if (delRes.cancelled) return;
                if (!delRes.ok) throw new Error(delRes.data.error || 'Delete failed');
                toast(delRes.data.message || 'Department deleted');
                closeModal('modalConfirmDelete');
                markSectionDirty('departments', 'dashboard');
                loadDepartments(true);
                refreshDepartmentDropdowns();
            } catch (err) {
                toast(err.message, 'error');
            }
        }
    });
}

async function refreshDepartmentDropdowns() {
    try {
        const res = await fetch('/admin/api/departments');
        if (!res.ok) return;
        const depts = await res.json();
        const optionsHtml = depts.map(d => `<option value="${escHtml(d.name)}">${escHtml(d.name)}</option>`).join('');
        const modalOptsHtml = '<option value="">Select department</option><option value="General">General / Common</option>' + optionsHtml;

        const bulkDept = document.getElementById('bulkSubjectDept');
        if (bulkDept) bulkDept.innerHTML = modalOptsHtml;

        const editDept = document.getElementById('editSubjectDepartment');
        if (editDept) editDept.innerHTML = modalOptsHtml;

        const approveReqDept = document.getElementById('approveReqSubjectDept');
        if (approveReqDept) approveReqDept.innerHTML = '<option value="General">General / Common</option>' + optionsHtml;

        const filterDept = document.getElementById('filterSubjectDept');
        if (filterDept) {
            const val = filterDept.value;
            filterDept.innerHTML = '<option value="">All Departments</option><option value="General">General / Common</option>' + optionsHtml;
            filterDept.value = val;
        }
        const filterPaperDept = document.getElementById('filterPaperDept');
        if (filterPaperDept) {
            const val = filterPaperDept.value;
            filterPaperDept.innerHTML = '<option value="">All Departments</option><option value="General">General / Common</option>' + optionsHtml;
            filterPaperDept.value = val;
        }
    } catch (e) {}
}

// ===== SIDEBAR MOBILE =====
function openSidebar() {
    document.getElementById('sidebar').classList.add('open');
    document.getElementById('sidebarOverlay').classList.add('open');
}
function closeSidebar() {
    document.getElementById('sidebar').classList.remove('open');
    document.getElementById('sidebarOverlay').classList.remove('open');
}

// ===== MODAL =====
function openModal(id)  {
    if (id === 'modalConfirmDelete') resetConfirmDeletePinState();
    document.getElementById(id).classList.add('open');
}
function closeModal(id) {
    if (id === 'modalConfirmDelete') resetConfirmDeletePinState();
    document.getElementById(id).classList.remove('open');
}
document.querySelectorAll('.modal-overlay').forEach(overlay => {
    overlay.addEventListener('click', e => {
        if (e.target === overlay) closeModal(overlay.id);
    });
});

// ===== TOAST =====
function toast(msg, type = 'success', duration = 3800) {
    const el = document.createElement('div');
    el.className = 'toast ' + type;
    let icon = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor"><polyline points="20,6 9,17 4,12"/></svg>';
    if (type === 'error') {
        icon = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>';
    } else if (type === 'info') {
        icon = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" style="animation:spin 1s linear infinite;"><circle cx="12" cy="12" r="10" stroke-opacity="0.25"/><path d="M12 2a10 10 0 0 1 10 10"/></svg>';
    }
    el.innerHTML = `<span class="toast-icon">${icon}</span><span class="toast-msg">${escHtml(msg)}</span>`;
    document.getElementById('toast-container').appendChild(el);
    setTimeout(() => el.remove(), duration);
}

// ===== STATS =====
async function loadStats(force = false) {
    if (!force && isSectionFresh('dashboard')) return;
    try {
        const statsRes = await fetch('/admin/api/stats');
        if (!statsRes.ok) return;
        const d = await statsRes.json();
        markSectionLoaded('dashboard');
        document.getElementById('stat-subjects').textContent = d.total_subjects ?? 0;
        document.getElementById('stat-papers').textContent   = d.total_papers   ?? 0;
        document.getElementById('stat-ai').textContent       = d.papers_with_ai ?? 0;
        document.getElementById('stat-users').textContent    = d.total_users    ?? 0;
        updatePapersBadge(d.total_papers ?? 0);
        updateUsersBadge(d.total_users ?? 0);

        const count = d.pending_count ?? 0;
        document.getElementById('stat-pending').textContent = count;
        updatePendingBadge(count);
    } catch (e) {
        console.error(e);
    }
}

function updatePendingBadge(count) {
    const badge = document.getElementById('pendingNavBadge');
    const cardBadge = document.getElementById('pendingCountBadge');
    if (count > 0) {
        badge.textContent = count;
        badge.classList.add('visible');
        if (cardBadge) { cardBadge.textContent = count + ' pending'; cardBadge.style.display = ''; }
    } else {
        badge.classList.remove('visible');
        if (cardBadge) cardBadge.style.display = 'none';
    }
}

function updatePapersBadge(count) {
    const badge = document.getElementById('papersNavBadge');
    if (badge) {
        badge.textContent = count;
        if (count > 0) badge.classList.add('visible');
        else badge.classList.remove('visible');
    }
}

function updateUsersBadge(count) {
    const badge = document.getElementById('usersNavBadge');
    const cardBadge = document.getElementById('usersCountBadge');
    if (badge) {
        badge.textContent = count;
        if (count > 0) badge.classList.add('visible');
        else badge.classList.remove('visible');
    }
    if (cardBadge) {
        if (count > 0) {
            cardBadge.textContent = count + ' registered';
            cardBadge.style.display = '';
        } else {
            cardBadge.style.display = 'none';
        }
    }
}

// ===== SUBJECTS =====
let _allSubjects = [];   // cached full list

async function loadSubjects(force = false) {
    if (!force && isSectionFresh('subjects')) return;
    const tbody = document.getElementById('subjectsTableBody');
    if (tbody.children.length === 0) {
        tbody.innerHTML = '<tr><td colspan="6" style="text-align:center;padding:2rem;color:var(--text-secondary)">Loading…</td></tr>';
    }
    try {
        const r = await fetch('/admin/api/subjects');
        _allSubjects = await r.json();
        markSectionLoaded('subjects');
        applySubjectFilters();   // render with current filter state
    } catch (e) {
        tbody.innerHTML = '<tr><td colspan="6" style="text-align:center;color:var(--accent-red);padding:2rem">Failed to load subjects.</td></tr>';
    }
}

function renderSubjectsTable(subjects) {
    const tbody = document.getElementById('subjectsTableBody');
    const badge = document.getElementById('subjectCountBadge');

    // Update count badge
    if (badge) {
        badge.textContent = `${subjects.length} shown`;
        badge.style.display = subjects.length !== _allSubjects.length ? '' : 'none';
    }

    if (!subjects.length) {
        const hasFilter = document.getElementById('filterSubjectCourseType').value ||
                          document.getElementById('filterSubjectDept').value ||
                          document.getElementById('filterSubjectSem').value  ||
                          document.getElementById('filterSubjectName').value.trim();
        tbody.innerHTML = `<tr><td colspan="6"><div class="empty-state">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.35-4.35"/></svg>
            <h3>${hasFilter ? 'No subjects match your filters' : 'No subjects yet'}</h3>
            <p>${hasFilter ? 'Try clearing the filters.' : 'Click "Add Subject" to get started.'}</p>
        </div></td></tr>`;
        return;
    }

    tbody.innerHTML = subjects.map(s => {
        const ct = (s.course_type || 'CORE').toUpperCase();
        const ctLabel = `<span class="clean-label">${escHtml(ct)}</span>`;

        const deptDisplay = s.department === 'General'
            ? '<span class="clean-label-muted">General / Common</span>'
            : (s.department ? `<span class="clean-label">${escHtml(s.department)}</span>` : '<span class="clean-label-muted">—</span>');

        return `
        <tr>
            <td style="font-weight:600">${escHtml(s.subject_name)}</td>
            <td>${ctLabel}</td>
            <td>${deptDisplay}</td>
            <td>${s.semester ? `<span class="clean-label-muted">Sem ${s.semester}</span>` : '<span class="clean-label-muted">—</span>'}</td>
            <td><span class="clean-label-muted">${s.paper_count ?? 0} papers</span></td>
            <td>
                <div class="td-actions">
                    <button class="btn-icon edit" title="Edit" data-id="${s.subject_id}" data-name="${escAttr(s.subject_name)}" data-sem="${s.semester || ''}" data-dept="${escAttr(s.department || '')}" data-ct="${escAttr(ct)}" onclick="openEditSubjectModal(Number(this.dataset.id), this.dataset.name, this.dataset.sem ? Number(this.dataset.sem) : null, this.dataset.dept, this.dataset.ct)">
                        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>
                    </button>
                    <button class="btn-icon delete" title="Delete" data-id="${s.subject_id}" data-name="${escAttr(s.subject_name)}" onclick="openDeleteSubjectModal(Number(this.dataset.id), this.dataset.name)">
                        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor"><polyline points="3,6 5,6 21,6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6"/><path d="M14 11v6"/></svg>
                    </button>
                </div>
            </td>
        </tr>`;
    }).join('');
}

function applySubjectFilters() {
    const ctFilter = document.getElementById('filterSubjectCourseType') ? document.getElementById('filterSubjectCourseType').value : '';
    const dept    = document.getElementById('filterSubjectDept').value;
    const sem     = document.getElementById('filterSubjectSem').value;
    const nameQ   = document.getElementById('filterSubjectName').value.trim().toLowerCase();
    const clearBtn = document.getElementById('clearSubjectFiltersBtn');

    const isFiltered = !!(ctFilter || dept || sem || nameQ);
    if (clearBtn) {
        clearBtn.disabled = !isFiltered;
        clearBtn.classList.toggle('is-active', isFiltered);
    }

    const filtered = _allSubjects.filter(s => {
        if (ctFilter && (s.course_type || 'CORE').toUpperCase() !== ctFilter) return false;
        if (dept && s.department !== dept) return false;
        if (sem  && String(s.semester || '') !== sem) return false;
        if (nameQ && !s.subject_name.toLowerCase().includes(nameQ)) return false;
        return true;
    });

    renderSubjectsTable(filtered);
}

function setSubjectCourseTypeTab(btn) {
    const val = btn.dataset.courseType || '';
    const hidden = document.getElementById('filterSubjectCourseType');
    if (hidden) hidden.value = val;
    document.querySelectorAll('#subjectCourseTypeTabs .seg-tab').forEach(t => t.classList.remove('active'));
    btn.classList.add('active');
    updateSegSlider(document.getElementById('subjectCourseTypeTabs'), true);
    applySubjectFilters();
}

function clearSubjectFilters() {
    const ct = document.getElementById('filterSubjectCourseType')?.value || '';
    const dept = document.getElementById('filterSubjectDept')?.value || '';
    const sem = document.getElementById('filterSubjectSem')?.value || '';
    const nameQ = document.getElementById('filterSubjectName')?.value.trim() || '';
    if (!ct && !dept && !sem && !nameQ) return;
    if (document.getElementById('filterSubjectCourseType')) document.getElementById('filterSubjectCourseType').value = '';
    document.querySelectorAll('#subjectCourseTypeTabs .seg-tab').forEach(t => {
        t.classList.toggle('active', (t.dataset.courseType || '') === '');
    });
    updateSegSlider(document.getElementById('subjectCourseTypeTabs'), true);
    document.getElementById('filterSubjectDept').value = '';
    document.getElementById('filterSubjectSem').value  = '';
    document.getElementById('filterSubjectName').value = '';
    applySubjectFilters();
}


/* ── Bulk Add Subjects ── */
let bulkRowCount = 0;

function onBulkCourseTypeChange() {
    const ct = document.getElementById('bulkSubjectCourseType').value;
    const deptSel = document.getElementById('bulkSubjectDept');
    const semSel = document.getElementById('bulkSubjectSem');

    if (ct === 'AEC' || ct === 'MDC' || ct === 'VAC') {
        deptSel.value = 'General';
    } else if (deptSel.value === 'General') {
        deptSel.value = '';
    }

    const curSem = semSel.value;
    semSel.innerHTML = '<option value="">Select semester</option>';
    let allowedSems = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
    if (ct === 'AEC' || ct === 'MDC') allowedSems = [1, 2];
    else if (ct === 'VAC') allowedSems = [3, 4];

    allowedSems.forEach(i => {
        const opt = document.createElement('option');
        opt.value = i;
        opt.textContent = `Semester ${i}`;
        if (String(curSem) === String(i)) opt.selected = true;
        semSel.appendChild(opt);
    });
}

function onBulkDeptChange() {
    const dept = document.getElementById('bulkSubjectDept').value;
    const ctSel = document.getElementById('bulkSubjectCourseType');
    if (dept === 'General') {
        if (ctSel.value === 'CORE') ctSel.value = 'AEC';
    } else {
        ctSel.value = 'CORE';
    }
    onBulkCourseTypeChange();
}

function openAddSubjectModal() {
    document.getElementById('bulkSubjectRows').innerHTML = '';
    document.getElementById('addSubjectAlert').innerHTML = '';
    document.getElementById('addSubjectSubmitBtn').disabled = false;
    document.getElementById('addSubjectSubmitBtn').textContent = 'Save All Subjects';
    document.getElementById('bulkSubjectDept').value = '';
    document.getElementById('bulkSubjectCourseType').value = 'CORE';
    onBulkCourseTypeChange();
    bulkRowCount = 0;
    addBulkRow(); addBulkRow(); addBulkRow();
    openModal('modalAddSubject');
    setTimeout(() => {
        const first = document.querySelector('#bulkSubjectRows .bulk-row-input');
        if (first) first.focus();
    }, 80);
}

function addBulkRow(prefill = '') {
    bulkRowCount++;
    const id = `bulkRow_${bulkRowCount}`;
    const row = document.createElement('div');
    row.id = id;
    row.style.cssText = 'display:flex; align-items:center; gap:0.5rem;';
    row.innerHTML = `
        <span style="min-width:24px; text-align:right; font-size:0.78rem; color:#9CA3AF; font-weight:600;">${bulkRowCount}</span>
        <input type="text" class="form-control bulk-row-input"
               placeholder="Enter subject name"
               value="${prefill.replace(/"/g, '&quot;')}"
               style="flex:1; font-size:0.9rem;"
               onkeydown="handleBulkRowKey(event, '${id}')">
        <button type="button" onclick="removeBulkRow('${id}')"
                title="Remove"
                style="flex-shrink:0; display:flex; align-items:center; justify-content:center;
                       background:none; border:none; color:#9CA3AF; cursor:pointer;
                       width:28px; height:28px; border-radius:6px;
                       transition:color 0.15s, background 0.15s;"
                onmouseover="this.style.color='#EF4444'; this.style.background='#FEF2F2';"
                onmouseout="this.style.color='#9CA3AF'; this.style.background='none';">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5">
                <line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>
            </svg>
        </button>`;
    document.getElementById('bulkSubjectRows').appendChild(row);
    renumberBulkRows();
    return row.querySelector('input');
}

function removeBulkRow(id) {
    const el = document.getElementById(id);
    if (el) el.remove();
    renumberBulkRows();
}

function renumberBulkRows() {
    document.querySelectorAll('#bulkSubjectRows > div').forEach((row, i) => {
        const num = row.querySelector('span');
        if (num) num.textContent = i + 1;
    });
}

function handleBulkRowKey(e, currentId) {
    if (e.key === 'Enter') {
        e.preventDefault();
        const inp = addBulkRow();
        inp.focus();
    }
    if (e.key === 'Backspace' && e.target.value === '') {
        e.preventDefault();
        const rows = Array.from(document.querySelectorAll('#bulkSubjectRows > div'));
        const idx = rows.findIndex(r => r.id === currentId);
        removeBulkRow(currentId);
        if (idx > 0) {
            const prev = rows[idx - 1];
            if (prev) {
                const inp = prev.querySelector('input');
                if (inp) { inp.focus(); inp.setSelectionRange(inp.value.length, inp.value.length); }
            }
        }
    }
}

async function submitBulkSubjects() {
    const btn = document.getElementById('addSubjectSubmitBtn');
    const alertEl = document.getElementById('addSubjectAlert');
    alertEl.innerHTML = '';

    const department = document.getElementById('bulkSubjectDept').value;
    const course_type = document.getElementById('bulkSubjectCourseType').value;
    const semester   = document.getElementById('bulkSubjectSem').value || null;
    const names = Array.from(document.querySelectorAll('#bulkSubjectRows .bulk-row-input'))
                       .map(i => i.value.trim()).filter(Boolean);

    if (!names.length) {
        alertEl.innerHTML = alertHtml('error', 'Enter at least one subject name.');
        return;
    }

    if (!department) {
        alertEl.innerHTML = alertHtml('error', 'Please select a department.');
        return;
    }
    if (!semester) {
        alertEl.innerHTML = alertHtml('error', 'Please select a semester.');
        return;
    }

    btn.disabled = true;
    btn.textContent = `Saving ${names.length} subject${names.length > 1 ? 's' : ''}…`;

    try {
        const r = await fetch('/admin/api/subjects/bulk', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'X-CSRFToken': getCsrf() },
            body: JSON.stringify({ subject_names: names, department, semester, course_type })
        });
        const data = await r.json();
        if (!r.ok) throw new Error(data.error || 'Failed');

        const results = data.results || [];
        const ok   = results.filter(x => x.ok);
        const fail = results.filter(x => !x.ok);

        if (fail.length === 0) {
            toast(`✅ ${ok.length} subject${ok.length > 1 ? 's' : ''} added successfully!`);
            closeModal('modalAddSubject');
            markSectionDirty('subjects', 'dashboard');
            loadSubjects(true);
        } else {
            let html = `<div style="margin-bottom:0.5rem;">
                <strong style="color:#059669;">✅ ${ok.length} saved</strong>
                ${fail.length ? `&nbsp;·&nbsp;<strong style="color:#EF4444;">❌ ${fail.length} failed</strong>` : ''}
            </div>`;
            if (fail.length) {
                html += `<div style="font-size:0.82rem; color:#6B7280;">Failed: ${fail.map(f => `<em>${escHtml(f.subject_name)}</em>`).join(', ')}</div>`;
            }
            alertEl.innerHTML = `<div style="background:#F0FDF4; border:1px solid #BBF7D0; border-radius:8px; padding:0.75rem 1rem; margin-bottom:1rem;">${html}</div>`;
            markSectionDirty('subjects', 'dashboard');
            loadSubjects(true);
        }
    } catch (err) {
        alertEl.innerHTML = alertHtml('error', err.message);
    }
    btn.disabled = false;
    btn.textContent = 'Save All Subjects';
}


function onEditCourseTypeChange() {
    const ct = document.getElementById('editSubjectCourseType').value;
    const deptSel = document.getElementById('editSubjectDepartment');
    const semSel = document.getElementById('editSubjectSemester');

    if (ct === 'AEC' || ct === 'MDC' || ct === 'VAC') {
        deptSel.value = 'General';
        deptSel.disabled = true;
    } else {
        deptSel.disabled = false;
        if (deptSel.value === 'General') deptSel.value = '';
    }

    const curSem = semSel.value;
    semSel.innerHTML = '<option value="">Select semester</option>';
    let allowedSems = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
    if (ct === 'AEC' || ct === 'MDC') allowedSems = [1, 2];
    else if (ct === 'VAC') allowedSems = [3, 4];

    allowedSems.forEach(i => {
        const opt = document.createElement('option');
        opt.value = i;
        opt.textContent = `Semester ${i}`;
        if (String(curSem) === String(i)) opt.selected = true;
        semSel.appendChild(opt);
    });
}

function openEditSubjectModal(id, name, semester, department, course_type) {
    document.getElementById('editSubjectId').value = id;
    document.getElementById('editSubjectName').value = name;
    document.getElementById('editSubjectCourseType').value = course_type || 'CORE';
    document.getElementById('editSubjectDepartment').value = department || '';
    onEditCourseTypeChange();
    document.getElementById('editSubjectSemester').value = semester || '';
    document.getElementById('editSubjectAlert').innerHTML = '';
    openModal('modalEditSubject');
}

async function submitEditSubject(e) {
    e.preventDefault();
    const btn = document.getElementById('editSubjectSubmitBtn');
    const data = Object.fromEntries(new FormData(e.target));
    const id = data.subject_id;
    if (!data.semester) data.semester = null; else data.semester = parseInt(data.semester);
    delete data.subject_id;

    // If disabled, FormData might omit it, so ensure department is set
    if (!data.department || data.course_type !== 'CORE') {
        data.department = (data.course_type === 'CORE') ? document.getElementById('editSubjectDepartment').value : 'General';
    }

    const normName = String(data.subject_name || '').replace(/\s+/g, ' ').trim().toLowerCase();
    const normDept = String(data.department || '').trim().toLowerCase();
    const normCt = String(data.course_type || 'CORE').trim().toUpperCase();
    const numId = Number(id);
    const dupMatch = (_allSubjects || []).find(s =>
        Number(s.subject_id) !== numId &&
        String(s.subject_name || '').replace(/\s+/g, ' ').trim().toLowerCase() === normName &&
        Number(s.semester || 0) === Number(data.semester || 0) &&
        String(s.course_type || 'CORE').trim().toUpperCase() === normCt &&
        String(s.department || 'General').trim().toLowerCase() === normDept
    );
    if (dupMatch) {
        document.getElementById('editSubjectAlert').innerHTML = alertHtml('error', 'Another subject with the same name, semester, department, and course type already exists.');
        return;
    }
    document.getElementById('editSubjectAlert').innerHTML = '';

    btn.disabled = true; btn.textContent = 'Updating…';
    try {
        const r = await fetch(`/admin/api/subjects/${id}`, {
            method: 'PUT',
            headers: {'Content-Type':'application/json','X-CSRFToken': getCsrf()},
            body: JSON.stringify(data)
        });
        const result = await r.json();
        if (!r.ok) throw new Error(result.error || 'Failed');
        toast('Subject updated!');
        closeModal('modalEditSubject');
        markSectionDirty('subjects', 'dashboard', 'papers');
        loadSubjects(true);
    } catch (err) {
        document.getElementById('editSubjectAlert').innerHTML = alertHtml('error', err.message);
    }
    btn.disabled = false; btn.textContent = 'Update Subject';
}

function openDeleteSubjectModal(id, name) {
    prepareDeleteConfirmModal({
        title: 'Delete Subject',
        body: `Delete "${name}"? This cannot be undone.`,
        onDelete: () => deleteSubject(id),
    });
}

async function deleteSubject(id) {
    try {
        const delRes = await adminDeleteRequest(`/admin/api/subjects/${id}`);
        if (delRes.cancelled) return;
        if (!delRes.ok) { throw new Error(delRes.data.error || 'Failed'); }
        toast('Subject deleted.');
        closeModal('modalConfirmDelete');
        markSectionDirty('subjects', 'dashboard', 'papers');
        loadSubjects(true);
    } catch (err) {
        toast(err.message, 'error');
    }
}

// ===== PAPERS =====
let _allPapers = [];

async function loadPapers(silent = false, force = false) {
    if (!force && isSectionFresh('papers')) return;
    const tbody = document.getElementById('papersTableBody');
    if (!silent && tbody.children.length === 0) {
        tbody.innerHTML = '<tr><td colspan="8" style="text-align:center;padding:2rem;color:var(--text-secondary)">Loading…</td></tr>';
    }
    try {
        const r = await fetch('/admin/api/papers');
        _allPapers = await r.json();
        markSectionLoaded('papers');
        updatePapersBadge(_allPapers.length);
        applyPaperFilters();
    } catch (e) {
        tbody.innerHTML = '<tr><td colspan="8" style="text-align:center;color:var(--accent-red);padding:2rem">Failed to load papers.</td></tr>';
    }
}

function setPaperCourseTypeTab(btn) {
    const val = btn.dataset.courseType || '';
    const hidden = document.getElementById('filterPaperCourseType');
    if (hidden) hidden.value = val;
    document.querySelectorAll('#paperCourseTypeTabs .seg-tab').forEach(t => t.classList.remove('active'));
    btn.classList.add('active');
    updateSegSlider(document.getElementById('paperCourseTypeTabs'), true);
    applyPaperFilters();
}

function clearPaperFilters() {
    const ct = document.getElementById('filterPaperCourseType')?.value || '';
    const dept = document.getElementById('filterPaperDept')?.value || '';
    const sem = document.getElementById('filterPaperSem')?.value || '';
    const exam = document.getElementById('filterPaperExam')?.value || '';
    const sort = document.getElementById('filterPaperSort')?.value || 'recent';
    const q = document.getElementById('filterPaperSearch')?.value.trim() || '';
    if (!ct && !dept && !sem && !exam && !q && sort === 'recent') return;
    if (document.getElementById('filterPaperCourseType')) document.getElementById('filterPaperCourseType').value = '';
    document.querySelectorAll('#paperCourseTypeTabs .seg-tab').forEach(t => {
        t.classList.toggle('active', (t.dataset.courseType || '') === '');
    });
    updateSegSlider(document.getElementById('paperCourseTypeTabs'), true);
    if (document.getElementById('filterPaperDept')) document.getElementById('filterPaperDept').value = '';
    if (document.getElementById('filterPaperSem')) document.getElementById('filterPaperSem').value = '';
    if (document.getElementById('filterPaperExam')) document.getElementById('filterPaperExam').value = '';
    if (document.getElementById('filterPaperSort')) document.getElementById('filterPaperSort').value = 'recent';
    if (document.getElementById('filterPaperSearch')) document.getElementById('filterPaperSearch').value = '';
    applyPaperFilters();
}

function applyPaperFilters() {
    const ct = (document.getElementById('filterPaperCourseType')?.value || '').toUpperCase();
    const dept = document.getElementById('filterPaperDept')?.value || '';
    const sem = document.getElementById('filterPaperSem')?.value || '';
    const exam = document.getElementById('filterPaperExam')?.value || '';
    const sort = document.getElementById('filterPaperSort')?.value || 'recent';
    const q = (document.getElementById('filterPaperSearch')?.value || '').trim().toLowerCase();
    const clearBtn = document.getElementById('clearPaperFiltersBtn');

    const isFiltered = !!(ct || dept || sem || exam || q || sort !== 'recent');
    if (clearBtn) {
        clearBtn.disabled = !isFiltered;
        clearBtn.classList.toggle('is-active', isFiltered);
    }

    const filtered = _allPapers.filter(p => {
        if (ct && (p.course_type || 'CORE').toUpperCase() !== ct) return false;
        if (dept && (p.department || 'General') !== dept) return false;
        if (sem && String(p.semester || '') !== sem) return false;
        if (exam && (p.exam_type || '') !== exam) return false;
        if (q && !(p.subject_name || '').toLowerCase().includes(q) && !String(p.year || '').includes(q)) return false;
        return true;
    });

    const getTime = (p) => {
        const ts = p.upload_date ? Date.parse(p.upload_date) : 0;
        return Number.isFinite(ts) ? ts : 0;
    };

    filtered.sort((a, b) => {
        if (sort === 'oldest') {
            return (getTime(a) - getTime(b)) || ((a.paper_id || 0) - (b.paper_id || 0));
        }
        if (sort === 'subject') {
            return (a.subject_name || '').localeCompare(b.subject_name || '') || ((b.year || 0) - (a.year || 0));
        }
        if (sort === 'year_desc') {
            return ((b.year || 0) - (a.year || 0)) || (getTime(b) - getTime(a));
        }
        return (getTime(b) - getTime(a)) || ((b.paper_id || 0) - (a.paper_id || 0));
    });

    renderPapersTable(filtered);
}

function renderPapersTable(papers) {
    const tbody = document.getElementById('papersTableBody');
    const badge = document.getElementById('paperCountBadge');
    if (badge) {
        badge.textContent = `${papers.length} shown`;
        badge.style.display = papers.length !== _allPapers.length ? '' : 'none';
    }

    if (!papers.length) {
        const hasFilter = document.getElementById('filterPaperCourseType')?.value ||
                          document.getElementById('filterPaperDept')?.value ||
                          document.getElementById('filterPaperSem')?.value ||
                          document.getElementById('filterPaperExam')?.value ||
                          document.getElementById('filterPaperSearch')?.value.trim();
        tbody.innerHTML = `<tr><td colspan="8"><div class="empty-state"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14,2 14,8 20,8"/></svg><h3>${hasFilter ? 'No papers match your filters' : 'No papers uploaded yet'}</h3><p>${hasFilter ? 'Try clearing the filters.' : 'Go to Upload page to add papers.'}</p></div></td></tr>`;
        return;
    }

    tbody.innerHTML = papers.map(p => `
        <tr>
            <td style="font-weight:600">${escHtml(p.subject_name || '—')}</td>
            <td>${p.semester ? `<span class="clean-label-muted">Sem ${p.semester}</span>` : '—'}</td>
            <td>${p.year || '—'}</td>
            <td>${p.exam_type ? `<span class="clean-label">${escHtml(p.exam_type)}</span>` : '—'}</td>
            <td><span class="clean-label-mono">${escHtml(p.file_size_formatted || '—')}</span></td>
            <td>${p.ai_analysis
                ? '<span class="ai-status-icon yes" title="AI analysis available"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg></span>'
                : '<span class="ai-status-icon no" title="Not analysed yet"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg></span>'}</td>
            <td style="color:var(--text-secondary);font-size:.875rem">${formatIST(p.upload_date, false)}</td>
            <td>
                <div class="td-actions">
                    ${p.file_url ? `<a href="${escAttr(p.file_url)}" target="_blank" class="btn-icon view" title="View PDF"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor"><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/><polyline points="15,3 21,3 21,9"/><line x1="10" y1="14" x2="21" y2="3"/></svg></a>` : ''}
                    <button class="btn-icon edit" title="Edit Paper" onclick="openEditPaperModal(${p.paper_id})">
                        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>
                    </button>
                    <button class="btn-icon delete" title="Delete" data-id="${p.paper_id}" data-name="${escAttr(p.subject_name || 'this paper')}" onclick="openDeletePaperModal(Number(this.dataset.id), this.dataset.name)">
                        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor"><polyline points="3,6 5,6 21,6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6"/><path d="M14 11v6"/></svg>
                    </button>
                </div>
            </td>
        </tr>`).join('');
}

async function openEditPaperModal(paperId) {
    const p = _allPapers.find(x => x.paper_id === paperId);
    if (!p) return;
    if (!_allSubjects || !_allSubjects.length) {
        try {
            const sr = await fetch('/admin/api/subjects');
            if (sr.ok) _allSubjects = await sr.json();
        } catch (e) {}
    }
    const subSel = document.getElementById('editPaperSubject');
    if (subSel) {
        subSel.innerHTML = '<option value="">Select subject</option>' + (_allSubjects || []).map(s =>
            `<option value="${s.subject_id}">${escHtml(s.subject_name)} (${escHtml(s.department || 'General')} · Sem ${s.semester})</option>`
        ).join('');
        subSel.value = String(p.subject_id || '');
    }
    document.getElementById('editPaperId').value = paperId;
    document.getElementById('editPaperYear').value = String(p.year || '');
    document.getElementById('editPaperExamType').value = p.exam_type || '';
    openModal('modalEditPaper');
}

async function submitEditPaper(e) {
    e.preventDefault();
    const paperId = document.getElementById('editPaperId').value;
    const btn = document.getElementById('editPaperSubmitBtn');
    const orig = btn.textContent;
    btn.disabled = true;
    btn.textContent = 'Updating…';
    try {
        const res = await fetch(`/admin/api/papers/${paperId}`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json', 'X-CSRFToken': getCsrf() },
            body: JSON.stringify({
                subject_id: parseInt(document.getElementById('editPaperSubject').value, 10),
                year: parseInt(document.getElementById('editPaperYear').value, 10),
                exam_type: document.getElementById('editPaperExamType').value,
            }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Failed to update paper');
        toast('Paper updated successfully.');
        closeModal('modalEditPaper');
        markSectionDirty('papers', 'dashboard', 'departments');
        loadPapers(false, true);
    } catch (err) {
        toast(err.message, 'error');
    } finally {
        btn.disabled = false;
        btn.textContent = orig;
    }
}

function openDeletePaperModal(id, subject) {
    prepareDeleteConfirmModal({
        title: 'Delete Paper',
        body: `Delete the paper for "${subject}"? This permanently removes the stored PDF file.`,
        onDelete: () => deletePaper(id),
    });
}

async function deletePaper(id) {
    try {
        const delRes = await adminDeleteRequest(`/admin/api/papers/${id}`);
        if (delRes.cancelled) return;
        if (!delRes.ok) { throw new Error(delRes.data.error || 'Failed'); }
        toast('Paper deleted.');
        closeModal('modalConfirmDelete');
        markSectionDirty('papers', 'dashboard', 'departments', 'subjects', 'users');
        loadPapers(false, true);
    } catch (err) {
        toast(err.message, 'error');
    }
}

function detectExamType(filename) {
    if (!filename) return '';
    const fn = filename.toLowerCase();
    if (fn.includes('ca-1') || fn.includes('ca1') || fn.includes('ca_1')) return 'CA-1';
    if (fn.includes('ca-2') || fn.includes('ca2') || fn.includes('ca_2')) return 'CA-2';
    if (fn.includes('ca-3') || fn.includes('ca3') || fn.includes('ca_3')) return 'CA-3';
    if (fn.includes('sem-final') || fn.includes('sem_final') || fn.includes('-sem') || fn.includes('_sem')) return 'SEM-Final';
    if (fn.includes('sea-i') || fn.includes('sea_i') || fn.includes('sea1') || fn.includes('sea-1')) return 'SEA I';
    if (fn.includes('sea-ii') || fn.includes('sea_ii') || fn.includes('sea2') || fn.includes('sea-2')) return 'SEA II';
    if (fn.includes('isa')) return 'ISA';
    return '';
}

// ===== PENDING REVIEWS =====
let _currentPendingMap = new Map();
let _activeApprovalSet = new Set();
let _settledApprovalIds = new Set();
let _postApprovalRefreshTimer = null;

function schedulePostApprovalRefresh() {
    markSectionDirty('dashboard', 'papers', 'departments', 'subjects', 'users');
    if (_postApprovalRefreshTimer) clearTimeout(_postApprovalRefreshTimer);
    _postApprovalRefreshTimer = setTimeout(() => {
        _postApprovalRefreshTimer = null;
        if (typeof loadStats === 'function') loadStats(true);
        const papersSection = document.getElementById('section-papers');
        if (papersSection && papersSection.classList.contains('active') && typeof loadPapers === 'function') {
            loadPapers(true, true);
        }
    }, 800);
}

function renderPendingEmptyState(tbody) {
    tbody.innerHTML = `<tr><td colspan="8"><div class="empty-state">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor"><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/><polyline points="22,4 12,14.01 9,11.01"/></svg>
        <h3>All caught up!</h3>
        <p>No pending submissions to review right now.</p>
    </div></td></tr>`;
}

function removePendingRowSmoothly(id) {
    _currentPendingMap.delete(id);
    const row = document.querySelector(`tr[data-pending-id="${id}"]`);
    if (row) row.remove();

    const remaining = _currentPendingMap.size;
    updatePendingBadge(remaining);
    const statPending = document.getElementById('stat-pending');
    if (statPending) statPending.textContent = remaining;

    if (remaining === 0) {
        const tbody = document.getElementById('pendingTableBody');
        if (tbody) renderPendingEmptyState(tbody);
    }
}

async function loadPending(silent = false, force = false) {
    if (!force && isSectionFresh('pending')) return;
    const tbody = document.getElementById('pendingTableBody');
    if (!silent && tbody.children.length === 0) {
        tbody.innerHTML = '<tr><td colspan="8" style="text-align:center;padding:2rem;color:var(--text-secondary)">Loading…</td></tr>';
    }
    try {
        const r = await fetch('/admin/api/pending');
        if (!r.ok) throw new Error('Failed to load');
        const items = await r.json();
        markSectionLoaded('pending');

        _currentPendingMap.clear();
        items.forEach(item => _currentPendingMap.set(item.id, item));

        updatePendingBadge(items.length);

        if (!items.length) {
            renderPendingEmptyState(tbody);
            return;
        }

        tbody.innerHTML = items.map(item => {
            const submittedAt = formatIST(item.submitted_at, true);
            const previewBtn = item.preview_url
                ? `<a href="${escAttr(item.preview_url)}" target="_blank" class="btn-icon view" title="Preview PDF">
                       <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="width:16px;height:16px;"><path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7Z"/><circle cx="12" cy="12" r="3"/></svg>
                   </a>`
                : '';
            const uploaderHtml = item.uploader_name
                ? `<div class="pending-meta" style="color:var(--text-primary);font-weight:500;display:flex;align-items:center;gap:0.35rem;margin-top:0.25rem;">
                       <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" style="color:var(--primary-blue);flex-shrink:0"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg>
                       <span>${escHtml(item.uploader_name)}</span>
                       ${item.uploader_email ? `<span style="color:var(--text-secondary);font-size:0.75rem;font-weight:400;">(${escHtml(item.uploader_email)})</span>` : ''}
                   </div>`
                : `<div class="pending-meta">By: ${escHtml(item.submitted_by_ip || 'Anonymous')}</div>`;

            let actionsHtml = '';
            if (item.status === 'processing' || _activeApprovalSet.has(item.id)) {
                actionsHtml = `<span class="badge badge-purple" style="font-size:0.75rem;padding:0.35rem 0.65rem;display:inline-flex;align-items:center;gap:0.35rem;">
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" style="width:12px;height:12px;animation:spin 1s linear infinite;"><circle cx="12" cy="12" r="10" stroke-opacity="0.25"/><path d="M12 2a10 10 0 0 1 10 10"/></svg>
                    Processing…
                </span>`;
                if (!_activeApprovalSet.has(item.id) && !_settledApprovalIds.has(item.id)) {
                    pollApprovalStatus(item.id, item.file_name);
                }
            } else {
                actionsHtml = `
                    ${previewBtn}
                    <button class="btn-icon approve" title="Approve & Publish"
                        data-id="${item.id}" data-name="${escAttr(item.file_name || '')}" data-exam="${escAttr(item.exam_type || '')}"
                        onclick="openApproveModal(Number(this.dataset.id), this.dataset.name, this.dataset.exam)">
                        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor"><polyline points="20,6 9,17 4,12"/></svg>
                    </button>
                    <button class="btn-icon delete" title="Reject & Delete"
                        data-id="${item.id}" data-name="${escAttr(item.file_name || '')}"
                        onclick="openRejectModal(Number(this.dataset.id), this.dataset.name)">
                        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
                    </button>
                `;
            }

            return `<tr data-pending-id="${item.id}">
                <td>
                    <div class="pending-file">${escHtml(item.file_name || '—')}</div>
                    ${uploaderHtml}
                </td>
                <td style="font-weight:600">${escHtml(item.subject_name || '—')}</td>
                <td>${item.semester ? `<span class="clean-label-muted">Sem ${item.semester}</span>` : '—'}</td>
                <td>${item.year || '—'}</td>
                <td>${item.exam_type ? `<span class="clean-label">${escHtml(item.exam_type)}</span>` : (detectExamType(item.file_name) ? `<span class="clean-label-muted" title="Inferred from filename">${escHtml(detectExamType(item.file_name))} (auto)</span>` : '<span class="clean-label-muted">—</span>')}</td>
                <td><span class="clean-label-mono">${escHtml(item.formatted_file_size || '—')}</span></td>
                <td style="color:var(--text-secondary);font-size:.875rem">${submittedAt}</td>
                <td>
                    <div class="td-actions">
                        ${actionsHtml}
                    </div>
                </td>
            </tr>`;
        }).join('');
    } catch (e) {
        if (!silent) {
            tbody.innerHTML = '<tr><td colspan="8" style="text-align:center;color:var(--accent-red);padding:2rem">Failed to load pending submissions.</td></tr>';
        }
    }
}

function openApproveModal(id, filename, currentExamType) {
    document.getElementById('approveModalBody').textContent =
        `Approve "${filename || 'this paper'}"? It will be published to the portal in the background.`;
    const examSelect = document.getElementById('approveExamType');
    if (examSelect) {
        const detected = currentExamType || detectExamType(filename);
        examSelect.value = detected || '';
    }
    document.getElementById('confirmApproveBtn').onclick = () => approvePending(id);
    openModal('modalConfirmApprove');
}

const _inFlightPendingActions = new Set();

async function approvePending(id) {
    if (_inFlightPendingActions.has(id) || _activeApprovalSet.has(id) || _settledApprovalIds.has(id)) {
        closeModal('modalConfirmApprove');
        return;
    }
    _inFlightPendingActions.add(id);

    const examSelect = document.getElementById('approveExamType');
    const selectedExam = examSelect ? examSelect.value.trim() : '';
    const pendingItem = _currentPendingMap.get(id);
    const fileName = pendingItem ? pendingItem.file_name : 'Paper';

    // Immediately close modal so the admin is never kept waiting
    closeModal('modalConfirmApprove');

    // Optimistically update the table row to show spinner badge
    const row = document.querySelector(`tr[data-pending-id="${id}"]`);
    if (row) {
        const tdActions = row.querySelector('.td-actions');
        if (tdActions) {
            tdActions.innerHTML = `<span class="badge badge-purple" style="font-size:0.75rem;padding:0.35rem 0.65rem;display:inline-flex;align-items:center;gap:0.35rem;">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" style="width:12px;height:12px;animation:spin 1s linear infinite;"><circle cx="12" cy="12" r="10" stroke-opacity="0.25"/><path d="M12 2a10 10 0 0 1 10 10"/></svg>
                Processing…
            </span>`;
        }
    }

    try {
        const r = await fetch(`/admin/api/pending/${id}/approve`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'X-CSRFToken': getCsrf()
            },
            body: JSON.stringify({ exam_type: selectedExam })
        });
        const d = await r.json();
        if (!r.ok) throw new Error(d.error || 'Failed to trigger approval');

        if (d.status === 'approved') {
            _settledApprovalIds.add(id);
            toast(`"${d.file_name || fileName}" is already approved.`, 'success', 3500);
            removePendingRowSmoothly(id);
            schedulePostApprovalRefresh();
            return;
        }

        pollApprovalStatus(id, d.file_name || fileName);
    } catch (err) {
        toast(err.message, 'error', 5000);
        loadPending(true);
    } finally {
        _inFlightPendingActions.delete(id);
    }
}

function pollApprovalStatus(id, initialFileName) {
    if (_activeApprovalSet.has(id) || _settledApprovalIds.has(id)) return;
    _activeApprovalSet.add(id);

    let attempts = 0;
    const maxAttempts = 60; // ~90s max polling duration

    const checkOnce = async () => {
        if (_settledApprovalIds.has(id)) {
            _activeApprovalSet.delete(id);
            return;
        }
        attempts++;
        try {
            const res = await fetch(`/admin/api/pending/${id}/status`);
            if (!res.ok) {
                if (attempts >= maxAttempts) {
                    _activeApprovalSet.delete(id);
                    return;
                }
                setTimeout(checkOnce, 1500);
                return;
            }

            const data = await res.json();
            const currentName = data.file_name || initialFileName || 'Paper';

            if (data.status === 'completed' || data.status === 'approved') {
                if (_settledApprovalIds.has(id)) return;
                _settledApprovalIds.add(id);
                _activeApprovalSet.delete(id);

                toast(`"${currentName}" approved and published successfully!`, 'success', 4000);
                removePendingRowSmoothly(id);
                schedulePostApprovalRefresh();
            } else if (data.status === 'failed') {
                if (_settledApprovalIds.has(id)) return;
                _settledApprovalIds.add(id);
                _activeApprovalSet.delete(id);

                toast(`Approval failed for "${currentName}": ${data.error || 'Unknown error'}`, 'error', 6000);
                loadPending(true);
            } else if (attempts >= maxAttempts) {
                _activeApprovalSet.delete(id);
                toast(`Approval for "${currentName}" is taking longer than expected. Please refresh shortly.`, 'info', 4000);
                loadPending(true);
            } else {
                setTimeout(checkOnce, 1500);
            }
        } catch (e) {
            if (attempts >= maxAttempts) {
                _activeApprovalSet.delete(id);
            } else {
                setTimeout(checkOnce, 1500);
            }
        }
    };

    setTimeout(checkOnce, 1200);
}

function openRejectModal(id, filename) {
    document.getElementById('deleteModalTitle').textContent = 'Reject Submission';
    document.getElementById('deleteModalBody').textContent =
        `Reject "${filename || 'this submission'}"? The file will be permanently deleted from staging storage.`;
    document.getElementById('confirmDeleteBtn').className = 'btn btn-danger';
    document.getElementById('confirmDeleteBtn').textContent = 'Yes, Reject';
    const btn = document.getElementById('confirmDeleteBtn');
    btn.onclick = () => rejectPending(id);
    openModal('modalConfirmDelete');
}

async function rejectPending(id) {
    const btn = document.getElementById('confirmDeleteBtn');
    if (btn && btn.disabled) return;
    if (btn) { btn.disabled = true; btn.textContent = 'Rejecting…'; }
    try {
        const r = await fetch(`/admin/api/pending/${id}/reject`, {
            method: 'POST',
            headers: {'X-CSRFToken': getCsrf()}
        });
        const d = await r.json();
        if (!r.ok) throw new Error(d.error || 'Reject failed');
        toast('Submission rejected and deleted.');
        closeModal('modalConfirmDelete');
        markSectionDirty('pending', 'dashboard');
        loadPending(false, true);
    } catch (err) {
        toast(err.message, 'error');
    } finally {
        if (btn) { btn.disabled = false; btn.textContent = 'Yes, Reject'; }
    }
}

// ===== PENDING SUBJECT REQUESTS =====
let _pendingSubjectsMap = new Map();

async function fetchAdminJson(url, opts = {}, retries = 2) {
    let lastErr;
    for (let attempt = 0; attempt <= retries; attempt++) {
        try {
            const res = await fetch(url, {
                credentials: 'same-origin',
                cache: 'no-store',
                ...opts,
            });
            if (res.status >= 502 && res.status <= 504 && attempt < retries) {
                await new Promise(r => setTimeout(r, 250 * (attempt + 1)));
                continue;
            }
            return res;
        } catch (err) {
            lastErr = err;
            if (attempt < retries) {
                await new Promise(r => setTimeout(r, 250 * (attempt + 1)));
                continue;
            }
        }
    }
    throw lastErr || new Error('Network request failed');
}

async function loadPendingSubjects() {
    const tbody = document.getElementById('pendingSubjectsTableBody');
    const badge = document.getElementById('pendingSubjectsCountBadge');
    if (!tbody) return;
    try {
        const res = await fetchAdminJson('/admin/api/pending-subjects');
        if (!res.ok) throw new Error('Failed to load subject requests');
        const list = await res.json();
        _pendingSubjectsMap.clear();
        list.forEach(item => _pendingSubjectsMap.set(item.id, item));

        if (badge) {
            badge.textContent = list.length + ' pending';
            badge.style.display = list.length > 0 ? 'inline-flex' : 'none';
        }

        if (!list.length) {
            tbody.innerHTML = '<tr><td colspan="7" style="text-align:center;padding:1.75rem;color:var(--text-secondary);">No pending subject requests right now.</td></tr>';
            return;
        }

        tbody.innerHTML = list.map(item => `
            <tr>
                <td style="font-weight:600">${escHtml(item.subject_name)}</td>
                <td><span class="clean-label">${escHtml(item.department)}</span></td>
                <td><span class="clean-tag">${escHtml(item.course_type || 'CORE')}</span></td>
                <td><span class="clean-label-muted">Sem ${item.semester}</span></td>
                <td style="font-size:.825rem;color:var(--text-secondary);">${escHtml(item.submitted_by_name || item.submitted_by_email || 'Student')}</td>
                <td style="font-size:.825rem;color:var(--text-secondary);">${formatIST(item.submitted_at, false)}</td>
                <td>
                    <div class="td-actions">
                        <button class="btn-icon approve" title="Review & Approve" onclick="openApproveSubjectRequestModal(${item.id})">
                            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor"><polyline points="20,6 9,17 4,12"/></svg>
                        </button>
                        <button class="btn-icon delete" title="Reject Request" onclick="openRejectSubjectRequestModal(${item.id})">
                            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
                        </button>
                    </div>
                </td>
            </tr>
        `).join('');
    } catch (err) {
        tbody.innerHTML = `<tr><td colspan="7" style="text-align:center;color:var(--accent-red);padding:1.5rem;">${escHtml(err.message)} <button type="button" class="btn btn-sm btn-secondary" style="margin-left:.5rem;" onclick="loadPendingSubjects()">Retry</button></td></tr>`;
    }
}

function openApproveSubjectRequestModal(id) {
    const item = _pendingSubjectsMap.get(id);
    if (!item) return;
    document.getElementById('approveReqSubjectId').value = id;
    document.getElementById('approveReqSubjectName').value = item.subject_name || '';
    document.getElementById('approveReqSubjectCourseType').value = item.course_type || 'CORE';
    document.getElementById('approveReqSubjectSem').value = String(item.semester || 1);
    document.getElementById('approveReqSubjectDept').value = item.department || 'General';
    openModal('modalApproveSubjectRequest');
}

async function submitApproveSubjectRequest(e) {
    e.preventDefault();
    const id = document.getElementById('approveReqSubjectId').value;
    const btn = document.getElementById('approveReqSubjectBtn');
    const orig = btn.textContent;
    btn.disabled = true;
    btn.textContent = 'Approving…';
    try {
        const res = await fetch(`/admin/api/pending-subjects/${id}/approve`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'X-CSRFToken': getCsrf() },
            body: JSON.stringify({
                subject_name: document.getElementById('approveReqSubjectName').value.trim(),
                course_type: document.getElementById('approveReqSubjectCourseType').value,
                semester: parseInt(document.getElementById('approveReqSubjectSem').value, 10),
                department: document.getElementById('approveReqSubjectDept').value,
            }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Failed to approve subject request');
        toast('Subject approved and added to catalog.');
        closeModal('modalApproveSubjectRequest');
        markSectionDirty('subjects', 'dashboard', 'departments');
        loadPendingSubjects();
    } catch (err) {
        toast(err.message, 'error');
    } finally {
        btn.disabled = false;
        btn.textContent = orig;
    }
}

function openRejectSubjectRequestModal(id) {
    const item = _pendingSubjectsMap.get(id);
    const name = item ? item.subject_name : 'this request';
    document.getElementById('deleteModalTitle').textContent = 'Reject Subject Request';
    document.getElementById('deleteModalBody').textContent = `Reject subject request "${name}"?`;
    document.getElementById('confirmDeleteBtn').className = 'btn btn-danger';
    document.getElementById('confirmDeleteBtn').textContent = 'Yes, Reject';
    document.getElementById('confirmDeleteBtn').onclick = () => rejectSubjectRequest(id);
    openModal('modalConfirmDelete');
}

async function rejectSubjectRequest(id) {
    const btn = document.getElementById('confirmDeleteBtn');
    if (btn && btn.disabled) return;
    if (btn) { btn.disabled = true; btn.textContent = 'Rejecting…'; }
    try {
        const res = await fetch(`/admin/api/pending-subjects/${id}/reject`, {
            method: 'POST',
            headers: { 'X-CSRFToken': getCsrf() },
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Failed to reject');
        toast('Subject request rejected.');
        closeModal('modalConfirmDelete');
        loadPendingSubjects();
    } catch (err) {
        toast(err.message, 'error');
    } finally {
        if (btn) { btn.disabled = false; btn.textContent = 'Yes, Reject'; }
    }
}
// ===== USERS MANAGEMENT =====
let _allUsers = [];

async function loadUsers(force = false) {
    if (!force && isSectionFresh('users')) return;
    const tbody = document.getElementById('usersTableBody');
    if (!tbody) return;
    if (tbody.children.length === 0) {
        tbody.innerHTML = '<tr><td colspan="5" style="text-align:center;padding:2rem;color:var(--text-secondary)">Loading users…</td></tr>';
    }
    try {
        const r = await fetch('/admin/api/users');
        if (!r.ok) throw new Error('Failed to load users');
        _allUsers = await r.json();
        markSectionLoaded('users');

        updateUsersBadge(_allUsers.length);
        filterUsersList();
    } catch (err) {
        tbody.innerHTML = '<tr><td colspan="5" style="text-align:center;color:var(--accent-red);padding:2rem">Failed to load registered users.</td></tr>';
    }
}

function setUsersRoleTab(btn) {
    const roleVal = btn.dataset.role || '';
    const hidden = document.getElementById('usersRoleFilter');
    if (hidden) hidden.value = roleVal;
    document.querySelectorAll('#usersRoleTabs .seg-tab').forEach(t => t.classList.remove('active'));
    btn.classList.add('active');
    updateSegSlider(document.getElementById('usersRoleTabs'), true);
    filterUsersList();
}

function clearUsersFilters() {
    const q = document.getElementById('usersSearchInput')?.value.trim() || '';
    const roleFilter = document.getElementById('usersRoleFilter')?.value || '';
    if (!q && !roleFilter) return;
    const hidden = document.getElementById('usersRoleFilter');
    if (hidden) hidden.value = '';
    document.querySelectorAll('#usersRoleTabs .seg-tab').forEach(t => {
        t.classList.toggle('active', (t.dataset.role || '') === '');
    });
    updateSegSlider(document.getElementById('usersRoleTabs'), true);
    const searchEl = document.getElementById('usersSearchInput');
    if (searchEl) searchEl.value = '';
    filterUsersList();
}

function filterUsersList() {
    const q = (document.getElementById('usersSearchInput')?.value || '').toLowerCase().trim();
    const roleFilter = document.getElementById('usersRoleFilter')?.value || '';

    const clearBtn = document.getElementById('clearUsersFiltersBtn');
    const isFiltered = !!(q || roleFilter);
    if (clearBtn) {
        clearBtn.disabled = !isFiltered;
        clearBtn.classList.toggle('is-active', isFiltered);
    }

    const filtered = _allUsers.filter(u => {
        const nameMatch = (u.name || '').toLowerCase().includes(q) ||
                          (u.email || '').toLowerCase().includes(q) ||
                          (u.username || '').toLowerCase().includes(q);
        const roleMatch = !roleFilter || u.role === roleFilter;
        return nameMatch && roleMatch;
    });

    renderUsers(filtered);
}

function renderUsers(users) {
    const tbody = document.getElementById('usersTableBody');
    if (!tbody) return;

    if (!users.length) {
        tbody.innerHTML = `<tr><td colspan="5"><div class="empty-state">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>
            <h3>No users found</h3>
            <p>Try adjusting your search query or role filter.</p>
        </div></td></tr>`;
        return;
    }

    tbody.innerHTML = users.map(u => {
        const initial = (u.name || u.email || 'U')[0].toUpperCase();
        const lastLoginStr = formatIST(u.last_login, true);
        const roleLabel = u.role === 'admin'
            ? '<span class="clean-tag">Admin</span>'
            : '<span class="clean-label-muted">Student</span>';
        const papersCount = parseInt(u.approved_papers_count, 10) || 0;
        const countLabel = papersCount > 0
            ? `<span class="clean-label">${papersCount} paper${papersCount === 1 ? '' : 's'}</span>`
            : `<span class="clean-label-muted">0</span>`;

        return `<tr>
            <td>
                <div style="display:flex;align-items:center;gap:0.75rem;">
                    <div style="width:34px;height:34px;border-radius:50%;background:linear-gradient(135deg, var(--primary-blue), var(--primary-purple));color:#fff;display:flex;align-items:center;justify-content:center;font-weight:700;font-size:0.8125rem;flex-shrink:0;">
                        ${initial}
                    </div>
                    <div>
                        <div style="font-weight:600;color:var(--text-primary);">${escHtml(u.name)}</div>
                        ${u.username ? `<div style="font-size:0.75rem;color:var(--text-secondary);">@${escHtml(u.username)}</div>` : ''}
                    </div>
                </div>
            </td>
            <td>
                <a href="mailto:${escAttr(u.email)}" style="color:var(--primary-blue);text-decoration:none;font-weight:500;">
                    ${escHtml(u.email || '—')}
                </a>
            </td>
            <td>${roleLabel}</td>
            <td>${countLabel}</td>
            <td style="color:var(--text-secondary);font-size:.875rem">${lastLoginStr}</td>
        </tr>`;
    }).join('');

    syncUsersFastScroll(users.length);
}

let _usersScrollBound = false;
let _usersRenderedCount = 0;

function syncUsersFastScroll(totalCount) {
    _usersRenderedCount = totalCount || 0;
    const bar = document.getElementById('usersFastScrollBar');
    const scroller = document.getElementById('usersTableScroll');
    const slider = document.getElementById('usersScrollSlider');
    const posEl = document.getElementById('usersScrollPos');
    if (!bar || !scroller || !slider || !posEl) return;

    if (!_usersScrollBound) {
        _usersScrollBound = true;
        slider.addEventListener('input', () => {
            const maxScroll = Math.max(0, scroller.scrollHeight - scroller.clientHeight);
            scroller.scrollTop = (parseFloat(slider.value) / 1000) * maxScroll;
            updateUsersScrollReadout();
        });
        scroller.addEventListener('scroll', () => {
            const maxScroll = Math.max(0, scroller.scrollHeight - scroller.clientHeight);
            slider.value = maxScroll > 0 ? Math.round((scroller.scrollTop / maxScroll) * 1000) : 0;
            updateUsersScrollReadout();
        });
    }

    requestAnimationFrame(() => {
        const canScroll = scroller.scrollHeight > scroller.clientHeight + 20;
        bar.style.display = canScroll ? 'flex' : 'none';
        scroller.scrollTop = 0;
        slider.value = 0;
        updateUsersScrollReadout();
    });
}

function updateUsersScrollReadout() {
    const scroller = document.getElementById('usersTableScroll');
    const posEl = document.getElementById('usersScrollPos');
    if (!scroller || !posEl || !_usersRenderedCount) return;
    const maxScroll = Math.max(1, scroller.scrollHeight - scroller.clientHeight);
    const ratio = Math.min(1, Math.max(0, scroller.scrollTop / maxScroll));
    const currentRow = Math.max(1, Math.min(_usersRenderedCount, Math.round(ratio * (_usersRenderedCount - 1)) + 1));
    posEl.textContent = `${currentRow} / ${_usersRenderedCount}`;
}

function jumpUsersScroll(ratio) {
    const scroller = document.getElementById('usersTableScroll');
    const slider = document.getElementById('usersScrollSlider');
    if (!scroller || !slider) return;
    const maxScroll = Math.max(0, scroller.scrollHeight - scroller.clientHeight);
    scroller.scrollTo({ top: ratio * maxScroll, behavior: 'smooth' });
    slider.value = Math.round(ratio * 1000);
}

// ===== HELPERS =====
function formatIST(dateStr, includeTime = true) {
    if (!dateStr) return '—';
    let s = String(dateStr).trim();
    // If no timezone offset (Z, +HH:MM, -HH:MM) is present at the end of the string, treat as UTC and append 'Z'
    if (!/(?:Z|[+-]\d{2}(?::?\d{2})?)$/i.test(s)) {
        if (!s.includes('T')) s = s.replace(' ', 'T');
        s = s + 'Z';
    }
    const d = new Date(s);
    if (isNaN(d.getTime())) return escHtml(dateStr);
    const options = { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', year: 'numeric' };
    if (includeTime) { options.hour = 'numeric'; options.minute = '2-digit'; options.hour12 = true; }
    return d.toLocaleString('en-IN', options);
}

function escHtml(s) {
    return String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
}
function escAttr(s) { return String(s).replace(/"/g,'&quot;').replace(/'/g,'&#39;'); }

function alertHtml(type, msg) {
    const icon = type === 'success'
        ? '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor"><polyline points="20,6 9,17 4,12"/></svg>'
        : '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>';
    return `<div class="alert alert-${type}">${icon} ${escHtml(msg)}</div>`;
}

function getCsrf() {
    const meta = document.querySelector('meta[name="csrf-token"]');
    if (meta && meta.content) return meta.content;
    const input = document.querySelector('input[name="csrf_token"]');
    if (input && input.value) return input.value;
    return '';
}

// ===== INIT =====
// Handle nav link clicks — intercept anchor hash links
document.querySelectorAll('.nav-link[data-section]').forEach(link => {
    link.addEventListener('click', e => {
        e.preventDefault();
        showSection(link.dataset.section);
    });
});

// Handle dashboard quick-links
const quickBtn = document.getElementById('quickAddSubjectBtn');
if (quickBtn) {
    quickBtn.addEventListener('click', e => {
        e.preventDefault();
        showSection('subjects');
        setTimeout(() => {
            const btn = document.getElementById('addSubjectBtn');
            if (btn) btn.click();
        }, 80);
    });
}

// On browser back/forward, update visible section
window.addEventListener('popstate', () => {
    const hash = location.hash.replace('#', '') || 'dashboard';
    showSection(hash);
});

// On page load (or refresh), show the section from the URL hash
(function initSection() {
    const hash = location.hash.replace('#', '') || 'dashboard';
    showSection(hash);
})();

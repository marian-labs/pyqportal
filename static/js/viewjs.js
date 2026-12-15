/* =====================================================================
   viewjs.js — Browse Papers page specific scripts for PYQ Portal
   ===================================================================== */

/* ── Staggered card entrance animation ── */
function animateCards() {
    const cards = document.querySelectorAll('#papersGrid .paper-card, #papersGrid > *');
    cards.forEach((card, i) => {
        card.classList.add('paper-card-anim');
        card.style.transitionDelay = `${i * 60}ms`;
        requestAnimationFrame(() => {
            requestAnimationFrame(() => card.classList.add('card-visible'));
        });
    });
}

/* ── Search / filter: re-animate cards after filtering ── */
function reAnimateCards() {
    const cards = document.querySelectorAll('#papersGrid .paper-card, #papersGrid > *');
    cards.forEach(card => {
        card.classList.remove('card-visible');
        card.style.transitionDelay = '0ms';
    });
    setTimeout(animateCards, 30);
}

/* Observe DOM mutations in papersGrid */
const grid = document.getElementById('papersGrid');
if (grid) {
    const mo = new MutationObserver(() => animateCards());
    mo.observe(grid, { childList: true });
}

/* ── Filter select: flash on change (no-op if no selects exist, safe) ── */
document.querySelectorAll('.filter-select').forEach(el => {
    el.addEventListener('change', function () {
        if (!this.value) return;
        this.style.transition = 'background 0.3s ease';
        this.style.background = 'rgba(59,130,246,0.06)';
        setTimeout(() => { this.style.background = ''; }, 450);
    });
});

/* ── Initial entrance after page load ── */
window.addEventListener('load', () => {
    setTimeout(animateCards, 300);
});

/* ── Toast notification ── */
const PYQ_TOAST_ICONS = {
    download: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#60a5fa" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" style="flex-shrink:0"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>',
    package: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#a78bfa" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" style="flex-shrink:0"><path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"/><polyline points="3.27 6.96 12 12.01 20.73 6.96"/><line x1="12" y1="22.08" x2="12" y2="12"/></svg>',
    success: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#34d399" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" style="flex-shrink:0"><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/><polyline points="22 4 12 14.01 9 11.01"/></svg>',
    warning: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#fbbf24" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" style="flex-shrink:0"><path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>',
    info: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#93c5fd" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" style="flex-shrink:0"><circle cx="12" cy="12" r="10"/><line x1="12" y1="16" x2="12" y2="12"/><line x1="12" y1="8" x2="12.01" y2="8"/></svg>'
};

function showToast(message, duration = 3000, iconType = 'info', progress = null) {
    let toast = document.getElementById('pyqToast');
    if (!toast) {
        toast = document.createElement('div');
        toast.id = 'pyqToast';
        document.body.appendChild(toast);
    }

    const hasProgress = typeof progress === 'number' && Number.isFinite(progress);
    const pct = hasProgress ? Math.max(0, Math.min(100, Math.round(progress))) : 0;

    if (hasProgress) {
        toast.classList.add('has-progress');
        toast.style.display = 'flex';
        let row = toast.querySelector('.pyq-toast-row');
        if (!row) {
            toast.innerHTML = `
                <div class="pyq-toast-row">
                    <span class="pyq-toast-main">
                        <span class="pyq-toast-icon"></span>
                        <span class="pyq-toast-text"></span>
                    </span>
                    <span class="pyq-toast-pct"></span>
                </div>
                <div class="pyq-toast-track"><div class="pyq-toast-fill"></div></div>
            `;
            row = toast.querySelector('.pyq-toast-row');
        }
        toast.querySelector('.pyq-toast-icon').innerHTML = PYQ_TOAST_ICONS[iconType] || PYQ_TOAST_ICONS.info;
        toast.querySelector('.pyq-toast-text').textContent = message;
        toast.querySelector('.pyq-toast-pct').textContent = pct + '%';
        const fill = toast.querySelector('.pyq-toast-fill');
        fill.style.width = pct + '%';
        fill.classList.toggle('is-done', iconType === 'success' || pct >= 100);
    } else {
        toast.classList.remove('has-progress');
        toast.style.display = 'inline-flex';
        toast.style.alignItems = 'center';
        toast.style.gap = '0.55rem';
        toast.innerHTML = PYQ_TOAST_ICONS[iconType] || PYQ_TOAST_ICONS.info;
        const msgSpan = document.createElement('span');
        msgSpan.className = 'pyq-toast-text';
        msgSpan.textContent = message;
        toast.appendChild(msgSpan);
    }

    toast.classList.add('toast-visible');
    clearTimeout(toast._timer);
    if (duration > 0) {
        toast._timer = setTimeout(() => toast.classList.remove('toast-visible'), duration);
    }
}

function triggerBlobSave(blob, filename) {
    const url = window.URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.style.display = 'none';
    a.href = url;
    a.download = filename || 'question-paper.pdf';
    document.body.appendChild(a);
    a.click();
    setTimeout(() => {
        if (a.parentNode) a.parentNode.removeChild(a);
        window.URL.revokeObjectURL(url);
    }, 1500);
}

/* ── Intelligent Force-download helper with live progress & fast auto-close ── */
async function forceDownload(url, filename, silent = false) {
    const dlUrl = url.includes('/download')
        ? url
        : (url.replace('/view', '/download') + (url.includes('?') ? '&' : '?') + 'download=1');

    if (silent) {
        const a = document.createElement('a');
        a.href = dlUrl;
        a.download = filename || 'question-paper.pdf';
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        return;
    }

    const startedAt = performance.now();
    let shownProgress = false;
    const delayTimer = setTimeout(() => {
        shownProgress = true;
        showToast('Downloading paper…', 0, 'download', 8);
    }, 220);

    try {
        const res = await fetch(dlUrl, { credentials: 'same-origin' });
        if (res.status === 401 || (res.redirected && res.url && res.url.includes('/login'))) {
            clearTimeout(delayTimer);
            window.location.href = '/login?next=' + encodeURIComponent(window.location.href);
            return;
        }
        if (!res.ok) throw new Error('HTTP ' + res.status);

        const total = parseInt(res.headers.get('Content-Length') || '0', 10) || 0;
        let blob;

        if (res.body && res.body.getReader) {
            const reader = res.body.getReader();
            const chunks = [];
            let received = 0;
            while (true) {
                const { done, value } = await reader.read();
                if (done) break;
                chunks.push(value);
                received += value.byteLength;
                if (shownProgress || (performance.now() - startedAt) > 220) {
                    clearTimeout(delayTimer);
                    shownProgress = true;
                    const pct = total > 0
                        ? Math.min(98, Math.max(10, Math.round((received / total) * 100)))
                        : Math.min(92, 15 + Math.round(received / 25000));
                    showToast('Downloading paper…', 0, 'download', pct);
                }
            }
            blob = new Blob(chunks, { type: res.headers.get('Content-Type') || 'application/pdf' });
        } else {
            blob = await res.blob();
        }

        clearTimeout(delayTimer);
        triggerBlobSave(blob, filename);

        const elapsed = performance.now() - startedAt;
        if (!shownProgress && elapsed < 350) {
            showToast('Downloaded!', 1100, 'success');
        } else {
            showToast('Download complete!', 1400, 'success', 100);
        }
    } catch (err) {
        clearTimeout(delayTimer);
        const a = document.createElement('a');
        a.href = dlUrl;
        a.download = filename || 'question-paper.pdf';
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        showToast('Download started!', 1500, 'success');
    }
}

window.copyAnalysis = function() {
    const text = document.getElementById('analyseResult').innerText;
    navigator.clipboard.writeText(text).then(() => {
        const btn = document.getElementById('copyBtn');
        btn.innerHTML = `
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#22C55E" stroke-width="2">
                <polyline points="20 6 9 17 4 12"/>
            </svg>
            Copied!`;
        btn.style.color = '#22C55E';
        setTimeout(() => {
            btn.innerHTML = `
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                    <rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>
                </svg>
                Copy`;
            btn.style.color = '#6B7280';
        }, 2000);
    });
};

/* ── Search hero: clear button + chip active state ── */
(function () {
    const input     = document.getElementById('unifiedSearch');
    const clearBtn  = document.getElementById('searchClearBtn');
    const chips     = document.querySelectorAll('.search-chip');

    if (!input) return;

    function updateClearBtn() {
        if (clearBtn) clearBtn.style.display = input.value ? 'flex' : 'none';
    }

    input.addEventListener('input', updateClearBtn);

    if (clearBtn) {
        clearBtn.addEventListener('click', () => {
            input.value = '';
            input.dispatchEvent(new Event('input'));
            chips.forEach(c => c.classList.remove('active'));
            updateClearBtn();
            input.focus();
        });
    }

    chips.forEach(chip => {
        chip.addEventListener('click', () => {
            chips.forEach(c => c.classList.remove('active'));
            chip.classList.add('active');
        });
    });
})();

/* ── setSearch: called by quick-filter chips ── */
window.setSearch = function(term) {
    const input = document.getElementById('unifiedSearch');
    if (!input) return;
    input.value = term;
    input.dispatchEvent(new Event('input'));
    input.focus();
    const clearBtn = document.getElementById('searchClearBtn');
    if (clearBtn) clearBtn.style.display = 'flex';
};

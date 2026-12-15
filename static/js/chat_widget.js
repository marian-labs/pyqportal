(function () {
    const root = document.getElementById('pyqChatRoot');
    if (!root) return;

    const fab = document.getElementById('pyqChatFab');
    const backdrop = document.getElementById('pyqChatBackdrop');
    const panel = document.getElementById('pyqChatPanel');
    const closeBtn = document.getElementById('pyqChatClose');
    const clearBtn = document.getElementById('pyqChatClear');
    const messagesEl = document.getElementById('pyqChatMessages');
    const form = document.getElementById('pyqChatForm');
    const input = document.getElementById('pyqChatInput');
    const sendBtn = document.getElementById('pyqChatSend');
    const csrfToken = root.getAttribute('data-csrf') || '';
    const logoUrl = root.getAttribute('data-logo') || '';
    let isAuthenticated = root.getAttribute('data-authenticated') === 'true';
    const loginUrl = safePath(root.getAttribute('data-login-url'), '/login/google');

    if (fab.classList.contains('pyq-fab-enter')) {
        setTimeout(() => fab.classList.remove('pyq-fab-enter'), 600);
    }

    if (logoUrl) {
        const preloadLogo = new Image();
        preloadLogo.decoding = 'async';
        preloadLogo.src = logoUrl;
    }

    const STORAGE_KEY = 'pyq_assistant_history_v1';
    const DEFAULT_QUESTIONS = [
        'Is Sem 3 DBMS available?',
        'Is Sem 5 Differential Equations available?',
    ];

    let isBusy = false;

    function safePath(url, fallback) {
        if (typeof url === 'string' && url.startsWith('/')) return url;
        return fallback;
    }

    function scrollToBottom() {
        messagesEl.scrollTop = messagesEl.scrollHeight;
    }

    function renderChipsInto(container, chipsList) {
        if (!container || !Array.isArray(chipsList) || chipsList.length === 0) return;
        container.innerHTML = '';
        chipsList.slice(0, 2).forEach((label) => {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'pyq-question-card';

            const span = document.createElement('span');
            span.textContent = label;

            btn.appendChild(span);
            btn.insertAdjacentHTML(
                'beforeend',
                '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="9 18 15 12 9 6"/></svg>'
            );
            btn.addEventListener('click', () => submitQuery(label));
            container.appendChild(btn);
        });
    }

    function createWelcomeBubble() {
        const card = document.createElement('div');
        card.className = 'pyq-home-card';

        if (fab.classList.contains('pyq-fab-enter')) {
        setTimeout(() => fab.classList.remove('pyq-fab-enter'), 600);
    }

    if (logoUrl) {
            const logo = document.createElement('img');
            logo.className = 'pyq-home-logo';
            logo.src = logoUrl;
            logo.alt = 'MCSC 2026 - 27';
            card.appendChild(logo);
        }

        const title = document.createElement('div');
        title.className = 'pyq-home-title';
        title.textContent = 'MCSC Paper Assistant';

        const desc = document.createElement('div');
        desc.className = 'pyq-home-desc';

        card.appendChild(title);

        if (!isAuthenticated) {
            desc.textContent = 'Sign in with your @mariancollege.org account to check paper availability.';
            card.appendChild(desc);

            const signin = document.createElement('a');
            signin.className = 'pyq-home-signin';
            signin.href = loginUrl;
            signin.innerHTML = '<svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true" style="background:#fff;border-radius:50%;padding:2px;flex-shrink:0;"><path fill="#4285F4" d="M23.745 12.27c0-.79-.07-1.54-.19-2.27H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-8.97z"/><path fill="#34A853" d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24z"/><path fill="#FBBC05" d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14z"/><path fill="#EA4335" d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96z"/></svg><span>Sign In with Google</span>';
            card.appendChild(signin);
            return card;
        }

        desc.textContent = 'Helps you find question papers faster.';

        const cardsWrap = document.createElement('div');
        cardsWrap.className = 'pyq-question-cards';
        renderChipsInto(cardsWrap, DEFAULT_QUESTIONS);

        card.appendChild(desc);
        card.appendChild(cardsWrap);

        return card;
    }

    function hideHomeCard() {
        const homeCard = messagesEl.querySelector('.pyq-home-card');
        if (homeCard) homeCard.remove();
    }

    function renderUserMessage(text) {
        hideHomeCard();
        const row = document.createElement('div');
        row.className = 'pyq-msg-row pyq-msg-row--user';
        const bubble = document.createElement('div');
        bubble.className = 'pyq-bubble';
        bubble.textContent = text;
        row.appendChild(bubble);
        messagesEl.appendChild(row);
        const rowTop = row.offsetTop - messagesEl.offsetTop;
        if (row.offsetHeight > messagesEl.clientHeight * 0.6) {
            messagesEl.scrollTop = Math.max(0, rowTop - 12);
        } else {
            scrollToBottom();
        }
    }

    function sanitizePdfFilename(p) {
        const raw = [p.subject_name, p.exam_type, p.year]
            .filter(Boolean)
            .join('_')
            .replace(/[^a-zA-Z0-9_.-]+/g, '_')
            .replace(/^_+|_+$/g, '')
            .slice(0, 90);
        return (raw || 'question_paper') + '.pdf';
    }

    async function sharePaperOnWhatsApp(p, btn) {
        if (!p || btn.disabled) return;
        const viewUrl = safePath(p.view_url, '/papers');
        const downloadUrl = safePath(p.download_url, viewUrl);
        const absViewUrl = window.location.origin + viewUrl;
        const shareTitle = [p.subject_name, p.exam_type, p.year].filter(Boolean).join(' · ');
        const shareText = `${shareTitle} — Marian College PYQ Portal\n${absViewUrl}`;

        const labelSpan = btn.querySelector('.pyq-wa-label');
        const origLabel = labelSpan ? labelSpan.textContent : 'Share to WhatsApp';

        if (navigator.share && navigator.canShare) {
            btn.disabled = true;
            if (labelSpan) labelSpan.textContent = 'Preparing...';
            const dlCtrl = new AbortController();
            const dlTimer = setTimeout(() => dlCtrl.abort(), 15000);
            try {
                const res = await fetch(downloadUrl, {
                    credentials: 'same-origin',
                    signal: dlCtrl.signal,
                });
                clearTimeout(dlTimer);
                const ct = (res.headers.get('content-type') || '').toLowerCase();
                if (res.redirected || ct.includes('text/html')) {
                    window.location.href = loginUrl;
                    return;
                }
                if (res.ok && ct.includes('application/pdf')) {
                    const blob = await res.blob();
                    if (blob.size > 0 && blob.size <= 10 * 1024 * 1024) {
                        const pdfFile = new File([blob], sanitizePdfFilename(p), { type: 'application/pdf' });
                        if (navigator.canShare({ files: [pdfFile] })) {
                            await navigator.share({
                                files: [pdfFile],
                                title: shareTitle,
                                text: `${shareTitle} (PYQ Portal)`,
                            });
                            return;
                        }
                    }
                }
            } catch (err) {
                clearTimeout(dlTimer);
                if (err && err.name === 'AbortError') return;
            } finally {
                clearTimeout(dlTimer);
                btn.disabled = false;
                if (labelSpan) labelSpan.textContent = origLabel;
            }
        }

        const waUrl = `https://wa.me/?text=${encodeURIComponent(shareText)}`;
        window.open(waUrl, '_blank', 'noopener,noreferrer');
    }

    function renderBotPayload(data) {
        const hasPapers = Array.isArray(data.papers) && data.papers.length > 0;
        const row = document.createElement('div');
        row.className = hasPapers
            ? 'pyq-msg-row pyq-msg-row--bot pyq-msg-row--papers'
            : 'pyq-msg-row pyq-msg-row--bot';
        const bubble = document.createElement('div');
        bubble.className = 'pyq-bubble';

        const rawMsg = String(data.message || data.error || 'Done.');
        const lines = rawMsg.split('\n').map((s) => s.trim()).filter(Boolean);

        function appendFormattedText(parentEl, text) {
            const parts = text.split(/(\*\*[^*]+\*\*)/g);
            parts.forEach((part) => {
                if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
                    const strong = document.createElement('strong');
                    strong.textContent = part.slice(2, -2);
                    parentEl.appendChild(strong);
                } else if (part) {
                    parentEl.appendChild(document.createTextNode(part));
                }
            });
        }

        if (lines.length > 1 && !hasPapers) {
            const wrap = document.createElement('div');
            wrap.className = 'pyq-msg-lines';
            lines.forEach((line) => {
                const pEl = document.createElement('div');
                appendFormattedText(pEl, line);
                wrap.appendChild(pEl);
            });
            bubble.appendChild(wrap);
        } else {
            const msg = document.createElement('div');
            if (hasPapers) msg.className = 'pyq-papers-summary';
            appendFormattedText(msg, rawMsg);
            bubble.appendChild(msg);
        }

        if (hasPapers) {
            const list = document.createElement('div');
            list.className = 'pyq-paper-list';

            data.papers.forEach((p) => {
                const item = document.createElement('div');
                item.className = 'pyq-paper-item';

                const meta = document.createElement('div');
                meta.className = 'pyq-paper-meta';

                const title = document.createElement('div');
                title.className = 'pyq-paper-title';
                title.textContent = p.subject_name || 'Question Paper';

                const sub = document.createElement('div');
                sub.className = 'pyq-paper-sub';
                const isCommon = ['AEC', 'MDC', 'VAC'].includes(String(p.course_type || '').toUpperCase());
                const parts = [
                    p.year ? String(p.year) : '',
                    p.exam_type || '',
                    p.semester ? `Sem ${p.semester}` : '',
                    isCommon ? p.course_type : (p.department_name || ''),
                ].filter(Boolean);
                sub.textContent = parts.join(' · ');

                meta.appendChild(title);
                meta.appendChild(sub);

                const actions = document.createElement('div');
                actions.className = 'pyq-paper-actions';

                const viewBtn = document.createElement('a');
                viewBtn.className = 'pyq-paper-btn pyq-paper-btn--view';
                viewBtn.href = safePath(p.view_url, '/papers');
                viewBtn.target = '_blank';
                viewBtn.rel = 'noopener noreferrer';
                viewBtn.innerHTML = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg><span>View</span>';

                const dlBtn = document.createElement('a');
                dlBtn.className = 'pyq-paper-btn pyq-paper-btn--download';
                dlBtn.href = safePath(p.download_url || p.view_url, '/papers');
                dlBtn.setAttribute('download', sanitizePdfFilename(p));
                dlBtn.innerHTML = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg><span>Download</span>';

                const waBtn = document.createElement('button');
                waBtn.type = 'button';
                waBtn.className = 'pyq-paper-btn pyq-paper-btn--whatsapp';
                waBtn.setAttribute('aria-label', 'Share PDF to WhatsApp');
                waBtn.innerHTML = '<svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M20.52 3.48A11.86 11.86 0 0 0 12.06 0C5.49 0 .14 5.35.14 11.92c0 2.1.55 4.15 1.6 5.96L0 24l6.28-1.65a11.9 11.9 0 0 0 5.78 1.47h.01c6.57 0 11.92-5.35 11.92-11.92 0-3.18-1.24-6.17-3.47-8.42zM12.07 21.8a9.87 9.87 0 0 1-5.03-1.38l-.36-.21-3.73.98 1-3.64-.24-.37a9.87 9.87 0 0 1-1.51-5.26c0-5.45 4.44-9.89 9.9-9.89 2.64 0 5.12 1.03 6.99 2.9a9.82 9.82 0 0 1 2.9 6.99c0 5.45-4.44 9.88-9.92 9.88zm5.43-7.4c-.3-.15-1.76-.87-2.03-.97-.27-.1-.47-.15-.67.15-.2.3-.77.97-.94 1.17-.17.2-.35.22-.65.07-.3-.15-1.26-.46-2.4-1.48-.89-.79-1.49-1.77-1.66-2.07-.17-.3-.02-.46.13-.61.13-.13.3-.35.45-.52.15-.17.2-.3.3-.5.1-.2.05-.37-.02-.52-.07-.15-.67-1.61-.92-2.2-.24-.58-.49-.5-.67-.51h-.57c-.2 0-.52.07-.79.37-.27.3-1.04 1.02-1.04 2.48s1.07 2.88 1.22 3.08c.15.2 2.1 3.21 5.09 4.5.71.31 1.27.49 1.7.63.71.23 1.36.2 1.87.12.57-.09 1.76-.72 2.01-1.41.25-.7.25-1.29.17-1.41-.07-.13-.27-.2-.57-.35z"/></svg><span class="pyq-wa-label">Share to WhatsApp</span>';
                waBtn.addEventListener('click', () => sharePaperOnWhatsApp(p, waBtn));

                actions.appendChild(viewBtn);
                actions.appendChild(dlBtn);
                actions.appendChild(waBtn);

                item.appendChild(meta);
                item.appendChild(actions);
                list.appendChild(item);
            });

            bubble.appendChild(list);
        } else if (Array.isArray(data.suggestions) && data.suggestions.length > 0) {
            const chips = document.createElement('div');
            chips.className = 'pyq-chips';
            data.suggestions.forEach((label) => {
                const btn = document.createElement('button');
                btn.type = 'button';
                btn.className = 'pyq-chip';
                btn.textContent = label;
                btn.addEventListener('click', () => submitQuery(label));
                chips.appendChild(btn);
            });
            bubble.appendChild(chips);
        } else if (data.login_url) {
            const cta = document.createElement('a');
            cta.className = 'pyq-cta-btn';
            cta.href = safePath(data.login_url, '/login/google');
            cta.textContent = 'Sign In with Google';
            bubble.appendChild(cta);
        } else if (data.found === false && data.status !== 'invalid_query' && data.status !== 'need_subject' && data.status !== 'info') {
            const cta = document.createElement('a');
            cta.className = 'pyq-cta-btn';
            cta.href = safePath(data.upload_url, '/user-upload');
            cta.innerHTML = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/></svg><span>Upload Paper</span>';
            bubble.appendChild(cta);
        }

        row.appendChild(bubble);
        messagesEl.appendChild(row);
        const rowTop = row.offsetTop - messagesEl.offsetTop;
        if (row.offsetHeight > messagesEl.clientHeight * 0.6) {
            messagesEl.scrollTop = Math.max(0, rowTop - 12);
        } else {
            scrollToBottom();
        }
    }

    function showTyping() {
        const row = document.createElement('div');
        row.className = 'pyq-msg-row pyq-msg-row--bot';
        row.id = 'pyqTypingRow';

        const bubble = document.createElement('div');
        bubble.className = 'pyq-bubble';

        const dots = document.createElement('div');
        dots.className = 'pyq-typing';
        dots.innerHTML = '<span></span><span></span><span></span>';

        bubble.appendChild(dots);
        row.appendChild(bubble);
        messagesEl.appendChild(row);
        const rowTop = row.offsetTop - messagesEl.offsetTop;
        if (row.offsetHeight > messagesEl.clientHeight * 0.6) {
            messagesEl.scrollTop = Math.max(0, rowTop - 12);
        } else {
            scrollToBottom();
        }
    }

    function hideTyping() {
        const el = document.getElementById('pyqTypingRow');
        if (el) el.remove();
    }

    function saveTurn(role, payload) {
        try {
            const list = JSON.parse(sessionStorage.getItem(STORAGE_KEY) || '[]');
            const compact = (role === 'bot' && payload && Array.isArray(payload.papers))
                ? { ...payload, papers: payload.papers.slice(0, 12) }
                : payload;
            list.push({ role, payload: compact });
            sessionStorage.setItem(STORAGE_KEY, JSON.stringify(list.slice(-12)));
        } catch (_) {}
    }

    function clearSessionChat() {
        try { sessionStorage.removeItem(STORAGE_KEY); } catch (_) {}
    }

    function restoreHistory() {
        messagesEl.innerHTML = '';
        messagesEl.appendChild(createWelcomeBubble());
        if (!isAuthenticated) {
            clearSessionChat();
            return;
        }
        try {
            const list = JSON.parse(sessionStorage.getItem(STORAGE_KEY) || '[]');
            if (Array.isArray(list)) {
                list.forEach((item) => {
                    if (item && item.role === 'user' && typeof item.payload === 'string') {
                        renderUserMessage(item.payload);
                    } else if (item && item.role === 'bot' && item.payload && typeof item.payload === 'object') {
                        renderBotPayload(item.payload);
                    }
                });
            }
        } catch (_) {}
    }

    async function submitQuery(raw) {
        if (!isAuthenticated) return;
        const text = (raw || '').trim();
        if (!text || isBusy) return;

        isBusy = true;
        sendBtn.disabled = true;
        input.value = '';
        renderUserMessage(text);
        saveTurn('user', text);
        showTyping();

        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), 12000);

        try {
            const res = await fetch('/api/paper-assistant', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'X-Requested-With': 'XMLHttpRequest',
                    'X-CSRFToken': csrfToken,
                },
                body: JSON.stringify({ query: text }),
                signal: controller.signal,
            });
            clearTimeout(timeoutId);

            hideTyping();

            if (res.status === 401) {
                isAuthenticated = false;
                input.disabled = true;
                input.placeholder = 'Sign in to ask about papers...';
                sendBtn.disabled = true;
                if (clearBtn) clearBtn.style.display = 'none';
                clearSessionChat();
                restoreHistory();
                return;
            }

            if (res.status === 429) {
                renderBotPayload({
                    message: 'Too many requests. Please wait a moment before asking again.',
                });
                return;
            }

            const data = await res.json().catch(() => null);
            if (!res.ok || !data) {
                const errPayload = {
                    message: (data && data.error) || 'Could not process your request right now. Please try again.',
                };
                renderBotPayload(errPayload);
                return;
            }

            renderBotPayload(data);
            saveTurn('bot', data);
        } catch (err) {
            clearTimeout(timeoutId);
            hideTyping();
            renderBotPayload({
                message: (err && err.name === 'AbortError')
                    ? 'Request timed out. Please try again.'
                    : 'Network error. Please check your connection and try again.',
            });
        } finally {
            isBusy = false;
            sendBtn.disabled = !input.value.trim();
        }
    }

    const ASSISTANT_HASH = '#assistant';
    const mobileQuery = window.matchMedia ? window.matchMedia('(max-width: 600px)') : null;
    let pushedHash = false;

    function syncMobileScrollLock(open) {
        const shouldLock = Boolean(open && mobileQuery && mobileQuery.matches);
        document.documentElement.classList.toggle('pyq-chat-mobile-lock', shouldLock);
        document.body.classList.toggle('pyq-chat-mobile-lock', shouldLock);
        if (backdrop) {
            backdrop.classList.toggle('is-open', Boolean(open));
        }
    }

    function setOpen(open, opts) {
        const fromPopstate = Boolean(opts && opts.fromPopstate);
        const wasOpen = root.classList.contains('is-open');
        root.classList.toggle('is-open', open);
        fab.setAttribute('aria-expanded', open ? 'true' : 'false');
        syncMobileScrollLock(open);

        if (open) {
            if (!wasOpen && window.location.hash !== ASSISTANT_HASH) {
                try {
                    history.pushState({ pyqAssistant: true }, '', ASSISTANT_HASH);
                    pushedHash = true;
                } catch (_) {}
            }
            setTimeout(() => {
                if (isAuthenticated && !input.disabled) input.focus();
                scrollToBottom();
            }, 120);
        } else if (wasOpen) {
            if (panel && panel.contains(document.activeElement)) {
                fab.focus();
            }
            if (!fromPopstate && window.location.hash === ASSISTANT_HASH) {
                if (pushedHash) {
                    pushedHash = false;
                    try { history.back(); } catch (_) {}
                } else {
                    try {
                        history.replaceState(null, '', window.location.pathname + window.location.search);
                    } catch (_) {}
                }
            }
        }
    }

    fab.addEventListener('click', () => setOpen(!root.classList.contains('is-open')));
    if (backdrop) {
        backdrop.addEventListener('click', () => setOpen(false));
    }
    if (mobileQuery && mobileQuery.addEventListener) {
        mobileQuery.addEventListener('change', () => {
            syncMobileScrollLock(root.classList.contains('is-open'));
        });
    }
    closeBtn.addEventListener('click', () => setOpen(false));
    if (clearBtn) {
        clearBtn.addEventListener('click', () => {
            if (!messagesEl.querySelector('.pyq-msg-row')) return;
            try { sessionStorage.removeItem(STORAGE_KEY); } catch (_) {}
            document.addEventListener('click', (e) => {
        const logoutTarget = e.target && e.target.closest ? e.target.closest('a[href*="/logout"], #pyqLogoutConfirm') : null;
        if (logoutTarget) {
            clearSessionChat();
        }
    });

    restoreHistory();
        });
    }

    const mobileMenuToggle = document.getElementById('mobileMenuToggle');
    if (mobileMenuToggle) {
        mobileMenuToggle.addEventListener('click', () => {
            if (root.classList.contains('is-open')) {
                setOpen(false);
            }
        });
    }

    window.addEventListener('popstate', () => {
        if (root.classList.contains('is-open') && window.location.hash !== ASSISTANT_HASH) {
            pushedHash = false;
            setOpen(false, { fromPopstate: true });
        } else if (!root.classList.contains('is-open') && window.location.hash === ASSISTANT_HASH) {
            setOpen(true, { fromPopstate: true });
        }
    });

    if (window.location.hash === ASSISTANT_HASH) {
        setOpen(true, { fromPopstate: true });
    }

    input.addEventListener('input', () => {
        sendBtn.disabled = isBusy || !input.value.trim();
    });

    form.addEventListener('submit', (e) => {
        e.preventDefault();
        submitQuery(input.value);
    });

    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && root.classList.contains('is-open')) {
            setOpen(false);
        }
    });

    document.addEventListener('click', (e) => {
        const logoutTarget = e.target && e.target.closest ? e.target.closest('a[href*="/logout"], #pyqLogoutConfirm') : null;
        if (logoutTarget) {
            clearSessionChat();
        }
    });

    restoreHistory();
})();

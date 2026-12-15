(function () {
    if (window.__pyqCustomSelectInit) return;
    window.__pyqCustomSelectInit = true;

    const CHEVRON_SVG = '<svg class="cs-chevron" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="6 9 12 15 18 9"></polyline></svg>';
    const CHECK_SVG = '<svg class="cs-check" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12"></polyline></svg>';

    const instances = new WeakMap();
    let activeInstance = null;

    const nativeValueDesc = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value');
    if (nativeValueDesc && nativeValueDesc.configurable) {
        Object.defineProperty(HTMLSelectElement.prototype, 'value', {
            configurable: true,
            enumerable: nativeValueDesc.enumerable,
            get() {
                return nativeValueDesc.get.call(this);
            },
            set(val) {
                nativeValueDesc.set.call(this, val);
                const inst = instances.get(this);
                if (inst) inst.syncFromSelect();
            }
        });
    }

    const nativeIndexDesc = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'selectedIndex');
    if (nativeIndexDesc && nativeIndexDesc.configurable) {
        Object.defineProperty(HTMLSelectElement.prototype, 'selectedIndex', {
            configurable: true,
            enumerable: nativeIndexDesc.enumerable,
            get() {
                return nativeIndexDesc.get.call(this);
            },
            set(idx) {
                nativeIndexDesc.set.call(this, idx);
                const inst = instances.get(this);
                if (inst) inst.syncFromSelect();
            }
        });
    }

    function createInstance(select) {
        if (instances.has(select) || select.multiple || select.size > 1 || select.dataset.nativeSelect !== undefined) {
            return;
        }

        const wrap = document.createElement('div');
        wrap.className = 'cs-wrap';
        if (select.classList.contains('up-control')) wrap.classList.add('cs-upload');
        else if (select.classList.contains('filter-select-compact')) wrap.classList.add('cs-compact');
        else if (select.classList.contains('form-control')) wrap.classList.add('cs-form');

        const trigger = document.createElement('button');
        trigger.type = 'button';
        trigger.className = 'cs-trigger';
        trigger.setAttribute('aria-haspopup', 'listbox');
        trigger.setAttribute('aria-expanded', 'false');

        const labelSpan = document.createElement('span');
        labelSpan.className = 'cs-value';
        trigger.appendChild(labelSpan);
        trigger.insertAdjacentHTML('beforeend', CHEVRON_SVG);

        const parent = select.parentNode;
        parent.insertBefore(wrap, select);
        wrap.appendChild(trigger);
        wrap.appendChild(select);
        select.classList.add('cs-native-hidden');
        select.tabIndex = -1;

        let menuEl = null;
        let focusedIdx = -1;

        function getSelectedOption() {
            const idx = select.selectedIndex;
            if (idx >= 0 && select.options[idx]) return select.options[idx];
            return select.options[0] || null;
        }

        function syncFromSelect() {
            const opt = getSelectedOption();
            const text = opt ? opt.textContent.trim() : '';
            labelSpan.textContent = text;
            const isPlaceholder = !opt || opt.value === '' || opt.disabled;
            labelSpan.classList.toggle('is-placeholder', isPlaceholder);

            const isDisabled = !!select.disabled;
            trigger.disabled = isDisabled;
            wrap.classList.toggle('is-disabled', isDisabled);

            if (menuEl) {
                renderOptions();
            }
        }

        function renderOptions() {
            if (!menuEl) return;
            menuEl.innerHTML = '';
            const opts = Array.from(select.options);
            if (!opts.length) {
                const empty = document.createElement('div');
                empty.className = 'cs-empty';
                empty.textContent = 'No options available';
                menuEl.appendChild(empty);
                return;
            }
            const appendOption = (opt) => {
                const i = opt.index;
                const btn = document.createElement('button');
                btn.type = 'button';
                btn.className = 'cs-option';
                btn.setAttribute('role', 'option');
                btn.dataset.index = String(i);
                const isSelected = i === select.selectedIndex;
                btn.setAttribute('aria-selected', isSelected ? 'true' : 'false');
                if (isSelected) btn.classList.add('is-selected');
                if (opt.disabled) btn.disabled = true;

                const txt = document.createElement('span');
                txt.textContent = opt.textContent;
                btn.appendChild(txt);
                btn.insertAdjacentHTML('beforeend', CHECK_SVG);

                btn.addEventListener('click', (e) => {
                    e.stopPropagation();
                    if (opt.disabled) return;
                    selectOption(i);
                });
                menuEl.appendChild(btn);
            };
            Array.from(select.children).forEach((child) => {
                if (child.tagName === 'OPTGROUP') {
                    if (child.label) {
                        const grp = document.createElement('div');
                        grp.className = 'cs-group-label';
                        grp.textContent = child.label;
                        menuEl.appendChild(grp);
                    }
                    Array.from(child.children).forEach((o) => {
                        if (o.tagName === 'OPTION') appendOption(o);
                    });
                } else if (child.tagName === 'OPTION') {
                    appendOption(child);
                }
            });
        }

        function selectOption(index) {
            const changed = select.selectedIndex !== index;
            nativeIndexDesc.set.call(select, index);
            syncFromSelect();
            closeMenu();
            trigger.focus();
            if (changed) {
                select.dispatchEvent(new Event('input', { bubbles: true }));
                select.dispatchEvent(new Event('change', { bubbles: true }));
            }
        }

        function positionMenu() {
            if (!menuEl) return;
            const rect = trigger.getBoundingClientRect();
            const vw = window.innerWidth;
            const vh = window.innerHeight;
            const pad = 8;

            const width = Math.min(Math.max(rect.width, 160), vw - pad * 2);
            let left = rect.left;
            if (left + width > vw - pad) left = Math.max(pad, vw - pad - width);
            if (left < pad) left = pad;

            menuEl.style.width = width + 'px';
            menuEl.style.left = left + 'px';

            const menuHeight = Math.min(menuEl.scrollHeight || 240, 270);
            const spaceBelow = vh - rect.bottom - pad;
            const spaceAbove = rect.top - pad;
            const openUp = spaceBelow < Math.min(menuHeight, 180) && spaceAbove > spaceBelow;

            menuEl.classList.toggle('is-up', openUp);
            if (openUp) {
                menuEl.style.maxHeight = Math.min(270, Math.max(120, spaceAbove - 6)) + 'px';
                menuEl.style.top = 'auto';
                menuEl.style.bottom = (vh - rect.top + 6) + 'px';
            } else {
                menuEl.style.maxHeight = Math.min(270, Math.max(120, spaceBelow - 6)) + 'px';
                menuEl.style.bottom = 'auto';
                menuEl.style.top = (rect.bottom + 6) + 'px';
            }
        }

        function openMenu() {
            if (select.disabled) return;
            if (activeInstance && activeInstance !== inst) {
                activeInstance.closeMenu();
            }
            if (!menuEl) {
                menuEl = document.createElement('div');
                menuEl.className = 'cs-menu';
                menuEl.setAttribute('role', 'listbox');
                document.body.appendChild(menuEl);
            }
            renderOptions();
            positionMenu();
            wrap.classList.add('is-open');
            trigger.setAttribute('aria-expanded', 'true');
            activeInstance = inst;
            focusedIdx = Math.max(0, select.selectedIndex);

            requestAnimationFrame(() => {
                if (!menuEl) return;
                menuEl.classList.add('is-visible');
                const selBtn = menuEl.querySelector('.cs-option.is-selected');
                if (selBtn) selBtn.scrollIntoView({ block: 'nearest' });
            });
        }

        function closeMenu() {
            if (!menuEl) return;
            menuEl.remove();
            menuEl = null;
            wrap.classList.remove('is-open');
            trigger.setAttribute('aria-expanded', 'false');
            if (activeInstance === inst) activeInstance = null;
        }

        function moveFocus(step) {
            if (!menuEl) return;
            const btns = Array.from(menuEl.querySelectorAll('.cs-option:not(:disabled)'));
            if (!btns.length) return;
            let cur = btns.findIndex(b => b.classList.contains('is-focused'));
            if (cur < 0) cur = btns.findIndex(b => b.classList.contains('is-selected'));
            const next = cur < 0 ? 0 : (cur + step + btns.length) % btns.length;
            btns.forEach(b => b.classList.remove('is-focused'));
            btns[next].classList.add('is-focused');
            btns[next].scrollIntoView({ block: 'nearest' });
            focusedIdx = Number(btns[next].dataset.index);
        }

        trigger.addEventListener('click', (e) => {
            e.stopPropagation();
            if (menuEl) closeMenu();
            else openMenu();
        });

        trigger.addEventListener('keydown', (e) => {
            if (e.key === 'ArrowDown') {
                e.preventDefault();
                if (!menuEl) openMenu();
                else moveFocus(1);
            } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                if (!menuEl) openMenu();
                else moveFocus(-1);
            } else if (e.key === 'Enter' || e.key === ' ') {
                if (menuEl) {
                    e.preventDefault();
                    const focused = menuEl.querySelector('.cs-option.is-focused:not(:disabled)');
                    if (focused) selectOption(Number(focused.dataset.index));
                    else closeMenu();
                }
            } else if (e.key === 'Escape' && menuEl) {
                e.preventDefault();
                e.stopPropagation();
                closeMenu();
            } else if (e.key === 'Tab' && menuEl) {
                closeMenu();
            }
        });

        select.addEventListener('change', syncFromSelect);
        if (select.form) {
            select.form.addEventListener('reset', () => setTimeout(syncFromSelect, 0));
        }

        const observer = new MutationObserver(() => syncFromSelect());
        observer.observe(select, {
            childList: true,
            subtree: true,
            attributes: true,
            attributeFilter: ['disabled']
        });

        const inst = { syncFromSelect, closeMenu, menuContains: (el) => menuEl && menuEl.contains(el) };
        instances.set(select, inst);
        syncFromSelect();
    }

    function initAll() {
        document.querySelectorAll('select').forEach(createInstance);
    }

    document.addEventListener('click', (e) => {
        if (!activeInstance) return;
        if (!activeInstance.menuContains(e.target)) {
            activeInstance.closeMenu();
        }
    });

    window.addEventListener('resize', () => {
        if (activeInstance) activeInstance.closeMenu();
    });

    window.addEventListener('scroll', (e) => {
        if (!activeInstance) return;
        if (activeInstance.menuContains(e.target)) return;
        activeInstance.closeMenu();
    }, true);

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', initAll);
    } else {
        initAll();
    }

    window.refreshCustomSelects = initAll;
})();

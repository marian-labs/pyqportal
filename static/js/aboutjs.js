/* =====================================================================
   aboutjs.js — About page specific scripts for PYQ Portal (3D Coverflow)
   ===================================================================== */

(function initDevCoverflow() {
    const stage = document.getElementById('devCoverflowStage');
    const track = document.getElementById('devCoverflowTrack');
    if (!stage || !track) return;

    const cards = Array.from(track.querySelectorAll('.dev-card'));
    const n = cards.length;
    if (n === 0) return;

    const prevBtn = document.getElementById('devPrevBtn');
    const nextBtn = document.getElementById('devNextBtn');
    const dots = Array.from(document.querySelectorAll('#devNavDots .dev-nav-dot'));

    const SCALE_STEP = 0.16;
    const DEPTH = 240;
    const TILT = 12;
    const SIDE_TILT = 8;
    const MOVE_MS = 600;
    const AUTOPLAY_MS = 2000;
    const INACTIVE_DIM = 0.4; // opacity: 60% visible => dim overlay 0.4

    let active = 0;
    let locked = false;
    let autoplayTimer = null;
    let isHovered = false;
    let isPressed = false;
    let isFocused = false;

    function isPaused() {
        return isHovered || isPressed || isFocused;
    }

    function lock() {
        locked = true;
        window.setTimeout(() => {
            locked = false;
        }, MOVE_MS);
    }

    function getGapPx() {
        return window.innerWidth <= 640 ? 40 : 290;
    }

    function syncStageHeight() {
        let maxH = 0;
        cards.forEach((card) => {
            maxH = Math.max(maxH, card.offsetHeight || 0);
        });
        if (maxH > 0) {
            track.style.height = `${maxH}px`;
            stage.style.minHeight = `${maxH + 36}px`;
        }
    }

    function render() {
        syncStageHeight();
        const gapPx = getGapPx();

        cards.forEach((card, i) => {
            let rel = i - active;
            if (rel > n / 2) rel -= n;
            if (rel < -n / 2) rel += n;

            const ax = Math.abs(rel);
            const isActive = rel === 0;
            const sc = Math.max(0.4, 1 - ax * SCALE_STEP);
            const tx = rel * gapPx;
            const tz = -ax * DEPTH;
            const ry = -rel * TILT;
            const rz = rel * SIDE_TILT;

            card.style.transform = `translate(-50%, -50%) translateX(${tx}px) translateZ(${tz}px) rotateY(${ry}deg) rotateZ(${rz}deg) scale(${sc})`;
            card.style.opacity = ax <= 2 ? '1' : '0';
            card.style.cursor = isActive ? 'default' : 'pointer';
            card.style.zIndex = isActive ? '2' : '1';
            card.classList.toggle('is-active', isActive);
            card.setAttribute('aria-hidden', ax <= 2 ? 'false' : 'true');

            const dim = card.querySelector('.dev-card-dim');
            if (dim) {
                dim.style.opacity = isActive ? '0' : String(INACTIVE_DIM);
            }
        });

        dots.forEach((dot, i) => {
            dot.classList.toggle('active', i === active);
        });
    }

    function restartAutoplay() {
        if (autoplayTimer) {
            window.clearInterval(autoplayTimer);
            autoplayTimer = null;
        }
        if (isPaused() || n < 2) return;
        autoplayTimer = window.setInterval(() => {
            if (!isPaused()) step(1, true);
        }, AUTOPLAY_MS);
    }

    function goTo(index) {
        if (locked || n < 2) return;
        const nextIdx = ((index % n) + n) % n;
        if (nextIdx === active) return;
        lock();
        active = nextIdx;
        render();
        restartAutoplay();
    }

    function step(dir, fromAutoplay = false) {
        if (locked || n < 2) return;
        lock();
        active = ((active + dir) % n + n) % n;
        render();
        if (!fromAutoplay) restartAutoplay();
    }

    stage.addEventListener('pointerenter', (e) => {
        if (e.pointerType === 'mouse') {
            isHovered = true;
            restartAutoplay();
        }
    });
    stage.addEventListener('pointerleave', (e) => {
        if (e.pointerType === 'mouse') {
            isHovered = false;
            isPressed = false;
            restartAutoplay();
        }
    });
    stage.addEventListener('pointerdown', (e) => {
        if (e.pointerType === 'mouse') {
            isPressed = true;
            restartAutoplay();
        }
    });
    window.addEventListener('pointerup', (e) => {
        if (e.pointerType === 'mouse' && isPressed) {
            isPressed = false;
            restartAutoplay();
        }
    });
    // Touch hold: touchstart pauses until touchend (not cancelled by browser scroll pointercancel)
    stage.addEventListener('touchstart', () => {
        isPressed = true;
        restartAutoplay();
    }, { passive: true });
    window.addEventListener('touchend', () => {
        if (isPressed) {
            isPressed = false;
            restartAutoplay();
        }
    }, { passive: true });
    window.addEventListener('touchcancel', () => {
        if (isPressed) {
            isPressed = false;
            restartAutoplay();
        }
    }, { passive: true });
    stage.addEventListener('focusin', () => {
        isFocused = true;
        restartAutoplay();
    });
    stage.addEventListener('focusout', () => {
        isFocused = false;
        restartAutoplay();
    });

    cards.forEach((card, i) => {
        card.addEventListener('click', (e) => {
            if (e.target.closest('a, button')) return;
            if (i === active) return;
            goTo(i);
        });
    });

    if (prevBtn) prevBtn.addEventListener('click', () => step(-1));
    if (nextBtn) nextBtn.addEventListener('click', () => step(1));

    dots.forEach((dot) => {
        dot.addEventListener('click', () => {
            const idx = Number(dot.dataset.index);
            if (!Number.isNaN(idx)) goTo(idx);
        });
    });

    stage.addEventListener('keydown', (e) => {
        if (e.key === 'ArrowRight') {
            e.preventDefault();
            step(1);
        } else if (e.key === 'ArrowLeft') {
            e.preventDefault();
            step(-1);
        }
    });

    // Horizontal wheel / trackpad swipe to scroll between cards
    stage.addEventListener('wheel', (e) => {
        if (Math.abs(e.deltaX) > Math.abs(e.deltaY) && Math.abs(e.deltaX) > 16) {
            e.preventDefault();
            step(e.deltaX > 0 ? 1 : -1);
        }
    }, { passive: false });

    // Touch swipe support on mobile
    let touchStartX = null;
    stage.addEventListener('touchstart', (e) => {
        if (e.touches && e.touches.length === 1) {
            touchStartX = e.touches[0].clientX;
        }
    }, { passive: true });
    stage.addEventListener('touchend', (e) => {
        if (touchStartX === null || !e.changedTouches || !e.changedTouches.length) return;
        const dx = e.changedTouches[0].clientX - touchStartX;
        touchStartX = null;
        if (Math.abs(dx) > 40) {
            step(dx < 0 ? 1 : -1);
        }
    }, { passive: true });

    window.addEventListener('resize', render);
    render();
    restartAutoplay();
})();


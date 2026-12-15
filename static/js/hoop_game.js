(function () {
    'use strict';

    const openBtn = document.getElementById('openHoopGameBtn');
    const modal = document.getElementById('hoopGameModal');
    const closeBtn = document.getElementById('closeHoopModalBtn');
    const soundBtn = document.getElementById('hoopSoundToggleBtn');
    const soundOnIcon = document.getElementById('hoopSoundOnIcon');
    const soundOffIcon = document.getElementById('hoopSoundOffIcon');
    const canvas = document.getElementById('hoopCourtCanvas');
    const stage = document.getElementById('hoopCourtStage');
    const fileInput = document.getElementById('hoopFileInput');
    const fileStripEl = document.getElementById('hoopFileStrip');
    const fileNameEl = document.getElementById('hoopSelectedFileName');
    const changeFileBtn = document.getElementById('hoopChangeFileBtn');
    const shotCountEl = document.getElementById('hoopShotCount');
    const errorBannerEl = document.getElementById('hoopErrorBanner');
    const errorTextEl = document.getElementById('hoopErrorText');

    if (!modal || !canvas || !fileInput) return;

    const ctx = canvas.getContext('2d');
    const MAX_PDF_BYTES = 5 * 1024 * 1024;

    /* ── Synthesized Web Audio Sound Engine + Clean Casual Game BGM ── */
    const Sound = (() => {
        let ac = null;
        let muted = false;
        let bgmActive = false;
        let bgmTimer = null;
        let bgmStep = 0;
        let nextNoteTime = 0;
        let bgmMaster = null;
        let bgmFilter = null;

        // Bright, gentle 116 BPM casual mini-game loop (32 eighth-note steps, F Major pentatonic)
        const STEP_SEC = 60 / 116 / 2;
        const MELODY = [
            523.25, 0, 659.25, 0, 783.99, 659.25, 587.33, 0,
            523.25, 0, 587.33, 659.25, 698.46, 0, 523.25, 0,
            587.33, 0, 698.46, 0, 880.00, 783.99, 698.46, 0,
            659.25, 587.33, 523.25, 0, 440.00, 523.25, 0, 0
        ];
        const BASS_LINE = [
            174.61, 0, 0, 174.61, 130.81, 0, 174.61, 0,
            164.81, 0, 0, 164.81, 123.47, 0, 164.81, 0,
            146.83, 0, 0, 146.83, 110.00, 0, 146.83, 0,
            130.81, 0, 196.00, 0, 130.81, 0, 0, 0
        ];

        function ensureCtx() {
            if (muted) return null;
            if (!ac) {
                const Ctx = window.AudioContext || window.webkitAudioContext;
                if (!Ctx) return null;
                ac = new Ctx();
            }
            if (!bgmMaster && ac) {
                bgmFilter = ac.createBiquadFilter();
                bgmFilter.type = 'lowpass';
                bgmFilter.frequency.value = 2800;
                bgmFilter.Q.value = 0.7;

                bgmMaster = ac.createGain();
                bgmMaster.gain.value = 0.0001;
                bgmFilter.connect(bgmMaster);
                bgmMaster.connect(ac.destination);
            }
            if (ac.state === 'suspended') {
                ac.resume().catch(() => {});
            }
            return ac;
        }

        function playGamePluck(c, freq, t) {
            // Pure marimba-like soft game pluck (fundamental sine + subtle octave overtone)
            const osc = c.createOscillator();
            const over = c.createOscillator();
            const g = c.createGain();
            const overG = c.createGain();

            osc.type = 'sine';
            osc.frequency.setValueAtTime(freq, t);

            over.type = 'triangle';
            over.frequency.setValueAtTime(freq * 2, t);
            overG.gain.setValueAtTime(0.18, t);

            g.gain.setValueAtTime(0.0001, t);
            g.gain.linearRampToValueAtTime(0.036, t + 0.008);
            g.gain.exponentialRampToValueAtTime(0.0001, t + 0.24);

            osc.connect(g);
            over.connect(overG);
            overG.connect(g);
            g.connect(bgmFilter);

            osc.start(t);
            over.start(t);
            osc.stop(t + 0.26);
            over.stop(t + 0.26);
        }

        function playCleanBass(c, freq, t) {
            const osc = c.createOscillator();
            const g = c.createGain();
            osc.type = 'sine';
            osc.frequency.setValueAtTime(freq, t);
            g.gain.setValueAtTime(0.0001, t);
            g.gain.linearRampToValueAtTime(0.044, t + 0.012);
            g.gain.exponentialRampToValueAtTime(0.0001, t + 0.26);
            osc.connect(g);
            g.connect(bgmFilter);
            osc.start(t);
            osc.stop(t + 0.28);
        }

        function playWoodTap(c, t) {
            // Soft clean tonal rim tap on offbeats (zero static/noise hiss)
            const osc = c.createOscillator();
            const g = c.createGain();
            osc.type = 'sine';
            osc.frequency.setValueAtTime(640, t);
            osc.frequency.exponentialRampToValueAtTime(380, t + 0.024);
            g.gain.setValueAtTime(0.0001, t);
            g.gain.linearRampToValueAtTime(0.014, t + 0.003);
            g.gain.exponentialRampToValueAtTime(0.0001, t + 0.035);
            osc.connect(g);
            g.connect(bgmFilter);
            osc.start(t);
            osc.stop(t + 0.04);
        }

        function scheduleBgm() {
            if (!bgmActive || muted || document.hidden) return;
            const c = ensureCtx();
            if (!c || c.state !== 'running') return;

            if (nextNoteTime < c.currentTime) {
                nextNoteTime = c.currentTime + 0.03;
            }
            const lookaheadEnd = c.currentTime + 0.14;
            while (nextNoteTime < lookaheadEnd) {
                const mel = MELODY[bgmStep];
                const bass = BASS_LINE[bgmStep];
                if (mel > 0) playGamePluck(c, mel, nextNoteTime);
                if (bass > 0) playCleanBass(c, bass, nextNoteTime);
                if (bgmStep % 4 === 2) playWoodTap(c, nextNoteTime);

                nextNoteTime += STEP_SEC;
                bgmStep = (bgmStep + 1) % MELODY.length;
            }
        }

        function startBgm() {
            if (muted || document.hidden) return;
            const c = ensureCtx();
            bgmActive = true;
            if (c && bgmMaster) {
                bgmMaster.gain.cancelScheduledValues(c.currentTime);
                bgmMaster.gain.setTargetAtTime(0.75, c.currentTime, 0.08);
            }
            if (!bgmTimer) {
                bgmStep = 0;
                nextNoteTime = c ? c.currentTime + 0.04 : 0;
                scheduleBgm();
                bgmTimer = window.setInterval(scheduleBgm, 35);
            }
        }

        function stopBgm() {
            bgmActive = false;
            if (bgmTimer) {
                window.clearInterval(bgmTimer);
                bgmTimer = null;
            }
            if (ac && bgmMaster) {
                bgmMaster.gain.cancelScheduledValues(ac.currentTime);
                bgmMaster.gain.setTargetAtTime(0.0001, ac.currentTime, 0.025);
            }
        }

        function noiseBurst(c, duration, filterType, freqStart, freqEnd, gainPeak, delay = 0) {
            const len = Math.max(1, Math.floor(c.sampleRate * duration));
            const buf = c.createBuffer(1, len, c.sampleRate);
            const data = buf.getChannelData(0);
            for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;

            const src = c.createBufferSource();
            src.buffer = buf;

            const filter = c.createBiquadFilter();
            filter.type = filterType;
            const t0 = c.currentTime + delay;
            filter.frequency.setValueAtTime(freqStart, t0);
            if (freqEnd && freqEnd !== freqStart) {
                filter.frequency.exponentialRampToValueAtTime(Math.max(40, freqEnd), t0 + duration);
            }
            filter.Q.value = 1.4;

            const g = c.createGain();
            g.gain.setValueAtTime(0.0001, t0);
            g.gain.linearRampToValueAtTime(gainPeak, t0 + 0.012);
            g.gain.exponentialRampToValueAtTime(0.0001, t0 + duration);

            src.connect(filter);
            filter.connect(g);
            g.connect(c.destination);
            src.start(t0);
            src.stop(t0 + duration + 0.02);
        }

        return {
            isMuted: () => muted,
            toggleMute: () => {
                muted = !muted;
                if (muted) stopBgm();
                else startBgm();
                return muted;
            },
            unlock: () => { ensureCtx(); if (!bgmActive && !muted) startBgm(); },
            startBgm,
            stopBgm,
            dribble(intensity = 1) {
                const c = ensureCtx();
                if (!c) return;
                const t = c.currentTime;
                const osc = c.createOscillator();
                const g = c.createGain();
                osc.type = 'sine';
                osc.frequency.setValueAtTime(145 * (0.9 + intensity * 0.15), t);
                osc.frequency.exponentialRampToValueAtTime(48, t + 0.09);
                const vol = Math.min(0.32, 0.16 * intensity);
                g.gain.setValueAtTime(vol, t);
                g.gain.exponentialRampToValueAtTime(0.001, t + 0.11);
                osc.connect(g);
                g.connect(c.destination);
                osc.start(t);
                osc.stop(t + 0.12);
                noiseBurst(c, 0.04, 'bandpass', 600, 350, 0.05 * intensity);
            },
            wallBounce(side = 'left', intensity = 0.7) {
                const c = ensureCtx();
                if (!c) return;
                const t = c.currentTime;
                const clamped = Math.max(0.28, Math.min(1, intensity));
                const panVal = side === 'left' ? -0.78 : 0.78;
                let dest = c.destination;
                if (typeof c.createStereoPanner === 'function') {
                    const panner = c.createStereoPanner();
                    panner.pan.setValueAtTime(panVal, t);
                    panner.connect(c.destination);
                    dest = panner;
                }
                const osc = c.createOscillator();
                const g = c.createGain();
                osc.type = 'triangle';
                osc.frequency.setValueAtTime(195 * (0.94 + clamped * 0.12), t);
                osc.frequency.exponentialRampToValueAtTime(62, t + 0.1);
                g.gain.setValueAtTime(0.2 * clamped, t);
                g.gain.exponentialRampToValueAtTime(0.001, t + 0.11);
                osc.connect(g);
                g.connect(dest);
                osc.start(t);
                osc.stop(t + 0.12);
                noiseBurst(c, 0.055, 'bandpass', 1050, 480, 0.085 * clamped);
            },
            shoot() {
                const c = ensureCtx();
                if (!c) return;
                noiseBurst(c, 0.14, 'bandpass', 500, 1400, 0.09);
            },
            backboard() {
                const c = ensureCtx();
                if (!c) return;
                const t = c.currentTime;
                const osc = c.createOscillator();
                const g = c.createGain();
                osc.type = 'triangle';
                osc.frequency.setValueAtTime(175, t);
                osc.frequency.exponentialRampToValueAtTime(68, t + 0.12);
                g.gain.setValueAtTime(0.24, t);
                g.gain.exponentialRampToValueAtTime(0.001, t + 0.14);
                osc.connect(g);
                g.connect(c.destination);
                osc.start(t);
                osc.stop(t + 0.15);
                noiseBurst(c, 0.06, 'lowpass', 900, 300, 0.09);
            },
            rim() {
                const c = ensureCtx();
                if (!c) return;
                const t = c.currentTime;
                [390, 655].forEach((freq, i) => {
                    const osc = c.createOscillator();
                    const g = c.createGain();
                    osc.type = i === 0 ? 'triangle' : 'sine';
                    osc.frequency.setValueAtTime(freq, t);
                    osc.frequency.exponentialRampToValueAtTime(freq * 0.92, t + 0.16);
                    g.gain.setValueAtTime(0.14, t);
                    g.gain.exponentialRampToValueAtTime(0.001, t + 0.17);
                    osc.connect(g);
                    g.connect(c.destination);
                    osc.start(t);
                    osc.stop(t + 0.18);
                });
            },
            swish() {
                const c = ensureCtx();
                if (!c) return;
                noiseBurst(c, 0.16, 'bandpass', 3200, 1400, 0.15, 0.0);
                noiseBurst(c, 0.18, 'bandpass', 2200, 950, 0.11, 0.05);
                // Bright celebratory winning fanfare chime
                const notes = [
                    { freq: 523.25, delay: 0.06, dur: 0.26, gain: 0.09 },
                    { freq: 659.25, delay: 0.13, dur: 0.26, gain: 0.09 },
                    { freq: 783.99, delay: 0.20, dur: 0.28, gain: 0.10 },
                    { freq: 1046.5, delay: 0.28, dur: 0.48, gain: 0.11 }
                ];
                notes.forEach(({ freq, delay, dur, gain }) => {
                    const t = c.currentTime + delay;
                    const osc = c.createOscillator();
                    const g = c.createGain();
                    osc.type = 'triangle';
                    osc.frequency.setValueAtTime(freq, t);
                    g.gain.setValueAtTime(0.0001, t);
                    g.gain.linearRampToValueAtTime(gain, t + 0.015);
                    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
                    osc.connect(g);
                    g.connect(c.destination);
                    osc.start(t);
                    osc.stop(t + dur + 0.03);
                });
            },
            miss() {
                const c = ensureCtx();
                if (!c) return;
                const steps = [
                    { f1: 310, f2: 255, delay: 0.0, dur: 0.15 },
                    { f1: 245, f2: 165, delay: 0.13, dur: 0.26 }
                ];
                steps.forEach(({ f1, f2, delay, dur }) => {
                    const t = c.currentTime + delay;
                    const osc = c.createOscillator();
                    const g = c.createGain();
                    osc.type = 'triangle';
                    osc.frequency.setValueAtTime(f1, t);
                    osc.frequency.exponentialRampToValueAtTime(f2, t + dur);
                    g.gain.setValueAtTime(0.0001, t);
                    g.gain.linearRampToValueAtTime(0.09, t + 0.015);
                    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
                    osc.connect(g);
                    g.connect(c.destination);
                    osc.start(t);
                    osc.stop(t + dur + 0.02);
                });
            },
            buzzer() {
                const c = ensureCtx();
                if (!c) return;
                const t = c.currentTime;
                [185, 220].forEach((freq) => {
                    const osc = c.createOscillator();
                    const g = c.createGain();
                    osc.type = 'triangle';
                    osc.frequency.setValueAtTime(freq, t);
                    osc.frequency.linearRampToValueAtTime(freq * 0.94, t + 0.34);
                    g.gain.setValueAtTime(0.0001, t);
                    g.gain.linearRampToValueAtTime(0.11, t + 0.02);
                    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.36);
                    osc.connect(g);
                    g.connect(c.destination);
                    osc.start(t);
                    osc.stop(t + 0.38);
                });
            },
            tickClock() {
                const c = ensureCtx();
                if (!c) return;
                const t = c.currentTime;
                const osc = c.createOscillator();
                const g = c.createGain();
                osc.type = 'sine';
                osc.frequency.setValueAtTime(880, t);
                g.gain.setValueAtTime(0.0001, t);
                g.gain.linearRampToValueAtTime(0.032, t + 0.004);
                g.gain.exponentialRampToValueAtTime(0.0001, t + 0.055);
                osc.connect(g);
                g.connect(c.destination);
                osc.start(t);
                osc.stop(t + 0.07);
            }
        };
    })();

    /* ── Game State ── */
    let W = 560, H = 440, dpr = 1;
    let rafId = null;
    let lastTs = 0;

    let selectedFile = null;
    let activeOnSelectFile = null;
    let shotAttempts = 0;
    const SHOT_CLOCK_MAX = 15;
    let shotClockRemaining = SHOT_CLOCK_MAX;
    let shotClockLastWhole = SHOT_CLOCK_MAX;
    let consecutiveMisses = 0;
    let manualOfferPending = false;
    let gamePhase = 'idle'; // 'idle' | 'ready' | 'aiming' | 'flying' | 'scored' | 'resetting' | 'returning'
    let resetTimer = 0;
    let returnElapsed = 0;
    const RETURN_DUR = 0.42;
    let returnStart = { x: 280, y: 356, scale: 1, spin: 0 };
    let scoredBannerAlpha = 0;
    let scoreFeedbackTitle = 'File uploaded successfully';
    let courtHintText = '';
    let idlePulsePhase = 0;
    let ballHintDismissed = false;
    let ballHintAlpha = 0;
    let scoredTimerId = null;
    let closingConfirmOpen = false;
    let confettiParticles = [];

    // Physics units (px & px/s in CSS pixel space)
    const GRAVITY = 1380;
    const BASE_RADIUS = 27;

    const hoop = {
        x: 280,
        y: 126,
        rimRadius: 43,
        boardW: 162,
        boardH: 108,
        boardY: 82,
        netHeight: 54,
        netShake: 0,
        netShakeVel: 0,
        rimImpulse: 0
    };

    const ball = {
        x: 280,
        y: 356,
        homeX: 280,
        homeY: 356,
        vx: 0,
        vy: 0,
        zDepth: 0,      // 0 = shooter spot, 1 = hoop depth
        scale: 1,
        spin: 0,
        vSpin: 0,
        hitBackboard: false,
        hitRim: false,
        scored: false,
        passedThroughRim: false,
        prevY: 356
    };

    const tag = {
        x: 280,
        y: 392,
        vx: 0,
        vy: 0,
        angle: 0
    };

    const drag = {
        active: false,
        pointerId: null,
        startX: 0,
        startY: 0,
        curX: 0,
        curY: 0,
        movedDist: 0,
        aimVx: 0,
        aimVy: 0,
        power: 0
    };

    function formatSize(bytes) {
        return bytes >= 1024 * 1024
            ? (bytes / (1024 * 1024)).toFixed(2) + ' MB'
            : Math.max(1, Math.round(bytes / 1024)) + ' KB';
    }

    function showError(msg) {
        if (!errorBannerEl || !errorTextEl) return;
        errorTextEl.textContent = msg;
        errorBannerEl.style.display = 'flex';
    }

    function clearError() {
        if (errorBannerEl) errorBannerEl.style.display = 'none';
    }

    function updateUiStrip() {
        if (shotCountEl) shotCountEl.textContent = String(shotAttempts);
        if (selectedFile) {
            if (fileStripEl) fileStripEl.style.display = 'flex';
            if (fileNameEl) fileNameEl.textContent = `${selectedFile.name} · ${formatSize(selectedFile.size)}`;
            if (changeFileBtn) changeFileBtn.style.display = 'inline-flex';
        } else {
            if (fileStripEl) fileStripEl.style.display = 'none';
            if (fileNameEl) fileNameEl.textContent = '';
            if (changeFileBtn) changeFileBtn.style.display = 'none';
        }
    }

    function layoutCourt() {
        if (!stage) return;
        const rect = stage.getBoundingClientRect();
        W = Math.max(300, Math.round(rect.width));
        H = Math.max(310, Math.round(rect.height));
        dpr = Math.min(window.devicePixelRatio || 1, 2.5);
        canvas.width = Math.round(W * dpr);
        canvas.height = Math.round(H * dpr);
        canvas.style.width = W + 'px';
        canvas.style.height = H + 'px';

        const compact = W < 440;
        hoop.x = W / 2;
        hoop.boardW = compact ? Math.min(156, W * 0.44) : 182;
        hoop.boardH = compact ? 104 : 118;
        hoop.boardY = Math.max(compact ? 68 : 62, Math.round(H * 0.16));
        hoop.y = hoop.boardY + hoop.boardH * 0.62;
        hoop.rimRadius = compact ? 37 : 43;
        hoop.netHeight = compact ? 50 : 58;

        ball.homeX = W / 2;
        ball.homeY = H - (compact ? 74 : 84);

        if (gamePhase === 'idle' || gamePhase === 'ready' || gamePhase === 'aiming') {
            ball.x = ball.homeX;
            ball.y = ball.homeY;
            ball.prevY = ball.y;
            ball.zDepth = 0;
            ball.scale = 1;
            tag.x = ball.x + 28;
            tag.y = ball.y + 8;
            tag.vx = 0;
            tag.vy = 0;
        }
    }

    function resetBallToHome() {
        ball.x = ball.homeX;
        ball.y = ball.homeY;
        ball.prevY = ball.homeY;
        ball.vx = 0;
        ball.vy = 0;
        ball.zDepth = 0;
        ball.scale = 1;
        ball.vSpin = 0;
        ball.hitBackboard = false;
        ball.hitRim = false;
        ball.scored = false;
        ball.passedThroughRim = false;
        tag.x = ball.homeX + 28;
        tag.y = ball.homeY + 8;
        tag.vx = 0;
        tag.vy = 0;
        tag.angle = 0.08;
        confettiParticles = [];
        gamePhase = selectedFile ? 'ready' : 'idle';
    }

    function handlePickedFile(file) {
        clearError();
        if (!file) return;
        const nameLower = (file.name || '').toLowerCase();
        const isPdf = (file.type && file.type.toLowerCase().includes('pdf')) || nameLower.endsWith('.pdf');
        if (!isPdf) {
            showError('Only PDF files are allowed.');
            return;
        }
        if (file.size > MAX_PDF_BYTES) {
            showError('File too large. Maximum PDF size is 5 MB.');
            return;
        }
        selectedFile = null;
        selectedFile = file;
        shotAttempts = 0;
        consecutiveMisses = 0;
        manualOfferPending = false;
        shotClockRemaining = SHOT_CLOCK_MAX;
        shotClockLastWhole = SHOT_CLOCK_MAX;
        scoredBannerAlpha = 0;
        ballHintDismissed = false;
        ballHintAlpha = 1;
        courtHintText = 'Drag backward from the ball to aim and shoot';
        resetBallToHome();
        updateUiStrip();
        Sound.dribble(0.8);
    }

    async function promptManualUploadAfterMisses() {
        if (manualOfferPending || closingConfirmOpen || !selectedFile) return;
        manualOfferPending = true;
        let attachManually = false;
        try {
            attachManually = (window.PyqDocScanner && typeof window.PyqDocScanner.confirm === 'function')
                ? await window.PyqDocScanner.confirm({
                    title: 'Upload Manually Instead?',
                    message: `You missed ${consecutiveMisses} shots in a row. Would you like to upload "${selectedFile.name}" directly to the form instead, or keep playing?`,
                    stayText: 'Keep Trying',
                    discardText: 'Upload Manually',
                    confirmVariant: 'primary'
                })
                : window.confirm(`Missed ${consecutiveMisses} shots. Attach "${selectedFile.name}" directly to the upload form instead?`);
        } finally {
            manualOfferPending = false;
        }
        if (attachManually && selectedFile) {
            const fileToAttach = selectedFile;
            const deliverCb = activeOnSelectFile;
            selectedFile = null;
            activeOnSelectFile = null;
            if (typeof deliverCb === 'function') {
                deliverCb(fileToAttach);
            } else if (window.PyqUploadBridge && typeof window.PyqUploadBridge.setScannedPdf === 'function') {
                window.PyqUploadBridge.setScannedPdf(fileToAttach);
            }
            try { fileInput.value = ''; } catch (_) {}
            closeHoopModal(true);
            return;
        }
        consecutiveMisses = 0;
        shotClockRemaining = SHOT_CLOCK_MAX;
        shotClockLastWhole = SHOT_CLOCK_MAX;
        courtHintText = 'Fresh 15s clock — pull straight back & release smoothly';
    }

    function triggerTimeoutAttempt() {
        drag.active = false;
        shotAttempts += 1;
        consecutiveMisses += 1;
        if (shotCountEl) shotCountEl.textContent = String(shotAttempts);
        Sound.buzzer();
        courtHintText = "Time's up! Shot clock reset — try another shot";

        if (gamePhase === 'flying') {
            ball.vx *= 0.45;
            ball.vy = Math.max(ball.vy, 120);
            resetTimer = 0.28;
            gamePhase = 'resetting';
        } else {
            ball.vx = 0;
            ball.vy = -170;
            resetTimer = 0.30;
            gamePhase = 'resetting';
        }
    }

    function spawnWinConfetti() {
        const colors = ['#ea580c', '#fb923c', '#f59e0b', '#2563eb', '#10b981', '#fef3c7', '#e0e7ff'];
        confettiParticles = [];
        const origins = [
            { x: hoop.x, y: hoop.y + 8, vxMin: -210, vxMax: 210, vyMin: -240, vyMax: -40, count: 22 },
            { x: W * 0.16, y: hoop.y + 72, vxMin: 60, vxMax: 240, vyMin: -320, vyMax: -140, count: 13 },
            { x: W * 0.84, y: hoop.y + 72, vxMin: -240, vxMax: -60, vyMin: -320, vyMax: -140, count: 13 }
        ];
        origins.forEach((o) => {
            for (let i = 0; i < o.count; i++) {
                const kind = i % 5 === 0 || i % 5 === 3 ? 'flower' : 'ribbon';
                confettiParticles.push({
                    kind,
                    x: o.x + (Math.random() - 0.5) * 14,
                    y: o.y + (Math.random() - 0.5) * 10,
                    vx: o.vxMin + Math.random() * (o.vxMax - o.vxMin),
                    vy: o.vyMin + Math.random() * (o.vyMax - o.vyMin),
                    size: kind === 'flower' ? (5.2 + Math.random() * 2.8) : (4.5 + Math.random() * 3.5),
                    color: colors[Math.floor(Math.random() * colors.length)],
                    rot: Math.random() * Math.PI * 2,
                    vRot: (Math.random() - 0.5) * 6.5,
                    tilt: Math.random() * Math.PI * 2,
                    vTilt: 3 + Math.random() * 5,
                    swayPhase: Math.random() * Math.PI * 2,
                    life: 0,
                    maxLife: 1.55 + Math.random() * 0.5
                });
            }
        });
    }

    /* ── Aim Calculation (pull-back slingshot) ── */
    function computeAimVelocity(dx, dy) {
        // User pulls down & sideways from ball/anchor; launch goes opposite vector (-dx, -dy)
        const maxPull = Math.min(180, H * 0.36);
        // Encourage natural downward pull -> upward throw
        const pullY = Math.max(0, dy);
        const rawDist = Math.hypot(dx, pullY);
        const clamped = Math.min(maxPull, rawDist);
        const norm = rawDist > 0.001 ? clamped / rawDist : 0;

        const ux = dx * norm;
        const uy = pullY * norm;

        const maxLaunchSpeed = Math.sqrt(2 * GRAVITY * (H * 0.88));
        const power = clamped / maxPull;
        const speedScale = maxLaunchSpeed / maxPull;

        const vx = -ux * speedScale * 0.78;
        const vy = -uy * speedScale;
        return { vx, vy, power };
    }

    /* ── Physics Step ── */
    function stepPhysics(dt) {
        idlePulsePhase += dt * 3.1;

        // Festive flower & confetti particle simulation
        if (confettiParticles.length) {
            for (let i = confettiParticles.length - 1; i >= 0; i--) {
                const p = confettiParticles[i];
                p.life += dt;
                if (p.life >= p.maxLife || p.y > H + 24) {
                    confettiParticles.splice(i, 1);
                    continue;
                }
                p.vx *= Math.pow(0.24, dt);
                p.vy = Math.min(230, p.vy + 430 * dt);
                p.x += (p.vx + Math.sin(p.swayPhase) * 24) * dt;
                p.y += p.vy * dt;
                p.rot += p.vRot * dt;
                p.tilt += p.vTilt * dt;
                p.swayPhase += dt * 4.6;
            }
        }

        if (ballHintDismissed && ballHintAlpha > 0) {
            ballHintAlpha = Math.max(0, ballHintAlpha - dt * 5.5);
        }

        // 15-second live shot clock countdown while PDF is active on the court
        if (selectedFile && !closingConfirmOpen && !manualOfferPending && (gamePhase === 'ready' || gamePhase === 'aiming' || gamePhase === 'flying')) {
            shotClockRemaining = Math.max(0, shotClockRemaining - dt);
            const whole = Math.ceil(shotClockRemaining);
            if (whole < shotClockLastWhole && whole > 0 && whole <= 3) {
                Sound.tickClock();
            }
            shotClockLastWhole = whole;
            if (shotClockRemaining <= 0) {
                shotClockRemaining = 0;
                triggerTimeoutAttempt();
                return;
            }
        }

        // Tethered PDF file spring physics (trails cleanly from seam without blocking bottom hint)
        if (selectedFile) {
            const effR = BASE_RADIUS * ball.scale;
            const knotX = ball.x + Math.cos(ball.spin + 0.5) * (effR * 0.72);
            const knotY = ball.y + Math.sin(ball.spin + 0.5) * (effR * 0.72);
            const atRest = (gamePhase === 'ready' || gamePhase === 'idle' || gamePhase === 'aiming');
            const targetX = knotX + (atRest ? 25 * ball.scale : -ball.vx * 0.032);
            const targetY = knotY + (atRest ? 10 * ball.scale : 24 * ball.scale);
            const stiffness = 135;
            const damping = 12;
            const ax = (targetX - tag.x) * stiffness - tag.vx * damping;
            const ay = (targetY - tag.y) * stiffness - tag.vy * damping;
            tag.vx += ax * dt;
            tag.vy += ay * dt;
            tag.x += tag.vx * dt;
            tag.y += tag.vy * dt;
            tag.angle = Math.max(-0.55, Math.min(0.55, (tag.x - knotX) * 0.016));
        }

        // Net spring recovery
        if (Math.abs(hoop.netShake) > 0.001 || Math.abs(hoop.netShakeVel) > 0.001) {
            const springF = -140 * hoop.netShake - 9.5 * hoop.netShakeVel;
            hoop.netShakeVel += springF * dt;
            hoop.netShake += hoop.netShakeVel * dt;
        } else {
            hoop.netShake = 0;
            hoop.netShakeVel = 0;
        }
        hoop.rimImpulse *= Math.pow(0.08, dt);

        if (gamePhase === 'scored') {
            scoredBannerAlpha = Math.min(1, scoredBannerAlpha + dt * 4.5);
            // Allow ball to finish dropping gracefully after scoring
            ball.prevY = ball.y;
            ball.vy += GRAVITY * dt;
            ball.x += ball.vx * dt;
            ball.y += ball.vy * dt;
            ball.spin += ball.vSpin * dt;

            const floorY = H - 34;
            const effR = BASE_RADIUS * ball.scale;
            if (ball.y + effR >= floorY) {
                ball.y = floorY - effR;
                if (Math.abs(ball.vy) > 95) {
                    ball.vy = -ball.vy * 0.52;
                    ball.vx *= 0.76;
                    Sound.dribble(Math.min(1, Math.abs(ball.vy) / 600));
                } else {
                    ball.vy = 0;
                    ball.vx *= 0.92;
                    ball.vSpin *= 0.9;
                }
            }
            return;
        }

        if (gamePhase === 'returning') {
            returnElapsed += dt;
            const t = Math.min(1, returnElapsed / RETURN_DUR);
            // Smooth ease-in-out glide back to home shooting spot
            const ease = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
            ball.x = returnStart.x + (ball.homeX - returnStart.x) * ease;
            ball.y = returnStart.y + (ball.homeY - returnStart.y) * ease;
            ball.scale = returnStart.scale + (1 - returnStart.scale) * ease;
            ball.spin = returnStart.spin + (ball.homeX - returnStart.x) * 0.03 * ease;
            if (t >= 1) {
                resetBallToHome();
                shotClockRemaining = SHOT_CLOCK_MAX;
                shotClockLastWhole = SHOT_CLOCK_MAX;
                if (consecutiveMisses >= 3) {
                    promptManualUploadAfterMisses();
                }
            }
            return;
        }

        if (gamePhase === 'resetting') {
            resetTimer -= dt;
            ball.prevY = ball.y;
            ball.vy += GRAVITY * dt;
            ball.x += ball.vx * dt;
            ball.y += ball.vy * dt;
            ball.spin += ball.vSpin * dt;
            const floorY = H - 28;
            const effR = BASE_RADIUS * ball.scale;
            if (ball.y + effR >= floorY) {
                ball.y = floorY - effR;
                if (Math.abs(ball.vy) > 100) {
                    ball.vy = -ball.vy * 0.55;
                    ball.vx *= 0.8;
                    Sound.dribble(0.5);
                } else {
                    ball.vy = 0;
                    ball.vx *= 0.9;
                }
            }
            if (resetTimer <= 0) {
                returnStart = { x: ball.x, y: ball.y, scale: ball.scale, spin: ball.spin };
                returnElapsed = 0;
                gamePhase = 'returning';
            }
            return;
        }

        if (gamePhase !== 'flying') return;

        ball.prevY = ball.y;
        ball.vy += GRAVITY * dt;
        ball.x += ball.vx * dt;
        ball.y += ball.vy * dt;
        ball.spin += ball.vSpin * dt;

        // Smooth perspective shrink as ball moves from shooterY toward hoop.y
        const tDepth = Math.max(0, Math.min(1, (ball.homeY - ball.y) / Math.max(120, ball.homeY - hoop.y)));
        ball.zDepth = ball.passedThroughRim ? Math.max(0.64, ball.zDepth) : tDepth;
        ball.scale = 1 - 0.36 * ball.zDepth;

        const effR = BASE_RADIUS * ball.scale;
        const rimLeftX = hoop.x - hoop.rimRadius;
        const rimRightX = hoop.x + hoop.rimRadius;

        // 1. Backboard Shooter-Box Bank Bounce (only when moving near backboard vertical band)
        const bankHalfW = hoop.boardW * 0.44;
        const bankTop = hoop.boardY + 6;
        const bankBottom = hoop.y - 4;
        if (!ball.passedThroughRim && !ball.hitBackboard && ball.vy < 180) {
            if (Math.abs(ball.x - hoop.x) <= bankHalfW && ball.y >= bankTop && ball.y <= bankBottom) {
                // Simulate banking off backboard toward rim when ball reaches upper backboard window near apex
                if (ball.prevY > bankBottom - 26 && ball.vy < 0 && Math.abs(ball.vy) < 380) {
                    ball.hitBackboard = true;
                    ball.vy = Math.abs(ball.vy) * 0.55 + 65;
                    ball.vx = (hoop.x - ball.x) * 1.1 + ball.vx * 0.35;
                    Sound.backboard();
                }
            }
        }

        // 2. Rim Left & Right Steel Post Collisions (circle-to-point elastic bounce)
        if (!ball.passedThroughRim) {
            const posts = [
                { px: rimLeftX, py: hoop.y, dir: -1 },
                { px: rimRightX, py: hoop.y, dir: 1 }
            ];
            for (const post of posts) {
                const dx = ball.x - post.px;
                const dy = ball.y - post.py;
                const dist = Math.hypot(dx, dy);
                const minDist = effR + 3.5;
                if (dist > 0 && dist < minDist) {
                    const nx = dx / dist;
                    const ny = dy / dist;
                    ball.x = post.px + nx * (minDist + 0.5);
                    ball.y = post.py + ny * (minDist + 0.5);

                    const dot = ball.vx * nx + ball.vy * ny;
                    if (dot < 0) {
                        const bounce = 0.68;
                        ball.vx -= (1 + bounce) * dot * nx;
                        ball.vy -= (1 + bounce) * dot * ny;
                        ball.vSpin = (Math.random() - 0.5) * 8 + ball.vx * 0.02;
                        hoop.rimImpulse = 1;
                        if (!ball.hitRim) {
                            ball.hitRim = true;
                            Sound.rim();
                        }
                    }
                }
            }
        }

        // 3. Scoring Check: crossing hoop.y downward inside rim opening!
        if (!ball.scored && ball.vy > 0 && ball.prevY <= hoop.y && ball.y >= hoop.y) {
            const innerMargin = effR * 0.42;
            if (ball.x > rimLeftX + innerMargin && ball.x < rimRightX - innerMargin) {
                ball.scored = true;
                ball.passedThroughRim = true;
                consecutiveMisses = 0;
                ball.vx *= 0.35;
                ball.vy = Math.max(ball.vy * 0.72, 220);
                // Guide smoothly down through net center
                ball.x += (hoop.x - ball.x) * 0.35;

                hoop.netShakeVel = (ball.x - hoop.x) * 0.12 + (ball.hitRim ? 1.8 : 3.2);
                hoop.netShake = 0.45;
                hoop.rimImpulse = 0.55;

                scoreFeedbackTitle = ball.hitBackboard ? 'Bank Shot' : (ball.hitRim ? 'Nice Shot' : 'Swish');
                gamePhase = 'scored';
                scoredBannerAlpha = 0;
                spawnWinConfetti();
                Sound.swish();

                // Deliver PDF cleanly to the upload form after celebration
                const fileToAttach = selectedFile;
                const deliverCb = activeOnSelectFile;
                if (scoredTimerId) {
                    window.clearTimeout(scoredTimerId);
                    scoredTimerId = null;
                }
                scoredTimerId = window.setTimeout(() => {
                    scoredTimerId = null;
                    selectedFile = null;
                    activeOnSelectFile = null;
                    if (typeof deliverCb === 'function') {
                        deliverCb(fileToAttach);
                    } else if (window.PyqUploadBridge && typeof window.PyqUploadBridge.setScannedPdf === 'function') {
                        window.PyqUploadBridge.setScannedPdf(fileToAttach);
                    }
                    try { fileInput.value = ''; } catch (_) {}
                    closeHoopModal(true);
                }, 1750);
                return;
            }
        }

        // 4. Out-of-bounds / Floor Bounce Miss Detection
        if (ball.x - effR < 10) {
            ball.x = 10 + effR;
            ball.vx = Math.abs(ball.vx) * 0.62;
            Sound.wallBounce('left', Math.min(1, Math.abs(ball.vx) / 360));
        } else if (ball.x + effR > W - 10) {
            ball.x = W - 10 - effR;
            ball.vx = -Math.abs(ball.vx) * 0.62;
            Sound.wallBounce('right', Math.min(1, Math.abs(ball.vx) / 360));
        }

        const floorY = H - 28;
        if (ball.y + effR >= floorY && ball.vy > 0) {
            ball.y = floorY - effR;
            ball.vy = -ball.vy * 0.54;
            ball.vx *= 0.78;
            Sound.dribble(Math.min(1, Math.abs(ball.vy) / 500));

            if (!ball.scored) {
                gamePhase = 'resetting';
                resetTimer = 0.45;
                consecutiveMisses += 1;
                Sound.miss();
                if (ball.hitRim) {
                    courtHintText = 'Rattled off the rim — try a slight arc adjustment';
                } else if (ball.x < hoop.x - hoop.rimRadius) {
                    courtHintText = 'Missed left — drag slightly right when pulling down';
                } else if (ball.x > hoop.x + hoop.rimRadius) {
                    courtHintText = 'Missed right — drag slightly left when pulling down';
                } else {
                    courtHintText = 'Just missed — pull back slightly further for higher arc';
                }
            }
        } else if (ball.y < -effR * 3 && ball.vy < 0) {
            // Way too hard over ceiling
            ball.vy = 140;
            courtHintText = 'Too much power — pull back a little less';
        }
    }

    /* ── Rendering ── */
    function drawRoundRect(x, y, w, h, r) {
        const rr = Math.min(r, w / 2, h / 2);
        ctx.beginPath();
        ctx.moveTo(x + rr, y);
        ctx.arcTo(x + w, y, x + w, y + h, rr);
        ctx.arcTo(x + w, y + h, x, y + h, rr);
        ctx.arcTo(x, y + h, x, y, rr);
        ctx.arcTo(x, y, x + w, y, rr);
        ctx.closePath();
    }

    function drawSideMiniBall(cx, cy, r) {
        ctx.save();
        ctx.translate(cx, cy);
        const grad = ctx.createRadialGradient(-r * 0.3, -r * 0.3, r * 0.1, 0, 0, r);
        grad.addColorStop(0, '#fed7aa');
        grad.addColorStop(0.6, '#fb923c');
        grad.addColorStop(1, '#c2410c');
        ctx.globalAlpha = 0.72;
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(0, 0, r, 0, Math.PI * 2);
        ctx.fill();

        ctx.strokeStyle = 'rgba(51, 65, 85, 0.55)';
        ctx.lineWidth = Math.max(1, r * 0.11);
        ctx.beginPath();
        ctx.arc(0, 0, r, 0, Math.PI * 2);
        ctx.moveTo(-r, 0);
        ctx.lineTo(r, 0);
        ctx.moveTo(0, -r);
        ctx.lineTo(0, r);
        ctx.stroke();
        ctx.restore();
    }

    function drawCourtBackground() {
        // Architectural studio gradient floor & wall
        const bgGrad = ctx.createLinearGradient(0, 0, 0, H);
        bgGrad.addColorStop(0, '#eef2f6');
        bgGrad.addColorStop(0.48, '#f8fafc');
        bgGrad.addColorStop(1, '#e2e8f0');
        ctx.fillStyle = bgGrad;
        ctx.fillRect(0, 0, W, H);

        const horizonY = hoop.boardY + hoop.boardH + 30;

        // Subtle vertical gym wall architectural seam panels + upper arena header band
        ctx.fillStyle = 'rgba(226, 232, 240, 0.45)';
        ctx.fillRect(0, 0, W, 16);
        ctx.strokeStyle = 'rgba(148, 163, 184, 0.24)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(0, 16.5);
        ctx.lineTo(W, 16.5);
        ctx.stroke();

        ctx.strokeStyle = 'rgba(148, 163, 184, 0.16)';
        ctx.lineWidth = 1;
        [0.14, 0.28, 0.72, 0.86].forEach((frac) => {
            const px = Math.round(W * frac) + 0.5;
            ctx.beginPath();
            ctx.moveTo(px, 17);
            ctx.lineTo(px, horizonY);
            ctx.stroke();
        });

        // Overhead studio spotlight around hoop
        const spot = ctx.createRadialGradient(hoop.x, hoop.y - 10, 18, hoop.x, hoop.y + 40, W * 0.58);
        spot.addColorStop(0, 'rgba(255, 255, 255, 0.94)');
        spot.addColorStop(1, 'rgba(255, 255, 255, 0)');
        ctx.fillStyle = spot;
        ctx.fillRect(0, 0, W, H);

        // Sturdy steel backboard wall-mount stanchion behind backboard
        ctx.save();
        ctx.fillStyle = '#cbd5e1';
        ctx.strokeStyle = '#94a3b8';
        ctx.lineWidth = 1.2;
        const postW = 12;
        drawRoundRect(hoop.x - postW / 2, 16, postW, Math.max(20, hoop.boardY - 12), 2);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#94a3b8';
        drawRoundRect(hoop.x - 18, hoop.boardY + hoop.boardH * 0.52, 36, 10, 3);
        ctx.fill();
        ctx.restore();

        // Court wall wainscot trim strip & horizon baseline
        ctx.fillStyle = 'rgba(203, 213, 225, 0.42)';
        ctx.fillRect(0, horizonY - 4, W, 4);
        ctx.strokeStyle = 'rgba(148, 163, 184, 0.38)';
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.moveTo(0, horizonY);
        ctx.lineTo(W, horizonY);
        ctx.stroke();

        // Subtle perspective court plank lines
        ctx.strokeStyle = 'rgba(148, 163, 184, 0.13)';
        ctx.lineWidth = 1;
        for (let row = 1; row <= 6; row++) {
            const frac = (row * row) / 36;
            const y = horizonY + frac * (H - horizonY - 10);
            ctx.beginPath();
            ctx.moveTo(10, y);
            ctx.lineTo(W - 10, y);
            ctx.stroke();
        }

        // Outer perspective court sideline borders
        ctx.strokeStyle = 'rgba(148, 163, 184, 0.3)';
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.moveTo(22, horizonY);
        ctx.lineTo(10, H - 10);
        ctx.moveTo(W - 22, horizonY);
        ctx.lineTo(W - 10, H - 10);
        ctx.stroke();

        // Sweeping 3-point arc framing the court
        const threeRx = Math.min(W * 0.44, 248);
        const threeRy = Math.max(76, (H - horizonY) * 0.62);
        ctx.strokeStyle = 'rgba(148, 163, 184, 0.30)';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.ellipse(W / 2, horizonY - 4, threeRx, threeRy, 0, 0.12 * Math.PI, 0.88 * Math.PI);
        ctx.stroke();

        // Perspective basketball key trapezoid on court floor
        const topHalf = hoop.boardW * 0.56;
        const botHalf = Math.min(W * 0.34, 172);
        ctx.fillStyle = 'rgba(226, 232, 240, 0.42)';
        ctx.strokeStyle = 'rgba(148, 163, 184, 0.42)';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(W / 2 - topHalf, horizonY);
        ctx.lineTo(W / 2 + topHalf, horizonY);
        ctx.lineTo(W / 2 + botHalf, H - 12);
        ctx.lineTo(W / 2 - botHalf, H - 12);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();

        // Free-throw lane hash ticks along key boundaries
        [0.28, 0.52, 0.74].forEach((t) => {
            const hy = horizonY + t * (H - 12 - horizonY);
            const halfW = topHalf + t * (botHalf - topHalf);
            const tick = 5 + t * 3;
            ctx.beginPath();
            ctx.moveTo(W / 2 - halfW - tick, hy);
            ctx.lineTo(W / 2 - halfW, hy);
            ctx.moveTo(W / 2 + halfW, hy);
            ctx.lineTo(W / 2 + halfW + tick, hy);
            ctx.stroke();
        });

        // Subtle free-throw arc on floor
        ctx.strokeStyle = 'rgba(148, 163, 184, 0.34)';
        ctx.beginPath();
        ctx.ellipse(W / 2, H - 46, botHalf * 0.62, 24, 0, Math.PI, Math.PI * 2);
        ctx.stroke();
    }

    function drawCourtSideItems() {
        const horizonY = hoop.boardY + hoop.boardH + 30;
        const leftGap = (hoop.x - hoop.boardW / 2);
        const s = Math.min(1, Math.max(0.56, leftGap / 138));
        const showBench = W >= 400;

        /* ── Left Flank: Matte-Slate Ball Rack + Sideline Bench ── */
        ctx.save();
        const rackW = 42 * s;
        const rackH = 44 * s;
        const rackX = Math.max(14, (leftGap - rackW) * 0.42);
        const rackBottomY = horizonY + 24 * s;
        const rackTopY = rackBottomY - rackH;

        // Soft cast shadow under rack
        ctx.fillStyle = 'rgba(15, 23, 42, 0.08)';
        ctx.beginPath();
        ctx.ellipse(rackX + rackW * 0.5, rackBottomY + 2, rackW * 0.58, 4.5 * s, 0, 0, Math.PI * 2);
        ctx.fill();

        // Spare muted basketballs resting on top & lower shelf
        const miniR = 8.5 * s;
        drawSideMiniBall(rackX + rackW * 0.30, rackTopY + 5 * s, miniR);
        drawSideMiniBall(rackX + rackW * 0.72, rackTopY + 5 * s, miniR);
        drawSideMiniBall(rackX + rackW * 0.50, rackTopY + rackH * 0.52, miniR);

        // Rack frame uprights and crossbar rails
        ctx.strokeStyle = '#64748b';
        ctx.lineWidth = Math.max(1.4, 2 * s);
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(rackX + 4 * s, rackTopY + 6 * s);
        ctx.lineTo(rackX + 4 * s, rackBottomY);
        ctx.moveTo(rackX + rackW - 4 * s, rackTopY + 6 * s);
        ctx.lineTo(rackX + rackW - 4 * s, rackBottomY);
        ctx.moveTo(rackX + 2 * s, rackTopY + 12 * s);
        ctx.lineTo(rackX + rackW - 2 * s, rackTopY + 12 * s);
        ctx.moveTo(rackX + 4 * s, rackTopY + rackH * 0.66);
        ctx.lineTo(rackX + rackW - 4 * s, rackTopY + rackH * 0.66);
        ctx.moveTo(rackX + 2 * s, rackBottomY - 2 * s);
        ctx.lineTo(rackX + rackW - 2 * s, rackBottomY - 2 * s);
        ctx.stroke();

        // Compact sideline court bench & folded towel (desktop/tablet)
        if (showBench) {
            const benchW = 54 * s;
            const benchH = 16 * s;
            const bx = Math.max(14, rackX + rackW + 10 * s);
            if (bx + benchW < W / 2 - hoop.boardW * 0.54) {
                const byFloor = rackBottomY + 26 * s;
                ctx.fillStyle = 'rgba(15, 23, 42, 0.08)';
                ctx.beginPath();
                ctx.ellipse(bx + benchW / 2, byFloor + 2, benchW * 0.54, 4.5 * s, 0, 0, Math.PI * 2);
                ctx.fill();

                ctx.strokeStyle = '#64748b';
                ctx.lineWidth = 1.8 * s;
                ctx.beginPath();
                ctx.moveTo(bx + 7 * s, byFloor - benchH + 5 * s);
                ctx.lineTo(bx + 7 * s, byFloor);
                ctx.moveTo(bx + benchW - 7 * s, byFloor - benchH + 5 * s);
                ctx.lineTo(bx + benchW - 7 * s, byFloor);
                ctx.stroke();

                ctx.fillStyle = '#cbd5e1';
                ctx.strokeStyle = '#64748b';
                ctx.lineWidth = 1.4 * s;
                drawRoundRect(bx, byFloor - benchH, benchW, 6.5 * s, 2.5 * s);
                ctx.fill();
                ctx.stroke();

                // Folded white athletic towel on bench
                ctx.fillStyle = '#ffffff';
                ctx.strokeStyle = '#94a3b8';
                ctx.lineWidth = 1.1 * s;
                drawRoundRect(bx + 9 * s, byFloor - benchH - 5 * s, 18 * s, 5.5 * s, 2 * s);
                ctx.fill();
                ctx.stroke();
            }
        }
        ctx.restore();

        /* ── Right Flank: Wall-Mounted 24s Shot Clock + Hydration Stand ── */
        ctx.save();
        const rightStart = hoop.x + hoop.boardW / 2;
        const rightGap = W - rightStart;

        // 1. Sleek 15-second live shot clock mounted on right wall (classic warm orange digits, no underline)
        const scW = Math.min(54 * s, rightGap - 18);
        if (scW >= 32) {
            const scH = scW * 0.72;
            const scX = rightStart + (rightGap - scW) * 0.52;
            const scY = hoop.boardY + 18;
            const clockNum = selectedFile ? Math.max(0, Math.ceil(shotClockRemaining)) : SHOT_CLOCK_MAX;

            // Mounting bracket to ceiling/wall
            ctx.fillStyle = '#cbd5e1';
            ctx.fillRect(scX + scW * 0.5 - 3 * s, 0, 6 * s, scY + 3);

            // Outer housing + subtle shadow
            ctx.shadowColor = 'rgba(15, 23, 42, 0.14)';
            ctx.shadowBlur = 10;
            ctx.shadowOffsetY = 4;
            ctx.fillStyle = '#1e293b';
            drawRoundRect(scX, scY, scW, scH, 6 * s);
            ctx.fill();
            ctx.shadowColor = 'transparent';

            ctx.strokeStyle = '#475569';
            ctx.lineWidth = 1.3;
            drawRoundRect(scX, scY, scW, scH, 6 * s);
            ctx.stroke();

            // Inner LED slate face
            const pad = 4 * s;
            ctx.fillStyle = '#0f172a';
            drawRoundRect(scX + pad, scY + pad, scW - pad * 2, scH - pad * 2, 3.5 * s);
            ctx.fill();

            ctx.fillStyle = '#fb923c';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.font = `800 ${Math.max(12, Math.round(17 * s))}px "Space Grotesk", "Plus Jakarta Sans", monospace`;
            ctx.fillText(String(clockNum).padStart(2, '0'), scX + scW / 2, scY + scH / 2 + 0.5);
        }

        // 2. Right floor hydration & equipment side table
        const standW = 34 * s;
        const standH = 26 * s;
        const stX = Math.min(W - standW - 14, rightStart + Math.max(14, (rightGap - standW) * 0.56));
        const stFloor = horizonY + 26 * s;

        ctx.fillStyle = 'rgba(15, 23, 42, 0.08)';
        ctx.beginPath();
        ctx.ellipse(stX + standW / 2, stFloor + 2, standW * 0.56, 4.2 * s, 0, 0, Math.PI * 2);
        ctx.fill();

        // Stand legs & tabletop
        ctx.strokeStyle = '#64748b';
        ctx.lineWidth = 1.7 * s;
        ctx.beginPath();
        ctx.moveTo(stX + 5 * s, stFloor - standH + 4 * s);
        ctx.lineTo(stX + 5 * s, stFloor);
        ctx.moveTo(stX + standW - 5 * s, stFloor - standH + 4 * s);
        ctx.lineTo(stX + standW - 5 * s, stFloor);
        ctx.stroke();

        ctx.fillStyle = '#e2e8f0';
        ctx.strokeStyle = '#64748b';
        ctx.lineWidth = 1.3 * s;
        drawRoundRect(stX, stFloor - standH, standW, 5 * s, 2 * s);
        ctx.fill();
        ctx.stroke();

        // Insulated sports bottle on stand
        const botX = stX + 7 * s;
        const botY = stFloor - standH - 17 * s;
        ctx.fillStyle = '#334155';
        drawRoundRect(botX, botY + 3 * s, 8.5 * s, 14 * s, 2.5 * s);
        ctx.fill();
        ctx.fillStyle = '#ea580c';
        drawRoundRect(botX + 1 * s, botY, 6.5 * s, 4 * s, 1.5 * s);
        ctx.fill();

        // Neat stacked gym towels next to bottle
        ctx.fillStyle = '#ffffff';
        ctx.strokeStyle = '#94a3b8';
        ctx.lineWidth = 1.1 * s;
        drawRoundRect(stX + 18 * s, stFloor - standH - 5 * s, 12 * s, 5 * s, 1.8 * s);
        ctx.fill();
        ctx.stroke();
        ctx.restore();
    }

    function drawBackboard() {
        const bx = hoop.x - hoop.boardW / 2;
        const by = hoop.boardY;
        const bw = hoop.boardW;
        const bh = hoop.boardH;

        // Heavy-duty mounting post & diagonal truss braces behind top of board
        ctx.strokeStyle = '#94a3b8';
        ctx.lineWidth = 4;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(hoop.x, Math.max(0, by - 24));
        ctx.lineTo(hoop.x - 34, by + 12);
        ctx.moveTo(hoop.x, Math.max(0, by - 24));
        ctx.lineTo(hoop.x + 34, by + 12);
        ctx.stroke();
        ctx.fillStyle = '#cbd5e1';
        ctx.fillRect(hoop.x - 10, 0, 20, by + 6);
        ctx.strokeStyle = '#94a3b8';
        ctx.lineWidth = 1.2;
        ctx.strokeRect(hoop.x - 10, -1, 20, by + 7);

        // Soft cast shadow on wall
        ctx.save();
        ctx.shadowColor = 'rgba(15, 23, 42, 0.16)';
        ctx.shadowBlur = 24;
        ctx.shadowOffsetY = 10;
        ctx.fillStyle = '#ffffff';
        drawRoundRect(bx, by, bw, bh, 12);
        ctx.fill();
        ctx.restore();

        // Tempered acrylic backboard glass fill + subtle diagonal reflection sheen
        ctx.save();
        drawRoundRect(bx, by, bw, bh, 12);
        ctx.clip();

        const glassGrad = ctx.createLinearGradient(bx, by, bx + bw, by + bh);
        glassGrad.addColorStop(0, '#ffffff');
        glassGrad.addColorStop(0.55, '#f8fafc');
        glassGrad.addColorStop(1, '#eef2f6');
        ctx.fillStyle = glassGrad;
        ctx.fillRect(bx, by, bw, bh);

        // Crisp subtle diagonal tempered-glass light sheen
        ctx.fillStyle = 'rgba(255, 255, 255, 0.72)';
        ctx.beginPath();
        ctx.moveTo(bx + bw * 0.12, by);
        ctx.lineTo(bx + bw * 0.30, by);
        ctx.lineTo(bx + bw * 0.08, by + bh);
        ctx.lineTo(bx - bw * 0.04, by + bh);
        ctx.closePath();
        ctx.fill();

        // Athletic dark charcoal protective bottom pad bar (real arena backboard detail)
        const padH = 9;
        ctx.fillStyle = '#334155';
        ctx.fillRect(bx, by + bh - padH, bw, padH);
        ctx.fillStyle = '#475569';
        ctx.fillRect(bx, by + bh - padH, bw, 2);
        ctx.restore();

        // Backboard aluminum perimeter frame & inner highlight bevel
        ctx.strokeStyle = '#cbd5e1';
        ctx.lineWidth = 2.6;
        drawRoundRect(bx, by, bw, bh, 12);
        ctx.stroke();

        ctx.strokeStyle = 'rgba(255, 255, 255, 0.9)';
        ctx.lineWidth = 1.3;
        drawRoundRect(bx + 3, by + 3, bw - 6, bh - padH - 4, 9);
        ctx.stroke();

        // Corner mounting hardware rivets
        const inset = 10;
        ctx.fillStyle = '#94a3b8';
        [
            [bx + inset, by + inset],
            [bx + bw - inset, by + inset]
        ].forEach(([rx, ry]) => {
            ctx.beginPath();
            ctx.arc(rx, ry, 2.2, 0, Math.PI * 2);
            ctx.fill();
        });

        // Shooter's inner target box cleanly framed inside backboard
        const sqW = bw * 0.42;
        const sqH = bh * 0.40;
        const sqX = hoop.x - sqW / 2;
        const sqY = Math.max(by + 12, hoop.y - sqH + 2);
        ctx.strokeStyle = '#ea580c';
        ctx.lineWidth = 2.5;
        drawRoundRect(sqX, sqY, sqW, sqH, 4);
        ctx.stroke();

        // Pro breakaway spring bracket plate + bolts
        ctx.fillStyle = '#9a3412';
        drawRoundRect(hoop.x - 12, hoop.y - 8, 24, 13, 3);
        ctx.fill();
        ctx.fillStyle = '#ea580c';
        drawRoundRect(hoop.x - 9, hoop.y - 6, 18, 9, 2);
        ctx.fill();
        ctx.fillStyle = '#fed7aa';
        ctx.beginPath();
        ctx.arc(hoop.x - 5.5, hoop.y - 1.5, 1.3, 0, Math.PI * 2);
        ctx.arc(hoop.x + 5.5, hoop.y - 1.5, 1.3, 0, Math.PI * 2);
        ctx.fill();
    }

    function drawRimBack() {
        const shakeY = hoop.rimImpulse * 2.2;
        ctx.save();
        // Rear tubular steel rim shadow & core
        ctx.strokeStyle = '#7c2d12';
        ctx.lineWidth = 5.5;
        ctx.beginPath();
        ctx.ellipse(hoop.x, hoop.y + shakeY, hoop.rimRadius, 10, 0, Math.PI, Math.PI * 2);
        ctx.stroke();

        ctx.strokeStyle = '#c2410c';
        ctx.lineWidth = 2.2;
        ctx.beginPath();
        ctx.ellipse(hoop.x, hoop.y + shakeY - 0.8, hoop.rimRadius - 0.6, 9.2, 0, Math.PI, Math.PI * 2);
        ctx.stroke();

        // Subtle rear net mesh lines visible behind front plane for 3D depth
        const r = hoop.rimRadius;
        const rBot = r * 0.56;
        const y0 = hoop.y + shakeY;
        const swayX = hoop.netShake * 10;
        const yBot = y0 + hoop.netHeight + Math.abs(hoop.netShake) * 7;
        ctx.strokeStyle = 'rgba(148, 163, 184, 0.36)';
        ctx.lineWidth = 1.25;
        ctx.beginPath();
        const backCols = 6;
        for (let i = 0; i < backCols; i++) {
            const a1 = Math.PI + (Math.PI * i) / backCols;
            const a2 = Math.PI + (Math.PI * (i + 1)) / backCols;
            const xTop1 = hoop.x - Math.cos(a1) * (r - 4);
            const yTop1 = y0 + Math.sin(a1) * 7;
            const xTop2 = hoop.x - Math.cos(a2) * (r - 4);
            const yTop2 = y0 + Math.sin(a2) * 7;
            const xBot1 = hoop.x - Math.cos(a1) * rBot + swayX;
            const xBot2 = hoop.x - Math.cos(a2) * rBot + swayX;
            ctx.moveTo(xTop1, yTop1);
            ctx.lineTo(xBot2, yBot - 4);
            ctx.moveTo(xTop2, yTop2);
            ctx.lineTo(xBot1, yBot - 4);
        }
        ctx.stroke();
        ctx.restore();
    }

    function drawRimFrontAndNet() {
        const shakeY = hoop.rimImpulse * 2.2;
        const r = hoop.rimRadius;
        const y0 = hoop.y + shakeY;
        const swayX = hoop.netShake * 11;
        const stretchY = Math.abs(hoop.netShake) * 8;
        const nh = hoop.netHeight + stretchY;
        const rBot = r * 0.56;
        const rWaist = r * 0.52;

        // Layered realistic braided nylon net mesh (rim hooks -> upper tier -> pinched waist -> bottom knots)
        ctx.save();
        const cols = 8;
        const hookPts = [];
        const upperPts = [];
        const waistPts = [];
        const botPts = [];

        for (let i = 0; i <= cols; i++) {
            const frac = i / cols;
            const ang = Math.PI * frac;
            const cos = Math.cos(ang);
            const sin = Math.sin(ang);

            hookPts.push([hoop.x - cos * (r - 2.5), y0 + sin * 8.5 + 1.5]);
            upperPts.push([hoop.x - cos * (r * 0.80) + swayX * 0.28, y0 + nh * 0.28 + sin * 6.5]);
            waistPts.push([hoop.x - cos * rWaist + swayX * 0.68, y0 + nh * 0.65 + sin * 4.5]);
            botPts.push([hoop.x - cos * rBot + swayX, y0 + nh + sin * 3.8]);
        }

        // Subtle inner cord shadow layer for volume
        ctx.strokeStyle = 'rgba(100, 116, 139, 0.36)';
        ctx.lineWidth = 2.1;
        ctx.lineCap = 'round';
        ctx.beginPath();
        for (let i = 0; i < cols; i++) {
            ctx.moveTo(hookPts[i][0], hookPts[i][1]);
            ctx.lineTo(upperPts[i + 1][0], upperPts[i + 1][1]);
            ctx.moveTo(hookPts[i + 1][0], hookPts[i + 1][1]);
            ctx.lineTo(upperPts[i][0], upperPts[i][1]);

            ctx.moveTo(upperPts[i][0], upperPts[i][1]);
            ctx.lineTo(waistPts[i + 1][0], waistPts[i + 1][1]);
            ctx.moveTo(upperPts[i + 1][0], upperPts[i + 1][1]);
            ctx.lineTo(waistPts[i][0], waistPts[i][1]);

            ctx.moveTo(waistPts[i][0], waistPts[i][1]);
            ctx.lineTo(botPts[i + 1][0], botPts[i + 1][1]);
            ctx.moveTo(waistPts[i + 1][0], waistPts[i + 1][1]);
            ctx.lineTo(botPts[i][0], botPts[i][1]);
        }
        ctx.stroke();

        // Crisp bright braided cord foreground pass
        ctx.strokeStyle = '#cbd5e1';
        ctx.lineWidth = 1.35;
        ctx.stroke();

        // Bottom hem cord & woven intersection knots
        ctx.strokeStyle = '#94a3b8';
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        for (let i = 0; i <= cols; i++) {
            if (i === 0) ctx.moveTo(botPts[i][0], botPts[i][1]);
            else ctx.lineTo(botPts[i][0], botPts[i][1]);
        }
        ctx.stroke();

        ctx.fillStyle = '#cbd5e1';
        for (let i = 0; i <= cols; i++) {
            ctx.beginPath();
            ctx.arc(waistPts[i][0], waistPts[i][1], 1.35, 0, Math.PI * 2);
            ctx.arc(botPts[i][0], botPts[i][1], 1.5, 0, Math.PI * 2);
            ctx.fill();
        }
        ctx.restore();

        // Front steel rim + underside net tie loops
        ctx.save();
        // Metallic wire hooks welded under front rim
        ctx.strokeStyle = '#9a3412';
        ctx.lineWidth = 1.6;
        for (let i = 1; i < cols; i++) {
            const hx = hookPts[i][0];
            const hy = hookPts[i][1];
            ctx.beginPath();
            ctx.arc(hx, hy - 0.5, 2.2, 0, Math.PI);
            ctx.stroke();
        }

        // Rim underside shadow thickness
        ctx.strokeStyle = '#9a3412';
        ctx.lineWidth = 6.2;
        ctx.beginPath();
        ctx.ellipse(hoop.x, y0 + 1.2, r, 10, 0, 0, Math.PI);
        ctx.stroke();

        // Main orange powder-coated rim bar
        ctx.strokeStyle = '#ea580c';
        ctx.lineWidth = 4.6;
        ctx.beginPath();
        ctx.ellipse(hoop.x, y0, r, 10, 0, 0, Math.PI);
        ctx.stroke();

        // Top specular rim gleam
        ctx.strokeStyle = 'rgba(255, 237, 213, 0.72)';
        ctx.lineWidth = 1.3;
        ctx.beginPath();
        ctx.ellipse(hoop.x, y0 - 1.3, r - 1, 8.8, 0, 0.14, Math.PI - 0.14);
        ctx.stroke();
        ctx.restore();
    }

    function drawAimTrajectory() {
        if (gamePhase !== 'aiming' || drag.power < 0.08) return;

        ctx.save();
        // Subtle elastic pull-back guide from home spot to pulled ball
        const pullDist = Math.hypot(ball.x - ball.homeX, ball.y - ball.homeY);
        if (pullDist > 2) {
            ctx.strokeStyle = 'rgba(99, 102, 241, 0.28)';
            ctx.lineWidth = 2;
            ctx.setLineDash([4, 4]);
            ctx.beginPath();
            ctx.moveTo(ball.homeX, ball.homeY);
            ctx.lineTo(ball.x, ball.y);
            ctx.stroke();
            ctx.setLineDash([]);
        }

        let px = ball.x;
        let py = ball.y;
        let vx = drag.aimVx;
        let vy = drag.aimVy;
        const stepDt = 0.03;

        // Graduated glowing trajectory arc (amber -> indigo)
        for (let i = 1; i <= 20; i++) {
            vy += GRAVITY * stepDt;
            px += vx * stepDt;
            py += vy * stepDt;
            if (py < hoop.boardY - 32 || py > H) break;

            const t = i / 20;
            const alpha = (1 - t * 0.72) * 0.85;
            const radius = Math.max(2.0, (1 - t * 0.52) * 4.5);
            const rCol = Math.round(234 + (79 - 234) * t);
            const gCol = Math.round(88 + (70 - 88) * t);
            const bCol = Math.round(12 + (229 - 12) * t);

            ctx.fillStyle = `rgba(${rCol}, ${gCol}, ${bCol}, ${(alpha * 0.24).toFixed(3)})`;
            ctx.beginPath();
            ctx.arc(px, py, radius + 2.4, 0, Math.PI * 2);
            ctx.fill();

            ctx.fillStyle = `rgba(${rCol}, ${gCol}, ${bCol}, ${alpha.toFixed(3)})`;
            ctx.beginPath();
            ctx.arc(px, py, radius, 0, Math.PI * 2);
            ctx.fill();
        }

        // Power ring + subtle power % pill beside ball
        const ringR = BASE_RADIUS + 11;
        ctx.strokeStyle = 'rgba(234, 88, 12, 0.16)';
        ctx.lineWidth = 3.5;
        ctx.beginPath();
        ctx.arc(ball.x, ball.y, ringR, 0, Math.PI * 2);
        ctx.stroke();

        const ringGrad = ctx.createLinearGradient(ball.x - ringR, ball.y - ringR, ball.x + ringR, ball.y + ringR);
        ringGrad.addColorStop(0, '#f97316');
        ringGrad.addColorStop(1, '#4f46e5');
        ctx.strokeStyle = ringGrad;
        ctx.lineWidth = 3.5;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.arc(ball.x, ball.y, ringR, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * drag.power);
        ctx.stroke();

        const pctText = `${Math.round(drag.power * 100)}%`;
        ctx.font = '700 11px "Space Grotesk", "Plus Jakarta Sans", sans-serif';
        const pw = ctx.measureText(pctText).width + 14;
        const pxPill = ball.x - ringR - pw - 8;
        const pyPill = ball.y - 11;
        if (pxPill > 8) {
            ctx.fillStyle = 'rgba(15, 23, 42, 0.86)';
            drawRoundRect(pxPill, pyPill, pw, 22, 6);
            ctx.fill();
            ctx.fillStyle = '#ffffff';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(pctText, pxPill + pw / 2, pyPill + 11.5);
        }
        ctx.restore();
    }

    function drawBasketball() {
        const r = BASE_RADIUS * ball.scale;
        const floorY = H - 28;
        const distFromFloor = Math.max(0, floorY - (ball.y + r));

        // Realistic elliptical shadow on court floor directly underneath ball
        const shadowScale = Math.max(0.35, 1 - distFromFloor / (H * 0.85));
        const shadowAlpha = Math.max(0.05, 0.26 * shadowScale * shadowScale);
        const shadowY = Math.min(H - 16, ball.homeY + BASE_RADIUS + 4);
        ctx.save();
        ctx.fillStyle = `rgba(15, 23, 42, ${shadowAlpha.toFixed(3)})`;
        ctx.beginPath();
        ctx.ellipse(ball.x, shadowY, r * 1.08 * shadowScale, r * 0.28 * shadowScale, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();

        // Subtle invite ring when no PDF selected yet
        if (gamePhase === 'idle') {
            const pulse = (idlePulsePhase % (Math.PI * 2)) / (Math.PI * 2);
            const ringR = r + 5 + pulse * 14;
            const ringAlpha = (1 - pulse) * 0.35;
            ctx.save();
            ctx.strokeStyle = `rgba(234, 88, 12, ${ringAlpha.toFixed(3)})`;
            ctx.lineWidth = 2;
            ctx.beginPath();
            ctx.arc(ball.x, ball.y, ringR, 0, Math.PI * 2);
            ctx.stroke();
            ctx.restore();
        }

        // Basketball body with authentic leather grain, 3D lighting & classic curved seams
        ctx.save();
        ctx.translate(ball.x, ball.y);

        const grad = ctx.createRadialGradient(-r * 0.34, -r * 0.36, r * 0.08, 0, 0, r);
        grad.addColorStop(0, '#fb923c');
        grad.addColorStop(0.5, '#ea580c');
        grad.addColorStop(0.88, '#c2410c');
        grad.addColorStop(1, '#7c2d12');

        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(0, 0, r, 0, Math.PI * 2);
        ctx.fill();

        // Clip internal details to sphere
        ctx.beginPath();
        ctx.arc(0, 0, r - 0.5, 0, Math.PI * 2);
        ctx.clip();

        ctx.rotate(ball.spin);

        // Subtle pebbled leather texture dots
        ctx.fillStyle = 'rgba(67, 20, 7, 0.16)';
        const step = Math.max(5, r * 0.24);
        for (let py = -r + 3; py < r - 3; py += step) {
            for (let px = -r + 3; px < r - 3; px += step) {
                const offset = (Math.round(py / step) % 2) * (step * 0.5);
                ctx.beginPath();
                ctx.arc(px + offset, py, Math.max(0.7, r * 0.028), 0, Math.PI * 2);
                ctx.fill();
            }
        }

        // Helper to trace authentic NBA/Spalding 4-panel basketball seams
        function traceBasketballSeams() {
            ctx.beginPath();
            // Center vertical & horizontal channels
            ctx.moveTo(-r * 1.05, 0);
            ctx.lineTo(r * 1.05, 0);
            ctx.moveTo(0, -r * 1.05);
            ctx.lineTo(0, r * 1.05);
            // Left hourglass rib curving inward toward vertical axis
            ctx.moveTo(-r * 0.68, -r * 0.76);
            ctx.bezierCurveTo(-r * 0.22, -r * 0.34, -r * 0.22, r * 0.34, -r * 0.68, r * 0.76);
            // Right hourglass rib curving inward toward vertical axis
            ctx.moveTo(r * 0.68, -r * 0.76);
            ctx.bezierCurveTo(r * 0.22, -r * 0.34, r * 0.22, r * 0.34, r * 0.68, r * 0.76);
        }

        // Subtle warm edge bevel along seam grooves
        ctx.save();
        ctx.translate(0.9, 0.9);
        ctx.strokeStyle = 'rgba(255, 237, 213, 0.22)';
        ctx.lineWidth = Math.max(1.4, r * 0.075);
        ctx.lineCap = 'round';
        traceBasketballSeams();
        ctx.stroke();
        ctx.restore();

        // Dark charcoal rubber seam ribs
        ctx.strokeStyle = '#1c1917';
        ctx.lineWidth = Math.max(1.35, r * 0.072);
        ctx.lineCap = 'round';
        traceBasketballSeams();
        ctx.stroke();

        // Top-left studio specular gleam
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.24)';
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.arc(0, 0, r - 2.2, -Math.PI * 0.84, -Math.PI * 0.44);
        ctx.stroke();

        ctx.restore();

        // Clean border stroke around ball
        ctx.save();
        ctx.strokeStyle = 'rgba(124, 45, 18, 0.52)';
        ctx.lineWidth = 1.25;
        ctx.beginPath();
        ctx.arc(ball.x, ball.y, r, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();

        // Clean toast-like prompt floating directly ABOVE the ball (idle upload prompt OR first-touch PDF attached confirmation)
        if (gamePhase === 'idle' || (selectedFile && gamePhase === 'ready' && ballHintAlpha > 0.02)) {
            ctx.save();
            const isAttachedMode = Boolean(selectedFile);
            if (isAttachedMode) ctx.globalAlpha = ballHintAlpha;
            const floatOffset = Math.sin(idlePulsePhase * 1.15) * 2.5;
            const toastText = isAttachedMode ? 'PDF attached — pull back to aim & throw' : 'Tap ball to upload PDF';
            ctx.font = '600 12px "Plus Jakarta Sans", Inter, system-ui, sans-serif';
            const textW = ctx.measureText(toastText).width;
            const iconPad = isAttachedMode ? 18 : 0;
            const tw = textW + 26 + iconPad;
            const th = 30;
            const tx = Math.max(8, Math.min(W - tw - 8, ball.homeX - tw / 2));
            const ty = ball.homeY - r - th - 16 + floatOffset;

            ctx.shadowColor = 'rgba(15, 23, 42, 0.14)';
            ctx.shadowBlur = 14;
            ctx.shadowOffsetY = 4;
            ctx.fillStyle = '#0f172a';
            drawRoundRect(tx, ty, tw, th, 9);
            ctx.fill();
            ctx.shadowColor = 'transparent';

            // Little pointer triangle pointing to the basketball
            ctx.beginPath();
            ctx.moveTo(ball.homeX - 5, ty + th - 0.5);
            ctx.lineTo(ball.homeX + 5, ty + th - 0.5);
            ctx.lineTo(ball.homeX, ty + th + 5.5);
            ctx.closePath();
            ctx.fill();

            if (isAttachedMode) {
                const cx = tx + 16;
                const cy = ty + th / 2;
                ctx.fillStyle = '#22c55e';
                ctx.beginPath();
                ctx.arc(cx, cy, 6.5, 0, Math.PI * 2);
                ctx.fill();
                ctx.strokeStyle = '#ffffff';
                ctx.lineWidth = 1.7;
                ctx.lineCap = 'round';
                ctx.lineJoin = 'round';
                ctx.beginPath();
                ctx.moveTo(cx - 2.8, cy + 0.2);
                ctx.lineTo(cx - 0.6, cy + 2.4);
                ctx.lineTo(cx + 3.2, cy - 2.0);
                ctx.stroke();
            }

            ctx.fillStyle = '#ffffff';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(toastText, tx + tw / 2 + iconPad * 0.45, ty + th / 2 + 0.5);
            ctx.restore();
        }
        if (gamePhase === 'ready' && !drag.active && (!selectedFile || ballHintDismissed || ballHintAlpha <= 0.02)) {
            ctx.save();
            ctx.font = '500 12.5px "Plus Jakarta Sans", Inter, system-ui, sans-serif';
            ctx.textAlign = 'center';
            ctx.fillStyle = '#475569';
            ctx.fillText(courtHintText || 'Drag downward to aim & shoot', ball.homeX, Math.min(H - 18, ball.homeY + BASE_RADIUS + 42));
            ctx.restore();
        }
    }

    function drawWinConfetti() {
        if (!confettiParticles.length) return;
        for (let i = 0; i < confettiParticles.length; i++) {
            const p = confettiParticles[i];
            const fadeOut = p.life > p.maxLife * 0.72
                ? Math.max(0, 1 - (p.life - p.maxLife * 0.72) / (p.maxLife * 0.28))
                : 1;
            if (fadeOut <= 0.01) continue;

            ctx.save();
            ctx.globalAlpha = fadeOut * 0.94;
            ctx.translate(p.x, p.y);
            ctx.rotate(p.rot);

            if (p.kind === 'flower') {
                // Five-petal celebratory blossom popper
                const petalDist = p.size * 0.58;
                const petalR = p.size * 0.42;
                ctx.fillStyle = p.color;
                for (let k = 0; k < 5; k++) {
                    const a = (Math.PI * 2 * k) / 5;
                    ctx.beginPath();
                    ctx.arc(Math.cos(a) * petalDist, Math.sin(a) * petalDist, petalR, 0, Math.PI * 2);
                    ctx.fill();
                }
                ctx.fillStyle = '#ffffff';
                ctx.beginPath();
                ctx.arc(0, 0, p.size * 0.30, 0, Math.PI * 2);
                ctx.fill();
            } else {
                const pitchScale = 0.35 + 0.65 * Math.abs(Math.cos(p.tilt));
                ctx.scale(1, pitchScale);
                ctx.fillStyle = p.color;
                drawRoundRect(-p.size * 0.68, -p.size * 0.34, p.size * 1.36, p.size * 0.68, 1.8);
                ctx.fill();
            }
            ctx.restore();
        }
    }

    function drawScoredOverlay() {
        if (gamePhase !== 'scored' || scoredBannerAlpha <= 0) return;
        ctx.save();
        const t = scoredBannerAlpha;
        const popScale = 0.92 + 0.08 * (1 - Math.pow(1 - t, 3));
        ctx.globalAlpha = t;

        const boxW = Math.min(312, W - 32);
        const boxH = 66;
        const cxMid = W / 2;
        const cyMid = hoop.y + hoop.netHeight + 56;

        ctx.translate(cxMid, cyMid);
        ctx.scale(popScale, popScale);

        const boxX = -boxW / 2;
        const boxY = -boxH / 2;

        ctx.shadowColor = 'rgba(15, 23, 42, 0.16)';
        ctx.shadowBlur = 22;
        ctx.shadowOffsetY = 8;
        ctx.fillStyle = '#ffffff';
        drawRoundRect(boxX, boxY, boxW, boxH, 14);
        ctx.fill();
        ctx.shadowColor = 'transparent';

        ctx.strokeStyle = '#e2e8f0';
        ctx.lineWidth = 1.5;
        drawRoundRect(boxX, boxY, boxW, boxH, 14);
        ctx.stroke();

        // Crisp emerald halo + check badge
        const iconX = boxX + 30;
        ctx.fillStyle = '#ecfdf5';
        ctx.beginPath();
        ctx.arc(iconX, 0, 17, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = '#059669';
        ctx.beginPath();
        ctx.arc(iconX, 0, 12.5, 0, Math.PI * 2);
        ctx.fill();

        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 2.3;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.beginPath();
        ctx.moveTo(iconX - 5, 0.5);
        ctx.lineTo(iconX - 1.5, 4);
        ctx.lineTo(iconX + 5.5, -3.5);
        ctx.stroke();

        ctx.fillStyle = '#0f172a';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.font = '700 13.8px "Plus Jakarta Sans", Inter, system-ui, sans-serif';
        ctx.fillText('File Uploaded Successfully', boxX + 56, -8);

        ctx.fillStyle = '#64748b';
        ctx.font = '500 11.8px "Plus Jakarta Sans", Inter, system-ui, sans-serif';
        ctx.fillText('Your PDF has been added cleanly', boxX + 56, 11);

        ctx.restore();
    }

    function drawAttachedPdfTether() {
        if (!selectedFile) return;
        const effR = BASE_RADIUS * ball.scale;
        const knotX = ball.x + Math.cos(ball.spin + 0.5) * (effR * 0.72);
        const knotY = ball.y + Math.sin(ball.spin + 0.5) * (effR * 0.72);
        const tagScale = Math.max(0.58, ball.scale);
        const docW = 24 * tagScale;
        const docH = 30 * tagScale;

        // Draw flexible twine cord tying ball knot to the PDF corner
        ctx.save();
        const midX = (knotX + tag.x) * 0.5;
        const midY = (knotY + tag.y) * 0.5 + 8 * tagScale;
        ctx.strokeStyle = '#334155';
        ctx.lineWidth = Math.max(1.2, 1.8 * tagScale);
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(knotX, knotY);
        ctx.quadraticCurveTo(midX, midY, tag.x, tag.y - docH * 0.42);
        ctx.stroke();

        // Small knot ring on ball seam
        ctx.fillStyle = '#0f172a';
        ctx.beginPath();
        ctx.arc(knotX, knotY, 2.5 * tagScale, 0, Math.PI * 2);
        ctx.fill();

        // Attached PDF icon card hanging smoothly from the cord
        ctx.translate(tag.x, tag.y);
        ctx.rotate(tag.angle);

        ctx.shadowColor = 'rgba(15, 23, 42, 0.16)';
        ctx.shadowBlur = 8 * tagScale;
        ctx.shadowOffsetY = 3 * tagScale;

        const x0 = -docW / 2;
        const y0 = -docH / 2;
        const fold = 7 * tagScale;

        // Paper sheet with dog-ear corner
        ctx.fillStyle = '#ffffff';
        ctx.strokeStyle = '#cbd5e1';
        ctx.lineWidth = 1.2 * tagScale;
        ctx.beginPath();
        ctx.moveTo(x0, y0);
        ctx.lineTo(x0 + docW - fold, y0);
        ctx.lineTo(x0 + docW, y0 + fold);
        ctx.lineTo(x0 + docW, y0 + docH);
        ctx.lineTo(x0, y0 + docH);
        ctx.closePath();
        ctx.fill();
        ctx.shadowColor = 'transparent';
        ctx.stroke();

        // Folded corner flap
        ctx.fillStyle = '#f1f5f9';
        ctx.beginPath();
        ctx.moveTo(x0 + docW - fold, y0);
        ctx.lineTo(x0 + docW - fold, y0 + fold);
        ctx.lineTo(x0 + docW, y0 + fold);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();

        // Eyelet ring where string ties onto document
        ctx.fillStyle = '#ffffff';
        ctx.strokeStyle = '#475569';
        ctx.lineWidth = 1.2 * tagScale;
        ctx.beginPath();
        ctx.arc(0, y0 + 4 * tagScale, 2.2 * tagScale, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();

        // Crisp PDF bar + text lines
        ctx.fillStyle = '#ea580c';
        drawRoundRect(x0 + 3.5 * tagScale, y0 + docH * 0.44, docW - 7 * tagScale, 8 * tagScale, 2.5 * tagScale);
        ctx.fill();

        ctx.fillStyle = '#ffffff';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.font = `800 ${Math.max(5.5, Math.round(6.5 * tagScale))}px "Plus Jakarta Sans", Inter, sans-serif`;
        ctx.fillText('PDF', 0, y0 + docH * 0.44 + 4.3 * tagScale);

        ctx.strokeStyle = '#94a3b8';
        ctx.lineWidth = 1.2 * tagScale;
        ctx.beginPath();
        ctx.moveTo(x0 + 4.5 * tagScale, y0 + docH * 0.80);
        ctx.lineTo(x0 + docW - 4.5 * tagScale, y0 + docH * 0.80);
        ctx.stroke();

        ctx.restore();
    }

    function renderFrame() {
        ctx.save();
        ctx.scale(dpr, dpr);

        drawCourtBackground();
        drawCourtSideItems();
        drawBackboard();

        // 3D depth layering: rim back -> ball (if passing behind front rim) -> front rim & net
        const ballDescendingInHoop = ball.passedThroughRim || (ball.zDepth > 0.72 && ball.vy > 0);
        drawRimBack();

        if (!ballDescendingInHoop) {
            drawRimFrontAndNet();
        }

        drawAimTrajectory();
        drawAttachedPdfTether();
        drawBasketball();

        if (ballDescendingInHoop) {
            drawRimFrontAndNet();
        }

        drawWinConfetti();
        drawScoredOverlay();
        ctx.restore();
    }

    function loop(ts) {
        if (!lastTs) lastTs = ts;
        const dt = Math.min(0.035, Math.max(0.001, (ts - lastTs) / 1000));
        lastTs = ts;
        stepPhysics(dt);
        renderFrame();
        rafId = requestAnimationFrame(loop);
    }

    function startLoop() {
        if (rafId) return;
        lastTs = 0;
        rafId = requestAnimationFrame(loop);
    }

    function stopLoop() {
        if (rafId) {
            cancelAnimationFrame(rafId);
            rafId = null;
        }
    }

    /* ── Pointer / Touch Events ── */
    function canvasPoint(e) {
        const rect = canvas.getBoundingClientRect();
        return { x: e.clientX - rect.left, y: e.clientY - rect.top };
    }

    canvas.addEventListener('pointerdown', (e) => {
        Sound.unlock();
        if (closingConfirmOpen || manualOfferPending || gamePhase === 'flying' || gamePhase === 'scored' || gamePhase === 'resetting' || gamePhase === 'returning') return;

        const pt = canvasPoint(e);
        const distToBall = Math.hypot(pt.x - ball.x, pt.y - ball.y);

        if (gamePhase === 'idle') {
            // Tapping anywhere near the ball (generous touch radius) opens file picker
            if (distToBall <= BASE_RADIUS * 2.2 || pt.y > H * 0.55) {
                try { fileInput.value = ''; } catch (_) {}
                fileInput.click();
            }
            return;
        }

        if (gamePhase === 'ready') {
            // Allow dragging anywhere in the lower half or on the ball so mobile thumbs never miss
            if (distToBall <= BASE_RADIUS * 2.4 || pt.y >= H * 0.42) {
                ballHintDismissed = true;
                drag.active = true;
                drag.pointerId = e.pointerId;
                drag.startX = pt.x;
                drag.startY = pt.y;
                drag.curX = pt.x;
                drag.curY = pt.y;
                drag.movedDist = 0;
                drag.power = 0;
                gamePhase = 'aiming';
                try { canvas.setPointerCapture(e.pointerId); } catch (_) {}
            }
        }
    });

    canvas.addEventListener('pointermove', (e) => {
        if (!drag.active || e.pointerId !== drag.pointerId) return;
        const pt = canvasPoint(e);
        drag.curX = pt.x;
        drag.curY = pt.y;
        const dx = pt.x - drag.startX;
        const dy = pt.y - drag.startY;
        drag.movedDist = Math.hypot(dx, dy);

        const aim = computeAimVelocity(dx, dy);
        drag.aimVx = aim.vx;
        drag.aimVy = aim.vy;
        drag.power = aim.power;

        // Subtle tactile recoil of ball while pulling back
        const maxPull = 14;
        const k = Math.min(1, drag.power);
        ball.x = ball.homeX + Math.max(-18, Math.min(18, dx * 0.08));
        ball.y = ball.homeY + Math.min(maxPull, Math.max(0, dy) * 0.1 * k);
    });

    function releaseDrag(e) {
        if (!drag.active || (e && e.pointerId !== drag.pointerId)) return;
        drag.active = false;
        try { canvas.releasePointerCapture(drag.pointerId); } catch (_) {}

        // Quick tap on ball when ready -> no wasted shot, show helpful cue
        if (drag.movedDist < 12 && drag.power < 0.1) {
            ball.x = ball.homeX;
            ball.y = ball.homeY;
            gamePhase = 'ready';
            Sound.dribble(0.5);
            return;
        }

        if (drag.power < 0.14) {
            ball.x = ball.homeX;
            ball.y = ball.homeY;
            gamePhase = 'ready';
            return;
        }

        // Launch shot!
        shotAttempts += 1;
        if (shotCountEl) shotCountEl.textContent = String(shotAttempts);
        ball.vx = drag.aimVx;
        ball.vy = drag.aimVy;
        ball.vSpin = (drag.aimVx * 0.025) + (drag.aimVx >= 0 ? 4 : -4);
        ball.prevY = ball.y;
        ball.hitBackboard = false;
        ball.hitRim = false;
        ball.scored = false;
        ball.passedThroughRim = false;
        gamePhase = 'flying';
        Sound.shoot();
    }

    canvas.addEventListener('pointerup', releaseDrag);
    canvas.addEventListener('pointercancel', releaseDrag);

    /* ── File Picker & Modal Lifecycle ── */
    fileInput.addEventListener('change', () => {
        if (fileInput.files && fileInput.files[0]) {
            handlePickedFile(fileInput.files[0]);
        }
    });

    if (changeFileBtn) {
        changeFileBtn.addEventListener('click', () => {
            try { fileInput.value = ''; } catch (_) {}
            fileInput.click();
        });
    }

    function openHoopModal(opts = {}) {
        if (scoredTimerId) {
            window.clearTimeout(scoredTimerId);
            scoredTimerId = null;
        }
        closingConfirmOpen = false;
        manualOfferPending = false;
        clearError();
        selectedFile = null;
        activeOnSelectFile = typeof opts.onSelectFile === 'function' ? opts.onSelectFile : null;
        shotAttempts = 0;
        consecutiveMisses = 0;
        shotClockRemaining = SHOT_CLOCK_MAX;
        shotClockLastWhole = SHOT_CLOCK_MAX;
        scoredBannerAlpha = 0;
        confettiParticles = [];
        ballHintDismissed = false;
        ballHintAlpha = 0;
        courtHintText = '';
        resetBallToHome();
        updateUiStrip();

        // Push #hoop hash entry so browser/Android back closes the game and stays on /user-upload
        if (!opts.fromPopstate && window.location.hash !== '#hoop') {
            try {
                history.pushState({ formGuard: true, hoopModal: true }, '', '#hoop');
            } catch (_) {}
        }

        // Unlock & start BGM synchronously inside the user click gesture for strict mobile Safari audio policy
        Sound.startBgm();

        modal.classList.remove('is-open');
        modal.style.display = 'flex';
        document.documentElement.classList.add('modal-open-scroll-lock');
        document.body.classList.add('modal-open-scroll-lock');

        requestAnimationFrame(() => {
            layoutCourt();
            startLoop();
            requestAnimationFrame(() => modal.classList.add('is-open'));
        });
    }

    async function closeHoopModal(force = false, opts = {}) {
        if (!force && selectedFile) {
            if (closingConfirmOpen || manualOfferPending) return;
            closingConfirmOpen = true;
            let ok = false;
            try {
                ok = (window.PyqDocScanner && typeof window.PyqDocScanner.confirm === 'function')
                    ? await window.PyqDocScanner.confirm({
                        title: 'Discard PDF on Basketball?',
                        message: `"${selectedFile.name}" is attached to the basketball and has not been scored into the hoop yet. Close and discard it?`,
                        stayText: 'Keep Playing',
                        discardText: 'Discard & Close'
                    })
                    : window.confirm(`"${selectedFile.name}" is attached to the basketball. Discard selected PDF and close?`);
            } finally {
                closingConfirmOpen = false;
            }
            if (!ok) return;
        }
        if (scoredTimerId) {
            window.clearTimeout(scoredTimerId);
            scoredTimerId = null;
        }
        manualOfferPending = false;
        Sound.stopBgm();
        stopLoop();
        confettiParticles = [];
        selectedFile = null;
        activeOnSelectFile = null;
        try { fileInput.value = ''; } catch (_) {}
        drag.active = false;
        modal.classList.remove('is-open');

        if (!opts.fromPopstate && window.location.hash === '#hoop') {
            try {
                window.__ignoringHoopPopstate = true;
                history.back();
                window.setTimeout(() => { window.__ignoringHoopPopstate = false; }, 140);
            } catch (_) {
                window.__ignoringHoopPopstate = false;
            }
        }

        setTimeout(() => {
            modal.style.display = 'none';
            if (window.PyqDocScanner && typeof window.PyqDocScanner.unlockScroll === 'function') {
                window.PyqDocScanner.unlockScroll();
            } else {
                document.documentElement.classList.remove('modal-open-scroll-lock');
                document.body.classList.remove('modal-open-scroll-lock');
            }
        }, 190);
    }

    if (openBtn) openBtn.addEventListener('click', () => openHoopModal());
    if (closeBtn) closeBtn.addEventListener('click', () => closeHoopModal(false));
    modal.addEventListener('click', (e) => {
        if (e.target === modal) closeHoopModal(false);
    });

    window.addEventListener('resize', () => {
        if (modal.style.display !== 'none') layoutCourt();
    });

    document.addEventListener('visibilitychange', () => {
        if (document.hidden) {
            Sound.stopBgm();
        } else if (modal.style.display !== 'none' && !Sound.isMuted()) {
            Sound.startBgm();
        }
    });

    window.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && modal.style.display !== 'none') {
            const confirmModalEl = document.getElementById('scanConfirmModal');
            if (confirmModalEl && confirmModalEl.style.display !== 'none') return;
            closeHoopModal(false);
        }
    });

    window.PyqHoopGame = {
        isOpen: () => modal.style.display !== 'none',
        hasFile: () => !!selectedFile,
        open: openHoopModal,
        close: closeHoopModal
    };
})();

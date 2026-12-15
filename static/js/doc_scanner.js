(function () {
    'use strict';

        /* ── Camera Scanner Logic ── */
        let scannedImagesArray = [];

        const openScannerBtn = document.getElementById('openScannerBtn');
        const cameraInput = document.getElementById('cameraInput');
        const scannerModal = document.getElementById('scannerModal');
        const closeScannerModalBtn = document.getElementById('closeScannerModalBtn');
        const addMorePagesBtn = document.getElementById('addMorePagesBtn');
        const compilePdfBtn = document.getElementById('compilePdfBtn');
        const scannedThumbnailsGrid = document.getElementById('scannedThumbnailsGrid');
        const emptyScanState = document.getElementById('emptyScanState');
        const scannedPageCount = document.getElementById('scannedPageCount');

        const isMobileDevice = /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(navigator.userAgent) || (navigator.maxTouchPoints && navigator.maxTouchPoints > 1);

        const galleryInput = document.getElementById('galleryInput');
        const chooseGalleryBtn = document.getElementById('chooseGalleryBtn');

        if (!isMobileDevice && cameraInput) {
            cameraInput.removeAttribute('capture');
            cameraInput.setAttribute('multiple', 'multiple');
        }

        const scanBtnText = document.getElementById('scanBtnText');
        if (scanBtnText) {
            scanBtnText.textContent = isMobileDevice ? 'Scan Paper Pages via Camera' : 'Convert Page Images to PDF';
        }

        const addMoreBtnSpan = document.getElementById('addMorePagesText');
        if (addMoreBtnSpan) {
            addMoreBtnSpan.textContent = isMobileDevice ? '➕ Add More Pages' : '➕ Add More Images';
        }

        async function ensureCameraPermission() {
            if (!isMobileDevice) return true;

            // Check Permissions API if supported
            if (navigator.permissions && navigator.permissions.query) {
                try {
                    const res = await navigator.permissions.query({ name: 'camera' });
                    if (res.state === 'granted') {
                        return true;
                    }
                    if (res.state === 'denied') {
                        alert('Camera permission is blocked in your browser settings. Please tap the lock/tune icon near your address bar to allow Camera access, or use the "📁 Gallery" option.');
                        return false;
                    }
                } catch (e) {
                    // query('camera') may not be universally supported
                }
            }

            // Explicitly prompt the user with getUserMedia to trigger the browser's native permission popup
            if (navigator.mediaDevices && navigator.mediaDevices.getUserMedia) {
                try {
                    const stream = await navigator.mediaDevices.getUserMedia({
                        video: { facingMode: { ideal: 'environment' } }
                    });
                    // Immediately release the camera tracks so native camera intent can access the hardware
                    stream.getTracks().forEach(t => t.stop());
                    // Small delay to ensure Android camera HAL releases the sensor
                    await new Promise(r => setTimeout(r, 120));
                    return true;
                } catch (err) {
                    console.warn('Camera permission request error:', err);
                    if (err.name === 'NotAllowedError' || err.name === 'PermissionDeniedError') {
                        alert('Camera permission is required to capture photos directly. Please allow camera access in your browser settings, or use the "📁 Gallery" button.');
                        return false;
                    }
                    return true;
                }
            }
            return true;
        }

        const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
        let activeScanCallback = null;

        async function triggerCameraScan(onCompile) {
            if (typeof onCompile === 'function') {
                activeScanCallback = onCompile;
            }
            if (isIOS) {
                // iOS Safari strictly requires file/camera input.click() to execute synchronously
                // within the direct user tap gesture. Any preceding async/await (like getUserMedia or setTimeout)
                // invalidates the browser's user activation token and Safari silently blocks opening the camera.
                if (cameraInput) {
                    cameraInput.value = '';
                    cameraInput.click();
                }
                return;
            }

            const hasPermission = await ensureCameraPermission();
            if (!hasPermission) return;
            if (cameraInput) {
                cameraInput.value = '';
                cameraInput.click();
            }
        }

        if (openScannerBtn && cameraInput) {
            openScannerBtn.addEventListener('click', () => triggerCameraScan());
        }

        if (cameraInput) {
            if (addMorePagesBtn) {
                addMorePagesBtn.addEventListener('click', () => triggerCameraScan());
            }

            if (chooseGalleryBtn && galleryInput) {
                chooseGalleryBtn.addEventListener('click', () => {
                    galleryInput.value = '';
                    galleryInput.click();
                });
            }

            cameraInput.addEventListener('change', (e) => {
                const files = Array.from(e.target.files || []).filter(f => f.type.startsWith('image/'));
                cameraInput.value = '';
                if (!files.length) return;
                startCropQueue(files);
            });

            if (galleryInput) {
                galleryInput.addEventListener('change', (e) => {
                    const files = Array.from(e.target.files || []).filter(f => f.type.startsWith('image/'));
                    galleryInput.value = '';
                    if (!files.length) return;
                    startCropQueue(files);
                });
            }
        }

        let currentScanFilter = 'bw'; // 'magic', 'bw', 'original'

        function getFilterCssString(filterType) {
            if (filterType === 'magic') return 'contrast(122%) brightness(104%) saturate(115%)';
            if (filterType === 'bw') return 'grayscale(100%) contrast(140%) brightness(105%)';
            return 'none';
        }

        function resizeImageForScan(file) {
            return new Promise((resolve) => {
                if (file.type && !file.type.startsWith('image/')) {
                    return resolve(null);
                }
                const reader = new FileReader();
                reader.onload = (e) => {
                    const rawDataUrl = e.target.result;
                    if (!rawDataUrl) return resolve(null);

                    const img = new Image();
                    img.onload = () => {
                        try {
                            const canvas = document.createElement('canvas');
                            const maxDim = 1600;
                            let width = img.naturalWidth || img.width || 1000;
                            let height = img.naturalHeight || img.height || 1000;

                            if (width > height) {
                                if (width > maxDim) {
                                    height = Math.round((height * maxDim) / width);
                                    width = maxDim;
                                }
                            } else {
                                if (height > maxDim) {
                                    width = Math.round((width * maxDim) / height);
                                    height = maxDim;
                                }
                            }

                            canvas.width = width;
                            canvas.height = height;
                            const ctx = canvas.getContext('2d');
                            ctx.fillStyle = '#ffffff';
                            ctx.fillRect(0, 0, width, height);
                            ctx.drawImage(img, 0, 0, width, height);
                            resolve(canvas.toDataURL('image/jpeg', 0.88));
                        } catch (err) {
                            resolve(rawDataUrl);
                        }
                    };
                    img.onerror = () => resolve(rawDataUrl);
                    img.src = rawDataUrl;
                };
                reader.onerror = () => resolve(null);
                reader.readAsDataURL(file);
            });
        }

        window.currentScanFilter = currentScanFilter;

        // Setup Scan Filter Buttons
        document.querySelectorAll('.scan-filter-btn').forEach(btn => {
            btn.addEventListener('click', () => {
                document.querySelectorAll('.scan-filter-btn').forEach(b => b.classList.remove('active'));
                btn.classList.add('active');
                currentScanFilter = btn.dataset.filter || 'bw';
                window.currentScanFilter = currentScanFilter;
                renderScannedThumbnails();
            });
        });

        function lockBackgroundScroll() {
            document.documentElement.classList.add('modal-open-scroll-lock');
            document.body.classList.add('modal-open-scroll-lock');
        }

        function unlockBackgroundScroll() {
            const isScanOpen = scannerModal && scannerModal.style.display !== 'none';
            const cropModalEl = document.getElementById('cropModal');
            const isCropOpen = cropModalEl && cropModalEl.style.display !== 'none';
            const previewModalEl = document.getElementById('scanPreviewModal');
            const isPreviewOpen = previewModalEl && previewModalEl.style.display !== 'none';
            const confirmModalEl = document.getElementById('scanConfirmModal');
            const isConfirmOpen = confirmModalEl && confirmModalEl.style.display !== 'none';
            const hoopModalEl = document.getElementById('hoopGameModal');
            const isHoopOpen = hoopModalEl && hoopModalEl.style.display !== 'none';
            if (!isScanOpen && !isCropOpen && !isPreviewOpen && !isConfirmOpen && !isHoopOpen) {
                document.documentElement.classList.remove('modal-open-scroll-lock');
                document.body.classList.remove('modal-open-scroll-lock');
            }
        }

        function openScanModal() {
            if (scannerModal) scannerModal.style.display = 'flex';
            lockBackgroundScroll();
        }

        function closeScanModal() {
            if (scannerModal) scannerModal.style.display = 'none';
            unlockBackgroundScroll();
        }

        function showScanConfirm({ title = 'Discard changes?', message = 'Are you sure?', stayText = 'Keep Editing', discardText = 'Discard', confirmVariant = 'danger' } = {}) {
            const modal = document.getElementById('scanConfirmModal');
            const card = modal ? modal.querySelector('.scan-confirm-card') : null;
            const titleEl = document.getElementById('scanConfirmTitle');
            const msgEl = document.getElementById('scanConfirmMessage');
            const stayBtn = document.getElementById('scanConfirmStayBtn');
            const discardBtn = document.getElementById('scanConfirmDiscardBtn');
            if (!modal || !stayBtn || !discardBtn) {
                return Promise.resolve(window.confirm(message));
            }
            if (card) card.classList.toggle('is-primary', confirmVariant === 'primary');
            if (titleEl) titleEl.textContent = title;
            if (msgEl) msgEl.textContent = message;
            stayBtn.textContent = stayText;
            discardBtn.textContent = discardText;
            modal.classList.remove('is-open');
            modal.style.display = 'flex';
            lockBackgroundScroll();
            requestAnimationFrame(() => {
                requestAnimationFrame(() => modal.classList.add('is-open'));
            });

            return new Promise((resolve) => {
                let done = false;
                const cleanup = (result) => {
                    if (done) return;
                    done = true;
                    stayBtn.removeEventListener('click', onStay);
                    discardBtn.removeEventListener('click', onDiscard);
                    modal.removeEventListener('click', onBackdrop);
                    window.removeEventListener('keydown', onEsc, true);
                    modal.classList.remove('is-open');
                    setTimeout(() => {
                        modal.style.display = 'none';
                        unlockBackgroundScroll();
                        resolve(result);
                    }, 180);
                };
                const onStay = () => cleanup(false);
                const onDiscard = () => cleanup(true);
                const onBackdrop = (e) => { if (e.target === modal) cleanup(false); };
                const onEsc = (e) => {
                    if (e.key === 'Escape') {
                        e.preventDefault();
                        e.stopPropagation();
                        e.stopImmediatePropagation();
                        cleanup(false);
                    }
                };
                stayBtn.addEventListener('click', onStay);
                discardBtn.addEventListener('click', onDiscard);
                modal.addEventListener('click', onBackdrop);
                window.addEventListener('keydown', onEsc, true);
            });
        }

        async function requestCloseScanModal() {
            const count = scannedImagesArray.length;
            const ok = await showScanConfirm({
                title: count > 0 ? 'Discard scanned pages?' : 'Close scanner?',
                message: count > 0
                    ? `You have ${count} scanned page(s). Closing the scanner will discard them.`
                    : 'Close the document scanner and return to the upload form?',
                stayText: 'Keep Scanning',
                discardText: count > 0 ? 'Discard Pages' : 'Close'
            });
            if (!ok) return;
            if (count > 0) {
                scannedImagesArray = [];
                invalidateScanPreviewCache();
                if (cameraInput) try { cameraInput.value = ''; } catch (_) {}
                if (galleryInput) try { galleryInput.value = ''; } catch (_) {}
                renderScannedThumbnails();
            }
            activeScanCallback = null;
            closeScanModal();
        }

        if (closeScannerModalBtn) {
            closeScannerModalBtn.addEventListener('click', requestCloseScanModal);
        }

        if (scannerModal) {
            scannerModal.addEventListener('click', (e) => {
                if (e.target === scannerModal) requestCloseScanModal();
            });
        }

        window.openScanPreviewModal = async function(idx) {
            const dataUrl = scannedImagesArray[idx];
            if (!dataUrl) return;
            const previewModal = document.getElementById('scanPreviewModal');
            const previewImg = document.getElementById('scanPreviewImg');
            const previewTitle = document.getElementById('scanPreviewTitle');
            if (!previewModal || !previewImg) return;

            previewImg.style.filter = 'none';
            previewImg.src = await getFilteredPreviewUrl(idx, dataUrl, currentScanFilter);
            if (previewTitle) {
                previewTitle.textContent = `📄 Page ${idx + 1} of ${scannedImagesArray.length}`;
            }
            previewModal.style.display = 'flex';
            lockBackgroundScroll();
        };

        window.closeScanPreviewModal = function() {
            const previewModal = document.getElementById('scanPreviewModal');
            const previewImg = document.getElementById('scanPreviewImg');
            if (previewImg) previewImg.removeAttribute('src');
            if (previewModal) previewModal.style.display = 'none';
            unlockBackgroundScroll();
        };

        window.addEventListener('keydown', (e) => {
            if (e.key === 'Escape') {
                const previewModal = document.getElementById('scanPreviewModal');
                if (previewModal && previewModal.style.display !== 'none') {
                    closeScanPreviewModal();
                }
            }
        });

        const _filteredPreviewCache = new Map();
        let _thumbRenderSeq = 0;

        function invalidateScanPreviewCache() {
            _filteredPreviewCache.clear();
        }

        async function getFilteredPreviewUrl(idx, rawDataUrl, filterType) {
            if (!rawDataUrl || filterType === 'original') return rawDataUrl;
            const cacheKey = `${idx}:${filterType}:${rawDataUrl.length}`;
            if (_filteredPreviewCache.has(cacheKey)) {
                return _filteredPreviewCache.get(cacheKey);
            }
            const res = await getFilteredImageForPdf(rawDataUrl, filterType, 0.80, 720);
            const outUrl = (res && res.dataUrl) ? res.dataUrl : rawDataUrl;
            _filteredPreviewCache.set(cacheKey, outUrl);
            return outUrl;
        }

        function renderScannedThumbnails() {
            if (!scannedThumbnailsGrid) return;
            const seq = ++_thumbRenderSeq;
            scannedThumbnailsGrid.innerHTML = '';

            if (scannedPageCount) scannedPageCount.textContent = scannedImagesArray.length;

            if (!scannedImagesArray.length) {
                if (emptyScanState) emptyScanState.style.display = 'block';
                if (compilePdfBtn) compilePdfBtn.disabled = true;
                return;
            }

            if (emptyScanState) emptyScanState.style.display = 'none';
            if (compilePdfBtn) compilePdfBtn.disabled = false;

            scannedImagesArray.forEach((imgDataUrl, idx) => {
                const card = document.createElement('div');
                card.className = 'scan-thumb-card';
                card.innerHTML = `
                    <img src="${imgDataUrl}" class="scan-thumb-img" style="cursor:pointer;" alt="Page ${idx + 1}" title="Tap to view full screen" onclick="openScanPreviewModal(${idx})" />
                    <div class="scan-thumb-badge" onclick="openScanPreviewModal(${idx})" style="cursor:pointer;" title="Tap to view full screen">Page ${idx + 1}</div>
                    <button type="button" class="scan-thumb-rotate" title="Rotate Page 90°" onclick="event.stopPropagation(); rotateScannedPage(${idx})">🔄</button>
                    <button type="button" class="scan-thumb-delete" title="Delete Page" onclick="event.stopPropagation(); removeScannedPage(${idx})">✕</button>
                `;
                scannedThumbnailsGrid.appendChild(card);

                if (currentScanFilter !== 'original') {
                    const imgEl = card.querySelector('.scan-thumb-img');
                    getFilteredPreviewUrl(idx, imgDataUrl, currentScanFilter).then((filteredUrl) => {
                        if (seq === _thumbRenderSeq && imgEl && filteredUrl) {
                            imgEl.src = filteredUrl;
                        }
                    });
                }
            });
        }

        window.rotateScannedPage = async function(index) {
            const dataUrl = scannedImagesArray[index];
            if (!dataUrl) return;

            const img = new Image();
            await new Promise((resolve, reject) => {
                img.onload = resolve;
                img.onerror = reject;
                img.src = dataUrl;
            });

            const canvas = document.createElement('canvas');
            canvas.width = img.naturalHeight;
            canvas.height = img.naturalWidth;
            const ctx = canvas.getContext('2d');
            ctx.translate(canvas.width / 2, canvas.height / 2);
            ctx.rotate(90 * Math.PI / 180);
            ctx.drawImage(img, -img.naturalWidth / 2, -img.naturalHeight / 2);

            scannedImagesArray[index] = canvas.toDataURL('image/jpeg', 0.88);
            invalidateScanPreviewCache();
            renderScannedThumbnails();
        };

        function removeScannedPage(index) {
            scannedImagesArray.splice(index, 1);
            invalidateScanPreviewCache();
            renderScannedThumbnails();
        }
        window.removeScannedPage = removeScannedPage;

        function computeLuminanceIntegral(d, w, h) {
            const stride = w + 1;
            const integral = new Float64Array(stride * (h + 1));
            for (let y = 0; y < h; y++) {
                let rowSum = 0;
                const yOff = y * w;
                const curRow = (y + 1) * stride;
                const prevRow = y * stride;
                for (let x = 0; x < w; x++) {
                    const p = (yOff + x) * 4;
                    const lum = 0.299 * d[p] + 0.587 * d[p + 1] + 0.114 * d[p + 2];
                    rowSum += lum;
                    integral[curRow + x + 1] = integral[prevRow + x + 1] + rowSum;
                }
            }
            return integral;
        }

        function getBoxMean(integral, stride, x, y, r, w, h) {
            const x1 = x - r < 0 ? 0 : x - r;
            const y1 = y - r < 0 ? 0 : y - r;
            const x2 = x + r >= w ? w - 1 : x + r;
            const y2 = y + r >= h ? h - 1 : y + r;
            const count = (x2 - x1 + 1) * (y2 - y1 + 1);
            const sum = integral[(y2 + 1) * stride + (x2 + 1)]
                      - integral[y1 * stride + (x2 + 1)]
                      - integral[(y2 + 1) * stride + x1]
                      + integral[y1 * stride + x1];
            return sum / count;
        }

        function applyLightSharpen(d, w, h, amount = 0.28) {
            const src = new Uint8ClampedArray(d);
            const rowBytes = w * 4;
            for (let y = 1; y < h - 1; y++) {
                const rowOff = y * rowBytes;
                for (let x = 1; x < w - 1; x++) {
                    const i = rowOff + x * 4;
                    for (let c = 0; c < 3; c++) {
                        const center = src[i + c];
                        const neighbors = 0.25 * (
                            src[i - 4 + c] + src[i + 4 + c] +
                            src[i - rowBytes + c] + src[i + rowBytes + c]
                        );
                        const v = center + amount * (center - neighbors);
                        d[i + c] = v < 0 ? 0 : (v > 255 ? 255 : v);
                    }
                }
            }
        }

        function applyDocScanFilter(canvas, filterType) {
            const ctx = canvas.getContext('2d', { willReadFrequently: true });
            const w = canvas.width;
            const h = canvas.height;
            if (!w || !h || filterType === 'original') return;
            try {
                const imgData = ctx.getImageData(0, 0, w, h);
                const d = imgData.data;
                const stride = w + 1;
                const integral = computeLuminanceIntegral(d, w, h);
                const r = Math.max(18, Math.min(48, Math.round(Math.min(w, h) * 0.032)));

                if (filterType === 'bw') {
                    for (let y = 0; y < h; y++) {
                        const yOff = y * w;
                        for (let x = 0; x < w; x++) {
                            const p = (yOff + x) * 4;
                            const gray = 0.299 * d[p] + 0.587 * d[p + 1] + 0.114 * d[p + 2];
                            const localMean = getBoxMean(integral, stride, x, y, r, w, h);
                            const ref = localMean < 32 ? 32 : localMean;
                            const ratio = gray / ref;
                            let v;
                            if (ratio >= 0.90 || (gray > 215 && ratio >= 0.85)) {
                                v = 255;
                            } else if (ratio <= 0.68) {
                                v = Math.max(12, Math.round(ratio * 42));
                            } else {
                                const t = (ratio - 0.68) / (0.90 - 0.68);
                                const smooth = t * t * (3 - 2 * t);
                                v = Math.round(18 + smooth * 237);
                            }
                            d[p] = d[p + 1] = d[p + 2] = v;
                        }
                    }
                    applyLightSharpen(d, w, h, 0.25);
                } else if (filterType === 'magic') {
                    for (let y = 0; y < h; y++) {
                        const yOff = y * w;
                        for (let x = 0; x < w; x++) {
                            const p = (yOff + x) * 4;
                            const r0 = d[p], g0 = d[p + 1], b0 = d[p + 2];
                            const gray = 0.299 * r0 + 0.587 * g0 + 0.114 * b0;
                            const localMean = getBoxMean(integral, stride, x, y, r, w, h);
                            const ref = localMean < 35 ? 35 : localMean;
                            const ratio = gray / ref;
                            if (ratio >= 0.91 && (Math.max(r0, g0, b0) - Math.min(r0, g0, b0)) < 32) {
                                d[p] = d[p + 1] = d[p + 2] = 255;
                            } else {
                                const gain = Math.min(2.15, 244 / ref);
                                let nr = r0 * gain;
                                let ng = g0 * gain;
                                let nb = b0 * gain;
                                const nGray = 0.299 * nr + 0.587 * ng + 0.114 * nb;
                                const sat = 1.15;
                                nr = nGray + (nr - nGray) * sat;
                                ng = nGray + (ng - nGray) * sat;
                                nb = nGray + (nb - nGray) * sat;
                                if (ratio < 0.78) {
                                    nr *= 0.85; ng *= 0.85; nb *= 0.85;
                                }
                                d[p] = nr < 0 ? 0 : (nr > 255 ? 255 : nr);
                                d[p + 1] = ng < 0 ? 0 : (ng > 255 ? 255 : ng);
                                d[p + 2] = nb < 0 ? 0 : (nb > 255 ? 255 : nb);
                            }
                        }
                    }
                    applyLightSharpen(d, w, h, 0.22);
                }

                ctx.putImageData(imgData, 0, 0);
            } catch (e) {
                // fallback silently to unfiltered canvas
            }
        }

        async function getFilteredImageForPdf(imgSrc, filterType, quality = 0.82, maxDim = 0) {
            return new Promise((resolve) => {
                const img = new Image();
                img.onload = () => {
                    let w = img.naturalWidth || img.width;
                    let h = img.naturalHeight || img.height;
                    if (maxDim > 0 && Math.max(w, h) > maxDim) {
                        if (w >= h) {
                            h = Math.round((h * maxDim) / w);
                            w = maxDim;
                        } else {
                            w = Math.round((w * maxDim) / h);
                            h = maxDim;
                        }
                    }
                    const canvas = document.createElement('canvas');
                    canvas.width = w;
                    canvas.height = h;
                    const ctx = canvas.getContext('2d');
                    ctx.fillStyle = '#ffffff';
                    ctx.fillRect(0, 0, w, h);
                    ctx.drawImage(img, 0, 0, w, h);

                    if (filterType === 'bw' || filterType === 'magic') {
                        applyDocScanFilter(canvas, filterType);
                    }

                    resolve({
                        dataUrl: canvas.toDataURL('image/jpeg', quality),
                        width: canvas.width,
                        height: canvas.height
                    });
                };
                img.onerror = () => resolve({ dataUrl: imgSrc, width: 900, height: 1273 });
                img.src = imgSrc;
            });
        }

        if (compilePdfBtn) {
            compilePdfBtn.addEventListener('click', async () => {
                if (!scannedImagesArray.length) return;

                const spinner = document.getElementById('compileSpinner');
                const btnText = document.getElementById('compileBtnText');
                compilePdfBtn.disabled = true;
                if (spinner) spinner.style.display = 'inline-block';
                if (btnText) btnText.textContent = 'Applying filters & generating PDF...';

                try {
                    const { jsPDF } = window.jspdf;
                    const MAX_PDF_BYTES = 5 * 1024 * 1024;
                    const qualities = [0.82, 0.62, 0.45];
                    let pdfBlob = null;

                    for (let qIdx = 0; qIdx < qualities.length; qIdx++) {
                        const quality = qualities[qIdx];
                        if (qIdx > 0 && btnText) {
                            btnText.textContent = `Compressing PDF to fit under 5 MB (${Math.round(quality * 100)}%)...`;
                        }
                        let doc = null;
                        for (let i = 0; i < scannedImagesArray.length; i++) {
                            const filtered = await getFilteredImageForPdf(scannedImagesArray[i], currentScanFilter, quality);
                            const isLandscape = filtered.width > filtered.height;
                            const orientation = isLandscape ? 'l' : 'p';

                            if (i === 0) {
                                doc = new jsPDF(orientation, 'mm', 'a4');
                            } else {
                                doc.addPage('a4', orientation);
                            }

                            const pageWidth = doc.internal.pageSize.getWidth();
                            const pageHeight = doc.internal.pageSize.getHeight();
                            doc.addImage(filtered.dataUrl, 'JPEG', 0, 0, pageWidth, pageHeight, undefined, 'FAST');
                        }
                        pdfBlob = doc.output('blob');
                        doc = null;
                        if (pdfBlob.size <= MAX_PDF_BYTES) break;
                    }
                    const now = new Date();
                    const dateStr = now.toISOString().slice(0, 10).replace(/-/g, '');
                    const scannedFileName = `scanned_paper_${dateStr}_${Math.floor(Math.random() * 1000)}.pdf`;

                    const scannedFile = new File([pdfBlob], scannedFileName, { type: 'application/pdf', lastModified: Date.now() });
                    scannedFile._isInMemory = true;
                    pdfBlob = null;

                    const deliverCb = activeScanCallback;
                    activeScanCallback = null;
                    if (typeof deliverCb === 'function') {
                        deliverCb(scannedFile);
                    } else if (window.PyqUploadBridge && typeof window.PyqUploadBridge.setScannedPdf === 'function') {
                        window.PyqUploadBridge.setScannedPdf(scannedFile);
                    }

                    scannedImagesArray = [];
                    invalidateScanPreviewCache();
                    if (cameraInput) try { cameraInput.value = ''; } catch (_) {}
                    if (galleryInput) try { galleryInput.value = ''; } catch (_) {}
                    renderScannedThumbnails();
                    closeScanModal();
                } catch (err) {
                    alert('Failed to generate PDF from scanned pages: ' + err.message);
                } finally {
                    compilePdfBtn.disabled = false;
                    if (spinner) spinner.style.display = 'none';
                    const cntEl = document.getElementById('scannedPageCount');
                    if (cntEl) cntEl.textContent = String(scannedImagesArray.length);
                }
            });
        }

        window.PyqDocScanner = {
            getPageCount: () => scannedImagesArray.length,
            clearPages: () => {
                scannedImagesArray = [];
                invalidateScanPreviewCache();
                if (cameraInput) try { cameraInput.value = ''; } catch (_) {}
                if (galleryInput) try { galleryInput.value = ''; } catch (_) {}
                renderScannedThumbnails();
            },
            triggerCameraScan: triggerCameraScan,
            getButtonLabel: () => isMobileDevice ? 'Scan Paper Pages via Camera' : 'Convert Page Images to PDF',
            setOnCompileCallback: (fn) => { activeScanCallback = typeof fn === 'function' ? fn : null; },
            isMobileDevice: isMobileDevice,
            openScanModal: openScanModal,
            closeScanModal: closeScanModal,
            confirm: showScanConfirm,
            unlockScroll: unlockBackgroundScroll
        };

    /* ═══════════════════════════════════════════════
       4-POINT PERSPECTIVE CROP SYSTEM
    ═══════════════════════════════════════════════ */
    (function() {
        const cropModal       = document.getElementById('cropModal');
        const cropImgCanvas   = document.getElementById('cropImageCanvas');
        const cropOvCanvas    = document.getElementById('cropOverlayCanvas');
        const cropContainer   = document.getElementById('cropCanvasContainer');
        const cropPageCounter = document.getElementById('cropPageCounter');
        const cropConfirmBtn  = document.getElementById('cropConfirmBtn');
        const cropSkipBtn     = document.getElementById('cropSkipBtn');
        const cropRotateBtn   = document.getElementById('cropRotateBtn');
        const cropHandleEls     = [0,1,2,3].map(i => document.getElementById('cropHandle'+i));
        const cropEdgeHandleEls = [0,1,2,3].map(i => document.getElementById('cropEdgeHandle'+i));

        let cropQueue      = [];  // File[]
        let cropIdx        = 0;
        let cropImg        = null; // original HTMLImageElement
        let cropFile       = null;
        let cropRotation   = 0;   // 0 | 90 | 180 | 270
        let cropRotCanvas  = null; // full-res rotated canvas (source for warp)
        let cropHandles    = [{x:0,y:0},{x:0,y:0},{x:0,y:0},{x:0,y:0}];
        let cropDragTarget = null; // null | { type: 'corner'|'edge', index, ... }
        let cW = 0, cH = 0;  // container CSS px
        let imgDispX=0, imgDispY=0, imgDispW=0, imgDispH=0; // letterbox in CSS px
        const dpr = () => window.devicePixelRatio || 1;

        /* ── Public entry ── */
        window.startCropQueue = function(files) {
            cropQueue = files; cropIdx = 0; _openCropFor(files[0]);
        };

        /* ── Create a full-res rotated canvas from cropImg ── */
        function _makeRotatedCanvas() {
            const sw = cropImg.naturalWidth, sh = cropImg.naturalHeight;
            const rad = cropRotation * Math.PI / 180;
            const rotated90 = cropRotation % 180 !== 0;
            const outW = rotated90 ? sh : sw;
            const outH = rotated90 ? sw : sh;
            const c = document.createElement('canvas');
            c.width = outW; c.height = outH;
            const ctx = c.getContext('2d');
            ctx.translate(outW/2, outH/2);
            ctx.rotate(rad);
            ctx.drawImage(cropImg, -sw/2, -sh/2);
            return c;
        }

        /* ── Draw image canvas at full quality (DPR-aware) ── */
        function _drawImageCanvas() {
            const r = dpr();
            cropImgCanvas.width  = Math.round(cW * r);
            cropImgCanvas.height = Math.round(cH * r);
            cropImgCanvas.style.width  = cW + 'px';
            cropImgCanvas.style.height = cH + 'px';
            const ctx = cropImgCanvas.getContext('2d');
            ctx.setTransform(r, 0, 0, r, 0, 0);
            ctx.clearRect(0, 0, cW, cH);
            ctx.drawImage(cropRotCanvas, imgDispX, imgDispY, imgDispW, imgDispH);
        }

        /* ── Compute letterbox from a (rotated) canvas into the container ── */
        function _computeLetterbox(srcW, srcH) {
            const scale = Math.min(cW / srcW, cH / srcH);
            imgDispW = srcW * scale;
            imgDispH = srcH * scale;
            imgDispX = (cW - imgDispW) / 2;
            imgDispY = (cH - imgDispH) / 2;
        }

        /* ── Open crop UI for one file ── */
        async function _openCropFor(file) {
            cropFile = file;
            cropRotation = 0;          // reset immediately — before any async gap
            cropRotCanvas = null;      // clear stale canvas so resize events are a no-op
            cropModal.style.display = 'flex';
            if (typeof lockBackgroundScroll === 'function') lockBackgroundScroll();

            // Wipe both canvases and hide handles immediately (synchronous) so the old
            // image and handles never flash while the new file is being read asynchronously
            if (cropImgCanvas) {
                const ctx = cropImgCanvas.getContext('2d');
                ctx.save();
                ctx.setTransform(1, 0, 0, 1, 0, 0);
                ctx.clearRect(0, 0, cropImgCanvas.width, cropImgCanvas.height);
                ctx.restore();
            }
            if (cropOvCanvas) {
                const ctx = cropOvCanvas.getContext('2d');
                ctx.save();
                ctx.setTransform(1, 0, 0, 1, 0, 0);
                ctx.clearRect(0, 0, cropOvCanvas.width, cropOvCanvas.height);
                ctx.restore();
            }
            cropHandleEls.forEach(el => { if (el) el.style.display = 'none'; });
            cropEdgeHandleEls.forEach(el => { if (el) el.style.display = 'none'; });

            const url = await _fileToDataUrl(file);
            cropImg = await _loadImg(url);
            cropRotation = 0;          // ensure clean even after awaits
            cropRotCanvas = _makeRotatedCanvas();
            await new Promise(r => requestAnimationFrame(r));
            await new Promise(r => requestAnimationFrame(r));
            cW = cropContainer.clientWidth;
            cH = cropContainer.clientHeight;
            _computeLetterbox(cropRotCanvas.width, cropRotCanvas.height);
            _initOverlayCanvas();
            _drawImageCanvas();
            _initHandles();
            _updateHandleEls();
            _drawOverlay();
            if (cropPageCounter) cropPageCounter.textContent = `Page ${cropIdx+1} of ${cropQueue.length}`;
        }

        function _initOverlayCanvas() {
            const r = dpr();
            cropOvCanvas.width  = Math.round(cW * r);
            cropOvCanvas.height = Math.round(cH * r);
            cropOvCanvas.style.width  = cW + 'px';
            cropOvCanvas.style.height = cH + 'px';
        }

        function _detectPaperCorners(srcCanvas) {
            try {
                const maxSide = 200;
                const sw = srcCanvas.width, sh = srcCanvas.height;
                if (!sw || !sh) return null;
                const scale = Math.min(1, maxSide / Math.max(sw, sh));
                const w = Math.max(40, Math.round(sw * scale));
                const h = Math.max(40, Math.round(sh * scale));

                const tmp = document.createElement('canvas');
                tmp.width = w; tmp.height = h;
                const tctx = tmp.getContext('2d', { willReadFrequently: true });
                tctx.drawImage(srcCanvas, 0, 0, w, h);
                const d = tctx.getImageData(0, 0, w, h).data;

                const lum = new Float32Array(w * h);
                for (let i = 0, p = 0; i < w * h; i++, p += 4) {
                    lum[i] = 0.299 * d[p] + 0.587 * d[p + 1] + 0.114 * d[p + 2];
                }

                // 3x3 smooth to suppress fine text edges
                const sm = new Float32Array(w * h);
                for (let y = 1; y < h - 1; y++) {
                    for (let x = 1; x < w - 1; x++) {
                        const i = y * w + x;
                        sm[i] = (
                            lum[i - w - 1] + lum[i - w] + lum[i - w + 1] +
                            lum[i - 1]     + lum[i]     + lum[i + 1] +
                            lum[i + w - 1] + lum[i + w] + lum[i + w + 1]
                        ) / 9;
                    }
                }

                // Sobel edge magnitude
                const grad = new Float32Array(w * h);
                let sum = 0, sumSq = 0, cnt = 0;
                for (let y = 2; y < h - 2; y++) {
                    for (let x = 2; x < w - 2; x++) {
                        const i = y * w + x;
                        const gx = -sm[i - w - 1] + sm[i - w + 1] - 2 * sm[i - 1] + 2 * sm[i + 1] - sm[i + w - 1] + sm[i + w + 1];
                        const gy = -sm[i - w - 1] - 2 * sm[i - w] - sm[i - w + 1] + sm[i + w - 1] + 2 * sm[i + w] + sm[i + w + 1];
                        const g = Math.abs(gx) + Math.abs(gy);
                        grad[i] = g;
                        sum += g; sumSq += g * g; cnt++;
                    }
                }
                if (!cnt) return null;
                const mean = sum / cnt;
                const std = Math.sqrt(Math.max(0, sumSq / cnt - mean * mean));
                const thresh = Math.max(45, mean + 1.45 * std);

                let tl = null, tr = null, br = null, bl = null;
                let minAdd = Infinity, maxAdd = -Infinity, maxSub = -Infinity, minSub = Infinity;

                for (let y = 2; y < h - 2; y++) {
                    for (let x = 2; x < w - 2; x++) {
                        if (grad[y * w + x] < thresh) continue;
                        const add = x + y;
                        const sub = x - y;
                        if (add < minAdd) { minAdd = add; tl = [x, y]; }
                        if (sub > maxSub) { maxSub = sub; tr = [x, y]; }
                        if (add > maxAdd) { maxAdd = add; br = [x, y]; }
                        if (sub < minSub) { minSub = sub; bl = [x, y]; }
                    }
                }
                if (!tl || !tr || !br || !bl) return null;

                // Sanity check: must form a valid, non-collapsed page quad
                const topW = tr[0] - tl[0];
                const botW = br[0] - bl[0];
                const leftH = bl[1] - tl[1];
                const rightH = br[1] - tr[1];
                if (topW < w * 0.35 || botW < w * 0.35 || leftH < h * 0.35 || rightH < h * 0.35) {
                    return null;
                }
                const quad = [tl, tr, br, bl];
                let area = 0;
                for (let i = 0; i < 4; i++) {
                    const [x1, y1] = quad[i];
                    const [x2, y2] = quad[(i + 1) % 4];
                    area += x1 * y2 - x2 * y1;
                }
                area = Math.abs(area) / 2;
                const totalArea = w * h;
                if (area < totalArea * 0.25 || area > totalArea * 0.97) return null;

                return quad.map(([x, y]) => ({
                    x: imgDispX + (x / w) * imgDispW,
                    y: imgDispY + (y / h) * imgDispH,
                }));
            } catch (_) {
                return null;
            }
        }

        function _initHandles() {
            const detected = cropRotCanvas ? _detectPaperCorners(cropRotCanvas) : null;
            if (detected) {
                cropHandles = detected;
                return;
            }
            const m = 0.07;
            cropHandles = [
                {x: imgDispX + imgDispW*m,     y: imgDispY + imgDispH*m    },
                {x: imgDispX + imgDispW*(1-m), y: imgDispY + imgDispH*m    },
                {x: imgDispX + imgDispW*(1-m), y: imgDispY + imgDispH*(1-m)},
                {x: imgDispX + imgDispW*m,     y: imgDispY + imgDispH*(1-m)},
            ];
        }

        function _updateHandleEls() {
            cropHandleEls.forEach((el, i) => {
                if (el && cropHandles[i]) {
                    el.style.left = cropHandles[i].x + 'px';
                    el.style.top  = cropHandles[i].y + 'px';
                    el.style.display = '';
                }
            });
            cropEdgeHandleEls.forEach((el, i) => {
                if (el && cropHandles[i]) {
                    const next = (i + 1) % 4;
                    const hA = cropHandles[i];
                    const hB = cropHandles[next];
                    const midX = (hA.x + hB.x) / 2;
                    const midY = (hA.y + hB.y) / 2;
                    const angle = Math.atan2(hB.y - hA.y, hB.x - hA.x) * 180 / Math.PI;
                    el.style.left = midX + 'px';
                    el.style.top  = midY + 'px';
                    el.style.transform = `translate(-50%, -50%) rotate(${angle}deg)`;
                    el.style.display = '';
                }
            });
        }

        /* ── Overlay: dark vignette + crop polygon + edge lines + corner accents ── */
        function _drawOverlay() {
            const r = dpr();
            const ctx = cropOvCanvas.getContext('2d');
            ctx.setTransform(r, 0, 0, r, 0, 0); // reset + DPR scale
            ctx.clearRect(0, 0, cW, cH);

            // Dark vignette
            ctx.fillStyle = 'rgba(10,14,28,.55)';
            ctx.fillRect(0, 0, cW, cH);

            // Cut out crop area
            ctx.save();
            ctx.globalCompositeOperation = 'destination-out';
            ctx.beginPath();
            cropHandles.forEach((h,i) => i===0 ? ctx.moveTo(h.x,h.y) : ctx.lineTo(h.x,h.y));
            ctx.closePath(); ctx.fill();
            ctx.restore();

            // Draw the 4 connecting edge lines with active highlighting
            for (let i = 0; i < 4; i++) {
                const hA = cropHandles[i];
                const hB = cropHandles[(i + 1) % 4];
                const isActiveEdge = (cropDragTarget && cropDragTarget.type === 'edge' && cropDragTarget.index === i);

                ctx.beginPath();
                ctx.moveTo(hA.x, hA.y);
                ctx.lineTo(hB.x, hB.y);
                ctx.strokeStyle = isActiveEdge ? '#38bdf8' : '#818cf8';
                ctx.lineWidth = isActiveEdge ? 3.5 : 2;
                ctx.stroke();
            }

            // L-shaped corner accents
            const L = 20;
            const acc = [
                {h:0, dx1:1,dy1:0, dx2:0,dy2:1},
                {h:1, dx1:-1,dy1:0, dx2:0,dy2:1},
                {h:2, dx1:-1,dy1:0, dx2:0,dy2:-1},
                {h:3, dx1:1,dy1:0, dx2:0,dy2:-1},
            ];
            ctx.strokeStyle = '#6366f1'; ctx.lineWidth = 3; ctx.lineCap = 'round';
            acc.forEach(({h, dx1,dy1,dx2,dy2}) => {
                const {x,y} = cropHandles[h];
                ctx.beginPath();
                ctx.moveTo(x+dx1*L, y+dy1*L); ctx.lineTo(x,y); ctx.lineTo(x+dx2*L, y+dy2*L);
                ctx.stroke();
            });
        }

        /* ── Point-to-segment distance for line dragging ── */
        function _distToSegment(px, py, x1, y1, x2, y2) {
            const dx = x2 - x1, dy = y2 - y1;
            const lenSq = dx * dx + dy * dy;
            if (lenSq === 0) return Math.hypot(px - x1, py - y1);
            let t = ((px - x1) * dx + (py - y1) * dy) / lenSq;
            t = Math.max(0, Math.min(1, t));
            return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
        }

        /* ── Hit-testing: checks corners first, then the 4 connecting edges ── */
        function _hitTest(x, y) {
            // 1. Check corner handles (radius ~42px)
            let bestCorner = -1, bestCornerDist = 42;
            cropHandles.forEach((h, i) => {
                const d = Math.hypot(h.x - x, h.y - y);
                if (d < bestCornerDist) {
                    bestCornerDist = d;
                    bestCorner = i;
                }
            });
            if (bestCorner >= 0) {
                return { type: 'corner', index: bestCorner };
            }

            // 2. Check 4 edge lines connecting the corners (tolerance ~32px)
            let bestEdge = -1, bestEdgeDist = 32;
            for (let i = 0; i < 4; i++) {
                const hA = cropHandles[i];
                const hB = cropHandles[(i + 1) % 4];
                const d = _distToSegment(x, y, hA.x, hA.y, hB.x, hB.y);
                if (d < bestEdgeDist) {
                    bestEdgeDist = d;
                    bestEdge = i;
                }
            }
            if (bestEdge >= 0) {
                return {
                    type: 'edge',
                    index: bestEdge,
                    startX: x,
                    startY: y,
                    startHandles: cropHandles.map(h => ({ x: h.x, y: h.y }))
                };
            }

            return null;
        }

        /* ── Pointer interaction (corners & edge lines) ── */
        cropContainer.addEventListener('pointerdown', e => {
            const rc = cropContainer.getBoundingClientRect();
            const x = e.clientX - rc.left, y = e.clientY - rc.top;
            const hit = _hitTest(x, y);
            if (hit) {
                cropDragTarget = hit;
                if (hit.type === 'corner' && cropHandleEls[hit.index]) {
                    cropHandleEls[hit.index].classList.add('active');
                } else if (hit.type === 'edge' && cropEdgeHandleEls[hit.index]) {
                    cropEdgeHandleEls[hit.index].classList.add('active');
                }
                cropContainer.setPointerCapture(e.pointerId);
                cropContainer.style.cursor = 'grabbing';
                _drawOverlay();
                e.preventDefault();
            }
        });

        cropContainer.addEventListener('pointermove', e => {
            const rc = cropContainer.getBoundingClientRect();
            const x = e.clientX - rc.left, y = e.clientY - rc.top;

            if (!cropDragTarget) {
                // Update cursor affordance on hover
                const hit = _hitTest(x, y);
                if (!hit) {
                    cropContainer.style.cursor = 'default';
                } else if (hit.type === 'corner') {
                    cropContainer.style.cursor = 'grab';
                } else if (hit.type === 'edge') {
                    const hA = cropHandles[hit.index];
                    const hB = cropHandles[(hit.index + 1) % 4];
                    const angle = Math.abs(Math.atan2(hB.y - hA.y, hB.x - hA.x) * 180 / Math.PI);
                    cropContainer.style.cursor = (angle < 45 || angle > 135) ? 'ns-resize' : 'ew-resize';
                }
                return;
            }

            e.preventDefault();

            if (cropDragTarget.type === 'corner') {
                // Drag single corner with anti-inversion constraints
                const idx = cropDragTarget.index;
                let nx = Math.max(0, Math.min(cW, x));
                let ny = Math.max(0, Math.min(cH, y));
                const minGap = 20;

                if (idx === 0) { // Top-Left
                    nx = Math.min(nx, cropHandles[1].x - minGap);
                    ny = Math.min(ny, cropHandles[3].y - minGap);
                } else if (idx === 1) { // Top-Right
                    nx = Math.max(nx, cropHandles[0].x + minGap);
                    ny = Math.min(ny, cropHandles[2].y - minGap);
                } else if (idx === 2) { // Bottom-Right
                    nx = Math.max(nx, cropHandles[3].x + minGap);
                    ny = Math.max(ny, cropHandles[1].y + minGap);
                } else if (idx === 3) { // Bottom-Left
                    nx = Math.min(nx, cropHandles[2].x - minGap);
                    ny = Math.max(ny, cropHandles[0].y + minGap);
                }

                cropHandles[idx] = { x: nx, y: ny };
            } else if (cropDragTarget.type === 'edge') {
                // Drag entire edge: move both connected corners together
                const edgeIdx = cropDragTarget.index;
                const idxA = edgeIdx;
                const idxB = (edgeIdx + 1) % 4;
                const origA = cropDragTarget.startHandles[idxA];
                const origB = cropDragTarget.startHandles[idxB];

                const dx = x - cropDragTarget.startX;
                const dy = y - cropDragTarget.startY;
                const minGap = 20;

                let minDx = Math.max(-origA.x, -origB.x);
                let maxDx = Math.min(cW - origA.x, cW - origB.x);
                let minDy = Math.max(-origA.y, -origB.y);
                let maxDy = Math.min(cH - origA.y, cH - origB.y);

                // Anti-inversion limits relative to opposite edge
                if (edgeIdx === 0) { // Top edge (0 & 1): can't move below Bottom edge (3 & 2)
                    const maxDyA = (cropDragTarget.startHandles[3].y - minGap) - origA.y;
                    const maxDyB = (cropDragTarget.startHandles[2].y - minGap) - origB.y;
                    maxDy = Math.min(maxDy, maxDyA, maxDyB);
                } else if (edgeIdx === 1) { // Right edge (1 & 2): can't move left of Left edge (0 & 3)
                    const minDxA = (cropDragTarget.startHandles[0].x + minGap) - origA.x;
                    const minDxB = (cropDragTarget.startHandles[3].x + minGap) - origB.x;
                    minDx = Math.max(minDx, minDxA, minDxB);
                } else if (edgeIdx === 2) { // Bottom edge (2 & 3): can't move above Top edge (1 & 0)
                    const minDyA = (cropDragTarget.startHandles[1].y + minGap) - origA.y;
                    const minDyB = (cropDragTarget.startHandles[0].y + minGap) - origB.y;
                    minDy = Math.max(minDy, minDyA, minDyB);
                } else if (edgeIdx === 3) { // Left edge (3 & 0): can't move right of Right edge (2 & 1)
                    const maxDxA = (cropDragTarget.startHandles[2].x - minGap) - origA.x;
                    const maxDxB = (cropDragTarget.startHandles[1].x - minGap) - origB.x;
                    maxDx = Math.min(maxDx, maxDxA, maxDxB);
                }

                const clampedDx = Math.max(minDx, Math.min(maxDx, dx));
                const clampedDy = Math.max(minDy, Math.min(maxDy, dy));

                cropHandles[idxA] = { x: origA.x + clampedDx, y: origA.y + clampedDy };
                cropHandles[idxB] = { x: origB.x + clampedDx, y: origB.y + clampedDy };
            }

            _updateHandleEls();
            _drawOverlay();
        });

        function _endDrag() {
            if (cropDragTarget) {
                if (cropDragTarget.type === 'corner' && cropHandleEls[cropDragTarget.index]) {
                    cropHandleEls[cropDragTarget.index].classList.remove('active');
                } else if (cropDragTarget.type === 'edge' && cropEdgeHandleEls[cropDragTarget.index]) {
                    cropEdgeHandleEls[cropDragTarget.index].classList.remove('active');
                }
                cropDragTarget = null;
                cropContainer.style.cursor = 'default';
                _drawOverlay();
            }
        }

        cropContainer.addEventListener('pointerup', _endDrag);
        cropContainer.addEventListener('pointercancel', _endDrag);

        /* ── Rotate button ── */
        cropRotateBtn && cropRotateBtn.addEventListener('click', () => {
            cropRotation = (cropRotation + 90) % 360;
            cropRotCanvas = _makeRotatedCanvas();
            _computeLetterbox(cropRotCanvas.width, cropRotCanvas.height);
            _drawImageCanvas();
            _initHandles();
            _updateHandleEls();
            _drawOverlay();
        });

        /* ── Window resize: preserve relative handle positions ── */
        window.addEventListener('resize', () => {
            if (cropModal && cropModal.style.display !== 'none' && cropRotCanvas) {
                const prevCW = cW, prevCH = cH;
                cW = cropContainer.clientWidth;
                cH = cropContainer.clientHeight;
                if (cW > 0 && cH > 0 && prevCW > 0 && prevCH > 0) {
                    const scaleX = cW / prevCW;
                    const scaleY = cH / prevCH;
                    cropHandles = cropHandles.map(h => ({ x: h.x * scaleX, y: h.y * scaleY }));
                    _computeLetterbox(cropRotCanvas.width, cropRotCanvas.height);
                    _initOverlayCanvas();
                    _drawImageCanvas();
                    _updateHandleEls();
                    _drawOverlay();
                }
            }
        });

        /* ── Homography warp ── */
        function _solveLinear(A, b) {
            const n=b.length, M=A.map((row,i)=>[...row,b[i]]);
            for(let c=0;c<n;c++){
                let mr=c;
                for(let r=c+1;r<n;r++) if(Math.abs(M[r][c])>Math.abs(M[mr][c])) mr=r;
                [M[c],M[mr]]=[M[mr],M[c]];
                if(Math.abs(M[c][c])<1e-10) continue;
                for(let r=0;r<n;r++){ if(r===c) continue; const f=M[r][c]/M[c][c]; for(let k=c;k<=n;k++) M[r][k]-=f*M[c][k]; }
            }
            return M.map((row,i)=> Math.abs(row[i]) < 1e-10 ? 0 : row[n]/row[i]);
        }
        function _H(src,dst){
            const A=[],b=[];
            for(let i=0;i<4;i++){
                const [sx,sy]=[src[i][0],src[i][1]],[dx,dy]=[dst[i][0],dst[i][1]];
                A.push([sx,sy,1,0,0,0,-dx*sx,-dx*sy]);b.push(dx);
                A.push([0,0,0,sx,sy,1,-dy*sx,-dy*sy]);b.push(dy);
            }
            const h=_solveLinear(A,b);
            return [[h[0],h[1],h[2]],[h[3],h[4],h[5]],[h[6],h[7],1]];
        }
        function _pH(H,[x,y]){const w=H[2][0]*x+H[2][1]*y+H[2][2]; return [(H[0][0]*x+H[0][1]*y+H[0][2])/w,(H[1][0]*x+H[1][1]*y+H[1][2])/w];}
        function _warp(src, corners, dstW, dstH){
            const dst=document.createElement('canvas'); dst.width=dstW; dst.height=dstH;
            const dc=dst.getContext('2d'), sc=src.getContext('2d');
            const sd=sc.getImageData(0,0,src.width,src.height), dd=dc.createImageData(dstW,dstH);
            const sp=sd.data, dp=dd.data, sW=src.width, sH=src.height;
            const HH=_H([[0,0],[dstW,0],[dstW,dstH],[0,dstH]], corners);
            for(let dy=0;dy<dstH;dy++)for(let dx=0;dx<dstW;dx++){
                const [sx,sy]=_pH(HH,[dx,dy]);
                const x0=Math.floor(sx),y0=Math.floor(sy),x1=x0+1,y1=y0+1;
                const fx=sx-x0,fy=sy-y0, di=(dy*dstW+dx)*4;
                if(x0<0||y0<0||x1>sW||y1>sH){dp[di]=dp[di+1]=dp[di+2]=255;dp[di+3]=255;continue;}
                const s=(x,y,c)=>sp[(Math.max(0,Math.min(sH-1,y))*sW+Math.max(0,Math.min(sW-1,x)))*4+c];
                for(let c=0;c<3;c++) dp[di+c]=Math.round(s(x0,y0,c)*(1-fx)*(1-fy)+s(x1,y0,c)*fx*(1-fy)+s(x0,y1,c)*(1-fx)*fy+s(x1,y1,c)*fx*fy);
                dp[di+3]=255;
            }
            dc.putImageData(dd,0,0); return dst;
        }

        /* ── Apply crop & advance queue ── */
        async function _applyCrop() {
            // Convert display CSS px → cropRotCanvas pixel coords
            const sx = cropRotCanvas.width  / imgDispW;
            const sy = cropRotCanvas.height / imgDispH;
            const corners = cropHandles.map(h => [
                (h.x - imgDispX) * sx,
                (h.y - imgDispY) * sy
            ]);
            const quadW = Math.max(
                Math.hypot(corners[1][0] - corners[0][0], corners[1][1] - corners[0][1]),
                Math.hypot(corners[2][0] - corners[3][0], corners[2][1] - corners[3][1])
            );
            const quadH = Math.max(
                Math.hypot(corners[3][0] - corners[0][0], corners[3][1] - corners[0][1]),
                Math.hypot(corners[2][0] - corners[1][0], corners[2][1] - corners[1][1])
            );
            const isLandscape = quadW > quadH * 1.08;
            const outW = isLandscape ? Math.round(1400 * Math.SQRT2) : 1400;
            const outH = isLandscape ? 1400 : Math.round(1400 * Math.SQRT2);
            const warped = _warp(cropRotCanvas, corners, outW, outH);
            const final=document.createElement('canvas'); final.width=outW; final.height=outH;
            const fCtx=final.getContext('2d');
            fCtx.fillStyle='#fff'; fCtx.fillRect(0,0,outW,outH);
            fCtx.drawImage(warped,0,0);
            scannedImagesArray.push(final.toDataURL('image/jpeg',0.88));
            _next();
        }
        async function _skipCrop() {
            const dataUrl = await (typeof resizeImageForScan==='function'?resizeImageForScan(cropFile):_fileToDataUrl(cropFile));
            if(dataUrl) scannedImagesArray.push(dataUrl);
            _next();
        }
        function _next() {
            cropIdx++;
            if(cropIdx<cropQueue.length){ _openCropFor(cropQueue[cropIdx]); }
            else {
                cropQueue = [];
                cropIdx = 0;
                cropImg = null;
                cropFile = null;
                cropRotCanvas = null;
                cropModal.style.display='none';
                if(typeof renderScannedThumbnails==='function') renderScannedThumbnails();
                if(typeof openScanModal==='function') openScanModal();
            }
        }

        cropConfirmBtn && cropConfirmBtn.addEventListener('click', async () => {
            cropConfirmBtn.disabled=true; cropConfirmBtn.textContent='Processing...';
            await _applyCrop();
            cropConfirmBtn.disabled=false; cropConfirmBtn.innerHTML='✓ Crop &amp; Add';
        });
        cropSkipBtn && cropSkipBtn.addEventListener('click', _skipCrop);

        window.cancelCurrentCrop = function() {
            cropQueue = [];
            cropIdx = 0;
            cropImg = null;
            cropFile = null;
            cropRotCanvas = null;
            if (cropModal) cropModal.style.display = 'none';
            if (typeof renderScannedThumbnails === 'function') renderScannedThumbnails();
            if (typeof openScanModal === 'function') openScanModal();
        };

        const closeCropModalBtn = document.getElementById('closeCropModalBtn');
        if (closeCropModalBtn) {
            closeCropModalBtn.addEventListener('click', async () => {
                const ok = await showScanConfirm({
                    title: 'Discard cropped photo?',
                    message: 'Discard this photo and cancel cropping?',
                    stayText: 'Keep Cropping',
                    discardText: 'Discard'
                });
                if (ok) {
                    window.cancelCurrentCrop();
                }
            });
        }

        function _fileToDataUrl(f){return new Promise((res,rej)=>{const r=new FileReader();r.onload=e=>res(e.target.result);r.onerror=rej;r.readAsDataURL(f);});}
        function _loadImg(s){return new Promise((res,rej)=>{const i=new Image();i.onload=()=>res(i);i.onerror=rej;i.src=s;});}
    })();


})();

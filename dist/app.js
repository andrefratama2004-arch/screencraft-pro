import { AnnotationManager } from "./annotations.js";
import { StudioCompositor } from "./compositor.js";
import { StudioRecorder } from "./recorder.js";
import { BACKGROUND_PRESETS, } from "./types.js";
function byId(id) {
    const el = document.getElementById(id);
    if (!el)
        throw new Error(`Element #${id} tidak ditemukan.`);
    return el;
}
function formatDuration(totalSec) {
    const mins = Math.floor(totalSec / 60);
    const secs = totalSec % 60;
    return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}
function formatBytes(bytes) {
    if (bytes < 1024)
        return `${bytes} B`;
    if (bytes < 1024 * 1024)
        return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}
document.addEventListener("DOMContentLoaded", () => {
    // Core Canvas & Modules
    const canvasStage = byId("canvas-stage");
    const canvas = byId("studio-canvas");
    const countdownOverlay = byId("countdown-overlay");
    const countdownNumber = byId("countdown-number");
    const toastEl = byId("toast");
    // Topbar controls
    const recBadge = byId("rec-badge");
    const recTimer = byId("rec-timer");
    const btnStartRec = byId("btn-start-rec");
    const btnPauseRec = byId("btn-pause-rec");
    const btnStopRec = byId("btn-stop-rec");
    // Source controls
    const btnScreen = byId("btn-screen");
    const mobileScreenNote = byId("mobile-screen-note");
    const btnSlide = byId("btn-slide");
    const inpSlide = byId("inp-slide");
    const btnWebcam = byId("btn-webcam");
    const btnFlipCam = byId("btn-flip-cam");
    const btnMic = byId("btn-mic");
    const chkSystemAudio = byId("chk-system-audio");
    const micMeterFill = byId("mic-meter-fill");
    // Studio controls
    const bgGrid = byId("bg-grid");
    const rngPadding = byId("rng-padding");
    const valPadding = byId("val-padding");
    const rngRadius = byId("rng-radius");
    const valRadius = byId("val-radius");
    const chkShadow = byId("chk-shadow");
    const selQuality = byId("sel-quality");
    const selFps = byId("sel-fps");
    const selAspect = byId("sel-aspect");
    const selFormat = byId("sel-format");
    const chkCountdown = byId("chk-countdown");
    const chkCredit = byId("chk-credit");
    // Webcam controls
    const rngCamSize = byId("rng-cam-size");
    const valCamSize = byId("val-cam-size");
    const chkCamMirror = byId("chk-cam-mirror");
    const chkCamBorder = byId("chk-cam-border");
    // Annotation controls
    const rngStrokeSize = byId("rng-stroke-size");
    const btnUndo = byId("btn-undo");
    const btnClearDraw = byId("btn-clear-draw");
    const stageHint = byId("stage-hint");
    // Clips library
    const clipsSection = byId("clips-section");
    const clipsList = byId("clips-list");
    const clipsCount = byId("clips-count");
    const btnClearAll = byId("btn-clear-all");
    // App state
    const initialConfig = {
        background: "aurora",
        padding: 44,
        cornerRadius: 20,
        shadow: true,
        webcamEnabled: false,
        webcamShape: "circle",
        webcamSize: 230,
        webcamX: 0.88,
        webcamY: 0.8,
        webcamMirror: true,
        webcamBorder: true,
        showCredit: true,
        creditText: "Dibuat oleh Andre Fratama",
    };
    const annotations = new AnnotationManager();
    const compositor = new StudioCompositor(canvas, annotations, initialConfig);
    let recordingState = "idle";
    let currentTool = "move";
    let currentColor = "#ef4444";
    let currentStrokeSize = 6;
    let isDraggingWebcam = false;
    let isDrawing = false;
    let dragOffsetX = 0;
    let dragOffsetY = 0;
    let timerInterval = null;
    let micMeterRaf = null;
    let toastTimeout = null;
    let slideObjectUrl = null;
    const clips = [];
    const showToast = (msg) => {
        toastEl.textContent = msg;
        toastEl.classList.add("show");
        if (toastTimeout !== null)
            window.clearTimeout(toastTimeout);
        toastTimeout = window.setTimeout(() => {
            toastEl.classList.remove("show");
        }, 3000);
    };
    const updateRecordingUI = () => {
        const isRec = recordingState === "recording";
        const isPaused = recordingState === "paused";
        const isActive = isRec || isPaused;
        btnStartRec.classList.toggle("hidden", isActive);
        btnStartRec.disabled = recordingState === "countdown";
        btnPauseRec.classList.toggle("hidden", !isActive);
        btnStopRec.classList.toggle("hidden", !isActive);
        btnPauseRec.textContent = isPaused ? "▶️ Lanjut" : "⏸️ Jeda";
        recBadge.classList.toggle("active", isRec);
        recBadge.classList.toggle("paused", isPaused);
        if (!isActive) {
            recTimer.textContent = "00:00";
        }
    };
    const recorder = new StudioRecorder({
        onScreenEnded: () => {
            compositor.setScreenVideo(null);
            btnScreen.classList.remove("active");
            btnScreen.textContent = "🖥️ Pilih Layar";
            if (recordingState === "recording" || recordingState === "paused") {
                recorder.stopRecording();
            }
            showToast("Berbagi layar dihentikan.");
        },
        onRecordingFinished: (clip) => {
            compositor.setRecordingMode(false);
            if (timerInterval !== null) {
                window.clearInterval(timerInterval);
                timerInterval = null;
            }
            recordingState = "idle";
            updateRecordingUI();
            clips.unshift(clip);
            renderClips();
            clipsSection.scrollIntoView({ behavior: "smooth", block: "nearest" });
            showToast(`Rekaman selesai (${formatDuration(clip.durationSec)}, ${formatBytes(clip.sizeBytes)})!`);
        },
        onError: (msg) => {
            compositor.setRecordingMode(false);
            if (timerInterval !== null) {
                window.clearInterval(timerInterval);
                timerInterval = null;
            }
            showToast(msg);
            recordingState = "idle";
            updateRecordingUI();
        },
    });
    compositor.start();
    const applyAspectUI = (aspect) => {
        compositor.setAspect(aspect);
        canvasStage.classList.toggle("portrait", aspect === "9:16");
    };
    // Detect mobile / unsupported screen share browsers cleanly
    if (!recorder.isScreenShareSupported()) {
        btnScreen.disabled = true;
        btnScreen.textContent = "🖥️ Rekam Layar (Khusus PC/Laptop)";
        mobileScreenNote.classList.remove("hidden");
        if (window.innerWidth <= 768) {
            selAspect.value = "9:16";
            applyAspectUI("9:16");
        }
    }
    // Mic level meter animation loop
    const updateMicMeter = () => {
        const level = recorder.hasMicrophone() ? recorder.getMicLevel() : 0;
        micMeterFill.style.width = `${Math.round(level * 100)}%`;
        micMeterRaf = requestAnimationFrame(updateMicMeter);
    };
    micMeterRaf = requestAnimationFrame(updateMicMeter);
    // Build Background Preset Swatches (safe DOM, no innerHTML)
    const buildBgSwatches = () => {
        BACKGROUND_PRESETS.forEach((preset) => {
            const btn = document.createElement("button");
            btn.type = "button";
            btn.className = "bg-swatch";
            btn.dataset.bg = preset.id;
            btn.title = preset.label;
            btn.setAttribute("aria-label", `Latar ${preset.label}`);
            if (preset.id === "none") {
                btn.classList.add("bg-swatch-none");
                btn.textContent = "Full";
            }
            else {
                const stopStr = preset.stops[2]
                    ? `${preset.stops[0]}, ${preset.stops[1]}, ${preset.stops[2]}`
                    : `${preset.stops[0]}, ${preset.stops[1]}`;
                btn.style.background = `linear-gradient(${preset.angleDeg}deg, ${stopStr})`;
            }
            if (preset.id === initialConfig.background) {
                btn.classList.add("active");
            }
            btn.addEventListener("click", () => {
                compositor.updateConfig({ background: preset.id });
                bgGrid.querySelectorAll(".bg-swatch").forEach((el) => el.classList.remove("active"));
                btn.classList.add("active");
            });
            bgGrid.appendChild(btn);
        });
    };
    buildBgSwatches();
    // Source Buttons
    btnScreen.addEventListener("click", async () => {
        if (!recorder.isScreenShareSupported()) {
            showToast("Browser HP tidak mendukung rekam layar. Gunakan Slide/Gambar atau Kamera.");
            return;
        }
        if (recorder.hasScreen()) {
            recorder.stopScreenShare();
            compositor.setScreenVideo(null);
            btnScreen.classList.remove("active");
            btnScreen.textContent = "🖥️ Pilih Layar";
            showToast("Layar dimatikan.");
            return;
        }
        try {
            const video = await recorder.startScreenShare(chkSystemAudio.checked);
            compositor.setScreenVideo(video);
            btnScreen.classList.add("active");
            btnScreen.textContent = "🖥️ Hentikan Layar";
            showToast("Layar terhubung! Siap direkam.");
        }
        catch {
            showToast("Pemilihan layar dibatalkan.");
        }
    });
    btnSlide.addEventListener("click", () => {
        if (compositor.hasSlideImage()) {
            compositor.setSlideImage(null);
            if (slideObjectUrl) {
                URL.revokeObjectURL(slideObjectUrl);
                slideObjectUrl = null;
            }
            inpSlide.value = "";
            btnSlide.classList.remove("active");
            btnSlide.textContent = "🖼️ Pilih Slide / Gambar";
            showToast("Slide/gambar dilepas.");
            return;
        }
        inpSlide.click();
    });
    inpSlide.addEventListener("change", () => {
        const file = inpSlide.files?.[0];
        if (!file)
            return;
        if (slideObjectUrl) {
            URL.revokeObjectURL(slideObjectUrl);
        }
        const url = URL.createObjectURL(file);
        slideObjectUrl = url;
        const img = new Image();
        img.onload = () => {
            compositor.setSlideImage(img);
            btnSlide.classList.add("active");
            btnSlide.textContent = "🖼️ Hapus Slide / Gambar";
            showToast("Slide dimuat! Bisa dicoret langsung & ditambah webcam bubble.");
        };
        img.onerror = () => {
            showToast("Gagal memuat gambar.");
        };
        img.src = url;
    });
    btnWebcam.addEventListener("click", async () => {
        if (recorder.hasWebcam()) {
            recorder.stopWebcam();
            compositor.setWebcamVideo(null);
            compositor.updateConfig({ webcamEnabled: false });
            btnWebcam.classList.remove("active");
            btnWebcam.textContent = "📷 Aktifkan Kamera";
            btnFlipCam.classList.add("hidden");
            showToast("Kamera dimatikan.");
            return;
        }
        try {
            const video = await recorder.startWebcam("user");
            compositor.setWebcamVideo(video);
            compositor.updateConfig({ webcamEnabled: true, webcamMirror: chkCamMirror.checked });
            btnWebcam.classList.add("active");
            btnWebcam.textContent = "📷 Matikan Kamera";
            btnFlipCam.textContent = "🔄 Ganti Kamera (Belakang)";
            btnFlipCam.classList.remove("hidden");
            showToast(recorder.hasScreen() || compositor.hasSlideImage()
                ? "Webcam bubble aktif — seret di preview untuk geser posisi."
                : "Kamera Studio aktif! Siap direkam.");
        }
        catch {
            showToast("Izin kamera ditolak atau kamera tidak tersedia.");
        }
    });
    btnFlipCam.addEventListener("click", async () => {
        if (!recorder.hasWebcam())
            return;
        const nextFacing = recorder.getCameraFacing() === "user" ? "environment" : "user";
        try {
            const video = await recorder.startWebcam(nextFacing);
            compositor.setWebcamVideo(video);
            const shouldMirror = nextFacing === "user";
            chkCamMirror.checked = shouldMirror;
            compositor.updateConfig({ webcamMirror: shouldMirror });
            btnFlipCam.textContent =
                nextFacing === "user" ? "🔄 Ganti Kamera (Belakang)" : "🔄 Ganti Kamera (Depan)";
            showToast(nextFacing === "user" ? "Beralih ke kamera depan." : "Beralih ke kamera belakang.");
        }
        catch {
            showToast("Kamera belakang tidak tersedia di perangkat ini.");
        }
    });
    btnMic.addEventListener("click", async () => {
        if (recorder.hasMicrophone()) {
            recorder.stopMicrophone();
            btnMic.classList.remove("active");
            btnMic.textContent = "🎙️ Aktifkan Mikrofon";
            showToast("Mikrofon dimatikan.");
            return;
        }
        try {
            await recorder.startMicrophone();
            btnMic.classList.add("active");
            btnMic.textContent = "🎙️ Matikan Mikrofon";
            showToast("Mikrofon aktif.");
        }
        catch {
            showToast("Izin mikrofon ditolak atau tidak tersedia.");
        }
    });
    // Studio Style Controls
    rngPadding.addEventListener("input", () => {
        const val = Number(rngPadding.value);
        valPadding.textContent = `${val}px`;
        compositor.updateConfig({ padding: val });
    });
    rngRadius.addEventListener("input", () => {
        const val = Number(rngRadius.value);
        valRadius.textContent = `${val}px`;
        compositor.updateConfig({ cornerRadius: val });
    });
    chkShadow.addEventListener("change", () => {
        compositor.updateConfig({ shadow: chkShadow.checked });
    });
    chkCredit.addEventListener("change", () => {
        compositor.updateConfig({ showCredit: chkCredit.checked });
    });
    selQuality.addEventListener("change", () => {
        if (recordingState !== "idle") {
            showToast("Ubah resolusi hanya saat tidak merekam.");
            return;
        }
        compositor.setQuality(selQuality.value);
        showToast(`Resolusi diubah ke ${selQuality.value}.`);
    });
    selAspect.addEventListener("change", () => {
        if (recordingState !== "idle") {
            showToast("Ubah rasio hanya saat tidak merekam.");
            return;
        }
        const aspect = selAspect.value;
        applyAspectUI(aspect);
        showToast(`Rasio video diubah ke ${aspect}.`);
    });
    // Webcam Style Controls
    document.querySelectorAll(".shape-btn").forEach((btn) => {
        btn.addEventListener("click", () => {
            const shape = btn.dataset.shape;
            compositor.updateConfig({ webcamShape: shape });
            document.querySelectorAll(".shape-btn").forEach((b) => b.classList.remove("active"));
            btn.classList.add("active");
        });
    });
    rngCamSize.addEventListener("input", () => {
        const val = Number(rngCamSize.value);
        valCamSize.textContent = `${val}px`;
        compositor.updateConfig({ webcamSize: val });
    });
    chkCamMirror.addEventListener("change", () => {
        compositor.updateConfig({ webcamMirror: chkCamMirror.checked });
    });
    chkCamBorder.addEventListener("change", () => {
        compositor.updateConfig({ webcamBorder: chkCamBorder.checked });
    });
    document.querySelectorAll(".pos-btn").forEach((btn) => {
        btn.addEventListener("click", () => {
            const x = Number(btn.dataset.x);
            const y = Number(btn.dataset.y);
            compositor.updateConfig({ webcamX: x, webcamY: y });
        });
    });
    // Annotation Toolbar
    const setTool = (tool) => {
        currentTool = tool;
        document.querySelectorAll(".tool-btn").forEach((b) => {
            b.classList.toggle("active", b.dataset.tool === tool);
        });
        canvas.dataset.cursor = tool;
        stageHint.textContent =
            tool === "move"
                ? "Mode Geser: seret gelembung webcam di kanvas untuk mengubah posisinya."
                : "Mode Anotasi: klik & tarik langsung di kanvas untuk mencoret secara live.";
    };
    document.querySelectorAll(".tool-btn").forEach((btn) => {
        btn.addEventListener("click", () => {
            const tool = btn.dataset.tool;
            setTool(tool);
        });
    });
    document.querySelectorAll(".color-dot").forEach((btn) => {
        btn.addEventListener("click", () => {
            const color = btn.dataset.color ?? "#ef4444";
            currentColor = color;
            document.querySelectorAll(".color-dot").forEach((d) => d.classList.remove("active"));
            btn.classList.add("active");
            if (currentTool === "move") {
                setTool("pen");
            }
        });
    });
    rngStrokeSize.addEventListener("input", () => {
        currentStrokeSize = Number(rngStrokeSize.value);
    });
    btnUndo.addEventListener("click", () => {
        if (annotations.undo()) {
            showToast("Coretan terakhir dibatalkan.");
        }
    });
    btnClearDraw.addEventListener("click", () => {
        if (annotations.count() > 0) {
            annotations.clear();
            showToast("Semua coretan dibersihkan.");
        }
    });
    // Canvas Pointer Events (Webcam Drag & Live Annotations)
    const getNormalizedPoint = (e) => {
        const rect = canvas.getBoundingClientRect();
        const x = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
        const y = Math.min(1, Math.max(0, (e.clientY - rect.top) / rect.height));
        return { x, y };
    };
    canvas.addEventListener("pointerdown", (e) => {
        const pt = getNormalizedPoint(e);
        if (currentTool === "move") {
            const bounds = compositor.getWebcamBounds();
            if (!bounds)
                return;
            const px = pt.x * canvas.width;
            const py = pt.y * canvas.height;
            const hit = px >= bounds.x &&
                px <= bounds.x + bounds.w &&
                py >= bounds.y &&
                py <= bounds.y + bounds.h;
            if (hit) {
                isDraggingWebcam = true;
                const cfg = compositor.getConfig();
                dragOffsetX = cfg.webcamX - pt.x;
                dragOffsetY = cfg.webcamY - pt.y;
                canvas.setPointerCapture(e.pointerId);
            }
            return;
        }
        isDrawing = true;
        annotations.startStroke(currentTool, currentColor, currentStrokeSize, pt);
        canvas.setPointerCapture(e.pointerId);
    });
    canvas.addEventListener("pointermove", (e) => {
        const pt = getNormalizedPoint(e);
        if (isDraggingWebcam) {
            compositor.updateConfig({
                webcamX: Math.min(0.95, Math.max(0.05, pt.x + dragOffsetX)),
                webcamY: Math.min(0.95, Math.max(0.05, pt.y + dragOffsetY)),
            });
            return;
        }
        if (isDrawing) {
            annotations.addPoint(pt);
        }
    });
    const endPointerInteraction = () => {
        if (isDraggingWebcam) {
            isDraggingWebcam = false;
        }
        if (isDrawing) {
            annotations.endStroke();
            isDrawing = false;
        }
    };
    canvas.addEventListener("pointerup", endPointerInteraction);
    canvas.addEventListener("pointercancel", endPointerInteraction);
    // Countdown & Recording Flow
    const runCountdown = (seconds) => new Promise((resolve) => {
        let current = seconds;
        countdownNumber.textContent = String(current);
        countdownOverlay.classList.remove("hidden");
        const tick = window.setInterval(() => {
            current -= 1;
            if (current <= 0) {
                window.clearInterval(tick);
                countdownOverlay.classList.add("hidden");
                resolve();
            }
            else {
                countdownNumber.textContent = String(current);
            }
        }, 1000);
    });
    const beginRecordingNow = async () => {
        const fps = Number(selFps.value) || 30;
        const format = selFormat.value || "auto";
        try {
            compositor.setRecordingMode(true, fps);
            await recorder.startRecording(canvas, fps, format);
            recordingState = "recording";
            updateRecordingUI();
            timerInterval = window.setInterval(() => {
                const secs = Math.floor(recorder.getElapsedMs() / 1000);
                recTimer.textContent = formatDuration(secs);
            }, 250);
            showToast("Perekaman dimulai!");
        }
        catch {
            compositor.setRecordingMode(false);
            recordingState = "idle";
            updateRecordingUI();
            showToast("Gagal memulai MediaRecorder di browser ini.");
        }
    };
    btnStartRec.addEventListener("click", async () => {
        if (recordingState !== "idle")
            return;
        if (!recorder.hasScreen() && !recorder.hasWebcam() && !compositor.hasSlideImage()) {
            showToast('Pilih "Layar", "Slide/Gambar", atau "Kamera" terlebih dahulu sebelum merekam.');
            return;
        }
        if (chkCountdown.checked) {
            recordingState = "countdown";
            updateRecordingUI();
            await runCountdown(3);
        }
        await beginRecordingNow();
    });
    btnPauseRec.addEventListener("click", () => {
        if (recordingState === "recording") {
            recorder.pauseRecording();
            recordingState = "paused";
            updateRecordingUI();
            showToast("Rekaman dijeda.");
        }
        else if (recordingState === "paused") {
            recorder.resumeRecording();
            recordingState = "recording";
            updateRecordingUI();
            showToast("Rekaman dilanjutkan.");
        }
    });
    btnStopRec.addEventListener("click", () => {
        if (recordingState === "recording" || recordingState === "paused") {
            recorder.stopRecording();
        }
    });
    // Render Recorded Clips (safe DOM, no innerHTML)
    const renderClips = () => {
        clipsList.replaceChildren();
        clipsCount.textContent = String(clips.length);
        if (clips.length === 0) {
            const empty = document.createElement("p");
            empty.className = "clips-empty";
            empty.textContent =
                "Belum ada rekaman. Hasil rekaman video akan muncul di sini dan tersimpan 100% lokal di memori browser Anda.";
            clipsList.appendChild(empty);
            return;
        }
        clips.forEach((clip) => {
            const card = document.createElement("article");
            card.className = "clip-card";
            const video = document.createElement("video");
            video.className = "clip-video";
            video.src = clip.url;
            video.controls = true;
            video.playsInline = true;
            video.preload = "metadata";
            video.addEventListener("loadedmetadata", () => {
                if (video.duration === Infinity || Number.isNaN(video.duration)) {
                    video.currentTime = 1e101;
                    video.addEventListener("timeupdate", () => {
                        video.currentTime = 0;
                    }, { once: true });
                }
            });
            const info = document.createElement("div");
            info.className = "clip-info";
            const title = document.createElement("h4");
            title.className = "clip-name";
            title.textContent = clip.name;
            const meta = document.createElement("p");
            meta.className = "clip-meta";
            meta.textContent = `${clip.extension.toUpperCase()} · Durasi ${formatDuration(clip.durationSec)} · ${formatBytes(clip.sizeBytes)} · ${clip.createdAt}`;
            const actions = document.createElement("div");
            actions.className = "clip-actions";
            const dlLink = document.createElement("a");
            dlLink.className = "btn btn-primary btn-sm";
            dlLink.href = clip.url;
            dlLink.download = clip.name;
            dlLink.textContent = "⬇️ Unduh Video";
            const delBtn = document.createElement("button");
            delBtn.type = "button";
            delBtn.className = "btn btn-ghost btn-sm";
            delBtn.textContent = "🗑️ Hapus";
            delBtn.addEventListener("click", () => {
                URL.revokeObjectURL(clip.url);
                const idx = clips.findIndex((c) => c.id === clip.id);
                if (idx >= 0)
                    clips.splice(idx, 1);
                renderClips();
                showToast("Rekaman dihapus dari memori.");
            });
            actions.append(dlLink, delBtn);
            info.append(title, meta, actions);
            card.append(video, info);
            clipsList.appendChild(card);
        });
    };
    renderClips();
    // Privacy Wipe Button
    btnClearAll.addEventListener("click", () => {
        compositor.setRecordingMode(false);
        recorder.stopAllHardware();
        compositor.setScreenVideo(null);
        compositor.setSlideImage(null);
        if (slideObjectUrl) {
            URL.revokeObjectURL(slideObjectUrl);
            slideObjectUrl = null;
        }
        inpSlide.value = "";
        compositor.setWebcamVideo(null);
        compositor.updateConfig({ webcamEnabled: false });
        annotations.clear();
        clips.forEach((c) => URL.revokeObjectURL(c.url));
        clips.length = 0;
        renderClips();
        if (recorder.isScreenShareSupported()) {
            btnScreen.classList.remove("active");
            btnScreen.textContent = "🖥️ Pilih Layar";
        }
        btnSlide.classList.remove("active");
        btnSlide.textContent = "🖼️ Pilih Slide / Gambar";
        btnWebcam.classList.remove("active");
        btnWebcam.textContent = "📷 Aktifkan Kamera";
        btnFlipCam.classList.add("hidden");
        btnMic.classList.remove("active");
        btnMic.textContent = "🎙️ Aktifkan Mikrofon";
        recordingState = "idle";
        updateRecordingUI();
        showToast("Semua perangkat dimatikan & memori rekaman dibersihkan.");
    });
    // Keyboard shortcuts (Ctrl+Z undo annotation)
    window.addEventListener("keydown", (e) => {
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") {
            if (annotations.undo()) {
                e.preventDefault();
            }
        }
    });
    // Strict Hardware & Memory Cleanup on Tab Close
    const cleanupOnUnload = () => {
        compositor.stop();
        if (micMeterRaf !== null)
            cancelAnimationFrame(micMeterRaf);
        if (timerInterval !== null)
            window.clearInterval(timerInterval);
        recorder.stopAllHardware();
        if (slideObjectUrl)
            URL.revokeObjectURL(slideObjectUrl);
        clips.forEach((c) => URL.revokeObjectURL(c.url));
    };
    window.addEventListener("pagehide", cleanupOnUnload);
    window.addEventListener("beforeunload", cleanupOnUnload);
});

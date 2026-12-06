import { BACKGROUND_PRESETS } from "./types.js";
export class StudioCompositor {
    constructor(canvas, annotations, initialConfig) {
        this.screenVideo = null;
        this.webcamVideo = null;
        this.rafId = null;
        this.worker = null;
        this.fallbackIntervalId = null;
        this.isRunning = false;
        this.isRecordingMode = false;
        this.targetFps = 30;
        this.canvas = canvas;
        const context = canvas.getContext("2d", { alpha: false });
        if (!context) {
            throw new Error("Browser tidak mendukung HTML5 Canvas 2D.");
        }
        this.ctx = context;
        this.annotations = annotations;
        this.config = { ...initialConfig };
        this.setQuality("1080p");
    }
    setQuality(preset) {
        if (preset === "720p") {
            this.canvas.width = 1280;
            this.canvas.height = 720;
        }
        else {
            this.canvas.width = 1920;
            this.canvas.height = 1080;
        }
    }
    updateConfig(partial) {
        this.config = { ...this.config, ...partial };
    }
    getConfig() {
        return { ...this.config };
    }
    setScreenVideo(video) {
        this.screenVideo = video;
    }
    setWebcamVideo(video) {
        this.webcamVideo = video;
    }
    getCanvas() {
        return this.canvas;
    }
    getWebcamBounds() {
        if (!this.config.webcamEnabled || !this.webcamVideo || this.webcamVideo.readyState < 2) {
            return null;
        }
        const cw = this.canvas.width;
        const ch = this.canvas.height;
        const scale = ch / 1080;
        const baseSize = this.config.webcamSize * scale;
        const w = this.config.webcamShape === "rect" ? baseSize * 1.45 : baseSize;
        const h = baseSize;
        const cx = Math.min(Math.max(this.config.webcamX * cw, w / 2 + 12), cw - w / 2 - 12);
        const cy = Math.min(Math.max(this.config.webcamY * ch, h / 2 + 12), ch - h / 2 - 12);
        return {
            x: cx - w / 2,
            y: cy - h / 2,
            w,
            h,
        };
    }
    start() {
        if (this.isRunning)
            return;
        this.isRunning = true;
        this.startRafLoop();
    }
    setRecordingMode(active, fps) {
        if (fps) {
            this.targetFps = Math.max(15, Math.min(60, fps));
        }
        this.isRecordingMode = active;
        if (!this.isRunning)
            return;
        if (active) {
            // Switch to Web Worker clock so frames keep rendering at full FPS
            // even when the user switches to another tab or app window.
            this.stopRafLoop();
            this.startBackgroundTicker(this.targetFps);
            this.renderFrame();
        }
        else {
            this.stopBackgroundTicker();
            this.startRafLoop();
        }
    }
    stop() {
        this.isRunning = false;
        this.isRecordingMode = false;
        this.stopRafLoop();
        this.stopBackgroundTicker();
        if (this.worker) {
            this.worker.terminate();
            this.worker = null;
        }
    }
    startRafLoop() {
        if (this.rafId !== null)
            return;
        const loop = () => {
            if (!this.isRunning || this.isRecordingMode) {
                this.rafId = null;
                return;
            }
            this.renderFrame();
            this.rafId = requestAnimationFrame(loop);
        };
        this.rafId = requestAnimationFrame(loop);
    }
    stopRafLoop() {
        if (this.rafId !== null) {
            cancelAnimationFrame(this.rafId);
            this.rafId = null;
        }
    }
    startBackgroundTicker(fps) {
        this.stopBackgroundTicker();
        try {
            if (!this.worker) {
                this.worker = new Worker(new URL("./timer-worker.js", import.meta.url), {
                    type: "module",
                });
                this.worker.onmessage = () => {
                    if (this.isRunning && this.isRecordingMode) {
                        this.renderFrame();
                    }
                };
            }
            this.worker.postMessage({ type: "start", fps });
        }
        catch {
            const intervalMs = Math.round(1000 / fps);
            this.fallbackIntervalId = window.setInterval(() => {
                if (this.isRunning && this.isRecordingMode) {
                    this.renderFrame();
                }
            }, intervalMs);
        }
    }
    stopBackgroundTicker() {
        if (this.worker) {
            this.worker.postMessage({ type: "stop" });
        }
        if (this.fallbackIntervalId !== null) {
            window.clearInterval(this.fallbackIntervalId);
            this.fallbackIntervalId = null;
        }
    }
    renderFrame() {
        const ctx = this.ctx;
        const cw = this.canvas.width;
        const ch = this.canvas.height;
        const scale = ch / 1080;
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = "high";
        // 1. Draw Studio Background
        this.drawBackground(ctx, cw, ch);
        // 2. Draw Screen Capture or Placeholder
        const pad = this.config.background === "none" ? 0 : this.config.padding * scale;
        const radius = this.config.background === "none" ? 0 : this.config.cornerRadius * scale;
        const frameX = pad;
        const frameY = pad;
        const frameW = cw - pad * 2;
        const frameH = ch - pad * 2;
        const hasScreen = this.screenVideo !== null &&
            this.screenVideo.readyState >= 2 &&
            this.screenVideo.videoWidth > 0;
        if (hasScreen && this.screenVideo) {
            const vw = this.screenVideo.videoWidth;
            const vh = this.screenVideo.videoHeight;
            const fit = this.fitRect(vw, vh, frameW, frameH);
            const dx = frameX + (frameW - fit.w) / 2;
            const dy = frameY + (frameH - fit.h) / 2;
            ctx.save();
            if (this.config.shadow && pad > 0) {
                ctx.shadowColor = "rgba(2, 6, 23, 0.62)";
                ctx.shadowBlur = 46 * scale;
                ctx.shadowOffsetY = 18 * scale;
                this.roundedRectPath(ctx, dx, dy, fit.w, fit.h, radius);
                ctx.fillStyle = "#020617";
                ctx.fill();
                ctx.shadowColor = "transparent";
            }
            this.roundedRectPath(ctx, dx, dy, fit.w, fit.h, radius);
            ctx.clip();
            ctx.drawImage(this.screenVideo, dx, dy, fit.w, fit.h);
            ctx.restore();
            if (pad > 0 && radius > 0) {
                ctx.save();
                this.roundedRectPath(ctx, dx, dy, fit.w, fit.h, radius);
                ctx.strokeStyle = "rgba(255, 255, 255, 0.16)";
                ctx.lineWidth = Math.max(1.5, 2 * scale);
                ctx.stroke();
                ctx.restore();
            }
        }
        else if (!this.isRecordingMode) {
            this.drawPlaceholder(ctx, frameX, frameY, frameW, frameH, radius, scale);
        }
        // 3. Draw Live Annotations Layer (above screen, below webcam bubble)
        this.annotations.render(ctx, cw, ch);
        // 4. Draw Webcam Bubble Overlay
        this.drawWebcam(ctx, scale);
        // 5. Draw Bottom Credit Watermark
        this.drawCreditWatermark(ctx, cw, ch, scale);
    }
    drawBackground(ctx, cw, ch) {
        const preset = BACKGROUND_PRESETS.find((p) => p.id === this.config.background) ?? BACKGROUND_PRESETS[0];
        if (preset.id === "none") {
            ctx.fillStyle = "#020617";
            ctx.fillRect(0, 0, cw, ch);
            return;
        }
        const rad = (preset.angleDeg * Math.PI) / 180;
        const x0 = cw / 2 - (Math.cos(rad) * cw) / 2;
        const y0 = ch / 2 - (Math.sin(rad) * ch) / 2;
        const x1 = cw / 2 + (Math.cos(rad) * cw) / 2;
        const y1 = ch / 2 + (Math.sin(rad) * ch) / 2;
        const grad = ctx.createLinearGradient(x0, y0, x1, y1);
        grad.addColorStop(0, preset.stops[0]);
        if (preset.stops[2]) {
            grad.addColorStop(0.52, preset.stops[1]);
            grad.addColorStop(1, preset.stops[2]);
        }
        else {
            grad.addColorStop(1, preset.stops[1]);
        }
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, cw, ch);
        // Subtle radial light bloom for studio depth
        const glow = ctx.createRadialGradient(cw * 0.22, ch * 0.18, 0, cw * 0.22, ch * 0.18, cw * 0.65);
        glow.addColorStop(0, "rgba(255, 255, 255, 0.14)");
        glow.addColorStop(1, "rgba(255, 255, 255, 0)");
        ctx.fillStyle = glow;
        ctx.fillRect(0, 0, cw, ch);
    }
    drawPlaceholder(ctx, x, y, w, h, radius, scale) {
        ctx.save();
        this.roundedRectPath(ctx, x, y, w, h, radius);
        ctx.fillStyle = "rgba(9, 13, 24, 0.88)";
        ctx.fill();
        ctx.strokeStyle = "rgba(148, 163, 184, 0.24)";
        ctx.lineWidth = Math.max(1.5, 2 * scale);
        ctx.stroke();
        const cx = x + w / 2;
        const cy = y + h / 2;
        // Subtle monitor icon
        const iconW = 110 * scale;
        const iconH = 74 * scale;
        ctx.strokeStyle = "rgba(129, 140, 248, 0.85)";
        ctx.lineWidth = 4 * scale;
        this.roundedRectPath(ctx, cx - iconW / 2, cy - iconH - 20 * scale, iconW, iconH, 12 * scale);
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(cx - 26 * scale, cy - 8 * scale);
        ctx.lineTo(cx + 26 * scale, cy - 8 * scale);
        ctx.stroke();
        ctx.fillStyle = "#f8fafc";
        ctx.font = `700 ${Math.round(36 * scale)}px "Segoe UI", system-ui, sans-serif`;
        ctx.textAlign = "center";
        ctx.fillText("Siap Merekam Layar Anda", cx, cy + 44 * scale);
        ctx.fillStyle = "#94a3b8";
        ctx.font = `500 ${Math.round(22 * scale)}px "Segoe UI", system-ui, sans-serif`;
        ctx.fillText('Klik "Pilih Layar" di kiri untuk menampilkan jendela, tab, atau seluruh monitor.', cx, cy + 84 * scale);
        ctx.restore();
    }
    drawWebcam(ctx, scale) {
        const bounds = this.getWebcamBounds();
        if (!bounds || !this.webcamVideo)
            return;
        const { x, y, w, h } = bounds;
        const vw = this.webcamVideo.videoWidth;
        const vh = this.webcamVideo.videoHeight;
        if (vw === 0 || vh === 0)
            return;
        const rad = this.config.webcamShape === "circle"
            ? Math.min(w, h) / 2
            : this.config.webcamShape === "rounded"
                ? 28 * scale
                : 12 * scale;
        ctx.save();
        // Shadow behind bubble
        ctx.shadowColor = "rgba(2, 6, 23, 0.65)";
        ctx.shadowBlur = 32 * scale;
        ctx.shadowOffsetY = 12 * scale;
        this.roundedRectPath(ctx, x, y, w, h, rad);
        ctx.fillStyle = "#0f172a";
        ctx.fill();
        ctx.shadowColor = "transparent";
        // Clip to bubble shape
        this.roundedRectPath(ctx, x, y, w, h, rad);
        ctx.clip();
        // Object-fit: cover calculation
        const targetAspect = w / h;
        const srcAspect = vw / vh;
        let sx = 0;
        let sy = 0;
        let sw = vw;
        let sh = vh;
        if (srcAspect > targetAspect) {
            sw = vh * targetAspect;
            sx = (vw - sw) / 2;
        }
        else {
            sh = vw / targetAspect;
            sy = (vh - sh) / 2;
        }
        if (this.config.webcamMirror) {
            ctx.translate(x + w, y);
            ctx.scale(-1, 1);
            ctx.drawImage(this.webcamVideo, sx, sy, sw, sh, 0, 0, w, h);
        }
        else {
            ctx.drawImage(this.webcamVideo, sx, sy, sw, sh, x, y, w, h);
        }
        ctx.restore();
        if (this.config.webcamBorder) {
            ctx.save();
            this.roundedRectPath(ctx, x, y, w, h, rad);
            ctx.strokeStyle = "rgba(255, 255, 255, 0.88)";
            ctx.lineWidth = Math.max(2.5, 4 * scale);
            ctx.stroke();
            ctx.restore();
        }
    }
    drawCreditWatermark(ctx, cw, ch, scale) {
        if (!this.config.showCredit)
            return;
        const text = this.config.creditText.trim();
        if (!text)
            return;
        ctx.save();
        const fontSize = Math.max(13, Math.round(18 * scale));
        ctx.font = `600 ${fontSize}px "Segoe UI", system-ui, -apple-system, sans-serif`;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        const metrics = ctx.measureText(text);
        const padX = Math.round(18 * scale);
        const pillH = Math.round(32 * scale);
        const pillW = Math.ceil(metrics.width) + padX * 2;
        const pillX = Math.round((cw - pillW) / 2);
        const bottomMargin = Math.round(14 * scale);
        const pillY = ch - pillH - bottomMargin;
        const pillRadius = pillH / 2;
        ctx.shadowColor = "rgba(2, 6, 23, 0.55)";
        ctx.shadowBlur = 14 * scale;
        ctx.shadowOffsetY = 4 * scale;
        this.roundedRectPath(ctx, pillX, pillY, pillW, pillH, pillRadius);
        ctx.fillStyle = "rgba(15, 23, 42, 0.72)";
        ctx.fill();
        ctx.shadowColor = "transparent";
        ctx.strokeStyle = "rgba(255, 255, 255, 0.22)";
        ctx.lineWidth = Math.max(1, 1.5 * scale);
        ctx.stroke();
        ctx.fillStyle = "rgba(248, 250, 252, 0.94)";
        ctx.fillText(text, cw / 2, pillY + pillH / 2 + 0.5 * scale);
        ctx.restore();
    }
    fitRect(srcW, srcH, maxW, maxH) {
        const ratio = Math.min(maxW / srcW, maxH / srcH);
        return {
            w: Math.round(srcW * ratio),
            h: Math.round(srcH * ratio),
        };
    }
    roundedRectPath(ctx, x, y, w, h, r) {
        const radius = Math.min(r, w / 2, h / 2);
        ctx.beginPath();
        ctx.moveTo(x + radius, y);
        ctx.arcTo(x + w, y, x + w, y + h, radius);
        ctx.arcTo(x + w, y + h, x, y + h, radius);
        ctx.arcTo(x, y + h, x, y, radius);
        ctx.arcTo(x, y, x + w, y, radius);
        ctx.closePath();
    }
}

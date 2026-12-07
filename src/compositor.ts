import { AnnotationManager } from "./annotations.js";
import {
  BACKGROUND_PRESETS,
  type AspectPreset,
  type CompositorConfig,
  type QualityPreset,
} from "./types.js";

export interface WebcamBounds {
  x: number;
  y: number;
  w: number;
  h: number;
}

export class StudioCompositor {
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly annotations: AnnotationManager;
  private screenVideo: HTMLVideoElement | null = null;
  private slideImage: HTMLImageElement | null = null;
  private webcamVideo: HTMLVideoElement | null = null;
  private config: CompositorConfig;
  private quality: QualityPreset = "1080p";
  private aspect: AspectPreset = "16:9";
  private bgCacheCanvas: HTMLCanvasElement | null = null;
  private bgCacheKey = "";
  private rafId: number | null = null;
  private worker: Worker | null = null;
  private fallbackIntervalId: number | null = null;
  private isRunning = false;
  private isRecordingMode = false;
  private targetFps = 30;

  constructor(
    canvas: HTMLCanvasElement,
    annotations: AnnotationManager,
    initialConfig: CompositorConfig
  ) {
    this.canvas = canvas;
    const context = canvas.getContext("2d", { alpha: false });
    if (!context) {
      throw new Error("Browser tidak mendukung HTML5 Canvas 2D.");
    }
    this.ctx = context;
    this.annotations = annotations;
    this.config = { ...initialConfig };
    this.setOutputFormat("1080p", "16:9");
  }

  public setOutputFormat(quality: QualityPreset, aspect: AspectPreset): void {
    this.quality = quality;
    this.aspect = aspect;
    const shortSide = quality === "720p" ? 720 : 1080;
    const longSide = quality === "720p" ? 1280 : 1920;

    if (aspect === "9:16") {
      this.canvas.width = shortSide;
      this.canvas.height = longSide;
    } else {
      this.canvas.width = longSide;
      this.canvas.height = shortSide;
    }
    this.bgCacheKey = "";
  }

  public setQuality(preset: QualityPreset): void {
    this.setOutputFormat(preset, this.aspect);
  }

  public setAspect(aspect: AspectPreset): void {
    this.setOutputFormat(this.quality, aspect);
  }

  public getAspect(): AspectPreset {
    return this.aspect;
  }

  public updateConfig(partial: Partial<CompositorConfig>): void {
    this.config = { ...this.config, ...partial };
  }

  public getConfig(): CompositorConfig {
    return { ...this.config };
  }

  public setScreenVideo(video: HTMLVideoElement | null): void {
    this.screenVideo = video;
  }

  public setSlideImage(img: HTMLImageElement | null): void {
    this.slideImage = img;
  }

  public hasSlideImage(): boolean {
    return this.slideImage !== null && this.slideImage.complete && this.slideImage.naturalWidth > 0;
  }

  public setWebcamVideo(video: HTMLVideoElement | null): void {
    this.webcamVideo = video;
  }

  public getCanvas(): HTMLCanvasElement {
    return this.canvas;
  }

  private hasMainStageSource(): boolean {
    const hasScreen =
      this.screenVideo !== null &&
      this.screenVideo.readyState >= 2 &&
      this.screenVideo.videoWidth > 0;
    return hasScreen || this.hasSlideImage();
  }

  public getWebcamBounds(): WebcamBounds | null {
    // Only show draggable bubble when a screen or slide is on the main stage.
    // When webcam is the sole source, it fills the main studio stage directly.
    if (!this.hasMainStageSource()) return null;
    if (!this.config.webcamEnabled || !this.webcamVideo || this.webcamVideo.readyState < 2) {
      return null;
    }

    const cw = this.canvas.width;
    const ch = this.canvas.height;
    const scale = Math.min(cw, ch) / 1080;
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

  public start(): void {
    if (this.isRunning) return;
    this.isRunning = true;
    this.startRafLoop();
  }

  public setRecordingMode(active: boolean, fps?: number): void {
    if (fps) {
      this.targetFps = Math.max(15, Math.min(60, fps));
    }
    this.isRecordingMode = active;

    if (!this.isRunning) return;

    if (active) {
      this.stopRafLoop();
      this.startBackgroundTicker(this.targetFps);
      this.renderFrame();
    } else {
      this.stopBackgroundTicker();
      this.startRafLoop();
    }
  }

  public stop(): void {
    this.isRunning = false;
    this.isRecordingMode = false;
    this.stopRafLoop();
    this.stopBackgroundTicker();
    if (this.worker) {
      this.worker.terminate();
      this.worker = null;
    }
  }

  private startRafLoop(): void {
    if (this.rafId !== null) return;
    const loop = (): void => {
      if (!this.isRunning || this.isRecordingMode) {
        this.rafId = null;
        return;
      }
      this.renderFrame();
      this.rafId = requestAnimationFrame(loop);
    };
    this.rafId = requestAnimationFrame(loop);
  }

  private stopRafLoop(): void {
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }

  private startBackgroundTicker(fps: number): void {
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
    } catch {
      const intervalMs = Math.round(1000 / fps);
      this.fallbackIntervalId = window.setInterval(() => {
        if (this.isRunning && this.isRecordingMode) {
          this.renderFrame();
        }
      }, intervalMs);
    }
  }

  private stopBackgroundTicker(): void {
    if (this.worker) {
      this.worker.postMessage({ type: "stop" });
    }
    if (this.fallbackIntervalId !== null) {
      window.clearInterval(this.fallbackIntervalId);
      this.fallbackIntervalId = null;
    }
  }

  public renderFrame(): void {
    const ctx = this.ctx;
    const cw = this.canvas.width;
    const ch = this.canvas.height;
    const scale = Math.min(cw, ch) / 1080;

    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";

    // 1. Draw cached Studio Background
    this.drawBackgroundCached(ctx, cw, ch);

    // 2. Main Stage Frame bounds
    const pad = this.config.background === "none" ? 0 : this.config.padding * scale;
    const radius = this.config.background === "none" ? 0 : this.config.cornerRadius * scale;
    const frameX = pad;
    const frameY = pad;
    const frameW = cw - pad * 2;
    const frameH = ch - pad * 2;

    const hasScreen =
      this.screenVideo !== null &&
      this.screenVideo.readyState >= 2 &&
      this.screenVideo.videoWidth > 0;
    const hasSlide = this.hasSlideImage();
    const hasWebcam =
      this.config.webcamEnabled &&
      this.webcamVideo !== null &&
      this.webcamVideo.readyState >= 2 &&
      this.webcamVideo.videoWidth > 0;

    if (hasScreen && this.screenVideo) {
      this.drawContainedMedia(
        ctx,
        this.screenVideo,
        this.screenVideo.videoWidth,
        this.screenVideo.videoHeight,
        frameX,
        frameY,
        frameW,
        frameH,
        radius,
        pad,
        scale,
        false
      );
    } else if (hasSlide && this.slideImage) {
      this.drawContainedMedia(
        ctx,
        this.slideImage,
        this.slideImage.naturalWidth,
        this.slideImage.naturalHeight,
        frameX,
        frameY,
        frameW,
        frameH,
        radius,
        pad,
        scale,
        false
      );
    } else if (hasWebcam && this.webcamVideo) {
      // Smart Full-Stage Camera Mode (ideal for HP / Webcam-only recording)
      this.drawCoveredMedia(
        ctx,
        this.webcamVideo,
        this.webcamVideo.videoWidth,
        this.webcamVideo.videoHeight,
        frameX,
        frameY,
        frameW,
        frameH,
        radius,
        pad,
        scale,
        this.config.webcamMirror
      );
    } else if (!this.isRecordingMode) {
      this.drawPlaceholder(ctx, frameX, frameY, frameW, frameH, radius, scale);
    }

    // 3. Draw Live Annotations Layer (above main stage, below webcam bubble)
    this.annotations.render(ctx, cw, ch);

    // 4. Draw Webcam Bubble Overlay (only when screen or slide is active)
    if (hasScreen || hasSlide) {
      this.drawWebcamBubble(ctx, scale);
    }

    // 5. Draw Bottom Credit Watermark
    this.drawCreditWatermark(ctx, cw, ch, scale);
  }

  private drawContainedMedia(
    ctx: CanvasRenderingContext2D,
    source: CanvasImageSource,
    srcW: number,
    srcH: number,
    frameX: number,
    frameY: number,
    frameW: number,
    frameH: number,
    radius: number,
    pad: number,
    scale: number,
    mirror: boolean
  ): void {
    const fit = this.fitRect(srcW, srcH, frameW, frameH);
    const dx = frameX + (frameW - fit.w) / 2;
    const dy = frameY + (frameH - fit.h) / 2;

    ctx.save();
    if (this.config.shadow && pad > 0) {
      ctx.shadowColor = "rgba(2, 6, 23, 0.52)";
      ctx.shadowBlur = 22 * scale;
      ctx.shadowOffsetY = 12 * scale;
      this.roundedRectPath(ctx, dx, dy, fit.w, fit.h, radius);
      ctx.fillStyle = "#020617";
      ctx.fill();
      ctx.shadowColor = "transparent";
    }

    this.roundedRectPath(ctx, dx, dy, fit.w, fit.h, radius);
    ctx.clip();
    if (mirror) {
      ctx.translate(dx + fit.w, dy);
      ctx.scale(-1, 1);
      ctx.drawImage(source, 0, 0, fit.w, fit.h);
    } else {
      ctx.drawImage(source, dx, dy, fit.w, fit.h);
    }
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

  private drawCoveredMedia(
    ctx: CanvasRenderingContext2D,
    source: CanvasImageSource,
    srcW: number,
    srcH: number,
    dx: number,
    dy: number,
    dw: number,
    dh: number,
    radius: number,
    pad: number,
    scale: number,
    mirror: boolean
  ): void {
    ctx.save();
    if (this.config.shadow && pad > 0) {
      ctx.shadowColor = "rgba(2, 6, 23, 0.52)";
      ctx.shadowBlur = 22 * scale;
      ctx.shadowOffsetY = 12 * scale;
      this.roundedRectPath(ctx, dx, dy, dw, dh, radius);
      ctx.fillStyle = "#020617";
      ctx.fill();
      ctx.shadowColor = "transparent";
    }

    this.roundedRectPath(ctx, dx, dy, dw, dh, radius);
    ctx.clip();

    const targetAspect = dw / dh;
    const srcAspect = srcW / srcH;
    let sx = 0;
    let sy = 0;
    let sw = srcW;
    let sh = srcH;

    if (srcAspect > targetAspect) {
      sw = srcH * targetAspect;
      sx = (srcW - sw) / 2;
    } else {
      sh = srcW / targetAspect;
      sy = (srcH - sh) / 2;
    }

    if (mirror) {
      ctx.translate(dx + dw, dy);
      ctx.scale(-1, 1);
      ctx.drawImage(source, sx, sy, sw, sh, 0, 0, dw, dh);
    } else {
      ctx.drawImage(source, sx, sy, sw, sh, dx, dy, dw, dh);
    }
    ctx.restore();

    if (pad > 0 && radius > 0) {
      ctx.save();
      this.roundedRectPath(ctx, dx, dy, dw, dh, radius);
      ctx.strokeStyle = "rgba(255, 255, 255, 0.18)";
      ctx.lineWidth = Math.max(1.5, 2 * scale);
      ctx.stroke();
      ctx.restore();
    }
  }

  private drawBackgroundCached(ctx: CanvasRenderingContext2D, cw: number, ch: number): void {
    const key = `${this.config.background}:${cw}x${ch}`;
    if (this.bgCacheCanvas && this.bgCacheKey === key) {
      ctx.drawImage(this.bgCacheCanvas, 0, 0);
      return;
    }

    if (!this.bgCacheCanvas) {
      this.bgCacheCanvas = document.createElement("canvas");
    }
    this.bgCacheCanvas.width = cw;
    this.bgCacheCanvas.height = ch;
    const bctx = this.bgCacheCanvas.getContext("2d", { alpha: false });
    if (!bctx) {
      this.drawBackgroundDirect(ctx, cw, ch);
      return;
    }

    this.drawBackgroundDirect(bctx, cw, ch);
    this.bgCacheKey = key;
    ctx.drawImage(this.bgCacheCanvas, 0, 0);
  }

  private drawBackgroundDirect(ctx: CanvasRenderingContext2D, cw: number, ch: number): void {
    const preset =
      BACKGROUND_PRESETS.find((p) => p.id === this.config.background) ?? BACKGROUND_PRESETS[0];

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
    } else {
      grad.addColorStop(1, preset.stops[1]);
    }

    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, cw, ch);

    const glow = ctx.createRadialGradient(
      cw * 0.22,
      ch * 0.18,
      0,
      cw * 0.22,
      ch * 0.18,
      Math.max(cw, ch) * 0.65
    );
    glow.addColorStop(0, "rgba(255, 255, 255, 0.14)");
    glow.addColorStop(1, "rgba(255, 255, 255, 0)");
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, cw, ch);
  }

  private drawPlaceholder(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    w: number,
    h: number,
    radius: number,
    scale: number
  ): void {
    ctx.save();
    this.roundedRectPath(ctx, x, y, w, h, radius);
    ctx.fillStyle = "rgba(9, 13, 24, 0.88)";
    ctx.fill();
    ctx.strokeStyle = "rgba(148, 163, 184, 0.24)";
    ctx.lineWidth = Math.max(1.5, 2 * scale);
    ctx.stroke();

    const cx = x + w / 2;
    const cy = y + h / 2;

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
    ctx.font = `700 ${Math.round(34 * scale)}px "Segoe UI", system-ui, sans-serif`;
    ctx.textAlign = "center";
    ctx.fillText("Siap Merekam Studio Anda", cx, cy + 44 * scale);

    ctx.fillStyle = "#94a3b8";
    ctx.font = `500 ${Math.round(20 * scale)}px "Segoe UI", system-ui, sans-serif`;
    ctx.fillText(
      'Pilih "Layar" (PC), "Slide/Gambar", atau "Kamera" untuk mulai.',
      cx,
      cy + 82 * scale
    );
    ctx.restore();
  }

  private drawWebcamBubble(ctx: CanvasRenderingContext2D, scale: number): void {
    const bounds = this.getWebcamBounds();
    if (!bounds || !this.webcamVideo) return;

    const { x, y, w, h } = bounds;
    const vw = this.webcamVideo.videoWidth;
    const vh = this.webcamVideo.videoHeight;
    if (vw === 0 || vh === 0) return;

    const rad =
      this.config.webcamShape === "circle"
        ? Math.min(w, h) / 2
        : this.config.webcamShape === "rounded"
          ? 28 * scale
          : 12 * scale;

    ctx.save();
    ctx.shadowColor = "rgba(2, 6, 23, 0.55)";
    ctx.shadowBlur = 18 * scale;
    ctx.shadowOffsetY = 8 * scale;
    this.roundedRectPath(ctx, x, y, w, h, rad);
    ctx.fillStyle = "#0f172a";
    ctx.fill();
    ctx.shadowColor = "transparent";

    this.roundedRectPath(ctx, x, y, w, h, rad);
    ctx.clip();

    const targetAspect = w / h;
    const srcAspect = vw / vh;
    let sx = 0;
    let sy = 0;
    let sw = vw;
    let sh = vh;

    if (srcAspect > targetAspect) {
      sw = vh * targetAspect;
      sx = (vw - sw) / 2;
    } else {
      sh = vw / targetAspect;
      sy = (vh - sh) / 2;
    }

    if (this.config.webcamMirror) {
      ctx.translate(x + w, y);
      ctx.scale(-1, 1);
      ctx.drawImage(this.webcamVideo, sx, sy, sw, sh, 0, 0, w, h);
    } else {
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

  private drawCreditWatermark(
    ctx: CanvasRenderingContext2D,
    cw: number,
    ch: number,
    scale: number
  ): void {
    if (!this.config.showCredit) return;
    const text = this.config.creditText.trim();
    if (!text) return;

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

    this.roundedRectPath(ctx, pillX, pillY, pillW, pillH, pillRadius);
    ctx.fillStyle = "rgba(15, 23, 42, 0.76)";
    ctx.fill();

    ctx.strokeStyle = "rgba(255, 255, 255, 0.24)";
    ctx.lineWidth = Math.max(1, 1.5 * scale);
    ctx.stroke();

    ctx.fillStyle = "rgba(248, 250, 252, 0.96)";
    ctx.fillText(text, cw / 2, pillY + pillH / 2 + 0.5 * scale);
    ctx.restore();
  }

  private fitRect(srcW: number, srcH: number, maxW: number, maxH: number): { w: number; h: number } {
    const ratio = Math.min(maxW / srcW, maxH / srcH);
    return {
      w: Math.round(srcW * ratio),
      h: Math.round(srcH * ratio),
    };
  }

  private roundedRectPath(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    w: number,
    h: number,
    r: number
  ): void {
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

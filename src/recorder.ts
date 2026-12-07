import type { CameraFacing, RecordedClip, VideoFormatPreset } from "./types.js";

export interface RecorderCallbacks {
  onScreenEnded: () => void;
  onRecordingFinished: (clip: RecordedClip) => void;
  onError: (message: string) => void;
}

export class StudioRecorder {
  private screenStream: MediaStream | null = null;
  private webcamStream: MediaStream | null = null;
  private screenVideoEl: HTMLVideoElement | null = null;
  private webcamVideoEl: HTMLVideoElement | null = null;
  private mediaSink: HTMLDivElement | null = null;
  private micStream: MediaStream | null = null;
  private audioCtx: AudioContext | null = null;
  private analyser: AnalyserNode | null = null;
  private analyserData: Uint8Array<ArrayBuffer> | null = null;
  private mediaRecorder: MediaRecorder | null = null;
  private activeCaptureTracks: MediaStreamTrack[] = [];
  private chunks: Blob[] = [];
  private startedAt = 0;
  private pausedAccumulatedMs = 0;
  private pauseStartedAt = 0;
  private currentFacing: CameraFacing = "user";
  private readonly callbacks: RecorderCallbacks;

  constructor(callbacks: RecorderCallbacks) {
    this.callbacks = callbacks;
  }

  public isScreenShareSupported(): boolean {
    return (
      typeof navigator !== "undefined" &&
      Boolean(navigator.mediaDevices) &&
      typeof navigator.mediaDevices.getDisplayMedia === "function"
    );
  }

  public getCameraFacing(): CameraFacing {
    return this.currentFacing;
  }

  public async startScreenShare(includeSystemAudio: boolean): Promise<HTMLVideoElement> {
    if (!this.isScreenShareSupported()) {
      throw new Error("SCREEN_SHARE_UNSUPPORTED");
    }

    this.stopScreenShare();

    const stream = await navigator.mediaDevices.getDisplayMedia({
      video: {
        frameRate: { ideal: 60, max: 60 },
      },
      audio: includeSystemAudio,
    });

    this.screenStream = stream;

    const videoTrack = stream.getVideoTracks()[0];
    if (videoTrack) {
      videoTrack.addEventListener("ended", () => {
        this.stopScreenShare();
        this.callbacks.onScreenEnded();
      });
    }

    const video = this.createMountedVideo(stream);
    this.screenVideoEl = video;
    await video.play();
    await this.waitForVideoReady(video);
    return video;
  }

  public stopScreenShare(): void {
    if (this.screenStream) {
      this.screenStream.getTracks().forEach((t) => t.stop());
      this.screenStream = null;
    }
    if (this.screenVideoEl) {
      this.screenVideoEl.srcObject = null;
      this.screenVideoEl.remove();
      this.screenVideoEl = null;
    }
  }

  public hasScreen(): boolean {
    return this.screenStream !== null && this.screenStream.active;
  }

  public async startWebcam(facing: CameraFacing = this.currentFacing): Promise<HTMLVideoElement> {
    this.stopWebcam();
    this.currentFacing = facing;

    const stream = await navigator.mediaDevices.getUserMedia({
      video: {
        width: { ideal: 1280 },
        height: { ideal: 720 },
        facingMode: { ideal: facing },
      },
      audio: false,
    });

    this.webcamStream = stream;
    const video = this.createMountedVideo(stream);
    this.webcamVideoEl = video;
    await video.play();
    await this.waitForVideoReady(video);
    return video;
  }

  public stopWebcam(): void {
    if (this.webcamStream) {
      this.webcamStream.getTracks().forEach((t) => t.stop());
      this.webcamStream = null;
    }
    if (this.webcamVideoEl) {
      this.webcamVideoEl.srcObject = null;
      this.webcamVideoEl.remove();
      this.webcamVideoEl = null;
    }
  }

  public hasWebcam(): boolean {
    return this.webcamStream !== null && this.webcamStream.active;
  }

  public async startMicrophone(): Promise<void> {
    this.stopMicrophone();

    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
      video: false,
    });

    this.micStream = stream;
    this.setupMicMeter(stream);
  }

  public stopMicrophone(): void {
    if (this.micStream) {
      this.micStream.getTracks().forEach((t) => t.stop());
      this.micStream = null;
    }
    this.analyser = null;
    this.analyserData = null;
  }

  public hasMicrophone(): boolean {
    return this.micStream !== null && this.micStream.active;
  }

  public getMicLevel(): number {
    if (!this.analyser || !this.analyserData) return 0;
    this.analyser.getByteFrequencyData(this.analyserData);
    let sum = 0;
    for (let i = 0; i < this.analyserData.length; i++) {
      sum += this.analyserData[i];
    }
    const avg = sum / this.analyserData.length;
    return Math.min(1, avg / 95);
  }

  public async startRecording(
    canvas: HTMLCanvasElement,
    fps: number,
    preferredFormat: VideoFormatPreset = "auto"
  ): Promise<void> {
    this.cleanupActiveCaptureTracks();

    const canvasStream = canvas.captureStream(fps);
    const canvasVideoTracks = canvasStream.getVideoTracks();
    const mixedTracks: MediaStreamTrack[] = [...canvasVideoTracks];
    const ownedTracks: MediaStreamTrack[] = [...canvasVideoTracks];

    // Mix microphone + system audio cleanly using Web Audio API
    const audioTracksToMix: MediaStream[] = [];
    if (this.micStream && this.micStream.getAudioTracks().length > 0) {
      audioTracksToMix.push(this.micStream);
    }
    if (this.screenStream && this.screenStream.getAudioTracks().length > 0) {
      audioTracksToMix.push(this.screenStream);
    }

    const hasAudio = audioTracksToMix.length > 0;
    if (hasAudio) {
      if (!this.audioCtx || this.audioCtx.state === "closed") {
        this.audioCtx = new AudioContext();
      }
      if (this.audioCtx.state === "suspended") {
        await this.audioCtx.resume();
      }
      const dest = this.audioCtx.createMediaStreamDestination();
      for (const s of audioTracksToMix) {
        const src = this.audioCtx.createMediaStreamSource(s);
        src.connect(dest);
      }
      const destAudioTracks = dest.stream.getAudioTracks();
      mixedTracks.push(...destAudioTracks);
      ownedTracks.push(...destAudioTracks);
    }

    this.activeCaptureTracks = ownedTracks;

    const combinedStream = new MediaStream(mixedTracks);
    const is1080p = Math.max(canvas.width, canvas.height) >= 1920;
    const isHighFps = fps >= 50;
    const videoBitsPerSecond = is1080p
      ? isHighFps
        ? 8_000_000
        : 6_000_000
      : isHighFps
        ? 5_000_000
        : 3_500_000;

    const { recorder, chosenMime } = this.createBestRecorder(
      combinedStream,
      hasAudio,
      preferredFormat,
      videoBitsPerSecond
    );

    this.chunks = [];
    this.startedAt = Date.now();
    this.pausedAccumulatedMs = 0;
    this.pauseStartedAt = 0;
    this.mediaRecorder = recorder;

    recorder.ondataavailable = (ev: BlobEvent) => {
      if (ev.data && ev.data.size > 0) {
        this.chunks.push(ev.data);
      }
    };

    recorder.onerror = () => {
      this.cleanupActiveCaptureTracks();
      this.mediaRecorder = null;
      this.callbacks.onError("Terjadi kesalahan saat merekam video.");
    };

    recorder.onstop = () => {
      const finalMime = recorder.mimeType || chosenMime || "video/webm";
      const finalExt = finalMime.toLowerCase().includes("mp4") ? "mp4" : "webm";
      const blob = new Blob(this.chunks, { type: finalMime });
      const url = URL.createObjectURL(blob);
      const durationSec = Math.max(1, Math.round(this.getElapsedMs() / 1000));
      const now = new Date();
      const stamp = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, "0")}${String(
        now.getDate()
      ).padStart(2, "0")}-${String(now.getHours()).padStart(2, "0")}${String(
        now.getMinutes()
      ).padStart(2, "0")}${String(now.getSeconds()).padStart(2, "0")}`;

      const clip: RecordedClip = {
        id: `clip-${Date.now()}`,
        name: `screencraft-${stamp}.${finalExt}`,
        blob,
        url,
        mimeType: finalMime,
        extension: finalExt,
        sizeBytes: blob.size,
        durationSec,
        createdAt: now.toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" }),
      };

      this.chunks = [];
      this.mediaRecorder = null;
      this.cleanupActiveCaptureTracks();
      this.callbacks.onRecordingFinished(clip);
    };

    recorder.start(500);
  }

  public pauseRecording(): void {
    if (this.mediaRecorder && this.mediaRecorder.state === "recording") {
      this.mediaRecorder.pause();
      this.pauseStartedAt = Date.now();
    }
  }

  public resumeRecording(): void {
    if (this.mediaRecorder && this.mediaRecorder.state === "paused") {
      this.mediaRecorder.resume();
      if (this.pauseStartedAt > 0) {
        this.pausedAccumulatedMs += Date.now() - this.pauseStartedAt;
        this.pauseStartedAt = 0;
      }
    }
  }

  public stopRecording(): void {
    if (
      this.mediaRecorder &&
      (this.mediaRecorder.state === "recording" || this.mediaRecorder.state === "paused")
    ) {
      if (this.pauseStartedAt > 0) {
        this.pausedAccumulatedMs += Date.now() - this.pauseStartedAt;
        this.pauseStartedAt = 0;
      }
      this.mediaRecorder.stop();
    }
  }

  public getElapsedMs(): number {
    if (this.startedAt === 0) return 0;
    const now = this.pauseStartedAt > 0 ? this.pauseStartedAt : Date.now();
    return Math.max(0, now - this.startedAt - this.pausedAccumulatedMs);
  }

  public stopAllHardware(): void {
    this.stopRecording();
    this.cleanupActiveCaptureTracks();
    this.stopScreenShare();
    this.stopWebcam();
    this.stopMicrophone();
    if (this.audioCtx && this.audioCtx.state !== "closed") {
      void this.audioCtx.close();
      this.audioCtx = null;
    }
    if (this.mediaSink) {
      this.mediaSink.remove();
      this.mediaSink = null;
    }
  }

  private createMountedVideo(stream: MediaStream): HTMLVideoElement {
    if (!this.mediaSink) {
      const sink = document.createElement("div");
      sink.setAttribute("aria-hidden", "true");
      sink.style.position = "fixed";
      sink.style.left = "-9999px";
      sink.style.top = "-9999px";
      sink.style.width = "2px";
      sink.style.height = "2px";
      sink.style.opacity = "0.001";
      sink.style.pointerEvents = "none";
      sink.style.overflow = "hidden";
      document.body.appendChild(sink);
      this.mediaSink = sink;
    }

    const video = document.createElement("video");
    video.srcObject = stream;
    video.autoplay = true;
    video.muted = true;
    video.playsInline = true;
    video.setAttribute("playsinline", "");
    video.setAttribute("muted", "");
    this.mediaSink.appendChild(video);
    return video;
  }

  private cleanupActiveCaptureTracks(): void {
    for (const track of this.activeCaptureTracks) {
      try {
        track.stop();
      } catch {
        // Ignore already-stopped track errors
      }
    }
    this.activeCaptureTracks = [];
  }

  private waitForVideoReady(video: HTMLVideoElement): Promise<void> {
    if (video.readyState >= 2 && video.videoWidth > 0) {
      return Promise.resolve();
    }
    return new Promise((resolve) => {
      const done = (): void => {
        video.removeEventListener("loadeddata", done);
        video.removeEventListener("canplay", done);
        window.clearTimeout(timer);
        resolve();
      };
      const timer = window.setTimeout(done, 1500);
      video.addEventListener("loadeddata", done, { once: true });
      video.addEventListener("canplay", done, { once: true });
    });
  }

  private setupMicMeter(stream: MediaStream): void {
    try {
      if (!this.audioCtx || this.audioCtx.state === "closed") {
        this.audioCtx = new AudioContext();
      }
      const source = this.audioCtx.createMediaStreamSource(stream);
      const analyser = this.audioCtx.createAnalyser();
      analyser.fftSize = 64;
      source.connect(analyser);
      this.analyser = analyser;
      this.analyserData = new Uint8Array(new ArrayBuffer(analyser.frequencyBinCount));
    } catch {
      this.analyser = null;
      this.analyserData = null;
    }
  }

  private createBestRecorder(
    stream: MediaStream,
    hasAudio: boolean,
    preferredFormat: VideoFormatPreset,
    videoBitsPerSecond: number
  ): { recorder: MediaRecorder; chosenMime: string } {
    const webmList = hasAudio
      ? ["video/webm;codecs=vp8,opus", "video/webm;codecs=vp9,opus", "video/webm"]
      : ["video/webm;codecs=vp8", "video/webm;codecs=vp9", "video/webm"];

    const mp4List = hasAudio
      ? ["video/mp4;codecs=avc1.64002A,mp4a.40.2", "video/mp4;codecs=avc1,mp4a.40.2", "video/mp4"]
      : ["video/mp4;codecs=avc1.64002A", "video/mp4;codecs=avc1", "video/mp4"];

    const candidates =
      preferredFormat === "mp4"
        ? [...mp4List, ...webmList]
        : preferredFormat === "webm"
          ? [...webmList, ...mp4List]
          : [...webmList, ...mp4List];

    for (const mimeType of candidates) {
      if (typeof MediaRecorder !== "undefined" && MediaRecorder.isTypeSupported(mimeType)) {
        try {
          const recorder = new MediaRecorder(stream, {
            mimeType,
            videoBitsPerSecond,
            ...(hasAudio ? { audioBitsPerSecond: 128_000 } : {}),
          });
          return { recorder, chosenMime: mimeType };
        } catch {
          // Try next supported codec if this one rejects stream/resolution
        }
      }
    }

    const fallbackRecorder = new MediaRecorder(stream);
    return { recorder: fallbackRecorder, chosenMime: fallbackRecorder.mimeType || "video/webm" };
  }
}

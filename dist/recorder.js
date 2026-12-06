export class StudioRecorder {
    constructor(callbacks) {
        this.screenStream = null;
        this.webcamStream = null;
        this.micStream = null;
        this.audioCtx = null;
        this.analyser = null;
        this.analyserData = null;
        this.mediaRecorder = null;
        this.activeCaptureTracks = [];
        this.chunks = [];
        this.startedAt = 0;
        this.pausedAccumulatedMs = 0;
        this.pauseStartedAt = 0;
        this.callbacks = callbacks;
    }
    async startScreenShare(includeSystemAudio) {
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
        const video = document.createElement("video");
        video.srcObject = stream;
        video.autoplay = true;
        video.muted = true;
        video.playsInline = true;
        await video.play();
        await this.waitForVideoReady(video);
        return video;
    }
    stopScreenShare() {
        if (this.screenStream) {
            this.screenStream.getTracks().forEach((t) => t.stop());
            this.screenStream = null;
        }
    }
    hasScreen() {
        return this.screenStream !== null && this.screenStream.active;
    }
    async startWebcam() {
        this.stopWebcam();
        const stream = await navigator.mediaDevices.getUserMedia({
            video: {
                width: { ideal: 720 },
                height: { ideal: 720 },
                facingMode: "user",
            },
            audio: false,
        });
        this.webcamStream = stream;
        const video = document.createElement("video");
        video.srcObject = stream;
        video.autoplay = true;
        video.muted = true;
        video.playsInline = true;
        await video.play();
        await this.waitForVideoReady(video);
        return video;
    }
    stopWebcam() {
        if (this.webcamStream) {
            this.webcamStream.getTracks().forEach((t) => t.stop());
            this.webcamStream = null;
        }
    }
    hasWebcam() {
        return this.webcamStream !== null && this.webcamStream.active;
    }
    async startMicrophone() {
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
    stopMicrophone() {
        if (this.micStream) {
            this.micStream.getTracks().forEach((t) => t.stop());
            this.micStream = null;
        }
        this.analyser = null;
        this.analyserData = null;
    }
    hasMicrophone() {
        return this.micStream !== null && this.micStream.active;
    }
    getMicLevel() {
        if (!this.analyser || !this.analyserData)
            return 0;
        this.analyser.getByteFrequencyData(this.analyserData);
        let sum = 0;
        for (let i = 0; i < this.analyserData.length; i++) {
            sum += this.analyserData[i];
        }
        const avg = sum / this.analyserData.length;
        return Math.min(1, avg / 95);
    }
    async startRecording(canvas, fps) {
        this.cleanupActiveCaptureTracks();
        const canvasStream = canvas.captureStream(fps);
        const canvasVideoTracks = canvasStream.getVideoTracks();
        const mixedTracks = [...canvasVideoTracks];
        const ownedTracks = [...canvasVideoTracks];
        // Mix microphone + system audio cleanly using Web Audio API
        const audioTracksToMix = [];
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
        const { mimeType } = this.pickBestMimeType(hasAudio);
        this.chunks = [];
        this.startedAt = Date.now();
        this.pausedAccumulatedMs = 0;
        this.pauseStartedAt = 0;
        const is1080p = canvas.height >= 1080;
        const isHighFps = fps >= 50;
        const videoBitsPerSecond = is1080p
            ? isHighFps
                ? 12000000
                : 8000000
            : isHighFps
                ? 7500000
                : 5000000;
        const options = {
            videoBitsPerSecond,
            ...(hasAudio ? { audioBitsPerSecond: 128000 } : {}),
            ...(mimeType ? { mimeType } : {}),
        };
        const recorder = new MediaRecorder(combinedStream, options);
        this.mediaRecorder = recorder;
        recorder.ondataavailable = (ev) => {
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
            const finalMime = recorder.mimeType || mimeType || "video/webm";
            const finalExt = finalMime.toLowerCase().includes("mp4") ? "mp4" : "webm";
            const blob = new Blob(this.chunks, { type: finalMime });
            const url = URL.createObjectURL(blob);
            const durationSec = Math.max(1, Math.round(this.getElapsedMs() / 1000));
            const now = new Date();
            const stamp = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, "0")}${String(now.getDate()).padStart(2, "0")}-${String(now.getHours()).padStart(2, "0")}${String(now.getMinutes()).padStart(2, "0")}${String(now.getSeconds()).padStart(2, "0")}`;
            const clip = {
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
        recorder.start(1000);
    }
    pauseRecording() {
        if (this.mediaRecorder && this.mediaRecorder.state === "recording") {
            this.mediaRecorder.pause();
            this.pauseStartedAt = Date.now();
        }
    }
    resumeRecording() {
        if (this.mediaRecorder && this.mediaRecorder.state === "paused") {
            this.mediaRecorder.resume();
            if (this.pauseStartedAt > 0) {
                this.pausedAccumulatedMs += Date.now() - this.pauseStartedAt;
                this.pauseStartedAt = 0;
            }
        }
    }
    stopRecording() {
        if (this.mediaRecorder &&
            (this.mediaRecorder.state === "recording" || this.mediaRecorder.state === "paused")) {
            if (this.pauseStartedAt > 0) {
                this.pausedAccumulatedMs += Date.now() - this.pauseStartedAt;
                this.pauseStartedAt = 0;
            }
            this.mediaRecorder.stop();
        }
    }
    getElapsedMs() {
        if (this.startedAt === 0)
            return 0;
        const now = this.pauseStartedAt > 0 ? this.pauseStartedAt : Date.now();
        return Math.max(0, now - this.startedAt - this.pausedAccumulatedMs);
    }
    stopAllHardware() {
        this.stopRecording();
        this.cleanupActiveCaptureTracks();
        this.stopScreenShare();
        this.stopWebcam();
        this.stopMicrophone();
        if (this.audioCtx && this.audioCtx.state !== "closed") {
            void this.audioCtx.close();
            this.audioCtx = null;
        }
    }
    cleanupActiveCaptureTracks() {
        for (const track of this.activeCaptureTracks) {
            try {
                track.stop();
            }
            catch {
                // Ignore already-stopped track errors
            }
        }
        this.activeCaptureTracks = [];
    }
    waitForVideoReady(video) {
        if (video.readyState >= 2 && video.videoWidth > 0) {
            return Promise.resolve();
        }
        return new Promise((resolve) => {
            const done = () => {
                video.removeEventListener("loadeddata", done);
                video.removeEventListener("canplay", done);
                window.clearTimeout(timer);
                resolve();
            };
            const timer = window.setTimeout(done, 1200);
            video.addEventListener("loadeddata", done, { once: true });
            video.addEventListener("canplay", done, { once: true });
        });
    }
    setupMicMeter(stream) {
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
        }
        catch {
            this.analyser = null;
            this.analyserData = null;
        }
    }
    pickBestMimeType(hasAudio) {
        const candidates = hasAudio
            ? [
                { mimeType: "video/mp4;codecs=avc1.42E01E,mp4a.40.2", extension: "mp4" },
                { mimeType: "video/mp4", extension: "mp4" },
                { mimeType: "video/webm;codecs=vp9,opus", extension: "webm" },
                { mimeType: "video/webm;codecs=vp8,opus", extension: "webm" },
                { mimeType: "video/webm", extension: "webm" },
            ]
            : [
                { mimeType: "video/mp4;codecs=avc1.42E01E", extension: "mp4" },
                { mimeType: "video/mp4", extension: "mp4" },
                { mimeType: "video/webm;codecs=vp9", extension: "webm" },
                { mimeType: "video/webm;codecs=vp8", extension: "webm" },
                { mimeType: "video/webm", extension: "webm" },
            ];
        for (const c of candidates) {
            if (typeof MediaRecorder !== "undefined" && MediaRecorder.isTypeSupported(c.mimeType)) {
                return c;
            }
        }
        return { mimeType: "", extension: "webm" };
    }
}

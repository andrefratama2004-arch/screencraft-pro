export type BackgroundPresetId =
  | "aurora"
  | "sunset"
  | "ocean"
  | "emerald"
  | "rose"
  | "midnight"
  | "paper"
  | "none";

export interface BackgroundPreset {
  id: BackgroundPresetId;
  label: string;
  stops: readonly [string, string, string?];
  angleDeg: number;
}

export const BACKGROUND_PRESETS: readonly BackgroundPreset[] = [
  { id: "aurora", label: "Aurora", stops: ["#312e81", "#0ea5e9", "#14b8a6"], angleDeg: 135 },
  { id: "sunset", label: "Sunset", stops: ["#7c2d12", "#ec4899", "#f59e0b"], angleDeg: 135 },
  { id: "ocean", label: "Ocean", stops: ["#0f172a", "#1d4ed8", "#38bdf8"], angleDeg: 140 },
  { id: "emerald", label: "Emerald", stops: ["#064e3b", "#10b981", "#22d3ee"], angleDeg: 130 },
  { id: "rose", label: "Berry", stops: ["#4c1d95", "#be185d", "#fb7185"], angleDeg: 135 },
  { id: "midnight", label: "Obsidian", stops: ["#020617", "#1e293b", "#0f172a"], angleDeg: 160 },
  { id: "paper", label: "Clean Light", stops: ["#e2e8f0", "#f8fafc", "#cbd5e1"], angleDeg: 135 },
  { id: "none", label: "Full Layar", stops: ["#000000", "#000000"], angleDeg: 0 },
];

export type WebcamShape = "circle" | "rounded" | "rect";

export type ToolMode = "move" | "pen" | "highlighter" | "arrow" | "rect";

export type QualityPreset = "1080p" | "720p";

export type AspectPreset = "16:9" | "9:16";

export type VideoFormatPreset = "auto" | "mp4" | "webm";

export type CameraFacing = "user" | "environment";

export interface Point {
  x: number; // normalized 0..1 relative to canvas width
  y: number; // normalized 0..1 relative to canvas height
}

export interface AnnotationStroke {
  tool: Exclude<ToolMode, "move">;
  color: string;
  size: number; // px at 1080p reference
  points: Point[];
}

export interface CompositorConfig {
  background: BackgroundPresetId;
  padding: number; // 0..90 px
  cornerRadius: number; // 0..32 px
  shadow: boolean;
  webcamEnabled: boolean;
  webcamShape: WebcamShape;
  webcamSize: number; // 140..360 px at 1080p reference
  webcamX: number; // normalized center X (0..1)
  webcamY: number; // normalized center Y (0..1)
  webcamMirror: boolean;
  webcamBorder: boolean;
  showCredit: boolean;
  creditText: string;
}

export interface RecordedClip {
  id: string;
  name: string;
  blob: Blob;
  url: string;
  mimeType: string;
  extension: string;
  sizeBytes: number;
  durationSec: number;
  createdAt: string;
}

export type RecordingState = "idle" | "countdown" | "recording" | "paused";

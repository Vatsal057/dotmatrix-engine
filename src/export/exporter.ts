/**
 * Offline export helpers. No fake exports: renderOfflineFrames renders
 * real frames through a supplied frame source, ffmpegCommand only
 * produces command text, and recordWebM rejects clearly when the
 * browser cannot record.
 */
import type { RenderSettings, SceneParams } from "../engine/types";

export interface ExportOptions {
  /** Clip length in seconds. */
  duration: number;
  /** Frames per second. */
  fps: number;
  /** Output width in pixels (used as an ffmpeg scale target). */
  width: number;
  height?: number;
  settings?: Partial<RenderSettings>;
  params?: Partial<SceneParams>;
}

/** Minimal frame source: anything that can render one dot-matrix frame. DotMatrixEngine satisfies this. */
export interface FrameSource {
  exportFrame(
    t: number,
    settingsOverride?: Partial<RenderSettings>,
  ): { data: Uint8ClampedArray; width: number; height: number };
}

/**
 * Render `round(duration * fps)` frames (at least 1) at t = i / fps,
 * in order, through the frame source's offline dot path.
 */
export function renderOfflineFrames(
  source: FrameSource,
  opts: ExportOptions,
): { frames: Uint8ClampedArray[]; width: number; height: number } {
  const count = Math.max(1, Math.round(opts.duration * opts.fps));
  const frames: Uint8ClampedArray[] = [];
  let width = 0;
  let height = 0;
  for (let i = 0; i < count; i++) {
    const frame = source.exportFrame(i / opts.fps, opts.settings);
    frames.push(frame.data);
    width = frame.width;
    height = frame.height;
  }
  return { frames, width, height };
}

/**
 * Exact ffmpeg command for turning a numbered PNG sequence into an
 * H.264 MP4. `pattern` is the input filename pattern, e.g.
 * "frame_%04d.png". When opts.width is set, a scale filter targets
 * that width and preserves the aspect ratio (even height).
 */
export function ffmpegCommand(opts: ExportOptions, pattern: string): string {
  const parts = [
    "ffmpeg",
    "-framerate",
    String(opts.fps),
    "-i",
    pattern,
  ];
  if (opts.width > 0) {
    parts.push("-vf", `scale=${opts.width}:-2`);
  }
  parts.push("-c:v", "libx264", "-pix_fmt", "yuv420p", "dotmatrix.mp4");
  return parts.join(" ");
}

export interface RecordWebMOptions {
  duration: number;
  fps: number;
  /** Called at fps intervals with the frame time; must draw that frame onto the canvas. */
  onFrame: (t: number) => void;
  mimeType?: string;
}

const MIME_CANDIDATES = [
  "video/webm;codecs=vp9",
  "video/webm;codecs=vp8",
  "video/webm",
];

/**
 * Record the canvas with MediaRecorder while `onFrame` draws frames
 * at fps intervals on a setTimeout schedule, so the clip length is
 * the requested duration. Rejects with a plain-English error when
 * MediaRecorder or canvas.captureStream is unavailable.
 */
export async function recordWebM(
  canvas: HTMLCanvasElement,
  opts: RecordWebMOptions,
): Promise<Blob> {
  if (typeof MediaRecorder === "undefined") {
    throw new Error("MediaRecorder is not available in this browser, so WebM export is not possible here.");
  }
  if (typeof canvas.captureStream !== "function") {
    throw new Error("This canvas cannot be captured (captureStream is unavailable), so WebM export is not possible here.");
  }
  const mimeType =
    opts.mimeType ??
    MIME_CANDIDATES.find((m) => {
      try {
        return MediaRecorder.isTypeSupported(m);
      } catch {
        return false;
      }
    }) ??
    "";
  const stream = canvas.captureStream(opts.fps);
  const recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
  const chunks: Blob[] = [];
  const stopped = new Promise<void>((resolve, reject) => {
    recorder.ondataavailable = (event: BlobEvent) => {
      if (event.data && event.data.size > 0) chunks.push(event.data);
    };
    recorder.onstop = () => resolve();
    recorder.onerror = () => reject(new Error("Recording failed while capturing the canvas."));
  });
  const frameCount = Math.max(1, Math.round(opts.duration * opts.fps));
  const timers: ReturnType<typeof setTimeout>[] = [];
  try {
    recorder.start();
    for (let i = 0; i < frameCount; i++) {
      const t = i / opts.fps;
      timers.push(setTimeout(() => opts.onFrame(t), (i * 1000) / opts.fps));
    }
    await new Promise<void>((resolve) => {
      timers.push(setTimeout(resolve, opts.duration * 1000 + 50));
    });
    if (recorder.state !== "inactive") recorder.stop();
    await stopped;
  } finally {
    for (const timer of timers) clearTimeout(timer);
    for (const track of stream.getTracks()) track.stop();
  }
  return new Blob(chunks, { type: recorder.mimeType || "video/webm" });
}

import { useCallback, useEffect, useRef, useState } from "react";
import { DotMatrixEngine } from "../engine/engine";
import {
  DEFAULT_SCENE_HEIGHT,
  DEFAULT_SCENE_PARAMS,
  DEFAULT_SCENE_WIDTH,
  defaultRenderSettings,
  LOOP_DURATION,
} from "../engine/config";
import type { EngineStats, RenderSettings, SceneParams } from "../engine/types";
import { ffmpegCommand, recordWebM } from "../export/exporter";
import { CheckRow, ColorRow, Section, SelectRow, SliderRow } from "./controls";

const SEASON_NAMES = ["Spring", "Summer", "Autumn", "Winter"];
const SPEEDS = ["0.25", "0.5", "1", "1.5", "2", "4"];

function seasonFromWeights(weights: readonly number[]): { name: string; progress: number } {
  let best = 0;
  for (let i = 1; i < weights.length; i++) {
    if ((weights[i] ?? 0) > (weights[best] ?? 0)) best = i;
  }
  return { name: SEASON_NAMES[best] ?? "Summer", progress: weights[best] ?? 0 };
}

function formatTime(t: number, cycle: number): string {
  return `${t.toFixed(2)}s / ${cycle.toFixed(2)}s`;
}

function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export default function App() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const engineRef = useRef<DotMatrixEngine | null>(null);
  const scrubbingRef = useRef(false);

  const [settings, setSettings] = useState<RenderSettings>(() => defaultRenderSettings());
  const [params, setParams] = useState<SceneParams>({ ...DEFAULT_SCENE_PARAMS });
  const [playing, setPlaying] = useState(true);
  const [time, setTime] = useState(0);
  const [speed, setSpeed] = useState("1");
  const [loop, setLoop] = useState(true);
  const [fpsCap, setFpsCap] = useState("0");
  const [resolution, setResolution] = useState("fit");
  const [showStats, setShowStats] = useState(false);
  const [tuneOpen, setTuneOpen] = useState(true);
  const [rendererKind, setRendererKind] = useState("canvas");
  const [stats, setStats] = useState<EngineStats | null>(null);
  const [seasonInfo, setSeasonInfo] = useState({ name: "Summer", progress: 1 });
  const [scrubbing, setScrubbing] = useState(false);
  const [scrubValue, setScrubValue] = useState(0);

  const [exportDuration, setExportDuration] = useState("4");
  const [exportFps, setExportFps] = useState("24");
  const [exportWidth, setExportWidth] = useState("720");
  const [exportStatus, setExportStatus] = useState("");
  const [exporting, setExporting] = useState(false);

  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const paramsRef = useRef(params);
  paramsRef.current = params;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const engine = new DotMatrixEngine(canvas, {
      settings: settingsRef.current,
      params: paramsRef.current,
    });
    engineRef.current = engine;
    setRendererKind(engine.rendererKind);
    engine.onFrame = (t) => {
      if (!scrubbingRef.current) setTime(t);
      setSeasonInfo(seasonFromWeights(engine.weights));
    };
    engine.onStats = (s) => setStats(s);
    engine.setLoop(true);
    engine.play();

    const applySize = () => {
      engine.resize(canvas.clientWidth, canvas.clientHeight, window.devicePixelRatio || 1);
    };
    applySize();
    const observer = new ResizeObserver(applySize);
    observer.observe(canvas);
    window.addEventListener("resize", applySize);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", applySize);
      engine.dispose();
      engineRef.current = null;
    };
  }, []);

  const updateSettings = useCallback((patch: Partial<RenderSettings>) => {
    const next = { ...settingsRef.current, ...patch };
    settingsRef.current = next;
    setSettings(next);
    engineRef.current?.setSettings(patch);
  }, []);

  const updateParams = useCallback((patch: Partial<SceneParams>) => {
    const next = { ...paramsRef.current, ...patch };
    paramsRef.current = next;
    setParams(next);
    engineRef.current?.setParams(patch);
  }, []);

  const togglePlay = useCallback(() => {
    const engine = engineRef.current;
    if (!engine) return;
    if (engine.playing) {
      engine.pause();
      setPlaying(false);
    } else {
      engine.play();
      setPlaying(true);
    }
  }, []);

  const handleRestart = useCallback(() => {
    const engine = engineRef.current;
    if (!engine) return;
    engine.stop();
    setPlaying(false);
    setTime(0);
  }, []);

  const handleSpeed = useCallback((value: string) => {
    setSpeed(value);
    engineRef.current?.setSpeed(Number(value));
  }, []);

  const handleLoop = useCallback((checked: boolean) => {
    setLoop(checked);
    engineRef.current?.setLoop(checked);
  }, []);

  const handleFpsCap = useCallback((value: string) => {
    setFpsCap(value);
    engineRef.current?.setFpsCap(Number(value));
  }, []);

  const endScrub = useCallback(() => {
    scrubbingRef.current = false;
    setScrubbing(false);
    setTime(scrubValue);
  }, [scrubValue]);

  const handleScrub = useCallback((value: number) => {
    scrubbingRef.current = true;
    setScrubbing(true);
    setScrubValue(value);
    engineRef.current?.seek(value);
  }, []);

  const toggleFullscreen = useCallback(() => {
    const stage = stageRef.current;
    if (!stage) return;
    if (document.fullscreenElement) {
      void document.exitFullscreen().catch(() => undefined);
    } else {
      void stage.requestFullscreen().catch(() => undefined);
    }
  }, []);

  const handleDownloadPng = useCallback(async () => {
    const engine = engineRef.current;
    if (!engine) return;
    setExportStatus("Rendering PNG…");
    try {
      const frame = engine.exportFrame(engine.time);
      const offscreen = document.createElement("canvas");
      offscreen.width = frame.width;
      offscreen.height = frame.height;
      const ctx = offscreen.getContext("2d");
      if (!ctx) throw new Error("2D context is unavailable.");
      ctx.putImageData(
        new ImageData(new Uint8ClampedArray(frame.data), frame.width, frame.height),
        0,
        0,
      );
      const blob = await new Promise<Blob | null>((resolve) =>
        offscreen.toBlob(resolve, "image/png"),
      );
      if (!blob) throw new Error("The canvas could not produce a PNG blob.");
      downloadBlob(blob, `dotmatrix-${engine.time.toFixed(2)}s.png`);
      setExportStatus(`PNG downloaded at scene resolution ${frame.width}x${frame.height}.`);
    } catch (error) {
      setExportStatus(`PNG export failed: ${error instanceof Error ? error.message : String(error)}`);
    }
  }, []);

  const handleExportWebM = useCallback(async () => {
    const engine = engineRef.current;
    const canvas = canvasRef.current;
    if (!engine || !canvas || exporting) return;
    const duration = Number(exportDuration);
    const fps = Number(exportFps);
    const wasPlaying = engine.playing;
    const startTime = engine.time;
    engine.pause();
    setPlaying(false);
    setExporting(true);
    setExportStatus(`Recording ${duration}s at ${fps} fps…`);
    try {
      const blob = await recordWebM(canvas, {
        duration,
        fps,
        onFrame: (t) => engine.renderOnce(t),
      });
      downloadBlob(blob, "dotmatrix.webm");
      setExportStatus(
        `WebM downloaded: ${duration}s at ${fps} fps, recorded from the on-screen canvas.`,
      );
    } catch (error) {
      setExportStatus(
        `WebM export failed: ${error instanceof Error ? error.message : String(error)}`,
      );
    } finally {
      engine.seek(startTime);
      if (wasPlaying) {
        engine.play();
        setPlaying(true);
      }
      setExporting(false);
    }
  }, [exportDuration, exportFps, exporting]);

  const ffmpegText = ffmpegCommand(
    { duration: Number(exportDuration), fps: Number(exportFps), width: Number(exportWidth) },
    "frame_%04d.png",
  );

  const handleCopyFfmpeg = useCallback(async () => {
    try {
      if (!navigator.clipboard) throw new Error("Clipboard API is unavailable.");
      await navigator.clipboard.writeText(ffmpegText);
      setExportStatus("FFmpeg command copied to the clipboard.");
    } catch {
      setExportStatus(
        "Copy is unavailable here. Select the command text below and copy it by hand.",
      );
    }
  }, [ffmpegText]);

  const stageStyle =
    resolution === "fit"
      ? {
          width: `min(100%, calc(78vh * ${DEFAULT_SCENE_WIDTH} / ${DEFAULT_SCENE_HEIGHT}))`,
          aspectRatio: `${DEFAULT_SCENE_WIDTH} / ${DEFAULT_SCENE_HEIGHT}`,
        }
      : resolution === "1280x720"
        ? { width: "min(1280px, 100%)", height: "min(720px, 78vh)" }
        : { width: "min(1920px, 100%)", height: "min(1080px, 78vh)" };

  const palette = settings.palette.slice(0, 6);
  while (palette.length < 6) palette.push("#000000");

  return (
    <div className="app">
      <header className="app-header">
        <h1>Dot Matrix</h1>
        <div className="header-meta">
          <span className="renderer-badge" title="Renderer in use">
            {rendererKind === "webgl" ? "WebGL" : "Canvas 2D"}
          </span>
          <span className="season-pill" title="Dominant season from the simulation weights">
            <span>{seasonInfo.name}</span>
            <span className="season-bar">
              <span style={{ width: `${Math.round(seasonInfo.progress * 100)}%` }} />
            </span>
          </span>
          <button type="button" className="tune-button" onClick={() => setTuneOpen((open) => !open)}>
            {tuneOpen ? "Hide Tune" : "Tune"}
          </button>
        </div>
      </header>

      <div className={`layout ${tuneOpen ? "" : "tune-closed"}`}>
        <main className="stage-column">
          <div className="stage" ref={stageRef}>
            <div className="stage-frame" style={stageStyle}>
              <canvas ref={canvasRef} className="stage-canvas" aria-label="Dot matrix lakeside animation" />
            </div>
            {showStats && (
              <div className="stats-hud" aria-live="off">
                <span>{stats ? `${stats.fps.toFixed(0)} fps` : "— fps"}</span>
                <span>{stats ? `${stats.frameMs.toFixed(1)} ms` : "— ms"}</span>
                <span>{stats ? `${stats.dots.toLocaleString()} dots` : "— dots"}</span>
                <span>{rendererKind === "webgl" ? "WebGL" : "Canvas 2D"}</span>
                <span>
                  {stats ? `${stats.width}x${stats.height}` : "—"} scene
                </span>
              </div>
            )}
          </div>

          <div className="transport">
            <button type="button" onClick={togglePlay}>
              {playing ? "Pause" : "Play"}
            </button>
            <button type="button" onClick={handleRestart}>
              Restart
            </button>
            <input
              type="range"
              className="scrubber"
              aria-label="Scrub timeline"
              min={0}
              max={params.cycle}
              step={0.01}
              value={scrubbing ? scrubValue : time}
              onChange={(event) => handleScrub(Number(event.target.value))}
              onPointerUp={endScrub}
              onBlur={endScrub}
            />
            <span className="time-label">{formatTime(scrubbing ? scrubValue : time, params.cycle)}</span>
            <label className="transport-field">
              Speed
              <select aria-label="Playback speed" value={speed} onChange={(e) => handleSpeed(e.target.value)}>
                {SPEEDS.map((s) => (
                  <option key={s} value={s}>
                    {s}x
                  </option>
                ))}
              </select>
            </label>
            <label className="transport-field">
              <input
                type="checkbox"
                aria-label="Loop"
                checked={loop}
                onChange={(e) => handleLoop(e.target.checked)}
              />
              Loop
            </label>
            <label className="transport-field">
              Frame cap
              <select aria-label="Frame cap" value={fpsCap} onChange={(e) => handleFpsCap(e.target.value)}>
                <option value="0">Uncapped</option>
                <option value="30">30</option>
                <option value="60">60</option>
              </select>
            </label>
            <label className="transport-field">
              Resolution
              <select
                aria-label="Canvas resolution"
                value={resolution}
                onChange={(e) => setResolution(e.target.value)}
              >
                <option value="fit">Fit</option>
                <option value="1280x720">1280x720</option>
                <option value="1920x1080">1920x1080</option>
              </select>
            </label>
            <button type="button" onClick={toggleFullscreen}>
              Fullscreen
            </button>
            <label className="transport-field">
              <input
                type="checkbox"
                aria-label="Show stats"
                checked={showStats}
                onChange={(e) => setShowStats(e.target.checked)}
              />
              Stats
            </label>
          </div>
        </main>

        {tuneOpen && (
          <aside className="tune-panel" aria-label="Tune">
            <div className="tune-head">
              <h2>Tune</h2>
              <button type="button" onClick={() => setTuneOpen(false)}>
                Close
              </button>
            </div>

            <Section title="Playback">
              <SelectRow
                label="Speed"
                value={speed}
                options={SPEEDS.map((s) => ({ value: s, label: `${s}x` }))}
                onChange={handleSpeed}
              />
              <CheckRow label="Loop" checked={loop} onChange={handleLoop} />
              <SelectRow
                label="Frame cap"
                value={fpsCap}
                options={[
                  { value: "0", label: "Uncapped" },
                  { value: "30", label: "30" },
                  { value: "60", label: "60" },
                ]}
                onChange={handleFpsCap}
              />
              <p className="tune-note">Season cycle: {LOOP_DURATION.toFixed(2)}s (fixed).</p>
            </Section>

            <Section title="Scene">
              <SelectRow
                label="Season"
                value={String(params.seasonMode)}
                options={[
                  { value: "0", label: "Auto cycle" },
                  { value: "1", label: "Spring" },
                  { value: "2", label: "Summer" },
                  { value: "3", label: "Autumn" },
                  { value: "4", label: "Winter" },
                ]}
                onChange={(value) => updateParams({ seasonMode: Number(value) })}
              />
              <SliderRow label="Wind" min={0} max={1} step={0.01} value={params.wind} format={(v) => v.toFixed(2)} onChange={(v) => updateParams({ wind: v })} />
              <SliderRow label="Swing" min={0} max={1} step={0.01} value={params.swing} format={(v) => v.toFixed(2)} onChange={(v) => updateParams({ swing: v })} />
              <SliderRow label="Water" min={0} max={1} step={0.01} value={params.water} format={(v) => v.toFixed(2)} onChange={(v) => updateParams({ water: v })} />
              <SliderRow label="Particle density" min={0} max={1} step={0.01} value={params.particles} format={(v) => v.toFixed(2)} onChange={(v) => updateParams({ particles: v })} />
              <SliderRow label="Season speed" min={0} max={3} step={0.05} value={params.seasonSpeed} format={(v) => `${v.toFixed(2)}x`} onChange={(v) => updateParams({ seasonSpeed: v })} />
            </Section>

            <Section title="Look">
              <SliderRow label="Dot size" min={0.5} max={8} step={0.1} value={settings.radius} format={(v) => v.toFixed(1)} onChange={(v) => updateSettings({ radius: v, minRadius: v })} />
              <SliderRow label="Spacing" min={3} max={16} step={0.5} value={settings.spacing} format={(v) => v.toFixed(1)} onChange={(v) => updateSettings({ spacing: v })} />
              <SliderRow label="Dithering strength" min={0} max={1} step={0.01} value={settings.ditherStrength} format={(v) => v.toFixed(2)} onChange={(v) => updateSettings({ ditherStrength: v })} />
              <SelectRow
                label="Dither size"
                value={String(settings.ditherSize)}
                options={[
                  { value: "2", label: "2" },
                  { value: "4", label: "4" },
                  { value: "8", label: "8" },
                ]}
                onChange={(value) => updateSettings({ ditherSize: Number(value) as 2 | 4 | 8 })}
              />
              <CheckRow label="Palette mode" checked={settings.paletteMode} onChange={(v) => updateSettings({ paletteMode: v })} />
              <CheckRow label="Palette quantize" checked={settings.paletteQuantize} onChange={(v) => updateSettings({ paletteQuantize: v })} />
              {palette.map((colour, index) => (
                <ColorRow
                  key={index}
                  label={`Palette colour ${index + 1}`}
                  value={colour}
                  onChange={(value) => {
                    const next = [...settings.palette];
                    next[index] = value;
                    updateSettings({ palette: next });
                  }}
                />
              ))}
              <SliderRow label="Brightness" min={-1} max={1} step={0.01} value={settings.brightness} format={(v) => v.toFixed(2)} onChange={(v) => updateSettings({ brightness: v })} />
              <SliderRow label="Contrast" min={0} max={2} step={0.01} value={settings.contrast} format={(v) => v.toFixed(2)} onChange={(v) => updateSettings({ contrast: v })} />
              <SliderRow label="Saturation" min={0} max={2} step={0.01} value={settings.saturation} format={(v) => v.toFixed(2)} onChange={(v) => updateSettings({ saturation: v })} />
            </Section>

            <Section title="Effects">
              <SliderRow label="Bloom intensity" min={0} max={1} step={0.01} value={settings.bloomIntensity} format={(v) => v.toFixed(2)} onChange={(v) => updateSettings({ bloomIntensity: v })} />
              <SliderRow label="Bloom threshold" min={0} max={1} step={0.01} value={settings.bloomThreshold} format={(v) => v.toFixed(2)} onChange={(v) => updateSettings({ bloomThreshold: v })} />
              <SliderRow label="Glow" min={0} max={1} step={0.01} value={settings.glow} format={(v) => v.toFixed(2)} onChange={(v) => updateSettings({ glow: v })} />
              <SliderRow label="Haze radius" min={0} max={12} step={0.5} value={settings.hazeRadius} format={(v) => v.toFixed(1)} onChange={(v) => updateSettings({ hazeRadius: v })} />
              <SliderRow label="Haze strength" min={0} max={1} step={0.01} value={settings.hazeStrength} format={(v) => v.toFixed(2)} onChange={(v) => updateSettings({ hazeStrength: v })} />
              <SliderRow label="Vignette" min={0} max={1} step={0.01} value={settings.vignette} format={(v) => v.toFixed(2)} onChange={(v) => updateSettings({ vignette: v })} />
              <SliderRow label="Soft edge" min={0} max={1} step={0.01} value={settings.softEdge} format={(v) => v.toFixed(2)} onChange={(v) => updateSettings({ softEdge: v })} />
              <SliderRow label="Opacity" min={0} max={1} step={0.01} value={settings.dotOpacity} format={(v) => v.toFixed(2)} onChange={(v) => updateSettings({ dotOpacity: v })} />
              <ColorRow label="Background" value={settings.background} onChange={(v) => updateSettings({ background: v })} />
            </Section>

            <Section title="Export">
              <SelectRow
                label="Duration"
                value={exportDuration}
                options={[
                  { value: "2", label: "2s" },
                  { value: "4", label: "4s" },
                  { value: "8", label: "8s" },
                  { value: "15", label: "15s" },
                ]}
                onChange={setExportDuration}
              />
              <SelectRow
                label="Frame rate"
                value={exportFps}
                options={[
                  { value: "12", label: "12 fps" },
                  { value: "24", label: "24 fps" },
                  { value: "30", label: "30 fps" },
                  { value: "60", label: "60 fps" },
                ]}
                onChange={setExportFps}
              />
              <SelectRow
                label="Frame width (FFmpeg command)"
                value={exportWidth}
                options={[
                  { value: "480", label: "480" },
                  { value: "720", label: "720" },
                  { value: "960", label: "960" },
                ]}
                onChange={setExportWidth}
              />
              <div className="export-actions">
                <button type="button" disabled={exporting} onClick={() => void handleExportWebM()}>
                  Export WebM
                </button>
                <button type="button" disabled={exporting} onClick={() => void handleDownloadPng()}>
                  Download PNG
                </button>
                <button type="button" onClick={() => void handleCopyFfmpeg()}>
                  Copy FFmpeg command
                </button>
              </div>
              <p className="tune-note">
                WebM records the on-screen canvas. PNG downloads the current frame at scene
                resolution. This app does not write a PNG frame sequence; assemble one with:
              </p>
              <code className="ffmpeg-command">{ffmpegText}</code>
              {exportStatus && (
                <p className="export-status" role="status">
                  {exportStatus}
                </p>
              )}
            </Section>
          </aside>
        )}
      </div>
    </div>
  );
}

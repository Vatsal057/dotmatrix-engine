import { describe, expect, it } from "vitest";
import { buildFrame } from "../../src/engine/engine";
import {
  DEFAULT_SCENE_HEIGHT,
  DEFAULT_SCENE_PARAMS,
  DEFAULT_SCENE_WIDTH,
  defaultRenderSettings,
} from "../../src/engine/config";
import type { SceneParams } from "../../src/engine/types";
import { LakesideScene } from "../../src/scene/LakesideScene";
import { createSimulation } from "../../src/simulation/index";
import { ffmpegCommand, recordWebM } from "../../src/export/exporter";

function frameAt(
  t: number,
  params: SceneParams,
  w = DEFAULT_SCENE_WIDTH,
  h = DEFAULT_SCENE_HEIGHT,
): Uint8ClampedArray {
  return buildFrame(
    new LakesideScene(),
    createSimulation(),
    defaultRenderSettings(),
    params,
    w,
    h,
    t,
  );
}

function countDifferent(a: Uint8ClampedArray, b: Uint8ClampedArray): number {
  let n = 0;
  const len = Math.min(a.length, b.length);
  for (let i = 0; i < len; i++) {
    if (a[i] !== b[i]) n++;
  }
  return n + Math.abs(a.length - b.length);
}

describe("buildFrame", () => {
  it("is deterministic for the same inputs", () => {
    const params = { ...DEFAULT_SCENE_PARAMS };
    const a = frameAt(3.25, params);
    const b = frameAt(3.25, params);
    expect(a).toEqual(b);
  });

  it("differs between held summer and held winter", () => {
    const summer = frameAt(0, { ...DEFAULT_SCENE_PARAMS, seasonMode: 2 });
    const winter = frameAt(0, { ...DEFAULT_SCENE_PARAMS, seasonMode: 4 });
    expect(countDifferent(summer, winter)).toBeGreaterThan(summer.length / 20);
  });

  it("is fully opaque", () => {
    const frame = frameAt(5, { ...DEFAULT_SCENE_PARAMS });
    for (let i = 3; i < frame.length; i += 4) {
      expect(frame[i]).toBe(255);
    }
  });

  it("changes buffer length when the resolution changes", () => {
    const small = frameAt(0, { ...DEFAULT_SCENE_PARAMS }, 200, 248);
    const large = frameAt(0, { ...DEFAULT_SCENE_PARAMS });
    expect(small.length).toBe(200 * 248 * 4);
    expect(large.length).toBe(DEFAULT_SCENE_WIDTH * DEFAULT_SCENE_HEIGHT * 4);
  });

  it("changes with render settings", () => {
    const scene = new LakesideScene();
    const simulation = createSimulation();
    const params = { ...DEFAULT_SCENE_PARAMS, seasonMode: 2 };
    const base = buildFrame(
      scene,
      simulation,
      defaultRenderSettings(),
      params,
      DEFAULT_SCENE_WIDTH,
      DEFAULT_SCENE_HEIGHT,
      0,
    );
    const bright = buildFrame(
      scene,
      simulation,
      { ...defaultRenderSettings(), brightness: 0.5 },
      params,
      DEFAULT_SCENE_WIDTH,
      DEFAULT_SCENE_HEIGHT,
      0,
    );
    expect(countDifferent(base, bright)).toBeGreaterThan(0);
  });
});

describe("ffmpegCommand", () => {
  it("generates an exact ffmpeg sequence command with a scale filter", () => {
    const command = ffmpegCommand({ duration: 4, fps: 24, width: 720 }, "frame_%04d.png");
    expect(command).toBe(
      "ffmpeg -framerate 24 -i frame_%04d.png -vf scale=720:-2 -c:v libx264 -pix_fmt yuv420p dotmatrix.mp4",
    );
  });

  it("omits the scale filter when no width is given", () => {
    const command = ffmpegCommand({ duration: 2, fps: 12, width: 0 }, "frame_%04d.png");
    expect(command).toContain("-framerate 12 -i frame_%04d.png");
    expect(command).not.toContain("-vf");
  });
});

describe("recordWebM", () => {
  const mediaRecorderMissing = typeof MediaRecorder === "undefined";
  (mediaRecorderMissing ? it : it.skip)(
    "rejects clearly when MediaRecorder is absent",
    async () => {
      const canvas = {} as unknown as HTMLCanvasElement;
      await expect(
        recordWebM(canvas, { duration: 1, fps: 12, onFrame: () => undefined }),
      ).rejects.toThrow(/MediaRecorder is not available/);
    },
  );
});

/**
 * SceneWorker: off-main-thread scene painting.
 *
 * The scene painter and simulation import only DOM-free modules
 * (engine types, utils, scene geometry/materials), so this worker
 * imports them directly and paints real frames. Vite bundles workers
 * with `worker.format: "es"` (see vite.config.ts); create one with:
 *
 *   new Worker(new URL("./SceneWorker.ts", import.meta.url), { type: "module" })
 *
 * The engine does NOT depend on this worker: main-thread rendering is
 * the default path, and this worker is unused by the app today. It
 * exists so a future app revision can move painting off the main
 * thread without changing the scene or simulation code.
 *
 * Protocol: post a WorkerPaintRequest; the worker paints one frame
 * and posts back a WorkerPaintResponse, transferring the buffer.
 * If anything goes wrong inside the worker it posts { type: "error",
 * message } instead of a frame.
 */
import type { SceneParams } from "../engine/types";
import { LakesideScene } from "../scene/LakesideScene";
import { createSimulation } from "../simulation/index";

export interface WorkerPaintRequest {
  type: "paint";
  w: number;
  h: number;
  t: number;
  params: SceneParams;
}

export interface WorkerPaintResponse {
  type: "frame";
  buffer: ArrayBuffer;
  w: number;
  h: number;
  t: number;
}

export interface WorkerErrorResponse {
  type: "error";
  message: string;
}

export type WorkerResponse = WorkerPaintResponse | WorkerErrorResponse;

/** Minimal worker-global surface, so this file typechecks under the DOM lib without webworker types. */
interface WorkerScope {
  onmessage: ((event: MessageEvent<WorkerPaintRequest>) => void) | null;
  postMessage: (message: unknown, transfer?: Transferable[]) => void;
}

const scope = self as unknown as WorkerScope;
const scene = new LakesideScene();
const simulation = createSimulation();

scope.onmessage = (event: MessageEvent<WorkerPaintRequest>) => {
  const request = event.data;
  if (!request || request.type !== "paint") return;
  try {
    const { w, h, t, params } = request;
    const buffer = new Uint8ClampedArray(w * h * 4);
    const sim = simulation.update(t, params, w, h);
    scene.paint(buffer, w, h, t, params, sim);
    const response: WorkerPaintResponse = {
      type: "frame",
      buffer: buffer.buffer as ArrayBuffer,
      w,
      h,
      t,
    };
    scope.postMessage(response, [response.buffer]);
  } catch (error) {
    const response: WorkerErrorResponse = {
      type: "error",
      message: error instanceof Error ? error.message : String(error),
    };
    scope.postMessage(response);
  }
};

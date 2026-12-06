/**
 * Canvas 2D fallback renderer, used when WebGL2 is unavailable. Paints the
 * dot rasterizer output with putImageData on an offscreen canvas, then
 * scales it onto the display canvas without smoothing.
 */

import type { RenderSettings } from "../engine/types";
import { paintDotsToBuffer } from "./DotMask";

/** DOM-free helper: rasterize a scene buffer into RGBA dot-matrix bytes. */
export function renderDotsToImageData(
  scene: Uint8ClampedArray,
  w: number,
  h: number,
  settings: RenderSettings,
): { data: Uint8ClampedArray; width: number; height: number } {
  return { data: paintDotsToBuffer(scene, w, h, settings), width: w, height: h };
}

export class CanvasFallback {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private offscreen: HTMLCanvasElement;
  private offscreenCtx: CanvasRenderingContext2D;
  private dpr = 1;
  private disposed = false;

  constructor(canvas: HTMLCanvasElement) {
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("CanvasFallback: 2D context is not available");
    this.canvas = canvas;
    this.ctx = ctx;
    this.offscreen = document.createElement("canvas");
    const offscreenCtx = this.offscreen.getContext("2d");
    if (!offscreenCtx) throw new Error("CanvasFallback: offscreen 2D context is not available");
    this.offscreenCtx = offscreenCtx;
  }

  resize(w: number, h: number, dpr: number): void {
    this.dpr = Math.max(1, dpr || 1);
    this.canvas.width = Math.max(1, Math.round(w * this.dpr));
    this.canvas.height = Math.max(1, Math.round(h * this.dpr));
  }

  render(scene: Uint8ClampedArray, w: number, h: number, settings: RenderSettings): void {
    if (this.disposed) throw new Error("CanvasFallback: disposed");
    if (w <= 0 || h <= 0) return;
    const { data } = renderDotsToImageData(scene, w, h, settings);
    if (this.offscreen.width !== w || this.offscreen.height !== h) {
      this.offscreen.width = w;
      this.offscreen.height = h;
    }
    // Copy into a fresh ArrayBuffer-backed array: the ImageData
    // constructor's typing requires Uint8ClampedArray<ArrayBuffer>.
    const imageData = new ImageData(new Uint8ClampedArray(data), w, h);
    this.offscreenCtx.putImageData(imageData, 0, 0);
    this.ctx.imageSmoothingEnabled = false;
    this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    this.ctx.drawImage(this.offscreen, 0, 0, this.canvas.width, this.canvas.height);
  }

  dispose(): void {
    this.disposed = true;
    this.offscreen.width = 0;
    this.offscreen.height = 0;
  }
}

/**
 * WebGL2 renderer. Pipeline, in order:
 *   upload scene -> grade -> dither+palette -> dots (instanced, one draw
 *   call, blended over the background) -> haze blur (only when
 *   hazeRadius > 0, two separable passes) -> bloom (only when
 *   bloomIntensity > 0: extract, blur, combine) -> composite to screen.
 * Dots use fixed radius/opacity (no luminance mapping); dithering is
 * anchored on the dot grid cell, matching the CPU path. Haze, bloom,
 * glow and vignette share formulas/parameters with src/rendering/Post.ts,
 * which implements the same passes for the CPU path.
 *
 * When dithering is off and palette quantization is off, the dither/palette
 * pass is skipped and the graded texture feeds the dots pass directly,
 * which is identical to the identity pass. No texture is reallocated per
 * frame while the scene size is unchanged.
 */

import type { RenderSettings } from "../engine/types";
import { Framebuffer } from "./Framebuffer";
import { TextureManager } from "./TextureManager";
import { generateDotGrid } from "./DotMask";
import { paletteFromCss } from "./Palette";
import { FULLSCREEN_VERT } from "./shaders/fullscreen.vert";
import { GRADE_FRAG } from "./shaders/grade.frag";
import { DITHER_PALETTE_FRAG } from "./shaders/ditherPalette.frag";
import { DOTS_FRAG, DOTS_VERT } from "./shaders/dots.frag";
import { BLUR_FRAG } from "./shaders/blur.frag";
import { BLOOM_COMBINE_FRAG, BLOOM_EXTRACT_FRAG } from "./shaders/bloom.frag";
import { COMPOSITE_FRAG } from "./shaders/composite.frag";

interface ProgramSet {
  grade: WebGLProgram;
  ditherPalette: WebGLProgram;
  dots: WebGLProgram;
  blur: WebGLProgram;
  bloomExtract: WebGLProgram;
  bloomCombine: WebGLProgram;
  composite: WebGLProgram;
}

export class WebGLRenderer {
  readonly stats = { drawCalls: 0 };

  private canvas: HTMLCanvasElement;
  private gl: WebGL2RenderingContext;
  private textures: TextureManager;
  private programs: ProgramSet;
  private shaders: WebGLShader[] = [];
  private uniformCache = new WeakMap<WebGLProgram, Map<string, WebGLUniformLocation | null>>();

  private fullscreenVao: WebGLVertexArrayObject;
  private fullscreenBuffer: WebGLBuffer;

  private gradeFbo: Framebuffer | null = null;
  private ditherFbo: Framebuffer | null = null;
  private dotsFbo: Framebuffer | null = null;
  private blurA: Framebuffer | null = null;
  private blurB: Framebuffer | null = null;
  private bloomFbo: Framebuffer | null = null;
  private combineFbo: Framebuffer | null = null;

  private dotsVao: WebGLVertexArrayObject | null = null;
  private dotsQuadBuffer: WebGLBuffer | null = null;
  private dotsInstanceBuffer: WebGLBuffer | null = null;
  private dotsCacheKey = "";

  private cssWidth = 0;
  private cssHeight = 0;
  private dpr = 1;
  private outputWidth = 0;
  private outputHeight = 0;
  private disposed = false;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    const gl = canvas.getContext("webgl2", {
      alpha: false,
      antialias: false,
      depth: false,
      stencil: false,
      preserveDrawingBuffer: false,
    });
    if (!gl) throw new Error("WebGLRenderer: WebGL2 is not available");
    this.gl = gl;
    this.textures = new TextureManager(gl);
    this.programs = {
      grade: this.makeProgram(FULLSCREEN_VERT, GRADE_FRAG),
      ditherPalette: this.makeProgram(FULLSCREEN_VERT, DITHER_PALETTE_FRAG),
      dots: this.makeProgram(DOTS_VERT, DOTS_FRAG),
      blur: this.makeProgram(FULLSCREEN_VERT, BLUR_FRAG),
      bloomExtract: this.makeProgram(FULLSCREEN_VERT, BLOOM_EXTRACT_FRAG),
      bloomCombine: this.makeProgram(FULLSCREEN_VERT, BLOOM_COMBINE_FRAG),
      composite: this.makeProgram(FULLSCREEN_VERT, COMPOSITE_FRAG),
    };

    const vao = gl.createVertexArray();
    const buffer = gl.createBuffer();
    if (!vao || !buffer) throw new Error("WebGLRenderer: failed to create fullscreen geometry");
    this.fullscreenVao = vao;
    this.fullscreenBuffer = buffer;
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.bindVertexArray(null);
    gl.bindBuffer(gl.ARRAY_BUFFER, null);

    gl.disable(gl.BLEND);
    gl.disable(gl.DEPTH_TEST);
  }

  static isSupported(): boolean {
    try {
      if (typeof document === "undefined") return false;
      const canvas = document.createElement("canvas");
      return !!canvas.getContext("webgl2");
    } catch {
      return false;
    }
  }

  /** Set the canvas drawing-buffer size from CSS size and device pixel ratio. */
  resize(width: number, height: number, dpr: number): void {
    this.cssWidth = width;
    this.cssHeight = height;
    this.dpr = Math.max(1, dpr || 1);
    this.outputWidth = Math.max(1, Math.round(width * this.dpr));
    this.outputHeight = Math.max(1, Math.round(height * this.dpr));
    this.canvas.width = this.outputWidth;
    this.canvas.height = this.outputHeight;
    this.dotsCacheKey = "";
  }

  render(scene: Uint8ClampedArray, w: number, h: number, settings: RenderSettings): void {
    if (this.disposed) throw new Error("WebGLRenderer: disposed");
    if (w <= 0 || h <= 0) return;
    if (scene.length < w * h * 4) {
      throw new Error(`WebGLRenderer: scene buffer too small (${scene.length} < ${w * h * 4})`);
    }
    const gl = this.gl;
    this.stats.drawCalls = 0;
    gl.disable(gl.BLEND);
    gl.disable(gl.DEPTH_TEST);

    const bg = paletteFromCss([settings.background])[0] ?? [0, 0, 0];
    const bgVec: [number, number, number] = [bg[0], bg[1], bg[2]];

    // 1. Upload the scene (texture reused, reallocated only on size change).
    const sceneTex = this.textures.uploadRgba(scene, w, h);

    // 2. Grade pass (scene resolution).
    this.gradeFbo = this.ensureFbo(this.gradeFbo, w, h);
    this.gradeFbo.bind();
    gl.useProgram(this.programs.grade);
    this.bindTextureUnit(0, sceneTex);
    this.set1i(this.programs.grade, "u_scene", 0);
    this.set1f(this.programs.grade, "u_brightness", settings.brightness);
    this.set1f(this.programs.grade, "u_contrast", settings.contrast);
    this.set1f(this.programs.grade, "u_saturation", settings.saturation);
    this.drawFullscreen();
    const gradedTex = this.gradeFbo.texture;

    // 3. Dither + palette pass, or skip it (identity) when both are off.
    const useQuantize = settings.paletteQuantize && settings.paletteMode;
    const useDither = settings.ditherStrength > 0;
    let dotsInputTex: WebGLTexture = gradedTex;
    if (useDither || useQuantize) {
      this.ditherFbo = this.ensureFbo(this.ditherFbo, w, h);
      this.ditherFbo.bind();
      gl.useProgram(this.programs.ditherPalette);
      this.bindTextureUnit(0, gradedTex);
      this.set1i(this.programs.ditherPalette, "u_texture", 0);
      this.set2f(this.programs.ditherPalette, "u_resolution", w, h);
      this.set1f(this.programs.ditherPalette, "u_spacing", settings.spacing);
      this.set1f(this.programs.ditherPalette, "u_ditherStrength", settings.ditherStrength);
      this.set1i(this.programs.ditherPalette, "u_ditherSize", settings.ditherSize);
      this.set1f(this.programs.ditherPalette, "u_paletteQuantize", useQuantize ? 1 : 0);
      if (useQuantize) {
        const paletteTex = this.textures.uploadPalette(paletteFromCss(settings.palette));
        this.bindTextureUnit(1, paletteTex);
        this.set1i(this.programs.ditherPalette, "u_palette", 1);
        this.set1i(this.programs.ditherPalette, "u_paletteCount", settings.palette.length);
      } else {
        this.set1i(this.programs.ditherPalette, "u_paletteCount", 0);
      }
      this.drawFullscreen();
      dotsInputTex = this.ditherFbo.texture;
    }

    // 4. Dots pass (output resolution, instanced, one draw call).
    const outW = this.outputWidth || w;
    const outH = this.outputHeight || h;
    this.dotsFbo = this.ensureFbo(this.dotsFbo, outW, outH);
    this.dotsFbo.bind();
    gl.clearColor(bgVec[0], bgVec[1], bgVec[2], 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.useProgram(this.programs.dots);
    this.bindTextureUnit(0, dotsInputTex);
    this.set1i(this.programs.dots, "u_scene", 0);
    this.set2f(this.programs.dots, "u_resolution", outW, outH);
    this.set1f(this.programs.dots, "u_radius", settings.radius * this.dpr);
    this.set1f(this.programs.dots, "u_dotOpacity", settings.dotOpacity);
    this.set1f(this.programs.dots, "u_glow", settings.glow);
    this.set1f(this.programs.dots, "u_softEdge", settings.softEdge);
    const dotCount = this.ensureDotsGeometry(settings, outW, outH);
    if (this.dotsVao && dotCount > 0) {
      // Dots composite over the cleared background and over each
      // other, exactly as the CPU rasterizer blends sequentially.
      // Without blending, later quads would overwrite earlier dots
      // wherever their (larger) quad bounds overlap.
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      gl.bindVertexArray(this.dotsVao);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, dotCount);
      this.stats.drawCalls++;
      gl.bindVertexArray(null);
      gl.disable(gl.BLEND);
    }
    let finalTex: WebGLTexture = this.dotsFbo.texture;

    // 5. Haze: two separable blur passes, mixed back towards the dot image.
    if (settings.hazeRadius > 0 && settings.hazeStrength > 0) {
      this.blurA = this.ensureFbo(this.blurA, outW, outH);
      this.blurB = this.ensureFbo(this.blurB, outW, outH);
      this.runBlur(finalTex, this.blurA, settings.hazeRadius, 1 / outW, 0, finalTex, 0);
      this.runBlur(this.blurA.texture, this.blurB, settings.hazeRadius, 0, 1 / outH, finalTex, 1 - settings.hazeStrength);
      finalTex = this.blurB.texture;
    }

    // 6. Bloom: extract, blur, combine.
    if (settings.bloomIntensity > 0) {
      this.bloomFbo = this.ensureFbo(this.bloomFbo, outW, outH);
      this.bloomFbo.bind();
      gl.useProgram(this.programs.bloomExtract);
      this.bindTextureUnit(0, finalTex);
      this.set1i(this.programs.bloomExtract, "u_texture", 0);
      this.set1f(this.programs.bloomExtract, "u_threshold", settings.bloomThreshold);
      this.drawFullscreen();

      this.blurA = this.ensureFbo(this.blurA, outW, outH);
      this.blurB = this.ensureFbo(this.blurB, outW, outH);
      this.runBlur(this.bloomFbo.texture, this.blurA, 2, 1 / outW, 0, this.bloomFbo.texture, 0);
      this.runBlur(this.blurA.texture, this.blurB, 2, 0, 1 / outH, this.bloomFbo.texture, 0);

      this.combineFbo = this.ensureFbo(this.combineFbo, outW, outH);
      this.combineFbo.bind();
      gl.useProgram(this.programs.bloomCombine);
      this.bindTextureUnit(0, finalTex);
      this.bindTextureUnit(1, this.blurB.texture);
      this.set1i(this.programs.bloomCombine, "u_base", 0);
      this.set1i(this.programs.bloomCombine, "u_bloom", 1);
      this.set1f(this.programs.bloomCombine, "u_intensity", settings.bloomIntensity);
      this.drawFullscreen();
      finalTex = this.combineFbo.texture;
    }

    // 7. Composite to screen.
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.useProgram(this.programs.composite);
    this.bindTextureUnit(0, finalTex);
    this.set1i(this.programs.composite, "u_texture", 0);
    this.set1f(this.programs.composite, "u_vignette", settings.vignette);
    this.set1f(this.programs.composite, "u_aspect", this.canvas.height > 0 ? this.canvas.width / this.canvas.height : 1);
    this.set3f(this.programs.composite, "u_background", bgVec[0], bgVec[1], bgVec[2]);
    this.drawFullscreen();
    gl.bindTexture(gl.TEXTURE_2D, null);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    const gl = this.gl;
    for (const program of Object.values(this.programs)) gl.deleteProgram(program);
    for (const shader of this.shaders) gl.deleteShader(shader);
    gl.deleteVertexArray(this.fullscreenVao);
    gl.deleteBuffer(this.fullscreenBuffer);
    if (this.dotsVao) gl.deleteVertexArray(this.dotsVao);
    if (this.dotsQuadBuffer) gl.deleteBuffer(this.dotsQuadBuffer);
    if (this.dotsInstanceBuffer) gl.deleteBuffer(this.dotsInstanceBuffer);
    for (const fbo of [this.gradeFbo, this.ditherFbo, this.dotsFbo, this.blurA, this.blurB, this.bloomFbo, this.combineFbo]) {
      fbo?.dispose();
    }
    this.textures.dispose();
  }

  // -- helpers -------------------------------------------------------------

  private ensureFbo(existing: Framebuffer | null, w: number, h: number): Framebuffer {
    if (existing) {
      existing.resize(w, h);
      return existing;
    }
    return new Framebuffer(this.gl, w, h);
  }

  private runBlur(
    input: WebGLTexture,
    target: Framebuffer,
    radius: number,
    dirX: number,
    dirY: number,
    original: WebGLTexture,
    mixStrength: number,
  ): void {
    const gl = this.gl;
    target.bind();
    gl.useProgram(this.programs.blur);
    this.bindTextureUnit(0, input);
    this.bindTextureUnit(1, original);
    this.set1i(this.programs.blur, "u_texture", 0);
    this.set1i(this.programs.blur, "u_original", 1);
    this.set2f(this.programs.blur, "u_direction", dirX, dirY);
    this.set1f(this.programs.blur, "u_radius", radius);
    this.set1f(this.programs.blur, "u_mixStrength", mixStrength);
    this.drawFullscreen();
  }

  /** (Re)build the instanced dot geometry for the current output size and spacing. Returns the dot count. */
  private ensureDotsGeometry(settings: RenderSettings, outW: number, outH: number): number {
    const spacing = settings.spacing * this.dpr;
    const key = `${outW}x${outH}:${spacing}`;
    const grid = generateDotGrid({ ...settings, spacing }, outW, outH);
    if (key === this.dotsCacheKey && this.dotsVao && this.dotsInstanceBuffer) {
      return grid.count;
    }
    const gl = this.gl;
    if (this.dotsVao) gl.deleteVertexArray(this.dotsVao);
    if (this.dotsQuadBuffer) gl.deleteBuffer(this.dotsQuadBuffer);
    if (this.dotsInstanceBuffer) gl.deleteBuffer(this.dotsInstanceBuffer);

    const vao = gl.createVertexArray();
    const quad = gl.createBuffer();
    const instances = gl.createBuffer();
    if (!vao || !quad || !instances) throw new Error("WebGLRenderer: failed to create dot geometry");
    this.dotsVao = vao;
    this.dotsQuadBuffer = quad;
    this.dotsInstanceBuffer = instances;

    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, quad);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, instances);
    gl.bufferData(gl.ARRAY_BUFFER, grid.positions, gl.DYNAMIC_DRAW);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 0, 0);
    gl.vertexAttribDivisor(1, 1);
    gl.bindVertexArray(null);
    gl.bindBuffer(gl.ARRAY_BUFFER, null);
    this.dotsCacheKey = key;
    return grid.count;
  }

  private drawFullscreen(): void {
    const gl = this.gl;
    gl.bindVertexArray(this.fullscreenVao);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    this.stats.drawCalls++;
    gl.bindVertexArray(null);
  }

  private bindTextureUnit(unit: number, texture: WebGLTexture): void {
    const gl = this.gl;
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, texture);
  }

  private uniform(program: WebGLProgram, name: string): WebGLUniformLocation | null {
    let map = this.uniformCache.get(program);
    if (!map) {
      map = new Map();
      this.uniformCache.set(program, map);
    }
    if (!map.has(name)) map.set(name, this.gl.getUniformLocation(program, name));
    return map.get(name) ?? null;
  }

  private set1f(program: WebGLProgram, name: string, v: number): void {
    const loc = this.uniform(program, name);
    if (loc) this.gl.uniform1f(loc, v);
  }

  private set1i(program: WebGLProgram, name: string, v: number): void {
    const loc = this.uniform(program, name);
    if (loc) this.gl.uniform1i(loc, v);
  }

  private set2f(program: WebGLProgram, name: string, x: number, y: number): void {
    const loc = this.uniform(program, name);
    if (loc) this.gl.uniform2f(loc, x, y);
  }

  private set3f(program: WebGLProgram, name: string, x: number, y: number, z: number): void {
    const loc = this.uniform(program, name);
    if (loc) this.gl.uniform3f(loc, x, y, z);
  }

  private compile(type: number, source: string): WebGLShader {
    const gl = this.gl;
    const shader = gl.createShader(type);
    if (!shader) throw new Error("WebGLRenderer: failed to create shader");
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      const log = gl.getShaderInfoLog(shader) ?? "unknown error";
      gl.deleteShader(shader);
      throw new Error(`WebGLRenderer: shader compile failed: ${log}`);
    }
    this.shaders.push(shader);
    return shader;
  }

  private makeProgram(vertexSource: string, fragmentSource: string): WebGLProgram {
    const gl = this.gl;
    const vs = this.compile(gl.VERTEX_SHADER, vertexSource);
    const fs = this.compile(gl.FRAGMENT_SHADER, fragmentSource);
    const program = gl.createProgram();
    if (!program) throw new Error("WebGLRenderer: failed to create program");
    gl.attachShader(program, vs);
    gl.attachShader(program, fs);
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      const log = gl.getProgramInfoLog(program) ?? "unknown error";
      gl.deleteProgram(program);
      throw new Error(`WebGLRenderer: program link failed: ${log}`);
    }
    return program;
  }
}

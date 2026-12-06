/** Uploads RGBA scene data and palette textures to WebGL2, reusing textures. No DOM. */

import { paletteTextureData, type Palette } from "./Palette";

export class TextureManager {
  private gl: WebGL2RenderingContext;
  private sceneTexture: WebGLTexture | null = null;
  private sceneWidth = 0;
  private sceneHeight = 0;
  private paletteTexture: WebGLTexture | null = null;
  private disposed = false;

  constructor(gl: WebGL2RenderingContext) {
    this.gl = gl;
  }

  /**
   * Upload RGBA bytes, reusing one texture. Storage is reallocated only
   * when the size changes; same-size uploads use texSubImage2D.
   * The data is flipped vertically on upload so texture v=0 is the bottom
   * row of the image as displayed.
   */
  uploadRgba(data: Uint8ClampedArray, w: number, h: number): WebGLTexture {
    const gl = this.gl;
    let texture = this.sceneTexture;
    if (!texture) {
      const created = gl.createTexture();
      if (!created) throw new Error("TextureManager: failed to create scene texture");
      texture = created;
      this.sceneTexture = texture;
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    } else {
      gl.bindTexture(gl.TEXTURE_2D, texture);
    }
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 1);
    if (w !== this.sceneWidth || h !== this.sceneHeight) {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, data);
      this.sceneWidth = w;
      this.sceneHeight = h;
    } else {
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, data);
    }
    gl.bindTexture(gl.TEXTURE_2D, null);
    return texture;
  }

  /** Upload a palette as a 256x1 RGBA texture with NEAREST filtering. Reuses one texture. */
  uploadPalette(palette: Palette): WebGLTexture {
    const gl = this.gl;
    const data = paletteTextureData(palette, 256);
    let texture = this.paletteTexture;
    if (!texture) {
      const created = gl.createTexture();
      if (!created) throw new Error("TextureManager: failed to create palette texture");
      texture = created;
      this.paletteTexture = texture;
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 256, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, data);
    } else {
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 256, 1, gl.RGBA, gl.UNSIGNED_BYTE, data);
    }
    gl.bindTexture(gl.TEXTURE_2D, null);
    return texture;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    const gl = this.gl;
    if (this.sceneTexture) gl.deleteTexture(this.sceneTexture);
    if (this.paletteTexture) gl.deleteTexture(this.paletteTexture);
    this.sceneTexture = null;
    this.paletteTexture = null;
  }
}

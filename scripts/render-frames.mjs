/**
 * Offline renderer: paints held-season stills with the real scene,
 * simulation and CPU dot code, and writes PNGs with a minimal PNG
 * encoder written in this file (node:zlib deflate + in-script CRC32).
 * No browser, no DOM, no added dependencies.
 *
 * The TypeScript sources import each other without file extensions,
 * which Node's ESM loader cannot resolve on its own. This script
 * registers a small resolve hook (as a data: URL, so no extra file
 * is needed) that maps extensionless relative imports to their .ts
 * files; Node's built-in type stripping then handles the rest. If
 * that import fails, the script exits with a clear error and writes
 * nothing, rather than producing fake images.
 *
 * Usage:
 *   node scripts/render-frames.mjs [--out renders] [--width N] [--height N]
 *     [--times "t1,t2,..."] [--spacing N] [--radius N]
 *     [--dither-strength N] [--dither-size 2|4|8]
 *     [--palette-quantize[=true|false]] [--palette-mode[=true|false]]
 *     [--soft-edge N] [--haze-strength N] [--haze-radius N]
 *     [--bloom-intensity N] [--glow N] [--vignette N]
 *
 * Output: <out>/spring.png, summer.png, autumn.png, winter.png
 * (held seasons 1..4 at t = 0, default scene params and render settings).
 * With --times, also writes <out>/frame-t<T>.png for each listed loop
 * time, rendered with seasonMode 0 (auto cycle) at that time.
 * --width/--height default to the engine's default scene size;
 * --spacing/--radius and the calibration flags below override the
 * default render settings for every frame written, so later stages
 * can calibrate without editing defaults. Quantization needs both
 * --palette-quantize and --palette-mode (as in the engine). The PNG
 * encoder and the loader hook below are unchanged by these options.
 */
import { register } from "node:module";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { deflateSync } from "node:zlib";

const LOADER_CODE = `
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
export async function resolve(specifier, context, next) {
  try {
    return await next(specifier, context);
  } catch (error) {
    if (typeof specifier === "string" && specifier.startsWith(".") && !path.extname(specifier)) {
      const parentPath = fileURLToPath(context.parentURL);
      const candidate = path.resolve(path.dirname(parentPath), specifier + ".ts");
      if (existsSync(candidate)) {
        return { url: "file://" + candidate, shortCircuit: true };
      }
    }
    throw error;
  }
}
`;
register(`data:text/javascript,${encodeURIComponent(LOADER_CODE)}`, import.meta.url);

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, "ascii");
  data.copy(out, 8);
  const crcInput = Buffer.concat([Buffer.from(type, "ascii"), data]);
  out.writeUInt32BE(crc32(crcInput), 8 + data.length);
  return out;
}

/** Encode RGBA bytes as a PNG (colour type 6, filter 0 per row). */
function encodePng(rgba, width, height) {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // colour type RGBA
  ihdr[10] = 0; // compression
  ihdr[11] = 0; // filter
  ihdr[12] = 0; // interlace
  const rowBytes = width * 4;
  const raw = Buffer.alloc(height * (rowBytes + 1));
  for (let y = 0; y < height; y++) {
    raw[y * (rowBytes + 1)] = 0;
    Buffer.from(rgba.buffer, rgba.byteOffset + y * rowBytes, rowBytes).copy(
      raw,
      y * (rowBytes + 1) + 1,
    );
  }
  const idat = deflateSync(raw, { level: 6 });
  return Buffer.concat([
    signature,
    chunk("IHDR", ihdr),
    chunk("IDAT", idat),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

function parseArgs(argv) {
  const args = {
    out: "renders",
    width: undefined,
    height: undefined,
    times: [],
    spacing: undefined,
    radius: undefined,
    ditherStrength: undefined,
    ditherSize: undefined,
    paletteQuantize: undefined,
    paletteMode: undefined,
    softEdge: undefined,
    hazeStrength: undefined,
    hazeRadius: undefined,
    bloomIntensity: undefined,
    glow: undefined,
    vignette: undefined,
  };
  // Boolean flag: `--flag`, `--flag=true|false`, or `--flag true|false`.
  const takeBool = (i, flag) => {
    const arg = argv[i];
    const eq = arg.indexOf("=");
    if (eq >= 0) {
      const v = arg.slice(eq + 1);
      if (v === "true") return { value: true, consumed: 0 };
      if (v === "false") return { value: false, consumed: 0 };
      throw new Error(`${flag} must be true or false, got "${v}"`);
    }
    const nxt = argv[i + 1];
    if (nxt === "true" || nxt === "false") return { value: nxt === "true", consumed: 1 };
    return { value: true, consumed: 0 };
  };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--out" && argv[i + 1]) args.out = argv[++i];
    else if (argv[i] === "--width" && argv[i + 1]) args.width = Number(argv[++i]);
    else if (argv[i] === "--height" && argv[i + 1]) args.height = Number(argv[++i]);
    else if (argv[i] === "--spacing" && argv[i + 1]) args.spacing = Number(argv[++i]);
    else if (argv[i] === "--radius" && argv[i + 1]) args.radius = Number(argv[++i]);
    else if (argv[i] === "--dither-strength" && argv[i + 1]) args.ditherStrength = Number(argv[++i]);
    else if (argv[i] === "--dither-size" && argv[i + 1]) args.ditherSize = Number(argv[++i]);
    else if (argv[i] === "--soft-edge" && argv[i + 1]) args.softEdge = Number(argv[++i]);
    else if (argv[i] === "--haze-strength" && argv[i + 1]) args.hazeStrength = Number(argv[++i]);
    else if (argv[i] === "--haze-radius" && argv[i + 1]) args.hazeRadius = Number(argv[++i]);
    else if (argv[i] === "--bloom-intensity" && argv[i + 1]) args.bloomIntensity = Number(argv[++i]);
    else if (argv[i] === "--glow" && argv[i + 1]) args.glow = Number(argv[++i]);
    else if (argv[i] === "--vignette" && argv[i + 1]) args.vignette = Number(argv[++i]);
    else if (argv[i] === "--palette-quantize" || argv[i].startsWith("--palette-quantize=")) {
      const r = takeBool(i, "--palette-quantize");
      args.paletteQuantize = r.value;
      i += r.consumed;
    } else if (argv[i] === "--palette-mode" || argv[i].startsWith("--palette-mode=")) {
      const r = takeBool(i, "--palette-mode");
      args.paletteMode = r.value;
      i += r.consumed;
    } else if (argv[i] === "--times" && argv[i + 1]) {
      args.times = argv[++i]
        .split(",")
        .map((s) => s.trim())
        .filter((s) => s.length > 0)
        .map((s) => ({ token: s, t: Number(s) }));
    } else if (argv[i] === "--help" || argv[i] === "-h") {
      console.log(
        'Usage: node scripts/render-frames.mjs [--out renders] [--width N] [--height N] [--times "t1,t2,..."] [--spacing N] [--radius N] [--dither-strength N] [--dither-size 2|4|8] [--palette-quantize[=true|false]] [--palette-mode[=true|false]] [--soft-edge N] [--haze-strength N] [--haze-radius N] [--bloom-intensity N] [--glow N] [--vignette N]',
      );
      process.exit(0);
    }
  }
  if (args.width !== undefined && (!Number.isFinite(args.width) || args.width <= 0)) throw new Error("--width must be a positive number");
  if (args.height !== undefined && (!Number.isFinite(args.height) || args.height <= 0)) throw new Error("--height must be a positive number");
  if (args.spacing !== undefined && (!Number.isFinite(args.spacing) || args.spacing <= 0)) throw new Error("--spacing must be a positive number");
  if (args.radius !== undefined && (!Number.isFinite(args.radius) || args.radius < 0)) throw new Error("--radius must be a non-negative number");
  const unit = (name, v) => {
    if (v !== undefined && (!Number.isFinite(v) || v < 0 || v > 1)) throw new Error(`${name} must be between 0 and 1`);
  };
  unit("--dither-strength", args.ditherStrength);
  unit("--soft-edge", args.softEdge);
  unit("--haze-strength", args.hazeStrength);
  unit("--bloom-intensity", args.bloomIntensity);
  unit("--glow", args.glow);
  unit("--vignette", args.vignette);
  if (args.ditherSize !== undefined && ![2, 4, 8].includes(args.ditherSize)) throw new Error("--dither-size must be 2, 4, or 8");
  if (args.hazeRadius !== undefined && (!Number.isFinite(args.hazeRadius) || args.hazeRadius < 0)) throw new Error("--haze-radius must be a non-negative number");
  for (const entry of args.times) {
    if (!Number.isFinite(entry.t) || entry.t < 0) throw new Error(`--times entries must be non-negative numbers, got "${entry.token}"`);
  }
  return args;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  let sceneModule;
  let simulationModule;
  let dotModule;
  let configModule;
  try {
    const root = path.dirname(fileURLToPath(import.meta.url));
    const projectRoot = path.resolve(root, "..");
    sceneModule = await import(path.join(projectRoot, "src", "scene", "LakesideScene.ts"));
    simulationModule = await import(path.join(projectRoot, "src", "simulation", "index.ts"));
    dotModule = await import(path.join(projectRoot, "src", "rendering", "DotMask.ts"));
    configModule = await import(path.join(projectRoot, "src", "engine", "config.ts"));
  } catch (error) {
    console.error(
      "render-frames: failed to import the TypeScript scene/simulation/dot sources " +
        "(this Node build cannot load them with type stripping + the extensionless-import hook):",
    );
    console.error(error instanceof Error ? error.message : String(error));
    console.error("No images were written.");
    process.exit(1);
  }

  const { LakesideScene } = sceneModule;
  const { createSimulation } = simulationModule;
  const { paintDotsToBuffer } = dotModule;
  const { DEFAULT_SCENE_PARAMS, DEFAULT_SCENE_WIDTH, DEFAULT_SCENE_HEIGHT, defaultRenderSettings } = configModule;

  const seasons = [
    { name: "spring", mode: 1 },
    { name: "summer", mode: 2 },
    { name: "autumn", mode: 3 },
    { name: "winter", mode: 4 },
  ];
  const width = Math.floor(args.width ?? DEFAULT_SCENE_WIDTH);
  const height = Math.floor(args.height ?? DEFAULT_SCENE_HEIGHT);
  const outDir = path.resolve(args.out);
  mkdirSync(outDir, { recursive: true });

  const makeSettings = () => {
    const settings = defaultRenderSettings();
    if (args.spacing !== undefined) settings.spacing = args.spacing;
    if (args.radius !== undefined) {
      settings.radius = args.radius;
      settings.minRadius = args.radius;
    }
    if (args.ditherStrength !== undefined) settings.ditherStrength = args.ditherStrength;
    if (args.ditherSize !== undefined) settings.ditherSize = args.ditherSize;
    if (args.paletteQuantize !== undefined) settings.paletteQuantize = args.paletteQuantize;
    if (args.paletteMode !== undefined) settings.paletteMode = args.paletteMode;
    if (args.softEdge !== undefined) settings.softEdge = args.softEdge;
    if (args.hazeStrength !== undefined) settings.hazeStrength = args.hazeStrength;
    if (args.hazeRadius !== undefined) settings.hazeRadius = args.hazeRadius;
    if (args.bloomIntensity !== undefined) settings.bloomIntensity = args.bloomIntensity;
    if (args.glow !== undefined) settings.glow = args.glow;
    if (args.vignette !== undefined) settings.vignette = args.vignette;
    return settings;
  };

  const renderOne = (name, params, t) => {
    const scene = new LakesideScene();
    const simulation = createSimulation();
    const settings = makeSettings();
    const sceneBuffer = new Uint8ClampedArray(width * height * 4);
    const sim = simulation.update(t, params, width, height);
    scene.paint(sceneBuffer, width, height, t, params, sim);
    const dots = paintDotsToBuffer(sceneBuffer, width, height, settings);
    const png = encodePng(dots, width, height);
    const outPath = path.join(outDir, `${name}.png`);
    writeFileSync(outPath, png);
    console.log(`${name}.png  ${width}x${height}  ${png.length} bytes  -> ${outPath}`);
    scene.dispose();
  };

  for (const season of seasons) {
    renderOne(season.name, { ...DEFAULT_SCENE_PARAMS, seasonMode: season.mode }, 0);
  }

  // Auto-cycle frames at the requested loop times (seasonMode 0).
  for (const entry of args.times) {
    renderOne(`frame-t${entry.token}`, { ...DEFAULT_SCENE_PARAMS, seasonMode: 0 }, entry.t);
  }
}

main().catch((error) => {
  console.error("render-frames: failed:", error instanceof Error ? error.message : String(error));
  process.exit(1);
});

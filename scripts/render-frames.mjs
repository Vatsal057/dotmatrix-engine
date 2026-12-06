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
 *   node scripts/render-frames.mjs [--out renders] [--width 288] [--height 332]
 *
 * Output: <out>/spring.png, summer.png, autumn.png, winter.png
 * (held seasons 1..4 at t = 0, default scene params and render settings).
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
  const args = { out: "renders", width: 288, height: 332 };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--out" && argv[i + 1]) args.out = argv[++i];
    else if (argv[i] === "--width" && argv[i + 1]) args.width = Number(argv[++i]);
    else if (argv[i] === "--height" && argv[i + 1]) args.height = Number(argv[++i]);
    else if (argv[i] === "--help" || argv[i] === "-h") {
      console.log("Usage: node scripts/render-frames.mjs [--out renders] [--width 288] [--height 332]");
      process.exit(0);
    }
  }
  if (!Number.isFinite(args.width) || args.width <= 0) throw new Error("--width must be a positive number");
  if (!Number.isFinite(args.height) || args.height <= 0) throw new Error("--height must be a positive number");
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
  const { DEFAULT_SCENE_PARAMS, defaultRenderSettings } = configModule;

  const seasons = [
    { name: "spring", mode: 1 },
    { name: "summer", mode: 2 },
    { name: "autumn", mode: 3 },
    { name: "winter", mode: 4 },
  ];
  const { width, height } = args;
  const outDir = path.resolve(args.out);
  mkdirSync(outDir, { recursive: true });

  for (const season of seasons) {
    const scene = new LakesideScene();
    const simulation = createSimulation();
    const params = { ...DEFAULT_SCENE_PARAMS, seasonMode: season.mode };
    const settings = defaultRenderSettings();
    const sceneBuffer = new Uint8ClampedArray(width * height * 4);
    const sim = simulation.update(0, params, width, height);
    scene.paint(sceneBuffer, width, height, 0, params, sim);
    const dots = paintDotsToBuffer(sceneBuffer, width, height, settings);
    const png = encodePng(dots, width, height);
    const outPath = path.join(outDir, `${season.name}.png`);
    writeFileSync(outPath, png);
    console.log(`${season.name}.png  ${width}x${height}  ${png.length} bytes  -> ${outPath}`);
    scene.dispose();
  }
}

main().catch((error) => {
  console.error("render-frames: failed:", error instanceof Error ? error.message : String(error));
  process.exit(1);
});

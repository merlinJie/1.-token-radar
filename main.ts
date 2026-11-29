// Token Radar entrypoint (Node 22+, standard library only, deterministic, zero network).
// Reads /input/snapshot.json (or --input <path> / local kit fallback), scores pre-token protocols
// via Empirical Bayes peer multiples + OLS size elasticity, writes /output/board.json (150 rows),
// writes /output/data.js (raw snapshot for live browser calibration + LOO), copies dashboard/ and
// screenshots/ to /output, and writes /output/dossier.json via vendor/makefun-board.ts.

import {
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { boardIssue, buildBoard, parseSnapshot, snapshotDataScript } from './lib/model.ts';
import { buildDossier, DossierError, type DossierCaps } from './vendor/makefun-board.ts';

const ROOT_DIR = fileURLToPath(new URL('.', import.meta.url));

const TEXT_MAX_BYTES = 65_536;
const DOSSIER_GATE_MAX_BYTES = 1_572_864;
const SCREENSHOT_MIN_SHORT = 800;
const SCREENSHOT_MAX_LONG = 1440;

const DOSSIER_CAPS: DossierCaps = {
  text_max_bytes: TEXT_MAX_BYTES,
  max_files: 400,
  max_total_bytes: 4 * 1024 * 1024,
  max_image_bytes: 512 * 1024,
};

function resolveCliPaths(argv: string[]): { inputFile: string; outputDir: string } {
  let inputArg: string | null = null;
  let outputDir = process.env.MAKEFUN_OUTPUT_DIR || '/output';

  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (token === '--input' && argv[i + 1]) {
      inputArg = argv[++i]!;
    } else if (token === '--output' && argv[i + 1]) {
      outputDir = argv[++i]!;
    }
  }

  let inputFile: string;
  if (inputArg !== null) {
    inputFile = existsSync(inputArg) && statSync(inputArg).isDirectory() ? join(inputArg, 'snapshot.json') : inputArg;
  } else if (existsSync('/input/snapshot.json')) {
    inputFile = '/input/snapshot.json';
  } else {
    const siblingKitSnap = join(ROOT_DIR, '..', 'token-radar-01-kit', 'input', 'snapshot.json');
    inputFile = existsSync(siblingKitSnap) ? siblingKitSnap : '/input/snapshot.json';
  }

  return { inputFile, outputDir };
}

function copyDirectoryDeterministic(srcDir: string, dstDir: string): void {
  mkdirSync(dstDir, { recursive: true });
  const entries = readdirSync(srcDir, { withFileTypes: true })
    .filter((e) => !e.name.startsWith('.'))
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));

  for (const entry of entries) {
    const srcPath = join(srcDir, entry.name);
    const dstPath = join(dstDir, entry.name);
    const stat = lstatSync(srcPath);
    if (stat.isSymbolicLink()) {
      throw new Error(`Refusing symlink in packaged tree: ${srcPath}`);
    }
    if (stat.isDirectory()) {
      copyDirectoryDeterministic(srcPath, dstPath);
    } else if (stat.isFile()) {
      copyFileSync(srcPath, dstPath);
    }
  }
}

function readImageDimensions(bytes: Uint8Array): { width: number; height: number } | null {
  const u16 = (at: number): number => (bytes[at]! << 8) | bytes[at + 1]!;
  const u32 = (at: number): number =>
    ((bytes[at]! << 24) | (bytes[at + 1]! << 16) | (bytes[at + 2]! << 8) | bytes[at + 3]!) >>> 0;
  const pngSig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (
    bytes.length >= 24 &&
    pngSig.every((v, idx) => bytes[idx] === v) &&
    String.fromCharCode(...bytes.subarray(12, 16)) === 'IHDR'
  ) {
    return { width: u32(16), height: u32(20) };
  }
  if (bytes.length < 3 || bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes[2] !== 0xff) return null;
  let offset = 2;
  while (offset + 9 <= bytes.length && bytes[offset] === 0xff) {
    const marker = bytes[offset + 1]!;
    if (marker === 0xff) offset += 1;
    else if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) offset += 2;
    else if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      return { width: u16(offset + 7), height: u16(offset + 5) };
    } else if (marker === 0xd9 || marker === 0xda) return null;
    else offset += 2 + u16(offset + 2);
  }
  return null;
}

function verifyScorerLimits(outputDir: string): void {
  const dossierPath = join(outputDir, 'dossier.json');
  const dossierSize = statSync(dossierPath).size;
  if (dossierSize > DOSSIER_GATE_MAX_BYTES) {
    throw new Error(`dossier.json is ${dossierSize} bytes, exceeding gate max ${DOSSIER_GATE_MAX_BYTES}`);
  }
  const shotsDir = join(outputDir, 'screenshots');
  const shotFiles = readdirSync(shotsDir, { withFileTypes: true })
    .filter((e) => e.isFile() && !e.name.startsWith('.'))
    .map((e) => e.name)
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));

  if (shotFiles.length < 3 || shotFiles.length > 4) {
    throw new Error(`screenshots/ holds ${shotFiles.length} images (gate requires 3..4)`);
  }

  for (const name of shotFiles) {
    const dims = readImageDimensions(readFileSync(join(shotsDir, name)));
    if (!dims) {
      throw new Error(`screenshots/${name} has unreadable PNG/JPEG dimensions`);
    }
    const longSide = Math.max(dims.width, dims.height);
    const shortSide = Math.min(dims.width, dims.height);
    if (longSide > SCREENSHOT_MAX_LONG || shortSide < SCREENSHOT_MIN_SHORT) {
      throw new Error(
        `screenshots/${name} is ${dims.width}x${dims.height}px (requires long<=${SCREENSHOT_MAX_LONG}, short>=${SCREENSHOT_MIN_SHORT})`,
      );
    }
  }
}

function main(): void {
  const { inputFile, outputDir } = resolveCliPaths(process.argv.slice(2));
  if (!existsSync(inputFile)) {
    throw new Error(`Snapshot file not found at ${inputFile}`);
  }

  const snapshot = parseSnapshot(readFileSync(inputFile, 'utf8'));
  const { board, calibration } = buildBoard(snapshot);

  const issue = boardIssue(board, snapshot);
  if (issue !== null) {
    throw new Error(`Board validation failed: ${issue}`);
  }

  mkdirSync(outputDir, { recursive: true });

  const boardPayload = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model: {
      kind: 'empirical_bayes_peer_multiple_v1',
      prior_k1: calibration.priorStrengthK1,
      prior_k2: calibration.priorStrengthK2,
      live_peer_sample_n: calibration.sampleSize,
      global_multiple: Number(calibration.globalMultiple.toFixed(6)),
      ols_beta: Number(calibration.beta.toFixed(6)),
      beta_fallback: calibration.betaFallback,
      market_median_change_7d: Number(calibration.gMarket.toFixed(4)),
    },
    rows: board,
  };

  writeFileSync(join(outputDir, 'board.json'), JSON.stringify(boardPayload, null, 2) + '\x0a');
  writeFileSync(join(outputDir, 'data.js'), snapshotDataScript(snapshot));

  const dashboardSrc = join(ROOT_DIR, 'dashboard');
  const screenshotsSrc = join(ROOT_DIR, 'screenshots');
  if (!existsSync(dashboardSrc)) throw new Error(`Missing directory: ${dashboardSrc}`);
  if (!existsSync(screenshotsSrc)) throw new Error(`Missing directory: ${screenshotsSrc}`);

  copyDirectoryDeterministic(dashboardSrc, join(outputDir, 'dashboard'));
  copyDirectoryDeterministic(screenshotsSrc, join(outputDir, 'screenshots'));

  let dossierBytes: Uint8Array;
  try {
    dossierBytes = buildDossier(outputDir, DOSSIER_CAPS);
  } catch (err) {
    if (err instanceof DossierError) {
      throw new Error(`buildDossier refused output: ${err.message}`);
    }
    throw err;
  }

  writeFileSync(join(outputDir, 'dossier.json'), dossierBytes);
  verifyScorerLimits(outputDir);
}

main();

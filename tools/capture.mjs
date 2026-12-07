// Screenshot capture for PULSEDECK: renders out/dashboard in headless Chromium at 1440x900,
// converts each frame to JPEG with ffmpeg, and reports sizes. Deterministic: the page reads
// only data.js, and each shot is staged by its ?shot= parameter.
//
//   node tools/capture.mjs
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const outDir = join(root, 'out');
const shotsDir = join(root, 'screenshots');
const tmpDir = join(root, 'tools', '.tmp');
mkdirSync(shotsDir, { recursive: true });
mkdirSync(tmpDir, { recursive: true });

const CHROME = process.env.CHROME_BIN ?? `${process.env.HOME}/.cache/ms-playwright/chromium_headless_shell-1255/chrome-headless-shell-linux64/chrome-headless-shell`;
if (!existsSync(join(outDir, 'dashboard', 'index.html'))) {
  process.stderr.write('capture: out/dashboard missing — run main.ts first\n');
  process.exit(1);
}

const SHOTS = [
  { name: '1-board.jpg', query: '' },
  { name: '2-detail.jpg', query: '?shot=detail' },
  { name: '3-filtered.jpg', query: '?shot=filtered' },
];

for (const shot of SHOTS) {
  const png = join(tmpDir, shot.name.replace('.jpg', '.png'));
  const url = `file://${join(outDir, 'dashboard', 'index.html')}${shot.query}`;
  execFileSync(CHROME, [
    '--no-sandbox', '--disable-gpu', '--hide-scrollbars',
    '--force-device-scale-factor=1', '--window-size=1440,900',
    '--virtual-time-budget=9000', `--screenshot=${png}`, url,
  ], { stdio: 'pipe' });
  // Find a JPEG quality whose file lands in the 200-400 KB band the dossier budget wants.
  let chosen = null;
  for (const q of [3, 4, 5, 6, 7, 8]) {
    const jpg = join(shotsDir, shot.name);
    execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', png, '-q:v', String(q), jpg]);
    const size = statSync(jpg).size;
    if (size <= 400_000) { chosen = { q, size }; break; }
    chosen = { q, size };
  }
  process.stdout.write(`capture: ${shot.name} q=${chosen.q} ${chosen.size} bytes\n`);
}

// Local gate check for the token-radar entry. Run from the repo root after main.ts:
//   node tools/verify.mjs out <path to snapshot.json>
// Exits 1 on the first failed check, printing what failed and its fix.
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { buildDossier } from '../vendor/makefun-board.ts';

const [outDir, snapPath] = process.argv.slice(2);
if (!outDir || !snapPath) {
  console.error('usage: node tools/verify.mjs <out-dir> <snapshot.json>');
  process.exit(2);
}
let fails = 0;
function check(name, ok, detail) {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`);
  if (!ok) fails++;
}

const snap = JSON.parse(readFileSync(snapPath, 'utf8'));
const snapSlugs = new Set(snap.protocols.map((p) => p.slug));
const board = JSON.parse(readFileSync(join(outDir, 'board.json'), 'utf8'));
const rows = board.rows ?? board;

// --- dashboard files ---
const dashDir = join(outDir, 'dashboard');
const dashFiles = readdirSync(dashDir).filter((f) => statSync(join(dashDir, f)).isFile());
check('dashboard_files: index.html + css + js present',
  dashFiles.includes('index.html') && dashFiles.some((f) => f.endsWith('.css')) && dashFiles.some((f) => f.endsWith('.js')),
  dashFiles.join(', '));
const dashBytes = dashFiles.reduce((n, f) => n + statSync(join(dashDir, f)).size, 0);
check('dashboard_files: source under 64 KiB', dashBytes <= 65536, `${dashBytes} bytes`);
const noNet = dashFiles.every((f) => {
  const t = readFileSync(join(dashDir, f), 'utf8');
  return !t.includes('http://') && !t.includes('https://');
});
check('dashboard_files: no http/https in source', noNet, 'an address would refuse the page');

// --- board file ---
check('board_file: 100..4000 rows', rows.length >= 100 && rows.length <= 4000, `${rows.length} rows`);
check('board_file: under 8 MiB', statSync(join(outDir, 'board.json')).size <= 8 * 1024 * 1024, '');
const badSlug = rows.find((r) => !snapSlugs.has(r.slug));
check('board_file: every slug is a snapshot protocol', !badSlug, badSlug ? badSlug.slug : '');
check('board_file: names non-empty', rows.every((r) => typeof r.name === 'string' && r.name.length > 0), '');
check('board_file: implied values positive whole numbers',
  rows.every((r) => Number.isSafeInteger(r.implied_value_usd) && r.implied_value_usd > 0), '');
check('board_file: values not all equal', new Set(rows.map((r) => r.implied_value_usd)).size > 1, '');

// --- sorted by value ---
const ranks = rows.map((r) => r.rank).sort((a, b) => a - b);
check('sorted_by_value: ranks exactly 1..N', ranks.every((v, i) => v === i + 1), '');
const byRank = [...rows].sort((a, b) => a.rank - b.rank);
check('sorted_by_value: implied value does not rise with rank',
  byRank.every((r, i) => i === 0 || r.implied_value_usd <= byRank[i - 1].implied_value_usd), '');

// --- coverage ---
const have = new Set(rows.map((r) => r.slug));
const missing = snap.watchlist.filter((s) => !have.has(s));
check('coverage: all 40 watchlist slugs', missing.length === 0, missing.slice(0, 5).join(', '));

// --- farm steps ---
const badSteps = rows.find((r) => !Array.isArray(r.farm_steps) || r.farm_steps.length < 3 || r.farm_steps.length > 12 ||
  r.farm_steps.some((s) => typeof s !== 'string' || s.trim().length < 20 || s.trim().length > 600));
check('farm_steps: 3..12 steps of 20..600 chars each', !badSteps, badSteps ? badSteps.slug : '');

// --- screenshots ---
const shotDir = join(outDir, 'screenshots');
const shots = readdirSync(shotDir).filter((f) => !f.startsWith('.'));
check('screenshots: 3 images', shots.length === 3, shots.join(', '));
function pngSize(b) { return { w: b.readUInt32BE(16), h: b.readUInt32BE(20) }; }
function jpgSize(b) {
  let i = 2;
  while (i < b.length) {
    if (b[i] !== 0xff) break;
    const m = b[i + 1];
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) {
      return { h: b.readUInt16BE(i + 5), w: b.readUInt16BE(i + 7) };
    }
    i += 2 + b.readUInt16BE(i + 2);
  }
  return null;
}
for (const name of shots) {
  const b = readFileSync(join(shotDir, name));
  const isPng = b[0] === 0x89 && b[1] === 0x50;
  const isJpg = b[0] === 0xff && b[1] === 0xd8;
  const size = isPng ? pngSize(b) : isJpg ? jpgSize(b) : null;
  const long = size ? Math.max(size.w, size.h) : 0;
  const short = size ? Math.min(size.w, size.h) : 0;
  check(`screenshots: ${name} whole ${isPng ? 'PNG' : isJpg ? 'JPEG' : 'unknown'} ≤512 KiB, ${long}x${short}`,
    (isPng || isJpg) && b.length <= 524288 && long <= 1440 && short >= 800,
    `${b.length} bytes${size ? `, ${size.w}x${size.h}` : ''}`);
}

// --- dossier ---
const dossier = readFileSync(join(outDir, 'dossier.json'));
check('dossier: under 1.5 MiB', dossier.length <= 1572864, `${dossier.length} bytes`);
const rebuilt = Buffer.from(buildDossier(outDir, { text_max_bytes: 65536, screenshots: { max: 4, max_bytes: 524288 }, dashboard: { max_files: 400, max_bytes: 4194304 } }));
check('dossier_matches: dossier.json is what buildDossier writes', rebuilt.equals(dossier), `${rebuilt.length} vs ${dossier.length} bytes`);

// --- data.js agrees with board.json ---
const dataText = readFileSync(join(outDir, 'data.js'), 'utf8');
const radar = JSON.parse(dataText.replace(/^window\.RADAR=/, '').replace(/;\s*$/, ''));
check('data.js: same rows as board.json',
  radar.rows.length === rows.length && radar.rows.every((d, i) => d.slug === byRank[i].slug && d.implied_value_usd === byRank[i].implied_value_usd),
  `${radar.rows.length} rows`);

console.log(fails === 0 ? 'ALL CHECKS PASSED' : `${fails} CHECK(S) FAILED`);
process.exit(fails === 0 ? 0 : 1);

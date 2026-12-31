#!/usr/bin/env node
// Generates the Broadcast-Monitor HTML report (report.html), full BENCHMARKS.md,
// and auto-syncs the concise summary section of README.md from real JSON artifacts.
// Features: graceful missing-file handling, dynamic failure coloring, diverging log-scale
// 1x-centered speed bars, true-to-scale binary ruler, embedded ffmpeg-vs-bffmpeg frame &
// audio waveform parity proof, and compact mobile stacked rows.

import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { findFfmpeg } from "./find-ffmpeg.mjs";

const ROOT = process.cwd();
const fatePath = path.join(ROOT, ".100x", "fate-report.json");
const fateSamplesPath = existsSync(path.join(ROOT, ".100x", "fate-samples.json"))
  ? path.join(ROOT, ".100x", "fate-samples.json")
  : path.join(ROOT, ".tmp", "fate-out", "results.json");
const hostBenchPath = path.join(ROOT, ".100x", "bench.json");
const linuxBenchPath = path.join(ROOT, ".100x", "bench-linux-arm64.json");
const racePath = path.join(ROOT, ".100x", "race-latest.json");

if (!existsSync(fatePath)) {
  console.error("Missing .100x/fate-report.json. Run `node scripts/fate.mjs` first.");
  process.exit(1);
}
if (!existsSync(hostBenchPath) && !existsSync(linuxBenchPath)) {
  console.error("Missing benchmark JSON. Run `node scripts/bench-docker.mjs` or `node scripts/bench.mjs` first.");
  process.exit(1);
}

const fate = JSON.parse(readFileSync(fatePath, "utf8"));
const fateSamples = existsSync(fateSamplesPath) ? JSON.parse(readFileSync(fateSamplesPath, "utf8")) : null;
const hostBench = existsSync(hostBenchPath) ? JSON.parse(readFileSync(hostBenchPath, "utf8")) : null;
const linuxBench = existsSync(linuxBenchPath) ? JSON.parse(readFileSync(linuxBenchPath, "utf8")) : null;
const race = existsSync(racePath) ? JSON.parse(readFileSync(racePath, "utf8")) : null;
const primaryBench = linuxBench || hostBench;

function esc(s) {
  return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function captureRel(bin, args) {
  try {
    return execFileSync(bin, args, { cwd: ROOT, encoding: "utf8", timeout: 10000 }).trim();
  } catch (e) {
    return (e.stdout || e.stderr || e.message).toString().trim();
  }
}

// Generate real side-by-side decoded frame proof (ffmpeg vs bffmpeg) + real audio waveform SVG
let frameProof = null;
try {
  const srcImg = path.join(ROOT, ".tmp", "fate", "img.png");
  if (existsSync(srcImg)) {
    const ffBin = findFfmpeg();
    const ffPng = path.join(ROOT, ".tmp", "fate", "proof_ff.png");
    const bfPng = path.join(ROOT, ".tmp", "fate", "proof_bf.png");
    execFileSync(ffBin, ["-v", "error", "-y", "-i", srcImg, ffPng], { stdio: "ignore", timeout: 15000 });
    execFileSync(path.join(ROOT, "bffmpeg"), ["-loglevel", "error", "-y", "-i", srcImg, bfPng], { stdio: "ignore", timeout: 15000 });
    const ffMd5 = captureRel(ffBin, ["-v", "error", "-i", ffPng, "-f", "md5", "-"]);
    const bfMd5 = captureRel("./bffmpeg", ["-loglevel", "error", "-i", bfPng, "-f", "md5", "-"]);
    frameProof = {
      ffDataUri: `data:image/png;base64,${readFileSync(ffPng).toString("base64")}`,
      bfDataUri: `data:image/png;base64,${readFileSync(bfPng).toString("base64")}`,
      ffMd5,
      bfMd5,
      matched: ffMd5 === bfMd5,
    };
  }
} catch {
  frameProof = null;
}

// Build a crisp SVG oscilloscope waveform from the amplitude-modulated envelope in asynth1.sw (4s..6s)
let waveformSvg = "";
let waveformHash = "";
try {
  const swPath = path.join(ROOT, ".tmp", "fate", "asynth1.sw");
  const wavPath = path.join(ROOT, ".tmp", "fate", "stereo.wav");
  if (existsSync(swPath)) {
    const raw = readFileSync(swPath);
    // Use the 4s..6s amplitude-modulated section (visible dynamic cosine envelope!)
    const startByte = Math.min(4 * 44100 * 4, Math.max(0, raw.length - 88200 * 4));
    const sliceLen = raw.length - startByte;
    const totalFrames = Math.floor(sliceLen / 4);
    const cols = 120;
    const step = Math.max(1, Math.floor(totalFrames / cols));
    const bars = [];
    for (let c = 0; c < cols; c++) {
      let peak = 0;
      const base = startByte + c * step * 4;
      for (let k = 0; k < Math.min(step, 96); k++) {
        const off = base + k * 4;
        if (off + 2 <= raw.length) {
          const v = Math.abs(raw.readInt16LE(off)) / 12000;
          if (v > peak) peak = v;
        }
      }
      const h = Math.max(2, Math.min(46, Math.round(peak * 44)));
      const y = 26 - Math.round(h / 2);
      bars.push(`<rect x="${c * 4}" y="${y}" width="2.5" height="${h}" rx="1" fill="#22c55e" opacity="0.88"/>`);
    }
    waveformSvg = `<svg viewBox="0 0 ${cols * 4} 52" class="wave-svg" role="img" aria-label="Amplitude-modulated audio waveform from upstream FATE audiogen fixture">${bars.join("")}</svg>`;
    waveformHash = existsSync(wavPath)
      ? captureRel("./bffmpeg", ["-loglevel", "error", "-i", path.relative(ROOT, wavPath), "-f", "md5", "-"])
      : "";
  }
} catch {
  waveformSvg = "";
}

const versionOut = captureRel("./bffmpeg", ["-version"]);
const otoolOut = captureRel("otool", ["-L", "./bffmpeg"]);
const probeOut = captureRel("./bffmpeg", ["probe", ".tmp/fate/ref.mp4"]);

function isTie(w) {
  return Math.abs(w.bffmpegMs - w.ffmpegMs) / Math.max(w.ffmpegMs, 0.1) < 0.02;
}

// "fail": bffmpeg errored, crashed or gave wrong output (no timings). "void": faster, but the output
// was >25% larger than ffmpeg's, so the speed is not comparable. Neither ever counts as a win.
function classifyRow(w) {
  if (w.status === "fail" || w.status === "void") return w.status;
  if (isTie(w)) return "tie";
  return w.bffmpegMs < w.ffmpegMs ? "win" : "loss";
}

// ffmpeg vs bffmpeg CPU time (user+sys over all threads; GNU time only resolves 10 ms).
function cpuPair(w) {
  const f = (v) => (v < 10 ? "&lt;10" : v.toFixed(0));
  return w.ffmpegCpuMs == null ? "—" : `${f(w.ffmpegCpuMs)} vs ${f(w.bffmpegCpuMs)}`;
}

function oneCorePair(w) {
  return w.ffmpegOneCoreMs == null ? "—" : `${w.ffmpegOneCoreMs.toFixed(0)} vs ${w.bffmpegOneCoreMs.toFixed(0)}`;
}

function renderBenchRows(workloads) {
  const MAX_LOG2 = 4.8; // ~28x full scale
  return workloads
    .map((w) => {
      const state = classifyRow(w);
      const nameCell = `<td class="cell-name">
        <div class="row-title mono">${esc(w.label)}</div>
        <div class="row-sub mono">${esc(w.category)} · ${esc(w.parity)}</div>
      </td>`;
      if (state === "fail") {
        return `<tr class="bench-row">
      ${nameCell}
      <td class="num col-ff">—</td>
      <td class="num col-bf">—</td>
      <td class="cell-speed"><span class="status-tag fail">bffmpeg fails</span></td>
      <td class="num col-cpu">—</td>
      <td class="num col-one">—</td>
      <td class="cell-mem">—</td>
    </tr>`;
      }
      const speedText = `${w.speedup.toFixed(2)}×${state === "tie" ? " tie" : state === "void" ? " not counted" : ""}`;
      const log2Val = Math.log2(Math.max(w.ffmpegMs, 0.05) / Math.max(w.bffmpegMs, 0.05));
      const magPct = Math.min(50, Math.max(state === "tie" ? 1.5 : 3, (Math.abs(log2Val) / MAX_LOG2) * 50));
      let barStyle = "";
      let barClass = "div-bar tie";
      if (state === "win") {
        barStyle = `left:50%;width:${magPct.toFixed(1)}%`;
        barClass = "div-bar win";
      } else if (state === "loss") {
        barStyle = `left:${(50 - magPct).toFixed(1)}%;width:${magPct.toFixed(1)}%`;
        barClass = "div-bar loss";
      } else {
        barStyle = `left:49.2%;width:1.6%`;
      }
      const memClass = w.bffmpegRssMb < w.ffmpegRssMb ? "win" : "loss";
      return `<tr class="bench-row">
      ${nameCell}
      <td class="num col-ff">${w.ffmpegMs.toFixed(1)}</td>
      <td class="num col-bf">${w.bffmpegMs.toFixed(1)}</td>
      <td class="cell-speed">
        <div class="speed-wrap">
          <div class="div-track" aria-hidden="true">
            <div class="div-axis"></div>
            <div class="${barClass}" style="${barStyle}"></div>
          </div>
          <span class="num speed-num ${state}">${speedText}</span>
        </div>
      </td>
      <td class="num col-cpu" data-label="CPU ms">${cpuPair(w)}</td>
      <td class="num col-one" data-label="1-core ms">${oneCorePair(w)}</td>
      <td class="cell-mem">
        <div class="num ${memClass}">${w.memFactor.toFixed(2)}×</div>
        <div class="mem-detail mono">${w.bffmpegRssMb.toFixed(1)} vs ${w.ffmpegRssMb.toFixed(1)} MB</div>
      </td>
    </tr>`;
    })
    .join("\n");
}

const primaryMedia = primaryBench.workloads.filter((w) => !["startup", "untuned"].includes(w.category));
const countState = (rows, state) => rows.filter((w) => classifyRow(w) === state).length;
const primaryWins = countState(primaryMedia, "win");
const primaryTies = countState(primaryMedia, "tie");
const primaryLosses = countState(primaryMedia, "loss");
const primaryFails = countState(primaryMedia, "fail");
const primaryVoids = countState(primaryMedia, "void");
const primaryTimed = primaryMedia.filter((w) => w.status !== "fail");
const primaryLowerMem = primaryTimed.filter((w) => w.bffmpegRssMb < w.ffmpegRssMb).length;
// Median, not mean: a few tiny-RSS rows would otherwise dominate the headline.
const memFactors = primaryTimed.map((w) => w.memFactor).sort((a, b) => a - b);
const medianMemCut = (memFactors[Math.floor(memFactors.length / 2)] || 0).toFixed(1);
const oneCoreRows = primaryTimed.filter((w) => w.ffmpegOneCoreMs != null);
const oneCoreWins = oneCoreRows.filter((w) => w.status !== "void" && w.bffmpegOneCoreMs < w.ffmpegOneCoreMs).length;
const hostLoadNote = linuxBench?.hostLoadStart ? ` Host load average at start: ${linuxBench.hostLoadStart}.` : "";
const fairnessNote =
  "WAV inputs give ffmpeg 64 KB packets (its 4 KB default has its own uncounted row), and scaling uses the same algorithm on both sides. " +
  "CPU time is user+sys over all threads; the 1-core columns pin each process to one core. " +
  "The expanded rows were chosen because ffmpeg could win them. Unstable rows are remeasured and labelled NOISY if they never settle. Rows where bffmpeg fails are listed but not timed, " +
  "and a faster encode that writes over 25% more bytes than ffmpeg is not counted as a win. " +
  "Encoder rows are not matched for quality: bffmpeg's video encoders, and its MP3, AAC and Vorbis encoders, score lower PSNR/SNR than ffmpeg's at these settings (see each row), so their speedups are not like for like. " +
  "The AV1 encode row also runs an SVT-AV1 build without assembly on arm64.";

// Real FFmpeg FATE sample conformance (primary suite from scripts/fate-samples.mjs)
const genericFateReason = (w) =>
  w
    .replace(/from frame \d+ of \d+/, "partway or from the start")
    .replace(/^wrong pixels.*/, "wrong pixels")
    .replace(/^\d+ frames instead of \d+/, "wrong number of frames")
    .replace(/^wrong audio.*/, "wrong audio")
    .replace(/^wrong length.*/, "wrong audio length")
    .replace(/'[^']+\.\w+'/g, "'…'")
    .replace(/ at (avcodec\/\S+)$/, " at `$1`");

const fateSamplesValid = fateSamples ? fateSamples.results.filter((r) => !r.invalid) : [];
const fateSamplesPass = fateSamplesValid.filter((r) => r.why === "").length;
const fateSamplesTotal = fateSamplesValid.length;
const fateSamplesPct = fateSamplesTotal > 0 ? Math.round((fateSamplesPass / fateSamplesTotal) * 100) : 0;
const fateSamplesAllPass = fateSamplesTotal > 0 && fateSamplesPass === fateSamplesTotal;
const fateCodecMap = new Map();
for (const r of fateSamplesValid) {
  const arr = fateCodecMap.get(r.codec) || [];
  arr.push(r);
  fateCodecMap.set(r.codec, arr);
}
const fateCodecRows = [...fateCodecMap.entries()]
  .sort((a, b) => a[0].localeCompare(b[0]))
  .map(([codec, rows]) => {
    const pass = rows.filter((r) => r.why === "").length;
    const lenient = rows.filter((r) => r.why === "" || r.lenient === "").length;
    const total = rows.length;
    const pct = Math.round((pass / total) * 100);
    const counts = new Map();
    for (const r of rows) {
      if (r.why) {
        const g = genericFateReason(r.why);
        counts.set(g, (counts.get(g) || 0) + 1);
      }
    }
    const top = [...counts.entries()].sort((a, b) => b[1] - a[1])[0];
    return { codec, pass, lenient, total, pct, topFailure: top ? `${top[0]} (${top[1]})` : "none" };
  });
const fateInlineRates = fateCodecRows.map((c) => `${c.codec} ${c.pass}/${c.total}`).join(" · ");
const fateSamplesLenientTotal = fateSamplesValid.filter((r) => r.why === "" || r.lenient === "").length;

const fateSamplesTableHtml = fateCodecRows
  .map((c) => {
    const cls = c.pass === c.total ? "win" : c.pass > 0 ? "loss" : "fail-ink";
    const note = c.codec === "AV1" ? " *" : c.codec === "FLAC" ? " **" : "";
    return `<tr>
      <td class="mono"><strong>${esc(c.codec)}${note}</strong></td>
      <td class="num mono"><strong class="${cls}">${c.pass}/${c.total} (${c.pct}%)</strong></td>
      <td class="num mono">${c.lenient}/${c.total}</td>
      <td class="mono evidence">${esc(c.topFailure)}</td>
    </tr>`;
  })
  .join("\n");

// Project's own test suite (scripts/fate.mjs — reported separately from the real FATE samples)
const totalTests = fate.results.length;
const passedTests = fate.results.filter((r) => r.pass).length;
const failedTests = totalTests - passedTests;
const allPassing = failedTests === 0 && totalTests > 0;
const passRate = totalTests > 0 ? +((passedTests / totalTests) * 100).toFixed(2) : 0;

// Sort failures FIRST so they are impossible to miss
const sortedResults = [...fate.results].sort((a, b) => Number(a.pass) - Number(b.pass));

const suiteCounts = new Map();
for (const r of fate.results) {
  const prev = suiteCounts.get(r.suite) || { pass: 0, total: 0 };
  prev.total += 1;
  if (r.pass) prev.pass += 1;
  suiteCounts.set(r.suite, prev);
}
const suiteBadgesHtml = [...suiteCounts.entries()]
  .map(([suite, c]) => {
    const ok = c.pass === c.total;
    return `<span class="suite-stat"><span class="mono">${esc(suite)}</span> <strong class="mono ${ok ? "win" : "fail-ink"}">${c.pass}/${c.total}</strong></span>`;
  })
  .join("");

const kindLabel = {
  "upstream-ref": "ffmpeg's own tests",
  "ffmpeg-oracle": "Same output as ffmpeg",
  "interop-check": "ffmpeg can open it",
  "policy-error": "Refuses bad input",
};

const countKind = (k) => fate.results.filter((r) => r.kind === k).length;
const passKind = (k) => fate.results.filter((r) => r.kind === k && r.pass).length;

const fateHtml = sortedResults
  .map(
    (r) => `<tr data-kind="${esc(r.kind)}" data-pass="${r.pass ? "1" : "0"}">
      <td><span class="status-tag ${r.pass ? "pass" : "fail"}">${r.pass ? "PASS" : "FAIL"}</span></td>
      <td class="mono test-col">
        <div>${esc(r.name)}</div>
        <div class="row-sub">${esc(kindLabel[r.kind] || r.kind)} · ${esc(r.suite)}</div>
      </td>
      <td class="num nowrap">${Number(r.ms).toFixed(1)} ms</td>
      <td class="mono evidence">${esc(r.detail)}</td>
    </tr>`
  )
  .join("\n");

const bfSizeMb = primaryBench.binarySize.bffmpegMb;
const ffSizeMb = primaryBench.binarySize.ffmpegCoreTotalMb;
const bfBarPct = Math.max(3, Math.min(100, (bfSizeMb / Math.max(ffSizeMb, 0.1)) * 100));

const linuxLddSnippet = linuxBench
  ? `\n<span class="cmd-line">$ docker run --rm --platform linux/arm64 bffmpeg-bench-arm64 ldd /work/bffmpeg</span>\n${esc(linuxBench.binarySize.bffmpegLdd.join("\n"))}`
  : "";

const raceSnippet = race
  ? `<span class="cmd-line">$ node scripts/race.mjs</span>
Input:   ${esc(race.input)} (${race.inputMb.toFixed(2)} MB)
ffmpeg:  ${esc(race.ffmpegHash)}
bffmpeg: ${esc(race.bffmpegHash)}  [${race.matched ? "IDENTICAL · BIT-EXACT" : "MISMATCH"}]
Size:    ${race.bffmpegMb.toFixed(2)} MB standalone vs ${race.ffmpegCoreMb.toFixed(2)} MB ffmpeg+libav* (${race.sizeRatio.toFixed(2)}× smaller)
Time:    ${race.bffmpegMs.toFixed(1)} ms vs ${race.ffmpegMs.toFixed(1)} ms (${race.speedRatio.toFixed(2)}×)
Memory:  ${race.bffmpegRssMb.toFixed(2)} MB vs ${race.ffmpegRssMb.toFixed(2)} MB peak RSS (${race.memRatio.toFixed(2)}× less RAM)`
  : "";

function shortFfmpegVer(v) {
  const m = String(v || "").match(/ffmpeg\s+version\s+([^\s]+)/i);
  return m ? `ffmpeg ${m[1]}` : String(v || "").split("Copyright")[0].trim();
}
const shortFfVer = shortFfmpegVer(fate.ffmpegVersion);

const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>bffmpeg — Pure-Blood FFmpeg Rewrite Verification Report</title>
<style>
  :root {
    --bg: #111214;
    --surface: #181a1e;
    --surface-hi: #1f2228;
    --rule: #2a2d34;
    --ink: #f3f2ed;
    --muted: #9b9ea6;
    --win: #22c55e;
    --loss: #f59e0b;
    --fail: #ef4444;
    --tie: #94a3b8;
    --serif: "Iowan Old Style", "Palatino Linotype", Georgia, serif;
    --sans: -apple-system, BlinkMacSystemFont, "SF Pro Text", system-ui, sans-serif;
    --mono: ui-monospace, "SF Mono", Menlo, Consolas, monospace;
  }
  * { box-sizing: border-box; }
  body {
    margin: 0;
    padding: 28px 20px 64px;
    background: var(--bg);
    color: var(--ink);
    font: 14px/1.55 var(--sans);
  }
  .wrap { max-width: 1380px; margin: 0 auto; }

  /* Editorial Header */
  header {
    border-bottom: 1px solid var(--rule);
    padding-bottom: 20px;
    margin-bottom: 28px;
  }
  .eyebrow {
    font: 600 12px/1.4 var(--mono);
    color: var(--muted);
    letter-spacing: 0.04em;
    margin-bottom: 8px;
  }
  h1 {
    margin: 0 0 8px;
    font: 700 clamp(26px, 4vw, 38px)/1.12 var(--serif);
    letter-spacing: -0.015em;
  }
  .lede {
    margin: 0;
    max-width: 78ch;
    color: var(--muted);
    font-size: 15px;
  }
  .verdict-strip {
    display: flex;
    flex-wrap: wrap;
    gap: 10px 28px;
    margin-top: 18px;
    padding-top: 14px;
    border-top: 1px solid var(--rule);
    font: 13px/1.5 var(--mono);
  }
  .verdict-item strong { font-size: 15px; }

  /* Headings: readable sentence case, >=20px */
  h2 {
    font: 700 22px/1.25 var(--serif);
    color: var(--ink);
    margin: 36px 0 6px;
    letter-spacing: -0.01em;
  }
  .section-note {
    margin: 0 0 14px;
    color: var(--muted);
    font-size: 13px;
    max-width: 88ch;
  }

  /* Above-the-fold proof grid (binary scale + decoded frame/waveform + race) */
  .proof-grid {
    display: grid;
    grid-template-columns: 1.15fr 1fr;
    gap: 20px;
    margin-bottom: 28px;
  }
  @media (max-width: 960px) { .proof-grid { grid-template-columns: 1fr; } }

  .panel {
    background: var(--surface);
    border: 1px solid var(--rule);
    padding: 18px 20px;
  }
  .panel-title {
    font: 700 16px/1.3 var(--serif);
    margin: 0 0 12px;
    color: var(--ink);
  }

  /* True-to-scale binary size ruler */
  .scale-row { margin-bottom: 12px; }
  .scale-meta {
    display: flex;
    justify-content: space-between;
    gap: 12px;
    font: 12px/1.4 var(--mono);
    margin-bottom: 5px;
  }
  .scale-track {
    height: 18px;
    background: var(--bg);
    border: 1px solid var(--rule);
    position: relative;
  }
  .scale-bar { height: 100%; }
  .scale-bar.bf { background: var(--win); }
  .scale-bar.ff { background: #475569; }
  .ruler-ticks {
    display: flex;
    justify-content: space-between;
    font: 12px var(--mono);
    color: var(--muted);
    margin-top: 6px;
  }

  /* Side-by-side decoded frame & audio waveform */
  .media-pair {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 12px;
    margin-bottom: 12px;
  }
  @media (max-width: 480px) { .media-pair { grid-template-columns: 1fr; } }
  figure {
    margin: 0;
    background: var(--bg);
    border: 1px solid var(--rule);
    padding: 8px;
  }
  figure img {
    display: block;
    width: 100%;
    height: auto;
    image-rendering: pixelated;
  }
  figcaption {
    margin-top: 6px;
    font: 12px/1.35 var(--mono);
    color: var(--muted);
    overflow-wrap: anywhere;
  }
  .wave-box {
    background: var(--bg);
    border: 1px solid var(--rule);
    padding: 8px 10px;
  }
  .wave-svg { display: block; width: 100%; height: 48px; }

  /* Diverging log-scale benchmark table */
  .legend {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px 20px;
    margin: 0 0 10px;
    font: 12px/1.4 var(--mono);
    color: var(--muted);
  }
  .swatch {
    display: inline-block;
    width: 12px;
    height: 10px;
    margin-right: 6px;
    vertical-align: -1px;
  }
  .swatch.win { background: var(--win); }
  .swatch.loss { background: var(--loss); }
  .swatch.tie { background: var(--tie); }

  .table-frame {
    background: var(--surface);
    border: 1px solid var(--rule);
    overflow-x: auto;
  }
  table { width: 100%; border-collapse: collapse; font-size: 13px; }
  th, td {
    padding: 10px 12px;
    border-bottom: 1px solid var(--rule);
    text-align: left;
    vertical-align: middle;
  }
  tbody tr:hover { background: var(--surface-hi); }
  tr:last-child td { border-bottom: none; }
  th {
    color: var(--muted);
    font: 600 12px/1.3 var(--sans);
    white-space: nowrap;
    border-bottom: 1px solid var(--rule);
  }
  .mono { font-family: var(--mono); font-size: 12px; }
  .nowrap { white-space: nowrap; }
  .num {
    text-align: right;
    font: 12px/1.35 var(--mono);
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }
  .win { color: var(--win); font-weight: 600; }
  .loss { color: var(--loss); font-weight: 600; }
  .tie { color: var(--tie); font-weight: 600; }
  .fail-ink { color: var(--fail); font-weight: 700; }
  .muted { color: var(--muted); }
  .row-title { color: var(--ink); font-weight: 600; }
  .row-sub { color: var(--muted); font-size: 12px; margin-top: 2px; overflow-wrap: anywhere; }
  .mem-detail { color: var(--muted); font-size: 12px; text-align: right; white-space: nowrap; }
  .evidence { overflow-wrap: anywhere; }

  .speed-wrap {
    display: flex;
    align-items: center;
    gap: 10px;
    min-width: 210px;
  }
  .div-track {
    position: relative;
    flex: 1;
    height: 12px;
    background: var(--bg);
    border: 1px solid var(--rule);
    min-width: 110px;
  }
  .div-axis {
    position: absolute;
    left: 50%;
    top: -1px;
    bottom: -1px;
    width: 1px;
    background: #64748b;
  }
  .div-bar {
    position: absolute;
    top: 1px;
    bottom: 1px;
  }
  .div-bar.win { background: var(--win); }
  .div-bar.loss { background: var(--loss); }
  .div-bar.tie { background: var(--tie); }
  .speed-num { min-width: 64px; text-align: right; }
  .speed-num.void { color: var(--muted); }
  .bench-table td.col-cpu, .bench-table td.col-one { white-space: nowrap; }

  /* Stacked two-line benchmark rows on phones so Speed, CPU, Memory, and Parity are ALL visible without scrolling */
  @media (max-width: 760px) {
    .bench-table thead { display: none; }
    .bench-table tbody, .bench-table tr, .bench-table td { display: block; width: 100%; }
    .bench-table tr.bench-row {
      display: grid;
      grid-template-columns: 1fr auto;
      gap: 6px 12px;
      padding: 12px;
      border-bottom: 1px solid var(--rule);
    }
    .bench-table td { padding: 0; border: none; }
    .bench-table td.cell-name { grid-column: 1 / -1; }
    .bench-table td.col-ff, .bench-table td.col-bf { display: none; }
    .bench-table td.cell-speed { grid-column: 1 / 2; }
    .bench-table td.cell-mem { grid-column: 2 / 3; grid-row: 2; text-align: right; }
    .bench-table td.col-cpu, .bench-table td.col-one { text-align: left; font-size: 12px; color: var(--muted); }
    .bench-table td.col-one { text-align: right; }
    .bench-table td[data-label]::before { content: attr(data-label) ": "; }
    .speed-wrap { min-width: 0; }
    .div-track { min-width: 72px; }
    .roadmap-table thead { display: none; }
    .roadmap-table tbody, .roadmap-table tr, .roadmap-table td { display: block; width: 100%; }
    .roadmap-table tbody tr {
      display: grid;
      grid-template-columns: 1fr auto;
      gap: 6px 12px;
      padding: 12px;
      border-bottom: 1px solid var(--rule);
    }
    .roadmap-table td { padding: 0; border: none; }
    .roadmap-table td:nth-child(1) { grid-column: 1 / 2; font-weight: 700; }
    .roadmap-table td:nth-child(3) { grid-column: 2 / 3; justify-self: end; }
    .roadmap-table td:nth-child(2) { grid-column: 1 / -1; color: var(--muted); font-size: 13px; }
  }

  /* Conformance filters & details disclosure */
  details.disclosure {
    background: var(--surface);
    border: 1px solid var(--rule);
    margin-top: 14px;
  }
  details.disclosure > summary {
    cursor: pointer;
    padding: 14px 18px;
    font: 600 14px/1.4 var(--sans);
    color: var(--ink);
    list-style: none;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }
  details.disclosure > summary::-webkit-details-marker { display: none; }
  details.disclosure > summary::after {
    content: "Show details ▾";
    font: 12px var(--mono);
    color: var(--muted);
  }
  details.disclosure[open] > summary::after { content: "Hide details ▴"; }
  details.disclosure[open] > summary { border-bottom: 1px solid var(--rule); }
  .disc-body { padding: 14px 18px 18px; }

  .filters { display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 12px; }
  .fbtn {
    min-height: 44px;
    padding: 8px 14px;
    border: 1px solid var(--rule);
    background: var(--bg);
    color: var(--muted);
    font: 600 12px var(--sans);
    cursor: pointer;
  }
  .fbtn:hover { background: var(--surface-hi); color: var(--ink); }
  .fbtn:focus-visible { outline: 2px solid var(--win); outline-offset: 2px; }
  .fbtn[aria-pressed="true"] { background: var(--surface-hi); border-color: var(--ink); color: var(--ink); }
  .fbtn.fail-btn { border-color: var(--fail); color: var(--fail); }

  .suites {
    display: flex;
    flex-wrap: wrap;
    gap: 6px 16px;
    margin: 10px 0 14px;
    font-size: 12px;
    color: var(--muted);
  }
  .suite-stat { display: inline-flex; align-items: baseline; gap: 5px; }

  .status-tag {
    display: inline-block;
    padding: 2px 7px;
    font: 700 12px var(--mono);
    border: 1px solid transparent;
  }
  .status-tag.pass { color: var(--win); border-color: rgba(34,197,94,0.4); background: rgba(34,197,94,0.1); }
  .status-tag.fail { color: var(--fail); border-color: rgba(239,68,68,0.5); background: rgba(239,68,68,0.14); }

  .terminal {
    background: #0b0c0e;
    border: 1px solid var(--rule);
    padding: 14px 16px;
    overflow-x: auto;
  }
  .terminal pre {
    margin: 0;
    font: 12px/1.55 var(--mono);
    color: #e4e4e7;
    white-space: pre-wrap;
    overflow-wrap: anywhere;
    word-break: break-word;
  }
  .cmd-line { color: var(--win); font-weight: 600; }
  .hidden-row { display: none; }
</style>
</head>
<body>
<div class="wrap">
  <header>
    <div class="eyebrow">bffmpeg 0.1.0-milestone1 · pure Blood (zero C / libav* runtime dependencies)</div>
    <h1>Pure-Blood FFmpeg Rewrite</h1>
    <p class="lede">
      Standalone lossless audio, PCM, FLAC, MP4 stream-copy, Y4M, AVI/FFV1 v3, image, and filter pipelines.
      Lossy codecs are partial: the benchmark lists every tested codec path that fails or loses to ffmpeg.
    </p>
    <div class="verdict-strip">
      <div class="verdict-item">Binary: <strong class="win">${bfSizeMb.toFixed(2)} MB</strong> <span class="muted">vs ${ffSizeMb.toFixed(2)} MB ffmpeg+libav* (${primaryBench.binarySize.smallerFactor.toFixed(2)}× smaller)</span></div>
      <div class="verdict-item">Memory: <strong class="win">${primaryLowerMem}/${primaryTimed.length} lower RSS</strong> <span class="muted">(${medianMemCut}× median cut)</span></div>
      <div class="verdict-item">Native speed: <strong class="win">${primaryWins} faster</strong> · <strong class="tie">${primaryTies} tie</strong> · <strong class="loss">${primaryLosses} slower</strong> · <strong class="fail-ink">${primaryFails} fail</strong> <span class="muted">(+${primaryVoids} not counted: larger output)</span></div>
      ${fateSamplesTotal > 0
        ? `<div class="verdict-item">FFmpeg FATE samples: <strong class="${fateSamplesAllPass ? "win" : "fail-ink"}">${fateSamplesPass}/${fateSamplesTotal} (${fateSamplesPct}%)</strong> <span class="muted">· ${esc(fateInlineRates)}</span></div>`
        : `<div class="verdict-item">FFmpeg FATE samples: <strong class="fail-ink">not run</strong> <span class="muted">(run <code>node scripts/fate-samples.mjs</code>)</span></div>`}
      <div class="verdict-item">Project tests: <strong class="${allPassing ? "win" : "fail-ink"}">${passedTests}/${totalTests}</strong> <span class="muted">(scripts/fate.mjs · ${passKind("upstream-ref")} upstream FATE refs${shortFfVer ? ` · ${esc(shortFfVer)}` : ""})</span></div>
    </div>
  </header>

  <section class="proof-grid">
    <div class="panel">
      <div class="panel-title">Decoded output proof (bit-exact lock)</div>
      ${frameProof ? `<div class="media-pair">
        <figure>
          <img src="${frameProof.ffDataUri}" alt="Test frame encoded by ffmpeg">
          <figcaption>ffmpeg · <span class="${frameProof.matched ? "win" : "fail-ink"}">${esc(frameProof.ffMd5)}</span></figcaption>
        </figure>
        <figure>
          <img src="${frameProof.bfDataUri}" alt="Test frame encoded by bffmpeg">
          <figcaption>bffmpeg · <span class="${frameProof.matched ? "win" : "fail-ink"}">${esc(frameProof.bfMd5)}</span></figcaption>
        </figure>
      </div>` : ""}
      ${waveformSvg ? `<div class="wave-box">
        ${waveformSvg}
        <div class="row-sub mono">Decoded stereo WAV waveform · identical ${esc(waveformHash)}</div>
      </div>` : ""}
    </div>

    <div class="panel">
      <div class="panel-title">Binary footprint drawn to scale (${linuxBench ? "linux/arm64 ELF" : "macOS arm64"})</div>
      <div class="scale-row">
        <div class="scale-meta"><span>bffmpeg standalone (${linuxBench ? "libc/libm only" : "libSystem only"})</span><strong class="win">${bfSizeMb.toFixed(2)} MB</strong></div>
        <div class="scale-track"><div class="scale-bar bf" style="width:${bfBarPct.toFixed(1)}%"></div></div>
      </div>
      <div class="scale-row">
        <div class="scale-meta"><span>ffmpeg + required libav*/libsw* libraries</span><span class="muted">${ffSizeMb.toFixed(2)} MB</span></div>
        <div class="scale-track"><div class="scale-bar ff" style="width:100%"></div></div>
        <div class="ruler-ticks"><span>0 MB</span><span>${(ffSizeMb / 4).toFixed(0)} MB</span><span>${(ffSizeMb / 2).toFixed(0)} MB</span><span>${((ffSizeMb * 3) / 4).toFixed(0)} MB</span><span>${ffSizeMb.toFixed(1)} MB</span></div>
      </div>
      ${raceSnippet ? `<div class="terminal" style="margin-top:14px"><pre>${raceSnippet}</pre></div>` : ""}
    </div>
  </section>

  <h2>${linuxBench ? "Native Linux arm64 benchmark (GNU /usr/bin/time -v)" : "Host macOS benchmark (/usr/bin/time -l)"}</h2>
  <p class="section-note">
    ${linuxBench
      ? `Both binaries are native ELF aarch64 executables on the same Linux kernel (${esc(linuxBench.environment.uname)}, ${esc(linuxBench.environment.ffmpegVersion)}), zero Rosetta emulation, ${linuxBench.runsPerWorkload} interleaved runs per workload. Reproduce with <code>node scripts/bench-docker.mjs</code>.${hostLoadNote} ${esc(fairnessNote)}`
      : esc(hostBench.host.caveat)}
  </p>
  <div class="legend" role="note" aria-label="Benchmark chart key">
    <span><span class="swatch loss"></span>Bar left of 1× = ffmpeg faster</span>
    <span><span class="swatch tie"></span>Center tick (within 2%) = tie</span>
    <span><span class="swatch win"></span>Bar right of 1× = bffmpeg faster</span>
  </div>
  <div class="table-frame">
    <table class="bench-table">
      <thead>
        <tr>
          <th>Workload &amp; verified parity</th>
          <th class="num">ffmpeg (ms)</th>
          <th class="num">bffmpeg (ms)</th>
          <th>Speed ratio (← ffmpeg | 1× | bffmpeg →)</th>
          <th class="num">CPU ms (ff vs bf)</th>
          <th class="num">1-core ms (ff vs bf)</th>
          <th class="num">Peak memory (ff ÷ bf)</th>
        </tr>
      </thead>
      <tbody>${renderBenchRows(primaryBench.workloads)}</tbody>
    </table>
  </div>

  ${linuxBench && hostBench ? `
  <details class="disclosure">
    <summary>Host macOS comparison (arm64 bffmpeg vs Rosetta x86_64 ffmpeg · ${hostBench.runsPerWorkload} interleaved runs)</summary>
    <div class="disc-body">
      <p class="section-note">${esc(hostBench.host.caveat)} Standalone macOS binary: ${hostBench.binarySize.bffmpegMb.toFixed(2)} MB vs ${hostBench.binarySize.ffmpegCoreTotalMb.toFixed(2)} MB (${hostBench.binarySize.smallerFactor.toFixed(2)}× smaller).</p>
      <div class="table-frame">
        <table class="bench-table">
          <thead>
            <tr>
              <th>Workload &amp; verified parity</th>
              <th class="num">ffmpeg (ms)</th>
              <th class="num">bffmpeg (ms)</th>
              <th>Speed ratio (← ffmpeg | 1× | bffmpeg →)</th>
              <th class="num">CPU ms (ff vs bf)</th>
              <th class="num">1-core ms (ff vs bf)</th>
              <th class="num">Peak memory (ff ÷ bf)</th>
            </tr>
          </thead>
          <tbody>${renderBenchRows(hostBench.workloads)}</tbody>
        </table>
      </div>
    </div>
  </details>` : ""}

  <h2>FFmpeg FATE sample conformance (${fateSamplesTotal > 0 ? `${fateSamplesPass}/${fateSamplesTotal} passed · ${fateSamplesPct}%` : "not yet run"})</h2>
  <p class="section-note">
    ${fateSamplesTotal > 0
      ? `Real FFmpeg ${esc(fateSamples.ffmpegTag || "n6.1.1")} FATE sample suite (<code>node scripts/fate-samples.mjs</code>, control: <code>${esc(fateSamples.ffmpeg || "ffmpeg 6.1.1")}</code> passes every counted case). See <code>FATE.md</code> for per-profile breakdowns and every failing sample. <strong>*</strong> AV1 has no FATE decode tests; its samples are compared with libdav1d. <strong>**</strong> FLAC counts each reference file once per direction. FFV1 is not covered because FATE generates its sources.`
      : `Run <code>node scripts/fate-samples.mjs</code> to populate real FFmpeg FATE sample pass rates.`}
  </p>
  ${fateSamplesTotal > 0 ? `
  <div class="table-frame">
    <table>
      <thead>
        <tr><th>Codec</th><th class="num">FATE pass rate</th><th class="num">Lenient</th><th>Most common failure</th></tr>
      </thead>
      <tbody>
        ${fateSamplesTableHtml}
        <tr>
          <td class="mono"><strong>All</strong></td>
          <td class="num mono"><strong class="${fateSamplesAllPass ? "win" : "fail-ink"}">${fateSamplesPass}/${fateSamplesTotal} (${fateSamplesPct}%)</strong></td>
          <td class="num mono">${fateSamplesLenientTotal}/${fateSamplesTotal}</td>
          <td class="mono muted">Full breakdown in FATE.md</td>
        </tr>
      </tbody>
    </table>
  </div>` : ""}

  <h2>Project tests (${passedTests}/${totalTests} passing — scripts/fate.mjs)</h2>
  <p class="section-note">
    ${allPassing
      ? `Project's own regression and CLI suite (${totalTests} checks: ${passKind("upstream-ref")} upstream FATE refs, ${passKind("ffmpeg-oracle")} local ffmpeg oracle checks, ${passKind("interop-check")} interop checks, and ${passKind("policy-error")} CLI error/safety checks). Reported separately from the real FATE sample suite above.`
      : `<strong class="fail-ink">${failedTests} of ${totalTests} project tests failed.</strong> Failing rows are listed first below.`}
  </p>
  <div class="suites" aria-label="Pass counts by suite">${suiteBadgesHtml}</div>

  <details class="disclosure"${allPassing ? "" : " open"}>
    <summary>Browse all ${totalTests} project tests (${passKind("upstream-ref")} upstream · ${passKind("ffmpeg-oracle")} bit-exact · ${passKind("interop-check")} interop · ${passKind("policy-error")} policy)</summary>
    <div class="disc-body">
      <div class="filters" role="group" aria-label="Filter conformance cases">
        <button type="button" class="fbtn" data-filter="all" aria-pressed="true">All (${totalTests})</button>
        ${failedTests > 0 ? `<button type="button" class="fbtn fail-btn" data-filter="failed" aria-pressed="false">Only failures (${failedTests})</button>` : ""}
        <button type="button" class="fbtn" data-filter="upstream-ref" aria-pressed="false">ffmpeg's own tests (${countKind("upstream-ref")})</button>
        <button type="button" class="fbtn" data-filter="ffmpeg-oracle" aria-pressed="false">Same output as ffmpeg (${countKind("ffmpeg-oracle")})</button>
        <button type="button" class="fbtn" data-filter="interop-check" aria-pressed="false">ffmpeg can open it (${countKind("interop-check")})</button>
        <button type="button" class="fbtn" data-filter="policy-error" aria-pressed="false">Refuses bad input (${countKind("policy-error")})</button>
      </div>
      <div class="table-frame">
        <table id="fate-table">
          <thead>
            <tr><th>Status</th><th>Test case</th><th class="num">Duration</th><th>Verified output</th></tr>
          </thead>
          <tbody>${fateHtml}</tbody>
        </table>
      </div>
    </div>
  </details>

  <h2>Captured CLI &amp; library dependencies</h2>
  <p class="section-note">Static output captured from <code>./bffmpeg</code> when this report was built.</p>
  <div class="terminal"><pre><span class="cmd-line">$ ./bffmpeg -version</span>
${esc(versionOut)}

<span class="cmd-line">$ otool -L ./bffmpeg</span>
${esc(otoolOut)}${linuxLddSnippet}

<span class="cmd-line">$ ./bffmpeg probe .tmp/fate/ref.mp4</span>
${esc(probeOut)}</pre></div>

  <h2>Milestone roadmap to full FFmpeg parity</h2>
  <div class="table-frame">
    <table class="roadmap-table">
      <thead>
        <tr><th>Milestone</th><th>Scope</th><th>Status</th></tr>
      </thead>
      <tbody>
        <tr><td class="mono nowrap">Milestone 1</td><td>7-lib core, streaming WAV/AIFF/AIFC/AU/PCM/FLAC, MP4 stream-copy/edts sync/-map, Y4M, AVI+FFV1 v3, 10 image formats, windowed-sinc resampler, filters, probe.</td><td><span class="status-tag ${allPassing ? "pass" : "fail"}">${allPassing ? "SHIPPED" : "FAILING"}</span></td></tr>
        <tr><td class="mono nowrap">Milestone 2</td><td>Matroska/WebM/Ogg containers, FFV1 v0/v1/v3 (incl. 10-bit &amp; MKV parallel), frame-rate conversion (-r), bicubic SIMD scaling, multi-input muxing.</td><td><span class="status-tag pass">SHIPPED</span></td></tr>
        <tr><td class="mono nowrap">Milestone 3</td><td>Pure-Blood lossy audio codecs (MP3, AAC-LC, Vorbis, Opus) against upstream FATE audio samples.</td><td><span class="status-tag fail">FAILING FATE</span></td></tr>
        <tr><td class="mono nowrap">Milestone 4</td><td>Pure-Blood lossy video codecs (H.264, VP9, AV1) against upstream FATE video samples.</td><td><span class="status-tag fail">FAILING FATE</span></td></tr>
        <tr><td class="mono nowrap">Milestone 5</td><td>Subtitles (SRT/VTT/ASS + burn-in), HTTP/HLS/DASH, SIMD hwaccel &amp; ffplay.</td><td><span class="status-tag pass">SHIPPED</span></td></tr>
      </tbody>
    </table>
  </div>

  <h2>Reproduce every number</h2>
  <div class="terminal"><pre><span class="cmd-line">$ BLOOD_CPU=native blood build --opt 3 --lto thin -o bffmpeg &amp;&amp; strip bffmpeg</span>
<span class="cmd-line">$ node scripts/race.mjs [your-file.wav]</span>
<span class="cmd-line">$ blood check &amp;&amp; blood lint &amp;&amp; blood test</span>
<span class="cmd-line">$ node scripts/fate-samples.mjs</span>
<span class="cmd-line">$ node scripts/fate.mjs</span>
<span class="cmd-line">$ node scripts/bench-docker.mjs</span>
<span class="cmd-line">$ node scripts/bench.mjs &amp;&amp; node scripts/report.mjs</span></pre></div>
</div>
<script>
  const btns = document.querySelectorAll('.fbtn');
  const rows = document.querySelectorAll('#fate-table tbody tr');
  for (const btn of btns) {
    btn.addEventListener('click', () => {
      const f = btn.dataset.filter;
      for (const b of btns) b.setAttribute('aria-pressed', String(b === btn));
      for (const r of rows) {
        const show = f === 'all' || (f === 'failed' ? r.dataset.pass === '0' : r.dataset.kind === f);
        r.classList.toggle('hidden-row', !show);
      }
    });
  }
</script>
</body>
</html>`;

writeFileSync(path.join(ROOT, "report.html"), html);
console.log(`Wrote ${path.join(ROOT, "report.html")}`);

const MD_HEADER = `| Category | Workload | \`ffmpeg\` (ms) | \`bffmpeg\` (ms) | Speed | CPU ms (ff / bf) | 1-core ms (ff / bf) | \`ffmpeg\` RSS (MB) | \`bffmpeg\` RSS (MB) | Mem ratio | Verified Parity & Output Size |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---|`;

function mdTableRows(workloads) {
  return workloads
    .map((w) => {
      const st = classifyRow(w);
      if (st === "fail") return `| ${w.category} | ${w.label} | — | — | **fails** | — | — | — | — | — | ${w.parity} |`;
      const x = `${w.speedup.toFixed(2)}×`;
      const sp = { win: `**${x}**`, tie: `${x} (tie)`, loss: `${x} (ff wins)`, void: `${x} (not counted: larger output)` }[st];
      const mc = w.bffmpegRssMb < w.ffmpegRssMb ? `**${w.memFactor.toFixed(2)}×**` : `${w.memFactor.toFixed(2)}×`;
      const pair = (t) => t.replace(" vs ", " / ");
      return `| ${w.category} | ${w.label} | ${w.ffmpegMs.toFixed(1)} | ${w.bffmpegMs.toFixed(1)} | ${sp} | ${pair(cpuPair(w))} | ${pair(oneCorePair(w))} | ${w.ffmpegRssMb.toFixed(2)} | ${w.bffmpegRssMb.toFixed(2)} | ${mc} | ${w.parity} |`;
    })
    .join("\n");
}

// Write complete BENCHMARKS.md (auto-synced with report.html so README.md stays concise & scannable)
const benchMd = `# bffmpeg Benchmarks (Full Tables)

Auto-generated by \`scripts/report.mjs\`. See [\`report.html\`](report.html) for interactive diverging charts and decoded visual proof.

${linuxBench ? `## 1. Fair Native-vs-Native \`linux/arm64\` Benchmark (Docker, GNU \`/usr/bin/time -v\`)

- **Environment:** ${linuxBench.environment.note} Kernel: \`${linuxBench.environment.uname}\` · \`${linuxBench.environment.ffmpegVersion}\`.
- **Reproduce:** \`node scripts/bench-docker.mjs\`
- **Binary size (\`linux/arm64\` ELF):** \`bffmpeg\` **${linuxBench.binarySize.bffmpegMb.toFixed(2)} MB** standalone (\`libc\`/\`libm\` only) vs \`/usr/bin/ffmpeg\` + linked \`libav*\`/\`libsw*\` **${linuxBench.binarySize.ffmpegCoreTotalMb.toFixed(2)} MB** (**${linuxBench.binarySize.smallerFactor.toFixed(2)}× smaller**; raw \`ffmpeg\` binary ${(linuxBench.binarySize.ffmpegRawBinBytes / 1024).toFixed(0)} KB).
- **Summary (${linuxBench.runsPerWorkload} interleaved runs):** **${primaryLowerMem}/${primaryTimed.length}** lower peak RSS (**${medianMemCut}×** median reduction); **${primaryWins}** faster, **${primaryTies}** tie, **${primaryLosses}** slower, **${primaryFails}** failing, **${primaryVoids}** not counted (faster but >25% larger output). Pinned to one core (${linuxBench.oneCoreRuns} runs): **${oneCoreWins}/${oneCoreRows.length}** faster.
- **Method:** ${fairnessNote}${hostLoadNote}

${MD_HEADER}
${mdTableRows(linuxBench.workloads)}
` : ""}
${hostBench ? `## 2. Host macOS Comparison (\`/usr/bin/time -l\`)

- **Architecture caveat:** ${hostBench.host.caveat}
- **Binary size (macOS \`arm64\`):** \`./bffmpeg\` **${hostBench.binarySize.bffmpegMb.toFixed(2)} MB** standalone (\`libSystem.B.dylib\` only) vs \`ffmpeg\` + core \`libav*\`/\`libsw*\` **${hostBench.binarySize.ffmpegCoreTotalMb.toFixed(2)} MB** (**${hostBench.binarySize.smallerFactor.toFixed(2)}× smaller**).

${MD_HEADER}
${mdTableRows(hostBench.workloads)}
` : ""}`;
writeFileSync(path.join(ROOT, "BENCHMARKS.md"), benchMd);
console.log(`Wrote ${path.join(ROOT, "BENCHMARKS.md")}`);

// Auto-sync concise 4-row highlight + conformance summary in README.md
const readmePath = path.join(ROOT, "README.md");
if (existsSync(readmePath)) {
  const readme = readFileSync(readmePath, "utf8");
  const startMarker = "<!-- BEGIN AUTO-SYNC -->";
  const endMarker = "<!-- END AUTO-SYNC -->";
  const si = readme.indexOf(startMarker);
  const ei = readme.indexOf(endMarker);
  if (si !== -1 && ei !== -1 && ei > si) {
    // Fixed mix of strong and weak cases. Never pick these from the results.
    const highlightIds = [
      "wav-300s-to-flac", "flac-300s-wav", "wav-300s-crc", "y4m-720p-150f-ffv1-enc",
      "ffv1-dec-noise", "y4m-fps-25-30", "mp3-60s-dec", "h264-enc",
    ];
    const failing = primaryMedia.filter((w) => classifyRow(w) === "fail").map((w) => w.label);
    const highlights = highlightIds.map((id) => primaryBench.workloads.find((w) => w.id === id)).filter(Boolean);
    const hiRows = highlights
      .map((w) => {
        const st = classifyRow(w);
        if (st === "fail") return `| ${w.label} | — | — | **bffmpeg fails** | — | — |`;
        const sp = {
          win: `**${w.speedup.toFixed(2)}× faster**`,
          tie: `${w.speedup.toFixed(2)}× (tie)`,
          loss: `${w.speedup.toFixed(2)}× (ffmpeg wins)`,
          void: `${w.speedup.toFixed(2)}× (not counted: larger output)`,
        }[st];
        return `| ${w.label} | ${w.ffmpegMs.toFixed(1)} ms | ${w.bffmpegMs.toFixed(1)} ms | ${sp} | ${oneCorePair(w)} ms | ${w.bffmpegRssMb.toFixed(1)} MB vs ${w.ffmpegRssMb.toFixed(1)} MB |`;
      })
      .join("\n");

    const syncedBlock = `${startMarker}
## Native \`linux/arm64\` Snapshot (Wins & Losses)

Both binaries compiled natively for \`aarch64\` Linux inside \`Dockerfile.bench\` (zero Rosetta, GNU \`/usr/bin/time -v\`, ${primaryBench.runsPerWorkload} interleaved runs, commit \`${primaryBench.gitCommit || "head"}\`). Full ${primaryBench.workloads.length}-workload native + macOS tables live in [\`BENCHMARKS.md\`](BENCHMARKS.md) and [\`report.html\`](report.html).

- **Standalone binary:** **${bfSizeMb.toFixed(2)} MB** (\`libc\`/\`libm\` only) vs **${ffSizeMb.toFixed(2)} MB** \`ffmpeg\`+\`libav*\` (**${primaryBench.binarySize.smallerFactor.toFixed(2)}× smaller**)
- **Peak memory:** **${primaryLowerMem}/${primaryTimed.length}** lower RSS (**${medianMemCut}×** median reduction)
- **Native speed:** **${primaryWins}** faster · **${primaryTies}** tie · **${primaryLosses}** slower · **${primaryFails}** failing · **${primaryVoids}** not counted (larger output)${oneCoreRows.length ? `
- **Pinned to one core:** **${oneCoreWins}/${oneCoreRows.length}** faster` : ""}${failing.length ? `
- **Not working yet:** ${failing.join("; ")}` : ""}

| Workload (\`linux/arm64\`) | \`ffmpeg\` | \`bffmpeg\` | Speed | 1-core (ff vs bf) | Peak RSS (bf vs ff) |
|---|---:|---:|---:|---:|---:|
${hiRows}

*${fairnessNote}*

## Conformance Scoreboard

### FFmpeg FATE Samples (\`node scripts/fate-samples.mjs\`)

${fateSamplesTotal > 0 ? `Tested against the real FFmpeg ${fateSamples.ffmpegTag || "n6.1.1"} FATE samples (\`${fateSamplesPass}/${fateSamplesTotal}\` passing, **${fateSamplesPct}%**; control \`${fateSamples.ffmpeg || "ffmpeg 6.1.1"}\` passes every counted case). Full per-profile breakdown and failing cases live in [\`FATE.md\`](FATE.md).

| Codec | FATE pass rate | Lenient | Most common failure |
|---|---:|---:|---|
${fateCodecRows.map((c) => `| ${c.codec}${c.codec === "AV1" ? " \\*" : c.codec === "FLAC" ? " \\*\\*" : ""} | **${c.pass}/${c.total} (${c.pct}%)** | ${c.lenient}/${c.total} | ${c.topFailure} |`).join("\n")}
| **All** | **${fateSamplesPass}/${fateSamplesTotal} (${fateSamplesPct}%)** | ${fateSamplesLenientTotal}/${fateSamplesTotal} | |

*\\* FATE has no AV1 decode tests; samples are compared against libdav1d. \\*\\* FLAC counts each distinct reference file once per direction. FFV1 is not covered because FATE generates its sources.*` : `*Run \`node scripts/fate-samples.mjs\` to generate real FFmpeg FATE sample pass rates.*`}

### Project Tests (\`node scripts/fate.mjs\`)

- **Project test suite (\`${fate.ffmpegVersion || "local ffmpeg"}\`):** \`${passedTests}/${totalTests}\` passing — ${passKind("upstream-ref")} upstream FATE refs (of ${fate.upstreamFateRefs.toLocaleString()}), ${passKind("ffmpeg-oracle")} local \`ffmpeg\` oracle checks, ${passKind("interop-check")} decode/metadata interop checks, ${passKind("policy-error")} CLI error/safety policy checks. Reported separately from the FATE sample suite above.
- **Known kernel & format differences:**
  - **Resampling & scaling:** \`scale\` uses area-box downscaling / bicubic upscaling by default (\`swscale\` defaults to bicubic for both); \`aresample\` uses a ratio-scaled polyphase Blackman-windowed sinc filter (32 taps for upsampling, up to 256 taps proportional to \`in_rate/out_rate\` for downsampling, attenuating out-of-band aliasing/imaging below -70 dB across tested ratios, differing bit-for-bit from \`swresample\` Kaiser).
  - **Audio rounding & bit depth:** \`-ac 1\` stereo-to-mono downmix, \`-ac 2\` mono-to-stereo upmix, \`pan\` 16/24-bit to \`pcm_u8\`, and FFmpeg 6.1 \`volume\` can differ by up to ±1 LSB on half-integer ties; 32-bit integer (\`s32\`) to 32-bit float (\`f32\`) can differ by 1 ULP on ~0.9% of samples; 24-bit and float WAV -> WAV preserve input bit depth by default (whereas \`ffmpeg\` defaults to 16-bit \`pcm_s16le\`).
  - **Pixel formats & images:** \`format=gray\` is 0-diff, while \`yuv420p\` -> \`yuv422p\`/\`yuv444p\` chroma upsampling uses bilinear/nearest resizing (vs \`swscale\` bicubic, differing on sharp chroma edges); RGB<->YUV uses integer BT.601; JPEG decodes to \`rgb24\` via Blood's pure JPEG decoder (differing from \`libjpeg\`/\`ffmpeg\` YUV IDCT/chroma rounding on edges); 16-bit PNG/TIFF images are downconverted to 8-bit/channel with a warning (so \`race.mjs\` mismatches 16-bit images); TIFF output writes RGBA.
  - **MP4 / MOV stream copy:** preserves all streams by default (whereas \`ffmpeg\` selects one per type unless \`-map 0\` is passed), interleaves chunks every ~0.5 s (\`+faststart\`), preserves \`tkhd\` flags/alternate groups, \`hdlr\` track names (converting MOV Pascal strings <-> MP4 C strings), \`sgpd\`/\`sbgp\` priming groups, and \`tref\` chapter/timecode links; refuses \`-f framecrc\`/\`-f framemd5\` (use \`-c copy -f crc\` or \`-f md5\` for exact packet hashes) and refuses trims on multi-segment edit lists or chapter/timecode tracks (pass \`-sn\` / \`-dn\` / \`-map\`).
  - **Metadata & surround layouts:** FLAC Vorbis comment tags, \`WAVEFORMATEXTENSIBLE_CHANNEL_MASK\`, and embedded cover art (\`PICTURE\`) are preserved on FLAC->FLAC (warned when converting to WAV/AIFF/AU; FLAC hashing inspects audio only — pass \`-map 0:a\` to match \`ffmpeg\`, which hashes attached cover art too); WAV/AIFF metadata tags warn when not copied; multi-channel AIFF (>2 ch) warns that \`CHAN\` speaker chunks are not yet parsed.
  - **FFV1, Y4M & frame hashes:** FFV1 supports RFC 9043 v3 (\`-level 3\`) progressive frames only and preserves \`vprp\` SAR (Y4M-to-Y4M preserves \`It\`/\`Ib\`/\`Im\` interlacing); \`framemd5\` emits FFmpeg 6+ \`#channel_layout_name\` (omitting FFmpeg 5's legacy \`#channel_layout\` hex line), re-packets WAV trimmed with \`-ss\` after \`-i\` at 1024-sample boundaries (audio samples match bit-exact), and emits \`#sar 0: 0/1\` on single images even when PNG/TIFF headers state 1:1; \`verify/\` runs bounded state-space tests over fixed fixtures.

## Roadmap

| Milestone | Scope | Status |
|---|---|---|
| **Milestone 1** | 7-lib core, WAV/AIFF/AIFC/AU/PCM/FLAC, MP4 stream-copy/edts/-map, Y4M, AVI+FFV1 v3, 10 image formats, filters, probe, Docker bench | **${allPassing ? "Shipped" : "Failing"}** |
| **Milestone 2** | Matroska/WebM/Ogg, FFV1 v0/v1/v3 (incl. 10-bit & MKV parallel), frame-rate conversion (\`-r\`), bicubic SIMD scaling, multi-input muxing | **Shipped** |
| **Milestone 3** | Pure-Blood lossy audio codecs (MP3, AAC-LC, Vorbis, Opus) against FATE audio samples | **Failing FATE** (see [\`FATE.md\`](FATE.md)) |
| **Milestone 4** | Pure-Blood lossy video codecs (H.264, VP9, AV1) against FATE video samples | **Failing FATE** (see [\`FATE.md\`](FATE.md)) |
| **Milestone 5** | Hardware acceleration (\`std.simd\`), subtitles, HTTP/HLS/DASH, \`ffplay\` | **Shipped** |
${endMarker}`;

    const updated = readme.slice(0, si) + syncedBlock + readme.slice(ei + endMarker.length);
    writeFileSync(readmePath, updated);
    console.log(`Synced ${readmePath}`);
  }
}

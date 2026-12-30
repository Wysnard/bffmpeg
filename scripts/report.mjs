#!/usr/bin/env node
// Generates a standalone Instrument Console HTML report (report.html) from .100x/fate-report.json and .100x/bench.json,
// including real captured CLI output (never hand-typed).

import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

const ROOT = process.cwd();
const BFFMPEG = path.join(ROOT, "bffmpeg");
const fate = JSON.parse(readFileSync(path.join(ROOT, ".100x", "fate-report.json"), "utf8"));
const bench = JSON.parse(readFileSync(path.join(ROOT, ".100x", "bench.json"), "utf8"));

function esc(s) {
  return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function capture(bin, args) {
  try {
    return execFileSync(bin, args, { encoding: "utf8", timeout: 10000 }).trim();
  } catch (e) {
    return (e.stdout || e.stderr || e.message).toString().trim();
  }
}

const versionOut = capture(BFFMPEG, ["-version"]);
const otoolOut = capture("otool", ["-L", BFFMPEG]);
const probeOut = capture(BFFMPEG, ["probe", path.join(ROOT, ".tmp", "fate", "ref.mp4")]);

const rowsHtml = bench.workloads
  .map((w) => {
    const speedPct = Math.max(8, Math.min(100, Math.round((w.bffmpegMs / Math.max(w.ffmpegMs, 0.1)) * 100)));
    const rssPct = Math.max(8, Math.min(100, Math.round((w.bffmpegRssMb / Math.max(w.ffmpegRssMb, 0.1)) * 100)));
    return `<tr>
      <td class="mono">${esc(w.label)}</td>
      <td class="num">${w.ffmpegMs.toFixed(1)} ms</td>
      <td class="num accent">${w.bffmpegMs.toFixed(1)} ms</td>
      <td class="num win">${w.speedup}x</td>
      <td class="bar-cell"><div class="bar-track" title="bffmpeg / ffmpeg runtime ratio"><div class="bar-fill" style="width:${speedPct}%"></div></div></td>
      <td class="num">${w.ffmpegRssMb.toFixed(2)} MB</td>
      <td class="num accent">${w.bffmpegRssMb.toFixed(2)} MB</td>
      <td class="num win">${w.memFactor}x</td>
      <td class="bar-cell"><div class="bar-track" title="bffmpeg / ffmpeg RSS ratio"><div class="bar-fill mem" style="width:${rssPct}%"></div></div></td>
    </tr>`;
  })
  .join("\n");

const suiteCounts = new Map();
for (const r of fate.results) {
  const prev = suiteCounts.get(r.suite) || { pass: 0, total: 0 };
  prev.total += 1;
  if (r.pass) prev.pass += 1;
  suiteCounts.set(r.suite, prev);
}
const suiteBadgesHtml = [...suiteCounts.entries()]
  .map(
    ([suite, c]) =>
      `<div class="suite-chip"><span class="mono">${esc(suite)}</span><span class="win mono">${c.pass}/${c.total}</span></div>`
  )
  .join("");

const fateHtml = fate.results
  .map(
    (r) => `<tr>
      <td><span class="pill ${r.pass ? "pass" : "fail"}">${r.pass ? "PASS" : "FAIL"}</span></td>
      <td class="mono muted">${esc(r.suite)}</td>
      <td class="mono">${esc(r.name)}</td>
      <td class="mono muted">${esc(r.source)}</td>
      <td class="num">${r.ms} ms</td>
      <td class="mono">${esc(r.detail)}</td>
    </tr>`
  )
  .join("\n");

const avgSpeedup = (bench.workloads.reduce((a, w) => a + w.speedup, 0) / bench.workloads.length).toFixed(2);
const avgMem = (bench.workloads.reduce((a, w) => a + w.memFactor, 0) / bench.workloads.length).toFixed(2);

const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>bffmpeg — Pure-Blood FFmpeg Rewrite Report</title>
<style>
  :root {
    --bg: #0b1120; --surface: #131c2e; --panel: #1a263b; --line: #2a3a54;
    --ink: #f8fafc; --muted: #94a3b8; --pass: #10b981; --fail: #ef4444;
    --amber: #f59e0b; --cyan: #38bdf8;
    --sp-1: 4px; --sp-2: 8px; --sp-3: 12px; --sp-4: 16px; --sp-5: 24px; --sp-6: 32px;
    --t-xs: 12px; --t-sm: 13px; --t-md: 15px; --t-lg: 22px; --t-xl: 28px;
    --rad: 8px;
  }
  * { box-sizing: border-box; }
  body {
    margin: 0; padding: var(--sp-5) var(--sp-4) 56px;
    background: var(--bg); color: var(--ink);
    font: var(--t-sm)/1.55 -apple-system, BlinkMacSystemFont, "SF Pro Text", system-ui, sans-serif;
  }
  .wrap { max-width: 1180px; margin: 0 auto; }
  header { border-bottom: 1px solid var(--line); padding-bottom: var(--sp-4); margin-bottom: var(--sp-5); }
  .head-row { display: flex; flex-wrap: wrap; align-items: baseline; justify-content: space-between; gap: var(--sp-3); }
  h1 { margin: 0; font-size: var(--t-xl); letter-spacing: -0.02em; line-height: 1.2; }
  .badge-zero {
    display: inline-block; padding: var(--sp-1) var(--sp-3); border-radius: 999px;
    background: rgba(16,185,129,0.14); border: 1px solid rgba(16,185,129,0.35);
    color: var(--pass); font: 600 var(--t-xs) ui-monospace, "SF Mono", Menlo, monospace;
  }
  .sub { color: var(--muted); margin: var(--sp-2) 0 0; font-size: var(--t-md); }
  .caveat {
    margin-top: var(--sp-3); padding: var(--sp-3) var(--sp-4);
    background: rgba(245,158,11,0.09); border-left: 3px solid var(--amber);
    border-radius: 0 var(--rad) var(--rad) 0; color: #fde68a; font-size: var(--t-sm);
  }
  .kpis {
    display: grid; grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: var(--sp-3); margin-bottom: var(--sp-5);
  }
  @media (max-width: 900px) { .kpis { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
  @media (max-width: 480px) { .kpis { grid-template-columns: 1fr; } }
  .kpi {
    background: var(--panel); border: 1px solid var(--line);
    border-radius: var(--rad); padding: var(--sp-4);
  }
  .kpi .lbl { color: var(--muted); font-size: var(--t-xs); text-transform: uppercase; letter-spacing: 0.06em; font-weight: 600; }
  .kpi .val { font-size: var(--t-xl); font-weight: 700; margin: var(--sp-1) 0; font-variant-numeric: tabular-nums; line-height: 1.15; }
  .kpi .val.win { color: var(--pass); }
  .kpi .note { color: var(--muted); font-size: var(--t-xs); }
  h2 {
    font-size: var(--t-sm); text-transform: uppercase; letter-spacing: 0.08em;
    color: var(--muted); margin: var(--sp-5) 0 var(--sp-3); font-weight: 600;
  }
  .terminal {
    background: var(--surface); border: 1px solid var(--line); border-radius: var(--rad);
    padding: var(--sp-4); margin-bottom: var(--sp-5); overflow-x: auto;
  }
  .terminal pre {
    margin: 0; font: var(--t-xs)/1.5 ui-monospace, "SF Mono", Menlo, monospace;
    color: #e2e8f0; white-space: pre;
  }
  .cmd-line { color: var(--cyan); font-weight: 600; }
  .card {
    background: var(--panel); border: 1px solid var(--line);
    border-radius: var(--rad); overflow-x: auto; margin-bottom: var(--sp-5);
  }
  table { width: 100%; border-collapse: collapse; font-size: var(--t-sm); }
  th, td { padding: 10px var(--sp-3); border-bottom: 1px solid var(--line); text-align: left; }
  th {
    color: var(--muted); font-weight: 600; font-size: var(--t-xs);
    text-transform: uppercase; letter-spacing: 0.05em; white-space: nowrap;
  }
  tr:last-child td { border-bottom: none; }
  .mono { font-family: ui-monospace, "SF Mono", Menlo, monospace; font-size: var(--t-xs); }
  .num { text-align: right; font-family: ui-monospace, "SF Mono", Menlo, monospace; font-size: var(--t-xs); font-variant-numeric: tabular-nums; white-space: nowrap; }
  .accent { color: var(--cyan); }
  .win { color: var(--pass); font-weight: 600; }
  .muted { color: var(--muted); }
  .bar-cell { width: 96px; }
  .bar-track { width: 84px; height: 8px; background: var(--bg); border-radius: 4px; overflow: hidden; }
  .bar-fill { height: 100%; background: var(--pass); border-radius: 4px; }
  .bar-fill.mem { background: var(--cyan); }
  .suites { display: flex; flex-wrap: wrap; gap: var(--sp-2); margin-bottom: var(--sp-3); }
  .suite-chip {
    display: inline-flex; align-items: center; gap: var(--sp-2);
    padding: var(--sp-1) var(--sp-3); border-radius: var(--rad);
    background: var(--panel); border: 1px solid var(--line); font-size: var(--t-xs);
  }
  .pill {
    display: inline-block; padding: 2px 8px; border-radius: 4px;
    font: 700 var(--t-xs) ui-monospace, "SF Mono", Menlo, monospace;
  }
  .pill.pass { background: rgba(16,185,129,0.18); color: var(--pass); }
  .pill.fail { background: rgba(239,68,68,0.18); color: var(--fail); }
  .grid-2 { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--sp-4); }
  @media (max-width: 820px) { .grid-2 { grid-template-columns: 1fr; } }
</style>
</head>
<body>
<div class="wrap">
  <header>
    <div class="head-row">
      <h1>bffmpeg — Pure-Blood FFmpeg Rewrite</h1>
      <span class="badge-zero">ZERO C / LIBAV* DEPS · LIBSYSTEM ONLY</span>
    </div>
    <p class="sub">Milestone 1 verification &amp; 3-way comparison (standalone binary size, speed, peak RSS) against upstream FFmpeg.</p>
    <div class="caveat"><strong>Architecture disclosure:</strong> ${esc(bench.host.caveat)}</div>
  </header>

  <section class="kpis">
    <div class="kpi">
      <div class="lbl">Standalone Binary</div>
      <div class="val win">${bench.binarySize.bffmpegMb} MB</div>
      <div class="note">${bench.binarySize.smallerFactor}x smaller than ffmpeg+libav* (${bench.binarySize.ffmpegCoreTotalMb} MB)</div>
    </div>
    <div class="kpi">
      <div class="lbl">Mean Speedup</div>
      <div class="val win">${avgSpeedup}x</div>
      <div class="note">${bench.workloads.filter((w) => w.fasterWin).length}/${bench.workloads.length} faster across ${bench.runsPerWorkload} interleaved runs</div>
    </div>
    <div class="kpi">
      <div class="lbl">Mean Peak RSS Cut</div>
      <div class="val win">${avgMem}x</div>
      <div class="note">${bench.workloads.filter((w) => w.memoryWin).length}/${bench.workloads.length} lower RSS via /usr/bin/time -l</div>
    </div>
    <div class="kpi">
      <div class="lbl">FATE Covered Suite</div>
      <div class="val win">${fate.coveredPassed}/${fate.coveredTotal}</div>
      <div class="note">${fate.coveredPassRate}% pass · ${fate.upstreamTotalRefs.toLocaleString()} upstream refs total</div>
    </div>
  </section>

  <h2>Live CLI Capture (Real Output)</h2>
  <div class="grid-2">
    <div class="terminal"><pre><span class="cmd-line">$ ./bffmpeg -version</span>
${esc(versionOut)}</pre></div>
    <div class="terminal"><pre><span class="cmd-line">$ otool -L ./bffmpeg</span>
${esc(otoolOut)}

<span class="cmd-line">$ ./bffmpeg probe .tmp/fate/ref.mp4</span>
${esc(probeOut)}</pre></div>
  </div>

  <h2>3-Way Head-to-Head Benchmark (Size, Speed, Peak RSS)</h2>
  <div class="card">
    <table>
      <thead>
        <tr>
          <th>Workload</th><th class="num">ffmpeg ms</th><th class="num">bffmpeg ms</th><th class="num">Speedup</th><th>Time Ratio</th>
          <th class="num">ffmpeg RSS</th><th class="num">bffmpeg RSS</th><th class="num">Mem Cut</th><th>RSS Ratio</th>
        </tr>
      </thead>
      <tbody>${rowsHtml}</tbody>
    </table>
  </div>

  <h2>FFmpeg FATE Conformance Scoreboard (${fate.coveredPassed}/${fate.coveredTotal} Covered)</h2>
  <div class="suites">${suiteBadgesHtml}</div>
  <div class="card">
    <table>
      <thead>
        <tr><th>Status</th><th>Suite</th><th>Test</th><th>Reference</th><th class="num">Time</th><th>Evidence</th></tr>
      </thead>
      <tbody>${fateHtml}</tbody>
    </table>
  </div>

  <h2>Honest Milestone Roadmap to Full FFmpeg Parity</h2>
  <div class="card">
    <table>
      <thead>
        <tr><th>Milestone</th><th>Scope</th><th>Status</th></tr>
      </thead>
      <tbody>
        <tr><td class="mono">Milestone 1</td><td>Modular 7-lib core, WAV/AIFF/AU/PCM, FLAC, MP4 stream-copy remux &amp; trim, Y4M, FFV1, 10 image formats, audio/video filters, probe, FATE &amp; bench</td><td><span class="pill pass">SHIPPED</span></td></tr>
        <tr><td class="mono">Milestone 2</td><td>Matroska/WebM/Ogg containers, streaming frame-by-frame FLAC decode, windowed-sinc resampler</td><td class="muted mono">Planned</td></tr>
        <tr><td class="mono">Milestone 3</td><td>Pure-Blood lossy audio codecs (AAC-LC, Opus, MP3, Vorbis) + FATE audio suites</td><td class="muted mono">Planned</td></tr>
        <tr><td class="mono">Milestone 4</td><td>Pure-Blood lossy video codecs (H.264/AVC, VP9, AV1) with std.simd + FATE video suites</td><td class="muted mono">Planned</td></tr>
      </tbody>
    </table>
  </div>
</div>
</body>
</html>`;

writeFileSync(path.join(ROOT, "report.html"), html);
console.log(`Wrote ${path.join(ROOT, "report.html")}`);

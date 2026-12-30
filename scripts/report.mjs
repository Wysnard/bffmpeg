#!/usr/bin/env node
// Generates a standalone Instrument Console HTML report (report.html) from .100x/fate-report.json and .100x/bench.json.

import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

const ROOT = process.cwd();
const fate = JSON.parse(readFileSync(path.join(ROOT, ".100x", "fate-report.json"), "utf8"));
const bench = JSON.parse(readFileSync(path.join(ROOT, ".100x", "bench.json"), "utf8"));

const rowsHtml = bench.workloads
  .map((w) => {
    const speedPct = Math.min(100, Math.round((w.bffmpegMs / Math.max(w.ffmpegMs, 0.1)) * 100));
    const rssPct = Math.min(100, Math.round((w.bffmpegRssMb / Math.max(w.ffmpegRssMb, 0.1)) * 100));
    return `<tr>
      <td class="mono">${w.label}</td>
      <td class="num">${w.ffmpegMs.toFixed(1)} ms</td>
      <td class="num accent">${w.bffmpegMs.toFixed(1)} ms</td>
      <td class="num win">${w.speedup}×</td>
      <td><div class="bar-track"><div class="bar-fill" style="width:${speedPct}%"></div></div></td>
      <td class="num">${w.ffmpegRssMb.toFixed(2)} MB</td>
      <td class="num accent">${w.bffmpegRssMb.toFixed(2)} MB</td>
      <td class="num win">${w.memFactor}×</td>
      <td><div class="bar-track"><div class="bar-fill mem" style="width:${rssPct}%"></div></div></td>
    </tr>`;
  })
  .join("\n");

const fateHtml = fate.results
  .map(
    (r) => `<tr>
      <td><span class="pill ${r.pass ? "pass" : "fail"}">${r.pass ? "PASS" : "FAIL"}</span></td>
      <td class="mono muted">${r.suite}</td>
      <td class="mono">${r.name}</td>
      <td class="mono muted">${r.source}</td>
      <td class="num">${r.ms} ms</td>
      <td class="mono">${r.detail}</td>
    </tr>`
  )
  .join("\n");

const avgSpeedup = (
  bench.workloads.reduce((a, w) => a + w.speedup, 0) / bench.workloads.length
).toFixed(2);
const avgMem = (
  bench.workloads.reduce((a, w) => a + w.memFactor, 0) / bench.workloads.length
).toFixed(2);

const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>bffmpeg — Pure-Blood FFmpeg Rewrite Report</title>
<style>
  :root {
    --bg: #0f172a; --panel: #1e293b; --line: #334155; --ink: #f8fafc;
    --muted: #94a3b8; --pass: #10b981; --fail: #ef4444; --amber: #f59e0b;
  }
  * { box-sizing: border-box; }
  body { margin: 0; padding: 32px 24px 64px; background: var(--bg); color: var(--ink);
         font: 14px/1.5 -apple-system, BlinkMacSystemFont, "SF Pro Text", system-ui, sans-serif; }
  .wrap { max-width: 1160px; margin: 0 auto; }
  header { border-bottom: 1px solid var(--line); padding-bottom: 20px; margin-bottom: 24px; }
  h1 { margin: 0 0 6px; font-size: 28px; letter-spacing: -0.02em; }
  .sub { color: var(--muted); margin: 0; }
  .caveat { margin-top: 12px; padding: 10px 14px; background: rgba(245,158,11,0.1); border-left: 3px solid var(--amber); color: #fde68a; font-size: 13px; }
  .kpis { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 14px; margin-bottom: 28px; }
  .kpi { background: var(--panel); border: 1px solid var(--line); border-radius: 8px; padding: 16px; }
  .kpi .lbl { color: var(--muted); font-size: 12px; text-transform: uppercase; letter-spacing: 0.06em; }
  .kpi .val { font-size: 28px; font-weight: 700; margin: 4px 0; font-variant-numeric: tabular-nums; }
  .kpi .val.win { color: var(--pass); }
  .kpi .note { color: var(--muted); font-size: 12px; }
  h2 { font-size: 16px; text-transform: uppercase; letter-spacing: 0.08em; color: var(--muted); margin: 28px 0 12px; }
  .card { background: var(--panel); border: 1px solid var(--line); border-radius: 8px; overflow-x: auto; }
  table { width: 100%; border-collapse: collapse; font-size: 13px; }
  th, td { padding: 9px 12px; border-bottom: 1px solid var(--line); text-align: left; }
  th { color: var(--muted); font-weight: 600; font-size: 11px; text-transform: uppercase; letter-spacing: 0.05em; }
  tr:last-child td { border-bottom: none; }
  .mono { font-family: ui-monospace, "SF Mono", Menlo, monospace; font-size: 12px; }
  .num { text-align: right; font-family: ui-monospace, "SF Mono", Menlo, monospace; font-variant-numeric: tabular-nums; }
  .accent { color: #38bdf8; }
  .win { color: var(--pass); font-weight: 600; }
  .muted { color: var(--muted); }
  .bar-track { width: 88px; height: 8px; background: #0f172a; border-radius: 4px; overflow: hidden; }
  .bar-fill { height: 100%; background: var(--pass); border-radius: 4px; }
  .bar-fill.mem { background: #38bdf8; }
  .pill { display: inline-block; padding: 2px 7px; border-radius: 4px; font: 700 11px ui-monospace, monospace; }
  .pill.pass { background: rgba(16,185,129,0.18); color: var(--pass); }
  .pill.fail { background: rgba(239,68,68,0.18); color: var(--fail); }
</style>
</head>
<body>
<div class="wrap">
  <header>
    <h1>bffmpeg — Pure-Blood FFmpeg Rewrite</h1>
    <p class="sub">Milestone 1 Instrumented Verification &amp; 3-Way Benchmark Report · Zero C/libav* dependencies (<code>libSystem.B.dylib</code> only)</p>
    <div class="caveat"><strong>Architecture disclosure:</strong> ${bench.host.caveat}</div>
  </header>

  <section class="kpis">
    <div class="kpi">
      <div class="lbl">Standalone Binary Size</div>
      <div class="val win">${bench.binarySize.bffmpegMb} MB</div>
      <div class="note">${bench.binarySize.smallerFactor}× smaller than ffmpeg + libav* (${bench.binarySize.ffmpegCoreTotalMb} MB)</div>
    </div>
    <div class="kpi">
      <div class="lbl">Mean Speedup (${bench.runsPerWorkload} runs)</div>
      <div class="val win">${avgSpeedup}×</div>
      <div class="note">${bench.workloads.filter((w) => w.fasterWin).length}/${bench.workloads.length} workloads faster than host ffmpeg</div>
    </div>
    <div class="kpi">
      <div class="lbl">Mean Peak RSS Reduction</div>
      <div class="val win">${avgMem}×</div>
      <div class="note">${bench.workloads.filter((w) => w.memoryWin).length}/${bench.workloads.length} workloads lower peak RSS</div>
    </div>
    <div class="kpi">
      <div class="lbl">FATE Covered Suite</div>
      <div class="val win">${fate.coveredPassed}/${fate.coveredTotal}</div>
      <div class="note">${fate.coveredPassRate}% pass rate · Upstream denominator: ${fate.upstreamTotalRefs.toLocaleString()} refs</div>
    </div>
  </section>

  <h2>3-Way Head-to-Head Benchmark (Size, Speed, Peak RSS)</h2>
  <div class="card">
    <table>
      <thead>
        <tr>
          <th>Workload</th><th class="num">ffmpeg ms</th><th class="num">bffmpeg ms</th><th class="num">Speedup</th><th>Ratio</th>
          <th class="num">ffmpeg RSS</th><th class="num">bffmpeg RSS</th><th class="num">Mem X</th><th>Ratio</th>
        </tr>
      </thead>
      <tbody>${rowsHtml}</tbody>
    </table>
  </div>

  <h2>FFmpeg FATE Conformance Scoreboard (${fate.coveredPassed}/${fate.coveredTotal} Covered)</h2>
  <div class="card">
    <table>
      <thead>
        <tr><th>Status</th><th>Suite</th><th>Test</th><th>Reference</th><th class="num">Time</th><th>Evidence</th></tr>
      </thead>
      <tbody>${fateHtml}</tbody>
    </table>
  </div>
</div>
</body>
</html>`;

writeFileSync(path.join(ROOT, "report.html"), html);
console.log(`Wrote ${path.join(ROOT, "report.html")}`);

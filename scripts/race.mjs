#!/usr/bin/env node
// One-command side-by-side proof: runs ./bffmpeg and system ffmpeg on your own file
// (or a built-in 10s stereo WAV if no file is passed), locks their MD5 checksums as identical,
// and prints standalone binary size, median runtime, and peak RSS memory in three lines.

import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, statSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { findFfmpeg } from "./find-ffmpeg.mjs";

const ROOT = process.cwd();
const BFFMPEG = path.join(ROOT, "bffmpeg");
if (!existsSync(BFFMPEG)) {
  console.error("bffmpeg binary not found. Build it first: BLOOD_CPU=native blood build --opt 3 --lto thin -o bffmpeg && strip bffmpeg");
  process.exit(1);
}

const FFMPEG = findFfmpeg();
const RACE_DIR = path.join(ROOT, ".tmp", "race");
mkdirSync(RACE_DIR, { recursive: true });

let inputPath = process.argv[2] || "";
if (!inputPath) {
  inputPath = path.join(RACE_DIR, "sample_10s.wav");
  if (!existsSync(inputPath)) {
    execFileSync(
      FFMPEG,
      ["-v", "error", "-y", "-f", "lavfi", "-i", "sine=frequency=440:sample_rate=44100:duration=10", "-ac", "2", "-c:a", "pcm_s16le", inputPath],
      { stdio: ["ignore", "pipe", "pipe"] }
    );
  }
} else if (!existsSync(inputPath)) {
  console.error(`Input file not found: ${inputPath}`);
  process.exit(1);
}

const ext = path.extname(inputPath).toLowerCase();
const isMp4 = ext === ".mp4" || ext === ".mov" || ext === ".m4a";
const ffArgs = isMp4
  ? ["-v", "error", "-i", inputPath, "-map", "0:v", "-c", "copy", "-f", "md5", "-"]
  : ["-v", "error", "-i", inputPath, "-f", "md5", "-"];
const bfArgs = isMp4
  ? ["-loglevel", "error", "-i", inputPath, "-map", "0:v", "-c", "copy", "-f", "md5", "-"]
  : ["-loglevel", "error", "-i", inputPath, "-f", "md5", "-"];

function execQuiet(bin, args) {
  return execFileSync(bin, args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 60000 }).trim();
}

function runTimed(bin, args) {
  const isMac = os.platform() === "darwin";
  const timeCmd = isMac ? "/usr/bin/time -l" : "/usr/bin/time -v";
  const escaped = [bin, ...args].map((a) => `'${a.replace(/'/g, "'\\''")}'`).join(" ");
  const t0 = performance.now();
  const out = execFileSync("/bin/sh", ["-c", `(${timeCmd} ${escaped} >/dev/null) 2>&1`], {
    encoding: "utf8",
    timeout: 60000,
  });
  const wallMs = performance.now() - t0;
  let rssBytes = 0;
  if (isMac) {
    const m = out.match(/(\d+)\s+maximum resident set size/);
    if (m) rssBytes = Number(m[1]);
  } else {
    const m = out.match(/Maximum resident set size \(kbytes\):\s*(\d+)/);
    if (m) rssBytes = Number(m[1]) * 1024;
  }
  return { wallMs, rssBytes };
}

function median(xs) {
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 === 1 ? s[m] : (s[m - 1] + s[m]) / 2;
}

const ffHash = execQuiet(FFMPEG, ffArgs);
const bfHash = execQuiet(BFFMPEG, bfArgs);
const matched = ffHash === bfHash;

const ffMsArr = [], bfMsArr = [], ffRssArr = [], bfRssArr = [];
for (let i = 0; i < 5; i++) {
  if (i % 2 === 0) {
    const f = runTimed(FFMPEG, ffArgs); const b = runTimed(BFFMPEG, bfArgs);
    ffMsArr.push(f.wallMs); ffRssArr.push(f.rssBytes);
    bfMsArr.push(b.wallMs); bfRssArr.push(b.rssBytes);
  } else {
    const b = runTimed(BFFMPEG, bfArgs); const f = runTimed(FFMPEG, ffArgs);
    bfMsArr.push(b.wallMs); bfRssArr.push(b.rssBytes);
    ffMsArr.push(f.wallMs); ffRssArr.push(f.rssBytes);
  }
}

const ffMs = +median(ffMsArr).toFixed(1);
const bfMs = +median(bfMsArr).toFixed(1);
const ffRssMb = +(median(ffRssArr) / (1024 * 1024)).toFixed(2);
const bfRssMb = +(median(bfRssArr) / (1024 * 1024)).toFixed(2);

const bfBytes = statSync(BFFMPEG).size;
const ffReal = execQuiet("readlink", ["-f", FFMPEG]);
let ffCoreBytes = statSync(ffReal).size;
const libDir = path.resolve(path.dirname(ffReal), "..", "lib");
if (existsSync(libDir)) {
  for (const name of readdirSync(libDir)) {
    if (/^lib(av|sw|postproc).*\.\d+\.\d+\.\d+\.(dylib|so)$/.test(name)) {
      ffCoreBytes += statSync(path.join(libDir, name)).size;
    }
  }
}

const bfMb = +(bfBytes / (1024 * 1024)).toFixed(2);
const ffMb = +(ffCoreBytes / (1024 * 1024)).toFixed(2);
const sizeRatio = +(ffCoreBytes / Math.max(bfBytes, 1)).toFixed(2);
const speedRatio = +(ffMs / Math.max(bfMs, 0.1)).toFixed(2);
const memRatio = +(ffRssMb / Math.max(bfRssMb, 0.01)).toFixed(2);
const inputMb = (statSync(inputPath).size / (1024 * 1024)).toFixed(2);
const relInput = path.relative(ROOT, inputPath) || inputPath;

const summary = {
  generatedAt: new Date().toISOString(),
  input: relInput,
  inputMb: Number(inputMb),
  ffmpegPath: FFMPEG,
  ffmpegHash: ffHash,
  bffmpegHash: bfHash,
  matched,
  bffmpegMb: bfMb,
  ffmpegCoreMb: ffMb,
  sizeRatio,
  bffmpegMs: bfMs,
  ffmpegMs: ffMs,
  speedRatio,
  bffmpegRssMb: bfRssMb,
  ffmpegRssMb: ffRssMb,
  memRatio,
};
mkdirSync(path.join(ROOT, ".100x"), { recursive: true });
writeFileSync(path.join(ROOT, ".100x", "race-latest.json"), JSON.stringify(summary, null, 2));

console.log(`bffmpeg vs ffmpeg — side-by-side proof`);
console.log(`Input:   ${relInput} (${inputMb} MB)`);
console.log(`ffmpeg:  ${ffHash}`);
console.log(`bffmpeg: ${bfHash}  [${matched ? "IDENTICAL · BIT-EXACT" : "MISMATCH"}]`);
console.log(`Size:    ${bfMb.toFixed(2)} MB standalone vs ${ffMb.toFixed(2)} MB ffmpeg+libav* (${sizeRatio.toFixed(2)}x smaller)`);
console.log(`Time:    ${bfMs.toFixed(1)} ms vs ${ffMs.toFixed(1)} ms (${speedRatio >= 1 ? `${speedRatio.toFixed(2)}x faster` : `${speedRatio.toFixed(2)}x — ffmpeg faster`})`);
console.log(`Memory:  ${bfRssMb.toFixed(2)} MB vs ${ffRssMb.toFixed(2)} MB peak RSS (${memRatio.toFixed(2)}x less RAM)`);

process.exit(matched ? 0 : 1);

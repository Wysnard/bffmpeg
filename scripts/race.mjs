#!/usr/bin/env node
// One-command side-by-side proof: runs ./bffmpeg and system ffmpeg on your own file
// (or a built-in 10s stereo WAV if no file is passed), locks their MD5 checksums as identical,
// and prints standalone binary size (using ldd on Linux / otool -L on macOS), median runtime, and peak RSS.

import { execFileSync, spawnSync } from "node:child_process";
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

function runSafe(bin, args) {
  const r = spawnSync(bin, args, { encoding: "utf8", timeout: 60000 });
  if (r.error) return { ok: false, stdout: "", stderr: r.error.message };
  if (r.status !== 0) return { ok: false, stdout: (r.stdout || "").trim(), stderr: (r.stderr || "").trim() };
  return { ok: true, stdout: (r.stdout || "").trim(), stderr: (r.stderr || "").trim() };
}

const ext = path.extname(inputPath).toLowerCase();
const isMp4 = ext === ".mp4" || ext === ".mov" || ext === ".m4a";
const isAudio = [".flac", ".wav", ".aiff", ".aif", ".aifc", ".au"].includes(ext);
const isLosslessImg = [".png", ".bmp", ".ppm", ".pgm", ".qoi", ".tga", ".tif", ".tiff"].includes(ext);
const isLossyImg = [".jpg", ".jpeg", ".webp", ".gif"].includes(ext);

if (isLossyImg) {
  console.error(`Cannot run bit-exact MD5 race on '${path.basename(inputPath)}' (${ext} decoders vary in IDCT/palette rounding across implementations). Pass a lossless audio, video, image, or MP4/MOV file.`);
  process.exit(1);
}

let ffArgs, bfArgs, streamDesc;
if (isMp4) {
  const probeR = runSafe(BFFMPEG, ["probe", "--json", inputPath]);
  if (!probeR.ok) {
    console.error(`Cannot race '${inputPath}': ${probeR.stderr || "unsupported input"}`);
    process.exit(1);
  }
  const p = JSON.parse(probeR.stdout);
  const streams = p.streams || [];
  const hasV = streams.some((s) => s.codec_type === "video");
  const hasA = streams.some((s) => s.codec_type === "audio");
  const mapArgs = [];
  const descParts = [];
  if (hasV) {
    mapArgs.push("-map", "0:v:0");
    descParts.push("video (0:v:0)");
  }
  if (hasA) {
    mapArgs.push("-map", "0:a:0");
    descParts.push("audio (0:a:0)");
  }
  if (mapArgs.length === 0) {
    mapArgs.push("-map", "0:0");
    descParts.push("stream 0:0");
  }
  streamDesc = `${descParts.join(" + ")} (stream-copy packets)`;
  ffArgs = ["-v", "error", "-i", inputPath, ...mapArgs, "-c", "copy", "-f", "md5", "-"];
  bfArgs = ["-loglevel", "error", "-i", inputPath, ...mapArgs, "-c", "copy", "-f", "md5", "-"];
} else if (isLosslessImg) {
  streamDesc = "video (rgb24 decoded frame)";
  ffArgs = ["-v", "error", "-i", inputPath, "-pix_fmt", "rgb24", "-f", "md5", "-"];
  bfArgs = ["-loglevel", "error", "-i", inputPath, "-pix_fmt", "rgb24", "-f", "md5", "-"];
} else if (isAudio) {
  streamDesc = "audio stream (-map 0:a)";
  ffArgs = ["-v", "error", "-i", inputPath, "-map", "0:a", "-f", "md5", "-"];
  bfArgs = ["-loglevel", "error", "-i", inputPath, "-map", "0:a", "-f", "md5", "-"];
} else {
  streamDesc = "decoded media stream";
  ffArgs = ["-v", "error", "-i", inputPath, "-f", "md5", "-"];
  bfArgs = ["-loglevel", "error", "-i", inputPath, "-f", "md5", "-"];
}

const bfCheck = runSafe(BFFMPEG, bfArgs);
if (!bfCheck.ok) {
  console.error(`Cannot race '${inputPath}': ${bfCheck.stderr || "bffmpeg refused input"}`);
  process.exit(1);
}
const ffCheck = runSafe(FFMPEG, ffArgs);
if (!ffCheck.ok) {
  console.error(`ffmpeg failed on '${inputPath}': ${ffCheck.stderr || "unknown error"}`);
  process.exit(1);
}

const ffHash = ffCheck.stdout;
const bfHash = bfCheck.stdout;
const matched = ffHash === bfHash;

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

function measureFfmpegCoreBytes(ffBin) {
  const ffReal = runSafe("readlink", ["-f", ffBin]).stdout || ffBin;
  const binBytes = statSync(ffReal).size;
  let libBytes = 0;
  const seen = new Set();

  if (os.platform() === "linux") {
    const ldd = runSafe("ldd", [ffReal]);
    if (ldd.ok) {
      for (const line of ldd.stdout.split("\n")) {
        const m = line.match(/lib(av|sw|postproc)[^\s]+\s+=>\s+(\/\S+)/);
        if (m && !seen.has(m[2]) && existsSync(m[2])) {
          seen.add(m[2]);
          const real = runSafe("readlink", ["-f", m[2]]).stdout || m[2];
          libBytes += statSync(real).size;
        }
      }
    }
  } else if (os.platform() === "darwin") {
    const ot = runSafe("otool", ["-L", ffReal]);
    if (ot.ok) {
      for (const line of ot.stdout.split("\n").slice(1)) {
        const p = line.trim().split(" ")[0];
        if (/lib(av|sw|postproc)/.test(p) && existsSync(p) && !seen.has(p)) {
          seen.add(p);
          const real = runSafe("readlink", ["-f", p]).stdout || p;
          libBytes += statSync(real).size;
        }
      }
    }
    if (libBytes === 0) {
      const libDir = path.resolve(path.dirname(ffReal), "..", "lib");
      if (existsSync(libDir)) {
        for (const name of readdirSync(libDir)) {
          if (/^lib(av|sw|postproc).*\.\d+\.\d+\.\d+\.dylib$/.test(name)) {
            libBytes += statSync(path.join(libDir, name)).size;
          }
        }
      }
    }
  }
  return { binBytes, libBytes, totalBytes: binBytes + libBytes };
}

const bfBytes = statSync(BFFMPEG).size;
const ffSizeInfo = measureFfmpegCoreBytes(FFMPEG);
const bfMb = +(bfBytes / (1024 * 1024)).toFixed(2);
const ffMb = +(ffSizeInfo.totalBytes / (1024 * 1024)).toFixed(2);
const hasSharedLibs = ffSizeInfo.libBytes > 0;
const sizeRatio = hasSharedLibs ? +(ffSizeInfo.totalBytes / Math.max(bfBytes, 1)).toFixed(2) : null;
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
  hasSharedLibs,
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
console.log(`Input:   ${relInput} (${inputMb} MB) · ${streamDesc}`);
console.log(`ffmpeg:  ${ffHash}`);
console.log(`bffmpeg: ${bfHash}  [${matched ? "IDENTICAL · BIT-EXACT" : "MISMATCH"}]`);
if (hasSharedLibs) {
  console.log(`Size:    ${bfMb.toFixed(2)} MB standalone vs ${ffMb.toFixed(2)} MB ffmpeg+libav* (${sizeRatio.toFixed(2)}x smaller)`);
} else {
  console.log(`Size:    ${bfMb.toFixed(2)} MB standalone vs ${ffMb.toFixed(2)} MB ffmpeg executable (shared libav* libraries not found)`);
}
console.log(`Time:    ${bfMs.toFixed(1)} ms vs ${ffMs.toFixed(1)} ms (${speedRatio >= 1 ? `${speedRatio.toFixed(2)}x faster` : `${speedRatio.toFixed(2)}x — ffmpeg faster`})`);
console.log(`Memory:  ${bfRssMb.toFixed(2)} MB vs ${ffRssMb.toFixed(2)} MB peak RSS (${memRatio.toFixed(2)}x less RAM)`);

process.exit(matched ? 0 : 1);

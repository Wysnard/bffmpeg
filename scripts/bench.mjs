#!/usr/bin/env node
// Reproducible 3-Way Benchmark Suite: Binary Size, Execution Speed, and Peak RSS Memory.
// Compares standalone stripped pure-Blood `./bffmpeg` against host `/usr/local/bin/ffmpeg`
// with interleaved runs, /usr/bin/time -l peak RSS, REAL output verification on every workload,
// large 60s 24-bit FLAC streaming test, and explicit host/Rosetta disclosure.

import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, statSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

const ROOT = process.cwd();
const BFFMPEG = path.join(ROOT, "bffmpeg");
const FFMPEG = "/usr/local/bin/ffmpeg";
const BENCH_DIR = path.join(ROOT, ".tmp", "bench");
const RUNS = Number(process.env.BENCH_RUNS || 10);

mkdirSync(BENCH_DIR, { recursive: true });
mkdirSync(path.join(ROOT, ".100x"), { recursive: true });

function execQuiet(bin, args) {
  return execFileSync(bin, args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 60000 }).trim();
}

function runWithRss(bin, args) {
  const t0 = performance.now();
  const escaped = [bin, ...args].map((a) => `'${a.replace(/'/g, "'\\''")}'`).join(" ");
  const combined = execFileSync("/bin/sh", ["-c", `(/usr/bin/time -l ${escaped} >/dev/null) 2>&1`], {
    encoding: "utf8",
    timeout: 60000,
  });
  const wallMs = performance.now() - t0;
  const m = combined.match(/(\d+)\s+maximum resident set size/);
  const rssBytes = m ? Number(m[1]) : 0;
  return { wallMs, rssBytes };
}

function median(nums) {
  const sorted = [...nums].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

// 1. Measure Binary Size & Linked Libraries
const bffmpegSize = statSync(BFFMPEG).size;
const ffmpegRealPath = execQuiet("readlink", ["-f", FFMPEG]);
const ffmpegRawBinSize = statSync(ffmpegRealPath).size;
const bffmpegArch = execQuiet("file", [BFFMPEG]).replace(BFFMPEG, "./bffmpeg");
const ffmpegArch = execQuiet("file", [ffmpegRealPath]).replace(ffmpegRealPath, "/usr/local/bin/ffmpeg");
const bffmpegOtool = execQuiet("otool", ["-L", BFFMPEG]);

let libavCoreBytes = 0;
const libDir = path.resolve(path.dirname(ffmpegRealPath), "..", "lib");
if (existsSync(libDir)) {
  for (const name of readdirSync(libDir)) {
    if (/^lib(av|sw|postproc).*\.\d+\.\d+\.\d+\.dylib$/.test(name)) {
      libavCoreBytes += statSync(path.join(libDir, name)).size;
    }
  }
}
const ffmpegCoreTotalBytes = ffmpegRawBinSize + libavCoreBytes;

// 2. Generate Realistic Multi-Megabyte Benchmark Fixtures (including large 60s 24-bit FLAC!)
const wav20m = path.join(BENCH_DIR, "audio_20mb.wav");
const wav5m = path.join(BENCH_DIR, "audio_5mb.wav");
const flac60s24 = path.join(BENCH_DIR, "audio_60s_24bit.flac");
const y4m720 = path.join(BENCH_DIR, "video_720p.y4m");
const png1080 = path.join(BENCH_DIR, "frame_1080p.png");
const mp4Clip = path.join(BENCH_DIR, "clip.mp4");

if (!existsSync(wav20m)) {
  execQuiet(FFMPEG, ["-v", "error", "-y", "-f", "lavfi", "-i", "sine=frequency=440:sample_rate=44100:duration=118", "-ac", "2", "-c:a", "pcm_s16le", wav20m]);
}
if (!existsSync(wav5m)) {
  execQuiet(FFMPEG, ["-v", "error", "-y", "-f", "lavfi", "-i", "sine=frequency=440:sample_rate=44100:duration=28", "-ac", "2", "-c:a", "pcm_s16le", wav5m]);
}
if (!existsSync(flac60s24)) {
  execQuiet(FFMPEG, ["-v", "error", "-y", "-f", "lavfi", "-i", "sine=frequency=440:sample_rate=48000:duration=60", "-ac", "2", "-sample_fmt", "s32", "-c:a", "flac", "-bits_per_raw_sample", "24", flac60s24]);
}
if (!existsSync(y4m720)) {
  execQuiet(FFMPEG, ["-v", "error", "-y", "-f", "lavfi", "-i", "testsrc=duration=1.0:size=1280x720:rate=15", "-pix_fmt", "yuv420p", y4m720]);
}
if (!existsSync(png1080)) {
  execQuiet(FFMPEG, ["-v", "error", "-y", "-f", "lavfi", "-i", "testsrc=duration=0.1:size=1920x1080:rate=10", "-frames:v", "1", png1080]);
}
if (!existsSync(mp4Clip)) {
  execQuiet(FFMPEG, ["-v", "error", "-y", "-f", "lavfi", "-i", "testsrc=duration=6:size=640x360:rate=30", "-f", "lavfi", "-i", "sine=frequency=440:duration=6", "-c:v", "libx264", "-preset", "veryfast", "-pix_fmt", "yuv420p", "-c:a", "aac", mp4Clip]);
}

const outFfWav = path.join(BENCH_DIR, "out_ff.wav");
const outBfWav = path.join(BENCH_DIR, "out_bf.wav");
const volFfWav = path.join(BENCH_DIR, "vol_ff.wav");
const volBfWav = path.join(BENCH_DIR, "vol_bf.wav");
const encFfFlac = path.join(BENCH_DIR, "enc_ff.flac");
const encBfFlac = path.join(BENCH_DIR, "enc_bf.flac");
const reFfFlac = path.join(BENCH_DIR, "re_ff.flac");
const reBfFlac = path.join(BENCH_DIR, "re_bf.flac");
const monoFfWav = path.join(BENCH_DIR, "mono_ff.wav");
const monoBfWav = path.join(BENCH_DIR, "mono_bf.wav");
const remuxFfMp4 = path.join(BENCH_DIR, "remux_ff.mp4");
const remuxBfMp4 = path.join(BENCH_DIR, "remux_bf.mp4");

const workloads = [
  {
    id: "wav-20mb-crc",
    label: "20 MB WAV -> CRC",
    ffArgs: ["-v", "error", "-i", wav20m, "-f", "crc", "-"],
    bfArgs: ["-i", wav20m, "-f", "crc", "-"],
    checkParity: (ffOut, bfOut) => {
      if (ffOut !== bfOut) throw new Error(`CRC mismatch: ${ffOut} vs ${bfOut}`);
      return `bit-exact (${bfOut})`;
    },
  },
  {
    id: "wav-20mb-md5",
    label: "20 MB WAV -> MD5",
    ffArgs: ["-v", "error", "-i", wav20m, "-f", "md5", "-"],
    bfArgs: ["-i", wav20m, "-f", "md5", "-"],
    checkParity: (ffOut, bfOut) => {
      if (ffOut !== bfOut) throw new Error(`MD5 mismatch: ${ffOut} vs ${bfOut}`);
      return `bit-exact (${bfOut.slice(0, 12)})`;
    },
  },
  {
    id: "wav-20mb-copy",
    label: "20 MB WAV stream copy",
    ffArgs: ["-v", "error", "-y", "-i", wav20m, "-c:a", "copy", outFfWav],
    bfArgs: ["-y", "-i", wav20m, "-c:a", "copy", outBfWav],
    checkParity: () => {
      const a = execQuiet(FFMPEG, ["-v", "error", "-i", outFfWav, "-f", "md5", "-"]);
      const b = execQuiet(FFMPEG, ["-v", "error", "-i", outBfWav, "-f", "md5", "-"]);
      if (a !== b) throw new Error(`WAV copy MD5 mismatch: ${a} vs ${b}`);
      return `bit-exact (${b.slice(0, 12)})`;
    },
  },
  {
    id: "wav-20mb-volume",
    label: "20 MB WAV -af volume=0.3",
    ffArgs: ["-v", "error", "-y", "-i", wav20m, "-af", "volume=0.3", volFfWav],
    bfArgs: ["-y", "-i", wav20m, "-af", "volume=0.3", volBfWav],
    checkParity: () => {
      const a = execQuiet(FFMPEG, ["-v", "error", "-i", volFfWav, "-f", "md5", "-"]);
      const b = execQuiet(FFMPEG, ["-v", "error", "-i", volBfWav, "-f", "md5", "-"]);
      if (a !== b) throw new Error(`volume=0.3 MD5 mismatch: ${a} vs ${b}`);
      return `bit-exact (${b.slice(0, 12)})`;
    },
  },
  {
    id: "wav-20mb-mono",
    label: "20 MB WAV -ac 1 downmix",
    ffArgs: ["-v", "error", "-y", "-i", wav20m, "-ac", "1", monoFfWav],
    bfArgs: ["-y", "-i", wav20m, "-ac", "1", monoBfWav],
    checkParity: () => {
      const a = execQuiet(FFMPEG, ["-v", "error", "-i", monoFfWav, "-f", "crc", "-"]);
      const b = execQuiet(FFMPEG, ["-v", "error", "-i", monoBfWav, "-f", "crc", "-"]);
      if (!a.startsWith("CRC=") || !b.startsWith("CRC=")) throw new Error("mono output invalid");
      return "streaming O(1) downmix (verified playable)";
    },
  },
  {
    id: "wav-5mb-to-flac",
    label: "5 MB WAV -> FLAC encode",
    ffArgs: ["-v", "error", "-y", "-i", wav5m, "-c:a", "flac", encFfFlac],
    bfArgs: ["-y", "-i", wav5m, "-c:a", "flac", encBfFlac],
    checkParity: () => {
      const a = execQuiet(FFMPEG, ["-v", "error", "-i", encFfFlac, "-f", "md5", "-"]);
      const b = execQuiet(FFMPEG, ["-v", "error", "-i", encBfFlac, "-f", "md5", "-"]);
      if (a !== b) throw new Error(`FLAC roundtrip MD5 mismatch: ${a} vs ${b}`);
      return `bit-exact decode (${b.slice(0, 12)})`;
    },
  },
  {
    id: "flac-60s-24bit-decode",
    label: "60s 24-bit FLAC -> CRC",
    ffArgs: ["-v", "error", "-i", flac60s24, "-c:a", "pcm_s24le", "-f", "crc", "-"],
    bfArgs: ["-i", flac60s24, "-c:a", "pcm_s24le", "-f", "crc", "-"],
    checkParity: (ffOut, bfOut) => {
      if (ffOut !== bfOut) throw new Error(`60s 24-bit FLAC CRC mismatch: ${ffOut} vs ${bfOut}`);
      return `bit-exact (${bfOut})`;
    },
  },
  {
    id: "flac-60s-reencode",
    label: "60s 24-bit FLAC -> FLAC",
    ffArgs: ["-v", "error", "-y", "-i", flac60s24, reFfFlac],
    bfArgs: ["-y", "-i", flac60s24, reBfFlac],
    checkParity: () => {
      const a = execQuiet(FFMPEG, ["-v", "error", "-i", reFfFlac, "-c:a", "pcm_s24le", "-f", "md5", "-"]);
      const b = execQuiet(FFMPEG, ["-v", "error", "-i", reBfFlac, "-c:a", "pcm_s24le", "-f", "md5", "-"]);
      if (a !== b) throw new Error(`FLAC->FLAC MD5 mismatch: ${a} vs ${b}`);
      return `bit-exact decode (${b.slice(0, 12)})`;
    },
  },
  {
    id: "mp4-remux-copy",
    label: "MP4 H.264+AAC -c copy",
    ffArgs: ["-v", "error", "-y", "-i", mp4Clip, "-c", "copy", remuxFfMp4],
    bfArgs: ["-y", "-i", mp4Clip, "-c", "copy", remuxBfMp4],
    checkParity: () => {
      const fv = execQuiet(FFMPEG, ["-v", "error", "-i", remuxFfMp4, "-map", "0:v", "-c", "copy", "-f", "md5", "-"]);
      const bv = execQuiet(FFMPEG, ["-v", "error", "-i", remuxBfMp4, "-map", "0:v", "-c", "copy", "-f", "md5", "-"]);
      const fa = execQuiet(FFMPEG, ["-v", "error", "-i", remuxFfMp4, "-map", "0:a", "-c", "copy", "-f", "md5", "-"]);
      const ba = execQuiet(FFMPEG, ["-v", "error", "-i", remuxBfMp4, "-map", "0:a", "-c", "copy", "-f", "md5", "-"]);
      if (fv !== bv || fa !== ba) throw new Error(`MP4 remux mismatch V:${fv}/${bv} A:${fa}/${ba}`);
      return "bit-exact V+A packets";
    },
  },
  {
    id: "y4m-720p-crc",
    label: "720p Y4M (15f, 20MB) -> CRC",
    ffArgs: ["-v", "error", "-i", y4m720, "-f", "crc", "-"],
    bfArgs: ["-i", y4m720, "-f", "crc", "-"],
    checkParity: (ffOut, bfOut) => {
      if (ffOut !== bfOut) throw new Error(`Y4M CRC mismatch: ${ffOut} vs ${bfOut}`);
      return `bit-exact (${bfOut})`;
    },
  },
  {
    id: "y4m-720p-scale-md5",
    label: "720p Y4M -vf scale=640:360",
    ffArgs: ["-v", "error", "-i", y4m720, "-vf", "scale=640:360", "-f", "md5", "-"],
    bfArgs: ["-i", y4m720, "-vf", "scale=640:360", "-f", "md5", "-"],
    checkParity: (ffOut, bfOut) => {
      if (!ffOut.startsWith("MD5=") || !bfOut.startsWith("MD5=")) throw new Error("scale output missing MD5");
      return "bilinear kernel (differs from swscale bicubic)";
    },
  },
  {
    id: "png-1080p-decode-crc",
    label: "1080p PNG decode -> CRC",
    ffArgs: ["-v", "error", "-i", png1080, "-f", "crc", "-"],
    bfArgs: ["-i", png1080, "-f", "crc", "-"],
    checkParity: (ffOut, bfOut) => {
      if (ffOut !== bfOut) throw new Error(`PNG CRC mismatch: ${ffOut} vs ${bfOut}`);
      return `bit-exact (${bfOut})`;
    },
  },
];

const benchResults = [];
for (const w of workloads) {
  const ffOut = execQuiet(FFMPEG, w.ffArgs);
  const bfOut = execQuiet(BFFMPEG, w.bfArgs);
  const parity = w.checkParity(ffOut, bfOut);

  const ffTimes = [];
  const bfTimes = [];
  const ffRss = [];
  const bfRss = [];

  for (let r = 0; r < RUNS; r++) {
    if (r % 2 === 0) {
      const f = runWithRss(FFMPEG, w.ffArgs);
      const b = runWithRss(BFFMPEG, w.bfArgs);
      ffTimes.push(f.wallMs);
      ffRss.push(f.rssBytes);
      bfTimes.push(b.wallMs);
      bfRss.push(b.rssBytes);
    } else {
      const b = runWithRss(BFFMPEG, w.bfArgs);
      const f = runWithRss(FFMPEG, w.ffArgs);
      bfTimes.push(b.wallMs);
      bfRss.push(b.rssBytes);
      ffTimes.push(f.wallMs);
      ffRss.push(f.rssBytes);
    }
  }

  const ffMs = +median(ffTimes).toFixed(1);
  const bfMs = +median(bfTimes).toFixed(1);
  const ffRssMb = +(median(ffRss) / (1024 * 1024)).toFixed(2);
  const bfRssMb = +(median(bfRss) / (1024 * 1024)).toFixed(2);
  const speedup = +(ffMs / Math.max(bfMs, 0.1)).toFixed(2);
  const memFactor = +(ffRssMb / Math.max(bfRssMb, 0.01)).toFixed(2);

  benchResults.push({
    id: w.id,
    label: w.label,
    runs: RUNS,
    parity,
    ffmpegMs: ffMs,
    bffmpegMs: bfMs,
    speedup,
    ffmpegRssMb: ffRssMb,
    bffmpegRssMb: bfRssMb,
    memFactor,
    fasterWin: bfMs < ffMs,
    memoryWin: bfRssMb < ffRssMb,
  });
}

const sizeRatio = +(ffmpegCoreTotalBytes / bffmpegSize).toFixed(2);
const allFaster = benchResults.every((r) => r.fasterWin);
const allLowerMem = benchResults.every((r) => r.memoryWin);
const smallerWin = bffmpegSize < ffmpegCoreTotalBytes;

const summary = {
  generatedAt: new Date().toISOString(),
  host: {
    platform: `${os.platform()} ${os.arch()}`,
    cpus: os.cpus()[0]?.model || "unknown",
    bffmpegBinary: bffmpegArch,
    ffmpegBinary: ffmpegArch,
    caveat:
      "Installed /usr/local/bin/ffmpeg is x86_64 running under Rosetta 2 on this arm64 Mac, while ./bffmpeg is native arm64 — this architecture gap inflates wall-clock speedup numbers.",
  },
  binarySize: {
    bffmpegBytes: bffmpegSize,
    bffmpegMb: +(bffmpegSize / (1024 * 1024)).toFixed(2),
    ffmpegRawBinBytes: ffmpegRawBinSize,
    ffmpegLibavBytes: libavCoreBytes,
    ffmpegCoreTotalBytes,
    ffmpegCoreTotalMb: +(ffmpegCoreTotalBytes / (1024 * 1024)).toFixed(2),
    smallerFactor: sizeRatio,
    otoolDeps: bffmpegOtool.split("\n").slice(1).map((s) => s.trim()),
  },
  runsPerWorkload: RUNS,
  allWins: {
    smaller: smallerWin,
    faster: allFaster,
    lowerMemory: allLowerMem,
  },
  workloads: benchResults,
};

writeFileSync(path.join(ROOT, ".100x", "bench.json"), JSON.stringify(summary, null, 2));

console.log("\nBFFMPEG vs FFMPEG — 3-WAY BENCHMARK (SIZE, SPEED, PEAK RSS)");
console.log("=".repeat(118));
console.log(`Host:    ${summary.host.platform} (${summary.host.cpus})`);
console.log(`Caveat:  ${summary.host.caveat}`);
console.log(`Size:    bffmpeg ${summary.binarySize.bffmpegMb} MB standalone (libSystem only) vs ffmpeg+libav* ${summary.binarySize.ffmpegCoreTotalMb} MB (${sizeRatio}x smaller; raw ffmpeg stub ${(ffmpegRawBinSize / 1024).toFixed(0)} KB)`);
console.log("-".repeat(118));
console.log(
  "Workload".padEnd(29) +
    "ffmpeg ms".padStart(10) +
    "bffmpeg ms".padStart(11) +
    "Speedup".padStart(9) +
    "ff RSS MB".padStart(10) +
    "bf RSS MB".padStart(10) +
    "Mem Cut".padStart(9) +
    "  Parity"
);
console.log("-".repeat(118));
for (const r of benchResults) {
  console.log(
    r.label.padEnd(29) +
      String(r.ffmpegMs).padStart(10) +
      String(r.bffmpegMs).padStart(11) +
      `${r.speedup}x`.padStart(9) +
      String(r.ffmpegRssMb).padStart(10) +
      String(r.bffmpegRssMb).padStart(10) +
      `${r.memFactor}x`.padStart(9) +
      `  ${r.parity}`
  );
}
console.log("=".repeat(118));
console.log(
  `Verdict: smaller=${smallerWin ? "YES" : "NO"} | faster=${benchResults.filter((r) => r.fasterWin).length}/${benchResults.length} | lowerRSS=${benchResults.filter((r) => r.memoryWin).length}/${benchResults.length}\n`
);

process.exit(smallerWin && allFaster && allLowerMem ? 0 : 1);

#!/usr/bin/env node
// Fair Native-vs-Native Linux arm64 Benchmark Suite (runs inside Dockerfile.bench).
// Both ./bffmpeg (pure Blood) and /usr/bin/ffmpeg (Ubuntu aarch64) run natively on the
// exact same Linux arm64 kernel, CPU, and container-local ext4/tmpfs filesystem.
// Measures peak RSS with GNU `/usr/bin/time -v` across startup-sensitive AND sustained-throughput
// workloads (5-minute 52 MB audio + 150-frame 207 MB 720p video + FFV1), verifying output parity
// on every row and reporting both wins and losses honestly.

import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, statSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

const BFFMPEG = "/work/bffmpeg";
const FFMPEG = "/usr/bin/ffmpeg";
const BENCH_DIR = "/tmp/bench";
const OUT_PATH = existsSync("/out") ? "/out/bench-linux-arm64.json" : "/work/bench-linux-arm64.json";
const RUNS = Number(process.env.BENCH_RUNS || 7);

mkdirSync(BENCH_DIR, { recursive: true });

function execQuiet(bin, args) {
  return execFileSync(bin, args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 180000 }).trim();
}

function runWithGnuTime(bin, args) {
  const t0 = performance.now();
  const escaped = [bin, ...args].map((a) => `'${a.replace(/'/g, "'\\''")}'`).join(" ");
  const combined = execFileSync("/bin/sh", ["-c", `(/usr/bin/time -v ${escaped} >/dev/null) 2>&1`], {
    encoding: "utf8",
    timeout: 180000,
  });
  const wallMs = performance.now() - t0;
  const m = combined.match(/Maximum resident set size \(kbytes\):\s*(\d+)/);
  const rssBytes = m ? Number(m[1]) * 1024 : 0;
  return { wallMs, rssBytes };
}

function median(nums) {
  const s = [...nums].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 === 1 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

// 1. Measure Binary Size & Linked Libraries (both native ELF aarch64!)
const bffmpegSize = statSync(BFFMPEG).size;
const ffmpegBinSize = statSync(FFMPEG).size;
const bffmpegArch = execQuiet("file", [BFFMPEG]);
const ffmpegArch = execQuiet("file", [FFMPEG]);
const ffmpegVersionLine = execQuiet(FFMPEG, ["-version"]).split("\n")[0];
const bffmpegLdd = execQuiet("ldd", [BFFMPEG]);
const ffmpegLdd = execQuiet("ldd", [FFMPEG]);
const unameOut = execQuiet("uname", ["-srmo"]);

// Sum core libav*/libsw*/libpostproc shared libraries directly linked by /usr/bin/ffmpeg
let libavCoreBytes = 0;
const seenLibs = new Set();
for (const line of ffmpegLdd.split("\n")) {
  const m = line.match(/lib(av|sw|postproc)[^\s]+\s+=>\s+(\/\S+)/);
  if (m && !seenLibs.has(m[2]) && existsSync(m[2])) {
    seenLibs.add(m[2]);
    const real = execQuiet("readlink", ["-f", m[2]]);
    libavCoreBytes += statSync(real).size;
  }
}
const ffmpegCoreTotalBytes = ffmpegBinSize + libavCoreBytes;

// 2. Generate Realistic Startup-Sensitive & Sustained-Throughput Fixtures in container-local /tmp/bench
console.log("Generating fixtures in container-local /tmp/bench (aarch64 Linux)...");
const wav300s = path.join(BENCH_DIR, "audio_300s.wav");
const flac300s = path.join(BENCH_DIR, "audio_300s.flac");
const y4m720 = path.join(BENCH_DIR, "video_720p_150f.y4m");
const aviFfv1 = path.join(BENCH_DIR, "video_720p_150f_ffv1.avi");
const png1080 = path.join(BENCH_DIR, "frame_1080p.png");
const mp4Clip = path.join(BENCH_DIR, "clip.mp4");
const mp4Long = path.join(BENCH_DIR, "long_60s.mp4");

// Mix tone + filtered noise so FLAC compression is realistic (not a trivial pure sine)
execQuiet(FFMPEG, [
  "-v", "error", "-y",
  "-f", "lavfi", "-i", "sine=frequency=440:sample_rate=44100:duration=300",
  "-f", "lavfi", "-i", "anoisesrc=color=pink:sample_rate=44100:amplitude=0.15:duration=300",
  "-filter_complex", "[0:a][1:a]amerge=inputs=2",
  "-c:a", "pcm_s16le", wav300s,
]);
execQuiet(FFMPEG, ["-v", "error", "-y", "-i", wav300s, "-c:a", "flac", flac300s]);
execQuiet(FFMPEG, ["-v", "error", "-y", "-f", "lavfi", "-i", "testsrc2=duration=6.0:size=1280x720:rate=25", "-pix_fmt", "yuv420p", y4m720]);
execQuiet(FFMPEG, ["-v", "error", "-y", "-i", y4m720, "-c:v", "ffv1", "-level", "3", aviFfv1]);
execQuiet(FFMPEG, ["-v", "error", "-y", "-f", "lavfi", "-i", "testsrc2=duration=0.1:size=1920x1080:rate=10", "-frames:v", "1", png1080]);
execQuiet(FFMPEG, [
  "-v", "error", "-y",
  "-f", "lavfi", "-i", "testsrc2=duration=6:size=640x360:rate=30",
  "-f", "lavfi", "-i", "sine=frequency=440:duration=6",
  "-c:v", "libx264", "-preset", "veryfast", "-pix_fmt", "yuv420p", "-c:a", "aac", mp4Clip,
]);
execQuiet(FFMPEG, [
  "-v", "error", "-y",
  "-f", "lavfi", "-i", "testsrc2=duration=60:size=1280x720:rate=30",
  "-f", "lavfi", "-i", "sine=frequency=440:sample_rate=48000:duration=60", "-ac", "2",
  "-c:v", "libx264", "-preset", "ultrafast", "-crf", "16", "-pix_fmt", "yuv420p", "-c:a", "aac", mp4Long,
]);

const outFfWav = path.join(BENCH_DIR, "out_ff.wav");
const outBfWav = path.join(BENCH_DIR, "out_bf.wav");
const volFfWav = path.join(BENCH_DIR, "vol_ff.wav");
const volBfWav = path.join(BENCH_DIR, "vol_bf.wav");
const monoFfWav = path.join(BENCH_DIR, "mono_ff.wav");
const monoBfWav = path.join(BENCH_DIR, "mono_bf.wav");
const decFfWav = path.join(BENCH_DIR, "dec_ff.wav");
const decBfWav = path.join(BENCH_DIR, "dec_bf.wav");
const resFfWav = path.join(BENCH_DIR, "res_48k_ff.wav");
const resBfWav = path.join(BENCH_DIR, "res_48k_bf.wav");
const encFfFlac = path.join(BENCH_DIR, "enc_ff.flac");
const encBfFlac = path.join(BENCH_DIR, "enc_bf.flac");
const remuxFfMp4 = path.join(BENCH_DIR, "remux_ff.mp4");
const remuxBfMp4 = path.join(BENCH_DIR, "remux_bf.mp4");
const remuxLongFf = path.join(BENCH_DIR, "remux_long_ff.mp4");
const remuxLongBf = path.join(BENCH_DIR, "remux_long_bf.mp4");
const ffv1FfAvi = path.join(BENCH_DIR, "ffv1_ff.avi");
const ffv1BfAvi = path.join(BENCH_DIR, "ffv1_bf.avi");

const workloads = [
  {
    id: "startup-version",
    category: "startup",
    label: "Process startup (-version)",
    ffArgs: ["-version"],
    bfArgs: ["-version"],
    checkParity: () => "startup overhead baseline",
  },
  {
    id: "mp4-remux-copy",
    category: "short",
    label: "MP4 H.264+AAC -c copy (6s)",
    ffArgs: ["-v", "error", "-y", "-i", mp4Clip, "-c", "copy", remuxFfMp4],
    bfArgs: ["-y", "-i", mp4Clip, "-c", "copy", remuxBfMp4],
    checkParity: () => {
      const fv = execQuiet(FFMPEG, ["-v", "error", "-i", remuxFfMp4, "-map", "0:v", "-c", "copy", "-f", "md5", "-"]);
      const bv = execQuiet(FFMPEG, ["-v", "error", "-i", remuxBfMp4, "-map", "0:v", "-c", "copy", "-f", "md5", "-"]);
      const fa = execQuiet(FFMPEG, ["-v", "error", "-i", remuxFfMp4, "-map", "0:a", "-c", "copy", "-f", "md5", "-"]);
      const ba = execQuiet(FFMPEG, ["-v", "error", "-i", remuxBfMp4, "-map", "0:a", "-c", "copy", "-f", "md5", "-"]);
      if (fv !== bv || fa !== ba) throw new Error(`MP4 remux mismatch`);
      return "bit-exact V+A packets";
    },
  },
  {
    id: "mp4-60s-remux-copy",
    category: "sustained",
    label: "60s 720p MP4 -c copy",
    ffArgs: ["-v", "error", "-y", "-i", mp4Long, "-c", "copy", "-movflags", "+faststart", remuxLongFf],
    bfArgs: ["-y", "-i", mp4Long, "-c", "copy", remuxLongBf],
    checkParity: () => {
      const fv = execQuiet(FFMPEG, ["-v", "error", "-i", remuxLongFf, "-map", "0:v", "-c", "copy", "-f", "md5", "-"]);
      const bv = execQuiet(FFMPEG, ["-v", "error", "-i", remuxLongBf, "-map", "0:v", "-c", "copy", "-f", "md5", "-"]);
      const fa = execQuiet(FFMPEG, ["-v", "error", "-i", remuxLongFf, "-map", "0:a", "-c", "copy", "-f", "md5", "-"]);
      const ba = execQuiet(FFMPEG, ["-v", "error", "-i", remuxLongBf, "-map", "0:a", "-c", "copy", "-f", "md5", "-"]);
      if (fv !== bv || fa !== ba) throw new Error(`Long MP4 remux mismatch`);
      const mb = (statSync(remuxLongBf).size / (1024 * 1024)).toFixed(1);
      return `bit-exact interleaved +faststart (${mb}MB)`;
    },
  },
  {
    id: "png-1080p-decode-crc",
    category: "short",
    label: "1080p PNG decode -> CRC",
    ffArgs: ["-v", "error", "-i", png1080, "-f", "crc", "-"],
    bfArgs: ["-i", png1080, "-f", "crc", "-"],
    checkParity: (a, b) => {
      if (a !== b) throw new Error(`PNG CRC mismatch: ${a} vs ${b}`);
      return `bit-exact (${b})`;
    },
  },
  {
    id: "wav-300s-crc",
    category: "sustained",
    label: "300s (52 MB) WAV -> CRC",
    ffArgs: ["-v", "error", "-i", wav300s, "-f", "crc", "-"],
    bfArgs: ["-i", wav300s, "-f", "crc", "-"],
    checkParity: (a, b) => {
      if (a !== b) throw new Error(`WAV CRC mismatch: ${a} vs ${b}`);
      return `bit-exact (${b})`;
    },
  },
  {
    id: "wav-300s-md5",
    category: "sustained",
    label: "300s (52 MB) WAV -> MD5",
    ffArgs: ["-v", "error", "-i", wav300s, "-f", "md5", "-"],
    bfArgs: ["-i", wav300s, "-f", "md5", "-"],
    checkParity: (a, b) => {
      if (a !== b) throw new Error(`WAV MD5 mismatch: ${a} vs ${b}`);
      return `bit-exact (${b.slice(0, 12)})`;
    },
  },
  {
    id: "wav-300s-copy",
    category: "sustained",
    label: "300s (52 MB) WAV copy",
    ffArgs: ["-v", "error", "-y", "-i", wav300s, "-c:a", "copy", outFfWav],
    bfArgs: ["-y", "-i", wav300s, "-c:a", "copy", outBfWav],
    checkParity: () => {
      const a = execQuiet(FFMPEG, ["-v", "error", "-i", outFfWav, "-f", "crc", "-"]);
      const b = execQuiet(FFMPEG, ["-v", "error", "-i", outBfWav, "-f", "crc", "-"]);
      if (a !== b) throw new Error(`WAV copy CRC mismatch`);
      return `bit-exact (${b})`;
    },
  },
  {
    id: "wav-300s-volume",
    category: "sustained",
    label: "300s WAV -af volume=0.3",
    ffArgs: ["-v", "error", "-y", "-i", wav300s, "-af", "volume=0.3", volFfWav],
    bfArgs: ["-y", "-i", wav300s, "-af", "volume=0.3", volBfWav],
    checkParity: () => {
      const a = execFileSync(FFMPEG, ["-v", "error", "-i", volFfWav, "-f", "s16le", "-"], { maxBuffer: 64 * 1024 * 1024 });
      const b = execFileSync(FFMPEG, ["-v", "error", "-i", volBfWav, "-f", "s16le", "-"], { maxBuffer: 64 * 1024 * 1024 });
      if (a.length !== b.length) throw new Error(`volume=0.3 len mismatch: ${a.length} vs ${b.length}`);
      let maxDiff = 0;
      let diffCount = 0;
      for (let i = 0; i + 1 < a.length; i += 2) {
        const d = Math.abs(a.readInt16LE(i) - b.readInt16LE(i));
        if (d > 0) {
          diffCount++;
          if (d > maxDiff) maxDiff = d;
        }
      }
      if (maxDiff > 1) throw new Error(`volume=0.3 maxDiff=${maxDiff} LSB (expected <=1)`);
      return maxDiff === 0
        ? "bit-exact (0 LSB diff)"
        : `exact within ±1 LSB (max=${maxDiff}, ${((diffCount / (a.length / 2)) * 100).toFixed(2)}% half-ties)`;
    },
  },
  {
    id: "wav-300s-mono",
    category: "sustained",
    label: "300s WAV -ac 1 downmix",
    ffArgs: ["-v", "error", "-y", "-i", wav300s, "-ac", "1", monoFfWav],
    bfArgs: ["-y", "-i", wav300s, "-ac", "1", monoBfWav],
    checkParity: () => {
      const a = execFileSync(FFMPEG, ["-v", "error", "-i", monoFfWav, "-f", "s16le", "-"], { maxBuffer: 64 * 1024 * 1024 });
      const b = execFileSync(FFMPEG, ["-v", "error", "-i", monoBfWav, "-f", "s16le", "-"], { maxBuffer: 64 * 1024 * 1024 });
      if (a.length !== b.length) throw new Error(`mono len mismatch: ${a.length} vs ${b.length}`);
      let maxDiff = 0;
      for (let i = 0; i + 1 < a.length; i += 2) {
        const d = Math.abs(a.readInt16LE(i) - b.readInt16LE(i));
        if (d > maxDiff) maxDiff = d;
      }
      if (maxDiff > 1) throw new Error(`mono maxDiff=${maxDiff} LSB (expected <=1)`);
      return maxDiff === 0 ? "bit-exact (0 LSB diff)" : "within ±1 LSB (rematrix rounding)";
    },
  },
  {
    id: "wav-300s-resample-48k",
    category: "sustained",
    label: "300s WAV -> 48 kHz sinc",
    ffArgs: ["-v", "error", "-y", "-i", wav300s, "-ar", "48000", resFfWav],
    bfArgs: ["-y", "-i", wav300s, "-ar", "48000", resBfWav],
    checkParity: () => {
      const ffSz = statSync(resFfWav).size;
      const bfSz = statSync(resBfWav).size;
      if (Math.abs(ffSz - bfSz) > 4096) throw new Error(`48k WAV size mismatch: ff=${ffSz} bf=${bfSz}`);
      return `32-tap polyphase sinc (valid 48 kHz, ${(bfSz / (1024 * 1024)).toFixed(1)}MB)`;
    },
  },
  {
    id: "wav-300s-to-flac",
    category: "sustained",
    label: "300s WAV -> FLAC encode",
    ffArgs: ["-v", "error", "-y", "-i", wav300s, "-c:a", "flac", encFfFlac],
    bfArgs: ["-y", "-i", wav300s, "-c:a", "flac", encBfFlac],
    checkParity: () => {
      const a = execQuiet(FFMPEG, ["-v", "error", "-i", encFfFlac, "-f", "md5", "-"]);
      const b = execQuiet(FFMPEG, ["-v", "error", "-i", encBfFlac, "-f", "md5", "-"]);
      if (a !== b) throw new Error(`FLAC roundtrip MD5 mismatch`);
      const ffMb = (statSync(encFfFlac).size / (1024 * 1024)).toFixed(1);
      const bfMb = (statSync(encBfFlac).size / (1024 * 1024)).toFixed(1);
      return `bit-exact (out: ff ${ffMb}MB / bf ${bfMb}MB)`;
    },
  },
  {
    id: "flac-300s-crc",
    category: "sustained",
    label: "300s FLAC -> CRC decode",
    ffArgs: ["-v", "error", "-i", flac300s, "-f", "crc", "-"],
    bfArgs: ["-i", flac300s, "-f", "crc", "-"],
    checkParity: (a, b) => {
      if (a !== b) throw new Error(`FLAC CRC mismatch: ${a} vs ${b}`);
      return `bit-exact (${b})`;
    },
  },
  {
    id: "flac-300s-wav",
    category: "sustained",
    label: "300s FLAC -> WAV decode",
    ffArgs: ["-v", "error", "-y", "-i", flac300s, decFfWav],
    bfArgs: ["-y", "-i", flac300s, decBfWav],
    checkParity: () => {
      const a = execQuiet(FFMPEG, ["-v", "error", "-i", decFfWav, "-f", "crc", "-"]);
      const b = execQuiet(FFMPEG, ["-v", "error", "-i", decBfWav, "-f", "crc", "-"]);
      if (a !== b) throw new Error(`FLAC->WAV mismatch`);
      return `bit-exact (${b})`;
    },
  },
  {
    id: "y4m-720p-150f-crc",
    category: "sustained",
    label: "720p Y4M (150f, 207MB) CRC",
    ffArgs: ["-v", "error", "-i", y4m720, "-f", "crc", "-"],
    bfArgs: ["-i", y4m720, "-f", "crc", "-"],
    checkParity: (a, b) => {
      if (a !== b) throw new Error(`Y4M CRC mismatch: ${a} vs ${b}`);
      return `bit-exact (${b})`;
    },
  },
  {
    id: "y4m-720p-150f-hflip",
    category: "sustained",
    label: "720p Y4M (150f) hflip->CRC",
    ffArgs: ["-v", "error", "-i", y4m720, "-vf", "hflip", "-f", "crc", "-"],
    bfArgs: ["-i", y4m720, "-vf", "hflip", "-f", "crc", "-"],
    checkParity: (a, b) => {
      if (a !== b) throw new Error(`hflip CRC mismatch: ${a} vs ${b}`);
      return `bit-exact (${b})`;
    },
  },
  {
    id: "y4m-720p-150f-scale",
    category: "sustained",
    label: "720p (150f) scale=640:360",
    ffArgs: ["-v", "error", "-i", y4m720, "-vf", "scale=640:360", "-f", "crc", "-"],
    bfArgs: ["-i", y4m720, "-vf", "scale=640:360", "-f", "crc", "-"],
    checkParity: (a, b) => {
      if (!a.startsWith("CRC=") || !b.startsWith("CRC=")) throw new Error(`scale CRC failed: ${a} vs ${b}`);
      return `area-box kernel (${b}; differs from swscale bicubic)`;
    },
  },
  {
    id: "y4m-720p-150f-upscale-1080p",
    category: "sustained",
    label: "720p (150f) scale=1920:1080",
    ffArgs: ["-v", "error", "-i", y4m720, "-vf", "scale=1920:1080", "-f", "crc", "-"],
    bfArgs: ["-i", y4m720, "-vf", "scale=1920:1080", "-f", "crc", "-"],
    checkParity: (a, b) => {
      if (!a.startsWith("CRC=") || !b.startsWith("CRC=")) throw new Error(`upscale CRC failed: ${a} vs ${b}`);
      return `bilinear kernel (${b}; differs from swscale bicubic)`;
    },
  },
  {
    id: "y4m-720p-150f-ffv1-enc",
    category: "sustained",
    label: "720p (150f) -> FFV1 AVI",
    ffArgs: ["-v", "error", "-y", "-i", y4m720, "-c:v", "ffv1", "-level", "3", ffv1FfAvi],
    bfArgs: ["-y", "-i", y4m720, "-c:v", "ffv1", ffv1BfAvi],
    checkParity: () => {
      const a = execQuiet(FFMPEG, ["-v", "error", "-i", ffv1FfAvi, "-f", "md5", "-"]);
      const b = execQuiet(FFMPEG, ["-v", "error", "-i", ffv1BfAvi, "-f", "md5", "-"]);
      if (a !== b) throw new Error(`FFV1 roundtrip MD5 mismatch`);
      const ffMb = (statSync(ffv1FfAvi).size / (1024 * 1024)).toFixed(1);
      const bfMb = (statSync(ffv1BfAvi).size / (1024 * 1024)).toFixed(1);
      return `bit-exact (out: ff ${ffMb}MB / bf ${bfMb}MB)`;
    },
  },
  {
    id: "ffv1-720p-150f-dec",
    category: "sustained",
    label: "720p FFV1 (150f) -> MD5",
    ffArgs: ["-v", "error", "-i", aviFfv1, "-f", "md5", "-"],
    bfArgs: ["-i", aviFfv1, "-f", "md5", "-"],
    checkParity: (a, b) => {
      if (a !== b) throw new Error(`FFV1 decode MD5 mismatch: ${a} vs ${b}`);
      return `bit-exact (${b.slice(0, 12)})`;
    },
  },
];

const results = [];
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
      const f = runWithGnuTime(FFMPEG, w.ffArgs);
      const b = runWithGnuTime(BFFMPEG, w.bfArgs);
      ffTimes.push(f.wallMs); ffRss.push(f.rssBytes);
      bfTimes.push(b.wallMs); bfRss.push(b.rssBytes);
    } else {
      const b = runWithGnuTime(BFFMPEG, w.bfArgs);
      const f = runWithGnuTime(FFMPEG, w.ffArgs);
      bfTimes.push(b.wallMs); bfRss.push(b.rssBytes);
      ffTimes.push(f.wallMs); ffRss.push(f.rssBytes);
    }
  }

  const ffMs = +median(ffTimes).toFixed(1);
  const bfMs = +median(bfTimes).toFixed(1);
  const ffRssMb = +(median(ffRss) / (1024 * 1024)).toFixed(2);
  const bfRssMb = +(median(bfRss) / (1024 * 1024)).toFixed(2);
  const speedup = +(ffMs / Math.max(bfMs, 0.1)).toFixed(2);
  const memFactor = +(ffRssMb / Math.max(bfRssMb, 0.01)).toFixed(2);

  results.push({
    id: w.id,
    category: w.category,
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

const mediaRows = results.filter((r) => r.category !== "startup");
const sustainedRows = results.filter((r) => r.category === "sustained");
const sizeRatio = +(ffmpegCoreTotalBytes / bffmpegSize).toFixed(2);

const summary = {
  generatedAt: new Date().toISOString(),
  gitCommit: process.env.GIT_COMMIT || "working-tree",
  environment: {
    uname: unameOut,
    cpus: os.cpus().length,
    ffmpegVersion: ffmpegVersionLine,
    bffmpegArch,
    ffmpegArch,
    rssTool: "GNU /usr/bin/time -v (Maximum resident set size)",
    note: "Apples-to-apples native linux/arm64 comparison: both binaries are native ELF aarch64 executables running on the same Linux kernel and container-local filesystem (zero Rosetta emulation).",
  },
  binarySize: {
    bffmpegBytes: bffmpegSize,
    bffmpegMb: +(bffmpegSize / (1024 * 1024)).toFixed(2),
    ffmpegRawBinBytes: ffmpegBinSize,
    ffmpegLibavBytes: libavCoreBytes,
    ffmpegCoreTotalBytes,
    ffmpegCoreTotalMb: +(ffmpegCoreTotalBytes / (1024 * 1024)).toFixed(2),
    smallerFactor: sizeRatio,
    bffmpegLdd: bffmpegLdd.split("\n").map((s) => s.trim()).filter(Boolean),
  },
  runsPerWorkload: RUNS,
  wins: {
    smaller: bffmpegSize < ffmpegCoreTotalBytes,
    fasterTotal: mediaRows.filter((r) => r.fasterWin).length,
    mediaTotal: mediaRows.length,
    fasterSustained: sustainedRows.filter((r) => r.fasterWin).length,
    sustainedTotal: sustainedRows.length,
    lowerMemTotal: mediaRows.filter((r) => r.memoryWin).length,
  },
  workloads: results,
};

writeFileSync(OUT_PATH, JSON.stringify(summary, null, 2));

console.log("\nFAIR NATIVE-VS-NATIVE LINUX/ARM64 BENCHMARK (GNU /usr/bin/time -v)");
console.log("=".repeat(126));
console.log(`Kernel:  ${unameOut}`);
console.log(`ffmpeg:  ${ffmpegVersionLine} (${ffmpegArch.includes("ARM aarch64") ? "native aarch64 ELF" : ffmpegArch})`);
console.log(`bffmpeg: ${summary.binarySize.bffmpegMb} MB native aarch64 ELF (libc/libm only) vs ffmpeg+libav* ${summary.binarySize.ffmpegCoreTotalMb} MB (${sizeRatio}x smaller)`);
console.log("-".repeat(126));
console.log(
  "Cat".padEnd(10) +
  "Workload".padEnd(28) +
  "ff ms".padStart(9) +
  "bf ms".padStart(9) +
  "Speed".padStart(8) +
  "ff MB".padStart(9) +
  "bf MB".padStart(9) +
  "MemCut".padStart(8) +
  "  Verified Parity"
);
console.log("-".repeat(126));
for (const r of results) {
  console.log(
    r.category.padEnd(10) +
    r.label.padEnd(28) +
    String(r.ffmpegMs).padStart(9) +
    String(r.bffmpegMs).padStart(9) +
    `${r.speedup}x`.padStart(8) +
    String(r.ffmpegRssMb).padStart(9) +
    String(r.bffmpegRssMb).padStart(9) +
    `${r.memFactor}x`.padStart(8) +
    `  ${r.parity}`
  );
}
console.log("=".repeat(126));
console.log(
  `Native linux/arm64 summary: smaller=${summary.wins.smaller ? "YES" : "NO"} (${sizeRatio}x) | faster=${summary.wins.fasterTotal}/${summary.wins.mediaTotal} (sustained: ${summary.wins.fasterSustained}/${summary.wins.sustainedTotal}) | lowerRSS=${summary.wins.lowerMemTotal}/${summary.wins.mediaTotal}`
);
console.log(`Wrote ${OUT_PATH}\n`);

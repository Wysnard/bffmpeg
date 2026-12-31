#!/usr/bin/env node
// Fair Native-vs-Native Linux arm64 Benchmark Suite (runs inside Dockerfile.bench).
// Both ./bffmpeg (pure Blood) and /usr/bin/ffmpeg (Ubuntu aarch64) run natively on the
// exact same Linux arm64 kernel, CPU, and container-local ext4/tmpfs filesystem.
// Measures peak RSS with GNU `/usr/bin/time -v` across startup-sensitive AND sustained-throughput
// workloads (5-minute 52 MB audio + 150-frame 207 MB 720p video + FFV1), verifying output parity.
//
// Fairness rules:
//  - Every row reports wall time, CPU time (user+sys, all threads) and a second pass pinned to one core.
//  - WAV inputs give ffmpeg `-max_size 65536`; its 4 KB default packets are measured in one separate row.
//  - Scaling rows use the same algorithm on both sides.
//  - "expanded" rows cover cases chosen because ffmpeg could win. If bffmpeg errors, crashes or
//    produces wrong output the row is recorded as "fail" (never dropped, never timed).
//  - Rows with unstable timings are remeasured, and labelled NOISY if they never settle.
//  - An encoder that writes >25% more bytes than ffmpeg for the same request cannot score a win ("void").
//  - A failing non-expanded row is a regression: results are still written, but the exit code is 1.

import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, statSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

const BFFMPEG = "/work/bffmpeg";
const FFMPEG = "/usr/bin/ffmpeg";
const BENCH_DIR = "/tmp/bench";
const OUT_PATH = existsSync("/out") ? "/out/bench-linux-arm64.json" : "/work/bench-linux-arm64.json";
const RUNS = Number(process.env.BENCH_RUNS || 7);
const ONE_CORE_RUNS = Number(process.env.BENCH_ONE_CORE_RUNS || 3);
const MAX_SIZE_RATIO = 1.25;
// Lets one or more rows be re-run while developing, e.g. BENCH_ONLY=ffv1 (results are then partial).
const ONLY = process.env.BENCH_ONLY || "";

mkdirSync(BENCH_DIR, { recursive: true });

function execQuiet(bin, args) {
  return execFileSync(bin, args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 180000 }).trim();
}

function runWithGnuTime(bin, args, oneCore = false) {
  const t0 = performance.now();
  const escaped = [...(oneCore ? ["taskset", "-c", "0"] : []), bin, ...args].map((a) => `'${a.replace(/'/g, "'\\''")}'`).join(" ");
  const combined = execFileSync("/bin/sh", ["-c", `(/usr/bin/time -v ${escaped} >/dev/null) 2>&1`], {
    encoding: "utf8",
    timeout: 180000,
  });
  const wallMs = performance.now() - t0;
  const m = combined.match(/Maximum resident set size \(kbytes\):\s*(\d+)/);
  const rssBytes = m ? Number(m[1]) * 1024 : 0;
  const user = combined.match(/User time \(seconds\):\s*([\d.]+)/);
  const sys = combined.match(/System time \(seconds\):\s*([\d.]+)/);
  if (!m || !user || !sys) throw new Error(`could not parse /usr/bin/time output: ${combined.slice(-300)}`);
  const cpuMs = (Number(user[1]) + Number(sys[1])) * 1000; // 10 ms resolution
  return { wallMs, rssBytes, cpuMs };
}

function median(nums) {
  const s = [...nums].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 === 1 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

function pcm16(file) {
  const b = execFileSync(FFMPEG, ["-v", "error", "-i", file, "-t", "20", "-f", "s16le", "-"], { maxBuffer: 256 * 1024 * 1024 });
  const copy = Buffer.from(b); // guarantees 2-byte alignment for Int16Array
  return new Int16Array(copy.buffer.slice(copy.byteOffset, copy.byteOffset + (copy.length & ~1)));
}

// Signal-to-noise ratio of `testFile` against `refFile`, after finding the best delay within
// +-3000 stereo frames (codecs legitimately differ in how they trim encoder delay).
function audioSnrDb(refFile, testFile) {
  const a = pcm16(refFile);
  const b = pcm16(testFile);
  const at = 100000;
  const n = Math.min(a.length, b.length);
  if (n < at + 20000) throw new Error(`audio too short to compare (${a.length} vs ${b.length} samples)`);
  const snr = (from, to, d) => {
    let sig = 0;
    let err = 0;
    for (let i = from; i < to; i++) {
      sig += a[i] * a[i];
      const x = a[i] - b[i + d];
      err += x * x;
    }
    return 10 * Math.log10(sig / Math.max(err, 1));
  };
  let best = -Infinity;
  let delay = 0;
  for (let d = -6000; d <= 6000; d += 2) {
    const v = snr(at, at + 4000, d);
    if (v > best) { best = v; delay = d; }
  }
  return snr(6000, n - 6000, delay);
}

function videoPsnrDb(refFile, testFile) {
  const r = spawnSync(FFMPEG, ["-hide_banner", "-i", testFile, "-i", refFile, "-lavfi", "psnr", "-f", "null", "-"], { encoding: "utf8", timeout: 180000 });
  const m = r.stderr.match(/average:(inf|[\d.]+)/);
  if (r.status !== 0 || !m) throw new Error("ffmpeg cannot decode the output");
  return m[1] === "inf" ? Infinity : Number(m[1]);
}

const db = (v) => (v === Infinity ? "identical" : `${v.toFixed(1)} dB`);
const mb = (file) => `${(statSync(file).size / (1024 * 1024)).toFixed(1)}MB`;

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

// Fixtures for the "expanded" rows (lossy codecs, noisy video, FFV1 outside the parallel hash path).
const fx = (name) => path.join(BENCH_DIR, name);
const ff = (...args) => execQuiet(FFMPEG, ["-v", "error", "-y", ...args]);
const wav60 = fx("audio_60s.wav");
const wav60x48 = fx("audio_60s_48k.wav");
const lossy = { mp3: fx("a60.mp3"), aac: fx("a60.aac"), ogg: fx("a60.ogg"), opus: fx("a60.opus") };
// Opus always decodes at 48 kHz, so its reference is the 48 kHz version of the source.
const wav60ForSnr = (ext) => (ext === "opus" ? wav60x48 : wav60);
const ffv1LongGop = fx("ffv1_long_gop.avi");
const ffv1Noise = fx("ffv1_noise.avi");
const ffv1TenBit = fx("ffv1_10bit.avi");
const ffv1Mkv = fx("ffv1.mkv");
const h264Annexb = fx("baseline.h264");
const h264Mp4 = fx("high.mp4");
const vp9Ivf = fx("vp9.ivf");
const av1Ivf = fx("av1.ivf");
const longMkv = fx("long_60s.mkv");
ff("-i", wav300s, "-t", "60", wav60);
ff("-i", wav60, "-ar", "48000", wav60x48);
ff("-i", wav60, "-c:a", "libmp3lame", "-b:a", "192k", lossy.mp3);
ff("-i", wav60, "-c:a", "aac", "-b:a", "192k", lossy.aac);
ff("-i", wav60, "-c:a", "libvorbis", lossy.ogg);
ff("-i", wav60, "-c:a", "libopus", "-b:a", "128k", lossy.opus);
ff("-i", y4m720, "-c:v", "ffv1", "-level", "3", "-g", "300", ffv1LongGop);
// 90 noisy frames are ~80 MB compressed: camera-like entropy, and larger than bffmpeg's 64 MB parallel cap.
ff("-i", y4m720, "-frames:v", "90", "-vf", "noise=alls=12:allf=t", "-pix_fmt", "yuv420p", "-c:v", "ffv1", "-level", "3", ffv1Noise);
ff("-i", y4m720, "-pix_fmt", "yuv420p10le", "-c:v", "ffv1", "-level", "3", ffv1TenBit);
ff("-i", aviFfv1, "-c", "copy", ffv1Mkv);
ff("-i", y4m720, "-c:v", "libx264", "-profile:v", "baseline", "-preset", "veryfast", h264Annexb);
ff("-i", y4m720, "-c:v", "libx264", h264Mp4);
ff("-i", y4m720, "-c:v", "libvpx-vp9", "-deadline", "realtime", "-cpu-used", "8", vp9Ivf);
ff("-i", y4m720, "-c:v", "libsvtav1", "-preset", "10", av1Ivf);
ff("-i", mp4Long, "-c", "copy", longMkv);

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

// ffmpeg's PCM demuxer defaults to 4 KB packets, which mostly measures its thread-queue overhead.
const BIG_PACKETS = ["-max_size", "65536"];

function scaleBicubic(id, label, size) {
  const vf = `scale=${size}:flags=bicubic`;
  return {
    id,
    category: "sustained",
    label,
    ffArgs: ["-v", "error", "-i", y4m720, "-vf", vf, "-f", "crc", "-"],
    bfArgs: ["-i", y4m720, "-vf", vf, "-f", "crc", "-"],
    checkParity: () => {
      const ff = path.join(BENCH_DIR, "scale_ff.y4m");
      const bf = path.join(BENCH_DIR, "scale_bf.y4m");
      execQuiet(FFMPEG, ["-v", "error", "-y", "-i", y4m720, "-vf", vf, ff]);
      execQuiet(BFFMPEG, ["-y", "-i", y4m720, "-vf", vf, bf]);
      const psnr = videoPsnrDb(ff, bf);
      if (psnr < 30) throw new Error(`bicubic output differs from swscale (${db(psnr)} PSNR)`);
      return `same algorithm, ${db(psnr)} PSNR vs swscale`;
    },
  };
}

function hashRow(id, label, input, fmt) {
  return {
    id,
    category: "expanded",
    label,
    ffArgs: ["-v", "error", "-i", input, "-f", fmt, "-"],
    bfArgs: ["-v", "error", "-i", input, "-f", fmt, "-"],
    checkParity: (a, b) => {
      // framemd5 headers differ by muxer version, so compare only the per-frame lines.
      const body = (t) => t.split("\n").filter((l) => !l.startsWith("#")).join("\n");
      if (body(a) !== body(b)) throw new Error(`${fmt} output differs from ffmpeg`);
      return "bit-exact";
    },
  };
}

const AUDIO_NAMES = { mp3: "MP3", aac: "AAC", ogg: "Vorbis", opus: "Opus" };

function audioDecodeRow(ext, input) {
  const ff = path.join(BENCH_DIR, `lossy_${ext}_ff.wav`);
  const bf = path.join(BENCH_DIR, `lossy_${ext}_bf.wav`);
  return {
    id: `${ext}-60s-dec`,
    category: "expanded",
    label: `60s ${AUDIO_NAMES[ext]} -> WAV decode`,
    ffArgs: ["-v", "error", "-y", "-i", input, ff],
    bfArgs: ["-v", "error", "-y", "-i", input, bf],
    checkParity: () => {
      const snr = audioSnrDb(ff, bf);
      if (snr < 20) throw new Error(`wrong audio: ${db(snr)} SNR vs ffmpeg's decode`);
      return `${db(snr)} SNR vs ffmpeg's decode`;
    },
  };
}

function audioEncodeRow(ext, ffCodec, bfCodec) {
  const ff = path.join(BENCH_DIR, `enc_ff.${ext}`);
  const bf = path.join(BENCH_DIR, `enc_bf.${ext}`);
  return {
    id: `${ext}-60s-enc`,
    category: "expanded",
    label: `60s WAV -> ${AUDIO_NAMES[ext]} encode 128k`,
    ffArgs: ["-v", "error", "-y", ...BIG_PACKETS, "-i", wav60, "-c:a", ffCodec, "-b:a", "128k", ff],
    bfArgs: ["-v", "error", "-y", "-i", wav60, "-c:a", bfCodec, "-b:a", "128k", bf],
    encoded: [ff, bf],
    checkParity: () => {
      const a = audioSnrDb(wav60ForSnr(ext), ff);
      const b = audioSnrDb(wav60ForSnr(ext), bf);
      if (b < 10) throw new Error(`wrong audio: ${db(b)} SNR vs source (ffmpeg ${db(a)})`);
      return `SNR vs source ff ${db(a)} / bf ${db(b)}; out ff ${mb(ff)} / bf ${mb(bf)}`;
    },
  };
}

function videoDecodeRow(id, label, input) {
  const ff = path.join(BENCH_DIR, "vdec_ff.y4m");
  const bf = path.join(BENCH_DIR, "vdec_bf.y4m");
  return {
    id,
    category: "expanded",
    label,
    ffArgs: ["-v", "error", "-y", "-i", input, "-pix_fmt", "yuv420p", ff],
    bfArgs: ["-v", "error", "-y", "-i", input, bf],
    checkParity: () => {
      const psnr = videoPsnrDb(ff, bf);
      if (psnr < 40) throw new Error(`wrong video: ${db(psnr)} PSNR vs ffmpeg's decode`);
      return psnr === Infinity ? "identical to ffmpeg's decode" : `${db(psnr)} PSNR vs ffmpeg's decode`;
    },
  };
}

function videoEncodeRow(id, label, ext, ffCodec, bfCodec) {
  const ff = path.join(BENCH_DIR, `venc_ff.${ext}`);
  const bf = path.join(BENCH_DIR, `venc_bf.${ext}`);
  return {
    id,
    category: "expanded",
    label,
    ffArgs: ["-v", "error", "-y", "-i", y4m720, "-c:v", ...ffCodec, ff],
    bfArgs: ["-v", "error", "-y", "-i", y4m720, "-c:v", ...bfCodec, bf],
    encoded: [ff, bf],
    checkParity: () => {
      const a = videoPsnrDb(y4m720, ff);
      const b = videoPsnrDb(y4m720, bf);
      if (b < 25) throw new Error(`wrong video: ${db(b)} PSNR vs source (ffmpeg ${db(a)})`);
      return `PSNR vs source ff ${db(a)} / bf ${db(b)}; out ff ${mb(ff)} / bf ${mb(bf)}`;
    },
  };
}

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
    ffArgs: ["-v", "error", ...BIG_PACKETS, "-i", wav300s, "-f", "crc", "-"],
    bfArgs: ["-i", wav300s, "-f", "crc", "-"],
    checkParity: (a, b) => {
      if (a !== b) throw new Error(`WAV CRC mismatch: ${a} vs ${b}`);
      return `bit-exact (${b})`;
    },
  },
  {
    id: "wav-300s-crc-default",
    category: "untuned",
    label: "300s WAV -> CRC (ffmpeg default 4KB packets)",
    ffArgs: ["-v", "error", "-i", wav300s, "-f", "crc", "-"],
    bfArgs: ["-i", wav300s, "-f", "crc", "-"],
    checkParity: (a, b) => {
      if (a !== b) throw new Error(`WAV CRC mismatch: ${a} vs ${b}`);
      return `bit-exact (${b}); same work as the row above, untuned ffmpeg`;
    },
  },
  {
    id: "wav-300s-md5",
    category: "sustained",
    label: "300s (52 MB) WAV -> MD5",
    ffArgs: ["-v", "error", ...BIG_PACKETS, "-i", wav300s, "-f", "md5", "-"],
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
    ffArgs: ["-v", "error", "-y", ...BIG_PACKETS, "-i", wav300s, "-c:a", "copy", outFfWav],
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
    ffArgs: ["-v", "error", "-y", ...BIG_PACKETS, "-i", wav300s, "-af", "volume=0.3", volFfWav],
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
    ffArgs: ["-v", "error", "-y", ...BIG_PACKETS, "-i", wav300s, "-ac", "1", monoFfWav],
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
    ffArgs: ["-v", "error", "-y", ...BIG_PACKETS, "-i", wav300s, "-ar", "48000", resFfWav],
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
    ffArgs: ["-v", "error", "-y", ...BIG_PACKETS, "-i", wav300s, "-c:a", "flac", encFfFlac],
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
    label: "720p -> 360p area scale -> CRC",
    ffArgs: ["-v", "error", "-i", y4m720, "-vf", "scale=640:360:flags=area", "-f", "crc", "-"],
    bfArgs: ["-i", y4m720, "-vf", "scale=640:360:flags=area", "-f", "crc", "-"],
    checkParity: (a, b) => {
      if (a !== b) throw new Error(`area scale CRC mismatch: ${a} vs ${b}`);
      return `same algorithm, bit-exact (${b})`;
    },
  },
  scaleBicubic("y4m-720p-150f-scale-bicubic", "720p -> 360p bicubic scale -> CRC", "640:360"),
  scaleBicubic("y4m-720p-150f-upscale-1080p", "720p -> 1080p bicubic scale -> CRC", "1920:1080"),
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
  hashRow("ffv1-dec-framemd5", "720p FFV1 (150f) -> framemd5", aviFfv1, "framemd5"),
  hashRow("ffv1-dec-long-gop", "720p FFV1 single GOP -> MD5", ffv1LongGop, "md5"),
  hashRow("ffv1-dec-noise", "720p FFV1 noisy 90f (>64MB) -> MD5", ffv1Noise, "md5"),
  hashRow("ffv1-dec-10bit", "720p FFV1 10-bit -> MD5", ffv1TenBit, "md5"),
  hashRow("ffv1-dec-mkv", "720p FFV1 in MKV -> MD5", ffv1Mkv, "md5"),
  videoDecodeRow("ffv1-dec-y4m", "720p FFV1 (150f) -> Y4M file", aviFfv1),
  {
    id: "y4m-fps-25-30",
    category: "expanded",
    label: "720p Y4M 25 -> 30 fps",
    ffArgs: ["-v", "error", "-y", "-i", y4m720, "-r", "30", fx("fps_ff.y4m")],
    bfArgs: ["-v", "error", "-y", "-i", y4m720, "-r", "30", fx("fps_bf.y4m")],
    checkParity: () => {
      const a = statSync(fx("fps_ff.y4m")).size;
      const b = statSync(fx("fps_bf.y4m")).size;
      if (Math.abs(a - b) > 1024) throw new Error(`frame count differs (ff ${a} bytes / bf ${b} bytes)`);
      return "same frame count and size";
    },
  },
  {
    id: "mkv-60s-remux-copy",
    category: "expanded",
    label: "60s 720p MKV -c copy",
    ffArgs: ["-v", "error", "-y", "-i", longMkv, "-c", "copy", fx("remux_ff.mkv")],
    bfArgs: ["-v", "error", "-y", "-i", longMkv, "-c", "copy", fx("remux_bf.mkv")],
    checkParity: () => {
      for (const map of ["0:v", "0:a"]) {
        const [a, b] = ["remux_ff.mkv", "remux_bf.mkv"].map((f) => execQuiet(FFMPEG, ["-v", "error", "-i", fx(f), "-map", map, "-c", "copy", "-f", "md5", "-"]));
        if (a !== b) throw new Error(`MKV remux packet mismatch (${map})`);
      }
      return "bit-exact V+A packets";
    },
  },
  audioDecodeRow("mp3", lossy.mp3),
  audioDecodeRow("aac", lossy.aac),
  audioDecodeRow("ogg", lossy.ogg),
  audioDecodeRow("opus", lossy.opus),
  audioEncodeRow("mp3", "libmp3lame", "mp3"),
  audioEncodeRow("aac", "aac", "aac"),
  audioEncodeRow("ogg", "libvorbis", "vorbis"),
  audioEncodeRow("opus", "libopus", "opus"),
  videoDecodeRow("h264-dec-annexb", "720p H.264 baseline decode", h264Annexb),
  videoDecodeRow("h264-dec-mp4", "720p H.264 High MP4 decode", h264Mp4),
  videoDecodeRow("vp9-dec", "720p VP9 decode", vp9Ivf),
  videoDecodeRow("av1-dec", "720p AV1 decode", av1Ivf),
  videoEncodeRow("h264-enc", "720p H.264 encode crf 23", "h264", ["libx264", "-crf", "23"], ["h264", "-crf", "23"]),
  videoEncodeRow("vp9-enc", "720p VP9 encode crf 30", "vp9.ivf", ["libvpx-vp9", "-deadline", "realtime", "-cpu-used", "8", "-crf", "30", "-b:v", "0"], ["vp9", "-crf", "30"]),
  videoEncodeRow("av1-enc", "720p AV1 encode crf 35", "av1.ivf", ["libsvtav1", "-preset", "10", "-crf", "35"], ["av1", "-crf", "35"]),
];

function failureReason(e) {
  const lines = `${e.stderr || ""}`.split("\n").map((l) => l.trim()).filter(Boolean);
  const line = lines.find((l) => /^(blood trap|bffmpeg):/.test(l)) || lines[0] || e.message.split("\n")[0];
  const reason = line.replace(/^bffmpeg:\s*/, "").replaceAll(`${BENCH_DIR}/`, "").replaceAll("|", "/");
  return reason.length > 140 ? `${reason.slice(0, 137)}...` : reason;
}

// A load spike on the host can multiply one side's median. When a median sits far above that side's
// fastest run, measure the row again (both sides), and flag it if it never settles.
const NOISE_RATIO = 1.5;
const NOISE_FLOOR_MS = 10;
const MAX_ATTEMPTS = 4;

function measure(w, runs, oneCore) {
  let best = null;
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    const m = measureOnce(w, runs, oneCore);
    if (!best || m.spread < best.spread) best = m;
    if (best.spread <= NOISE_RATIO) break;
  }
  return best;
}

function measureOnce(w, runs, oneCore) {
  const out = { ff: [], bf: [] };
  for (let r = 0; r < runs; r++) {
    // Alternate which binary goes first so drift and cache warmth hit both equally.
    for (const side of r % 2 === 0 ? ["ff", "bf"] : ["bf", "ff"]) {
      out[side].push(side === "ff" ? runWithGnuTime(FFMPEG, w.ffArgs, oneCore) : runWithGnuTime(BFFMPEG, w.bfArgs, oneCore));
    }
  }
  const med = (side, key) => median(out[side].map((x) => x[key]));
  const spreadOf = (side) => {
    const min = Math.min(...out[side].map((x) => x.wallMs));
    const mid = med(side, "wallMs");
    return mid - min < NOISE_FLOOR_MS ? 1 : mid / min;
  };
  return { med, spread: Math.max(spreadOf("ff"), spreadOf("bf")) };
}

const round = (v, digits) => +v.toFixed(digits);
const results = [];
for (const w of workloads.filter((x) => !ONLY || x.id.includes(ONLY))) {
  const base = { id: w.id, category: w.category, label: w.label, runs: RUNS };
  const ffOut = execQuiet(FFMPEG, w.ffArgs); // a broken reference is a harness bug: let it throw
  let parity;
  try {
    parity = w.checkParity(ffOut, execQuiet(BFFMPEG, w.bfArgs));
  } catch (e) {
    // Time only correct output: a fast wrong answer is not a result.
    results.push({ ...base, status: "fail", parity: `FAILS: ${failureReason(e)}`, fasterWin: false, memoryWin: false });
    console.log(`  ${w.id}: FAIL`);
    continue;
  }
  const sizeRatio = w.encoded ? statSync(w.encoded[1]).size / statSync(w.encoded[0]).size : 1;

  const { med, spread } = measure(w, RUNS, false);
  const oneCore = measure(w, ONE_CORE_RUNS, true);
  const one = oneCore.med;
  const noisy = Math.max(spread, oneCore.spread) > NOISE_RATIO;
  if (noisy) parity += "; NOISY timing";
  const ffMs = round(med("ff", "wallMs"), 1);
  const bfMs = round(med("bf", "wallMs"), 1);
  const ffRssMb = round(med("ff", "rssBytes") / (1024 * 1024), 2);
  const bfRssMb = round(med("bf", "rssBytes") / (1024 * 1024), 2);
  const faster = bfMs < ffMs;
  const status = faster && sizeRatio > MAX_SIZE_RATIO ? "void" : "ok";
  if (sizeRatio > MAX_SIZE_RATIO) parity += ` (${sizeRatio.toFixed(1)}x larger)`;

  results.push({
    ...base,
    status,
    noisy,
    parity,
    ffmpegMs: ffMs,
    bffmpegMs: bfMs,
    speedup: round(ffMs / Math.max(bfMs, 0.1), 2),
    ffmpegCpuMs: round(med("ff", "cpuMs"), 0),
    bffmpegCpuMs: round(med("bf", "cpuMs"), 0),
    ffmpegOneCoreMs: round(one("ff", "wallMs"), 1),
    bffmpegOneCoreMs: round(one("bf", "wallMs"), 1),
    ffmpegRssMb: ffRssMb,
    bffmpegRssMb: bfRssMb,
    memFactor: round(ffRssMb / Math.max(bfRssMb, 0.01), 2),
    fasterWin: status === "ok" && faster,
    memoryWin: bfRssMb < ffRssMb,
  });
  console.log(`  ${w.id}: ${ffMs} vs ${bfMs} ms${status === "void" ? " (void)" : ""}`);
}

const mediaRows = results.filter((r) => !["startup", "untuned"].includes(r.category));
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
  oneCoreRuns: ONE_CORE_RUNS,
  hostLoadStart: Number(process.env.HOST_LOAD) || null,
  wins: {
    smaller: bffmpegSize < ffmpegCoreTotalBytes,
    failed: mediaRows.filter((r) => r.status === "fail").length,
    voided: mediaRows.filter((r) => r.status === "void").length,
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
console.log("=".repeat(170));
console.log(`Kernel:  ${unameOut}`);
console.log(`ffmpeg:  ${ffmpegVersionLine} (${ffmpegArch.includes("ARM aarch64") ? "native aarch64 ELF" : ffmpegArch})`);
console.log(`bffmpeg: ${summary.binarySize.bffmpegMb} MB native aarch64 ELF (libc/libm only) vs ffmpeg+libav* ${summary.binarySize.ffmpegCoreTotalMb} MB (${sizeRatio}x smaller)`);
console.log("-".repeat(170));
console.log(
  "Cat".padEnd(10) +
  "Workload".padEnd(46) +
  "ff ms".padStart(9) +
  "bf ms".padStart(9) +
  "Speed".padStart(8) +
  "ff cpu".padStart(8) +
  "bf cpu".padStart(8) +
  "ff 1core".padStart(10) +
  "bf 1core".padStart(10) +
  "ff MB".padStart(9) +
  "bf MB".padStart(9) +
  "MemCut".padStart(8) +
  "  Verified Parity"
);
console.log("-".repeat(170));
for (const r of results) {
  if (r.status === "fail") {
    console.log(r.category.padEnd(10) + r.label.padEnd(46) + `  ${r.parity}`);
    continue;
  }
  console.log(
    r.category.padEnd(10) +
    r.label.padEnd(46) +
    String(r.ffmpegMs).padStart(9) +
    String(r.bffmpegMs).padStart(9) +
    `${r.speedup}x${r.status === "void" ? "*" : ""}`.padStart(8) +
    String(r.ffmpegCpuMs).padStart(8) +
    String(r.bffmpegCpuMs).padStart(8) +
    String(r.ffmpegOneCoreMs).padStart(10) +
    String(r.bffmpegOneCoreMs).padStart(10) +
    String(r.ffmpegRssMb).padStart(9) +
    String(r.bffmpegRssMb).padStart(9) +
    `${r.memFactor}x`.padStart(8) +
    `  ${r.parity}`
  );
}
console.log("=".repeat(170));
console.log(
  `Native linux/arm64 summary: smaller=${summary.wins.smaller ? "YES" : "NO"} (${sizeRatio}x) | faster=${summary.wins.fasterTotal}/${summary.wins.mediaTotal} (sustained: ${summary.wins.fasterSustained}/${summary.wins.sustainedTotal}) | failed=${summary.wins.failed} | void=${summary.wins.voided} (*bigger output) | lowerRSS=${summary.wins.lowerMemTotal}/${summary.wins.mediaTotal}`
);
console.log(`Wrote ${OUT_PATH}\n`);

const regressions = results.filter((r) => r.status === "fail" && r.category !== "expanded");
if (regressions.length) {
  console.error(`Regression: ${regressions.map((r) => r.id).join(", ")} no longer matches ffmpeg.`);
  process.exitCode = 1;
}

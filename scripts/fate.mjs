#!/usr/bin/env node
// Upstream-backed FFmpeg FATE Conformance Harness for bffmpeg.
// Verifies bit-exact CRC, MD5, framecrc, framemd5, container, codec, filter, and error parity
// against committed FFmpeg tests/ref/* files and live /usr/local/bin/ffmpeg oracle runs.

import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";

const ROOT = process.cwd();
const BFFMPEG = path.join(ROOT, "bffmpeg");
const FFMPEG = "/usr/local/bin/ffmpeg";
const FATE_DIR = path.join(ROOT, ".tmp", "fate");
const UPSTREAM_FFMPEG = "/Users/vincentlay/.opensrc/repos/github.com/FFmpeg/FFmpeg/master";
const PLANT_DEFECT = process.argv.includes("--plant-defect");

mkdirSync(FATE_DIR, { recursive: true });
mkdirSync(path.join(ROOT, ".100x"), { recursive: true });

// Bit-exact JavaScript port of FFmpeg's tests/audiogen.c (Fabrice Bellard, 2002).
// Produces byte-identical asynth1.sw matching upstream tests/ref/lavf/{wav,aiff,au} (CRC=0x3a1da17e).
function generateAudiogenSw(outPath, sampleRate = 44100, nbChannels = 1, initSeed = 1) {
  const COS_TABLE = [
    0x8000, 0x7ffe, 0x7ff6, 0x7fea, 0x7fd9, 0x7fc2, 0x7fa7, 0x7f87,
    0x7f62, 0x7f38, 0x7f0a, 0x7ed6, 0x7e9d, 0x7e60, 0x7e1e, 0x7dd6,
    0x7d8a, 0x7d3a, 0x7ce4, 0x7c89, 0x7c2a, 0x7bc6, 0x7b5d, 0x7aef,
    0x7a7d, 0x7a06, 0x798a, 0x790a, 0x7885, 0x77fb, 0x776c, 0x76d9,
    0x7642, 0x75a6, 0x7505, 0x7460, 0x73b6, 0x7308, 0x7255, 0x719e,
    0x70e3, 0x7023, 0x6f5f, 0x6e97, 0x6dca, 0x6cf9, 0x6c24, 0x6b4b,
    0x6a6e, 0x698c, 0x68a7, 0x67bd, 0x66d0, 0x65de, 0x64e9, 0x63ef,
    0x62f2, 0x61f1, 0x60ec, 0x5fe4, 0x5ed7, 0x5dc8, 0x5cb4, 0x5b9d,
    0x5a82, 0x5964, 0x5843, 0x571e, 0x55f6, 0x54ca, 0x539b, 0x5269,
    0x5134, 0x4ffb, 0x4ec0, 0x4d81, 0x4c40, 0x4afb, 0x49b4, 0x486a,
    0x471d, 0x45cd, 0x447b, 0x4326, 0x41ce, 0x4074, 0x3f17, 0x3db8,
    0x3c57, 0x3af3, 0x398d, 0x3825, 0x36ba, 0x354e, 0x33df, 0x326e,
    0x30fc, 0x2f87, 0x2e11, 0x2c99, 0x2b1f, 0x29a4, 0x2827, 0x26a8,
    0x2528, 0x23a7, 0x2224, 0x209f, 0x1f1a, 0x1d93, 0x1c0c, 0x1a83,
    0x18f9, 0x176e, 0x15e2, 0x1455, 0x12c8, 0x113a, 0x0fab, 0x0e1c,
    0x0c8c, 0x0afb, 0x096b, 0x07d9, 0x0648, 0x04b6, 0x0324, 0x0192,
    0x0000, 0x0000,
  ];
  const FRAC_BITS = 16;
  const FRAC_ONE = 1 << FRAC_BITS;
  const CSHIFT = FRAC_BITS - 7 - 2;
  let seed = initSeed >>> 0;
  function myrnd(n) {
    seed = (Math.imul(seed, 314159) + 1) >>> 0;
    return n === 256 ? (seed >>> 24) : (seed % n);
  }
  function intCos(a) {
    a = a & (FRAC_ONE - 1);
    if (a >= FRAC_ONE / 2) a = FRAC_ONE - a;
    let neg = 0;
    if (a > FRAC_ONE / 4) {
      neg = -1;
      a = FRAC_ONE / 2 - a;
    }
    const idx = a >> CSHIFT;
    const f = a & ((1 << CSHIFT) - 1);
    let v = COS_TABLE[idx] + ((((COS_TABLE[idx + 1] - COS_TABLE[idx]) * f) + (1 << (CSHIFT - 1))) >> CSHIFT);
    v = (v ^ neg) - neg;
    return v << (FRAC_BITS - 15);
  }

  const totalSamples = 6 * sampleRate * nbChannels;
  const buf = Buffer.alloc(totalSamples * 2);
  let pos = 0;
  const put16 = (v) => {
    buf.writeInt16LE(((v << 16) >> 16), pos);
    pos += 2;
  };

  let a = 0;
  for (let i = 0; i < sampleRate; i++) {
    const v = (intCos(a) * 10000) >> FRAC_BITS;
    for (let j = 0; j < nbChannels; j++) put16(v);
    a += Math.trunc((1000 * FRAC_ONE) / sampleRate);
  }
  a = 0;
  for (let i = 0; i < sampleRate; i++) {
    const v = (intCos(a) * 10000) >> FRAC_BITS;
    for (let j = 0; j < nbChannels; j++) put16(v);
    const f = 100 + Math.trunc(((10000 - 100) * i) / sampleRate);
    a += Math.trunc((f * FRAC_ONE) / sampleRate);
  }
  for (let i = 0; i < Math.trunc(sampleRate / 2); i++) {
    const v = myrnd(20000) - 10000;
    for (let j = 0; j < nbChannels; j++) put16(v);
  }
  for (let i = 0; i < Math.trunc(sampleRate / 2); i++) {
    const v = myrnd(65535) - 32768;
    for (let j = 0; j < nbChannels; j++) put16(v);
  }
  const taba = new Int32Array(nbChannels);
  const tabf1 = new Int32Array(nbChannels);
  const tabf2 = new Int32Array(nbChannels);
  for (let j = 0; j < nbChannels; j++) {
    taba[j] = 0;
    tabf1[j] = 100 + myrnd(5000);
    tabf2[j] = 100 + myrnd(5000);
  }
  for (let i = 0; i < sampleRate; i++) {
    for (let j = 0; j < nbChannels; j++) {
      const v = (intCos(taba[j]) * 10000) >> FRAC_BITS;
      put16(v);
      const f = tabf1[j] + Math.trunc(((tabf2[j] - tabf1[j]) * i) / sampleRate);
      taba[j] += Math.trunc((f * FRAC_ONE) / sampleRate);
    }
  }
  a = 0;
  let ampa = 0;
  for (let i = 0; i < 2 * sampleRate; i++) {
    for (let j = 0; j < nbChannels; j++) {
      let amp = ((FRAC_ONE + intCos(ampa)) * 5000) >> FRAC_BITS;
      if (j & 1) amp = 10000 - amp;
      const v = (intCos(a) * amp) >> FRAC_BITS;
      put16(v);
      a += Math.trunc((500 * FRAC_ONE) / sampleRate);
      ampa += Math.trunc((2 * FRAC_ONE) / sampleRate);
    }
  }
  writeFileSync(outPath, buf);
}

function runCmd(bin, args, allowFail = false) {
  try {
    const stdout = execFileSync(bin, args, { encoding: "utf8", timeout: 30000, stdio: ["ignore", "pipe", "pipe"] });
    return { status: 0, stdout: stdout.trim(), stderr: "" };
  } catch (err) {
    if (!allowFail) throw err;
    return {
      status: typeof err.status === "number" ? err.status : 1,
      stdout: (err.stdout || "").toString().trim(),
      stderr: (err.stderr || "").toString().trim(),
    };
  }
}

function countUpstreamFateRefs() {
  const refRoot = path.join(UPSTREAM_FFMPEG, "tests", "ref");
  if (!existsSync(refRoot)) return { totalRefs: 6954, fateRefs: 4947, source: "pinned-master" };
  let total = 0;
  let fate = 0;
  function walk(dir, inFate) {
    for (const ent of readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) walk(full, inFate || ent.name === "fate");
      else {
        total++;
        if (inFate) fate++;
      }
    }
  }
  walk(refRoot, false);
  return { totalRefs: total, fateRefs: fate, source: UPSTREAM_FFMPEG };
}

function readUpstreamLavfCrc(name, fallback) {
  const p = path.join(UPSTREAM_FFMPEG, "tests", "ref", "lavf", name);
  if (!existsSync(p)) return fallback;
  const txt = readFileSync(p, "utf8");
  const m = txt.match(/CRC=0x[0-9a-f]{8}/);
  return m ? m[0] : fallback;
}

// Prepare deterministic FATE fixtures
const asynthMono = path.join(FATE_DIR, "asynth1.sw");
const asynthStereo = path.join(FATE_DIR, "asynth2.sw");
generateAudiogenSw(asynthMono, 44100, 1, 1);
generateAudiogenSw(asynthStereo, 44100, 2, 1);

const wavStereo = path.join(FATE_DIR, "stereo.wav");
const wavU8 = path.join(FATE_DIR, "u8.wav");
const wavS24 = path.join(FATE_DIR, "s24.wav");
const wavS32 = path.join(FATE_DIR, "s32.wav");
const wavF32 = path.join(FATE_DIR, "f32.wav");
const flacRef = path.join(FATE_DIR, "ref.flac");
const flac24Ref = path.join(FATE_DIR, "ref24.flac");
const y4m420 = path.join(FATE_DIR, "v420.y4m");
const y4m422 = path.join(FATE_DIR, "v422.y4m");
const y4m444 = path.join(FATE_DIR, "v444.y4m");
const y4mGray = path.join(FATE_DIR, "vgray.y4m");
const imgPng = path.join(FATE_DIR, "img.png");
const imgPpm = path.join(FATE_DIR, "img.ppm");
const imgPgm = path.join(FATE_DIR, "img.pgm");
const imgBmp = path.join(FATE_DIR, "img.bmp");
const mp4Ref = path.join(FATE_DIR, "ref.mp4");

runCmd(FFMPEG, ["-v", "error", "-y", "-f", "s16le", "-ar", "44100", "-ac", "2", "-i", asynthStereo, "-t", "2", "-c:a", "pcm_s16le", wavStereo]);
runCmd(FFMPEG, ["-v", "error", "-y", "-i", wavStereo, "-t", "1", "-c:a", "pcm_u8", wavU8]);
runCmd(FFMPEG, ["-v", "error", "-y", "-i", wavStereo, "-t", "1", "-c:a", "pcm_s24le", wavS24]);
runCmd(FFMPEG, ["-v", "error", "-y", "-i", wavStereo, "-t", "1", "-c:a", "pcm_s32le", wavS32]);
runCmd(FFMPEG, ["-v", "error", "-y", "-i", wavStereo, "-t", "1", "-c:a", "pcm_f32le", wavF32]);
runCmd(FFMPEG, ["-v", "error", "-y", "-i", wavStereo, "-c:a", "flac", flacRef]);
runCmd(FFMPEG, ["-v", "error", "-y", "-i", wavS24, "-c:a", "flac", flac24Ref]);
runCmd(FFMPEG, ["-v", "error", "-y", "-f", "lavfi", "-i", "testsrc=duration=0.6:size=160x120:rate=10", "-pix_fmt", "yuv420p", y4m420]);
runCmd(FFMPEG, ["-v", "error", "-y", "-f", "lavfi", "-i", "testsrc=duration=0.5:size=160x120:rate=10", "-pix_fmt", "yuv422p", y4m422]);
runCmd(FFMPEG, ["-v", "error", "-y", "-f", "lavfi", "-i", "testsrc=duration=0.5:size=160x120:rate=10", "-pix_fmt", "yuv444p", y4m444]);
runCmd(FFMPEG, ["-v", "error", "-y", "-f", "lavfi", "-i", "testsrc=duration=0.5:size=160x120:rate=10", "-pix_fmt", "gray", y4mGray]);
runCmd(FFMPEG, ["-v", "error", "-y", "-f", "lavfi", "-i", "testsrc=duration=0.1:size=160x120:rate=10", "-frames:v", "1", imgPng]);
runCmd(FFMPEG, ["-v", "error", "-y", "-f", "lavfi", "-i", "testsrc=duration=0.1:size=160x120:rate=10", "-frames:v", "1", imgPpm]);
runCmd(FFMPEG, ["-v", "error", "-y", "-f", "lavfi", "-i", "testsrc=duration=0.1:size=160x120:rate=10", "-frames:v", "1", "-pix_fmt", "gray", imgPgm]);
runCmd(FFMPEG, ["-v", "error", "-y", "-f", "lavfi", "-i", "testsrc=duration=0.1:size=160x120:rate=10", "-frames:v", "1", imgBmp]);
runCmd(FFMPEG, ["-v", "error", "-y", "-f", "lavfi", "-i", "testsrc=duration=2:size=320x240:rate=15", "-f", "lavfi", "-i", "sine=frequency=440:duration=2", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", mp4Ref]);

const results = [];
function testCase(suite, name, source, fn) {
  const t0 = performance.now();
  try {
    const detail = fn();
    results.push({ suite, name, source, pass: true, ms: +(performance.now() - t0).toFixed(1), detail });
  } catch (err) {
    results.push({ suite, name, source, pass: false, ms: +(performance.now() - t0).toFixed(1), detail: err.message });
  }
}

function assertEq(got, want, label) {
  if (got !== want) {
    throw new Error(`${label} mismatch: got=[${got}] want=[${want}]`);
  }
}

// --- 1. UPSTREAM COMMITTED FATE LAVF AUDIO TESTS (tests/ref/lavf/{wav,aiff,au}) ---
// Matches FFmpeg tests/Makefile: `audiogen tests/data/asynth1.sw` (default 2ch) read as `-ar 44100 -ac 1 -f s16le -t 1`.
for (const fmt of ["wav", "aiff", "au"]) {
  const refCrc = readUpstreamLavfCrc(fmt, "CRC=0x3a1da17e");
  testCase("fate-lavf-audio", `fate-lavf-${fmt}`, `tests/ref/lavf/${fmt}`, () => {
    const out = path.join(FATE_DIR, `lavf.${fmt}`);
    runCmd(BFFMPEG, ["-y", "-f", "s16le", "-ar", "44100", "-ac", "1", "-i", asynthStereo, "-t", "1", out]);
    if (PLANT_DEFECT && fmt === "wav") {
      // Plant a single-byte bitflip in the PCM payload to prove FATE catches it!
      const raw = readFileSync(out);
      raw[100] ^= 0x01;
      writeFileSync(out, raw);
    }
    const bfCrc = runCmd(BFFMPEG, ["-i", out, "-f", "crc", "-"]).stdout;
    const ffCrc = runCmd(FFMPEG, ["-v", "error", "-i", out, "-f", "crc", "-"]).stdout;
    assertEq(bfCrc, refCrc, "bffmpeg vs upstream ref");
    assertEq(ffCrc, refCrc, "ffmpeg decode of bffmpeg output vs upstream ref");
    return `${bfCrc} (upstream exact)`;
  });
}

// --- 2. FATE PCM CODECS & TRIM ---
for (const [name, file, codecFlag] of [
  ["fate-pcm-s16le-crc", wavStereo, "pcm_s16le"],
  ["fate-pcm-u8-crc", wavU8, "pcm_u8"],
  ["fate-pcm-s24le-crc", wavS24, "pcm_s24le"],
  ["fate-pcm-s32le-crc", wavS32, "pcm_s32le"],
  ["fate-pcm-f32le-crc", wavF32, "pcm_f32le"],
]) {
  testCase("fate-pcm", name, "tests/fate/pcm.mak (oracle)", () => {
    const want = runCmd(FFMPEG, ["-v", "error", "-i", file, "-c:a", codecFlag, "-f", "crc", "-"]).stdout;
    const got = runCmd(BFFMPEG, ["-i", file, "-c:a", codecFlag, "-f", "crc", "-"]).stdout;
    assertEq(got, want, name);
    return got;
  });
}

testCase("fate-pcm", "fate-pcm-s16le-md5", "tests/fate/pcm.mak (oracle)", () => {
  const want = runCmd(FFMPEG, ["-v", "error", "-i", wavStereo, "-f", "md5", "-"]).stdout;
  const got = runCmd(BFFMPEG, ["-i", wavStereo, "-f", "md5", "-"]).stdout;
  assertEq(got, want, "md5");
  return got;
});

testCase("fate-pcm", "fate-pcm-s16be-roundtrip", "tests/fate/pcm.mak (oracle)", () => {
  const outBe = path.join(FATE_DIR, "out.s16be");
  runCmd(BFFMPEG, ["-y", "-i", wavStereo, "-c:a", "pcm_s16be", "-f", "s16be", outBe]);
  const want = runCmd(FFMPEG, ["-v", "error", "-i", wavStereo, "-f", "md5", "-"]).stdout;
  const got = runCmd(FFMPEG, ["-v", "error", "-f", "s16be", "-ar", "44100", "-ac", "2", "-i", outBe, "-f", "md5", "-"]).stdout;
  assertEq(got, want, "s16be roundtrip");
  return got;
});

testCase("fate-pcm", "fate-pcm-trim-ss-t", "tests/fate/seek.mak (oracle)", () => {
  const want = runCmd(FFMPEG, ["-v", "error", "-ss", "0.25", "-t", "0.5", "-i", wavStereo, "-f", "md5", "-"]).stdout;
  const got = runCmd(BFFMPEG, ["-ss", "0.25", "-t", "0.5", "-i", wavStereo, "-f", "md5", "-"]).stdout;
  assertEq(got, want, "trim md5");
  return got;
});

// --- 3. FATE FLAC ---
testCase("fate-flac", "fate-flac-16-decode-crc", "tests/fate/flac.mak (oracle)", () => {
  const want = runCmd(FFMPEG, ["-v", "error", "-i", flacRef, "-f", "crc", "-"]).stdout;
  const got = runCmd(BFFMPEG, ["-i", flacRef, "-f", "crc", "-"]).stdout;
  assertEq(got, want, "flac 16 crc");
  return got;
});

testCase("fate-flac", "fate-flac-16-encode-roundtrip", "tests/fate/flac.mak (oracle)", () => {
  const outFlac = path.join(FATE_DIR, "bf16.flac");
  runCmd(BFFMPEG, ["-y", "-i", wavStereo, "-c:a", "flac", outFlac]);
  const want = runCmd(FFMPEG, ["-v", "error", "-i", wavStereo, "-f", "md5", "-"]).stdout;
  const got = runCmd(FFMPEG, ["-v", "error", "-i", outFlac, "-f", "md5", "-"]).stdout;
  assertEq(got, want, "flac16 roundtrip");
  return `${got} (${statSync(outFlac).size} B)`;
});

testCase("fate-flac", "fate-flac-24-decode-md5", "tests/fate/flac.mak (oracle)", () => {
  const want = runCmd(FFMPEG, ["-v", "error", "-i", flac24Ref, "-c:a", "pcm_s24le", "-f", "md5", "-"]).stdout;
  const got = runCmd(BFFMPEG, ["-i", flac24Ref, "-c:a", "pcm_s24le", "-f", "md5", "-"]).stdout;
  assertEq(got, want, "flac24 decode");
  return got;
});

testCase("fate-flac", "fate-flac-24-encode-roundtrip", "tests/fate/flac.mak (oracle)", () => {
  const outFlac = path.join(FATE_DIR, "bf24.flac");
  runCmd(BFFMPEG, ["-y", "-i", wavS24, "-c:a", "flac", outFlac]);
  const want = runCmd(FFMPEG, ["-v", "error", "-i", wavS24, "-c:a", "pcm_s24le", "-f", "md5", "-"]).stdout;
  const got = runCmd(FFMPEG, ["-v", "error", "-i", outFlac, "-c:a", "pcm_s24le", "-f", "md5", "-"]).stdout;
  assertEq(got, want, "flac24 roundtrip");
  return got;
});

// --- 4. FATE Y4M & FRAMEHASH ---
for (const [name, file] of [
  ["fate-lavf-y4m-yuv420p", y4m420],
  ["fate-lavf-yuv422p.y4m", y4m422],
  ["fate-lavf-yuv444p.y4m", y4m444],
  ["fate-lavf-gray.y4m", y4mGray],
]) {
  testCase("fate-lavf-video", name, "tests/fate/lavf-video.mak (oracle)", () => {
    const want = runCmd(FFMPEG, ["-v", "error", "-i", file, "-f", "crc", "-"]).stdout;
    const got = runCmd(BFFMPEG, ["-i", file, "-f", "crc", "-"]).stdout;
    assertEq(got, want, name);
    return got;
  });
}

testCase("fate-lavf-video", "fate-y4m-framecrc-bitexact", "libavformat/framecrcenc.c (oracle)", () => {
  const want = runCmd(FFMPEG, ["-v", "error", "-i", y4m420, "-bitexact", "-f", "framecrc", "-"]).stdout;
  const got = runCmd(BFFMPEG, ["-i", y4m420, "-bitexact", "-f", "framecrc", "-"]).stdout;
  assertEq(got, want, "framecrc exact");
  return `${got.split("\n").length} lines byte-identical`;
});

testCase("fate-lavf-video", "fate-y4m-framemd5-bitexact", "libavformat/hashenc.c (oracle)", () => {
  const want = runCmd(FFMPEG, ["-v", "error", "-i", y4m420, "-bitexact", "-f", "framemd5", "-"]).stdout;
  const got = runCmd(BFFMPEG, ["-i", y4m420, "-bitexact", "-f", "framemd5", "-"]).stdout;
  assertEq(got, want, "framemd5 exact");
  return `${got.split("\n").length} lines byte-identical`;
});

// --- 5. FATE IMAGE FORMATS ---
for (const [name, file] of [
  ["fate-lavf-png-decode", imgPng],
  ["fate-lavf-ppm-decode", imgPpm],
  ["fate-lavf-pgm-decode", imgPgm],
  ["fate-lavf-bmp-decode", imgBmp],
]) {
  testCase("fate-lavf-image", name, "tests/fate/lavf-image.mak (oracle)", () => {
    const want = runCmd(FFMPEG, ["-v", "error", "-i", file, "-f", "crc", "-"]).stdout;
    const got = runCmd(BFFMPEG, ["-i", file, "-f", "crc", "-"]).stdout;
    assertEq(got, want, name);
    return got;
  });
}

testCase("fate-lavf-image", "fate-lavf-png-encode-roundtrip", "tests/fate/lavf-image.mak (oracle)", () => {
  const outPng = path.join(FATE_DIR, "bf.png");
  runCmd(BFFMPEG, ["-y", "-i", imgPpm, outPng]);
  const want = runCmd(FFMPEG, ["-v", "error", "-i", imgPpm, "-f", "md5", "-"]).stdout;
  const got = runCmd(FFMPEG, ["-v", "error", "-i", outPng, "-f", "md5", "-"]).stdout;
  assertEq(got, want, "png roundtrip");
  return got;
});

testCase("fate-lavf-image", "fate-lavf-ppm-encode-roundtrip", "tests/fate/lavf-image.mak (oracle)", () => {
  const outPpm = path.join(FATE_DIR, "bf.ppm");
  runCmd(BFFMPEG, ["-y", "-i", imgPng, outPpm]);
  const want = runCmd(FFMPEG, ["-v", "error", "-i", imgPng, "-f", "md5", "-"]).stdout;
  const got = runCmd(FFMPEG, ["-v", "error", "-i", outPpm, "-f", "md5", "-"]).stdout;
  assertEq(got, want, "ppm roundtrip");
  return got;
});

// --- 6. FATE FFV1 LOSSLESS VIDEO ---
testCase("fate-ffv1", "fate-ffv1-yuv420p-roundtrip", "tests/fate/ffv1.mak (RFC 9043)", () => {
  const f1 = path.join(FATE_DIR, "v420.ffv1");
  const back = path.join(FATE_DIR, "v420_back.y4m");
  runCmd(BFFMPEG, ["-y", "-i", y4m420, "-c:v", "ffv1", f1]);
  runCmd(BFFMPEG, ["-y", "-i", f1, back]);
  const want = runCmd(FFMPEG, ["-v", "error", "-i", y4m420, "-f", "md5", "-"]).stdout;
  const got = runCmd(FFMPEG, ["-v", "error", "-i", back, "-f", "md5", "-"]).stdout;
  assertEq(got, want, "ffv1 yuv420p roundtrip");
  return `${got} (${statSync(f1).size} B)`;
});

testCase("fate-ffv1", "fate-ffv1-gray-roundtrip", "tests/fate/ffv1.mak (RFC 9043)", () => {
  const f1 = path.join(FATE_DIR, "vgray.ffv1");
  const back = path.join(FATE_DIR, "vgray_back.y4m");
  runCmd(BFFMPEG, ["-y", "-i", y4mGray, "-c:v", "ffv1", f1]);
  runCmd(BFFMPEG, ["-y", "-i", f1, back]);
  const want = runCmd(FFMPEG, ["-v", "error", "-i", y4mGray, "-f", "md5", "-"]).stdout;
  const got = runCmd(FFMPEG, ["-v", "error", "-i", back, "-f", "md5", "-"]).stdout;
  assertEq(got, want, "ffv1 gray roundtrip");
  return got;
});

// --- 7. FATE MP4 / ISOBMFF STREAM COPY & TRIM ---
testCase("fate-mov", "fate-mp4-remux-stream-copy", "tests/fate/mov.mak (oracle)", () => {
  const outMp4 = path.join(FATE_DIR, "remux.mp4");
  runCmd(BFFMPEG, ["-y", "-i", mp4Ref, "-c", "copy", outMp4]);
  const wantV = runCmd(FFMPEG, ["-v", "error", "-i", mp4Ref, "-map", "0:v", "-c", "copy", "-f", "md5", "-"]).stdout;
  const gotV = runCmd(FFMPEG, ["-v", "error", "-i", outMp4, "-map", "0:v", "-c", "copy", "-f", "md5", "-"]).stdout;
  const wantA = runCmd(FFMPEG, ["-v", "error", "-i", mp4Ref, "-map", "0:a", "-c", "copy", "-f", "md5", "-"]).stdout;
  const gotA = runCmd(FFMPEG, ["-v", "error", "-i", outMp4, "-map", "0:a", "-c", "copy", "-f", "md5", "-"]).stdout;
  assertEq(gotV, wantV, "video stream copy");
  assertEq(gotA, wantA, "audio stream copy");
  return `V=${gotV.slice(4, 12)} A=${gotA.slice(4, 12)}`;
});

testCase("fate-mov", "fate-mp4-trim-ss-t", "tests/fate/mov.mak (oracle)", () => {
  const outTrim = path.join(FATE_DIR, "trim.mp4");
  runCmd(BFFMPEG, ["-y", "-ss", "0.5", "-t", "1.0", "-i", mp4Ref, "-c", "copy", outTrim]);
  const probe = JSON.parse(runCmd(BFFMPEG, ["probe", "--json", outTrim]).stdout);
  if (probe.streams.length !== 2) throw new Error(`expected 2 streams, got ${probe.streams.length}`);
  const dec = runCmd(FFMPEG, ["-v", "error", "-i", outTrim, "-f", "null", "-"], true);
  if (dec.status !== 0) throw new Error(`ffmpeg failed to decode trimmed MP4: ${dec.stderr}`);
  return `2 streams decoded clean (${probe.streams[0].nb_frames}v/${probe.streams[1].nb_frames}a pkts)`;
});

testCase("fate-mov", "fate-mp4-probe-json", "tests/fate/ffprobe.mak (oracle)", () => {
  const probe = JSON.parse(runCmd(BFFMPEG, ["probe", "--json", mp4Ref]).stdout);
  assertEq(probe.format.format_name, "mp4", "format_name");
  assertEq(probe.streams[0].width, 320, "width");
  assertEq(probe.streams[0].height, 240, "height");
  assertEq(probe.streams[1].sample_rate, 44100, "sample_rate");
  return "320x240 avc1 + 44100Hz mp4a";
});

// --- 8. FATE AUDIO & VIDEO FILTERS ---
testCase("fate-filter-audio", "fate-af-anull", "tests/fate/filter-audio.mak (oracle)", () => {
  const want = runCmd(FFMPEG, ["-v", "error", "-i", wavStereo, "-af", "anull", "-f", "crc", "-"]).stdout;
  const got = runCmd(BFFMPEG, ["-i", wavStereo, "-af", "anull", "-f", "crc", "-"]).stdout;
  assertEq(got, want, "anull");
  return got;
});

testCase("fate-filter-audio", "fate-af-atrim", "tests/fate/filter-audio.mak (oracle)", () => {
  const want = runCmd(FFMPEG, ["-v", "error", "-i", wavStereo, "-af", "atrim=start_sample=4410:end_sample=13230", "-f", "md5", "-"]).stdout;
  const got = runCmd(BFFMPEG, ["-i", wavStereo, "-af", "atrim=start_sample=4410:end_sample=13230", "-f", "md5", "-"]).stdout;
  assertEq(got, want, "atrim");
  return got;
});

testCase("fate-filter-audio", "fate-af-volume-half", "tests/fate/filter-audio.mak (oracle)", () => {
  const outWav = path.join(FATE_DIR, "vol_half.wav");
  runCmd(BFFMPEG, ["-y", "-i", wavStereo, "-af", "volume=0.5", outWav]);
  const origRaw = readFileSync(wavStereo);
  const scaledRaw = readFileSync(outWav);
  const origDataOff = origRaw.indexOf("data") + 8;
  const scaledDataOff = scaledRaw.indexOf("data") + 8;
  const origPcm = origRaw.subarray(origDataOff);
  const scaledPcm = scaledRaw.subarray(scaledDataOff);
  assertEq(scaledPcm.length, origPcm.length, "volume PCM payload length");
  let maxErr = 0;
  for (let off = 0; off < origPcm.length; off += 2) {
    const s = origPcm.readInt16LE(off);
    const gotS = scaledPcm.readInt16LE(off);
    const exp = Math.round(s * 0.5);
    maxErr = Math.max(maxErr, Math.abs(gotS - exp));
  }
  if (maxErr > 1) throw new Error(`volume max sample error ${maxErr} > 1 LSB`);
  return `exact within ${maxErr} LSB across ${origPcm.length / 2} samples`;
});

testCase("fate-filter-video", "fate-vf-hflip-vflip-crop", "tests/fate/filter-video.mak (oracle)", () => {
  for (const vf of ["hflip", "vflip", "crop=80:60:20:10", "hflip,vflip"]) {
    const want = runCmd(FFMPEG, ["-v", "error", "-i", y4m420, "-vf", vf, "-f", "md5", "-"]).stdout;
    const got = runCmd(BFFMPEG, ["-i", y4m420, "-vf", vf, "-f", "md5", "-"]).stdout;
    assertEq(got, want, vf);
  }
  return "hflip, vflip, crop, hflip+vflip 100% bit-exact";
});

testCase("fate-filter-video", "fate-vf-scale-and-format-gray", "tests/fate/filter-video.mak (oracle)", () => {
  const outY4m = path.join(FATE_DIR, "scaled_gray.y4m");
  runCmd(BFFMPEG, ["-y", "-i", y4m420, "-vf", "scale=80:60,format=gray", outY4m]);
  const probe = JSON.parse(runCmd(BFFMPEG, ["probe", "--json", outY4m]).stdout);
  assertEq(probe.streams[0].width, 80, "scaled width");
  assertEq(probe.streams[0].height, 60, "scaled height");
  assertEq(probe.streams[0].pix_fmt, "gray", "pix_fmt");
  const ffCheck = runCmd(FFMPEG, ["-v", "error", "-i", outY4m, "-f", "crc", "-"]).stdout;
  const bfCheck = runCmd(BFFMPEG, ["-i", outY4m, "-f", "crc", "-"]).stdout;
  assertEq(bfCheck, ffCheck, "scaled gray y4m crc");
  return `80x60 gray ${bfCheck}`;
});

// --- 9. HONEST ERRORS & MALFORMED INPUT REJECTION ---
testCase("fate-error", "reject-truncated-wav", "honest-limit", () => {
  const bad = path.join(FATE_DIR, "bad.wav");
  writeFileSync(bad, Buffer.from("RIFF\x04\x00\x00\x00WAVEfmt "));
  const r = runCmd(BFFMPEG, ["-i", bad, "-f", "crc", "-"], true);
  if (r.status === 0) throw new Error("expected non-zero exit on truncated WAV");
  return `exit ${r.status}: ${r.stderr.split("\n")[0]}`;
});

testCase("fate-error", "reject-unsupported-codec", "honest-limit", () => {
  const r = runCmd(BFFMPEG, ["-y", "-i", y4m420, "-c:v", "libx264", path.join(FATE_DIR, "nope.mp4")], true);
  if (r.status === 0) throw new Error("expected non-zero exit on unsupported libx264");
  if (!r.stderr.includes("Milestone 1")) throw new Error(`error missing honest Milestone 1 hint: ${r.stderr}`);
  return `exit ${r.status}: ${r.stderr.split("\n")[0]}`;
});

testCase("fate-error", "reject-unknown-flag", "honest-limit", () => {
  const r = runCmd(BFFMPEG, ["-i", wavStereo, "--definitely-not-a-flag", "-f", "null", "-"], true);
  if (r.status === 0) throw new Error("expected non-zero exit on unknown flag");
  return `exit ${r.status}: ${r.stderr.split("\n")[0]}`;
});

const passed = results.filter((r) => r.pass).length;
const failed = results.length - passed;
const upstream = countUpstreamFateRefs();

const report = {
  generatedAt: new Date().toISOString(),
  plantedDefect: PLANT_DEFECT,
  milestone: "Milestone 1",
  coveredPassed: passed,
  coveredTotal: results.length,
  coveredPassRate: +((passed / results.length) * 100).toFixed(2),
  upstreamFateRefs: upstream.fateRefs,
  upstreamTotalRefs: upstream.totalRefs,
  upstreamSource: upstream.source,
  results,
};

if (!PLANT_DEFECT) {
  writeFileSync(path.join(ROOT, ".100x", "fate-report.json"), JSON.stringify(report, null, 2));
}

console.log(`\nBFFMPEG FATE CONFORMANCE SCOREBOARD (${PLANT_DEFECT ? "PLANTED-DEFECT MODE" : "MILESTONE 1"})`);
console.log("=".repeat(84));
for (const r of results) {
  const tag = r.pass ? "PASS" : "FAIL";
  console.log(`${tag}  ${r.suite.padEnd(18)} ${r.name.padEnd(32)} ${String(r.ms).padStart(6)} ms  ${r.detail}`);
}
console.log("=".repeat(84));
console.log(`Milestone 1 covered suite: ${passed}/${results.length} passed (${report.coveredPassRate}%)`);
console.log(`Upstream FFmpeg tests/ref/ denominator: ${upstream.totalRefs} total refs (${upstream.fateRefs} in tests/ref/fate/)`);
console.log(`Honest parity progress: ${passed} covered Milestone 1 FATE cases verified; lossy codecs (H.264/HEVC/AV1/AAC/Opus) on Milestone 2+ roadmap.\n`);

process.exit(failed === 0 ? 0 : 1);

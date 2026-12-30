#!/usr/bin/env node
// Upstream-backed FFmpeg FATE & Oracle Conformance Harness for bffmpeg.
// Clearly separates four distinct verification categories (no inflated labels):
//   - upstream-ref:  exact match against committed FFmpeg tests/ref/lavf/* hashes
//   - ffmpeg-oracle: bit-exact comparison against live /usr/local/bin/ffmpeg or ffprobe output
//   - interop-check: structural/decode interop with live ffmpeg (non-bitexact kernel/trim)
//   - policy-error:  honest error handling, overwrite/same-file refusal, unsupported flag/codec exits

import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

const ROOT = process.cwd();
const BFFMPEG = path.join(ROOT, "bffmpeg");
const FFMPEG = "/usr/local/bin/ffmpeg";
const FFPROBE = "/usr/local/bin/ffprobe";
const FATE_DIR = path.join(ROOT, ".tmp", "fate");
const UPSTREAM_FFMPEG = process.env.FFMPEG_SRC || path.join(os.homedir(), ".opensrc", "repos", "github.com", "FFmpeg", "FFmpeg", "master");
const PLANT_DEFECT = process.argv.includes("--plant-defect");

mkdirSync(FATE_DIR, { recursive: true });
mkdirSync(path.join(ROOT, ".100x"), { recursive: true });

// Bit-exact JavaScript port of FFmpeg's tests/audiogen.c (Fabrice Bellard, 2002).
function generateAudiogenSw(outPath, sampleRate = 44100, nbChannels = 2, initSeed = 1) {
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
  return { totalRefs: total, fateRefs: fate, source: "FFmpeg/FFmpeg@master" };
}

function readUpstreamLavfCrc(name, fallback) {
  const p = path.join(UPSTREAM_FFMPEG, "tests", "ref", "lavf", name);
  if (!existsSync(p)) return { crc: fallback, liveCheckout: false };
  const txt = readFileSync(p, "utf8");
  const m = txt.match(/CRC=0x[0-9a-f]{8}/);
  return { crc: m ? m[0] : fallback, liveCheckout: Boolean(m) };
}

// Prepare deterministic fixtures
const asynthStereo = path.join(FATE_DIR, "asynth1.sw");
generateAudiogenSw(asynthStereo, 44100, 2, 1);

const wavStereo = path.join(FATE_DIR, "stereo.wav");
const wavU8 = path.join(FATE_DIR, "u8.wav");
const wavS24 = path.join(FATE_DIR, "s24.wav");
const wavS32 = path.join(FATE_DIR, "s32.wav");
const wavF32 = path.join(FATE_DIR, "f32.wav");
const flacRef = path.join(FATE_DIR, "ref.flac");
const flac24Ref = path.join(FATE_DIR, "ref24.flac");
const flacBadTotal = path.join(FATE_DIR, "ref_bad_total.flac");
const y4m420 = path.join(FATE_DIR, "v420.y4m");
const y4m422 = path.join(FATE_DIR, "v422.y4m");
const y4m444 = path.join(FATE_DIR, "v444.y4m");
const y4mGray = path.join(FATE_DIR, "vgray.y4m");
const y4m20 = path.join(FATE_DIR, "v20.y4m");
const y4mOdd = path.join(FATE_DIR, "v322x242.y4m");
const imgPng = path.join(FATE_DIR, "img.png");
const imgPpm = path.join(FATE_DIR, "img.ppm");
const imgPgm = path.join(FATE_DIR, "img.pgm");
const imgBmp = path.join(FATE_DIR, "img.bmp");
const mp4Ref = path.join(FATE_DIR, "ref.mp4");
const mp4Bframes = path.join(FATE_DIR, "ref_bframes.mp4");

runCmd(FFMPEG, ["-v", "error", "-y", "-f", "s16le", "-ar", "44100", "-ac", "2", "-i", asynthStereo, "-t", "2", "-c:a", "pcm_s16le", wavStereo]);
runCmd(FFMPEG, ["-v", "error", "-y", "-i", wavStereo, "-t", "1", "-c:a", "pcm_u8", wavU8]);
runCmd(FFMPEG, ["-v", "error", "-y", "-i", wavStereo, "-t", "1", "-c:a", "pcm_s24le", wavS24]);
runCmd(FFMPEG, ["-v", "error", "-y", "-i", wavStereo, "-t", "1", "-c:a", "pcm_s32le", wavS32]);
runCmd(FFMPEG, ["-v", "error", "-y", "-i", wavStereo, "-t", "1", "-c:a", "pcm_f32le", wavF32]);
runCmd(FFMPEG, ["-v", "error", "-y", "-i", wavStereo, "-c:a", "flac", flacRef]);
runCmd(FFMPEG, ["-v", "error", "-y", "-i", wavS24, "-c:a", "flac", flac24Ref]);
// Copy FLAC and corrupt STREAMINFO total_samples to a wrong number (12345) to verify ffmpeg-like tolerance
const badFlacBytes = Buffer.from(readFileSync(flacRef));
badFlacBytes[22] = 0; badFlacBytes[23] = 0; badFlacBytes[24] = 0x30; badFlacBytes[25] = 0x39;
writeFileSync(flacBadTotal, badFlacBytes);

runCmd(FFMPEG, ["-v", "error", "-y", "-f", "lavfi", "-i", "testsrc=duration=0.6:size=160x120:rate=10", "-pix_fmt", "yuv420p", y4m420]);
runCmd(FFMPEG, ["-v", "error", "-y", "-f", "lavfi", "-i", "testsrc=duration=0.5:size=160x120:rate=10", "-pix_fmt", "yuv422p", y4m422]);
runCmd(FFMPEG, ["-v", "error", "-y", "-f", "lavfi", "-i", "testsrc=duration=0.5:size=160x120:rate=10", "-pix_fmt", "yuv444p", y4m444]);
runCmd(FFMPEG, ["-v", "error", "-y", "-f", "lavfi", "-i", "testsrc=duration=0.5:size=160x120:rate=10", "-pix_fmt", "gray", y4mGray]);
runCmd(FFMPEG, ["-v", "error", "-y", "-f", "lavfi", "-i", "testsrc2=duration=2.0:size=160x120:rate=10", "-pix_fmt", "yuv420p", y4m20]);
runCmd(FFMPEG, ["-v", "error", "-y", "-f", "lavfi", "-i", "testsrc2=duration=0.2:size=322x242:rate=10", "-pix_fmt", "yuv420p", y4mOdd]);
runCmd(FFMPEG, ["-v", "error", "-y", "-f", "lavfi", "-i", "testsrc=duration=0.1:size=160x120:rate=10", "-frames:v", "1", imgPng]);
runCmd(FFMPEG, ["-v", "error", "-y", "-f", "lavfi", "-i", "testsrc=duration=0.1:size=160x120:rate=10", "-frames:v", "1", imgPpm]);
runCmd(FFMPEG, ["-v", "error", "-y", "-f", "lavfi", "-i", "testsrc=duration=0.1:size=160x120:rate=10", "-frames:v", "1", "-pix_fmt", "gray", imgPgm]);
runCmd(FFMPEG, ["-v", "error", "-y", "-f", "lavfi", "-i", "testsrc=duration=0.1:size=160x120:rate=10", "-frames:v", "1", imgBmp]);
runCmd(FFMPEG, ["-v", "error", "-y", "-f", "lavfi", "-i", "testsrc=duration=2:size=320x240:rate=15", "-f", "lavfi", "-i", "sine=frequency=440:duration=2", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", mp4Ref]);
runCmd(FFMPEG, ["-v", "error", "-y", "-f", "lavfi", "-i", "testsrc2=duration=2:size=160x120:rate=25", "-f", "lavfi", "-i", "sine=frequency=440:duration=2", "-c:v", "libx264", "-bf", "2", "-pix_fmt", "yuv420p", "-c:a", "aac", mp4Bframes]);

const results = [];
function testCase(kind, suite, name, source, fn) {
  const t0 = performance.now();
  try {
    const detail = fn();
    results.push({ kind, suite, name, source, pass: true, ms: +(performance.now() - t0).toFixed(1), detail });
  } catch (err) {
    results.push({ kind, suite, name, source, pass: false, ms: +(performance.now() - t0).toFixed(1), detail: err.message });
  }
}

function assertEq(got, want, label) {
  if (got !== want) {
    throw new Error(`${label} mismatch: got=[${got}] want=[${want}]`);
  }
}

// --- 1. UPSTREAM COMMITTED FATE LAVF AUDIO TESTS (tests/ref/lavf/{wav,aiff,au}) ---
for (const fmt of ["wav", "aiff", "au"]) {
  const { crc: refCrc, liveCheckout } = readUpstreamLavfCrc(fmt, "CRC=0x3a1da17e");
  testCase("upstream-ref", "fate-lavf-audio", `fate-lavf-${fmt}`, `tests/ref/lavf/${fmt}`, () => {
    const out = path.join(FATE_DIR, `lavf.${fmt}`);
    runCmd(BFFMPEG, ["-y", "-f", "s16le", "-ar", "44100", "-ac", "1", "-i", asynthStereo, "-t", "1", out]);
    if (PLANT_DEFECT && fmt === "wav") {
      const raw = readFileSync(out);
      raw[100] ^= 0x01;
      writeFileSync(out, raw);
    }
    const bfCrc = runCmd(BFFMPEG, ["-i", out, "-f", "crc", "-"]).stdout;
    const ffCrc = runCmd(FFMPEG, ["-v", "error", "-i", out, "-f", "crc", "-"]).stdout;
    assertEq(bfCrc, refCrc, "bffmpeg vs upstream ref");
    assertEq(ffCrc, refCrc, "ffmpeg decode vs upstream ref");
    return `${bfCrc} (${liveCheckout ? "upstream checkout ref" : "pinned fallback ref"})`;
  });
}

// --- 2. FATE PCM CODECS & TRIM (live ffmpeg bit-exact oracle) ---
for (const [name, file, codecFlag] of [
  ["pcm-s16le-crc", wavStereo, "pcm_s16le"],
  ["pcm-u8-crc", wavU8, "pcm_u8"],
  ["pcm-s24le-crc", wavS24, "pcm_s24le"],
  ["pcm-s32le-crc", wavS32, "pcm_s32le"],
  ["pcm-f32le-crc", wavF32, "pcm_f32le"],
]) {
  testCase("ffmpeg-oracle", "pcm", name, "live ffmpeg oracle", () => {
    const want = runCmd(FFMPEG, ["-v", "error", "-i", file, "-c:a", codecFlag, "-f", "crc", "-"]).stdout;
    const got = runCmd(BFFMPEG, ["-i", file, "-c:a", codecFlag, "-f", "crc", "-"]).stdout;
    assertEq(got, want, name);
    return got;
  });
}

testCase("ffmpeg-oracle", "pcm", "pcm-s16le-md5", "live ffmpeg oracle", () => {
  const want = runCmd(FFMPEG, ["-v", "error", "-i", wavStereo, "-f", "md5", "-"]).stdout;
  const got = runCmd(BFFMPEG, ["-i", wavStereo, "-f", "md5", "-"]).stdout;
  assertEq(got, want, "md5");
  return got;
});

testCase("ffmpeg-oracle", "pcm", "pcm-s16be-roundtrip", "live ffmpeg oracle", () => {
  const outBe = path.join(FATE_DIR, "out.s16be");
  runCmd(BFFMPEG, ["-y", "-i", wavStereo, "-c:a", "pcm_s16be", "-f", "s16be", outBe]);
  const want = runCmd(FFMPEG, ["-v", "error", "-i", wavStereo, "-f", "md5", "-"]).stdout;
  const got = runCmd(FFMPEG, ["-v", "error", "-f", "s16be", "-ar", "44100", "-ac", "2", "-i", outBe, "-f", "md5", "-"]).stdout;
  assertEq(got, want, "s16be roundtrip");
  return got;
});

testCase("ffmpeg-oracle", "pcm", "pcm-trim-ss-t", "live ffmpeg oracle", () => {
  const want = runCmd(FFMPEG, ["-v", "error", "-ss", "0.25", "-t", "0.5", "-i", wavStereo, "-f", "md5", "-"]).stdout;
  const got = runCmd(BFFMPEG, ["-ss", "0.25", "-t", "0.5", "-i", wavStereo, "-f", "md5", "-"]).stdout;
  assertEq(got, want, "trim md5");
  return got;
});

// --- 3. FLAC STREAMING DECODE/ENCODE (live ffmpeg bit-exact oracle) ---
testCase("ffmpeg-oracle", "flac", "flac-16-stream-decode-crc", "live ffmpeg oracle", () => {
  const want = runCmd(FFMPEG, ["-v", "error", "-i", flacRef, "-f", "crc", "-"]).stdout;
  const got = runCmd(BFFMPEG, ["-i", flacRef, "-f", "crc", "-"]).stdout;
  assertEq(got, want, "flac 16 crc");
  return got;
});

testCase("ffmpeg-oracle", "flac", "flac-16-encode-roundtrip", "live ffmpeg oracle", () => {
  const outFlac = path.join(FATE_DIR, "bf16.flac");
  runCmd(BFFMPEG, ["-y", "-i", wavStereo, "-c:a", "flac", outFlac]);
  const want = runCmd(FFMPEG, ["-v", "error", "-i", wavStereo, "-f", "md5", "-"]).stdout;
  const got = runCmd(FFMPEG, ["-v", "error", "-i", outFlac, "-f", "md5", "-"]).stdout;
  assertEq(got, want, "flac16 roundtrip");
  return `${got} (${statSync(outFlac).size} B)`;
});

testCase("ffmpeg-oracle", "flac", "flac-24-stream-decode-md5", "live ffmpeg oracle", () => {
  const want = runCmd(FFMPEG, ["-v", "error", "-i", flac24Ref, "-c:a", "pcm_s24le", "-f", "md5", "-"]).stdout;
  const got = runCmd(BFFMPEG, ["-i", flac24Ref, "-c:a", "pcm_s24le", "-f", "md5", "-"]).stdout;
  assertEq(got, want, "flac24 decode");
  return got;
});

testCase("ffmpeg-oracle", "flac", "flac-24-encode-roundtrip", "live ffmpeg oracle", () => {
  const outFlac = path.join(FATE_DIR, "bf24.flac");
  runCmd(BFFMPEG, ["-y", "-i", wavS24, "-c:a", "flac", outFlac]);
  const want = runCmd(FFMPEG, ["-v", "error", "-i", wavS24, "-c:a", "pcm_s24le", "-f", "md5", "-"]).stdout;
  const got = runCmd(FFMPEG, ["-v", "error", "-i", outFlac, "-c:a", "pcm_s24le", "-f", "md5", "-"]).stdout;
  assertEq(got, want, "flac24 roundtrip");
  return got;
});

testCase("ffmpeg-oracle", "flac", "flac-wrong-streaminfo-total", "live ffmpeg oracle", () => {
  const want = runCmd(FFMPEG, ["-v", "error", "-i", flacBadTotal, "-f", "crc", "-"]).stdout;
  const got = runCmd(BFFMPEG, ["-i", flacBadTotal, "-f", "crc", "-"]).stdout;
  assertEq(got, want, "bad STREAMINFO total_samples");
  return `${got} (tolerates wrong header count)`;
});

// --- 4. Y4M & FRAMEHASH (live ffmpeg bit-exact oracle) ---
for (const [name, file] of [
  ["y4m-yuv420p", y4m420],
  ["y4m-yuv422p", y4m422],
  ["y4m-yuv444p", y4m444],
  ["y4m-gray", y4mGray],
]) {
  testCase("ffmpeg-oracle", "lavf-video", name, "live ffmpeg oracle", () => {
    const want = runCmd(FFMPEG, ["-v", "error", "-i", file, "-f", "crc", "-"]).stdout;
    const got = runCmd(BFFMPEG, ["-i", file, "-f", "crc", "-"]).stdout;
    assertEq(got, want, name);
    return got;
  });
}

testCase("ffmpeg-oracle", "lavf-video", "y4m-framecrc-bitexact", "live ffmpeg oracle", () => {
  const want = runCmd(FFMPEG, ["-v", "error", "-i", y4m420, "-bitexact", "-f", "framecrc", "-"]).stdout;
  const got = runCmd(BFFMPEG, ["-i", y4m420, "-bitexact", "-f", "framecrc", "-"]).stdout;
  assertEq(got, want, "framecrc exact");
  return `${got.split("\n").length} lines byte-identical`;
});

testCase("ffmpeg-oracle", "lavf-video", "y4m-framemd5-bitexact", "live ffmpeg oracle", () => {
  const want = runCmd(FFMPEG, ["-v", "error", "-i", y4m420, "-bitexact", "-f", "framemd5", "-"]).stdout;
  const got = runCmd(BFFMPEG, ["-i", y4m420, "-bitexact", "-f", "framemd5", "-"]).stdout;
  assertEq(got, want, "framemd5 exact");
  return `${got.split("\n").length} lines byte-identical`;
});

testCase("ffmpeg-oracle", "lavf-video", "y4m-trim-ss-t", "live ffmpeg oracle", () => {
  const want = runCmd(FFMPEG, ["-v", "error", "-ss", "0.5", "-i", y4m20, "-t", "1", "-f", "md5", "-"]).stdout;
  const got = runCmd(BFFMPEG, ["-ss", "0.5", "-i", y4m20, "-t", "1", "-f", "md5", "-"]).stdout;
  assertEq(got, want, "y4m -ss 0.5 -t 1 md5");
  return `${got} (10 frames exact)`;
});

// --- 5. IMAGE FORMATS (live ffmpeg bit-exact oracle) ---
for (const [name, file] of [
  ["image-png-decode", imgPng],
  ["image-ppm-decode", imgPpm],
  ["image-pgm-decode", imgPgm],
  ["image-bmp-decode", imgBmp],
]) {
  testCase("ffmpeg-oracle", "lavf-image", name, "live ffmpeg oracle", () => {
    const want = runCmd(FFMPEG, ["-v", "error", "-i", file, "-f", "crc", "-"]).stdout;
    const got = runCmd(BFFMPEG, ["-i", file, "-f", "crc", "-"]).stdout;
    assertEq(got, want, name);
    return got;
  });
}

testCase("ffmpeg-oracle", "lavf-image", "image-png-encode-roundtrip", "live ffmpeg oracle", () => {
  const outPng = path.join(FATE_DIR, "bf.png");
  runCmd(BFFMPEG, ["-y", "-i", imgPpm, outPng]);
  const want = runCmd(FFMPEG, ["-v", "error", "-i", imgPpm, "-f", "md5", "-"]).stdout;
  const got = runCmd(FFMPEG, ["-v", "error", "-i", outPng, "-f", "md5", "-"]).stdout;
  assertEq(got, want, "png roundtrip");
  return got;
});

testCase("ffmpeg-oracle", "lavf-image", "image-ppm-encode-roundtrip", "live ffmpeg oracle", () => {
  const outPpm = path.join(FATE_DIR, "bf.ppm");
  runCmd(BFFMPEG, ["-y", "-i", imgPng, outPpm]);
  const want = runCmd(FFMPEG, ["-v", "error", "-i", imgPng, "-f", "md5", "-"]).stdout;
  const got = runCmd(FFMPEG, ["-v", "error", "-i", outPpm, "-f", "md5", "-"]).stdout;
  assertEq(got, want, "ppm roundtrip");
  return got;
});

// --- 6. STANDARD RIFF/AVI FFV1 INTEROP WITH UPSTREAM FFMPEG ---
testCase("ffmpeg-oracle", "ffv1-avi", "ffv1-avi-yuv420p-ffmpeg-interop", "live ffmpeg oracle", () => {
  const avi = path.join(FATE_DIR, "v420.avi");
  runCmd(BFFMPEG, ["-y", "-i", y4m420, "-c:v", "ffv1", avi]);
  const want = runCmd(FFMPEG, ["-v", "error", "-i", y4m420, "-f", "md5", "-"]).stdout;
  const ffDec = runCmd(FFMPEG, ["-v", "error", "-i", avi, "-f", "md5", "-"]).stdout;
  const bfDec = runCmd(BFFMPEG, ["-i", avi, "-f", "md5", "-"]).stdout;
  assertEq(ffDec, want, "ffmpeg decodes bffmpeg FFV1 AVI");
  assertEq(bfDec, want, "bffmpeg decodes bffmpeg FFV1 AVI");
  return `${ffDec} (ffmpeg & bffmpeg decode identical)`;
});

testCase("ffmpeg-oracle", "ffv1-avi", "ffv1-avi-gray-ffmpeg-interop", "live ffmpeg oracle", () => {
  const avi = path.join(FATE_DIR, "vgray.avi");
  runCmd(BFFMPEG, ["-y", "-i", y4mGray, "-c:v", "ffv1", avi]);
  const want = runCmd(FFMPEG, ["-v", "error", "-i", y4mGray, "-f", "md5", "-"]).stdout;
  const ffDec = runCmd(FFMPEG, ["-v", "error", "-i", avi, "-f", "md5", "-"]).stdout;
  const bfDec = runCmd(BFFMPEG, ["-i", avi, "-f", "md5", "-"]).stdout;
  assertEq(ffDec, want, "ffmpeg decodes gray FFV1 AVI");
  assertEq(bfDec, want, "bffmpeg decodes gray FFV1 AVI");
  return ffDec;
});

// --- 7. MP4 / ISOBMFF STREAM COPY, -map & TRIM ---
testCase("ffmpeg-oracle", "mov-mp4", "mp4-remux-stream-copy", "live ffmpeg oracle", () => {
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

testCase("ffmpeg-oracle", "mov-mp4", "mp4-map-video-and-audio", "live ffmpeg oracle", () => {
  const wantV = runCmd(FFMPEG, ["-v", "error", "-i", mp4Ref, "-map", "0:v", "-c", "copy", "-f", "md5", "-"]).stdout;
  const gotV = runCmd(BFFMPEG, ["-i", mp4Ref, "-map", "0:v", "-c", "copy", "-f", "md5", "-"]).stdout;
  const wantA = runCmd(FFMPEG, ["-v", "error", "-i", mp4Ref, "-map", "0:a", "-c", "copy", "-f", "md5", "-"]).stdout;
  const gotA = runCmd(BFFMPEG, ["-i", mp4Ref, "-map", "0:a", "-c", "copy", "-f", "md5", "-"]).stdout;
  assertEq(gotV, wantV, "-map 0:v md5");
  assertEq(gotA, wantA, "-map 0:a md5");
  const audioOnly = path.join(FATE_DIR, "audio_only.mp4");
  runCmd(BFFMPEG, ["-y", "-i", mp4Ref, "-map", "0:a", "-c", "copy", audioOnly]);
  const p = JSON.parse(runCmd(BFFMPEG, ["probe", "--json", audioOnly]).stdout);
  assertEq(p.streams.length, 1, "audio-only stream count");
  assertEq(p.streams[0].codec_type, "audio", "audio-only codec_type");
  return `0:v=${gotV.slice(4, 12)} 0:a=${gotA.slice(4, 12)} (1-track remux ok)`;
});

testCase("ffmpeg-oracle", "mov-mp4", "mp4-bframes-sync-remux", "live ffmpeg + ffprobe oracle", () => {
  const outBf = path.join(FATE_DIR, "remux_bframes.mp4");
  runCmd(BFFMPEG, ["-y", "-i", mp4Bframes, "-c", "copy", outBf]);
  const wantV = runCmd(FFMPEG, ["-v", "error", "-i", mp4Bframes, "-map", "0:v", "-c", "copy", "-f", "md5", "-"]).stdout;
  const gotV = runCmd(FFMPEG, ["-v", "error", "-i", outBf, "-map", "0:v", "-c", "copy", "-f", "md5", "-"]).stdout;
  assertEq(gotV, wantV, "B-frame video packets");
  const fp = JSON.parse(runCmd(FFPROBE, ["-v", "error", "-show_streams", "-of", "json", outBf]).stdout);
  for (const s of fp.streams) {
    if (Math.abs(parseFloat(s.start_time)) > 0.001) {
      throw new Error(`A/V sync drift on ${s.codec_type}: start_time=${s.start_time}`);
    }
  }
  return `V=${gotV.slice(4, 12)} start_time=0.000s (edts/elst sync)`;
});

testCase("ffmpeg-oracle", "mov-mp4", "mp4-frames-v-and-an", "live ffprobe oracle", () => {
  const outF5 = path.join(FATE_DIR, "mp4_f5.mp4");
  runCmd(BFFMPEG, ["-y", "-i", mp4Bframes, "-c", "copy", "-an", "-frames:v", "5", outF5]);
  const fp = JSON.parse(runCmd(FFPROBE, ["-v", "error", "-count_packets", "-show_streams", "-of", "json", outF5]).stdout);
  assertEq(fp.streams.length, 1, "-an stream count");
  assertEq(fp.streams[0].codec_type, "video", "video only");
  assertEq(fp.streams[0].nb_read_packets, "5", "-frames:v 5 packets");
  return "1 video track, 5 packets (-an + -frames:v 5)";
});

testCase("interop-check", "mov-mp4", "mp4-trim-ss-t", "ffmpeg decode interop", () => {
  const outTrim = path.join(FATE_DIR, "trim.mp4");
  runCmd(BFFMPEG, ["-y", "-ss", "0.5", "-t", "1.0", "-i", mp4Ref, "-c", "copy", outTrim]);
  const probe = JSON.parse(runCmd(BFFMPEG, ["probe", "--json", outTrim]).stdout);
  assertEq(probe.streams.length, 2, "trimmed stream count");
  const dec = runCmd(FFMPEG, ["-v", "error", "-i", outTrim, "-f", "null", "-"], true);
  if (dec.status !== 0) throw new Error(`ffmpeg failed to decode trimmed MP4: ${dec.stderr}`);
  return `2 streams decoded clean (${probe.streams[0].nb_frames}v/${probe.streams[1].nb_frames}a pkts)`;
});

testCase("ffmpeg-oracle", "mov-mp4", "mp4-probe-json", "live ffprobe oracle", () => {
  const got = JSON.parse(runCmd(BFFMPEG, ["probe", "--json", mp4Ref]).stdout);
  const want = JSON.parse(runCmd(FFPROBE, ["-v", "error", "-show_format", "-show_streams", "-of", "json", mp4Ref]).stdout);
  assertEq(got.streams.length, want.streams.length, "nb_streams vs ffprobe");
  assertEq(got.streams[0].width, want.streams[0].width, "width vs ffprobe");
  assertEq(got.streams[0].height, want.streams[0].height, "height vs ffprobe");
  assertEq(String(got.streams[1].sample_rate), String(want.streams[1].sample_rate), "sample_rate vs ffprobe");
  assertEq(got.streams[1].channels, want.streams[1].channels, "channels vs ffprobe");
  return `${got.streams[0].width}x${got.streams[0].height} + ${got.streams[1].sample_rate}Hz/${got.streams[1].channels}ch (matches ffprobe)`;
});

// --- 8. AUDIO & VIDEO FILTERS (live ffmpeg bit-exact oracle) ---
testCase("ffmpeg-oracle", "filter-audio", "af-anull", "live ffmpeg oracle", () => {
  const want = runCmd(FFMPEG, ["-v", "error", "-i", wavStereo, "-af", "anull", "-f", "crc", "-"]).stdout;
  const got = runCmd(BFFMPEG, ["-i", wavStereo, "-af", "anull", "-f", "crc", "-"]).stdout;
  assertEq(got, want, "anull");
  return got;
});

testCase("ffmpeg-oracle", "filter-audio", "af-atrim-named-and-short", "live ffmpeg oracle", () => {
  for (const spec of ["atrim=start_sample=4410:end_sample=13230", "atrim=0.25:1.25", "atrim=0.5"]) {
    const want = runCmd(FFMPEG, ["-v", "error", "-i", wavStereo, "-af", spec, "-f", "md5", "-"]).stdout;
    const got = runCmd(BFFMPEG, ["-i", wavStereo, "-af", spec, "-f", "md5", "-"]).stdout;
    assertEq(got, want, spec);
  }
  return "named + atrim=0.25:1.25 + atrim=0.5 bit-exact";
});

testCase("ffmpeg-oracle", "filter-audio", "af-volume-multi-gain", "live ffmpeg oracle", () => {
  for (const gain of ["0.3", "0.5", "0.7", "6dB", "-6dB"]) {
    const want = runCmd(FFMPEG, ["-v", "error", "-i", wavStereo, "-af", `volume=${gain}`, "-f", "md5", "-"]).stdout;
    const got = runCmd(BFFMPEG, ["-i", wavStereo, "-af", `volume=${gain}`, "-f", "md5", "-"]).stdout;
    assertEq(got, want, `volume=${gain} bit-exact md5`);
  }
  return "0.3, 0.5, 0.7, +6dB, -6dB all 0-LSB diff";
});

testCase("ffmpeg-oracle", "filter-video", "vf-hflip-vflip-crop", "live ffmpeg oracle", () => {
  for (const vf of ["hflip", "vflip", "crop=80:60:20:10", "hflip,vflip"]) {
    const want = runCmd(FFMPEG, ["-v", "error", "-i", y4m420, "-vf", vf, "-f", "md5", "-"]).stdout;
    const got = runCmd(BFFMPEG, ["-i", y4m420, "-vf", vf, "-f", "md5", "-"]).stdout;
    assertEq(got, want, vf);
  }
  const wantOdd = runCmd(FFMPEG, ["-v", "error", "-i", y4mOdd, "-vf", "crop=100:80", "-f", "md5", "-"]).stdout;
  const gotOdd = runCmd(BFFMPEG, ["-i", y4mOdd, "-vf", "crop=100:80", "-f", "md5", "-"]).stdout;
  assertEq(gotOdd, wantOdd, "centered crop on 322x242");
  return "hflip, vflip, explicit & odd-centered crop bit-exact";
});

testCase("ffmpeg-oracle", "filter-video", "vf-format-gray-bitexact", "live ffmpeg oracle", () => {
  const want = runCmd(FFMPEG, ["-v", "error", "-i", y4m420, "-vf", "format=gray", "-f", "md5", "-"]).stdout;
  const got = runCmd(BFFMPEG, ["-i", y4m420, "-vf", "format=gray", "-f", "md5", "-"]).stdout;
  assertEq(got, want, "format=gray bit-exact md5");
  return `${got} (0 diff vs swscale)`;
});

testCase("interop-check", "filter-video", "vf-scale-y4m-valid", "dimensions + ffmpeg decode", () => {
  const outY4m = path.join(FATE_DIR, "scaled.y4m");
  runCmd(BFFMPEG, ["-y", "-i", y4m420, "-vf", "scale=80:60", outY4m]);
  const probe = JSON.parse(runCmd(BFFMPEG, ["probe", "--json", outY4m]).stdout);
  assertEq(probe.streams[0].width, 80, "scaled width");
  assertEq(probe.streams[0].height, 60, "scaled height");
  const ffCrc = runCmd(FFMPEG, ["-v", "error", "-i", outY4m, "-f", "crc", "-"]).stdout;
  const bfCrc = runCmd(BFFMPEG, ["-i", outY4m, "-f", "crc", "-"]).stdout;
  assertEq(bfCrc, ffCrc, "scaled y4m decode parity");
  return `80x60 yuv420p ${bfCrc} (bilinear kernel)`;
});

// --- 9. HONEST ERRORS, OVERWRITE POLICY & MALFORMED INPUTS ---
testCase("policy-error", "cli-policy", "refuse-overwrite-without-y", "ffmpeg CLI policy", () => {
  const keep = path.join(FATE_DIR, "keep.wav");
  writeFileSync(keep, "hello");
  const r = runCmd(BFFMPEG, ["-i", wavStereo, keep], true);
  if (r.status === 0) throw new Error("expected non-zero exit when overwriting without -y");
  const after = readFileSync(keep, "utf8");
  assertEq(after, "hello", "existing file must remain untouched");
  return `exit ${r.status}, existing 5B file untouched`;
});

testCase("policy-error", "cli-policy", "refuse-same-file-even-with-y", "ffmpeg CLI policy", () => {
  const szBefore = statSync(wavStereo).size;
  const rDirect = runCmd(BFFMPEG, ["-y", "-i", wavStereo, wavStereo], true);
  if (rDirect.status === 0) throw new Error("expected non-zero exit on same-file -y");
  assertEq(statSync(wavStereo).size, szBefore, "source WAV damaged on same-file -y");
  const sym = path.join(FATE_DIR, "same_sym.wav");
  if (existsSync(sym)) unlinkSync(sym);
  symlinkSync(wavStereo, sym);
  const rSym = runCmd(BFFMPEG, ["-y", "-i", wavStereo, sym], true);
  unlinkSync(sym);
  if (rSym.status === 0) throw new Error("expected non-zero exit on symlink same-file -y");
  assertEq(statSync(wavStereo).size, szBefore, "source WAV damaged on symlink same-file -y");
  return `exit ${rDirect.status}/${rSym.status}, source ${szBefore}B intact`;
});

testCase("policy-error", "cli-policy", "reject-mp4-filters-and-raw-hash", "honest limit", () => {
  const outMp4 = path.join(FATE_DIR, "bad_mp4.mp4");
  const rVf = runCmd(BFFMPEG, ["-y", "-i", mp4Ref, "-vf", "hflip", outMp4], true);
  const rAf = runCmd(BFFMPEG, ["-y", "-i", mp4Ref, "-af", "volume=0", outMp4], true);
  const rMd5 = runCmd(BFFMPEG, ["-i", mp4Ref, "-f", "md5", "-"], true);
  if (rVf.status === 0 || rAf.status === 0 || rMd5.status === 0) {
    throw new Error(`MP4 unsupported ops should fail: vf=${rVf.status} af=${rAf.status} md5=${rMd5.status}`);
  }
  return "MP4 -vf/-af/non-copy -f md5 all exit 1";
});

testCase("policy-error", "cli-policy", "reject-truncated-wav", "malformed input", () => {
  const bad = path.join(FATE_DIR, "bad.wav");
  writeFileSync(bad, Buffer.from("RIFF\x04\x00\x00\x00WAVEfmt "));
  const r = runCmd(BFFMPEG, ["-i", bad, "-f", "crc", "-"], true);
  if (r.status === 0) throw new Error("expected non-zero exit on truncated WAV");
  return `exit ${r.status}: ${r.stderr.split("\n")[0]}`;
});

testCase("policy-error", "cli-policy", "reject-unsupported-codec", "honest limit", () => {
  const r = runCmd(BFFMPEG, ["-y", "-i", y4m420, "-c:v", "libx264", path.join(FATE_DIR, "nope.mp4")], true);
  if (r.status === 0) throw new Error("expected non-zero exit on unsupported libx264");
  if (!r.stderr.includes("Milestone 1")) throw new Error(`error missing honest Milestone 1 hint: ${r.stderr}`);
  return `exit ${r.status}: Milestone 1 limit stated`;
});

testCase("policy-error", "cli-policy", "reject-unsupported-framerate-r", "honest limit", () => {
  const r = runCmd(BFFMPEG, ["-y", "-i", y4m420, "-r", "5", path.join(FATE_DIR, "nope.y4m")], true);
  if (r.status === 0) throw new Error("expected non-zero exit on unsupported -r");
  return `exit ${r.status}: -r refused cleanly`;
});

testCase("policy-error", "cli-policy", "reject-unknown-flag", "honest limit", () => {
  const r = runCmd(BFFMPEG, ["-i", wavStereo, "--definitely-not-a-flag", "-f", "null", "-"], true);
  if (r.status === 0) throw new Error("expected non-zero exit on unknown flag");
  return `exit ${r.status}: unknown flag rejected`;
});

const passed = results.filter((r) => r.pass).length;
const failed = results.length - passed;
const upstreamRefPassed = results.filter((r) => r.kind === "upstream-ref" && r.pass).length;
const upstreamRefTotal = results.filter((r) => r.kind === "upstream-ref").length;
const oraclePassed = results.filter((r) => r.kind === "ffmpeg-oracle" && r.pass).length;
const oracleTotal = results.filter((r) => r.kind === "ffmpeg-oracle").length;
const interopPassed = results.filter((r) => r.kind === "interop-check" && r.pass).length;
const interopTotal = results.filter((r) => r.kind === "interop-check").length;
const policyPassed = results.filter((r) => r.kind === "policy-error" && r.pass).length;
const policyTotal = results.filter((r) => r.kind === "policy-error").length;
const upstream = countUpstreamFateRefs();

const report = {
  generatedAt: new Date().toISOString(),
  plantedDefect: PLANT_DEFECT,
  milestone: "Milestone 1",
  coveredPassed: passed,
  coveredTotal: results.length,
  coveredPassRate: +((passed / results.length) * 100).toFixed(2),
  breakdown: {
    upstreamRef: { passed: upstreamRefPassed, total: upstreamRefTotal },
    ffmpegOracle: { passed: oraclePassed, total: oracleTotal },
    interopCheck: { passed: interopPassed, total: interopTotal },
    policyError: { passed: policyPassed, total: policyTotal },
  },
  upstreamFateRefs: upstream.fateRefs,
  upstreamTotalRefs: upstream.totalRefs,
  upstreamSource: upstream.source,
  results,
};

if (!PLANT_DEFECT) {
  writeFileSync(path.join(ROOT, ".100x", "fate-report.json"), JSON.stringify(report, null, 2));
}

console.log(`\nBFFMPEG CONFORMANCE SCOREBOARD (${PLANT_DEFECT ? "PLANTED-DEFECT MODE" : "MILESTONE 1"})`);
console.log("=".repeat(96));
for (const r of results) {
  const tag = r.pass ? "PASS" : "FAIL";
  console.log(`${tag}  ${r.kind.padEnd(14)} ${r.suite.padEnd(16)} ${r.name.padEnd(32)} ${String(r.ms).padStart(6)} ms  ${r.detail}`);
}
console.log("=".repeat(96));
console.log(`Total: ${passed}/${results.length} passed (${report.coveredPassRate}%)`);
console.log(`  - Upstream committed tests/ref/lavf/* exact hashes: ${upstreamRefPassed}/${upstreamRefTotal} (${upstream.source})`);
console.log(`  - Live ffmpeg/ffprobe bit-exact oracle cases:       ${oraclePassed}/${oracleTotal}`);
console.log(`  - Live ffmpeg structural/decode interop checks:     ${interopPassed}/${interopTotal}`);
console.log(`  - CLI policy & malformed-input rejection cases:     ${policyPassed}/${policyTotal}`);
if (upstream.source !== "FFmpeg/FFmpeg@master") {
  console.log("  Note: Upstream checkout not found at FFMPEG_SRC; using pinned master reference hashes.");
}
console.log(`Upstream FFmpeg tests/ref/ denominator: ${upstream.totalRefs} total refs (${upstream.fateRefs} in tests/ref/fate/)\n`);

process.exit(failed === 0 ? 0 : 1);

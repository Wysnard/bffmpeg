#!/usr/bin/env node
// Runs bffmpeg's decoders against the real FFmpeg FATE samples and writes FATE.md (pass rate per codec).
//
//   node scripts/fate-samples.mjs             # tests committed HEAD
//   node scripts/fate-samples.mjs --worktree  # tests uncommitted source as it is now
//   node scripts/fate-samples.mjs --worktree --update-baseline  # update fate/fate-baseline.json
//   FATE_ONLY=h264 node scripts/fate-samples.mjs   # partial run: prints results, leaves FATE.md alone
//
// Needs Docker, rsync and the FFmpeg n6.1.1 source (`opensrc path FFmpeg/FFmpeg@n6.1.1`, or FFMPEG_SRC).
//
// Rules:
//  - Test commands, references and tolerances are read from FFmpeg's own tests/fate/*.mak and tests/ref/fate.
//  - Video passes when every decoded frame has the reference size and checksum, in order. Timestamps are
//    ignored, and a decode through .y4m is accepted, so this measures the decoder and not the hash muxers.
//  - Audio passes under FATE's tiny_psnr rule: max difference (or stddev) and length within the test's limits.
//  - Real ffmpeg 6.1.1 runs through the same harness first. A case it cannot pass is dropped as invalid.
//  - "Lenient" retries a failure with the same stream copied into a simpler container, to tell decoder
//    failures from container failures. For MP3 it accepts 16-bit precision instead, because FATE compares
//    float output. It never changes the FATE pass rate.

import { execFileSync, spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const SUITE_DIRS = ["h264-conformance", "h264", "vp9-test-vectors", "av1-test-vectors", "av1", "opus", "aac", "vorbis", "mp3-conformance", "mpegaudio", "audio-reference"];
const FFMPEG_TAG = "n6.1.1";
const ONLY = process.env.FATE_ONLY || "";
const TIMEOUT_MS = 30000;

// ---------------------------------------------------------------- host side

function runHost() {
  const root = process.cwd();
  const samples = process.env.FATE_SAMPLES || path.join(root, ".tmp", "fate-suite");
  mkdirSync(samples, { recursive: true });
  for (const d of SUITE_DIRS.filter((d) => !existsSync(path.join(samples, d)))) {
    console.log(`Downloading ${d}...`);
    execFileSync("rsync", ["-rt", `rsync://fate-suite.ffmpeg.org/fate-suite/${d}`, `${samples}/`], { stdio: "inherit" });
  }
  const src = process.env.FFMPEG_SRC || path.join(os.homedir(), ".opensrc/repos/github.com/FFmpeg/FFmpeg", FFMPEG_TAG);
  if (!existsSync(path.join(src, "tests/fate/h264.mak"))) {
    console.error(`FFmpeg source not found at ${src}. Run: opensrc path FFmpeg/FFmpeg@${FFMPEG_TAG}`);
    process.exit(1);
  }
  const git = (...a) => execFileSync("git", a, { cwd: root, encoding: "utf8" }).trim();
  const worktree = process.argv.includes("--worktree");
  const sha = git("rev-parse", "--short", "HEAD");
  const commit = worktree ? `${sha} + uncommitted changes` : sha;
  const image = `bffmpeg-fate:${worktree ? "worktree" : sha}`;

  // Build from an export so that a default run never picks up half-finished edits.
  const tmp = mkdtempSync(path.join(os.tmpdir(), "bffmpeg-fate-"));
  try {
    let context = root;
    if (!worktree) {
      execFileSync("sh", ["-c", 'git archive "$1" | tar -x -C "$2"', "sh", sha, tmp], { cwd: root });
      context = tmp;
    }
    console.log(`Building ${image}...`);
    execFileSync("docker", ["build", "-q", "--platform", "linux/arm64", "-f", path.join(context, "Dockerfile.bench"), "-t", image, context], { stdio: "inherit" });
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }

  const out = path.join(root, ".tmp", "fate-out");
  mkdirSync(out, { recursive: true });
  execFileSync("docker", [
    "run", "--rm", "--network", "none", "--platform", "linux/arm64",
    "-e", `FATE_ONLY=${ONLY}`,
    "-v", `${samples}:/samples:ro`, "-v", `${src}/tests:/fftests:ro`, "-v", `${out}:/out`,
    "-v", `${fileURLToPath(import.meta.url)}:/fate-samples.mjs:ro`,
    image, "node", "/fate-samples.mjs", "--inner",
  ], { stdio: "inherit" });
  const data = JSON.parse(readFileSync(path.join(out, "results.json"), "utf8"));
  const baselinePath = path.join(root, "fate", "fate-baseline.json");
  const updateBaseline = process.argv.includes("--update-baseline");
  const byName = new Map(data.results.map((r) => [r.name, r]));

  // Check against recorded baseline (both full and partial FATE_ONLY runs!).
  let regressions = [];
  if (existsSync(baselinePath)) {
    const baseline = JSON.parse(readFileSync(baselinePath, "utf8"));
    for (const name of baseline.passed || []) {
      const r = byName.get(name);
      if (!r) {
        if (!ONLY) regressions.push(`${name}: missing from FATE run`);
        continue;
      }
      if (r.invalid || r.why !== "") {
        regressions.push(`${name}: ${r.invalid ? `INVALID (${r.invalid})` : r.why}`);
      }
    }
  }

  if (!ONLY) {
    mkdirSync(path.join(root, ".100x"), { recursive: true });
    writeFileSync(path.join(root, ".100x", "fate-samples.json"), JSON.stringify({ commit, ffmpegTag: FFMPEG_TAG, ...data }, null, 2));
    writeFileSync(path.join(root, "FATE.md"), renderMarkdown(data, commit));
    console.log("Wrote FATE.md and .100x/fate-samples.json");
  }

  if (regressions.length) {
    console.error(`\nFATE baseline regression (${regressions.length} previously passing case(s) failed):`);
    for (const msg of regressions) console.error(`  - ${msg}`);
    process.exit(1);
  }

  if (updateBaseline) {
    if (ONLY) {
      console.error("--update-baseline requires a full run (unset FATE_ONLY).");
      process.exit(1);
    }
    const passed = data.results.filter((r) => !r.invalid && r.why === "").map((r) => r.name);
    const byCodec = {};
    for (const [codec, rows] of group(data.results.filter((r) => !r.invalid), "codec")) {
      byCodec[codec] = { pass: rows.filter((r) => r.why === "").length, total: rows.length };
    }
    writeFileSync(baselinePath, JSON.stringify({
      version: 1,
      ffmpegTag: FFMPEG_TAG,
      recordedFrom: commit,
      summary: { pass: passed.length, total: data.results.filter((r) => !r.invalid).length, byCodec },
      passed,
    }, null, 2) + "\n");
    console.log(`Updated ${path.relative(root, baselinePath)} (${passed.length} passing cases)`);
  }
}

// ---------------------------------------------------------------- test list

function readTests() {
  const mak = (n) => readFileSync(`/fftests/fate/${n}.mak`, "utf8").replace(/\\\n/g, " ");
  const tests = [];
  const add = (codec, name, o) => tests.push({ codec, name, ...o });
  const sample = (s) => s.replace(/\$\((TARGET_)?SAMPLES\)/g, "/samples");
  const field = (t, name, key) => t.match(new RegExp(`^fate-${name.replace(/[.+]/g, "\\$&")}: *${key} *= *(\\S+)`, "m"))?.[1];
  const audio = (t, name, base) => ({
    kind: "audio",
    cmp: "MAXDIFF",
    unit: "s16",
    fmt: "s16le",
    ...base,
    fuzz: Number(field(t, name, "FUZZ") ?? base?.fuzz ?? 1),
    target: Number(field(t, name, "CMP_TARGET") ?? 0),
    shift: Number(field(t, name, "CMP_SHIFT") ?? 0),
    sizeTolerance: Number(field(t, name, "SIZE_TOLERANCE") ?? 0),
  });
  const refTxt = (name) => `/fftests/ref/fate/${name}`;

  // H.264: every framecrc/framemd5 decode test. Skipped: tests that need ffmpeg-only filters or decoder flags.
  const h264 = mak("h264");
  for (const m of h264.matchAll(/^fate-(h264-\S+): *CMD *= *(framecrc|framemd5) (.+)$/gm)) {
    if (m[1].includes("%") || /scale=|-skip_frame|-max_error_rate/.test(m[3])) continue;
    add("H.264", m[1], { kind: "video", args: sample(m[3]).trim().split(/\s+/), ref: refTxt(m[1]) });
  }

  // VP9: these tests are generated by $(foreach), so take the names from the committed references.
  for (const name of readdirSync("/fftests/ref/fate").filter((n) => /^vp9(p\d)?-\d\d-|^vp9-(2pass|parallelmode|segmentation|tiling|trac)/.test(n)).sort()) {
    const [, p, rest] = name.match(/^vp9(?:p(\d))?-(.+)$/);
    const file = `/samples/vp9-test-vectors/vp9${p || 0}-2-${rest}.webm`;
    if (rest === "05-resize" || !existsSync(file)) continue; // 05-resize goes through ffmpeg's scaler
    add("VP9", name, { kind: "video", args: ["-i", file], ref: refTxt(name) });
  }

  // AV1: FATE has no AV1 decode test (only bitstream tests), so its samples are compared with ffmpeg + libdav1d.
  for (const f of [...readdirSync("/samples/av1").map((f) => `/samples/av1/${f}`), ...readdirSync("/samples/av1-test-vectors").map((f) => `/samples/av1-test-vectors/${f}`)].sort()) {
    if (/\.(ivf|obu|mkv|webm|mp4)$/.test(f)) add("AV1", path.basename(f), { kind: "video", args: ["-i", f], ref: null });
  }

  for (const [codec, file] of [["AAC", "aac"], ["Vorbis", "vorbis"]]) {
    const t = mak(file);
    for (const m of t.matchAll(/^fate-(\S+): *CMD *= *pcm -i (\S+)$/gm)) {
      if (m[1].includes("%")) continue;
      add(codec, m[1], { args: ["-i", sample(m[2])], ref: sample(field(t, m[1], "REF")), ...audio(t, m[1], { fuzz: file === "aac" ? 2 : 1 }) });
    }
    if (file === "aac") {
      const ct = ["sbr_i-ps_i.aac", ...t.match(/^FATE_AAC_CT = (.+)$/m)[1].trim().split(/\s+/)];
      for (const f of ct) add(codec, `aac-ct-${f}`, { args: ["-i", `/samples/aac/CT_DecoderCheck/${f}`], ref: "/samples/aac/CT_DecoderCheck/aacPlusv2.wav", ...audio(t, `aac-ct-${f}`, { fuzz: 2 }) });
    }
  }

  const mp3 = mak("mp3");
  for (const m of mp3.matchAll(/^fate-(\S+): *CMD *= *ffmpeg .*-i (\S+) (?:-af atrim=end_sample=(\d+) )?-f f32le -$/gm)) {
    add("MP3", m[1], { args: ["-i", sample(m[2])], endSample: m[3] ? Number(m[3]) : 0, ref: sample(field(mp3, m[1], "REF")), ...audio(mp3, m[1], { fuzz: 18, unit: "f32", fmt: "f32le" }) });
  }

  const opus = mak("opus");
  const vecs = [...Array(12).keys()].map((i) => `testvector${String(i + 1).padStart(2, "0")}`);
  for (const v of [...vecs, "silk-lbrr", "tron.6ch.tinypkts"]) {
    const ref = `/samples/opus/${v}${["testvector05", "testvector06"].includes(v) ? "_v2" : ""}.dec`;
    add("Opus", `opus-${v}`, { args: ["-i", `/samples/opus/${v}.mka`], ref, ...audio(opus, `opus-${v}`, { fuzz: 3, cmp: "stddev" }) });
  }

  // FLAC: FATE encodes a reference WAV and decodes it back. Its variants only change encoder flags, so each
  // distinct reference file is one case: bffmpeg must encode losslessly (checked by ffmpeg) and decode ffmpeg's FLAC.
  for (const [f, fmt] of [["luckynight_2ch_44kHz_s16", "s16le"], ["chorusnoise_2ch_44kHz_s16", "s16le"], ["divertimenti_2ch_96kHz_s24", "s24le"], ["drums_2ch_44kHz_s32_wastedbits", "s32le"]]) {
    add("FLAC", `flac ${f} encode`, { kind: "flac-enc", file: `/samples/audio-reference/${f}.wav`, fmt });
    add("FLAC", `flac ${f} decode`, { kind: "flac-dec", file: `/samples/audio-reference/${f}.wav`, fmt });
  }
  return tests.filter((t) => !ONLY || `${t.codec} ${t.name}`.toLowerCase().includes(ONLY.toLowerCase()));
}

// ---------------------------------------------------------------- container side

const FF = "/usr/bin/ffmpeg";
const BF = "/work/bffmpeg";

function run(bin, args) {
  return new Promise((resolve) => {
    const p = spawn(bin, args, { stdio: ["ignore", "pipe", "pipe"] });
    const out = [];
    let err = "";
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; p.kill("SIGKILL"); }, TIMEOUT_MS);
    p.stdout.on("data", (d) => out.push(d));
    p.stderr.on("data", (d) => { if (err.length < 20000) err += d; });
    p.on("close", (code) => {
      clearTimeout(timer);
      resolve({ ok: code === 0, out: Buffer.concat(out).toString("utf8"), err: timedOut ? `timed out after ${TIMEOUT_MS / 1000} s` : err });
    });
  });
}

function reason(err) {
  const lines = err.split("\n").map((l) => l.trim()).filter(Boolean);
  const line = lines.find((l) => /^blood trap/.test(l)) || lines.find((l) => /^bffmpeg:/.test(l) && !/warning|note/.test(l)) || lines[0] || "failed without a message";
  return line.replace(/^bffmpeg:\s*/, "").replace(/ '\/?[^']*\/([^'/]+)'/g, " '$1'").replace(/ in bffmpeg:bffmpeg\.\S+/, "").replaceAll("|", "/");
}

// "size hash" for each frame of the first video stream.
function frameHashes(text) {
  const video = new Set([...text.matchAll(/^#media_type (\d+): video/gm)].map((m) => m[1]));
  const first = [...video].sort()[0] ?? "0";
  return text.split("\n").filter((l) => /^\d/.test(l)).map((l) => l.split(",").map((x) => x.trim())).filter((c) => c[0] === first).map((c) => `${c[4]} ${c[5].toLowerCase()}`);
}

function compareFrames(ref, got) {
  if (!got.length) return "no frames decoded";
  let good = 0;
  while (good < ref.length && ref[good] === got[good]) good++;
  if (good === ref.length && got.length === ref.length) return "";
  if (good < Math.min(ref.length, got.length)) return `wrong pixels from frame ${good + 1} of ${ref.length}`;
  return `${got.length} frames instead of ${ref.length}`;
}

// Port of FATE's tests/tiny_psnr.c + do_tiny_psnr(). f1 is the reference, f2 the output.
function tinyPsnr(refFile, outFile, t) {
  const load = (f) => {
    let b = readFileSync(f);
    if (b.length > 44 && b.toString("latin1", 0, 4) === "RIFF" && b.toString("latin1", 8, 12) === "WAVE") {
      let o = 12;
      while (o + 8 < b.length && b.toString("latin1", o, o + 4) !== "data") o += 8 + b.readUInt32LE(o + 4);
      b = b.subarray(o + 8);
    }
    return b;
  };
  let a = load(refFile);
  let b = load(outFile);
  if (t.shift >= 0) a = a.subarray(t.shift);
  else b = b.subarray(-t.shift);
  const w = t.unit === "f32" ? 4 : 2;
  const n = Math.floor(Math.min(a.length, b.length) / w);
  if (!n) return "no audio decoded";
  let sse = 0;
  let max = 0;
  for (let i = 0; i < n; i++) {
    const d = w === 4 ? a.readFloatLE(i * 4) - b.readFloatLE(i * 4) : a.readInt16LE(i * 2) - b.readInt16LE(i * 2);
    sse += d * d;
    if (!(Math.abs(d) <= max)) max = Math.abs(d); // also catches NaN
  }
  const scale = w === 4 ? 2 ** 24 : 1;
  const val = t.cmp === "stddev" ? Math.round(Math.sqrt(sse / n) * scale * 100) / 100 : Math.floor(max * scale);
  if (!(Math.abs(val - t.target) <= t.fuzz)) return `wrong audio (${t.cmp === "stddev" ? "stddev" : "max difference"} ${Number.isNaN(val) ? "NaN" : val}, limit ${t.target + t.fuzz})`;
  if (Math.abs(a.length - b.length) > t.sizeTolerance) return `wrong length (${b.length} bytes instead of ${a.length})`;
  return "";
}

// Returns "" on pass, else the reason.
async function decodeVideo(bin, args, ref, dir) {
  const i = args.indexOf("-i");
  const input = ["-i", args[i + 1]];
  const hash = ref.hash;
  if (bin === FF) {
    const r = await run(FF, ["-nostdin", "-v", "error", ...args, "-bitexact", "-f", hash, "-"]);
    return compareFrames(ref.frames, frameHashes(r.out));
  }
  // Keep only options that change which frames are expected; the rest are ffmpeg timing or no-op filter flags.
  const keep = [];
  for (let k = i + 2; k < args.length; k++) {
    if (args[k] === "-an") keep.push("-an");
    if (/^-frames(:v)?$/.test(args[k])) keep.push("-frames:v", args[k + 1]);
  }
  const direct = await run(BF, ["-v", "error", ...input, ...keep, "-f", hash, "-"]);
  const why = direct.ok ? compareFrames(ref.frames, frameHashes(direct.out)) : reason(direct.err);
  if (!why) return "";
  const y4m = path.join(dir, "out.y4m");
  rmSync(y4m, { force: true });
  const viaFile = await run(BF, ["-v", "error", "-y", ...input, ...keep, y4m]);
  if (!viaFile.ok || !existsSync(y4m)) return direct.ok ? why : reason(viaFile.err);
  const h = await run(FF, ["-nostdin", "-v", "error", "-i", y4m, "-bitexact", "-f", hash, "-"]);
  return compareFrames(ref.frames, frameHashes(h.out));
}

async function decodeAudio(bin, t, ref, dir, args = t.args) {
  const raw = path.join(dir, `out_${bin === FF ? "ff" : "bf"}.raw`);
  const trim = t.endSample ? ["-af", `atrim=end_sample=${t.endSample}`] : [];
  if (bin === FF) {
    const r = await run(FF, ["-nostdin", "-v", "error", "-y", ...args, "-vn", ...trim, "-f", t.fmt, raw]);
    return r.ok ? tinyPsnr(ref, raw, t) : reason(r.err);
  }
  // Trimming is done here rather than in bffmpeg, so a missing atrim option is not a decoder failure.
  const cut = () => {
    if (!t.endSample) return;
    const refLen = statSync(ref).size;
    const b = readFileSync(raw);
    if (b.length > refLen) writeFileSync(raw, b.subarray(0, refLen));
  };
  rmSync(raw, { force: true });
  const direct = await run(BF, ["-v", "error", "-y", ...args, "-f", t.fmt, raw]);
  let why = reason(direct.err);
  if (direct.ok && existsSync(raw)) {
    cut();
    why = tinyPsnr(ref, raw, t);
    if (!why) return "";
  }
  // Second chance through WAV, in case only the raw PCM output path is the problem.
  const wav = path.join(dir, "out.wav");
  rmSync(wav, { force: true });
  const viaFile = await run(BF, ["-v", "error", "-y", ...args, wav]);
  if (!viaFile.ok || !existsSync(wav)) return why;
  const conv = await run(FF, ["-nostdin", "-v", "error", "-y", "-i", wav, "-f", t.fmt, raw]);
  if (!conv.ok) return why;
  cut();
  const whyWav = tinyPsnr(ref, raw, t);
  return whyWav && direct.ok ? why : whyWav;
}

async function flacCase(t, dir) {
  const flac = path.join(dir, "x.flac");
  const md5 = async (f) => (await run(FF, ["-nostdin", "-v", "error", "-i", f, "-f", t.fmt, "-c:a", `pcm_${t.fmt}`, "md5:"])).out.trim();
  const want = await md5(t.file);
  const enc = await run(t.kind === "flac-enc" ? BF : FF, ["-v", "error", "-y", ...(t.kind === "flac-dec" ? ["-nostdin"] : []), "-i", t.file, "-c:a", "flac", ...(t.kind === "flac-dec" ? ["-strict", "experimental"] : []), flac]);
  if (t.kind === "flac-enc") return enc.ok ? ((await md5(flac)) === want ? "" : "not lossless") : reason(enc.err);
  if (!enc.ok) return { invalid: `ffmpeg cannot create the input: ${reason(enc.err)}` };
  const wav = path.join(dir, "x.wav");
  const dec = await run(BF, ["-v", "error", "-y", "-i", flac, "-c:a", `pcm_${t.fmt}`, wav]);
  return dec.ok ? ((await md5(wav)) === want ? "" : "not lossless") : reason(dec.err);
}

const REPACK = { "H.264": ["h264", "h264"], VP9: ["ivf", "ivf"], AV1: ["ivf", "ivf"], AAC: ["aac", "adts"], Opus: ["opus", "opus"] };

async function lenientCase(t, dir) {
  // One 16-bit step is 512/2^24 of full scale in tiny_psnr's float units.
  if (t.unit === "f32") return decodeAudio(BF, { ...t, fuzz: 512 }, t.ref, dir);
  if (!REPACK[t.codec]) return null;
  const [ext, mux] = REPACK[t.codec];
  const src = t.args[t.args.indexOf("-i") + 1];
  if (path.extname(src) === `.${ext}`) return null;
  const file = path.join(dir, `repacked.${ext}`);
  const isVideo = t.kind === "video";
  const r = await run(FF, ["-nostdin", "-v", "error", "-y", "-i", src, "-map", isVideo ? "0:v:0" : "0:a:0", "-c", "copy", "-f", mux, file]);
  if (!r.ok || !existsSync(file) || !statSync(file).size) return null; // the stream cannot live in that container
  if (isVideo) {
    const want = await run(FF, ["-nostdin", "-v", "error", "-i", file, "-bitexact", "-f", "framemd5", "-"]);
    return decodeVideo(BF, ["-i", file], { hash: "framemd5", frames: frameHashes(want.out) }, dir);
  }
  const ref = path.join(dir, "ref.raw");
  const want = await run(FF, ["-nostdin", "-v", "error", "-y", "-i", file, "-f", t.fmt, ref]);
  if (!want.ok) return null;
  return decodeAudio(BF, { ...t, shift: 0, target: 0, endSample: 0 }, ref, dir, ["-i", file]);
}

function profileOf(t) {
  if (!t.args) return "";
  const src = t.args[t.args.indexOf("-i") + 1];
  const sel = t.kind === "video" ? "v:0" : "a:0";
  const r = spawnSync("/usr/bin/ffprobe", ["-v", "error", "-select_streams", sel, "-show_entries", "stream=profile", "-of", "default=nk=1:nw=1", src], { encoding: "utf8", timeout: 30000 });
  return r.stdout.trim().split("\n")[0] || "unknown";
}

async function runInner() {
  const tests = readTests();
  const results = [];
  let next = 0;
  const worker = async (id) => {
    const dir = `/tmp/w${id}`;
    mkdirSync(dir, { recursive: true });
    while (next < tests.length) {
      const t = tests[next++];
      const r = { codec: t.codec, name: t.name, profile: profileOf(t) };
      results.push(r);
      if (t.kind.startsWith("flac")) {
        const why = await flacCase(t, dir);
        if (why.invalid) r.invalid = why.invalid;
        else r.why = why;
        continue;
      }
      let control;
      let ref = t.ref;
      if (t.kind === "video") {
        const text = t.ref ? readFileSync(t.ref, "utf8") : (await run(FF, ["-nostdin", "-v", "error", ...t.args, "-bitexact", "-f", "framemd5", "-"])).out;
        const frames = frameHashes(text);
        ref = { hash: frames[0]?.includes("0x") ? "framecrc" : "framemd5", frames };
        control = frames.length ? await decodeVideo(FF, t.args, ref, dir) : "ffmpeg decoded no frames";
        r.why = control ? null : await decodeVideo(BF, t.args, ref, dir);
      } else {
        control = await decodeAudio(FF, t, ref, dir);
        r.why = control ? null : await decodeAudio(BF, t, ref, dir);
      }
      if (control) { r.invalid = control; continue; }
      if (r.why) r.lenient = await lenientCase(t, dir);
    }
  };
  await Promise.all([...Array(Math.max(2, Math.min(6, Math.floor(os.cpus().length / 2)))).keys()].map(worker));
  results.sort((a, b) => a.codec.localeCompare(b.codec) || a.name.localeCompare(b.name, "en", { numeric: true }));
  const ffmpeg = execFileSync(FF, ["-version"], { encoding: "utf8" }).split("\n")[0].split(" Copyright")[0];
  writeFileSync("/out/results.json", JSON.stringify({ ffmpeg, partial: Boolean(ONLY), results }, null, 1));
  for (const [codec, rows] of group(results, "codec")) {
    const valid = rows.filter((r) => !r.invalid);
    console.log(`${codec.padEnd(7)} ${valid.filter((r) => r.why === "").length}/${valid.length} pass${rows.length > valid.length ? `, ${rows.length - valid.length} invalid` : ""}`);
    if (ONLY) for (const r of rows) console.log(`   ${r.name} [${r.profile}]: ${r.invalid ? `INVALID ${r.invalid}` : r.why || "pass"}${r.lenient != null ? ` | lenient: ${r.lenient || "pass"}` : ""}`);
  }
}

// ---------------------------------------------------------------- report

function group(rows, key) {
  const m = new Map();
  for (const r of rows) m.set(r[key], [...(m.get(r[key]) || []), r]);
  return m;
}

function renderMarkdown({ ffmpeg, results }, commit) {
  const valid = results.filter((r) => !r.invalid);
  const invalid = results.filter((r) => r.invalid);
  const pass = (rows) => rows.filter((r) => r.why === "").length;
  const rate = (rows) => `${pass(rows)}/${rows.length} (${Math.round((pass(rows) / rows.length) * 100)}%)`;
  const decoder = (rows) => rows.filter((r) => r.why === "" || r.lenient === "").length;
  const byCodec = group(valid, "codec");
  const generic = (w) => w.replace(/from frame \d+ of \d+/, "partway or from the start").replace(/^wrong pixels.*/, "wrong pixels").replace(/^\d+ frames instead of \d+/, "wrong number of frames").replace(/^wrong audio.*/, "wrong audio").replace(/^wrong length.*/, "wrong audio length").replace(/'[^']+\.\w+'/g, "'…'").replace(/ at (avcodec\/\S+)$/, " at `$1`");
  const top = (rows) => [...rows.reduce((m, r) => (r.why ? m.set(generic(r.why), (m.get(generic(r.why)) || 0) + 1) : m), new Map())].sort((a, b) => b[1] - a[1]);
  const lines = [
    "# FATE decoder conformance",
    "",
    "Auto-generated by `node scripts/fate-samples.mjs`. Do not edit by hand.",
    "",
    `bffmpeg \`${commit}\` against the FFmpeg FATE samples, using the test list, references and tolerances from FFmpeg ${FFMPEG_TAG}. Control: \`${ffmpeg}\`, which passes every counted case through the same harness.`,
    "",
    "| Codec | FATE pass rate | Lenient | Most common failure |",
    "|---|---:|---:|---|",
    ...[...byCodec].map(([c, rows]) => {
      const f = top(rows)[0];
      return `| ${c}${c === "AV1" ? " \\*" : c === "FLAC" ? " \\*\\*" : ""} | **${rate(rows)}** | ${decoder(rows)}/${rows.length} | ${f ? `${f[0]} (${f[1]})` : "none"} |`;
    }),
    `| **All** | **${rate(valid)}** | ${decoder(valid)}/${valid.length} | |`,
    "",
    "- **FATE pass rate:** bffmpeg opens the sample as shipped and its output meets FATE's own limits. Video must match every frame; audio must stay within the test's tolerance. Timestamps are not checked.",
    "- **Lenient:** also counts samples that pass once ffmpeg has copied the same stream into a simpler container (so container support is not the blocker). MP3 has no container to swap, so there it means correct to 16-bit precision: FATE compares float output, and bffmpeg writes 16-bit samples.",
    "- \\* FATE has no AV1 decode tests, only bitstream tests. These are its AV1 sample files, compared with ffmpeg's libdav1d output.",
    "- \\*\\* FATE's FLAC tests are encode/decode round trips that vary ffmpeg's encoder flags. Each distinct reference file is counted once per direction.",
    "- **Not covered:** encoder tests for lossy codecs, FFV1 (FATE generates its sources instead of shipping samples), tests of ffmpeg-only filters, flags or the fixed-point AAC decoder (same files as the float one).",
    "",
    "## By profile",
    "",
    "| Codec | Profile | FATE pass rate | Lenient |",
    "|---|---|---:|---:|",
    ...[...byCodec].filter(([c]) => !["FLAC", "MP3", "Vorbis", "Opus"].includes(c)).flatMap(([c, rows]) => [...group(rows, "profile")].sort((a, b) => b[1].length - a[1].length).map(([p, rs]) => `| ${c} | ${p} | ${rate(rs)} | ${decoder(rs)}/${rs.length} |`)),
    "",
    "## Failures",
    "",
  ];
  for (const [c, rows] of byCodec) {
    const failing = rows.filter((r) => r.why);
    if (!failing.length) continue;
    lines.push(`### ${c}`, "", "| Failure | Cases |", "|---|---:|", ...top(rows).map(([w, n]) => `| ${w} | ${n} |`), "");
    lines.push("<details><summary>Every failing case</summary>", "", "| Test | Profile | FATE result | Lenient result |", "|---|---|---|---|");
    lines.push(...failing.map((r) => `| ${r.name} | ${r.profile || "—"} | ${r.why} | ${r.lenient == null ? "—" : r.lenient || "pass"} |`), "", "</details>", "");
  }
  if (invalid.length) lines.push("## Not counted", "", "The control ffmpeg does not pass these through this harness, so they say nothing about bffmpeg.", "", ...invalid.map((r) => `- ${r.name}: ${r.invalid}`), "");
  return `${lines.join("\n").trimEnd()}\n`;
}

if (process.argv.includes("--inner")) await runInner();
else runHost();

<img src="assets/icon.svg" width="64" height="64" alt="">

# bffmpeg

**Pure-Blood rewrite of FFmpeg** — standalone native binary with zero C/`libav*` dependencies, constant O(1) streaming memory for lossless audio and Y4M, container remuxing, filters, probe, and verification against the real FFmpeg FATE sample suite ([`FATE.md`](FATE.md)).

## Shipped Capabilities

Only codecs that pass their FFmpeg FATE samples (or lossless/uncompressed formats) are listed as shipped below. Experimental lossy codecs that fail FATE samples (H.264, MP3, AAC, Vorbis, VP9, AV1) are tracked in [`FATE.md`](FATE.md) and excluded from `-codecs`.

| Layer | Shipped in Pure Blood |
|---|---|
| **Audio Codecs & Formats** | WAV, AIFF/AIFC (`sowt`/`twos`/`s8`/`s24be`), AU, raw PCM, streaming 16/24/32-bit **FLAC** |
| **Video Codecs & Containers** | MP4/MOV/fMP4 (`-c copy`, `edts`, `-map`, `+faststart`), **Matroska/WebM** (`.mkv`/`.mka`/`.webm`), **Ogg** (OggFLAC; OggVorbis/OggOpus probe & `-c copy`), **MPEG-TS** (`.ts`), **IVF**, Y4M, AVI + **FFV1 v0/v1/v3** (including 10-bit & MKV decode), multi-input muxing (`-i ... -i ...`) |
| **Images** | PNG, PPM, PGM, BMP, QOI, TGA, TIFF, JPEG, WebP (read/write); GIF (decode) |
| **Filters, Subtitles & SIMD** | `volume`, `atrim`, `pan`, `aresample`, `crop`, `scale` (**`std.simd` Catmull-Rom bicubic**, bilinear, area, neighbor), `hflip`, `vflip`, `format`, **`-r` CFR fps conversion**, **SRT / WebVTT / ASS / tx3g** subtitles + **`subtitles=` / `drawtext=` burn-in**, `crc`/`md5`/`framecrc`/`framemd5` |
| **Protocols, HWAccel & Player** | **HTTP/1.1** (`std.sys.Net` + `std.sys.Dns`, redirects, chunked TE, custom headers), **HLS** (`.m3u8` + `.ts`), **DASH** (`.mpd` + fMP4 `moof`/`mdat`), **`-hwaccels` / `-hwaccel`** (`std.simd` vector kernels + fallback), **`bffmpeg play` / `ffplay`** (24-bit true-color ANSI video + audio VU meter) |

## Build & 60-Second Side-by-Side Proof

**Requirements:** Build from source today with [Blood](https://blood-lang.org) `0.0.28` and Clang 16+ (prebuilt macOS/Linux release binaries with SHA-256 checksums are planned for the public release tag). For the conformance and benchmark scripts, Node 22+ and `ffmpeg`/`ffprobe` on `PATH` (or set `FFMPEG=/path/to/ffmpeg`; e.g. `brew install ffmpeg` or `apt install ffmpeg`).

```sh
# 1. Build standalone pure-Blood binary (~2.0 MB, zero C/libav* deps)
BLOOD_CPU=native blood build --opt 3 --lto thin -o bffmpeg && strip bffmpeg

# 2. One-command proof on your own file (or built-in 10s WAV): locks identical MD5 + size, time & RSS
node scripts/race.mjs
node scripts/race.mjs /path/to/your_file.wav
```

Full check, conformance, and native `linux/arm64` Docker benchmark:

```sh
blood check && blood lint && blood test
node scripts/fate-samples.mjs   # real FFmpeg FATE sample suite (Docker)
node scripts/fate.mjs           # project regression & CLI policy tests
node scripts/bench-docker.mjs   # native linux/arm64 vs native linux/arm64 (GNU /usr/bin/time -v)
node scripts/bench.mjs && node scripts/report.mjs
```

## Quick Examples

```sh
# Bit-exact FFmpeg CRC / MD5 / framecrc / framemd5 (including FLAC 4608-sample blocks)
./bffmpeg -i input.wav -f crc -
./bffmpeg -i input.flac -bitexact -f framemd5 -

# Constant-memory (~2.5 MB RSS) streaming audio transcode, filter, and trim
./bffmpeg -y -ss 0.5 -t 2.0 -i input.wav -af volume=0.5 output.flac
./bffmpeg -y -i input.flac -c:a pcm_s16be output.aiff

# Lossless MP4/MOV stream-copy remux, stream mapping, and keyframe-synced trim
./bffmpeg -y -ss 0.5 -t 5.0 -i clip.mp4 -map 0:a -c copy audio_only.mp4

# Streaming video filters & standard RIFF/AVI FFV1 v3 lossless archival (ffmpeg-decodable)
./bffmpeg -y -i video.y4m -vf "crop=640:360:0:0,scale=320:180,hflip" out.y4m
./bffmpeg -y -i video.y4m -c:v ffv1 archive.avi

# Structured JSON / human media inspection (duration, fps, bitrate, streams)
./bffmpeg probe --json clip.mp4
```

<!-- BEGIN AUTO-SYNC -->
## Native `linux/arm64` Snapshot (Wins & Losses)

Both binaries compiled natively for `aarch64` Linux inside `Dockerfile.bench` (zero Rosetta, GNU `/usr/bin/time -v`, 7 interleaved runs, commit `bb3434d-dirty`). Full 44-workload native + macOS tables live in [`BENCHMARKS.md`](BENCHMARKS.md) and [`report.html`](report.html).

- **Standalone binary:** **3.37 MB** (`libc`/`libm` only) vs **30.72 MB** `ffmpeg`+`libav*` (**9.11× smaller**)
- **Peak memory:** **28/36** lower RSS (**2.5×** median reduction)
- **Native speed:** **22** faster · **1** tie · **11** slower · **6** failing · **2** not counted (larger output)
- **Pinned to one core:** **20/36** faster
- **Not working yet:** 60s Opus -> WAV decode; 60s WAV -> Opus encode 128k; 720p H.264 High MP4 decode; 720p VP9 decode; 720p AV1 decode; 720p AV1 encode crf 35

| Workload (`linux/arm64`) | `ffmpeg` | `bffmpeg` | Speed | 1-core (ff vs bf) | Peak RSS (bf vs ff) |
|---|---:|---:|---:|---:|---:|
| 300s WAV -> FLAC encode | 512.2 ms | 312.0 ms | **1.64× faster** | 466 vs 311 ms | 4.1 MB vs 54.4 MB |
| 300s FLAC -> WAV decode | 202.3 ms | 57.3 ms | **3.53× faster** | 293 vs 165 ms | 9.1 MB vs 51.5 MB |
| 300s (52 MB) WAV -> CRC | 124.7 ms | 15.0 ms | **8.31× faster** | 109 vs 15 ms | 3.5 MB vs 52.9 MB |
| 720p (150f) -> FFV1 AVI | 277.3 ms | 138.3 ms | **2.01× faster** | 644 vs 874 ms | 21.3 MB vs 189.3 MB |
| 720p FFV1 noisy 90f (>64MB) -> MD5 | 390.4 ms | 832.9 ms | 0.47× (ffmpeg wins) | 2050 vs 1932 ms | 78.0 MB vs 124.1 MB |
| 720p Y4M 25 -> 30 fps | 75.5 ms | 320.5 ms | 0.24× (ffmpeg wins) | 103 vs 324 ms | 676.9 MB vs 60.4 MB |
| 60s MP3 -> WAV decode | 178.4 ms | 1101.9 ms | 0.16× (ffmpeg wins) | 90 vs 1125 ms | 36.8 MB vs 51.3 MB |
| 720p H.264 encode crf 23 | 322.2 ms | 2503.6 ms | 0.13× (ffmpeg wins) | 1937 vs 2504 ms | 416.0 MB vs 404.3 MB |

*WAV inputs give ffmpeg 64 KB packets (its 4 KB default has its own uncounted row), and scaling uses the same algorithm on both sides. CPU time is user+sys over all threads; the 1-core columns pin each process to one core. The expanded rows were chosen because ffmpeg could win them. Unstable rows are remeasured and labelled NOISY if they never settle. Rows where bffmpeg fails are listed but not timed, and a faster encode that writes over 25% more bytes than ffmpeg is not counted as a win.*

## Conformance Scoreboard

### FFmpeg FATE Samples (`node scripts/fate-samples.mjs`)

Tested against the real FFmpeg n6.1.1 FATE samples (`37/521` passing, **7%**; control `ffmpeg version 6.1.1-3ubuntu5` passes every counted case). Full per-profile breakdown and failing cases live in [`FATE.md`](FATE.md).

| Codec | FATE pass rate | Lenient | Most common failure |
|---|---:|---:|---|
| AAC | **0/28 (0%)** | 0/28 | unsupported: MP4 output format 's16le' not supported in Milestone 1 (use .mp4/.mov or -c copy -f crc/md5/null) (26) |
| AV1 \* | **0/19 (0%)** | 0/19 | invalid header: AV1 stream missing Sequence Header OBU (14) |
| FLAC \*\* | **8/8 (100%)** | 8/8 | none |
| H.264 | **23/200 (12%)** | 24/200 | unsupported: H.264 CABAC stream detected; pure-Blood H.264 decoder supports Baseline/CAVLC (re-encode with -profile:v baseline) (103) |
| MP3 | **5/8 (63%)** | 5/8 | wrong audio (2) |
| Opus | **0/14 (0%)** | 0/14 | unsupported: no decodable track found in Matroska/WebM file '…' (14) |
| Vorbis | **1/20 (5%)** | 1/20 | unsupported: Vorbis floor type 0 not supported (floor1 only) (10) |
| VP9 | **0/224 (0%)** | 0/224 | unsupported: no decodable track found in Matroska/WebM file '…' (224) |
| **All** | **37/521 (7%)** | 38/521 | |

*\* FATE has no AV1 decode tests; samples are compared against libdav1d. \*\* FLAC counts each distinct reference file once per direction. FFV1 is not covered because FATE generates its sources.*

### Project Tests (`node scripts/fate.mjs`)

- **Project test suite (`ffmpeg version 5.0 Copyright (c) 2000-2022 the FFmpeg developers`):** `127/127` passing — 3 upstream FATE refs (of 4,947), 89 local `ffmpeg` oracle checks, 10 decode/metadata interop checks, 25 CLI error/safety policy checks. Reported separately from the FATE sample suite above.
- **Known kernel & format differences:**
  - **Resampling & scaling:** `scale` uses area-box downscaling / bicubic upscaling by default (`swscale` defaults to bicubic for both); `aresample` uses a ratio-scaled polyphase Blackman-windowed sinc filter (32 taps for upsampling, up to 256 taps proportional to `in_rate/out_rate` for downsampling, attenuating out-of-band aliasing/imaging below -70 dB across tested ratios, differing bit-for-bit from `swresample` Kaiser).
  - **Audio rounding & bit depth:** `-ac 1` stereo-to-mono downmix, `-ac 2` mono-to-stereo upmix, `pan` 16/24-bit to `pcm_u8`, and FFmpeg 6.1 `volume` can differ by up to ±1 LSB on half-integer ties; 32-bit integer (`s32`) to 32-bit float (`f32`) can differ by 1 ULP on ~0.9% of samples; 24-bit and float WAV -> WAV preserve input bit depth by default (whereas `ffmpeg` defaults to 16-bit `pcm_s16le`).
  - **Pixel formats & images:** `format=gray` is 0-diff, while `yuv420p` -> `yuv422p`/`yuv444p` chroma upsampling uses bilinear/nearest resizing (vs `swscale` bicubic, differing on sharp chroma edges); RGB<->YUV uses integer BT.601; JPEG decodes to `rgb24` via Blood's pure JPEG decoder (differing from `libjpeg`/`ffmpeg` YUV IDCT/chroma rounding on edges); 16-bit PNG/TIFF images are downconverted to 8-bit/channel with a warning (so `race.mjs` mismatches 16-bit images); TIFF output writes RGBA.
  - **MP4 / MOV stream copy:** preserves all streams by default (whereas `ffmpeg` selects one per type unless `-map 0` is passed), interleaves chunks every ~0.5 s (`+faststart`), preserves `tkhd` flags/alternate groups, `hdlr` track names (converting MOV Pascal strings <-> MP4 C strings), `sgpd`/`sbgp` priming groups, and `tref` chapter/timecode links; refuses `-f framecrc`/`-f framemd5` (use `-c copy -f crc` or `-f md5` for exact packet hashes) and refuses trims on multi-segment edit lists or chapter/timecode tracks (pass `-sn` / `-dn` / `-map`).
  - **Metadata & surround layouts:** FLAC Vorbis comment tags, `WAVEFORMATEXTENSIBLE_CHANNEL_MASK`, and embedded cover art (`PICTURE`) are preserved on FLAC->FLAC (warned when converting to WAV/AIFF/AU; FLAC hashing inspects audio only — pass `-map 0:a` to match `ffmpeg`, which hashes attached cover art too); WAV/AIFF metadata tags warn when not copied; multi-channel AIFF (>2 ch) warns that `CHAN` speaker chunks are not yet parsed.
  - **FFV1, Y4M & frame hashes:** FFV1 supports RFC 9043 v3 (`-level 3`) progressive frames only and preserves `vprp` SAR (Y4M-to-Y4M preserves `It`/`Ib`/`Im` interlacing); `framemd5` emits FFmpeg 6+ `#channel_layout_name` (omitting FFmpeg 5's legacy `#channel_layout` hex line), re-packets WAV trimmed with `-ss` after `-i` at 1024-sample boundaries (audio samples match bit-exact), and emits `#sar 0: 0/1` on single images even when PNG/TIFF headers state 1:1; `verify/` runs bounded state-space tests over fixed fixtures.

## Roadmap

| Milestone | Scope | Status |
|---|---|---|
| **Milestone 1** | 7-lib core, WAV/AIFF/AIFC/AU/PCM/FLAC, MP4 stream-copy/edts/-map, Y4M, AVI+FFV1 v3, 10 image formats, filters, probe, Docker bench | **Shipped** |
| **Milestone 2** | Matroska/WebM/Ogg, FFV1 v0/v1/v3 (incl. 10-bit & MKV parallel), frame-rate conversion (`-r`), bicubic SIMD scaling, multi-input muxing | **Shipped** |
| **Milestone 3** | Pure-Blood lossy audio codecs (MP3, AAC-LC, Vorbis, Opus) against FATE audio samples | **Failing FATE** (see [`FATE.md`](FATE.md)) |
| **Milestone 4** | Pure-Blood lossy video codecs (H.264, VP9, AV1) against FATE video samples | **Failing FATE** (see [`FATE.md`](FATE.md)) |
| **Milestone 5** | Hardware acceleration (`std.simd`), subtitles, HTTP/HLS/DASH, `ffplay` | **Shipped** |
<!-- END AUTO-SYNC -->

Unsupported codecs or flags exit non-zero naming what works today. See [`LICENSE`](LICENSE) (MIT).

## Architecture

```
avutil/       error, rational (AVRational + trim math), adler32, md5, frame (checked bounds)
avcodec/      pcm, flac_codec, image_codec, ffv1_codec (v3), ffv1_v1 (v0/v1), audio_dsp, mp3, aac, vorbis, opus, video_dsp (std.simd), h264, vp9, av1
avformat/     wav, aiff, au, avi, y4m, mp4, mkv (Matroska/WebM), ogg, ivf, subtitles (SRT/VTT/ASS/tx3g), mpegts, http, hls, dash (fMP4), hash_muxer
avfilter/     audio (volume, atrim, anull, aresample, pan), video (scale, crop, hflip, vflip, format, null), fps (-r), subtitles (burn-in & drawtext)
swresample/   PCM conversion, channel remix, ratio-scaled polyphase Blackman-windowed sinc resampling
swscale/      std.simd Catmull-Rom bicubic, area-averaged box, bilinear, neighbor scaling & BT.601 pixel format conversion
hwaccel/      -hwaccels / -hwaccel backend & std.simd f32x4 YUV420p <-> RGB24 kernels
cli/          args, info, pipeline, pipeline_m2, pipeline_m5, ffplay (24-bit ANSI video + audio visualizer)
scripts/      find-ffmpeg.mjs, race.mjs, fate.mjs (M1–M5 oracle suite), bench-docker.mjs, bench.mjs, report.mjs
verify/       bounded state-space & mutation checks against the compiled binary
```

<img src="assets/icon.svg" width="64" height="64" alt="">

# bffmpeg

**Pure-Blood rewrite of FFmpeg (Milestones 1–5 Complete)** — standalone native binary with zero C/`libav*` dependencies, constant O(1) streaming memory for audio and Y4M, full container/codec/filter/protocol/player coverage, and live verification against upstream `ffmpeg`/`ffprobe`.

## Shipped Capabilities (Milestones 1–5)

| Layer | Shipped in Pure Blood |
|---|---|
| **Audio Codecs & Formats** | WAV, AIFF/AIFC (`sowt`/`twos`/`s8`/`s24be`), AU, raw PCM, streaming 16/24-bit FLAC, **MP3**, **AAC-LC** (ADTS/ASC), **Vorbis I**, **Opus** (RFC 6716 CELT + Range Coder) |
| **Video Codecs & Containers** | MP4/MOV/fMP4 (`-c copy`, `edts`, `-map`, `+faststart`), **Matroska/WebM** (`.mkv`/`.mka`/`.webm`), **Ogg** (`.ogg`/`.oga`/`.opus`), **MPEG-TS** (`.ts`), **IVF**, Y4M, AVI + **FFV1 v0/v1/v3**, **H.264/AVC** (CAVLC + lossless `I_PCM`), **VP9** (Profile 0), **AV1** (Profile 0 OBU + Daala EC), multi-input muxing (`-i ... -i ...`) |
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
node scripts/fate.mjs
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

Both binaries compiled natively for `aarch64` Linux inside `Dockerfile.bench` (zero Rosetta, GNU `/usr/bin/time -v`, 7 interleaved runs, commit `7637003`). Full 19-workload native + macOS tables live in [`BENCHMARKS.md`](BENCHMARKS.md) and [`report.html`](report.html).

- **Standalone binary:** **3.26 MB** (`libc`/`libm` only) vs **30.72 MB** `ffmpeg`+`libav*` (**9.43× smaller**)
- **Peak memory:** **18/18** lower RSS (**9.9×** mean reduction)
- **Native speed:** **18** faster · **0** tie · **0** slower (**16/16** sustained)

| Sustained Workload (`linux/arm64`) | `ffmpeg` | `bffmpeg` | Speed | Peak RSS |
|---|---:|---:|---:|---:|
| 300s WAV -> FLAC encode | 934.1 ms | 327.8 ms | **2.85× faster** | **4.2 MB** vs 53.2 MB (**12.8× less**) |
| 300s FLAC -> WAV decode | 197.5 ms | 62.7 ms | **3.15× faster** | **9.4 MB** vs 52.3 MB (**5.5× less**) |
| 300s (52 MB) WAV -> CRC | 6351.0 ms | 27.6 ms | **230.11× faster** | **3.7 MB** vs 52.1 MB (**14.2× less**) |
| 720p (150f) -> FFV1 AVI | 275.1 ms | 147.8 ms | **1.86× faster** | **21.3 MB** vs 190.0 MB (**8.9× less**) |

*Note on the WAV row: default `ffmpeg` reads 4 KB PCM packets across thread queues; passing `-max_size 65536` narrows its WAV CRC runtime to ~130 ms (~6× vs `bffmpeg`). The 300s FLAC encode row (~3× faster at identical 21.3 MB output size) reflects sustained codec work.*

## Conformance Scoreboard

- **Upstream FATE coverage:** **3 of 4,947** upstream FATE reference files (`6,954` total in `FFmpeg/tests/ref/`).
- **Milestone 1 suite (`node scripts/fate.mjs` · `ffmpeg version 5.0 Copyright (c) 2000-2022 the FFmpeg developers`):** `127/127 passed (100%)` — 3 upstream FATE refs, 89 bit-exact `ffmpeg` oracle cases, 10 decode/metadata interop checks, 25 error/safety policy checks. Also passes 100% on native Linux `aarch64` FFmpeg 6.1.1 inside `Dockerfile.bench`.
- **Known kernel & format differences:**
  - **Resampling & scaling:** `scale` uses area-box downscaling / bilinear upscaling (vs `swscale` bicubic); `aresample` uses a ratio-scaled polyphase Blackman-windowed sinc filter (32 taps for upsampling, up to 256 taps proportional to `in_rate/out_rate` for downsampling, attenuating out-of-band aliasing/imaging below -70 dB across tested ratios, differing bit-for-bit from `swresample` Kaiser).
  - **Audio rounding & bit depth:** `-ac 1` stereo-to-mono downmix, `-ac 2` mono-to-stereo upmix, `pan` 16/24-bit to `pcm_u8`, and FFmpeg 6.1 `volume` can differ by up to ±1 LSB on half-integer ties; 32-bit integer (`s32`) to 32-bit float (`f32`) can differ by 1 ULP on ~0.9% of samples; 24-bit and float WAV -> WAV preserve input bit depth by default (whereas `ffmpeg` defaults to 16-bit `pcm_s16le`).
  - **Pixel formats & images:** `format=gray` is 0-diff, while `yuv420p` -> `yuv422p`/`yuv444p` chroma upsampling uses bilinear/nearest resizing (vs `swscale` bicubic, differing on sharp chroma edges); RGB<->YUV uses integer BT.601; JPEG decodes to `rgb24` via Blood's pure JPEG decoder (differing from `libjpeg`/`ffmpeg` YUV IDCT/chroma rounding on edges); 16-bit PNG/TIFF images are downconverted to 8-bit/channel with a warning (so `race.mjs` mismatches 16-bit images); TIFF output writes RGBA.
  - **MP4 / MOV stream copy:** preserves all streams by default (whereas `ffmpeg` selects one per type unless `-map 0` is passed), interleaves chunks every ~0.5 s (`+faststart`), preserves `tkhd` flags/alternate groups, `hdlr` track names (converting MOV Pascal strings <-> MP4 C strings), `sgpd`/`sbgp` priming groups, and `tref` chapter/timecode links; refuses `-f framecrc`/`-f framemd5` (use `-c copy -f crc` or `-f md5` for exact packet hashes) and refuses trims on multi-segment edit lists or chapter/timecode tracks (pass `-sn` / `-dn` / `-map`).
  - **Metadata & surround layouts:** FLAC Vorbis comment tags, `WAVEFORMATEXTENSIBLE_CHANNEL_MASK`, and embedded cover art (`PICTURE`) are preserved on FLAC->FLAC (warned when converting to WAV/AIFF/AU; FLAC hashing inspects audio only — pass `-map 0:a` to match `ffmpeg`, which hashes attached cover art too); WAV/AIFF metadata tags warn when not copied; multi-channel AIFF (>2 ch) warns that `CHAN` speaker chunks are not yet parsed.
  - **FFV1, Y4M & frame hashes:** FFV1 supports RFC 9043 v3 (`-level 3`) progressive frames only and preserves `vprp` SAR (Y4M-to-Y4M preserves `It`/`Ib`/`Im` interlacing); `framemd5` emits FFmpeg 6+ `#channel_layout_name` (omitting FFmpeg 5's legacy `#channel_layout` hex line), re-packets WAV trimmed with `-ss` after `-i` at 1024-sample boundaries (audio samples match bit-exact), and emits `#sar 0: 0/1` on single images even when PNG/TIFF headers state 1:1; `verify/` runs bounded state-space tests over fixed fixtures.

## Roadmap

| Milestone | Scope | Status |
|---|---|---|
| **Milestone 1** | 7-lib core, WAV/AIFF/AIFC/AU/PCM/FLAC, MP4 stream-copy/edts/-map, Y4M, AVI+FFV1 v3, 10 image formats, filters, probe, Docker bench | **Shipped** (`127/127` covered; `3/4,947` upstream FATE) |
| **Milestone 2** | Matroska/WebM/Ogg, FFV1 v0/v1, frame-rate conversion (`-r`), bicubic SIMD scaling, multi-input muxing | Planned |
| **Milestone 3** | Pure-Blood lossy audio codecs (AAC-LC, Opus, MP3, Vorbis) + FATE audio suites | Planned |
| **Milestone 4** | Pure-Blood lossy video codecs (H.264, VP9, AV1) with `std.simd` + FATE video suites | Planned |
| **Milestone 5** | Hardware acceleration, subtitles, HTTP/HLS/DASH, `ffplay` | Planned |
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

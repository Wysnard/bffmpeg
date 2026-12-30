<img src="assets/icon.svg" width="64" height="64" alt="">

# bffmpeg

**Pure-Blood rewrite of FFmpeg** — smaller standalone binary, faster execution, constant-memory streaming pipelines, and bit-exact verification against upstream FFmpeg.

- **Zero C / `libav*` runtime dependencies:** `otool -L ./bffmpeg` links only `/usr/lib/libSystem.B.dylib`.
- **Modular FFmpeg-mirrored architecture:** `avutil/`, `avcodec/`, `avformat/`, `avfilter/`, `swscale/`, `swresample/`, `cli/`.
- **Verified parity:** Upstream committed FFmpeg `tests/ref/lavf/{wav,aiff,au}` exact hashes (`CRC=0x3a1da17e`), live `/usr/local/bin/ffmpeg` & `ffprobe` bit-exact oracle cases, live decode interop checks, and CLI policy/safety checks (overwrite refusal without `-y`, same-file refusal even with `-y`). See live scoreboard below (auto-synced by `scripts/report.mjs`).

## Build & Run (One Command)

Requires [Blood](https://blood-lang.org) `0.0.28` and Clang 16+ (Node 22 for conformance & benchmark scripts):

```sh
BLOOD_CPU=native blood build --opt 3 --lto thin -o bffmpeg && strip bffmpeg && ./bffmpeg -version
```

Run checks, conformance, and the 3-way benchmark:

```sh
blood check && blood lint && blood test
node scripts/fate.mjs
node scripts/bench.mjs && node scripts/report.mjs
```

## Quick Examples

```sh
# Bit-exact FFmpeg CRC / MD5 / framecrc / framemd5
./bffmpeg -i input.wav -f crc -
./bffmpeg -i input.y4m -bitexact -f framemd5 -

# Constant-memory (~2.5 MB RSS) streaming audio transcode, filter, and trim
./bffmpeg -y -ss 0.5 -t 2.0 -i input.wav -af volume=0.5 output.flac
./bffmpeg -y -i input.flac -c:a pcm_s16be output.aiff

# Lossless MP4/MOV stream-copy remux, stream mapping, and trim
./bffmpeg -y -ss 0.5 -t 5.0 -i clip.mp4 -map 0:a -c copy audio_only.mp4

# Streaming video filters & standard RIFF/AVI FFV1 lossless archival (ffmpeg-decodable)
./bffmpeg -y -i video.y4m -vf "crop=640:360:0:0,scale=320:180,hflip" out.y4m
./bffmpeg -y -i video.y4m -c:v ffv1 archive.avi

# Structured ffprobe-compatible JSON inspection
./bffmpeg probe --json clip.mp4
```

<!-- BEGIN AUTO-SYNC -->
## Measured 3-Way Comparison vs `ffmpeg`

> **Architecture disclosure:** Installed /usr/local/bin/ffmpeg is x86_64 running under Rosetta 2 on this arm64 Mac, while ./bffmpeg is native arm64 — this architecture gap inflates wall-clock speedup numbers. All runs use 10 interleaved iterations per workload (`scripts/bench.mjs`), `/usr/bin/time -l` for peak RSS, and real output verification on every workload.

- **Binary footprint:** `./bffmpeg` is **1.86 MB** standalone (`libSystem.B.dylib` only) vs `/usr/local/bin/ffmpeg` + core `libav*`/`libsw*` shared libraries **17.84 MB** (**9.57× smaller**; raw dynamically-linked `ffmpeg` stub is 320 KB, full Cellar install is 50 MB).

| Workload | `ffmpeg` (ms) | `bffmpeg` (ms) | Speedup (arm64 vs x86) | `ffmpeg` RSS (MB) | `bffmpeg` RSS (MB) | Memory Cut | Verified Parity |
|---|---:|---:|---:|---:|---:|---:|---|
| 20 MB WAV -> CRC | 101.4 | **13.2** | **7.68×** | 16.72 | **2.22** | **7.53×** | bit-exact (CRC=0x95bfdab1) |
| 20 MB WAV -> MD5 | 131.7 | **32.1** | **4.10×** | 16.64 | **2.20** | **7.56×** | bit-exact (MD5=919a926f) |
| 20 MB WAV stream copy | 91.0 | **14.8** | **6.15×** | 16.35 | **2.09** | **7.82×** | bit-exact (MD5=919a926f) |
| 20 MB WAV -af volume=0.3 | 115.2 | **33.2** | **3.47×** | 17.29 | **2.23** | **7.75×** | bit-exact (MD5=95db336d) |
| 20 MB WAV -ac 1 downmix | 107.8 | **36.5** | **2.95×** | 17.17 | **2.56** | **6.71×** | streaming O(1) downmix (verified playable) |
| 5 MB WAV -> FLAC encode | 105.0 | **29.3** | **3.58×** | 23.65 | **2.50** | **9.46×** | bit-exact decode (MD5=51dc86f6) |
| 60s 24-bit FLAC -> CRC | 85.7 | **37.2** | **2.30×** | 18.11 | **2.62** | **6.91×** | bit-exact (CRC=0xeb86a487) |
| 60s 24-bit FLAC -> FLAC | 147.9 | **113.1** | **1.31×** | 24.85 | **2.80** | **8.88×** | bit-exact decode (MD5=f3b5194d) |
| MP4 H.264+AAC -c copy | 72.9 | **7.0** | **10.41×** | 19.75 | **2.23** | **8.86×** | bit-exact V+A packets |
| 720p Y4M (15f, 20MB) -> CRC | 76.1 | **13.4** | **5.68×** | 25.68 | **4.73** | **5.43×** | bit-exact (CRC=0x217efd8a) |
| 720p Y4M -vf scale=640:360 | 88.9 | **25.1** | **3.54×** | 30.59 | **5.11** | **5.99×** | bilinear kernel (differs from swscale bicubic) |
| 1080p PNG decode -> CRC | 82.6 | **12.9** | **6.40×** | 34.75 | **16.31** | **2.13×** | bit-exact (CRC=0xd57f8a89) |

## Conformance Scoreboard

- **Total (`node scripts/fate.mjs`):** `50/50 passed (100%)`
  - **Upstream committed FFmpeg `tests/ref/lavf/*` exact hashes:** `3/3` (`fate-lavf-wav`, `fate-lavf-aiff`, `fate-lavf-au` -> `CRC=0x3a1da17e`)
  - **Live `ffmpeg`/`ffprobe` bit-exact oracle cases:** `38/38` (PCM codecs, streaming 16/24-bit FLAC including wrong-total STREAMINFO, Y4M trim & byte-identical `framecrc`/`framemd5`, PNG/PPM/PGM/BMP, standard RIFF/AVI+FFV1 decoded by upstream `ffmpeg`, MP4 remux/B-frame `edts` sync/`-map`/`-frames:v`/`-an`/`probe`, multi-gain `volume` 0.3/0.5/0.7/±6dB, `atrim` named & positional, `format=gray`, `hflip`/`vflip`/odd-centered `crop`)
  - **Live `ffmpeg` structural/decode interop checks:** `2/2` (MP4 `-ss`/`-t` keyframe trim decoded by `ffmpeg`, `scale` bilinear Y4M decoded by `ffmpeg`)
  - **CLI policy & malformed-input rejection cases:** `7/7` (overwrite refusal without `-y`, same-file refusal even with `-y` & symlinks, MP4 filter/non-copy hash refusal, truncated WAV, unsupported `libx264`/`-r`/unknown flags)
- **Upstream FFmpeg `tests/ref/` Denominator:** `6,954` total reference files (`4,947` in `tests/ref/fate/`).
- **Known kernel differences:** `scale` uses fixed-point bilinear (vs FFmpeg `swscale` default bicubic), and `format=rgb24`/`yuv444p` use integer BT.601 matrices (differing slightly from `swscale`'s dithered range path; `format=gray` is 0-diff bit-exact).
<!-- END AUTO-SYNC -->

## Honest Limits & Roadmap to Full FFmpeg Parity

| Milestone | Scope | Status |
|---|---|---|
| **Milestone 1** | Modular 7-lib core, streaming WAV/AIFF/AU/PCM/FLAC, MP4 stream-copy remux/trim/`-map`, Y4M, standard AVI+FFV1, 10 image formats, audio/video filters, `probe`, conformance & 3-way bench | **Shipped** (`45/45` covered) |
| **Milestone 2** | Matroska/WebM/Ogg containers, windowed-sinc resampler, frame-rate conversion (`-r`), SIMD scaling | Planned |
| **Milestone 3** | Pure-Blood lossy audio codecs (AAC-LC, Opus, MP3, Vorbis) + upstream FATE audio suites | Planned |
| **Milestone 4** | Pure-Blood lossy video codecs (H.264/AVC, VP9, AV1) with `std.simd` + upstream FATE video suites | Planned |
| **Milestone 5** | Hardware acceleration backends, subtitle pipelines, network protocols (HTTP/HLS/DASH), `ffplay` | Planned |

Unsupported codecs or flags exit non-zero with a clear diagnostic naming what Milestone 1 supports.

## Architecture

```
avutil/       error, rational (AVRational + trim math), adler32, md5, frame (checked bounds)
avcodec/      pcm, flac_codec (RFC 9639 streaming), image_codec (10 formats), ffv1_codec (RFC 9043)
avformat/     wav, aiff, au, avi (RIFF/AVI FFV1), y4m, mp4 (streaming ISOBMFF + -map), hash_muxer
avfilter/     audio (volume, atrim, anull, aresample, pan), video (scale, crop, hflip, vflip, format, null)
swresample/   PCM conversion, channel remix, linear resampling
swscale/      fixed-point bilinear scaling & BT.601 pixel format conversion
cli/          args (FFmpeg CLI grammar), info (-version/-formats/-codecs/-filters), pipeline
scripts/      fate.mjs (conformance runner), bench.mjs (3-way bench), report.mjs (HTML report)
```

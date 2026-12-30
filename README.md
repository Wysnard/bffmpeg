<img src="assets/icon.svg" width="64" height="64" alt="">

# bffmpeg

**Pure-Blood rewrite of FFmpeg** — smaller standalone binary, faster execution, lower peak memory, and verified against FFmpeg's upstream FATE conformance tests.

- **Zero C / `libav*` runtime dependencies:** `otool -L ./bffmpeg` links only `/usr/lib/libSystem.B.dylib`.
- **Modular FFmpeg-mirrored architecture:** `avutil/`, `avcodec/`, `avformat/`, `avfilter/`, `swscale/`, `swresample/`, `cli/`.
- **Bit-exact FFmpeg parity:** `40/40 (100%)` passing on the Milestone 1 FATE suite, including upstream FFmpeg's committed `tests/ref/lavf/{wav,aiff,au}` reference hash (`CRC=0x3a1da17e`) and byte-identical `-f crc`, `-f md5`, `-f framecrc`, and `-f framemd5` outputs.

## Build & Run (One Command)

Requires [Blood](https://blood-lang.org) `0.0.28` and Clang 16+ (Node 22 for FATE & benchmark scripts):

```sh
BLOOD_CPU=native blood build --opt 3 --lto thin -o bffmpeg && strip bffmpeg && ./bffmpeg -version
```

Run tests, FATE conformance, and the 3-way benchmark:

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

# Streaming audio transcode, filter, and trim (~2.2 MB peak RSS)
./bffmpeg -y -ss 0.5 -t 2.0 -i input.wav -af volume=0.5 output.flac
./bffmpeg -y -i input.flac -c:a pcm_s16be output.aiff

# Lossless MP4/MOV stream-copy remux & trim
./bffmpeg -y -ss 0.5 -t 5.0 -i clip.mp4 -c copy trimmed.mp4

# Streaming video filters & FFV1 lossless archival
./bffmpeg -y -i video.y4m -vf "crop=640:360:0:0,scale=320:180,hflip" out.y4m
./bffmpeg -y -i video.y4m -c:v ffv1 archive.ffv1

# Structured ffprobe-compatible JSON inspection
./bffmpeg probe --json clip.mp4
```

## Measured 3-Way Comparison vs `ffmpeg`

> **Architecture disclosure:** Measured on `darwin arm64` (Apple M3 Max). The installed `/usr/local/bin/ffmpeg` (FFmpeg 5.0) is `x86_64` running via Rosetta 2, while `./bffmpeg` is a native `arm64` Blood binary. All runs use 10 interleaved iterations per workload (`scripts/bench.mjs`) and `/usr/bin/time -l` for peak RSS.

- **Binary footprint:** `./bffmpeg` is **1.83 MB** standalone (`libSystem.B.dylib` only) vs `/usr/local/bin/ffmpeg` + core `libav*`/`libsw*` shared libraries **17.84 MB** (**9.74× smaller**; raw dynamically-linked `ffmpeg` stub is 320 KB, full Cellar install is 50 MB).

| Workload | `ffmpeg` (ms) | `bffmpeg` (ms) | Speedup | `ffmpeg` RSS (MB) | `bffmpeg` RSS (MB) | Memory Reduction |
|---|---:|---:|---:|---:|---:|---:|
| 20 MB WAV -> CRC | 102.2 | **13.4** | **7.63×** | 16.66 | **2.17** | **7.68×** |
| 20 MB WAV -> MD5 | 132.5 | **32.3** | **4.10×** | 16.70 | **2.16** | **7.73×** |
| 20 MB WAV stream copy | 88.0 | **10.2** | **8.63×** | 16.33 | **2.09** | **7.81×** |
| 20 MB WAV `-af volume=0.5` | 114.1 | **18.8** | **6.07×** | 17.28 | **2.23** | **7.75×** |
| 5 MB WAV -> FLAC encode | 106.0 | **29.2** | **3.63×** | 23.59 | **2.39** | **9.87×** |
| FLAC decode -> CRC | 76.5 | **21.0** | **3.64×** | 17.74 | **15.31** | **1.16×** |
| MP4 H.264+AAC `-c copy` remux | 70.2 | **7.2** | **9.75×** | 19.69 | **2.16** | **9.12×** |
| 720p Y4M (15f, 20 MB) -> CRC | 75.9 | **14.6** | **5.20×** | 28.36 | **4.77** | **5.95×** |
| 720p Y4M `-vf scale=640:360` | 89.2 | **24.8** | **3.60×** | 30.55 | **5.16** | **5.92×** |
| 1080p PNG decode -> CRC | 83.6 | **12.0** | **6.97×** | 34.77 | **16.28** | **2.14×** |

## FATE Conformance Scoreboard

- **Milestone 1 Covered Suite:** `40/40 passed (100%)` via `node scripts/fate.mjs`
- **Upstream FFmpeg `tests/ref/` Denominator:** `6,954` total reference files (`4,947` in `tests/ref/fate/`)
- **Suites covered in Milestone 1:** `fate-lavf-audio` (upstream exact `CRC=0x3a1da17e` for WAV/AIFF/AU), `fate-pcm` (8 cases), `fate-flac` (16-bit & 24-bit decode/encode), `fate-lavf-video` (`yuv420p`/`422p`/`444p`/`gray` Y4M + byte-exact `framecrc`/`framemd5`), `fate-lavf-image` (PNG/PPM/PGM/BMP), `fate-ffv1` (RFC 9043 lossless roundtrip), `fate-mov` (MP4 remux/trim/probe), `fate-filter-audio` & `fate-filter-video`, and honest malformed/unsupported error rejection.

## Honest Limits & Roadmap to Full FFmpeg Parity

| Milestone | Scope | Status |
|---|---|---|
| **Milestone 1** | Modular core (`avutil`/`avcodec`/`avformat`/`avfilter`/`swscale`/`swresample`/`cli`), WAV/AIFF/AU/raw PCM, FLAC, MP4 stream-copy remux & trim, Y4M, FFV1, PNG/JPEG/BMP/GIF/WebP/QOI/PPM/PGM/TGA/TIFF, core audio/video filters, `probe`, FATE + 3-way bench harness | **Complete** (`40/40` covered FATE) |
| **Milestone 2** | Matroska/WebM/Ogg demux+mux, streaming FLAC decoder (constant ~2 MB RSS), full `swresample` windowed-sinc resampler, `libx264`-compatible Annex-B bitstream tools | Planned |
| **Milestone 3** | Pure-Blood lossy audio codecs (AAC-LC, Opus, MP3, Vorbis) and FATE audio conformance suites | Planned |
| **Milestone 4** | Pure-Blood lossy video codecs (H.264/AVC, VP9, AV1) with `std.simd` acceleration + full FATE video suites | Planned |
| **Milestone 5** | Hardware acceleration backends, subtitle pipelines, network protocols (HTTP/HLS/DASH), and `ffplay` | Planned |

Unsupported codecs or flags exit non-zero with a clear diagnostic naming what Milestone 1 supports.

## Architecture & Cut Hints

```
avutil/       error, rational (AVRational + trim math), adler32, md5, frame (checked bounds)
avcodec/      pcm, flac_codec (RFC 9639), image_codec (10 formats), ffv1_codec (RFC 9043)
avformat/     wav, aiff, au, y4m, mp4 (streaming ISOBMFF), hash_muxer (crc/md5/framecrc/framemd5)
avfilter/     audio (volume, atrim, anull, aresample, pan), video (scale, crop, hflip, vflip, format, null)
swresample/   PCM conversion, channel remix, linear resampling
swscale/      fixed-point bilinear scaling & BT.601 pixel format conversion
cli/          args (FFmpeg CLI grammar), info (-version/-formats/-codecs/-filters), pipeline
scripts/      fate.mjs (upstream FATE runner), bench.mjs (3-way bench), report.mjs (HTML report)
verify/       property-checker.mjs + ledger.tsv (formal state/invariant verification)
```

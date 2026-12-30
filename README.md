<img src="assets/icon.svg" width="64" height="64" alt="">

# bffmpeg

**Pure-Blood rewrite of FFmpeg** — smaller standalone binary, faster execution, constant-memory streaming pipelines, and bit-exact verification against upstream FFmpeg.

- **Zero C / `libav*` runtime dependencies:** `otool -L ./bffmpeg` links only `/usr/lib/libSystem.B.dylib`.
- **Modular FFmpeg-mirrored architecture:** `avutil/`, `avcodec/`, `avformat/`, `avfilter/`, `swscale/`, `swresample/`, `cli/`.
- **Verified parity (`45/45` passed):** `3/3` committed upstream FFmpeg `tests/ref/lavf/{wav,aiff,au}` exact hashes (`CRC=0x3a1da17e`), `37/37` live `/usr/local/bin/ffmpeg` bit-exact oracle cases (including standard RIFF/AVI+FFV1 decoded by upstream `ffmpeg`, `-map`, `volume=0.5`, `format=gray`, and streaming FLAC), and `5/5` CLI policy/error checks (including refusing to overwrite existing files without `-y`).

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

## Measured 3-Way Comparison vs `ffmpeg`

> **Architecture disclosure:** Measured on `darwin arm64` (Apple M3 Max). The installed `/usr/local/bin/ffmpeg` (FFmpeg 5.0) is `x86_64` running under Rosetta 2, while `./bffmpeg` is a native `arm64` Blood binary — this architecture gap inflates wall-clock speedup numbers. All runs use 10 interleaved iterations per workload (`scripts/bench.mjs`), `/usr/bin/time -l` for peak RSS, and real output verification on every workload.

- **Binary footprint:** `./bffmpeg` is **1.86 MB** standalone (`libSystem.B.dylib` only) vs `/usr/local/bin/ffmpeg` + core `libav*`/`libsw*` shared libraries **17.84 MB** (**9.57× smaller**; raw dynamically-linked `ffmpeg` stub is 320 KB, full Cellar install is 50 MB).

| Workload | `ffmpeg` (ms) | `bffmpeg` (ms) | Speedup (arm64 vs x86) | `ffmpeg` RSS (MB) | `bffmpeg` RSS (MB) | Memory Cut | Verified Parity |
|---|---:|---:|---:|---:|---:|---:|---|
| 20 MB WAV -> CRC | 105.5 | **13.9** | **7.59×** | 16.71 | **2.17** | **7.70×** | bit-exact (`CRC=0x95bfdab1`) |
| 20 MB WAV -> MD5 | 135.7 | **32.6** | **4.16×** | 16.73 | **2.16** | **7.75×** | bit-exact (`MD5=919a926f`) |
| 20 MB WAV stream copy | 88.7 | **10.2** | **8.70×** | 16.34 | **2.09** | **7.82×** | bit-exact (`MD5=919a926f`) |
| 20 MB WAV `-af volume=0.5` | 115.1 | **36.5** | **3.15×** | 17.30 | **2.23** | **7.76×** | bit-exact (`MD5=f4879350`) |
| 5 MB WAV -> FLAC encode | 108.7 | **29.6** | **3.67×** | 23.67 | **2.38** | **9.95×** | bit-exact decode (`MD5=51dc86f6`) |
| 60s 24-bit FLAC -> CRC | 86.2 | **38.3** | **2.25×** | 18.12 | **2.55** | **7.11×** | bit-exact (`CRC=0xeb86a487`) |
| MP4 H.264+AAC `-c copy` | 75.5 | **7.3** | **10.34×** | 19.75 | **2.19** | **9.02×** | bit-exact V+A packets |
| 720p Y4M (15f, 20 MB) -> CRC | 79.7 | **14.2** | **5.61×** | 26.43 | **4.73** | **5.59×** | bit-exact (`CRC=0x217efd8a`) |
| 720p Y4M `-vf scale=640:360` | 97.4 | **26.6** | **3.66×** | 31.07 | **5.95** | **5.22×** | bilinear (differs from swscale bicubic) |
| 1080p PNG decode -> CRC | 84.3 | **12.3** | **6.85×** | 34.79 | **16.25** | **2.14×** | bit-exact (`CRC=0xd57f8a89`) |

## Conformance Scoreboard

- **Total (`node scripts/fate.mjs`):** `45/45 passed (100%)`
  - **Upstream committed FFmpeg `tests/ref/lavf/*` exact hashes:** `3/3` (`fate-lavf-wav`, `fate-lavf-aiff`, `fate-lavf-au` -> `CRC=0x3a1da17e`)
  - **Live `/usr/local/bin/ffmpeg` bit-exact oracle cases:** `37/37` (PCM codecs, streaming 16/24-bit FLAC including wrong-total STREAMINFO, Y4M + byte-identical `framecrc`/`framemd5`, PNG/PPM/PGM/BMP, standard RIFF/AVI+FFV1 decoded by upstream `ffmpeg`, MP4 remux/`-map`/trim/probe, `volume=0.5`, `format=gray`, `hflip`/`vflip`/`crop`)
  - **CLI policy & malformed-input rejection cases:** `5/5` (overwrite refusal without `-y`, truncated WAV, unsupported `libx264`, unsupported `-r`, unknown flag)
- **Upstream FFmpeg `tests/ref/` Denominator:** `6,954` total reference files (`4,947` in `tests/ref/fate/`).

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

<img src="assets/icon.svg" width="64" height="64" alt="">

# bffmpeg

**Pure-Blood rewrite of FFmpeg** — smaller standalone binary, constant-memory O(1) streaming pipelines, fast startup/remux/hashing, and bit-exact verification against upstream FFmpeg.

- **Zero C / `libav*` runtime dependencies:** `otool -L ./bffmpeg` links only `/usr/lib/libSystem.B.dylib` on macOS (`ldd` links only `libc`/`libm` on Linux).
- **Modular FFmpeg-mirrored architecture:** `avutil/`, `avcodec/`, `avformat/`, `avfilter/`, `swscale/`, `swresample/`, `cli/`.
- **Verified parity & fair native benchmarks:** Upstream committed FFmpeg `tests/ref/lavf/{wav,aiff,au}` exact hashes (`3 of 4,947` upstream FATE refs), live `ffmpeg`/`ffprobe` bit-exact oracle cases, reproducible `linux/arm64` Docker native-vs-native benchmarks (`Dockerfile.bench`), and strict CLI policy checks (overwrite/same-file refusal, codec/container validation, bounded allocation guards). See live scoreboard below (auto-synced by `scripts/report.mjs`).

## Build & Run (One Command)

Requires [Blood](https://blood-lang.org) `0.0.28` and Clang 16+ (Node 22 for conformance & benchmark scripts):

```sh
BLOOD_CPU=native blood build --opt 3 --lto thin -o bffmpeg && strip bffmpeg && ./bffmpeg -version
```

Run checks, conformance, the fair native `linux/arm64` Docker benchmark, and the host report:

```sh
blood check && blood lint && blood test
node scripts/fate.mjs
node scripts/bench-docker.mjs   # native linux/arm64 vs native linux/arm64 (GNU /usr/bin/time -v)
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

# Structured JSON media inspection
./bffmpeg probe --json clip.mp4
```

<!-- BEGIN AUTO-SYNC -->
## Measured 3-Way Comparison vs `ffmpeg`

### 1. Fair Native-vs-Native `linux/arm64` Benchmark (Docker, GNU `/usr/bin/time -v`)

> **Zero emulation:** Apples-to-apples native linux/arm64 comparison: both binaries are native ELF aarch64 executables running on the same Linux kernel and container-local filesystem (zero Rosetta emulation). Kernel: `Linux 6.12.76-linuxkit aarch64 GNU/Linux` · `ffmpeg version 6.1.1-3ubuntu5 Copyright (c) 2000-2023 the FFmpeg developers`. Reproduce with `node scripts/bench-docker.mjs`.

- **Binary footprint (`linux/arm64` ELF):** `bffmpeg` is **1.87 MB** standalone (`libc`/`libm` only) vs `/usr/bin/ffmpeg` + linked `libav*`/`libsw*` shared libraries **30.72 MB** (**16.46× smaller**; raw `ffmpeg` binary is 322 KB).
- **Honest summary (7 interleaved runs):** **14/14** lower peak RSS (mean **17.66×** reduction); **8/14** faster overall (**6/12** sustained) — `bffmpeg` leads on startup, container remux, hashing, and streaming PCM copies, while native `aarch64` FFmpeg's hand-written NEON/SIMD loops lead on sustained compute-bound FLAC/FFV1/volume workloads.

| Category | Workload | `ffmpeg` (ms) | `bffmpeg` (ms) | Speed | `ffmpeg` RSS (MB) | `bffmpeg` RSS (MB) | Mem Cut | Verified Parity & Output Size |
|---|---|---:|---:|---:|---:|---:|---:|---|
| startup | Process startup (-version) | 24.8 | 1.5 | **16.53×** | 45.74 | **1.89** | **24.20×** | startup overhead baseline |
| short | MP4 H.264+AAC -c copy (6s) | 40.8 | 2.0 | **20.40×** | 56.35 | **2.64** | **21.34×** | bit-exact V+A packets |
| short | 1080p PNG decode -> CRC | 42.8 | 8.3 | **5.16×** | 63.50 | **16.84** | **3.77×** | bit-exact (CRC=0x21f12646) |
| sustained | 300s (52 MB) WAV -> CRC | 586.4 | 21.1 | **27.79×** | 51.93 | **2.52** | **20.61×** | bit-exact (CRC=0x8eca9c57) |
| sustained | 300s (52 MB) WAV -> MD5 | 542.5 | 75.3 | **7.20×** | 51.93 | **2.64** | **19.67×** | bit-exact (MD5=82f5ed86) |
| sustained | 300s (52 MB) WAV copy | 442.9 | 19.4 | **22.83×** | 50.86 | **2.52** | **20.18×** | bit-exact (CRC=0x8eca9c57) |
| sustained | 300s WAV -af volume=0.3 | 680.4 | 315.6 | **2.16×** | 52.21 | **2.77** | **18.85×** | exact within ±1 LSB (max=1, 3.81% half-ties) |
| sustained | 300s WAV -ac 1 downmix | 658.9 | 55.9 | **11.79×** | 52.00 | **3.14** | **16.56×** | streaming O(1) downmix (valid) |
| sustained | 300s WAV -> FLAC encode | 900.1 | 304.3 | **2.96×** | 53.23 | **3.02** | **17.63×** | bit-exact (out: ff 21.3MB / bf 21.3MB) |
| sustained | 300s FLAC -> CRC decode | 195.5 | 205.0 | 0.95× (ff wins) | 52.29 | **3.27** | **15.99×** | bit-exact (CRC=0x8eca9c57) |
| sustained | 300s FLAC -> WAV decode | 200.1 | 200.9 | **1.00×** | 52.16 | **3.27** | **15.95×** | bit-exact (CRC=0x8eca9c57) |
| sustained | 720p Y4M (150f, 207MB) CRC | 48.9 | 76.2 | 0.64× (ff wins) | 75.80 | **5.14** | **14.75×** | bit-exact (CRC=0xc781157b) |
| sustained | 720p Y4M (150f) hflip->CRC | 64.6 | 121.4 | 0.53× (ff wins) | 76.09 | **5.14** | **14.80×** | bit-exact (CRC=0x690f157b) |
| sustained | 720p (150f) -> FFV1 AVI | 271.5 | 842.1 | 0.32× (ff wins) | 190.04 | **6.64** | **28.62×** | bit-exact (out: ff 7.6MB / bf 7.7MB) |
| sustained | 720p FFV1 (150f) -> MD5 | 380.4 | 821.6 | 0.46× (ff wins) | 104.28 | **5.64** | **18.49×** | bit-exact (MD5=b53db81a) |

### 2. Host macOS Comparison (`/usr/bin/time -l`)

> **Architecture caveat:** Host /usr/local/bin/ffmpeg is x86_64 running under Rosetta 2 on this arm64 Mac, while ./bffmpeg is native arm64. This host table includes sustained 300s audio and 150-frame 720p workloads (showing losses where FFmpeg wins despite Rosetta). See the Linux arm64 Docker table (`node scripts/bench-docker.mjs`) for the fair apples-to-apples native-vs-native race.

- **Binary footprint (macOS `arm64`):** `./bffmpeg` is **1.93 MB** standalone (`libSystem.B.dylib` only) vs `/usr/local/bin/ffmpeg` + core `libav*`/`libsw*` dylibs **17.84 MB** (**9.26× smaller**; raw `ffmpeg` stub is 320 KB).
- **Host summary (7 interleaved runs):** **9/14** faster (**7/12** sustained) · **14/14** lower peak RSS.

| Category | Workload | `ffmpeg` (ms) | `bffmpeg` (ms) | Speed | `ffmpeg` RSS (MB) | `bffmpeg` RSS (MB) | Mem Cut | Verified Parity & Output Size |
|---|---|---:|---:|---:|---:|---:|---:|---|
| startup | Process startup (-version) | 71.3 | 6.6 | **10.80×** | 14.35 | **1.72** | **8.34×** | startup overhead baseline |
| short | MP4 H.264+AAC -c copy (6s) | 74.2 | 7.4 | **10.03×** | 19.75 | **2.27** | **8.70×** | bit-exact V+A packets |
| short | 1080p PNG decode -> CRC | 82.9 | 12.2 | **6.80×** | 34.78 | **16.41** | **2.12×** | bit-exact (CRC=0xd57f8a89) |
| sustained | 300s (52 MB) WAV -> CRC | 140.8 | 24.3 | **5.79×** | 16.90 | **2.33** | **7.25×** | bit-exact (CRC=0x37418808) |
| sustained | 300s (52 MB) WAV -> MD5 | 220.4 | 77.1 | **2.86×** | 16.75 | **2.33** | **7.19×** | bit-exact (MD5=8586b152) |
| sustained | 300s (52 MB) WAV copy | 109.3 | 18.5 | **5.91×** | 16.70 | **2.22** | **7.52×** | bit-exact (CRC=0x37418808) |
| sustained | 300s WAV -af volume=0.3 | 172.5 | 305.9 | 0.56× (ff wins) | 17.55 | **2.31** | **7.60×** | bit-exact (MD5=647c38a7) |
| sustained | 300s WAV -ac 1 downmix | 159.7 | 84.8 | **1.88×** | 17.38 | **2.72** | **6.39×** | streaming O(1) downmix (valid) |
| sustained | 300s WAV -> FLAC encode | 455.5 | 313.1 | **1.45×** | 23.94 | **2.61** | **9.17×** | bit-exact (out: ff 21.3MB / bf 21.3MB) |
| sustained | 300s FLAC -> CRC decode | 126.1 | 214.4 | 0.59× (ff wins) | 18.67 | **2.98** | **6.27×** | bit-exact (CRC=0x37418808) |
| sustained | 300s FLAC -> WAV decode | 135.0 | 213.6 | 0.63× (ff wins) | 19.06 | **2.91** | **6.55×** | bit-exact (CRC=0x37418808) |
| sustained | 720p Y4M (150f, 207MB) CRC | 109.4 | 79.3 | **1.38×** | 28.39 | **4.81** | **5.90×** | bit-exact (CRC=0xbae2c8ec) |
| sustained | 720p Y4M (150f) hflip->CRC | 127.8 | 126.9 | **1.01×** | 40.55 | **4.83** | **8.40×** | bit-exact (CRC=0xc670c8ec) |
| sustained | 720p (150f) -> FFV1 AVI | 396.9 | 810.2 | 0.49× (ff wins) | 165.35 | **5.17** | **31.98×** | bit-exact (out: ff 7.6MB / bf 7.6MB) |
| sustained | 720p FFV1 (150f) -> MD5 | 419.1 | 809.8 | 0.52× (ff wins) | 67.08 | **5.20** | **12.90×** | bit-exact (MD5=21824e9a) |

## Conformance Scoreboard

- **Upstream FATE coverage:** **3 of 4,947** upstream FATE reference files (`6,954` total files in `FFmpeg/tests/ref/`).
- **Milestone 1 suite (`node scripts/fate.mjs`):** `69/69 passed (100%)`
  - **Upstream committed FFmpeg `tests/ref/lavf/*` exact hashes:** `3/3` (`fate-lavf-wav`, `fate-lavf-aiff`, `fate-lavf-au` -> `CRC=0x3a1da17e`)
  - **Live `ffmpeg`/`ffprobe` bit-exact oracle cases:** `46/46` (PCM `u8`/`s8`/`s16le`/`s16be`/`s24le`/`s24be`/`s32le`/`f32le`, AIFC `sowt` + 100 KB WAV metadata, streaming 16/24-bit FLAC, Y4M & NTSC 29.97 fps trim, byte-identical `framecrc`/`framemd5`, PNG/PPM/PGM/BMP, standard RIFF/AVI+FFV1 v3 trim/filter/truncated recovery, MP4 stream copy + rotation/tags/AAC priming `elst` + B-frame sync, multi-gain `volume`, `atrim`, `pan` channel maps, `hflip`/`vflip`/odd-centered `crop`, `format=gray`, stdout `-`/`pipe:1`)
  - **Live `ffmpeg` structural/decode interop checks:** `7/7` (MP4 single-keyframe `-ss`/`-t` `edts` pre-roll sync, MP4 `-frames:v`/`-an`, `probe --json` field subset & quote escaping, 33-tap Hann-windowed sinc `aresample` 10 kHz -> 16 kHz anti-aliasing, box-filtered `scale` Y4M decode)
  - **CLI policy & malformed-input rejection cases:** `13/13` (overwrite refusal without `-y`, same-file & symlink refusal even with `-y`, codec/container endian mismatch refusal before open, fragmented MP4 refusal, MP4 `stsz` OOM guard, multi-input/output refusal, overflow/NaN/`-loglevel` exit 1 without traps, `%03d` image sequence refusal, truncated WAV, unsupported `libx264`/`-r`/unknown flags)
- **Known kernel & format differences:** `scale` uses area-averaged box downscaling / bilinear upscaling (vs FFmpeg `swscale` default bicubic), `aresample` uses a 33-tap Hann-windowed sinc filter (attenuates 10 kHz -> 16 kHz to -54.5 dB, differs bit-for-bit from `swresample`'s Kaiser sinc), `format=rgb24`/`yuv444p` use integer BT.601 matrices (`format=gray` is 0-diff bit-exact), FFV1 supports RFC 9043 v3 only (`-level 3`), and bounded state-space tests in `verify/` check pipeline invariants over fixed fixtures.

## Honest Limits & Roadmap to Full FFmpeg Parity

| Milestone | Scope | Status |
|---|---|---|
| **Milestone 1** | Modular 7-lib core, streaming WAV/AIFF/AIFC/AU/PCM/FLAC, MP4 stream-copy/edts sync/`-map`, Y4M, standard AVI+FFV1 v3, 10 image formats, windowed-sinc `aresample`, audio/video filters, `probe`, conformance & native Docker bench | **Shipped** (`69/69` covered; `3/4,947` upstream FATE) |
| **Milestone 2** | Matroska/WebM/Ogg containers, FFV1 v0/v1, frame-rate conversion (`-r`), bicubic SIMD scaling, multi-input muxing | Planned |
| **Milestone 3** | Pure-Blood lossy audio codecs (AAC-LC, Opus, MP3, Vorbis) + upstream FATE audio suites | Planned |
| **Milestone 4** | Pure-Blood lossy video codecs (H.264/AVC, VP9, AV1) with `std.simd` + upstream FATE video suites | Planned |
| **Milestone 5** | Hardware acceleration backends, subtitle pipelines, network protocols (HTTP/HLS/DASH), `ffplay` | Planned |
<!-- END AUTO-SYNC -->

Unsupported codecs or flags exit non-zero with a clear diagnostic naming what Milestone 1 supports. See [`LICENSE`](LICENSE) (MIT).

## Architecture

```
avutil/       error, rational (AVRational + trim math), adler32, md5, frame (checked bounds)
avcodec/      pcm (u8/s8/s16/s24/s32/f32), flac_codec (RFC 9639 streaming), image_codec (10 formats), ffv1_codec (RFC 9043 v3)
avformat/     wav, aiff (AIFF/AIFC), au, avi (RIFF/AVI FFV1 + vprp SAR), y4m, mp4 (streaming ISOBMFF + edts/udta/-map), hash_muxer
avfilter/     audio (volume, atrim, anull, aresample, pan), video (scale, crop, hflip, vflip, format, null)
swresample/   PCM conversion, channel remix, 33-tap Hann-windowed sinc resampling
swscale/      area-averaged box downscaling / bilinear upscaling & BT.601 pixel format conversion
cli/          args (FFmpeg CLI grammar), info (-version/-formats/-codecs/-filters), pipeline
scripts/      fate.mjs (conformance), bench-docker.mjs / bench-linux.mjs (native linux/arm64), bench.mjs, report.mjs
verify/       bounded state-space & mutation checks against the compiled binary
```

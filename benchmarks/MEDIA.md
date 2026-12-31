# Performance on camera footage, speech and FATE samples

Apple M3 Max · Linux ARM64 · 14 available CPUs · ffmpeg version 6.1.1-3ubuntu5 · bffmpeg version 0.2.0 · source 0dbac7dd

Each pair lists **FFmpeg / bffmpeg**. Times include startup and file I/O. Only matched rows show a speed ratio (FFmpeg time divided by bffmpeg time). A ratio above 1 favors bffmpeg. [Method and reproduction](README.md) · [Raw runs, commands and diagnostics](media.json).

## Additional processing time

Difference between long and short median wall times per added second of audio or video frame. FFmpeg internal timing uses its own clock and appears only as a diagnostic. [Samples](processing.json).

| Job | Unit | FFmpeg / bffmpeg | FFmpeg internal, short / long ms |
|---|---|---:|---:|
| FLAC encode | ms/audio second | 2.910 / 1.000 | 34.0 / 325.0 |
| FLAC decode | ms/audio second | 0.523 / 0.126 | 7.0 / 58.0 |
| H.264 decode | ms/frame | 0.312 / 0.526 | 19.0 / 44.0 |

## H.264 quality search

x264 default CRF 23 vs the bffmpeg CRF closest in PSNR found by binary search. A match also requires SSIM within 0.01 and PSNR within 0.5 dB. Sizes and times use the same order as the quality columns. These are objective metrics, not viewer ratings.

| Scene | bffmpeg CRF | Wall ms | MB | PSNR dB | SSIM | Within both limits |
|---|---:|---:|---:|---:|---:|---|
| park | 16 | 713.8 / 214.3 | 7.38 / 14.06 | 33.59 / 33.48 | 0.9257 / 0.9106 | No |
| people | 11 | 340.6 / 116.8 | 0.67 / 2.59 | 42.20 / 42.32 | 0.9746 / 0.9728 | Yes |

The MP3 decode differs in length by 1920 samples per channel. After compensating for 1105 samples of delay, the overlapping signal measures 72.92 dB SNR against FFmpeg. The unaligned result below remains excluded from speed ratios.

## Startup, processing and workflows

| Job | Wall ms | CPU ms | Peak MiB | Output MB | Check or quality | Ratio |
|---|---:|---:|---:|---:|---|---:|
| CLI startup | 25.6 / 1.0 | 10.0 / &lt;10 | 45.1 / 2.6 | — | Startup only | — |
| FATE H.264 | 56.5 / 139.3 | 120.0 / 120.0 | 74.4 / 6.5 | 45.47 / 45.47 | Matched | 0.41× |
| FATE VP9 | 32.8 / 14.0 | 30.0 / &lt;10 | 54.0 / 10.8 | 1.52 / 1.52 | 0/10 frames differ, rate differs | — |
| FATE AV1 | 35.3 / 24.8 | 30.0 / 20.0 | 53.1 / 10.5 | 0.61 / 0.61 | Matched | 1.42× |
| H.264 · FourPeople | 77.4 / 74.0 | 270.0 / 580.0 | 115.5 / 293.1 | 138.24 / 138.24 | Matched | 1.05× |
| VP9 · Park Joy | 410.2 / 452.8 | 1170.0 / 1660.0 | 84.1 / 200.5 | 138.24 / 138.24 | Matched | 0.91× |
| AV1 · FourPeople | 114.0 / 207.2 | 320.0 / 460.0 | 86.4 / 99.1 | 138.24 / 138.24 | Matched | 0.55× |
| 25 to 30 fps | 51.6 / 26.9 | 60.0 / 20.0 | 60.4 / 5.1 | 165.89 / 165.89 | 40/120 frames differ | — |
| Bicubic 360p | 54.6 / 52.5 | 120.0 / 40.0 | 56.8 / 6.9 | 34.56 / 34.56 | 100/100 frames differ | — |
| Speech to FLAC | 368.9 / 110.8 | 320.0 / 100.0 | 52.5 / 4.8 | 2.49 / 2.41 | Matched | 3.33× |
| FLAC to WAV | 91.1 / 14.3 | 150.0 / 30.0 | 51.3 / 9.9 | 21.12 / 21.12 | Matched | 6.37× |
| MP3 to WAV | 302.5 / 149.1 | 280.0 / 120.0 | 51.4 / 80.4 | 21.12 / 21.13 | Δ 1920 samples, max 31945 LSB, -2.82 dB | — |
| Speech to 44.1 kHz | 336.7 / 37.9 | 320.0 / 90.0 | 51.3 / 5.4 | 19.40 / 19.40 | Δ 0 samples, max 3 LSB, 73.17 dB | — |
| 60 s MP4 remux | 175.2 / 22.4 | 180.0 / 20.0 | 56.4 / 4.1 | 111.77 / 111.76 | Matched | 7.81× |
| Trim MP4 | 78.0 / 6.4 | 70.0 / &lt;10 | 56.0 / 4.1 | 15.08 / 22.46 | Packet payload differs | — |
| Thumbnail at 2 s | 189.8 / — | 790.0 / — | 170.0 / — | 2.16 / — | bffmpeg failed | — |
| Web export 360p | 411.3 / — | 2630.0 / — | 209.4 / — | 1.74 / — | bffmpeg failed | — |

## Video encoding

Numbers in job names are CRF settings. Fast pairs x264 ultrafast 30 with bffmpeg 13. Quality columns show PSNR and SSIM against the source. Same CRF does not mean same quality.

| Job | Wall ms | CPU ms | Peak MiB | Output MB | Check or quality | Ratio |
|---|---:|---:|---:|---:|---|---:|
| Video transcode | 330.4 / — | 2450.0 / — | 467.1 / — | 0.64 / — | bffmpeg failed | — |
| park H.264 13 | 1229.5 / 246.4 | 13400.0 / 1180.0 | 417.3 / 267.0 | 26.22 / 19.21 | 42.06 dB · 0.9835 / 35.81 dB · 0.9388 | — |
| park H.264 18 | 981.2 / 200.0 | 10180.0 / 930.0 | 414.8 / 267.0 | 14.32 / 11.61 | 37.56 dB · 0.9615 / 32.20 dB · 0.8927 | — |
| park H.264 23 | 793.2 / 157.5 | 7800.0 / 700.0 | 412.7 / 267.0 | 7.38 / 6.01 | 33.59 dB · 0.9257 / 28.61 dB · 0.8218 | — |
| park H.264 28 | 645.9 / 129.3 | 6110.0 / 540.0 | 411.0 / 267.0 | 3.48 / 2.88 | 30.04 dB · 0.8715 / 25.72 dB · 0.7401 | — |
| park H.264 fast | 117.8 / 253.9 | 600.0 / 1220.0 | 161.7 / 267.0 | 5.27 / 19.21 | 28.37 dB · 0.8025 / 35.81 dB · 0.9388 | — |
| park VP9 30 | 675.5 / 423.7 | 2210.0 / 2280.0 | 214.3 / 267.0 | 14.23 / 15.18 | 35.97 dB · 0.9448 / 31.98 dB · 0.8779 | — |
| park AV1 35 | 6570.6 / 298.5 | 78760.0 / 1520.0 | 924.2 / 267.0 | 8.27 / 6.49 | 33.77 dB · 0.9228 / 27.55 dB · 0.7681 | — |
| people H.264 13 | 802.8 / 111.8 | 8420.0 / 430.0 | 406.0 / 267.0 | 6.88 / 1.98 | 46.17 dB · 0.9874 / 41.35 dB · 0.9688 | — |
| people H.264 18 | 532.2 / 101.4 | 5090.0 / 370.0 | 406.7 / 267.0 | 2.03 / 1.13 | 43.98 dB · 0.9800 / 38.82 dB · 0.9551 | — |
| people H.264 23 | 357.3 / 91.2 | 2770.0 / 300.0 | 406.2 / 267.0 | 0.67 / 0.67 | 42.20 dB · 0.9746 / 36.05 dB · 0.9333 | — |
| people H.264 28 | 303.6 / 89.8 | 2160.0 / 300.0 | 407.0 / 267.0 | 0.34 / 0.45 | 39.93 dB · 0.9656 / 33.36 dB · 0.9041 | — |
| people H.264 fast | 108.4 / 110.2 | 430.0 / 410.0 | 160.4 / 267.0 | 0.63 / 1.98 | 38.37 dB · 0.9524 / 41.35 dB · 0.9688 | — |
| people VP9 30 | 286.0 / 137.3 | 710.0 / 590.0 | 209.6 / 267.0 | 1.07 / 1.49 | 42.73 dB · 0.9756 / 38.52 dB · 0.9518 | — |
| people AV1 35 | 2242.9 / 107.2 | 22440.0 / 400.0 | 906.0 / 267.0 | 0.44 / 0.89 | 42.50 dB · 0.9758 / 35.43 dB · 0.9254 | — |

## Speech encoding

Requested 128 kb/s. SNR covers aligned overlap. Parentheses give decoded length minus source length in samples per channel.

| Job | Wall ms | CPU ms | Peak MiB | Output MB | Check or quality | Ratio |
|---|---:|---:|---:|---:|---|---:|
| mp3 128k | 903.4 / 73.3 | 880.0 / 420.0 | 52.0 / 106.9 | 1.76 / 1.76 | 26.0 dB (0 samples) / 11.0 dB (1920 samples) | — |
| aac 128k | 1567.8 / 159.8 | 1540.0 / 140.0 | 54.1 / 106.4 | 1.79 / 1.59 | 41.9 dB (1792 samples) / 40.4 dB (1792 samples) | — |
| vorbis 128k | 903.5 / 146.4 | 890.0 / 130.0 | 52.5 / 105.7 | 0.95 / 0.80 | 23.4 dB (0 samples) / 22.9 dB (256 samples) | — |
| opus 128k | 949.6 / 46.3 | 940.0 / 260.0 | 51.8 / 66.3 | 1.38 / 1.78 | 29.6 dB (0 samples) / 20.6 dB (0 samples) | — |

## H.264 fixed grid only

Reference is x264 default CRF 23. On the fixed 13, 18, 23, 28 grid the nearest tested bffmpeg setting must fall within 0.5 dB PSNR and 0.01 SSIM for quality, or 5% for time or size. Ratios here are bffmpeg divided by FFmpeg. Lower time and size ratios are better. No interpolation.

| Scene | Match on | bffmpeg CRF | Time ratio | Size ratio | Δ PSNR dB |
|---|---|---:|---:|---:|---:|
| park | Quality | No match | — | — | — |
| park | Size | No match | — | — | — |
| park | Time | No match | — | — | — |
| people | Quality | No match | — | — | — |
| people | Size | 23 | 0.26 | 0.99 | -6.15 |
| people | Time | No match | — | — | — |

## Timing spread

Minimum to maximum wall ms across 7 measured runs after one warm-up. No outliers dropped. Small differences may be noise.

| Job | FFmpeg | bffmpeg |
|---|---:|---:|
| CLI startup | 24.1–26.6 | 0.8–1.1 |
| FATE H.264 | 54.2–66.6 | 138.2–140.7 |
| FATE VP9 | 32.2–35.2 | 13.0–15.0 |
| FATE AV1 | 33.5–37.3 | 24.0–25.5 |
| Decode people.mp4 | 75.1–92.3 | 69.2–90.6 |
| Decode park.ivf | 407.3–523.3 | 449.5–457.3 |
| Decode people.ivf | 112.0–115.8 | 204.6–214.2 |
| 25 to 30 fps | 50.6–103.7 | 25.0–27.6 |
| Bicubic 360p | 53.2–55.6 | 51.1–53.0 |
| Speech to FLAC | 362.9–379.8 | 108.4–117.4 |
| FLAC to WAV | 83.3–104.0 | 13.9–14.9 |
| MP3 to WAV | 296.9–311.7 | 146.0–153.8 |
| Speech to 44.1 kHz | 304.3–343.7 | 37.4–38.5 |
| 60 s MP4 remux | 172.8–177.0 | 21.4–22.8 |
| Trim MP4 | 73.8–82.8 | 5.9–6.8 |
| Thumbnail at 2 s | 185.7–195.7 | — |
| Web export 360p | 396.0–429.2 | — |
| Video transcode | 323.5–360.3 | — |
| park H.264 13 | 1158.5–1292.8 | 241.9–251.0 |
| park H.264 18 | 955.3–1034.1 | 195.6–208.1 |
| park H.264 23 | 781.3–812.3 | 155.4–163.2 |
| park H.264 28 | 635.9–662.1 | 125.7–133.5 |
| park H.264 fast | 109.3–126.4 | 249.3–258.7 |
| park VP9 30 | 673.9–682.5 | 422.3–424.9 |
| park AV1 35 | 6344.1–7109.0 | 284.6–303.2 |
| people H.264 13 | 793.3–842.5 | 109.0–112.8 |
| people H.264 18 | 529.5–562.0 | 99.0–102.8 |
| people H.264 23 | 350.3–362.5 | 87.8–97.0 |
| people H.264 28 | 302.5–309.0 | 86.8–91.4 |
| people H.264 fast | 98.1–112.8 | 106.9–110.6 |
| people VP9 30 | 278.4–308.6 | 136.1–141.9 |
| people AV1 35 | 2181.3–2310.2 | 104.0–139.6 |
| mp3 128k | 897.4–915.0 | 57.6–75.2 |
| aac 128k | 1562.1–1574.9 | 156.3–165.4 |
| vorbis 128k | 897.5–906.6 | 144.7–150.1 |
| opus 128k | 917.7–987.8 | 43.5–52.9 |

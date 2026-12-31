# Performance on camera footage, speech and FATE samples

Apple M3 Max · Linux ARM64 · 14 available CPUs · ffmpeg version 6.1.1-3ubuntu5 · bffmpeg version 0.2.0 · source 7f4ffe56

Each pair lists **FFmpeg / bffmpeg**. Times include startup and file I/O. Only matched rows show a speed ratio (FFmpeg time divided by bffmpeg time). A thumbnail matches when both tools pick the right frame and the images agree to at least 35 dB PSNR. A ratio above 1 favors bffmpeg. [Method and reproduction](README.md) · [Raw runs, commands and diagnostics](media.json).

## Additional processing time

Difference between long and short median wall times per added second of audio or video frame. FFmpeg internal timing uses its own clock and appears only as a diagnostic. [Samples](processing.json).

| Job | Unit | FFmpeg / bffmpeg | FFmpeg internal, short / long ms |
|---|---|---:|---:|
| FLAC encode | ms/audio second | 2.981 / 1.001 | 34.0 / 321.0 |
| FLAC decode | ms/audio second | 0.582 / 0.125 | 8.0 / 65.0 |
| H.264 decode | ms/frame | 0.294 / 0.520 | 19.0 / 40.0 |

## H.264 quality search

x264 default CRF 23 vs the bffmpeg CRF closest in PSNR found by binary search. A match also requires SSIM within 0.01 and PSNR within 0.5 dB. Sizes and times use the same order as the quality columns. These are objective metrics, not viewer ratings.

| Scene | bffmpeg CRF | Wall ms | MB | PSNR dB | SSIM | Within both limits |
|---|---:|---:|---:|---:|---:|---|
| park | 24 | 886.4 / 748.9 | 7.38 / 8.49 | 33.59 / 33.58 | 0.9257 / 0.9111 | No |
| people | 21 | 395.1 / 360.7 | 0.67 / 0.85 | 42.20 / 42.35 | 0.9746 / 0.9752 | Yes |

The MP3 decode differs in length by 0 samples per channel. After compensating for 0 samples of delay, the overlapping signal measures 72.92 dB SNR against FFmpeg. It is not an exact match, so it has no speed ratio.

## Audio at equal actual bitrate

bffmpeg encodes at the requested rate, then the FFmpeg encoder is set to match the rate that came out. Rates count codec payload over the source duration. SNR covers the overlap after removing the delay, over all channels. Delay and length difference are decoded samples per channel. SNR is not a listening test and penalizes encoders that shape noise by ear. Columns with two values list FFmpeg / bffmpeg.

| Clip | Codec | FFmpeg mode | Requested | Actual kb/s | SNR dB | Worst channel dB | Delay | Length | Equal rate |
|---|---|---|---:|---:|---:|---:|---:|---:|---|
| mono speech | mp3 | CBR | 64 | 64.3 / 64.3 | 25.6 / 31.4 | 25.6 / 31.4 | 0 / 0 | 0 / 0 | Yes |
| mono speech | mp3 | CBR | 128 | 128.6 / 128.6 | 26.0 / 51.1 | 26.0 / 51.1 | 0 / 0 | 0 / 0 | Yes |
| mono speech | mp3 | CBR | 192 | 192.9 / 192.9 | 30.5 / 66.6 | 30.5 / 66.6 | 0 / 0 | 0 / 0 | Yes |
| mono speech | aac | ABR | 64 | 58.3 / 58.3 | 26.1 / 40.3 | 26.1 / 40.3 | 1024 / 1024 | +1920 / +1920 | Yes |
| mono speech | aac | ABR | 128 | 80.8 / 80.6 | 30.8 / 42.4 | 30.8 / 42.4 | 1024 / 1024 | +1920 / +1920 | Yes |
| mono speech | aac | ABR | 192 | 81.2 / 81.0 | 30.8 / 42.4 | 30.8 / 42.4 | 1024 / 1024 | +1920 / +1920 | Yes |
| mono speech | vorbis | ABR | 64 | 29.6 / 29.5 | 16.7 / 23.1 | 16.7 / 23.1 | 0 / 0 | 0 / +384 | Yes |
| mono speech | vorbis | ABR | 128 | 29.6 / 29.5 | 16.7 / 23.1 | 16.7 / 23.1 | 0 / 0 | 0 / +384 | Yes |
| mono speech | vorbis | ABR | 192 | 29.6 / 29.6 | 16.7 / 23.1 | 16.7 / 23.1 | 0 / 0 | 0 / +384 | Yes |
| mono speech | opus | CBR | 64 | 64.6 / 64.6 | 24.5 / 23.0 | 24.5 / 23.0 | 0 / 0 | 0 / 0 | Yes |
| mono speech | opus | CBR | 128 | 129.2 / 128.8 | 32.7 / 31.6 | 32.7 / 31.6 | 0 / 0 | 0 / 0 | Yes |
| mono speech | opus | CBR | 192 | 193.4 / 192.9 | 39.6 / 39.1 | 39.6 / 39.1 | 0 / 0 | 0 / 0 | Yes |
| identical channels | mp3 | CBR | 64 | 64.3 / 64.3 | 25.3 / 29.4 | 25.3 / 29.4 | 0 / 0 | 0 / 0 | Yes |
| identical channels | mp3 | CBR | 128 | 128.6 / 128.6 | 26.0 / 49.1 | 26.0 / 49.1 | 0 / 0 | 0 / 0 | Yes |
| identical channels | mp3 | CBR | 192 | 192.9 / 192.9 | 30.5 / 64.9 | 30.5 / 64.9 | 0 / 0 | 0 / 0 | Yes |
| identical channels | aac | ABR | 64 | 55.4 / 55.4 | 22.0 / 24.2 | 22.0 / 24.2 | 1024 / 1024 | +1920 / +1920 | Yes |
| identical channels | aac | ABR | 128 | 115.7 / 115.7 | 36.9 / 40.5 | 36.9 / 40.5 | 1024 / 1024 | +1920 / +1920 | Yes |
| identical channels | aac | ABR | 192 | 152.4 / 152.4 | 52.5 / 42.4 | 52.5 / 42.4 | 1024 / 1024 | +1920 / +1920 | Yes |
| identical channels | vorbis | ABR | 64 | 57.3 / 57.4 | 20.8 / 23.1 | 20.8 / 23.1 | 0 / 0 | 0 / +384 | Yes |
| identical channels | vorbis | ABR | 128 | 57.3 / 57.4 | 20.8 / 23.1 | 20.8 / 23.1 | 0 / 0 | 0 / +384 | Yes |
| identical channels | vorbis | ABR | 192 | 58.7 / 58.5 | 21.0 / 23.1 | 21.0 / 23.1 | 0 / 0 | 0 / +384 | Yes |
| identical channels | opus | CBR | 64 | 64.6 / 64.6 | 25.6 / 26.3 | 25.6 / 26.3 | 0 / 0 | 0 / 0 | Yes |
| identical channels | opus | CBR | 128 | 129.2 / 128.8 | 30.9 / 33.4 | 30.9 / 33.4 | 0 / 0 | 0 / 0 | Yes |
| identical channels | opus | CBR | 192 | 193.4 / 192.9 | 33.0 / 35.8 | 33.0 / 35.8 | 0 / 0 | 0 / 0 | Yes |
| wide stereo | mp3 | CBR | 64 | 64.3 / 64.3 | 19.8 / 17.6 | 19.2 / 17.5 | 0 / 0 | 0 / 0 | Yes |
| wide stereo | mp3 | CBR | 128 | 128.6 / 128.6 | 25.6 / 32.3 | 25.5 / 32.2 | 0 / 0 | 0 / 0 | Yes |
| wide stereo | mp3 | CBR | 192 | 192.9 / 192.9 | 30.4 / 43.2 | 30.4 / 43.1 | 0 / 0 | 0 / 0 | Yes |
| wide stereo | aac | ABR | 64 | 55.2 / 55.4 | 13.6 / 24.2 | 13.4 / 24.2 | 1024 / 1024 | +1920 / +1920 | Yes |
| wide stereo | aac | ABR | 128 | 115.8 / 115.8 | 26.2 / 40.6 | 25.3 / 40.5 | 1024 / 1024 | +1920 / +1920 | Yes |
| wide stereo | aac | ABR | 192 | 152.4 / 152.3 | 29.9 / 42.5 | 29.2 / 42.4 | 1024 / 1024 | +1920 / +1920 | Yes |
| wide stereo | vorbis | ABR | 64 | 57.5 / 57.5 | 14.2 / 23.1 | 13.2 / 23.1 | 0 / 0 | 0 / +384 | Yes |
| wide stereo | vorbis | ABR | 128 | 57.5 / 57.5 | 14.2 / 23.1 | 13.2 / 23.1 | 0 / 0 | 0 / +384 | Yes |
| wide stereo | vorbis | ABR | 192 | 58.6 / 58.7 | 14.4 / 23.1 | 13.4 / 23.1 | 0 / 0 | 0 / +384 | Yes |
| wide stereo | opus | CBR | 64 | 64.6 / 64.6 | 19.5 / 17.1 | 19.5 / 17.1 | 0 / 0 | 0 / 0 | Yes |
| wide stereo | opus | CBR | 128 | 129.2 / 128.8 | 25.3 / 24.3 | 25.2 / 24.2 | 0 / 0 | 0 / 0 | Yes |
| wide stereo | opus | CBR | 192 | 193.4 / 192.9 | 29.1 / 28.2 | 29.0 / 28.2 | 0 / 0 | 0 / 0 | Yes |
| tones and clicks | mp3 | CBR | 64 | 64.3 / 64.3 | 21.1 / 31.5 | 20.7 / 31.1 | 0 / 0 | 0 / 0 | Yes |
| tones and clicks | mp3 | CBR | 128 | 128.6 / 128.6 | 25.8 / 44.4 | 25.6 / 43.9 | 0 / 0 | 0 / 0 | Yes |
| tones and clicks | mp3 | CBR | 192 | 192.9 / 192.9 | 30.4 / 50.7 | 30.4 / 49.5 | 0 / 0 | 0 / 0 | Yes |
| tones and clicks | aac | ABR | 64 | 51.6 / 51.7 | 8.9 / 10.4 | 8.8 / 9.9 | 1024 / 1024 | +1920 / +1920 | Yes |
| tones and clicks | aac | ABR | 128 | 77.2 / 77.1 | 14.6 / 35.0 | 13.7 / 33.6 | 1024 / 1024 | +1920 / +1920 | Yes |
| tones and clicks | aac | ABR | 192 | 82.5 / 82.3 | 16.3 / 39.5 | 15.2 / 38.2 | 1024 / 1024 | +1920 / +1920 | Yes |
| tones and clicks | vorbis | ABR | 64 | 29.6 / 29.5 | 19.0 / 27.9 | 17.6 / 27.3 | 0 / 0 | 0 / +384 | Yes |
| tones and clicks | vorbis | ABR | 128 | 29.6 / 29.5 | 19.0 / 27.9 | 17.6 / 27.3 | 0 / 0 | 0 / +384 | Yes |
| tones and clicks | vorbis | ABR | 192 | 29.5 / 29.6 | 19.0 / 27.9 | 17.6 / 27.3 | 0 / 0 | 0 / +384 | Yes |
| tones and clicks | opus | CBR | 64 | 64.6 / 64.6 | 16.1 / 19.4 | 15.5 / 18.0 | 0 / 0 | 0 / 0 | Yes |
| tones and clicks | opus | CBR | 128 | 129.2 / 128.8 | 25.8 / 27.3 | 24.8 / 26.5 | 0 / 0 | 0 / 0 | Yes |
| tones and clicks | opus | CBR | 192 | 193.4 / 192.9 | 31.4 / 32.2 | 30.6 / 30.9 | 0 / 0 | 0 / 0 | Yes |
| wide stereo, later speech (held out) | mp3 | CBR | 64 | 64.5 / 64.5 | 20.0 / 16.9 | 19.6 / 16.9 | 0 / 0 | 0 / 0 | Yes |
| wide stereo, later speech (held out) | mp3 | CBR | 128 | 129.0 / 129.0 | 25.5 / 30.6 | 25.4 / 30.5 | 0 / 0 | 0 / 0 | Yes |
| wide stereo, later speech (held out) | mp3 | CBR | 192 | 193.5 / 193.5 | 30.4 / 41.2 | 30.4 / 41.0 | 0 / 0 | 0 / 0 | Yes |
| wide stereo, later speech (held out) | aac | ABR | 64 | 56.6 / 56.5 | 8.1 / 23.2 | 7.7 / 23.1 | 1024 / 1024 | +1536 / +1536 | Yes |
| wide stereo, later speech (held out) | aac | ABR | 128 | 115.7 / 115.8 | 25.8 / 39.6 | 25.7 / 39.6 | 1024 / 1024 | +1536 / +1536 | Yes |
| wide stereo, later speech (held out) | aac | ABR | 192 | 154.5 / 154.3 | 28.2 / 41.8 | 27.9 / 41.6 | 1024 / 1024 | +1536 / +1536 | Yes |
| wide stereo, later speech (held out) | vorbis | ABR | 64 | 58.1 / 58.0 | 14.4 / 22.3 | 13.2 / 22.2 | 0 / 0 | 0 / 0 | Yes |
| wide stereo, later speech (held out) | vorbis | ABR | 128 | 58.1 / 58.0 | 14.4 / 22.3 | 13.2 / 22.2 | 0 / 0 | 0 / 0 | Yes |
| wide stereo, later speech (held out) | vorbis | ABR | 192 | 58.6 / 58.7 | 14.5 / 22.3 | 13.2 / 22.2 | 0 / 0 | 0 / 0 | Yes |
| wide stereo, later speech (held out) | opus | CBR | 64 | 64.7 / 64.7 | 19.0 / 18.0 | 19.0 / 18.0 | 0 / 0 | 0 / 0 | Yes |
| wide stereo, later speech (held out) | opus | CBR | 128 | 129.4 / 129.0 | 24.9 / 24.9 | 24.8 / 24.9 | 0 / 0 | 0 / 0 | Yes |
| wide stereo, later speech (held out) | opus | CBR | 192 | 194.2 / 193.4 | 28.8 / 29.0 | 28.5 / 28.9 | 0 / 0 | 0 / 0 | Yes |
| other tones and clicks (held out) | mp3 | CBR | 64 | 64.3 / 64.3 | 22.9 / 35.0 | 22.3 / 34.0 | 0 / 0 | 0 / 0 | Yes |
| other tones and clicks (held out) | mp3 | CBR | 128 | 128.6 / 128.6 | 25.8 / 44.1 | 25.7 / 43.6 | 0 / 0 | 0 / 0 | Yes |
| other tones and clicks (held out) | mp3 | CBR | 192 | 192.9 / 192.9 | 30.4 / 47.4 | 30.4 / 47.2 | 0 / 0 | 0 / 0 | Yes |
| other tones and clicks (held out) | aac | ABR | 64 | 47.6 / 47.6 | 8.0 / 10.6 | 7.7 / 10.3 | 1024 / 1024 | +1920 / +1920 | Yes |
| other tones and clicks (held out) | aac | ABR | 128 | 69.7 / 69.5 | 13.6 / 35.7 | 12.9 / 35.4 | 1024 / 1024 | +1920 / +1920 | Yes |
| other tones and clicks (held out) | aac | ABR | 192 | 75.0 / 74.7 | 15.7 / 40.2 | 14.8 / 39.9 | 1024 / 1024 | +1920 / +1920 | Yes |
| other tones and clicks (held out) | vorbis | ABR | 64 | 30.4 / 29.2 | 21.1 / 28.0 | 20.3 / 27.7 | 0 / 0 | 0 / +384 | No |
| other tones and clicks (held out) | vorbis | ABR | 128 | 30.4 / 29.2 | 21.1 / 28.0 | 20.3 / 27.7 | 0 / 0 | 0 / +384 | No |
| other tones and clicks (held out) | vorbis | ABR | 192 | 30.4 / 29.2 | 21.1 / 28.0 | 20.3 / 27.7 | 0 / 0 | 0 / +384 | No |
| other tones and clicks (held out) | opus | CBR | 64 | 64.6 / 64.6 | 14.2 / 20.8 | 11.9 / 20.0 | 0 / 0 | 0 / 0 | Yes |
| other tones and clicks (held out) | opus | CBR | 128 | 129.2 / 128.8 | 26.9 / 28.5 | 26.3 / 27.9 | 0 / 0 | 0 / 0 | Yes |
| other tones and clicks (held out) | opus | CBR | 192 | 193.4 / 192.9 | 32.8 / 32.3 | 32.1 / 31.3 | 0 / 0 | 0 / 0 | Yes |

## H.264 rate-distortion

BD-rate is the average bitrate difference of bffmpeg against x264 (medium preset) at equal quality, over the quality range both curves cover. Positive means bffmpeg needs more bits. Default x264 trades PSNR for looks, so tune psnr is the stricter and fairer PSNR reference. Coverage is the share of the bffmpeg curve compared, for PSNR.

| Scene | Against | BD-rate, PSNR | BD-rate, SSIM | PSNR range dB | Coverage |
|---|---|---:|---:|---:|---:|
| park | x264 default | +14.2% | +38.8% | 30.7–37.6 | 41% |
| park | x264 tune psnr | +18.3% | +15.7% | 30.7–40.1 | 57% |
| people | x264 default | +11.4% | +8.4% | 39.5–44.0 | 47% |
| people | x264 tune psnr | +33% | +10.8% | 39.5–44.5 | 53% |
| park later (held out) | x264 default | +16.8% | +43.4% | 30.5–37.3 | 41% |
| park later (held out) | x264 tune psnr | +19.8% | +16.8% | 30.5–40.1 | 58% |
| people later (held out) | x264 default | +9% | +9.9% | 39.6–44.1 | 48% |
| people later (held out) | x264 tune psnr | +30% | +11.1% | 39.6–44.6 | 53% |

| Scene | Encoder | CRF: MB, PSNR dB, SSIM |
|---|---|---|
| park | x264 default | 18: 14.32, 37.56, 0.9615<br>22: 8.47, 34.34, 0.9339<br>26: 4.76, 31.42, 0.8961<br>30: 2.50, 28.72, 0.8426<br>34: 1.23, 26.31, 0.7720<br>38: 0.58, 24.28, 0.6843 |
| park | x264 tune psnr | 18: 19.23, 40.12, 0.9692<br>22: 12.44, 36.92, 0.9472<br>26: 7.56, 33.94, 0.9158<br>30: 4.23, 31.16, 0.8720<br>34: 2.13, 28.56, 0.8107<br>38: 0.98, 26.26, 0.7349 |
| park | bffmpeg | 8: 45.20, 47.28, 0.9941<br>13: 29.63, 42.69, 0.9839<br>18: 17.60, 38.36, 0.9621<br>23: 9.71, 34.35, 0.9219<br>28: 4.76, 30.70, 0.8565 |
| people | x264 default | 18: 2.03, 43.98, 0.9800<br>22: 0.81, 42.59, 0.9758<br>26: 0.43, 40.89, 0.9699<br>30: 0.27, 38.90, 0.9603<br>34: 0.17, 36.76, 0.9467<br>38: 0.11, 34.51, 0.9269 |
| people | x264 tune psnr | 18: 1.90, 44.53, 0.9805<br>22: 0.93, 43.26, 0.9768<br>26: 0.50, 41.73, 0.9715<br>30: 0.29, 39.88, 0.9631<br>34: 0.18, 37.76, 0.9505<br>38: 0.12, 35.44, 0.9324 |
| people | bffmpeg | 8: 15.04, 49.09, 0.9927<br>13: 5.36, 45.89, 0.9860<br>18: 1.48, 43.49, 0.9786<br>23: 0.63, 41.61, 0.9729<br>28: 0.33, 39.48, 0.9644 |
| park later (held out) | x264 default | 18: 14.02, 37.32, 0.9621<br>22: 8.24, 34.09, 0.9348<br>26: 4.61, 31.18, 0.8980<br>30: 2.41, 28.49, 0.8466<br>34: 1.20, 26.08, 0.7784<br>38: 0.56, 24.00, 0.6906 |
| park later (held out) | x264 tune psnr | 18: 19.45, 40.09, 0.9703<br>22: 12.54, 36.83, 0.9487<br>26: 7.59, 33.83, 0.9177<br>30: 4.24, 31.03, 0.8758<br>34: 2.14, 28.43, 0.8171<br>38: 0.98, 26.11, 0.7424 |
| park later (held out) | bffmpeg | 8: 45.50, 47.16, 0.9942<br>13: 29.63, 42.55, 0.9841<br>18: 17.66, 38.20, 0.9626<br>23: 9.73, 34.14, 0.9225<br>28: 4.75, 30.48, 0.8601 |
| people later (held out) | x264 default | 18: 1.91, 44.13, 0.9803<br>22: 0.73, 42.75, 0.9762<br>26: 0.39, 41.01, 0.9703<br>30: 0.24, 38.99, 0.9606<br>34: 0.16, 36.81, 0.9466<br>38: 0.10, 34.54, 0.9261 |
| people later (held out) | x264 tune psnr | 18: 1.75, 44.65, 0.9808<br>22: 0.84, 43.39, 0.9771<br>26: 0.44, 41.84, 0.9716<br>30: 0.27, 39.97, 0.9633<br>34: 0.17, 37.85, 0.9509<br>38: 0.11, 35.54, 0.9320 |
| people later (held out) | bffmpeg | 8: 14.55, 49.07, 0.9927<br>13: 4.98, 45.90, 0.9861<br>18: 1.29, 43.63, 0.9788<br>23: 0.56, 41.79, 0.9730<br>28: 0.30, 39.57, 0.9642 |

## Startup, processing and workflows

| Job | Wall ms | CPU ms | Peak MiB | Output MB | Check or quality | Ratio |
|---|---:|---:|---:|---:|---|---:|
| CLI startup | 25.2 / 1.1 | 10.0 / &lt;10 | 45.0 / 2.6 | — | Startup only | — |
| FATE H.264 | 58.2 / 139.3 | 120.0 / 130.0 | 74.4 / 7.1 | 45.47 / 45.47 | Matched | 0.42× |
| FATE VP9 | 34.1 / 14.6 | 30.0 / &lt;10 | 54.0 / 10.8 | 1.52 / 1.52 | 0/10 frames differ, rate differs | — |
| FATE AV1 | 36.9 / 24.2 | 30.0 / 20.0 | 53.0 / 10.7 | 0.61 / 0.61 | Matched | 1.52× |
| H.264 · FourPeople | 77.2 / 69.1 | 260.0 / 560.0 | 114.0 / 286.0 | 138.24 / 138.24 | Matched | 1.12× |
| VP9 · Park Joy | 412.6 / 453.7 | 1180.0 / 1670.0 | 83.8 / 200.4 | 138.24 / 138.24 | Matched | 0.91× |
| AV1 · FourPeople | 116.5 / 209.4 | 320.0 / 460.0 | 86.5 / 99.2 | 138.24 / 138.24 | Matched | 0.56× |
| 25 to 30 fps | 52.6 / 28.8 | 60.0 / 20.0 | 60.4 / 5.3 | 165.89 / 165.89 | 40/120 frames differ | — |
| Bicubic 360p | 56.1 / 55.4 | 120.0 / 50.0 | 56.7 / 7.2 | 34.56 / 34.56 | 100/100 frames differ | — |
| Speech to FLAC | 355.3 / 109.0 | 310.0 / 100.0 | 52.5 / 4.8 | 2.49 / 2.41 | Matched | 3.26× |
| FLAC to WAV | 90.9 / 15.2 | 150.0 / 30.0 | 51.3 / 10.1 | 21.12 / 21.12 | Matched | 5.97× |
| MP3 to WAV | 303.2 / 167.1 | 280.0 / 140.0 | 51.3 / 80.7 | 21.12 / 21.12 | 72.9 dB after removing delay 0, length 0, max 1 LSB | — |
| Speech to 44.1 kHz | 343.0 / 36.4 | 320.0 / 90.0 | 51.2 / 5.7 | 19.40 / 19.40 | Δ 0 samples, max 3 LSB, 73.17 dB | — |
| 60 s MP4 remux | 176.8 / 21.1 | 180.0 / 10.0 | 56.2 / 4.6 | 111.77 / 111.76 | Matched | 8.39× |
| Trim MP4 | 79.7 / 6.7 | 70.0 / &lt;10 | 55.9 / 4.6 | 15.08 / 22.46 | Packet payload differs | — |
| Thumbnail at 2 s | 188.8 / 80.0 | 780.0 / 460.0 | 169.9 / 254.9 | 2.16 / 2.04 | Same frame, 44.0 dB | 2.36× |
| Web export 360p | 402.7 / 363.7 | 2640.0 / 2990.0 | 209.6 / 318.2 | 1.74 / 2.71 | 34.13 dB · 0.9473 / 34.61 dB · 0.9399 | — |

## Video encoding

Numbers in job names are CRF settings. Fast pairs x264 ultrafast 30 with bffmpeg 13. Quality columns show PSNR and SSIM against the source. Same CRF does not mean same quality.

| Job | Wall ms | CPU ms | Peak MiB | Output MB | Check or quality | Ratio |
|---|---:|---:|---:|---:|---|---:|
| Video transcode | 354.3 / 332.0 | 2700.0 / 2310.0 | 470.7 / 396.0 | 0.64 / 0.58 | 45.87 dB · 0.9921 / 43.45 dB · 0.9878 | — |
| park H.264 13 | 1343.5 / 1147.4 | 15010.0 / 12020.0 | 425.9 / 363.0 | 26.22 / 29.63 | 42.06 dB · 0.9835 / 42.69 dB · 0.9839 | — |
| park H.264 18 | 1066.3 / 901.3 | 11190.0 / 9290.0 | 414.5 / 320.1 | 14.32 / 17.60 | 37.56 dB · 0.9615 / 38.36 dB · 0.9621 | — |
| park H.264 23 | 874.6 / 772.0 | 8730.0 / 7910.0 | 412.4 / 309.8 | 7.38 / 9.71 | 33.59 dB · 0.9257 / 34.35 dB · 0.9219 | — |
| park H.264 28 | 709.0 / 659.4 | 6750.0 / 6840.0 | 409.6 / 302.4 | 3.48 / 4.76 | 30.04 dB · 0.8715 / 30.70 dB · 0.8565 | — |
| park H.264 fast | 119.6 / 1161.8 | 610.0 / 12240.0 | 161.9 / 363.0 | 5.27 / 29.63 | 28.37 dB · 0.8025 / 42.69 dB · 0.9839 | — |
| park VP9 30 | 713.6 / 412.3 | 2320.0 / 2220.0 | 214.9 / 266.9 | 14.23 / 15.18 | 35.97 dB · 0.9448 / 31.98 dB · 0.8779 | — |
| park AV1 35 | 7085.7 / 296.7 | 85820.0 / 1530.0 | 925.4 / 266.9 | 8.27 / 6.49 | 33.77 dB · 0.9228 / 27.55 dB · 0.7681 | — |
| people H.264 13 | 896.6 / 682.7 | 9510.0 / 7250.0 | 406.7 / 303.6 | 6.88 / 5.36 | 46.17 dB · 0.9874 / 45.89 dB · 0.9860 | — |
| people H.264 18 | 596.8 / 435.9 | 5760.0 / 3340.0 | 408.2 / 298.2 | 2.03 / 1.48 | 43.98 dB · 0.9800 / 43.49 dB · 0.9786 | — |
| people H.264 23 | 409.4 / 321.3 | 3090.0 / 2030.0 | 406.4 / 294.6 | 0.67 / 0.63 | 42.20 dB · 0.9746 / 41.61 dB · 0.9729 | — |
| people H.264 28 | 332.4 / 263.0 | 2440.0 / 1520.0 | 406.1 / 291.0 | 0.34 / 0.33 | 39.93 dB · 0.9656 / 39.48 dB · 0.9644 | — |
| people H.264 fast | 105.9 / 706.5 | 430.0 / 7480.0 | 160.4 / 303.7 | 0.63 / 5.36 | 38.37 dB · 0.9524 / 45.89 dB · 0.9860 | — |
| people VP9 30 | 309.8 / 132.5 | 760.0 / 570.0 | 209.7 / 266.9 | 1.07 / 1.49 | 42.73 dB · 0.9756 / 38.52 dB · 0.9518 | — |
| people AV1 35 | 2511.1 / 105.3 | 25390.0 / 400.0 | 906.8 / 266.9 | 0.44 / 0.89 | 42.50 dB · 0.9758 / 35.43 dB · 0.9254 | — |

## Speech encoding

Speech with identical channels at a requested 128 kb/s, for timing. Actual rates differ, so do not compare the SNR columns. See the equal-bitrate table for quality. SNR covers aligned overlap. Delay and length difference are decoded samples per channel.

| Job | Wall ms | CPU ms | Peak MiB | Output MB | Check or quality | Ratio |
|---|---:|---:|---:|---:|---|---:|
| mp3 128k | 888.7 / 160.5 | 860.0 / 1290.0 | 52.1 / 109.1 | 1.76 / 1.76 | 26.0 dB, 128.0 kb/s, delay 0, length 0 / 48.8 dB, 128.0 kb/s, delay 0, length 0 | — |
| aac 128k | 1604.8 / 159.4 | 1580.0 / 140.0 | 54.0 / 106.8 | 1.79 / 1.59 | 41.9 dB, 130.5 kb/s, delay 1024, length +1792 / 40.4 dB, 115.5 kb/s, delay 1024, length +1792 | — |
| vorbis 128k | 920.4 / 147.4 | 900.0 / 130.0 | 52.5 / 105.8 | 0.95 / 0.80 | 23.4 dB, 68.5 kb/s, delay 0, length 0 / 22.9 dB, 57.7 kb/s, delay 0, length +256 | — |
| opus 128k | 923.4 / 49.5 | 910.0 / 320.0 | 51.8 / 67.6 | 1.77 / 1.78 | 30.8 dB, 128.0 kb/s, delay 0, length 0 / 33.7 dB, 128.4 kb/s, delay 0, length 0 | — |

## H.264 fixed grid only

Reference is x264 default CRF 23. On the fixed 13, 18, 23, 28 grid the nearest tested bffmpeg setting must fall within 0.5 dB PSNR and 0.01 SSIM for quality, or 5% for time or size. Ratios here are bffmpeg divided by FFmpeg. Lower time and size ratios are better. No interpolation.

| Scene | Match on | bffmpeg CRF | Time ratio | Size ratio | Δ PSNR dB |
|---|---|---:|---:|---:|---:|
| park | Quality | No match | — | — | — |
| park | Size | No match | — | — | — |
| park | Time | 18 | 1.03 | 2.38 | 4.77 |
| people | Quality | No match | — | — | — |
| people | Size | No match | — | — | — |
| people | Time | No match | — | — | — |

## Timing spread

Minimum to maximum wall ms across 7 measured runs after one warm-up. No outliers dropped. Small differences may be noise.

| Job | FFmpeg | bffmpeg |
|---|---:|---:|
| CLI startup | 24.8–25.9 | 0.8–1.2 |
| FATE H.264 | 57.4–58.8 | 138.7–140.0 |
| FATE VP9 | 32.9–37.1 | 13.2–15.5 |
| FATE AV1 | 35.4–38.6 | 23.2–25.6 |
| Decode people.mp4 | 76.0–77.8 | 68.6–72.8 |
| Decode park.ivf | 409.9–745.9 | 452.3–455.1 |
| Decode people.ivf | 115.2–118.5 | 208.2–210.5 |
| 25 to 30 fps | 51.3–55.6 | 27.9–30.1 |
| Bicubic 360p | 53.6–722.3 | 54.4–58.2 |
| Speech to FLAC | 348.1–365.6 | 108.8–110.4 |
| FLAC to WAV | 87.9–93.2 | 14.7–15.9 |
| MP3 to WAV | 291.8–308.1 | 163.7–167.7 |
| Speech to 44.1 kHz | 339.5–348.7 | 35.4–36.8 |
| 60 s MP4 remux | 148.7–179.1 | 20.5–24.1 |
| Trim MP4 | 77.9–82.2 | 6.1–7.4 |
| Thumbnail at 2 s | 186.3–192.3 | 79.0–80.6 |
| Web export 360p | 398.4–408.7 | 357.7–369.1 |
| Video transcode | 351.7–378.7 | 326.5–342.5 |
| park H.264 13 | 1318.4–1380.3 | 1122.6–1165.6 |
| park H.264 18 | 1046.2–1100.7 | 881.5–939.2 |
| park H.264 23 | 830.0–909.8 | 729.2–780.4 |
| park H.264 28 | 676.8–716.3 | 628.0–665.9 |
| park H.264 fast | 109.0–124.5 | 1148.5–1173.9 |
| park VP9 30 | 706.2–727.0 | 411.3–422.3 |
| park AV1 35 | 7022.6–7367.6 | 294.9–308.2 |
| people H.264 13 | 890.3–932.5 | 674.1–698.6 |
| people H.264 18 | 595.1–600.5 | 428.2–439.3 |
| people H.264 23 | 381.5–424.1 | 308.8–343.8 |
| people H.264 28 | 315.9–347.0 | 257.3–280.8 |
| people H.264 fast | 102.5–116.2 | 645.4–777.0 |
| people VP9 30 | 296.3–312.6 | 131.3–133.2 |
| people AV1 35 | 2468.4–2683.7 | 103.8–108.0 |
| mp3 128k | 885.2–898.2 | 155.8–169.5 |
| aac 128k | 1588.8–1633.1 | 157.1–161.2 |
| vorbis 128k | 911.4–951.6 | 146.6–150.2 |
| opus 128k | 918.0–929.2 | 48.5–54.4 |

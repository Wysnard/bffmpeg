# Performance on camera footage, speech and FATE samples

Apple M3 Max · Linux ARM64 · 14 available CPUs · ffmpeg version 6.1.1-3ubuntu5 · bffmpeg version 0.2.0 · source b5c2c8c5

Each pair lists **FFmpeg / bffmpeg**. Times include startup and file I/O. Only matched rows show a speed ratio (FFmpeg time divided by bffmpeg time). A thumbnail matches when both tools pick the right frame and the images agree to at least 35 dB PSNR. A ratio above 1 favors bffmpeg. [Method and reproduction](README.md) · [Raw runs, commands and diagnostics](media.json).

## Additional processing time

Difference between long and short median wall times per added second of audio or video frame. FFmpeg internal timing uses its own clock and appears only as a diagnostic. [Samples](processing.json).

| Job | Unit | FFmpeg / bffmpeg | FFmpeg internal, short / long ms |
|---|---|---:|---:|
| FLAC encode | ms/audio second | 2.982 / 1.011 | 35.0 / 331.0 |
| FLAC decode | ms/audio second | 0.581 / 0.127 | 8.0 / 66.0 |
| H.264 decode | ms/frame | 0.257 / 0.566 | 19.0 / 39.0 |

## H.264 quality search

x264 default CRF 23 vs the bffmpeg CRF closest in PSNR found by binary search. A match also requires SSIM within 0.01 and PSNR within 0.5 dB. Sizes and times use the same order as the quality columns. These are objective metrics, not viewer ratings.

| Scene | bffmpeg CRF | Wall ms | MB | PSNR dB | SSIM | Within both limits |
|---|---:|---:|---:|---:|---:|---|
| park | 24 | 989.5 / 2332.3 | 7.38 / 8.49 | 33.59 / 33.58 | 0.9257 / 0.9111 | No |
| people | 21 | 431.2 / 961.8 | 0.67 / 0.85 | 42.20 / 42.36 | 0.9746 / 0.9752 | Yes |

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
| park | x264 default | +14.2% | +38.9% | 30.7–37.6 | 41% |
| park | x264 tune psnr | +18.3% | +15.7% | 30.7–40.1 | 57% |
| people | x264 default | +11.5% | +8.4% | 39.5–44.0 | 48% |
| people | x264 tune psnr | +33% | +10.8% | 39.5–44.5 | 54% |
| park later (held out) | x264 default | +16.8% | +43.4% | 30.5–37.3 | 41% |
| park later (held out) | x264 tune psnr | +19.8% | +16.8% | 30.5–40.1 | 58% |
| people later (held out) | x264 default | +9% | +9.9% | 39.6–44.1 | 48% |
| people later (held out) | x264 tune psnr | +30% | +11.1% | 39.6–44.6 | 53% |

| Scene | Encoder | CRF: MB, PSNR dB, SSIM |
|---|---|---|
| park | x264 default | 18: 14.32, 37.56, 0.9615<br>22: 8.47, 34.34, 0.9339<br>26: 4.76, 31.42, 0.8961<br>30: 2.50, 28.72, 0.8426<br>34: 1.23, 26.31, 0.7720<br>38: 0.58, 24.28, 0.6843 |
| park | x264 tune psnr | 18: 19.23, 40.12, 0.9692<br>22: 12.44, 36.92, 0.9472<br>26: 7.56, 33.94, 0.9158<br>30: 4.23, 31.16, 0.8720<br>34: 2.13, 28.56, 0.8107<br>38: 0.98, 26.26, 0.7349 |
| park | bffmpeg | 8: 45.20, 47.28, 0.9941<br>13: 29.63, 42.69, 0.9839<br>18: 17.60, 38.36, 0.9621<br>23: 9.71, 34.35, 0.9219<br>28: 4.77, 30.70, 0.8565 |
| people | x264 default | 18: 2.03, 43.98, 0.9800<br>22: 0.81, 42.59, 0.9758<br>26: 0.43, 40.89, 0.9699<br>30: 0.27, 38.90, 0.9603<br>34: 0.17, 36.76, 0.9467<br>38: 0.11, 34.51, 0.9269 |
| people | x264 tune psnr | 18: 1.90, 44.53, 0.9805<br>22: 0.93, 43.26, 0.9768<br>26: 0.50, 41.73, 0.9715<br>30: 0.29, 39.88, 0.9631<br>34: 0.18, 37.76, 0.9505<br>38: 0.12, 35.44, 0.9324 |
| people | bffmpeg | 8: 15.04, 48.77, 0.9926<br>13: 5.36, 45.89, 0.9860<br>18: 1.48, 43.49, 0.9786<br>23: 0.63, 41.61, 0.9729<br>28: 0.33, 39.47, 0.9644 |
| park later (held out) | x264 default | 18: 14.02, 37.32, 0.9621<br>22: 8.24, 34.09, 0.9348<br>26: 4.61, 31.18, 0.8980<br>30: 2.41, 28.49, 0.8466<br>34: 1.20, 26.08, 0.7784<br>38: 0.56, 24.00, 0.6906 |
| park later (held out) | x264 tune psnr | 18: 19.45, 40.09, 0.9703<br>22: 12.54, 36.83, 0.9487<br>26: 7.59, 33.83, 0.9177<br>30: 4.24, 31.03, 0.8758<br>34: 2.14, 28.43, 0.8171<br>38: 0.98, 26.11, 0.7424 |
| park later (held out) | bffmpeg | 8: 45.50, 47.16, 0.9942<br>13: 29.63, 42.55, 0.9841<br>18: 17.66, 38.20, 0.9626<br>23: 9.73, 34.14, 0.9225<br>28: 4.75, 30.48, 0.8601 |
| people later (held out) | x264 default | 18: 1.91, 44.13, 0.9803<br>22: 0.73, 42.75, 0.9762<br>26: 0.39, 41.01, 0.9703<br>30: 0.24, 38.99, 0.9606<br>34: 0.16, 36.81, 0.9466<br>38: 0.10, 34.54, 0.9261 |
| people later (held out) | x264 tune psnr | 18: 1.75, 44.65, 0.9808<br>22: 0.84, 43.39, 0.9771<br>26: 0.44, 41.84, 0.9716<br>30: 0.27, 39.97, 0.9633<br>34: 0.17, 37.85, 0.9509<br>38: 0.11, 35.54, 0.9320 |
| people later (held out) | bffmpeg | 8: 14.55, 49.07, 0.9927<br>13: 4.98, 45.90, 0.9861<br>18: 1.29, 43.63, 0.9788<br>23: 0.56, 41.79, 0.9730<br>28: 0.30, 39.57, 0.9642 |

## Startup, processing and workflows

| Job | Wall ms | CPU ms | Peak MiB | Output MB | Check or quality | Ratio |
|---|---:|---:|---:|---:|---|---:|
| CLI startup | 25.9 / 1.0 | 10.0 / &lt;10 | 45.0 / 2.6 | — | Startup only | — |
| FATE H.264 | 57.4 / 137.8 | 120.0 / 130.0 | 74.4 / 6.7 | 45.47 / 45.47 | Matched | 0.42× |
| FATE VP9 | 33.2 / 13.6 | 20.0 / &lt;10 | 53.9 / 10.8 | 1.52 / 1.52 | 0/10 frames differ, rate differs | — |
| FATE AV1 | 35.5 / 25.4 | 30.0 / 20.0 | 52.8 / 10.9 | 0.61 / 0.61 | Matched | 1.40× |
| H.264 · FourPeople | 74.6 / 68.5 | 260.0 / 570.0 | 114.4 / 295.7 | 138.24 / 138.24 | Matched | 1.09× |
| VP9 · Park Joy | 413.2 / 453.3 | 1180.0 / 1670.0 | 83.9 / 200.4 | 138.24 / 138.24 | Matched | 0.91× |
| AV1 · FourPeople | 116.7 / 209.0 | 320.0 / 460.0 | 86.4 / 99.2 | 138.24 / 138.24 | Matched | 0.56× |
| 25 to 30 fps | 52.2 / 29.1 | 60.0 / 20.0 | 60.4 / 5.3 | 165.89 / 165.89 | 40/120 frames differ | — |
| Bicubic 360p | 57.9 / 58.7 | 130.0 / 50.0 | 55.3 / 7.3 | 34.56 / 34.56 | 100/100 frames differ | — |
| Speech to FLAC | 360.9 / 111.2 | 320.0 / 100.0 | 52.5 / 4.8 | 2.49 / 2.41 | Matched | 3.25× |
| FLAC to WAV | 94.8 / 14.8 | 160.0 / 30.0 | 51.1 / 10.6 | 21.12 / 21.12 | Matched | 6.39× |
| MP3 to WAV | 348.1 / 170.2 | 320.0 / 150.0 | 51.3 / 80.8 | 21.12 / 21.12 | 72.9 dB after removing delay 0, length 0, max 1 LSB | — |
| Speech to 44.1 kHz | 349.6 / 39.2 | 330.0 / 90.0 | 51.1 / 5.4 | 19.40 / 19.40 | Δ 0 samples, max 3 LSB, 73.17 dB | — |
| 60 s MP4 remux | 177.2 / 20.8 | 180.0 / 10.0 | 56.1 / 4.4 | 111.77 / 111.76 | Matched | 8.53× |
| Trim MP4 | 82.8 / 7.1 | 70.0 / &lt;10 | 55.8 / 4.4 | 15.08 / 22.46 | Packet payload differs | — |
| Thumbnail at 2 s | 191.9 / 609.5 | 790.0 / 600.0 | 169.8 / 26.0 | 2.16 / 2.04 | Same frame, 44.0 dB | 0.31× |
| Web export 360p | 415.6 / 2097.6 | 2670.0 / 4300.0 | 209.4 / 106.0 | 1.74 / 2.71 | 34.13 dB · 0.9473 / 34.61 dB · 0.9399 | — |

## Video encoding

Numbers in job names are CRF settings. Fast pairs x264 ultrafast 30 with bffmpeg 13. Quality columns show PSNR and SSIM against the source. Same CRF does not mean same quality.

| Job | Wall ms | CPU ms | Peak MiB | Output MB | Check or quality | Ratio |
|---|---:|---:|---:|---:|---|---:|
| Video transcode | 376.8 / 1118.4 | 2860.0 / 3380.0 | 471.0 / 310.5 | 0.64 / 0.58 | 45.87 dB · 0.9921 / 43.45 dB · 0.9878 | — |
| park H.264 13 | 1587.8 / 3775.3 | 17900.0 / 23740.0 | 416.5 / 351.1 | 26.22 / 29.63 | 42.06 dB · 0.9835 / 42.69 dB · 0.9839 | — |
| park H.264 18 | 1134.3 / 2923.2 | 11820.0 / 17530.0 | 414.9 / 326.4 | 14.32 / 17.60 | 37.56 dB · 0.9615 / 38.36 dB · 0.9621 | — |
| park H.264 23 | 941.6 / 2370.9 | 9170.0 / 13980.0 | 414.6 / 301.1 | 7.38 / 9.71 | 33.59 dB · 0.9257 / 34.35 dB · 0.9219 | — |
| park H.264 28 | 829.2 / 2017.2 | 7780.0 / 12470.0 | 409.9 / 295.2 | 3.48 / 4.77 | 30.04 dB · 0.8715 / 30.70 dB · 0.8565 | — |
| park H.264 fast | 121.1 / 3702.9 | 620.0 / 23250.0 | 162.1 / 350.8 | 5.27 / 29.63 | 28.37 dB · 0.8025 / 42.69 dB · 0.9839 | — |
| park VP9 30 | 714.2 / 417.8 | 2310.0 / 2250.0 | 214.2 / 266.9 | 14.23 / 15.18 | 35.97 dB · 0.9448 / 31.98 dB · 0.8779 | — |
| park AV1 35 | 8348.3 / 309.7 | 101590.0 / 1570.0 | 923.2 / 266.9 | 8.27 / 6.49 | 33.77 dB · 0.9228 / 27.55 dB · 0.7681 | — |
| people H.264 13 | 1051.0 / 2219.5 | 11210.0 / 14870.0 | 405.0 / 296.5 | 6.88 / 5.36 | 46.17 dB · 0.9874 / 45.89 dB · 0.9860 | — |
| people H.264 18 | 705.4 / 1330.8 | 6860.0 / 7100.0 | 407.3 / 294.9 | 2.03 / 1.48 | 43.98 dB · 0.9800 / 43.49 dB · 0.9786 | — |
| people H.264 23 | 513.3 / 944.2 | 4090.0 / 3640.0 | 404.0 / 291.9 | 0.67 / 0.63 | 42.20 dB · 0.9746 / 41.61 dB · 0.9729 | — |
| people H.264 28 | 450.2 / 781.1 | 3190.0 / 2850.0 | 407.2 / 287.7 | 0.34 / 0.33 | 39.93 dB · 0.9656 / 39.47 dB · 0.9644 | — |
| people H.264 fast | 112.2 / 2277.7 | 430.0 / 15290.0 | 160.4 / 296.5 | 0.63 / 5.36 | 38.37 dB · 0.9524 / 45.89 dB · 0.9860 | — |
| people VP9 30 | 320.8 / 137.3 | 790.0 / 590.0 | 209.5 / 266.9 | 1.07 / 1.49 | 42.73 dB · 0.9756 / 38.52 dB · 0.9518 | — |
| people AV1 35 | 2872.9 / 113.8 | 29200.0 / 420.0 | 907.6 / 266.9 | 0.44 / 0.89 | 42.50 dB · 0.9758 / 35.43 dB · 0.9254 | — |

## Speech encoding

Speech with identical channels at a requested 128 kb/s, for timing. Actual rates differ, so do not compare the SNR columns. See the equal-bitrate table for quality. SNR covers aligned overlap. Delay and length difference are decoded samples per channel.

| Job | Wall ms | CPU ms | Peak MiB | Output MB | Check or quality | Ratio |
|---|---:|---:|---:|---:|---|---:|
| mp3 128k | 908.7 / 164.0 | 890.0 / 1310.0 | 52.0 / 109.1 | 1.76 / 1.76 | 26.0 dB, 128.0 kb/s, delay 0, length 0 / 48.8 dB, 128.0 kb/s, delay 0, length 0 | — |
| aac 128k | 1618.6 / 162.0 | 1600.0 / 150.0 | 53.9 / 106.6 | 1.79 / 1.59 | 41.9 dB, 130.5 kb/s, delay 1024, length +1792 / 40.4 dB, 115.5 kb/s, delay 1024, length +1792 | — |
| vorbis 128k | 930.3 / 151.3 | 910.0 / 130.0 | 52.4 / 105.7 | 0.95 / 0.80 | 23.4 dB, 68.5 kb/s, delay 0, length 0 / 22.9 dB, 57.7 kb/s, delay 0, length +256 | — |
| opus 128k | 942.8 / 56.9 | 930.0 / 360.0 | 51.8 / 67.5 | 1.77 / 1.78 | 30.8 dB, 128.0 kb/s, delay 0, length 0 / 33.7 dB, 128.4 kb/s, delay 0, length 0 | — |

## H.264 fixed grid only

Reference is x264 default CRF 23. On the fixed 13, 18, 23, 28 grid the nearest tested bffmpeg setting must fall within 0.5 dB PSNR and 0.01 SSIM for quality, or 5% for time or size. Ratios here are bffmpeg divided by FFmpeg. Lower time and size ratios are better. No interpolation.

| Scene | Match on | bffmpeg CRF | Time ratio | Size ratio | Δ PSNR dB |
|---|---|---:|---:|---:|---:|
| park | Quality | No match | — | — | — |
| park | Size | No match | — | — | — |
| park | Time | No match | — | — | — |
| people | Quality | No match | — | — | — |
| people | Size | No match | — | — | — |
| people | Time | No match | — | — | — |

## Timing spread

Minimum to maximum wall ms across 7 measured runs after one warm-up. No outliers dropped. Small differences may be noise.

| Job | FFmpeg | bffmpeg |
|---|---:|---:|
| CLI startup | 25.1–28.3 | 0.8–1.1 |
| FATE H.264 | 56.4–58.3 | 135.8–138.2 |
| FATE VP9 | 32.1–34.5 | 13.2–14.5 |
| FATE AV1 | 34.8–37.5 | 23.9–27.2 |
| Decode people.mp4 | 73.0–77.0 | 67.0–72.1 |
| Decode park.ivf | 409.4–722.1 | 451.0–465.2 |
| Decode people.ivf | 115.5–118.2 | 208.3–210.9 |
| 25 to 30 fps | 51.4–54.4 | 27.0–29.7 |
| Bicubic 360p | 57.2–60.3 | 56.0–472.5 |
| Speech to FLAC | 348.0–366.2 | 110.4–112.5 |
| FLAC to WAV | 93.5–105.7 | 14.1–17.4 |
| MP3 to WAV | 313.6–357.4 | 166.6–175.5 |
| Speech to 44.1 kHz | 339.1–379.4 | 38.0–92.9 |
| 60 s MP4 remux | 176.0–179.4 | 20.6–21.0 |
| Trim MP4 | 80.9–84.2 | 6.7–9.3 |
| Thumbnail at 2 s | 186.8–206.8 | 602.6–634.4 |
| Web export 360p | 400.9–456.8 | 2041.5–2156.2 |
| Video transcode | 368.6–454.8 | 1106.1–1155.3 |
| park H.264 13 | 1453.1–1633.8 | 3719.8–3973.1 |
| park H.264 18 | 1078.4–1364.1 | 2796.8–3284.6 |
| park H.264 23 | 913.8–1222.7 | 2268.4–2685.4 |
| park H.264 28 | 788.0–897.0 | 1981.4–2113.1 |
| park H.264 fast | 115.9–139.2 | 3634.6–4349.1 |
| park VP9 30 | 708.9–728.9 | 417.3–419.9 |
| park AV1 35 | 7963.9–9835.6 | 299.3–325.6 |
| people H.264 13 | 1031.5–1063.2 | 2183.6–2246.8 |
| people H.264 18 | 689.5–849.3 | 1278.3–1495.7 |
| people H.264 23 | 493.5–630.0 | 923.7–1234.7 |
| people H.264 28 | 388.0–565.0 | 739.7–1009.2 |
| people H.264 fast | 107.2–115.0 | 2241.9–2304.4 |
| people VP9 30 | 312.9–326.0 | 135.3–138.8 |
| people AV1 35 | 2858.1–2944.9 | 110.6–117.7 |
| mp3 128k | 904.9–911.4 | 160.7–169.8 |
| aac 128k | 1612.3–1645.8 | 147.3–163.9 |
| vorbis 128k | 925.5–936.1 | 150.2–152.5 |
| opus 128k | 933.2–980.1 | 55.3–60.5 |

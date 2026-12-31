# Media benchmark

See [measurements](MEDIA.md), [main samples](media.json), [duration pairs and H.264 search](processing.json) and the separate [decoder conformance suite](../FATE.md). The older [synthetic microbenchmarks](../BENCHMARKS.md) remain available for regression testing.

## Reproduce

From the repository root on a native ARM64 host with Docker, Node 22+, Git and curl, run

```sh
node scripts/bench-media.mjs
node --test scripts/media.test.mjs
```

The runner downloads about 1.5 GB on first use into the ignored `.tmp/field` directory. It verifies SHA-256 before use. The [manifest](../scripts/bench-media.mjs) pins the input bytes. Docker builds the project with the existing benchmark Dockerfile. Timed runs use the container filesystem with networking disabled. Leave several GB free. The default is seven trials after one warm-up per tool. Set `BENCH_RUNS` to an integer of at least three to change it. The quality run at the end is untimed, so the trial count does not affect it. It writes `quality.json`. Results published before it existed lack that file and the report leaves its tables out. Regenerate the Markdown from saved measurements with `node scripts/media-report.mjs`.

To run the full conformance suite separately, install rsync, fetch the upstream tests with `opensrc path FFmpeg/FFmpeg@n6.1.1`, then run `node scripts/fate-samples.mjs --worktree`. The timing suite uses three upstream samples and never treats them as a substitute for full conformance.

## Corpus and scope

- [Xiph Park Joy and FourPeople](https://media.xiph.org/video/derf/) cover outdoor motion and a mostly stationary group of people. Take the first four seconds at 1280×720, 25 fps, square pixels. FFmpeg prepares the compressed inputs before timing. Park Joy supplies VP9 and the H.264/AAC MP4. FourPeople supplies H.264 and AV1 decode inputs. The long MP4 repeats the short file 15 times, including container timing effects.
- [JFK speech](https://github.com/ggml-org/whisper.cpp/blob/v1.7.6/samples/jfk.wav) is 11 seconds, repeated ten times at 48 kHz with duplicated channels. This tests speech and a highly correlated stereo signal. It cannot establish performance on stereo music or varied podcasts.
- [FFmpeg FATE](https://fate-suite.ffmpeg.org/) supplies the H.264 BA1_FT_C, VP9 sharpness and AV1 motion-vector samples. Small inputs are sensitive to startup.
- The [quality run](../scripts/media-quality.mjs) derives more audio from the same speech file and from formulas: mono, identical channels, wide stereo (the right channel is the left 20 ms later at 0.8 gain) and steady tones with decaying clicks that differ per channel. The wide clip is an artificial delay, not a stereo recording. None of these is music.
- Held-out clips are marked in the tables and must not be used to tune an encoder. They are seconds 5 to 9 of both videos, seconds 7 to 11 of the speech as wide stereo, and a second set of tones. This is a weak check. The clips share cameras, people, speaker and formula with the tuning clips, so they catch overfitting to exact frames and nothing broader. All of the speech was in earlier timed runs, so even that clip was not unseen when the encoders were first written. New sources would be needed for a real test.
- These jobs cover CPU processing on one system. They do not measure hardware acceleration, 4K footage, long-form memory growth, concurrent workloads, power or cold disk performance. Both codecs and the distribution build matter. In particular, the ARM64 SVT-AV1 baseline lacks the x86 assembly path.

## Interpreting the results

The [main runner](../scripts/media-linux.mjs) alternates which executable runs first. Every measured command includes spawning GNU time, process startup, media processing and writing the output. The timer stops before validation. CPU is user plus system time summed across threads, with 10 ms component resolution. Peak RSS is per process. Tables show medians, plus the full wall-time range. No retry selection, significance threshold or aggregate win count is used. Expect host load and filesystem caching to affect results.

The [duration test](../scripts/media-processing.mjs) compares 11 and 110 seconds of speech and 25 and 100 frames of H.264 using direct process timing. Subtract the short median from the long median, then divide by the added input duration or frames. This estimates marginal processing cost including I/O and thread scaling. It is not a direct measurement of codec internals. FFmpeg's own `-benchmark` runs separately. Its timer excludes initialization and cannot be compared directly to whole-process measurements. The quality search also times direct processes without GNU time.

The [validation code](../scripts/media-check.mjs) reads the last outputs using FFmpeg and ffprobe. Decode and filter matches require the same stream layout, frame rate and every frame hash in order. PCM checks cover the full decoded 16-bit signal and length without any alignment. The MP3 decode row is the exception: it removes the decoder delay first, then reports delay, length difference and SNR as separate numbers. It counts as a match only when all three show no difference. A thumbnail matches when, on luma, each image is closest to the expected source frame of all frames, and the two images agree to at least 35 dB PSNR in RGB. An exact hash would fail on legitimate differences in YUV to RGB conversion. MP4 copy compares stream fields, packet payload hashes, PTS, DTS, flags and durations per stream, then checks decoding. It does not certify every container tag or seek operation. A trim can differ because of keyframe choices. Different results do not by themselves imply a broken codec. A failed command stops trials for that tool and the error stays in the raw data.

Alignment scores every delay within ±4096 samples in up to 24 windows spread over the clip, using all channels. Each window weighs the same and silent ones are skipped. SNR then covers the whole overlap. `agree` in the raw data is the share of windows that would have picked the same delay alone. It is low for steady tones and otherwise a warning. Results saved before this change used one window near one second and the left channel, which picked wrong delays on tonal audio.

Lossy rows never count toward an overall speed score. Video uses frame count, PSNR and SSIM against the source with frames aligned by index. The H.264 search targets default libx264 at CRF 23, binary-searches bffmpeg CRF 1–40 for nearest PSNR, then checks SSIM. The fixed grid is independent. Thresholds are descriptive and do not guarantee perceptual equivalence. VP9 uses libvpx realtime CPU 8 and AV1 uses SVT preset 10. Those are single settings. The search and the grid each match a single point against an x264 default that gives up PSNR for looks.

Judge H.264 compression by the rate-distortion table instead. It encodes each scene at five or six CRF values per encoder, so CRF labels never have to line up, and reports BD-rate against x264 default and `-tune psnr`. BD-rate is the average difference in log bitrate between two curves at equal quality, over the quality range both cover. Curves use monotone piecewise cubic interpolation. The SSIM version uses -10·log10(1-SSIM). Check the coverage column before trusting a number.

Judge audio by the equal-bitrate table. bffmpeg encodes at the requested rate, then the FFmpeg encoder's requested rate is searched until its actual payload rate is within 2%. MP3 and Opus use constant bitrate. The native AAC and libvorbis encoders have no constant mode here and use average bitrate. A row says No when no setting came close enough. When bffmpeg falls short of the requested rate, both encoders are compared at the lower actual rate, which hides that shortfall unless you read the rate column. The timed audio rows keep a fixed request of 128 kb/s, so their SNR values are not comparable. SNR cannot establish listening quality. Quality on the tuning clips may not carry over to new material.

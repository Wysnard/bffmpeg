# Media benchmark

See [measurements](MEDIA.md), [main samples](media.json), [duration pairs and H.264 search](processing.json) and the separate [decoder conformance suite](../FATE.md). The older [synthetic microbenchmarks](../BENCHMARKS.md) remain available for regression testing.

## Reproduce

From the repository root on a native ARM64 host with Docker, Node 22+, Git and curl, run

```sh
node scripts/bench-media.mjs
node --test scripts/media.test.mjs
```

The runner downloads about 1.5 GB on first use into the ignored `.tmp/field` directory. It verifies SHA-256 before use. The [manifest](../scripts/bench-media.mjs) pins the input bytes. Docker builds the project with the existing benchmark Dockerfile. Timed runs use the container filesystem with networking disabled. Leave several GB free. The default is seven trials after one warm-up per tool. Set `BENCH_RUNS` to an integer of at least three to change it. Regenerate the Markdown from saved measurements with `node scripts/media-report.mjs`.

To run the full conformance suite separately, install rsync, fetch the upstream tests with `opensrc path FFmpeg/FFmpeg@n6.1.1`, then run `node scripts/fate-samples.mjs --worktree`. The timing suite uses three upstream samples and never treats them as a substitute for full conformance.

## Corpus and scope

- [Xiph Park Joy and FourPeople](https://media.xiph.org/video/derf/) cover outdoor motion and a mostly stationary group of people. Take the first four seconds at 1280×720, 25 fps, square pixels. FFmpeg prepares the compressed inputs before timing. Park Joy supplies VP9 and the H.264/AAC MP4. FourPeople supplies H.264 and AV1 decode inputs. The long MP4 repeats the short file 15 times, including container timing effects.
- [JFK speech](https://github.com/ggml-org/whisper.cpp/blob/v1.7.6/samples/jfk.wav) is 11 seconds, repeated ten times at 48 kHz with duplicated channels. This tests speech and a highly correlated stereo signal. It cannot establish performance on stereo music or varied podcasts.
- [FFmpeg FATE](https://fate-suite.ffmpeg.org/) supplies the H.264 BA1_FT_C, VP9 sharpness and AV1 motion-vector samples. Small inputs are sensitive to startup.
- These jobs cover CPU processing on one system. They do not measure hardware acceleration, 4K footage, long-form memory growth, concurrent workloads, power or cold disk performance. Both codecs and the distribution build matter. In particular, the ARM64 SVT-AV1 baseline lacks the x86 assembly path.

## Interpreting the results

The [main runner](../scripts/media-linux.mjs) alternates which executable runs first. Every measured command includes spawning GNU time, process startup, media processing and writing the output. The timer stops before validation. CPU is user plus system time summed across threads, with 10 ms component resolution. Peak RSS is per process. Tables show medians, plus the full wall-time range. No retry selection, significance threshold or aggregate win count is used. Expect host load and filesystem caching to affect results.

The [duration test](../scripts/media-processing.mjs) compares 11 and 110 seconds of speech and 25 and 100 frames of H.264 using direct process timing. Subtract the short median from the long median, then divide by the added input duration or frames. This estimates marginal processing cost including I/O and thread scaling. It is not a direct measurement of codec internals. FFmpeg's own `-benchmark` runs separately. Its timer excludes initialization and cannot be compared directly to whole-process measurements. The quality search also times direct processes without GNU time.

The [validation code](../scripts/media-check.mjs) reads the last outputs using FFmpeg and ffprobe. Decode and filter matches require the same stream layout, frame rate and every frame hash in order. PCM checks cover the full decoded 16-bit signal and length. MP4 copy compares stream fields, packet payload hashes, PTS, DTS, flags and durations per stream, then checks decoding. It does not certify every container tag or seek operation. A trim can differ because of keyframe choices. Different results do not by themselves imply a broken codec. A failed command stops trials for that tool and the error stays in the raw data.

Lossy rows never count toward an overall speed score. Video uses frame count, PSNR and SSIM against the source with frames aligned by index. The H.264 search targets default libx264 at CRF 23, binary-searches bffmpeg CRF 1–40 for nearest PSNR, then checks SSIM. The fixed grid is independent. Thresholds are descriptive and do not guarantee perceptual equivalence. VP9 uses libvpx realtime CPU 8 and AV1 uses SVT preset 10. Those are single settings. Audio reports full-overlap SNR after estimating delay within ±4096 samples per channel, and reports length differences separately. SNR cannot establish listening quality. Quality on the tuning clips may not carry over to new material.

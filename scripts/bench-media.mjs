// Run from the repository root. Download only fixed, checksum-pinned inputs.
import { execFileSync } from "node:child_process";
import { createReadStream, existsSync, mkdirSync, renameSync, mkdtempSync, rmSync } from "node:fs";
import { resolve } from "node:path";
import { createHash } from "node:crypto";
import { arch, cpus } from "node:os";

const cache = resolve(".tmp/field");
const output = resolve("benchmarks");
const xiph = "https://media.xiph.org/video/derf/y4m/";
const fate = "https://fate-suite.ffmpeg.org/";
const inputs = [
  ["park.y4m", xiph+"park_joy_420_720p50.y4m", "b1e3784a6c74e07d53dd7077737b5a6edcd53e5ea07e4718c9affbe0ec36536f"],
  ["people.y4m", xiph+"FourPeople_1280x720_60.y4m", "c8877dab4220847942eba4ab57ac36b4a0509694d25c42fe67a641ddbfa5cfe8"],
  ["speech.wav", "https://raw.githubusercontent.com/ggml-org/whisper.cpp/v1.7.6/samples/jfk.wav", "59dfb9a4acb36fe2a2affc14bacbee2920ff435cb13cc314a08c13f66ba7860e"],
  ["fate.264", fate+"h264-conformance/BA1_FT_C.264", "1bd3abeea6a5612602556a455cd2c59f235cba23e09a1a5556641296324c0bb7"],
  ["fate.webm", fate+"vp9-test-vectors/vp90-2-01-sharpness-1.webm", "30ae54e9b44b1ad7f77459f4816e762e7e205441ecd4b55a266298d67178d352"],
  ["fate.ivf", fate+"av1-test-vectors/av1-1-b8-05-mv.ivf", "222a9050059b254dab17cfb802ff829c778e3f93af18961a622c8268576c1395"],
];
const runs = Number(process.env.BENCH_RUNS ?? 7);
if (!Number.isSafeInteger(runs) || runs < 3) throw Error("BENCH_RUNS must be an integer >= 3");
const run = (bin, ...args) => execFileSync(bin, args, {stdio:"inherit"});
const read = (bin, ...args) => execFileSync(bin, args, {encoding:"utf8"}).trim();
const platform = read("docker","info","--format","{{.Architecture}}");
if (arch() !== "arm64" || !["aarch64","arm64"].includes(platform)) throw Error("Native ARM64 host and Docker required");
mkdirSync(cache,{recursive:true});
mkdirSync(output,{recursive:true});
for (const [name,url,expected] of inputs) {
  const file = resolve(cache,name);
  const src = existsSync(file) ? file : file+".part";
  if (src !== file) {
    const local = resolve(".tmp/fate-suite",url.slice(fate.length));
    if (url.startsWith(fate) && existsSync(local)) run("cp",local,src);
    else run("curl","-fL","--retry","3","-o",src,url);
  }
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(src)) hash.update(chunk);
  if (hash.digest("hex") !== expected) throw Error("Unexpected SHA256 for "+src);
  if (src !== file) renameSync(src,file);
}
const image = "bffmpeg-bench-arm64";
run("docker","build","-q","--platform","linux/arm64","-f","Dockerfile.bench","-t",image,".");
const meta = {
  runs, inputs, cpu:cpus()[0].model, commit:read("git","rev-parse","HEAD"),
  dirty:!!read("git","status","--porcelain","--","*.blood","package.lock","package.blood","Dockerfile.bench"),
  image:read("docker","image","inspect","--format","{{.Id}}",image)
};
// Publish only complete runs. Preserve partial measurements on interruption.
const stage = mkdtempSync(resolve(".tmp","media-run-"));
console.log("Staging measurements in",stage);
for (const script of ["media-linux.mjs","media-processing.mjs","media-quality.mjs"]) {
  run("docker","run","--rm","--network","none","--platform","linux/arm64",
    "-v",cache+":/media:ro","-v",stage+":/out","-v",resolve("scripts")+":/suite:ro",
    image,"node","/suite/"+script,...(script==="media-linux.mjs"?[JSON.stringify(meta)]:[]));
}
run(process.execPath,"scripts/media-report.mjs",stage);
for(const file of ["media.json","processing.json","quality.json","MEDIA.md"])
  renameSync(resolve(stage,file),resolve(output,file));
rmSync(stage,{recursive:true});

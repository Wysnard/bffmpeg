import { spawnSync } from "node:child_process";
import { copyFileSync, readFileSync, statSync, writeFileSync, rmSync } from "node:fs";
import { availableParallelism, release } from "node:os";
import { verify } from "./media-check.mjs";
import { report } from "./media-report.mjs";

const meta = JSON.parse(process.argv[2]);
const binaries = ["ffmpeg","./bffmpeg"];
function call(bin,args) {
  const r = spawnSync(bin,args,{encoding:"utf8",timeout:180000,killSignal:"SIGKILL",maxBuffer:32<<20});
  if (r.error || r.status !== 0) throw Error(r.error?.message || r.stderr.trim().slice(-350) || r.signal || "exit "+r.status);
  return r;
}
const ff = (...args) => call("ffmpeg",["-nostdin","-v","error","-y",...args]);
Object.assign(meta, { kernel:release(), cores:availableParallelism(), started:new Date().toISOString(),
  versions:binaries.map(bin=>call(bin,["-version"]).stdout.split("\n")[0]),
  hashes:call("sha256sum",["/usr/bin/ffmpeg","./bffmpeg","/suite/media-linux.mjs","/suite/media-check.mjs","/suite/media-math.mjs"]).stdout });
for (const [file] of meta.inputs) copyFileSync("/media/"+file,"src-"+file);
// Extract four seconds at 25 fps, preserving resolution. Keep all timed I/O inside Docker.
for (const scene of ["park","people"]) ff("-i","src-"+scene+".y4m","-vf","fps=25,setsar=1","-frames:v","100",scene+".y4m");
ff("-stream_loop","9","-i","src-speech.wav","-ar","48000","-ac","2","speech.wav");
ff("-i","speech.wav","speech.flac");
ff("-i","speech.wav","-c:a","libmp3lame","-b:a","128k","speech.mp3");
ff("-i","park.y4m","-i","speech.wav","-t","4","-c:v","libx264","-c:a","aac","av.mp4");
ff("-stream_loop","14","-i","av.mp4","-c","copy","long.mp4");
ff("-i","people.y4m","-c:v","libx264","people.mp4");
ff("-i","park.y4m","-c:v","libvpx-vp9","-deadline","realtime","-cpu-used","5","park.ivf");
ff("-i","people.y4m","-c:v","libsvtav1","-preset","10","people.ivf");

const rows=[];
function job(name,kind,input,ext,options="",other=options) {
  const args=[options,other].map((s,i)=>input ?
    ["-v","error","-y","-i",input,...s.split(" ").filter(Boolean),"out"+i+"."+ext] : ["-version"]);
  rows.push({name,kind,input,args});
}
job("CLI startup","startup");
for (const [codec,ext] of [["H.264","264"],["VP9","webm"],["AV1","ivf"]])
  job("FATE "+codec,"pixels","src-fate."+ext,"y4m");
for (const input of ["people.mp4","park.ivf","people.ivf"])
  job("Decode "+input,"pixels",input,"y4m");
job("25 to 30 fps","pixels","park.y4m","y4m","-r 30");
job("Bicubic 360p","pixels","park.y4m","y4m","-vf scale=640:360:flags=bicubic");
job("Speech to FLAC","pcm","speech.wav","flac","-c:a flac");
job("FLAC to WAV","pcm","speech.flac","wav");
job("MP3 to WAV","aligned","speech.mp3","wav");
job("Speech to 44.1 kHz","pcm","speech.wav","wav","-ar 44100");
job("60 s MP4 remux","packets","long.mp4","mp4","-c copy -movflags +faststart","-c copy");
job("Trim MP4","packets","long.mp4","mp4","-ss 8 -t 12 -c copy");
job("Thumbnail at 2 s","thumbnail","av.mp4","png","-ss 2 -frames:v 1");
rows.at(-1).frame=50; // 25 fps
job("Web export 360p","export","av.mp4","mp4","-vf scale=640:360 -c:v libx264 -crf 23 -c:a aac -b:a 128k","-vf scale=640:360 -c:v h264 -crf 23 -c:a aac -b:a 128k");
job("Video transcode","video","people.mp4","h264","-c:v libx264 -crf 23","-c:v h264 -crf 23");
for (const scene of ["park","people"]) {
  for (const q of [13,18,23,28]) job(scene+" H.264 "+q,"video",scene+".y4m","h264","-c:v libx264 -crf "+q,"-c:v h264 -crf "+q);
  job(scene+" H.264 fast","video",scene+".y4m","h264","-c:v libx264 -preset ultrafast -crf 30","-c:v h264 -crf 13");
  job(scene+" VP9 30","video",scene+".y4m","ivf","-c:v libvpx-vp9 -deadline realtime -cpu-used 8 -crf 30 -b:v 0","-c:v vp9 -crf 30");
  job(scene+" AV1 35","video",scene+".y4m","ivf","-c:v libsvtav1 -preset 10 -crf 35","-c:v av1 -crf 35");
}
for (const [ext,codec] of [["mp3","mp3"],["aac","aac"],["ogg","vorbis"],["opus","opus"]])
  job(codec+" 128k","audio","speech.wav",ext,"-c:a "+({mp3:"libmp3lame",vorbis:"libvorbis",opus:"libopus"}[codec]||codec)+(codec==="opus"?" -vbr off":"")+" -b:a 128k","-c:a "+codec+" -b:a 128k");

function measure(row,i) {
  const file=row.args[i].at(-1);
  if (row.input) rmSync(file,{force:true});
  const t=performance.now();
  call("/usr/bin/time",["-o","usage","-f","%U %S %M",binaries[i],...row.args[i]]);
  const ms=+(performance.now()-t).toFixed(2);
  const [user,sys,rss]=readFileSync("usage","utf8").trim().split(" ").map(Number);
  return {ms,cpuMs:Math.round((user+sys)*1000),rssKiB:rss,bytes:row.input?statSync(file).size:0};
}
for (const row of rows) {
  row.samples=[[],[]];
  row.errors=[null,null];
  for (let round=-1;round<meta.runs;round++) {
    for (const i of round%2 ? [1,0] : [0,1]) {
      if (row.errors[i]) continue;
      try {
        const sample=measure(row,i);
        if (round>=0) row.samples[i].push(sample);
      } catch(e) { row.errors[i]=e.message; }
    }
  }
  if (row.input && !row.errors.some(Boolean)) {
    try { row.check=verify(row,call); }
    catch(e) { row.check={error:e.message}; }
  }
  console.log(row.name,JSON.stringify(row.check||row.errors));
  writeFileSync("/out/media-partial.json",JSON.stringify({meta,rows:rows.slice(0,rows.indexOf(row)+1)}));
}
const data={meta,rows};
writeFileSync("/out/media.json",JSON.stringify(data,null,2)+"\n");
writeFileSync("/out/MEDIA.md",report(data));

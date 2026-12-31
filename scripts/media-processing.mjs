// Same-workload duration pairs estimate steady-state cost without subtracting
// a different command's startup time. FFmpeg's own timer is a diagnostic only.
import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { median } from "./media-report.mjs";
import { compareAudio, verify } from "./media-check.mjs";

const {meta}=JSON.parse(readFileSync("/out/media.json"));
const run=(bin,args)=>{
  const r=spawnSync(bin,args,{encoding:"utf8",timeout:120000,killSignal:"SIGKILL"});
  if (r.error || r.status) throw Error(r.error?.message || r.stderr.slice(-300));
  return r;
};
const ff=(...args)=>run("ffmpeg",["-v","error","-y",...args]);
const tools=["ffmpeg","./bffmpeg"];
if (!meta.hashes.startsWith(run("sha256sum",["/usr/bin/ffmpeg","./bffmpeg"]).stdout))
  throw Error("Processing run requires the same binaries as the main suite");
for (const n of [1,10]) {
  ff("-stream_loop",String(n-1),"-i","/media/speech.wav","-ar","48000","-ac","2",n+".wav");
  ff("-i",n+".wav",n+".flac");
}
ff("-i","/media/people.y4m","-vf","fps=25,setsar=1","-frames:v","100","people.mp4");
ff("-i","people.mp4","-frames:v","25","-c","copy","short.mp4");
const results=[];
for (const [label,inputs,ext,units] of [
  ["FLAC encode",["1.wav","10.wav"],"flac",99],
  ["FLAC decode",["1.flac","10.flac"],"wav",99],
  ["H.264 decode",["short.mp4","people.mp4"],"y4m",75],
]) {
  const cases=inputs.map(input=>({input,kind:ext==="y4m"?"pixels":"pcm",
    args:tools.map((_,i)=>["-v","error","-y","-i",input,"result"+i+"."+ext]),times:[[],[]],internal:[]}));
  // Alternate both the first binary and the first input length.
  for(let k=-1;k<meta.runs;k++) {
    for(const j of k%2?[1,0]:[0,1]) {
      const row=cases[j];
      for(const i of (k+j)%2?[1,0]:[0,1]) {
        const start=performance.now();
        run(tools[i],row.args[i]);
        if(k>=0) row.times[i].push(+(performance.now()-start).toFixed(2));
      }
      if(k===-1 || k===meta.runs-1) {
        row.check=verify(row,run);
        if(!row.check.exact) throw Error("Unmatched duration pair: "+label);
      }
    }
  }
  for(const row of cases) for(let k=0;k<meta.runs;k++) {
    const log=run("ffmpeg",["-benchmark","-nostats",...row.args[0].slice(2)]).stderr;
    row.internal.push(Number(log.match(/rtime=([\d.]+)s/)[1])*1000);
  }
  const incremental=tools.map((_,i)=>(median(cases[1].times[i])-median(cases[0].times[i]))/units);
  results.push({label,units,cases,incremental});
  console.log(label,incremental);
}
ff("-i","10.wav","-c:a","libmp3lame","-b:a","128k","test.mp3");
const pcm=tools.map((tool,i)=>{
  run(tool,["-v","error","-y","-i","test.mp3",i+".wav"]);
  const b=execFileSync("ffmpeg",["-v","error","-i",i+".wav","-f","s16le","-"],{maxBuffer:32<<20});
  return new Int16Array(b.buffer,b.byteOffset,b.length/2);
});
const mp3=compareAudio(...pcm,2,true);
console.log("MP3 after alignment",mp3);

// Search the integer bffmpeg CRF scale against a fixed x264 anchor.
// Use PSNR only for the search, then check SSIM independently.
const {rows}=JSON.parse(readFileSync("/out/media.json"));
const tuned=[];
for(const scene of ["park","people"]) {
  const anchor=rows.find(r=>r.name===scene+" H.264 23");
  if(!anchor.check?.video) continue;
  const target=anchor.check.video[0].psnr;
  const input=scene+".y4m";
  ff("-i","/media/"+input,"-vf","fps=25,setsar=1","-frames:v","100",input);
  const candidates=[];
  let lo=1, hi=40;
  const args=q=>["-v","error","-y","-i",input,"-c:v","h264","-crf",String(q),"out1.h264"];
  while(lo<=hi) {
    const q=Math.floor((lo+hi)/2);
    run(tools[1],args(q));
    const log=run("ffmpeg",["-xerror","-i","out1.h264","-i",input,"-lavfi",
      "[0:v]settb=AVTB,setpts=N*40000[x];[1:v]settb=AVTB,setpts=N*40000[y];[x][y]psnr","-f","null","-"]).stderr;
    const psnr=Number(log.match(/average:([\d.]+)/)?.[1]);
    if(!Number.isFinite(psnr)) throw Error("No PSNR for "+scene);
    candidates.push({q,psnr});
    if(psnr>target) lo=q+1;
    else hi=q-1;
  }
  const best=candidates.reduce((a,b)=>Math.abs(a.psnr-target)<Math.abs(b.psnr-target)?a:b);
  const row={name:scene,kind:"video",input,args:[anchor.args[0],args(best.q)],candidates,q:best.q,times:[[],[]]};
  for(let k=-1;k<meta.runs;k++) {
    for(const i of k%2?[1,0]:[0,1]) {
      const t=performance.now();
      run(tools[i],row.args[i]);
      if(k>=0) row.times[i].push(+(performance.now()-t).toFixed(2));
    }
  }
  row.check=verify(row,run);
  row.bytes=row.args.map(a=>Number(run("stat",["-c","%s",a.at(-1)]).stdout));
  tuned.push(row);
  console.log(scene,best,row.check.video,row.bytes);
}
writeFileSync("/out/processing.json",JSON.stringify({results,mp3,tuned},null,2)+"\n");

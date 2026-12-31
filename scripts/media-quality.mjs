// Untimed quality comparison: audio at equal actual bitrate and H.264 rate-distortion curves.
// Usage inside the benchmark container: node media-quality.mjs [REGEX]
// The regex limits the run to matching "clip codec" and "clip h264" names.
import { spawnSync } from "node:child_process";
import { statSync, writeFileSync } from "node:fs";
import { audioKbps, compareAudio, readPcm, videoMetrics } from "./media-check.mjs";
import { bdRate } from "./media-math.mjs";

const only=new RegExp(process.argv[2]||".");
function call(bin,args) {
  const r=spawnSync(bin,args,{encoding:"utf8",timeout:180000,killSignal:"SIGKILL",maxBuffer:32<<20});
  if(r.error || r.status!==0) throw Error(r.error?.message || r.stderr.trim().slice(-350) || r.signal || "exit "+r.status);
  return r;
}
const ff=(...args)=>call("ffmpeg",["-nostdin","-v","error","-y",...args]);

// Every clip comes from the cached inputs or a formula. Held-out clips are for reporting only.
// Do not tune an encoder on them.
const RATE=48000;
const chord=(l,r)=>"aevalsrc='0.2*sin(2*PI*"+l[0]+"*t)+0.15*sin(2*PI*"+l[1]+"*t)+0.4*exp(-60*mod(t,0.5))*sin(2*PI*"+l[2]+
  "*t)|0.2*sin(2*PI*"+r[0]+"*t)+0.1*sin(2*PI*"+r[1]+"*t)+0.4*exp(-60*mod(t+0.25,0.5))*sin(2*PI*"+r[2]+"*t)':s="+RATE;
// Right channel is the left 20 ms later at 0.8 gain, so mid/side coding gains little.
const wide="[0:a]asplit[a][b];[b]adelay=960S:all=1,volume=0.8[c];[a][c]join=inputs=2:channel_layout=stereo[o]";
const speech=(from,to,...rest)=>["-i","/media/speech.wav","-af","atrim="+from+":"+to+",asetpts=PTS-STARTPTS,aresample="+RATE,...rest];
const audioClips=[
  {name:"mono speech",make:speech(0,7,"-ac","1")},
  {name:"identical channels",make:speech(0,7,"-ac","2")},
  {name:"wide stereo",stereo:[0,7]},
  {name:"tones and clicks",make:["-f","lavfi","-i",chord([440,3300,7000],[554,5100,9000]),"-t","7"]},
  {name:"wide stereo, later speech",heldOut:true,stereo:[7,11]},
  {name:"other tones and clicks",heldOut:true,make:["-f","lavfi","-i",chord([311,2489,8200],[415,3951,6100]),"-t","7"]},
];
const audioCodecs=[
  {name:"mp3",ext:"mp3",ff:["-c:a","libmp3lame"],mode:"CBR",rates:[32,40,48,56,64,80,96,112,128,160,192,224,256,320]},
  {name:"aac",ext:"aac",ff:["-c:a","aac"],mode:"ABR"},
  {name:"vorbis",ext:"ogg",ff:["-c:a","libvorbis"],mode:"ABR"},
  {name:"opus",ext:"opus",ff:["-c:a","libopus","-vbr","off"],mode:"CBR"},
];
const TOLERANCE=0.02;

// bffmpeg encodes at the requested rate first. FFmpeg then has to hit the rate that produced,
// because its rate control covers a wider range.
function audioRow(clip,codec,requested) {
  const input="clip.wav", source=readPcm(input);
  const channels=clip.channels, seconds=source.length/channels/RATE;
  const row={clip:clip.name,heldOut:!!clip.heldOut,codec:codec.name,mode:codec.mode,requested};
  const score=file=>({kbps:audioKbps(file,seconds,call),...compareAudio(source,readPcm(file),channels,true)});
  const other="bff."+codec.ext, file="ff."+codec.ext;
  call("./bffmpeg",["-v","error","-y","-i",input,"-c:a",codec.name,"-b:a",requested+"k",other]);
  row.bffmpeg=score(other);
  const target=row.bffmpeg.kbps;
  const encode=k=>{ ff("-i",input,...codec.ff,"-b:a",Math.round(k*1000),file); return audioKbps(file,seconds,call); };
  let best;
  const attempt=k=>{
    try {
      const got=encode(k);
      if(!best || Math.abs(got-target)<Math.abs(best.got-target)) best={k,got};
      return got;
    } catch(e) { row.note=e.message.slice(-120); }
  };
  if(codec.rates) attempt(codec.rates.reduce((a,b)=>Math.abs(a-target)<Math.abs(b-target)?a:b));
  else {
    let lo=6,hi=512,k=target;
    for(let n=0;n<10;n++) {
      const got=attempt(k);
      if(got!==undefined && Math.abs(got/target-1)<=TOLERANCE/4) break;
      if(got===undefined?k>target:got>target) hi=k; else lo=k;
      // Scale by the miss while that stays inside the bracket, otherwise bisect.
      const guess=got?k*target/got:NaN;
      k=guess>lo && guess<hi?guess:(lo+hi)/2;
    }
  }
  if(!best) throw Error("FFmpeg could not encode "+codec.name+": "+row.note);
  encode(best.k);
  row.ffmpegRequested=+best.k.toFixed(1);
  row.ffmpeg=score(file);
  row.equalRate=Math.abs(row.ffmpeg.kbps/target-1)<=TOLERANCE;
  return row;
}

const audio=[];
for(const clip of audioClips) {
  const codecs=audioCodecs.filter(c=>only.test(clip.name+" "+c.name));
  if(!codecs.length) continue;
  if(clip.stereo) {
    ff(...speech(...clip.stereo,"-ac","1","part.wav"));
    ff("-i","part.wav","-filter_complex",wide,"-map","[o]","-t",String(clip.stereo[1]-clip.stereo[0]),"clip.wav");
  } else ff(...clip.make,"clip.wav");
  clip.channels=clip.name.startsWith("mono")?1:2;
  for(const codec of codecs) for(const requested of [64,128,192]) {
    let row;
    try { row=audioRow(clip,codec,requested); }
    catch(e) { row={clip:clip.name,heldOut:!!clip.heldOut,codec:codec.name,mode:codec.mode,requested,error:e.message.slice(-300)}; }
    audio.push(row);
    console.log(clip.name,codec.name,requested,row.error||[row.ffmpeg,row.bffmpeg].map(x=>x.kbps+"kb/s "+x.snr+"dB d"+x.delay+" n"+x.delta).join(" | "));
  }
}

const sweeps=[
  {name:"x264 default",bin:"ffmpeg",args:["-c:v","libx264"],crf:[18,22,26,30,34,38]},
  {name:"x264 tune psnr",bin:"ffmpeg",args:["-c:v","libx264","-tune","psnr"],crf:[18,22,26,30,34,38]},
  {name:"bffmpeg",bin:"./bffmpeg",args:["-c:v","h264"],crf:[8,13,18,23,28]},
];
const video=[];
for(const [scene,from,heldOut] of [["park",0,false],["people",0,false],["park",5,true],["people",5,true]]) {
  const name=scene+(heldOut?" later":"");
  if(!only.test(name+" h264")) continue;
  const input="scene.y4m";
  ff("-ss",String(from),"-i","/media/"+scene+".y4m","-vf","fps=25,setsar=1","-frames:v","100",input);
  const row={scene:name,heldOut,from,curves:[],bd:[]};
  video.push(row);
  try {
    for(const s of sweeps) row.curves.push({name:s.name,points:s.crf.map(crf=>{
      call(s.bin,["-v","error","-y","-i",input,...s.args,"-crf",String(crf),"rd.h264"]);
      const point={crf,bytes:statSync("rd.h264").size,...videoMetrics("rd.h264",input,call)};
      console.log(name,s.name,JSON.stringify(point));
      return point;
    })});
    // SSIM saturates near 1, so its curve uses decibels.
    const curve=(points,key)=>points.map(p=>({rate:p.bytes,quality:key==="psnr"?p.psnr:-10*Math.log10(1-p.ssim)}));
    const [,,own]=row.curves;
    for(const ref of row.curves.slice(0,2)) row.bd.push({against:ref.name,
      ...Object.fromEntries(["psnr","ssim"].map(key=>[key,bdRate(curve(ref.points,key),curve(own.points,key))]))});
    console.log(name,JSON.stringify(row.bd));
  } catch(e) { row.error=e.message.slice(-300); console.log(name,row.error); }
}
writeFileSync("/out/quality.json",JSON.stringify({audio,video},null,1)+"\n");

import { execFileSync } from "node:child_process";
import { isDeepStrictEqual as equal } from "node:util";
import { alignAudio } from "./media-math.mjs";

// Delay, length difference and SNR are separate findings. SNR covers the whole overlap after
// removing the delay. A length difference is never hidden by alignment.
export function compareAudio(a,b,channels,align) {
  if (!a.length || !b.length || a.length%channels || b.length%channels) throw Error("Invalid sample count");
  const found=align?alignAudio(a,b,channels):{delay:0};
  const delay=found.delay*channels;
  const signal=Array(channels).fill(0),noise=Array(channels).fill(0);
  let max=0;
  const start=Math.max(0,-delay),end=Math.min(a.length,b.length-delay);
  for(let j=start;j<end;j++) {
    const diff=Math.abs(a[j]-b[j+delay]);
    max=Math.max(max,diff);
    signal[j%channels]+=a[j]**2;
    noise[j%channels]+=diff**2;
  }
  const db=(s,n)=>n?+(10*Math.log10(s/n)).toFixed(2):"inf";
  const sum=v=>v.reduce((x,y)=>x+y);
  return {frames:b.length/channels,delta:(b.length-a.length)/channels,...found,
    max,snr:db(sum(signal),sum(noise)),channelSnr:signal.map((s,c)=>db(s,noise[c]))};
}
// Payload kb/s of the first audio stream over the source duration. Container overhead is left out.
export function audioKbps(file,seconds,call) {
  const {packets}=JSON.parse(call("ffprobe",["-v","error","-select_streams","a:0","-show_entries","packet=size","-of","json",file]).stdout);
  return +(packets.reduce((n,p)=>n+ +p.size,0)*8/seconds/1000).toFixed(1);
}
export function readPcm(file) {
  const b=execFileSync("ffmpeg",["-v","error","-xerror","-i",file,"-map","0:a:0","-f","s16le","-"],{maxBuffer:128<<20,timeout:120000});
  return new Int16Array(b.buffer.slice(b.byteOffset,b.byteOffset+b.length));
}
// Score by index. Raw H.264 streams may not carry presentation timestamps.
export function videoMetrics(file,input,call,scale="") {
  const metrics={};
  for(const metric of ["psnr","ssim"]) {
    const filter="[0:v]settb=AVTB,setpts=N*40000[x];[1:v]"+scale+"settb=AVTB,setpts=N*40000[y];[x][y]"+metric;
    const log=call("ffmpeg",["-hide_banner","-xerror","-i",file,"-i",input,"-lavfi",filter,"-an","-f","null","-"]).stderr;
    const v=log.match(metric==="psnr"?/average:([\d.]+|inf)/:/All:([\d.]+)/)?.[1];
    if(!v) throw Error("Missing "+metric);
    metrics[metric]=v==="inf"?v:+v;
  }
  return metrics;
}
// Thumbnails from the right frame may differ in YUV to RGB conversion. This is the least PSNR
// between the two images that still counts as a match. FFmpeg's default and accurate conversions of
// one frame agree to 36 dB on Park Joy. Neighboring frames reach 29 dB on FourPeople.
export const THUMBNAIL_DB=35;
const psnrLog=log=>[...log.matchAll(/psnr_avg:([\d.]+|inf)/g)].map(m=>m[1]==="inf"?Infinity:+m[1]);
function verifyThumbnail(row,files,call) {
  // Compare each image with every source frame, on luma so that chroma handling cannot matter.
  const frames=files.map(file=>{
    const db=psnrLog(call("ffmpeg",["-v","error","-loop","1","-i",file,"-i",row.input,"-lavfi",
      "[0:v]format=gray,settb=AVTB,setpts=N*40000[x];[1:v]format=gray,settb=AVTB,setpts=N*40000[y];[x][y]psnr=shortest=1:stats_file=-",
      "-an","-f","null","-"]).stdout);
    if(!db.length) throw Error("No source frames to compare");
    return db.indexOf(Math.max(...db));
  });
  const [db]=psnrLog(call("ffmpeg",["-v","error","-i",files[0],"-i",files[1],"-lavfi",
    "[0:v]format=gbrp[x];[1:v]format=gbrp[y];[x][y]psnr=stats_file=-","-f","null","-"]).stdout);
  if(db===undefined) throw Error("Missing psnr");
  return {matched:frames.every(f=>f===row.frame) && db>=THUMBNAIL_DB,frames,expected:row.frame,psnr:Number.isFinite(db)?db:"inf"};
}
export function verify(row,call) {
  const files=row.args.map(a=>a.at(-1));
  const probe=(file,...args)=>JSON.parse(call("ffprobe",["-v","error",...args,"-of","json",file]).stdout);
  const info=file=>probe(file,"-count_frames","-show_entries",
    "stream=codec_name,codec_type,width,height,pix_fmt,nb_read_frames,sample_rate,channels,avg_frame_rate,duration,start_time").streams;
  const streams=files.map(f=>info(f));
  if (!streams[0].length || streams.some(ss=>ss.some(s=>!(+s.nb_read_frames>0)))) throw Error("Empty stream");
  const layout=ss=>ss.map(s=>[s.codec_type,s.codec_name,s.width,s.height,s.pix_fmt,s.sample_rate,s.channels]);
  if (!equal(...streams.map(layout))) return {error:"Different stream format",streams};
  const decode=(file,...opts)=>call("ffmpeg",["-v","error","-xerror","-i",file,...opts]).stdout;
  if(row.kind==="packets") {
    const packets=files.map(f=>probe(f,"-show_packets","-show_data_hash","sha256","-show_entries",
      "packet=stream_index,pts_time,dts_time,duration_time,data_hash,flags").packets);
    const byStream=(p,i)=>p.filter(x=>x.stream_index===i);
    for(const f of files) decode(f,"-f","null","-");
    const same=streams[0].every((_,i)=>equal(...packets.map(p=>byStream(p,i))));
    const payload=streams[0].every((_,i)=>equal(...packets.map(p=>byStream(p,i).map(x=>x.data_hash))));
    return {exact:same && equal(...streams),payload,streams};
  }
  if(["pcm","aligned","audio"].includes(row.kind)) {
    const ch=streams[0][0].channels;
    if(row.kind!=="audio") {
      const diff=compareAudio(...files.map(readPcm),ch,row.kind==="aligned");
      return {exact:!diff.delta && !diff.delay && !diff.max,diff};
    }
    const source=readPcm(row.input);
    if(ch!==2 || streams[0][0].sample_rate!=="48000") throw Error("Expected 48 kHz stereo");
    const audio=files.map(f=>({...compareAudio(source,readPcm(f),ch,true),kbps:audioKbps(f,source.length/ch/48000,call)}));
    return {audio,referenceFrames:source.length/ch};
  }
  if(row.kind==="thumbnail") return verifyThumbnail(row,files,call);
  const videos=streams.map(ss=>ss.find(s=>s.codec_type==="video"));
  if(!videos[0] || videos[0].nb_read_frames!==videos[1].nb_read_frames)
    return {error:"Different frame count",streams};
  if(row.kind==="pixels") {
    const hashes=files.map(f=>decode(f,"-fps_mode","passthrough","-f","framemd5","-").split("\n")
      .filter(s=>s && !s.startsWith("#")).map(s=>s.split(",").at(-1)));
    const different=hashes[0].filter((h,i)=>h!==hashes[1][i]).length;
    const rate=videos[0].avg_frame_rate===videos[1].avg_frame_rate;
    return {exact:rate && !different && hashes[0].length===hashes[1].length,rate,different,frames:hashes[0].length};
  }
  const ref=info(row.input).find(s=>s.codec_type==="video");
  if(ref.nb_read_frames!==videos[0].nb_read_frames) return {error:"Missing source frames",streams};
  if(row.kind==="export") {
    for(const f of files) decode(f,"-f","null","-");
    if(streams.some(ss=>!ss.some(s=>s.codec_type==="audio" && Math.abs(+s.duration-4)<0.1)))
      return {error:"Missing or short audio",streams};
  }
  const video=files.map(f=>videoMetrics(f,row.input,call,row.kind==="export"?"scale=640:360,":""));
  return {video,streams};
}

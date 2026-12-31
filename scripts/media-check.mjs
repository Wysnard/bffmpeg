import { execFileSync } from "node:child_process";
import { isDeepStrictEqual as equal } from "node:util";

export function compareAudio(a,b,channels,align) {
  // Compare the entire overlap after estimating encoder priming on a short window.
  // Length differences are retained separately and never count as exact.
  const length=Math.min(a.length,b.length);
  if (!length || length%channels) throw Error("Invalid sample count");
  let delay=0, best=Infinity;
  if (align) {
    for(let d=-4096*channels;d<=4096*channels;d+=channels) {
      let error=0;
      for(let j=48000*channels;j<56000*channels;j+=channels*4) error+=(a[j]-b[j+d])**2;
      if(error<best) { best=error; delay=d; }
    }
  }
  let signal=0,noise=0,max=0;
  const start=Math.max(0,-delay),end=Math.min(a.length,b.length-delay);
  for(let j=start;j<end;j++) {
    const diff=Math.abs(a[j]-b[j+delay]);
    max=Math.max(max,diff);
    signal+=a[j]**2;
    noise+=diff**2;
  }
  return {frames:b.length/channels,delta:(b.length-a.length)/channels,delay:delay/channels,
    max, snr:noise?+(10*Math.log10(signal/noise)).toFixed(2):"inf"};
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
  function pcm(file) {
    const b=execFileSync("ffmpeg",["-v","error","-xerror","-i",file,"-map","0:a:0","-f","s16le","-"],{maxBuffer:128<<20,timeout:120000});
    return new Int16Array(b.buffer,b.byteOffset,b.length/2);
  }
  if(row.kind==="pcm" || row.kind==="audio") {
    const ch=streams[0][0].channels;
    if(row.kind==="pcm") {
      const diff=compareAudio(...files.map(pcm),ch,false);
      return {exact:!diff.delta && !diff.max,diff};
    }
    const source=pcm(row.input);
    if(ch!==2 || streams[0][0].sample_rate!=="48000") throw Error("Expected 48 kHz stereo");
    const audio=files.map(f=>compareAudio(source,pcm(f),ch,true));
    return {audio,referenceFrames:source.length/ch};
  }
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
  // Score by index. Raw H.264 streams may not carry presentation timestamps.
  const video=files.map(file=>{
    const scale=row.kind==="export"?"scale=640:360,":"";
    const metrics={};
    for(const metric of ["psnr","ssim"]) {
      const filter="[0:v]settb=AVTB,setpts=N*40000[x];[1:v]"+scale+"settb=AVTB,setpts=N*40000[y];[x][y]"+metric;
      const log=call("ffmpeg",["-hide_banner","-xerror","-i",file,"-i",row.input,"-lavfi",filter,"-an","-f","null","-"]).stderr;
      const v=log.match(metric==="psnr"?/average:([\d.]+|inf)/:/All:([\d.]+)/)?.[1];
      if(!v) throw Error("Missing "+metric);
      metrics[metric]=v==="inf"?v:+v;
    }
    return metrics;
  });
  return {video,streams};
}

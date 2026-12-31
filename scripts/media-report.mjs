import { existsSync,readFileSync,writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { THUMBNAIL_DB } from "./media-check.mjs";

export function median(values) {
  const v=[...values].sort((a,b)=>a-b);
  return (v[Math.floor(v.length/2)]+v[Math.floor((v.length-1)/2)])/2;
}
const fmt=(x,n=1)=>Number.isFinite(x)?x.toFixed(n):"—";
const stat=(r,i,key="ms")=>r.errors[i]?NaN:median(r.samples[i].map(s=>s[key]));
const pair=(r,key,scale=1)=>[0,1].map(i=>{
  const n=stat(r,i,key)/scale;
  if (key==="cpuMs" && n===0) return "&lt;10";
  return fmt(n,key==="bytes"?2:1);
}).join(" / ");
function validation(r) {
  const c=r.check;
  if(r.errors.some(Boolean)) return r.errors.map((e,i)=>e?(i?"bffmpeg":"FFmpeg")+" failed":"").filter(Boolean).join(", ");
  if(!c) return "Startup only";
  if(c.error) return c.error.replaceAll("|","/").replaceAll("\n"," ").slice(0,100);
  if(c.video) return c.video.map(v=>fmt(v.psnr,2)+" dB · "+fmt(v.ssim,4)).join(" / ");
  // Runs saved before actual bitrates were recorded have no kbps.
  if(c.audio) return c.audio.map(a=>[db(a.snr),...(a.kbps?[fmt(a.kbps)+" kb/s"]:[]),"delay "+a.delay,"length "+signed(a.delta)].join(", ")).join(" / ");
  if(c.exact) return "Matched";
  if(c.expected!==undefined) return (c.matched?"Same frame, ":c.frames.every(f=>f===c.expected)?"Right frame, too different, ":"Wrong frame ("+c.frames.join(" / ")+", expected "+c.expected+"), ")+db(c.psnr);
  if(c.diff?.windows!==undefined) return db(c.diff.snr)+" after removing delay "+c.diff.delay+", length "+signed(c.diff.delta)+", max "+c.diff.max+" LSB";
  if(c.diff) return "Δ "+c.diff.delta+" samples, max "+c.diff.max+" LSB, "+c.diff.snr+" dB";
  if(c.frames) return c.different+"/"+c.frames+" frames differ"+(c.rate?"":", rate differs");
  return c.payload?"Payload matches, timing or metadata differs":"Packet payload differs";
}
const signed=n=>(n>0?"+":"")+n;
const db=x=>x==="inf"?"identical":fmt(x,1)+" dB";
// Audio at equal bitrate and H.264 rate-distortion curves from media-quality.mjs.
export function qualityReport({audio,video}) {
  const held=x=>x.heldOut?" (held out)":"";
  const lines=["## Audio at equal actual bitrate","",
    "bffmpeg encodes at the requested rate, then the FFmpeg encoder is set to match the rate that came out. Rates count codec payload over the source duration. SNR covers the overlap after removing the delay, over all channels. Delay and length difference are decoded samples per channel. SNR is not a listening test and penalizes encoders that shape noise by ear. Columns with two values list FFmpeg / bffmpeg.","",
    "| Clip | Codec | FFmpeg mode | Requested | Actual kb/s | SNR dB | Worst channel dB | Delay | Length | Equal rate |","|---|---|---|---:|---:|---:|---:|---:|---:|---|"];
  for(const r of audio) {
    const head=[r.clip+held(r),r.codec,r.mode,r.requested];
    if(r.error) { lines.push("| "+[...head,"—","—","—","—","—","Failed"].join(" | ")+" |"); continue; }
    const two=f=>[r.ffmpeg,r.bffmpeg].map(f).join(" / ");
    const num=x=>x==="inf"?"inf":fmt(x);
    const worst=x=>num(x.channelSnr.reduce((a,b)=>(b==="inf"?Infinity:b)<(a==="inf"?Infinity:a)?b:a));
    lines.push("| "+[...head,two(x=>fmt(x.kbps)),two(x=>num(x.snr)),two(worst),two(x=>x.delay),two(x=>signed(x.delta)),r.equalRate?"Yes":"No"].join(" | ")+" |");
  }
  lines.push("","## H.264 rate-distortion","",
    "BD-rate is the average bitrate difference of bffmpeg against x264 (medium preset) at equal quality, over the quality range both curves cover. Positive means bffmpeg needs more bits. Default x264 trades PSNR for looks, so tune psnr is the stricter and fairer PSNR reference. Coverage is the share of the bffmpeg curve compared, for PSNR.","",
    "| Scene | Against | BD-rate, PSNR | BD-rate, SSIM | PSNR range dB | Coverage |","|---|---|---:|---:|---:|---:|");
  const pct=b=>b.rate===null?"No overlap":signed(+b.rate.toFixed(1))+"%";
  for(const v of video) {
    if(v.error) { lines.push("| "+v.scene+held(v)+" | Failed | — | — | — | — |"); continue; }
    for(const b of v.bd) lines.push("| "+[v.scene+held(v),b.against,pct(b.psnr),pct(b.ssim),
      b.psnr.rate===null?"—":fmt(b.psnr.lo)+"–"+fmt(b.psnr.hi),fmt(b.psnr.covered*100,0)+"%"].join(" | ")+" |");
  }
  lines.push("","| Scene | Encoder | CRF: MB, PSNR dB, SSIM |","|---|---|---|");
  for(const v of video) for(const c of v.curves) lines.push("| "+v.scene+held(v)+" | "+c.name+" | "+
    c.points.map(p=>p.crf+": "+fmt(p.bytes/1e6,2)+", "+fmt(p.psnr,2)+", "+fmt(p.ssim,4)).join("<br>")+" |");
  return [...lines,""];
}
export function matches(rows) {
  const lines=[];
  for(const scene of ["park","people"]) {
    const group=rows.filter(r=>r.name.startsWith(scene+" H.264") && r.check?.video);
    const ref=group.find(r=>r.name.endsWith(" 23"));
    if(!ref) continue;
    const points=group.filter(r=>!r.name.endsWith(" fast"));
    for(const mode of ["Quality","Size","Time"]) {
      const delta=r=>mode==="Quality"?Math.abs(r.check.video[1].psnr-ref.check.video[0].psnr):
        Math.abs(stat(r,1,mode==="Size"?"bytes":"ms")/stat(ref,0,mode==="Size"?"bytes":"ms")-1);
      const closest=points.filter(r=>mode!=="Quality" || Math.abs(r.check.video[1].ssim-ref.check.video[0].ssim)<=0.01)
        .sort((a,b)=>delta(a)-delta(b))[0];
      const hit=closest && delta(closest)<=(mode==="Quality"?0.5:0.05);
      lines.push([scene,mode,hit?closest.name.split(" ").at(-1):"No match",
        ...(hit?[fmt(stat(closest,1)/stat(ref,0),2),fmt(stat(closest,1,"bytes")/stat(ref,0,"bytes"),2),
          fmt(closest.check.video[1].psnr-ref.check.video[0].psnr,2)]:["—","—","—"])]);
    }
  }
  return lines;
}
export function report({meta,rows},processing,quality) {
  const lines=["# Performance on camera footage, speech and FATE samples","",
    meta.cpu+" · Linux ARM64 · "+meta.cores+" available CPUs · "+meta.versions[0].split(" Copyright")[0]+" · "+meta.versions[1].split(" (")[0]+" · source "+meta.commit.slice(0,8)+(meta.dirty?" (modified)":""),
    "","Each pair lists **FFmpeg / bffmpeg**. Times include startup and file I/O. Only matched rows show a speed ratio (FFmpeg time divided by bffmpeg time)."+(rows.some(r=>r.kind==="thumbnail")?" A thumbnail matches when both tools pick the right frame and the images agree to at least "+THUMBNAIL_DB+" dB PSNR.":"")+" A ratio above 1 favors bffmpeg. [Method and reproduction](README.md) · [Raw runs, commands and diagnostics](media.json).",""];
  if(processing) {
    lines.push("## Additional processing time","",
      "Difference between long and short median wall times per added second of audio or video frame. FFmpeg internal timing uses its own clock and appears only as a diagnostic. [Samples](processing.json).","",
      "| Job | Unit | FFmpeg / bffmpeg | FFmpeg internal, short / long ms |","|---|---|---:|---:|");
    for(const r of processing.results) lines.push("| "+r.label+" | "+(r.units===75?"ms/frame":"ms/audio second")+" | "+
      r.incremental.map(x=>fmt(x,3)).join(" / ")+" | "+r.cases.map(x=>fmt(median(x.internal))).join(" / ")+" |");
    lines.push("","## H.264 quality search","",
      "x264 default CRF 23 vs the bffmpeg CRF closest in PSNR found by binary search. A match also requires SSIM within 0.01 and PSNR within 0.5 dB. Sizes and times use the same order as the quality columns. These are objective metrics, not viewer ratings.","",
      "| Scene | bffmpeg CRF | Wall ms | MB | PSNR dB | SSIM | Within both limits |","|---|---:|---:|---:|---:|---:|---|");
    for(const r of processing.tuned) {
      if(!r.check.video) { lines.push("| "+r.name+" | "+r.q+" | — | — | — | — | Check failed |"); continue; }
      const [a,b]=r.check.video;
      const match=Math.abs(a.ssim-b.ssim)<=0.01 && Math.abs(a.psnr-b.psnr)<=0.5;
      lines.push("| "+[r.name,r.q,r.times.map(t=>fmt(median(t))).join(" / "),r.bytes.map(n=>fmt(n/1e6,2)).join(" / "),
        r.check.video.map(v=>fmt(v.psnr,2)).join(" / "),r.check.video.map(v=>fmt(v.ssim,4)).join(" / "),match?"Yes":"No"].join(" | ")+" |");
    }
    const a=processing.mp3;
    lines.push("","The MP3 decode differs in length by "+a.delta+" samples per channel. After compensating for "+a.delay+
      " samples of delay, the overlapping signal measures "+a.snr+" dB SNR against FFmpeg. "+(rows.some(r=>r.kind==="aligned")?"It is not an exact match, so it has no speed ratio.":"The unaligned result below remains excluded from speed ratios."),"");
  }
  if(quality) lines.push(...qualityReport(quality));
  for (const [title,kinds] of [["Startup, processing and workflows",["startup","pixels","pcm","aligned","thumbnail","packets","export"]],["Video encoding",["video"]],["Speech encoding",["audio"]]]) {
    lines.push("## "+title,"");
    if(kinds.includes("video")) lines.push("Numbers in job names are CRF settings. Fast pairs x264 ultrafast 30 with bffmpeg 13. Quality columns show PSNR and SSIM against the source. Same CRF does not mean same quality.","");
    if(kinds.includes("audio")) lines.push("Speech with identical channels at a requested 128 kb/s, for timing. Actual rates differ, so do not compare the SNR columns. "+(quality?"See the equal-bitrate table for quality. ":"")+"SNR covers aligned overlap. Delay and length difference are decoded samples per channel.","");
    lines.push("| Job | Wall ms | CPU ms | Peak MiB | Output MB | Check or quality | Ratio |","|---|---:|---:|---:|---:|---|---:|");
    for(const r of rows.filter(r=>kinds.includes(r.kind))) {
      const ratio=r.check?.exact||r.check?.matched?fmt(stat(r,0)/stat(r,1),2)+"×":"—";
      lines.push("| "+[({"Decode people.mp4":"H.264 · FourPeople","Decode park.ivf":"VP9 · Park Joy","Decode people.ivf":"AV1 · FourPeople"}[r.name]||r.name),pair(r,"ms"),pair(r,"cpuMs"),pair(r,"rssKiB",1024),r.input?pair(r,"bytes",1e6):"—",validation(r),ratio].join(" | ")+" |");
    }
    lines.push("");
  }
  lines.push("## H.264 fixed grid only","",
    "Reference is x264 default CRF 23. On the fixed 13, 18, 23, 28 grid the nearest tested bffmpeg setting must fall within 0.5 dB PSNR and 0.01 SSIM for quality, or 5% for time or size. Ratios here are bffmpeg divided by FFmpeg. Lower time and size ratios are better. No interpolation.","",
    "| Scene | Match on | bffmpeg CRF | Time ratio | Size ratio | Δ PSNR dB |","|---|---|---:|---:|---:|---:|",
    ...matches(rows).map(c=>"| "+c.join(" | ")+" |"),"","## Timing spread","",
    "Minimum to maximum wall ms across "+meta.runs+" measured runs after one warm-up. No outliers dropped. Small differences may be noise.","",
    "| Job | FFmpeg | bffmpeg |","|---|---:|---:|");
  for(const r of rows) lines.push("| "+r.name+" | "+r.samples.map(s=>s.length?fmt(Math.min(...s.map(x=>x.ms)))+"–"+fmt(Math.max(...s.map(x=>x.ms))):"—").join(" | ")+" |");
  return lines.join("\n")+"\n";
}
if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  const dir=process.argv[2]||"benchmarks";
  const load=name=>JSON.parse(readFileSync(resolve(dir,name)));
  // Results published before the quality run existed have no quality.json.
  const quality=existsSync(resolve(dir,"quality.json"))?load("quality.json"):undefined;
  writeFileSync(resolve(dir,"MEDIA.md"),report(load("media.json"),load("processing.json"),quality));
}

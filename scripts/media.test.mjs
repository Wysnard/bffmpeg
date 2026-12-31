import test from "node:test";
import assert from "node:assert/strict";
import { existsSync,readFileSync } from "node:fs";
import { compareAudio,verify } from "./media-check.mjs";
import { alignAudio,bdRate } from "./media-math.mjs";
import { median,matches,qualityReport } from "./media-report.mjs";

test("timing medians retain ties and handle even sample counts",()=>{
  assert.equal(median([3,5,1,1]),2);
  assert.equal(median([9,9,1]),9);
});

test("audio delay cannot conceal different duration or a tail error",()=>{
  const ref=Int16Array.from({length:120000},(_,i)=>(i*i+17*i)%32767);
  const out=new Int16Array(ref.length+100);
  out.set(ref,100);
  out[out.length-1]-=11;
  const result=compareAudio(ref,out,2,true);
  assert.equal(result.delay,50);
  assert.equal(result.delta,50);
  assert.equal(result.max,11);
});

test("equal frame counts with different frames or rates fail parity",()=>{
  const row={kind:"pixels",args:[["a"],["b"]]};
  for(const mode of ["equal","pixels","rate"]) {
    const call=(bin,args)=>{
      const second=args.includes("b");
      if(bin==="ffprobe") return {stdout:JSON.stringify({streams:[{
        codec_type:"video",codec_name:"rawvideo",nb_read_frames:"2",
        avg_frame_rate:second && mode==="rate"?"30/1":"25/1",
      }]})};
      return {stdout:"0,one\n1,"+(second && mode==="pixels"?"wrong":"two")+"\n"};
    };
    assert.equal(verify(row,call).exact,mode==="equal");
  }
});

test("MP4 timing differences fail even with identical payloads",()=>{
  const row={kind:"packets",args:[["a"],["b"]]};
  const call=(bin,args)=>{
    const streams=[{codec_type:"video",nb_read_frames:"1"}];
    const packets=[{stream_index:0,data_hash:"identical",pts_time:args.includes("a")?0:1}];
    return {stdout:JSON.stringify({streams,packets})};
  };
  const result=verify(row,call);
  assert.equal(result.payload,true);
  assert.equal(result.exact,false);
});

test("size, speed and quality matches are independent",()=>{
  const row={name:"park H.264 23",errors:[null,null],samples:[[{ms:10,bytes:100}],[{ms:5,bytes:104}]],
    check:{video:[{psnr:39,ssim:0.99},{psnr:39,ssim:0.89}]}};
  assert.deepEqual(matches([row]).map(r=>r[2]),["No match","23","No match"]);
});

// Deterministic noise in [-1,1).
function noise(seed) {
  let x=seed;
  return ()=>{ x=(Math.imul(x,1664525)+1013904223)>>>0; return x/2**31-1; };
}
const RATE=48000, tau=2*Math.PI;
const signals={
  // Pitch pulses through two moving resonances, in syllables with pauses.
  speech(frames) {
    const out=new Int16Array(frames*2), rand=noise(3);
    let phase=0,a1=0,a2=0,b1=0,b2=0;
    for(let i=0;i<frames;i++) {
      const t=i/RATE, voiced=Math.sin(tau*1.7*t)>-0.2;
      phase+=(110+25*Math.sin(tau*0.9*t))/RATE;
      let x=voiced?rand()*0.05:0;
      if(phase>=1) { phase-=1; if(voiced) x+=1; }
      const f=550+250*Math.sin(tau*2.3*t), g=1700+500*Math.sin(tau*1.3*t);
      const a=x+2*0.985*Math.cos(tau*f/RATE)*a1-0.985**2*a2; a2=a1; a1=a;
      const b=x+2*0.98*Math.cos(tau*g/RATE)*b1-0.98**2*b2; b2=b1; b1=b;
      out[2*i]=out[2*i+1]=Math.max(-20000,Math.min(20000,900*(a+b)));
    }
    return out;
  },
  // Steady tones that repeat almost exactly every 1091 samples on the left, plus soft clicks.
  // The old single-window search picked delays 1091 samples off on this clip.
  tonal(frames) {
    return Int16Array.from({length:frames*2},(_,j)=>{
      const t=(j>>1)/RATE, right=j&1;
      return 32767*(right?0.2*Math.sin(tau*554*t)+0.1*Math.sin(tau*5100*t)+0.4*Math.exp(-60*((t+0.25)%0.5))*Math.sin(tau*9000*t):
        0.2*Math.sin(tau*440*t)+0.15*Math.sin(tau*3300*t)+0.4*Math.exp(-60*(t%0.5))*Math.sin(tau*7000*t));
    });
  },
  // Sparse decaying hits, silent in between, mostly in the right channel.
  transient(frames) {
    const out=new Int16Array(frames*2), rand=noise(9);
    for(let i=9000;i<frames;i+=17011) for(let k=0;k<900 && i+k<frames;k++) {
      const v=18000*Math.exp(-k/120)*rand();
      out[2*(i+k)+1]=v; out[2*(i+k)]=v*0.1;
    }
    return out;
  },
};
// What a lossy codec does to a clip: shift it, change its length and add noise that follows the level.
function degrade(ref,delay,extra,level) {
  const out=new Int16Array(ref.length+2*extra), rand=noise(77);
  let envelope=0;
  for(let j=0;j<out.length;j++) {
    const x=ref[j-2*delay]??0;
    envelope=Math.max(Math.abs(x),envelope*0.9995);
    out[j]=Math.max(-32768,Math.min(32767,x+level*envelope*rand()));
  }
  return out;
}

for(const [name,make] of Object.entries(signals)) test("known delays are recovered exactly on a "+name+" signal",()=>{
  const ref=make(5*RATE);
  for(const [delay,extra,level] of [[0,0,0],[1,0,0.3],[1024,1408,0.3],[1105,1920,0.6],[2257,2500,0.3],[4096,4096,0.1],[-37,0,0.3],[-1105,-1105,0],[1024,1408,2.5]]) {
    const r=compareAudio(ref,degrade(ref,delay,extra,level),2,true);
    assert.equal(r.delay,delay,JSON.stringify([delay,extra,level]));
    assert.equal(r.delta,extra);
    if(!level) assert.equal(r.snr,"inf");
  }
});

test("known delays are recovered on the cached speech clip",{skip:!existsSync(".tmp/field/speech.wav") && "speech.wav is not cached"},()=>{
  const wav=readFileSync(".tmp/field/speech.wav");
  const data=wav.subarray(wav.indexOf("data")+8), mono=new Int16Array(data.length>>1);
  for(let i=0;i<mono.length;i++) mono[i]=data.readInt16LE(2*i);
  const ref=Int16Array.from({length:mono.length*2},(_,j)=>mono[j>>1]);
  for(const delay of [0,1,1024,1105,2257,-37])
    assert.equal(alignAudio(ref,degrade(ref,delay,Math.max(0,delay),0.3),2).delay,delay);
});

test("silence and clips shorter than a window still compare",()=>{
  assert.deepEqual(alignAudio(new Int16Array(40000),new Int16Array(40000),2),{delay:0,agree:0,windows:0});
  const ref=signals.speech(3000);
  assert.equal(alignAudio(ref,degrade(ref,700,1024,0.2),2).delay,700);
});

test("a fault in one channel is visible and does not move the delay",()=>{
  const ref=signals.speech(3*RATE), out=degrade(ref,1024,1024,0);
  for(let j=1;j<out.length;j+=2) out[j]=out[j]>>1;
  const r=compareAudio(ref,out,2,true);
  assert.equal(r.delay,1024);
  assert.equal(r.channelSnr[0],"inf");
  assert.ok(Math.abs(r.channelSnr[1]-6.02)<0.1);
});

test("BD-rate returns known rate differences",()=>{
  const curve=(scale,shift=0)=>[30,33,36,39,42].map(q=>({rate:scale*1e6*2**((q-30)/6+0.01*(q-36)**2),quality:q+shift}));
  assert.equal(bdRate(curve(1),curve(1)).rate,0);
  assert.equal(bdRate(curve(1),curve(1.25)).rate,25);
  assert.equal(bdRate(curve(1),curve(0.5)).rate,-50);
  // Point order does not matter, and swapping the curves inverts the ratio.
  assert.equal(bdRate(curve(1),curve(1.25).reverse()).rate,25);
  assert.equal(bdRate(curve(1.25),curve(1)).rate,-20);
  // On log-linear curves 1 dB less quality at the same rate costs exactly 2^(1/6).
  const line=(d,qs)=>qs.map(q=>({rate:2**(q/6),quality:q-d}));
  assert.equal(bdRate(line(0,[30,33,36,39,42]),line(1,[30,33,36,39,42])).rate,12.25);
  // Sample positions do not matter either, and only the shared range is compared.
  const r=bdRate(line(0,[30,32,37,40]),line(0,[34,35,39,44]));
  assert.deepEqual([r.rate,r.lo,r.hi,r.covered],[0,34,40,0.6]);
  // Independently integrated: log rate differs by q-30 over 30 to 33, so the mean is 1.5.
  const steep=[30,31,32,33].map(q=>({rate:Math.exp(2*q-30),quality:q}));
  const flat=[30,31,32,33].map(q=>({rate:Math.exp(q),quality:q}));
  assert.equal(bdRate(flat,steep).rate,+((Math.exp(1.5)-1)*100).toFixed(2));
});

test("BD-rate refuses curves it cannot compare",()=>{
  const c=[1,2,3,4].map(q=>({rate:q,quality:q}));
  assert.equal(bdRate(c,c.map(p=>({...p,quality:p.quality+10}))).rate,null);
  assert.throws(()=>bdRate(c,c.slice(1)),/four points/);
  assert.throws(()=>bdRate(c,c.map(p=>({...p,quality:1}))),/distinct/);
});

test("a thumbnail needs the right frame and close pixels",()=>{
  const row={kind:"thumbnail",input:"src",frame:1,args:[["a"],["b"]]};
  const run=({pick=1,db="41.5"})=>verify(row,(bin,args)=>{
    if(bin==="ffprobe") return {stdout:JSON.stringify({streams:[{codec_type:"video",codec_name:"png",nb_read_frames:"1"}]})};
    if(!args.includes("-loop")) return {stdout:"n:1 psnr_avg:"+db+" psnr_g:1\n"};
    const best=args.includes("b")?pick:1;
    return {stdout:[0,1,2].map(n=>"n:"+(n+1)+" psnr_avg:"+(n===best?"inf":"20.1")).join("\n")};
  });
  assert.equal(run({}).matched,true);
  assert.equal(run({db:"inf"}).psnr,"inf");
  assert.equal(run({pick:2}).matched,false);
  assert.equal(run({db:"20.0"}).matched,false);
});

test("quality report keeps bitrates, delay and held-out clips visible",()=>{
  const side=(kbps,snr)=>({kbps,snr,channelSnr:[snr,snr-1],delay:1024,delta:1408});
  const points=[1,2,3,4].map(n=>({crf:n,bytes:n*1e6,psnr:30+n,ssim:0.9+n/100}));
  const bd={rate:12.3,lo:31,hi:34,covered:1};
  const text=qualityReport({
    audio:[{clip:"wide",heldOut:true,codec:"opus",mode:"CBR",requested:64,ffmpeg:side(64.1,20),bffmpeg:side(64,18),equalRate:true},
      {clip:"wide",codec:"mp3",mode:"CBR",requested:64,error:"x"}],
    video:[{scene:"park",curves:[{name:"bffmpeg",points}],bd:[{against:"x264 default",psnr:bd,ssim:{...bd,rate:null}}]}],
  }).join("\n");
  assert.match(text,/wide \(held out\) \| opus \| CBR \| 64 \| 64\.1 \/ 64\.0 \| 20\.0 \/ 18\.0 \| 19\.0 \/ 17\.0 \| 1024 \/ 1024 \| \+1408 \/ \+1408 \| Yes/);
  assert.match(text,/Failed/);
  assert.match(text,/\+12\.3% \| No overlap/);
});

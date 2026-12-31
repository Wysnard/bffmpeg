import test from "node:test";
import assert from "node:assert/strict";
import { compareAudio,verify } from "./media-check.mjs";
import { median,matches } from "./media-report.mjs";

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

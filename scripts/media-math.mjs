// Signal alignment and rate-distortion maths shared by the media benchmark. No I/O.

function fft(re,im,inverse=false) {
  const n=re.length;
  for(let i=1,j=0;i<n;i++) {
    let bit=n>>1;
    for(;j&bit;bit>>=1) j^=bit;
    j^=bit;
    if(i<j) { [re[i],re[j]]=[re[j],re[i]]; [im[i],im[j]]=[im[j],im[i]]; }
  }
  for(let size=2;size<=n;size*=2) {
    const half=size/2, step=(inverse?2:-2)*Math.PI/size;
    for(let k=0;k<half;k++) {
      const c=Math.cos(step*k), s=Math.sin(step*k);
      for(let i=k;i<n;i+=size) {
        const x=re[i+half]*c-im[i+half]*s, y=re[i+half]*s+im[i+half]*c;
        re[i+half]=re[i]-x; im[i+half]=im[i]-y;
        re[i]+=x; im[i]+=y;
      }
    }
  }
  if(inverse) for(let i=0;i<n;i++) { re[i]/=n; im[i]/=n; }
}

const WINDOW=16384, WINDOWS=24;

// Find the delay d, in samples per channel, that best maps a[t] onto b[t+d].
// Windows spread over the whole clip each score every lag from all channels:
//   score = 1 - |a-b|^2 / (|a|^2+|b|^2)
// Every window counts equally, so one loud or periodic passage cannot decide alone.
// `agree` is the share of windows whose own best lag is the chosen one. Low values are normal
// for steady tones, where single windows repeat, and a warning sign elsewhere.
export function alignAudio(a,b,channels,maxLag=4096) {
  const frames=Math.floor(a.length/channels), other=Math.floor(b.length/channels);
  const size=2**Math.ceil(Math.log2(WINDOW+2*maxLag)), lags=2*maxLag+1;
  const count=Math.max(1,Math.min(WINDOWS,Math.ceil(frames/WINDOW)));
  const scores=[];
  for(let w=0;w<count;w++) {
    const start=count===1?0:Math.round(w*Math.max(0,frames-WINDOW)/(count-1));
    const dot=new Float64Array(lags), energy=new Float64Array(lags);
    let own=0;
    for(let c=0;c<channels;c++) {
      // a in the real part, b in the imaginary part: one forward transform for both.
      const re=new Float64Array(size), im=new Float64Array(size);
      for(let i=0;i<WINDOW && start+i<frames;i++) { re[i]=a[(start+i)*channels+c]; own+=re[i]**2; }
      const span=WINDOW+2*maxLag, squares=new Float64Array(span+1);
      for(let i=0;i<span;i++) {
        const t=start-maxLag+i;
        im[i]=t>=0 && t<other?b[t*channels+c]:0;
        squares[i+1]=squares[i]+im[i]**2;
      }
      fft(re,im);
      const xr=new Float64Array(size), xi=new Float64Array(size);
      for(let k=0;k<size;k++) {
        const m=(size-k)%size;
        const ar=(re[k]+re[m])/2, ai=(im[k]-im[m])/2, br=(im[k]+im[m])/2, bi=(re[m]-re[k])/2;
        xr[k]=ar*br+ai*bi; xi[k]=ar*bi-ai*br;
      }
      fft(xr,xi,true);
      for(let k=0;k<lags;k++) { dot[k]+=xr[k]; energy[k]+=squares[k+WINDOW]-squares[k]; }
    }
    // Skip silence, below about -70 dBFS.
    if(own>WINDOW*channels*100) scores.push(dot.map((x,k)=>2*x/(own+energy[k])));
  }
  const best=score=>{
    let pick=maxLag;
    for(let k=0;k<lags;k++) {
      // Of equally good lags take the one closest to zero.
      const gain=score[k]-score[pick];
      if(gain>1e-9 || (gain>-1e-9 && Math.abs(k-maxLag)<Math.abs(pick-maxLag))) pick=k;
    }
    return pick;
  };
  if(!scores.length) return {delay:0,agree:0,windows:0};
  const mean=new Float64Array(lags);
  for(const s of scores) for(let k=0;k<lags;k++) mean[k]+=s[k]/scores.length;
  const pick=best(mean);
  return {delay:pick-maxLag,agree:+(scores.filter(s=>best(s)===pick).length/scores.length).toFixed(2),windows:scores.length};
}

// Slopes of the monotone piecewise cubic through (x,y), after Fritsch and Butland.
function slopes(x,y) {
  const n=x.length, h=[], d=[], m=Array(n).fill(0);
  for(let i=0;i<n-1;i++) { h[i]=x[i+1]-x[i]; d[i]=(y[i+1]-y[i])/h[i]; }
  for(let i=1;i<n-1;i++) if(d[i-1]*d[i]>0) {
    const p=2*h[i]+h[i-1], q=h[i]+2*h[i-1];
    m[i]=(p+q)/(p/d[i-1]+q/d[i]);
  }
  const end=(h0,h1,d0,d1)=>{
    const v=((2*h0+h1)*d0-h0*d1)/(h0+h1);
    return v*d0<=0?0:d0*d1<=0 && Math.abs(v)>3*Math.abs(d0)?3*d0:v;
  };
  m[0]=end(h[0],h[1],d[0],d[1]);
  m[n-1]=end(h[n-2],h[n-3],d[n-2],d[n-3]);
  return m;
}
function integral(x,y,lo,hi) {
  const m=slopes(x,y);
  let sum=0;
  for(let i=0;i<x.length-1;i++) {
    const from=Math.max(lo,x[i]), to=Math.min(hi,x[i+1]), h=x[i+1]-x[i];
    if(to<=from) continue;
    const at=v=>{
      const t=(v-x[i])/h, u=1-t;
      return y[i]*(1+2*t)*u*u+m[i]*h*t*u*u+y[i+1]*t*t*(3-2*t)-m[i+1]*h*t*t*u;
    };
    sum+=(to-from)*(at(from)+4*at((from+to)/2)+at(to))/6; // Simpson is exact for cubics
  }
  return sum;
}

// Bjøntegaard delta rate in percent. Positive means `test` needs more bits than `anchor` for the
// same quality, averaged over the quality range both curves cover. Points are {rate,quality}.
export function bdRate(anchor,test) {
  const curves=[anchor,test].map(points=>{
    if(points.length<4) throw Error("BD-rate needs at least four points per curve");
    const p=[...points].sort((a,b)=>a.quality-b.quality);
    if(p.some((v,i)=>!(v.rate>0) || !Number.isFinite(v.quality) || (i && v.quality===p[i-1].quality)))
      throw Error("BD-rate needs positive rates and distinct finite qualities");
    return {x:p.map(v=>v.quality),y:p.map(v=>Math.log(v.rate))};
  });
  const lo=Math.max(...curves.map(c=>c.x[0])), hi=Math.min(...curves.map(c=>c.x.at(-1)));
  if(hi<=lo) return {rate:null,lo,hi,covered:0};
  const [a,t]=curves.map(c=>integral(c.x,c.y,lo,hi)/(hi-lo));
  // Share of the tested curve that the comparison covers.
  const covered=(hi-lo)/(curves[1].x.at(-1)-curves[1].x[0]);
  return {rate:+((Math.exp(t-a)-1)*100).toFixed(2),lo,hi,covered:+covered.toFixed(2)};
}

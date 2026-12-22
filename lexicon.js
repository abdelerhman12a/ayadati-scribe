// قاموس العيادة في المتصفح: نفس منطق النسخة المحلية
const AR_MAP = {"أ":"ا","إ":"ا","آ":"ا","ى":"ا","ة":"ه","ؤ":"و","ئ":"ي"};
const AR_PHON = {"ق":"k","ك":"k","خ":"k","غ":"g","ج":"g","ث":"t","ت":"t","ط":"t","د":"d","ض":"d","ذ":"z","ز":"z","ظ":"z","س":"s","ص":"s","ش":"x","ح":"h","ه":"h","ع":"a","ا":"a","و":"w","ي":"y","ب":"b","ف":"f","م":"m","ن":"n","ل":"l","ر":"r","ء":""};
const LAT_PHON = [["ph","f"],["th","t"],["sh","x"],["ch","k"],["ck","k"],["qu","k"],["x","ks"],["c","k"],["q","k"],["p","b"],["v","f"],["j","g"],["y","i"]];
const STOP = new Set("من في على عن عنده عندها عندي خد اخد واخد محتاج محتاجه كل بعد قبل لو مع عشان اللي ده دي مفيش فيش حراره حرارة برد للبرد يوم يومين اسبوع أسبوع شهر شهرين سنه سنة كمان برضه تاني دكتور دوا الدوا جرعه جرعة مره مرة النهارده امبارح بكره الصبح بالليل حالا اوي أوي جدا شويه شوية المريض مريض المريد الدكتور العياده العيادة الحاله الحالة الاسم السن تاريخ تاريح".split(" "));
const REWRITE_SKIP = new Set(["colloquial"]);
const DOSE_CUES = new Set(["خد","وخد","اخد","واخد","ناخد","الدوا","دوا","وصف","اكتب"]);

const normAr = w => { let s = w || ""; for (const [a,b] of Object.entries(AR_MAP)) s = s.split(a).join(b); return s; };
const skelAr = w => {
  let s = normAr(w).split("").map(ch => AR_PHON[ch] !== undefined ? AR_PHON[ch] : ch).join("");
  s = s.replace(/[^a-z]/g,"").replace(/(.)\1+/g,"$1");
  return s.replace(/w/g,"").replace(/y/g,"").replace(/a/g,"");
};
const skelLat = (w, soft=false) => {
  let s = (w||"").toLowerCase();
  for (const [a,b] of LAT_PHON) { if (soft && (a==="c"||a==="ck")) continue; s = s.split(a).join(b); }
  if (soft) s = s.split("c").join("s");
  s = s.replace(/[^a-z]/g,"").replace(/(.)\1+/g,"$1");
  return s.replace(/[aeiou]/g,"");
};
function edit1(a,b){
  if (a===b) return true;
  if (Math.abs(a.length-b.length)>1) return false;
  if (a.length>b.length) [a,b]=[b,a];
  let i=0; while(i<a.length && a[i]===b[i]) i++;
  if (a.length===b.length) return a.slice(i+1)===b.slice(i+1);
  return a.slice(i)===b.slice(i+1);
}
function editn(a,b,n=2){
  if (edit1(a,b)) return true;
  if (Math.abs(a.length-b.length)>n) return false;
  let prev = Array.from({length:b.length+1},(_,i)=>i);
  for (let i=1;i<=a.length;i++){
    const cur=[i];
    for (let j=1;j<=b.length;j++) cur.push(Math.min(prev[j]+1,cur[j-1]+1,prev[j-1]+(a[i-1]!==b[j-1]?1:0)));
    prev=cur;
  }
  return prev[b.length]<=n;
}

export class Lexicon {
  constructor(data){ this.specialties = data.specialties || {}; this.terms = data.terms || []; this.build(); }
  static async load(url){ const r = await fetch(url); return new Lexicon(await r.json()); }
  label(k){ return this.specialties[k] || k; }
  count(s){ return s ? this.terms.filter(t=>t.s===s).length : this.terms.length; }
  build(){
    this.lat=[]; this.ar=[]; this.drugs=[];
    for (const t of this.terms){
      const e=(t.e||"").trim(), a=(t.a||"").trim();
      if (e){ this.lat.push([e,skelLat(e),t]); if ((t.c||"").startsWith("drug") && e.length>=4) this.drugs.push([e,skelLat(e),t]); }
      if (a) this.ar.push([a,normAr(a),t]);
    }
  }
  prompt(specialty, budgetWords=45){
    const prio={abbreviation:0,test:1,drug_generic:2,diagnosis:3,device:4,procedure:5,colloquial:6,drug_brand:7};
    const terms=this.terms.filter(t=>t.s===specialty).sort((a,b)=>(prio[a.c]??9)-(prio[b.c]??9));
    const seen=new Set(); const out=[]; let words=0;
    for (const t of terms){
      const name=(t.e||t.a||"").trim(); const k=name.toLowerCase();
      if(!name||seen.has(k)||name.split(/\s+/).length>3) continue;
      seen.add(k);
      const n=name.split(/\s+/).length;
      if(words+n>budgetWords) break;
      out.push(name); words+=n;
    }
    return out.join(", ");
  }
  correct(text, specialty, minConf=0.85){
    const known=new Set();
    for (const [a,na,t] of this.ar){ if((t.c||"").startsWith("drug")) continue; for(const p of na.split(/\s+/)){ known.add(p); known.add(p.startsWith("ال")&&p.length>4?p.slice(2):p);} }
    const arExact=new Map(), arSkel=new Map();
    for (const [a,na,t] of this.ar){
      if(!arExact.has(na)) arExact.set(na,[a,t]);
      for(const p of na.split(/\s+/)) if(p.length>=3 && !arSkel.has(skelAr(p))) arSkel.set(skelAr(p),[p,t]);
    }
    const drugSkel=new Map();
    for (const [e,sk,t] of this.drugs){ if(!drugSkel.has(sk)) drugSkel.set(sk,[e,t]); const soft=skelLat(e,true); if(!drugSkel.has(soft)) drugSkel.set(soft,[e,t]); }
    const boost = t => (t.s===specialty?0.05:0);
    const englishFor = (sk, loose=false) => {
      if(!sk) return [null,0];
      if(drugSkel.has(sk)){ const [e,t]=drugSkel.get(sk); return [e, +(0.92+boost(t)).toFixed(2)]; }
      const limit = loose ? (sk.length>=6?2:1) : (sk.length<9?1:2);
      let best=null,conf=0;
      for (const [esk,[e,t]] of drugSkel){ if(esk.length<4) continue;
        if(editn(sk,esk,limit)){ const c=+((limit===1?0.9:0.86)+boost(t)).toFixed(2); if(c>conf){best=e;conf=c;} } }
      return [best,conf];
    };
    let tokens=(text||"").split(/\s+/).filter(Boolean);
    const rewrites=[], flags=[], skip=new Set();
    for(let i=0;i<tokens.length-1;i++){
      if(skip.has(i)||skip.has(i+1)) continue;
      const a=tokens[i].replace(/[.,،؟!:؛]/g,""), b=tokens[i+1].replace(/[.,،؟!:؛]/g,"");
      if(!/[\u0600-\u06FF]/.test(a)||!/[\u0600-\u06FF]/.test(b)) continue;
      if(STOP.has(a)||STOP.has(b)||a.length<3||b.length<3) continue;
      const sk=skelAr(a+b); if(sk.length<5) continue;
      const [best,conf]=englishFor(sk, false);
      if(best&&conf>=minConf){ rewrites.push({from:a+" "+b,to:best,confidence:conf,kind:"drug-join"}); tokens[i]=best; skip.add(i+1); }
    }
    tokens=tokens.filter((_,i)=>!skip.has(i));
    const out=[];
    for (const tok of tokens){
      const bare=tok.replace(/[.,،؟!:؛"'()\[\]]/g,"");
      if(!bare){ out.push(tok); continue; }
      if(/^[A-Za-z][A-Za-z0-9-]+$/.test(bare)){
        const hit=[...drugSkel.values()].find(([e])=>e.toLowerCase()===bare.toLowerCase());
        out.push(tok); continue;
      }
      const na=normAr(bare);
      if(STOP.has(na)){ out.push(tok); continue; }
      if(arExact.has(na) && !REWRITE_SKIP.has(arExact.get(na)[1].c||"")){
        const [canon,t]=arExact.get(na);
        if((t.c||"").startsWith("drug")){
          if(known.has(na)){ out.push(tok); continue; }
          const [en,conf]=englishFor(skelAr(bare));
          if(en){ rewrites.push({from:bare,to:en,confidence:conf,kind:"drug"}); out.push(en); continue; }
        }
        if(canon!==bare) rewrites.push({from:bare,to:canon,confidence:0.95,kind:"arabic"});
        out.push(canon); continue;
      }
      const sk=skelAr(bare);
      if(arSkel.has(sk) && sk.length>=3 && !REWRITE_SKIP.has(arSkel.get(sk)[1].c||"")){
        const [piece,t]=arSkel.get(sk);
        if((t.c||"").startsWith("drug")){
          const [en,conf]=englishFor(sk);
          if(en){ rewrites.push({from:bare,to:en,confidence:conf,kind:"drug"}); out.push(en); continue; }
        }
        rewrites.push({from:bare,to:piece,confidence:+(0.9+boost(t)).toFixed(2),kind:"arabic"});
        out.push(piece); continue;
      }
      let best=null,conf=0;
      if(sk.length>=4){
        for (const [e,esk,t] of this.drugs){
          if(esk.length<3) continue;
          if(esk===sk){ best=e; conf=+(0.92+boost(t)).toFixed(2); break; }
          const limit=sk.length<8?1:2;
          if(editn(sk,esk,limit)){ const c=+((limit===1?0.9:0.86)+boost(t)).toFixed(2); if(c>conf){best=e;conf=c;} }
        }
      }
      if(!best){
        // كلمة قصيرة بعد كلمة زي «خد» ممكن تكون جزء من اسم دوا — بنلمّح بس، مش بنغيّر
        const near = out.slice(-2).some(w => {
          const c = (w||"").replace(/[.،]/g,"");
          return DOSE_CUES.has(c) || [...DOSE_CUES].some(d => c.startsWith(d) && c.length <= d.length+2);
        });
        if(near && sk.length>=2){
          const cands=new Set();
          for (const [esk,[e]] of drugSkel){
            if(esk.length>8) continue;
            if((esk.length>=3 && edit1(sk,esk)) || (sk.length>=2 && (esk.endsWith(sk)||esk.startsWith(sk)))) cands.add(e);
          }
          if(cands.size===1){ flags.push({word:bare,suggest:[...cands][0],confidence:0.7}); out.push(tok); continue; }
        }
      }
      if(best&&conf>=minConf){ rewrites.push({from:bare,to:best,confidence:conf,kind:"phonetic"}); out.push(best); continue; }
      if(best&&conf>0) flags.push({word:bare,suggest:best,confidence:conf});
      else if(na.length>=4){
        outer: for (const [a,na2,t] of this.ar){
          for (const p of na2.split(/\s+/)){
            if(p.length<4) continue;
            let common=0; for(let k=0;k<Math.min(na.length,p.length);k++){ if(na[k]!==p[k]) break; common++; }
            if(common>=3 && Math.abs(p.length-na.length)>=1 && Math.abs(p.length-na.length)<=2 && edit1(na,p)){
              flags.push({word:bare,suggest:p,confidence:+(0.7+boost(t)).toFixed(2)}); break outer;
            }
          }
        }
      }
      out.push(tok);
    }
    return {text: out.join(" "), rewrites, flags};
  }
  drugNames(){ return this.drugs.map(d=>d[0]); }
}

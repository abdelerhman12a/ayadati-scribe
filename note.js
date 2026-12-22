// المسودة: ١٢ خانة + فحص منطقية الأرقام — في المتصفح
export const FIELDS = ["patient","age","chief_complaint","history","vitals","examination",
  "investigations","assessment","medications","allergies","warnings","follow_up"];
export const LABELS = {patient:"المريض",age:"السن",chief_complaint:"الشكوى الرئيسية",history:"التاريخ المرضي",
  vitals:"العلامات الحيوية",examination:"الفحص",investigations:"التحاليل/الأشعة",assessment:"التقييم",
  medications:"الأدوية والجرعات",allergies:"الحساسية",warnings:"تعليمات وتحذيرات",follow_up:"المتابعة"};
const RANGES = {temp:[34,43,"٣٤ إلى ٤٣ درجة"],sys:[50,260,"٥٠ إلى ٢٦٠"],dia:[30,160,"٣٠ إلى ١٦٠"],
  hr:[20,250,"٢٠ إلى ٢٥٠"],rr:[5,80,"٥ إلى ٨٠"],spo2:[50,100,"٥٠ إلى ١٠٠"],weight:[0.5,300,"٠٫٥ إلى ٣٠٠ كجم"]};
const SYMPTOMS = ["صداع","حراره","حرارة","كحه","كحة","الم","ألم","وجع","طفح","ترجيع","قيء","اسهال","إسهال",
  "امساك","دوخه","دوخة","ضيق نفس","كتمه","كتمة","سعال","زور","حلق","مغص","تورم","حكه","حكة","رشح","برد"];
const ONES={صفر:0,واحد:1,واحدة:1,اتنين:2,اثنين:2,تلاتة:3,ثلاثة:3,تلات:3,ثلاث:3,اربعة:4,أربعة:4,اربع:4,أربع:4,
  خمسة:5,خمس:5,ستة:6,ست:6,سبعة:7,سبع:7,تمانية:8,تمانية:8,تمن:8,ثمانية:8,ثمان:8,تسعة:9,تسع:9,عشرة:10,عشر:10};
const TENS={عشرين:20,عشرون:20,تلاتين:30,ثلاثين:30,تمانين:80,ثمانين:80,اربعين:40,أربعين:40,خمسين:50,ستين:60,سبعين:70,تسعين:90};
const HUNDRED={مية:100,ميه:100,مائة:100,ميتين:200};
const CUES = new Set(["خد","واخد","ناخد","الدوا","تحليل","أشعة","اشعة","محتاج","يرجع","لو","المتابعة","اكتب","نعمل"]);

export function spokenNumbers(text){
  let t = " " + (text||"") + " ";
  // عشرات + آحاد + كسر
  t = t.replace(/(\S+)\s+و(\S+)(?:\s+و(\S+))?/g, (m,a,b,c) => {
    let A=TENS[a], B=ONES[b];
    if(A!==undefined && B!==undefined){
      let v = A+B;
      if(c && /^[٠-٩0-9]+$/.test(c)) return " "+(v)+"."+c+" ";
      return " "+v+" ";
    }
    A=ONES[a]; B=TENS[b];
    if(A!==undefined && B!==undefined){
      let v = B+A;
      if(c!==undefined){
        if(ONES[c]!==undefined) return " "+v+"."+ONES[c]+" ";
        if(/^[٠-٩0-9]+$/.test(c)) return " "+v+"."+c+" ";
      }
      return " "+v+" ";
    }
    // مية وتلاتين = 130
    if(HUNDRED[a]!==undefined){
      const rest = TENS[b]!==undefined ? TENS[b] : ONES[b];
      if(rest!==undefined) return " "+(HUNDRED[a]+rest)+" ";
    }
    return m;
  });
  t = t.replace(/(\S+)\s+و(\S+)/g, (m,a,b) => {
    const A=ONES[a], B=ONES[b];
    if(A===undefined||B===undefined) return m;
    return " "+(A*10+B)+" ";
  });
  t = t.replace(/\S+/g, w => ONES[w]!==undefined ? String(ONES[w]) : (TENS[w]!==undefined ? String(TENS[w]) : w));
  return t.replace(/\s+/g," ").trim();
}

export function plausible(kind, value){
  const [lo,hi,label] = RANGES[kind];
  return {ok: value>=lo && value<=hi, label};
}

export function buildNote(rawText, correctedText, opts={}){
  const problems=[], out={};
  for(const f of FIELDS) out[f]="";
  const t = spokenNumbers(rawText||"");
  const fixed = correctedText || rawText || "";

  // علامات حيوية
  const vit=[];
  const temp = t.match(/(?:الحرار[\u0600-\u06FF]*|حرار[\u0600-\u06FF]*|سخوني[\u0600-\u06FF]*)\s*(\d{2}(?:\.\d)?)/);
  if(temp){
    const v=parseFloat(temp[1]); const p=plausible("temp",v);
    if(p.ok) vit.push("الحرارة "+v); else problems.push("الحرارة "+v+" — رقم مش منطقي (المسموح: "+p.label+")");
  }
  const bp = t.match(/(?:الضغط)\s*(\d{2,3})\s*(?:على|\/)\s*(\d{2,3})/);
  if(bp){
    const s=+bp[1], d=+bp[2];
    const ps=plausible("sys",s), pd=plausible("dia",d);
    if(ps.ok&&pd.ok) vit.push("الضغط "+s+"/"+d);
    else problems.push("الضغط "+s+"/"+d+" — رقم مش منطقي (المسموح: "+ps.label+" / "+pd.label+")");
  }
  if(vit.length) out.vitals = vit.join("، ");

  // الشكوى: الجملة اللي فيها العَرَض، مقصوصة عند أول إشارة لخانة تانية
  let complaint="";
  const toks=t.split(/\s+/);
  const idx=toks.findIndex(w=>SYMPTOMS.some(s=>w.includes(s)));
  if(idx>=0){
    let start=Math.max(0,idx-6), end=Math.min(toks.length,idx+10);
    for(let j=idx-1;j>=start;j--) if(/[.؟!،]$/.test(toks[j])){ start=j+1; break; }
    for(let j=idx+1;j<end;j++){
      const w=toks[j].replace(/[.،]/g,"");
      if(/[.؟!]$/.test(toks[j])||CUES.has(w)||(w.startsWith("و")&&CUES.has(w.slice(1)))){ end=j; break; }
    }
    complaint = toks.slice(start,end).join(" ").replace(/[ .،]+$/,"");
    if(complaint.split(/\s+/).length>18) complaint=complaint.split(/\s+/).slice(0,18).join(" ");
  }
  out.chief_complaint = complaint;

  // المدة في التاريخ المرضي فقط لو مش في الشكوى
  const dur = t.match(/(?:من|منذ|بقاله|بقالها)\s+(?:\d+|يوم|يومين|تلات|ثلاث|اربعة|أربعة|خمس|اسبوع|أسبوع|شهر|شهرين)\s*\S*/);
  if(dur && !(complaint||"").includes(dur[0].trim())) out.history = dur[0].trim();

  // تحاليل
  const tests = fixed.match(/\b(CBC|CRP|ESR|LFT|KFT|TSH|HbA1c|ECG|MRI|CT|US|X-?ray)\b/gi);
  if(tests) out.investigations = "تحليل "+[...new Set(tests.map(x=>x.toUpperCase()))].join("، ");

  // أدوية: الأسماء اللي جت من القاموس بعد التصحيح
  const meds = (opts.drugs||[]).filter(d => new RegExp(d.replace(/[.*+?^${}()|[\]\\]/g,'\\$&'),'i').test(fixed));
  if(meds.length){
    const dose = fixed.match(/(\d+(?:\.\d+)?)\s*(مجم|mg|مل|ملي|قرص|كبسوله|كبسولة)?/);
    let line = [...new Set(meds)].join("، ");
    if(dose) line += " — الجرعة المذكورة: "+dose[1]+" "+(dose[2]||"(وحدة غير مذكورة)");
    out.medications = line;
  }

  if(/حساسي[\u0600-\u06FF]*/.test(fixed)){
    const m = fixed.match(/حساسي[\u0600-\u06FF]*[^.،]{0,30}/);
    if(m) out.allergies = m[0].trim();
  }
  if(/يرجع|المتابعة|بعد أسبوع|بعد اسبوع/.test(fixed)){
    const m = fixed.match(/(?:يرجع|المتابعة)[^.،]{0,60}/);
    if(m) out.follow_up = m[0].trim();
  }

  // خانة واحدة لكل نص
  const order=["chief_complaint","history","vitals","examination","investigations","assessment","medications","allergies","warnings","follow_up"];
  const kept={};
  for(const k of order){
    const v=(out[k]||"").trim();
    if(!v) continue;
    const norm=v.replace(/ \| .*$/,"");
    let dup=false;
    for(const [k2,v2] of Object.entries(kept)){
      const n2=v2.replace(/ \| .*$/,"");
      if(norm===n2 || (norm.length>12 && n2.includes(norm)) || (n2.length>12 && norm.includes(n2))) { dup=true; break; }
    }
    if(dup) out[k]=""; else kept[k]=v;
  }

  const rows = FIELDS.map(k=>({key:k,label:LABELS[k],value:out[k]||"",missing:!out[k]}));
  const missing = FIELDS.filter(k=>!out[k]);
  return {rows, missing, problems, blocking: problems.length>0};
}

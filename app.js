import { Lexicon } from './lexicon.js';
import { buildNote, LABELS } from './note.js';

const el = id => document.getElementById(id);
const textEl = el('text'), latEl = el('latency'), statusEl = el('status');
const specSel = el('specialty'), modelSel = el('model');
let LEX = null, worker = null, asrReady = false;
let recording = false, stream = null, audioCtx = null, procNode = null, srcNode = null;
let pcm = [], frameRms = [], framePos = [], totalSamples = 0, uttSamples = 0;
let quietMs = 0, speechSeen = false, cal = [], calMs = 0, noiseFloor = 0.006;
let seq = 0, queue = [], sending = false, rawText = '', fixedText = '', allRewrites = [], allFlags = [];
let startedAt = 0, tick = null;

const QUIET_MS = 500, MIN_UTT_MS = 600, MAX_UTT_MS = 25000, CAL_MS = 1200, SEARCH_MS = 3000;

async function init(){
  LEX = await Lexicon.load('./clinical_hotwords_21.json');
  specSel.innerHTML = Object.entries(LEX.specialties)
    .map(([k,label]) => `<option value="${k}">${label} (${LEX.count(k)})</option>`).join('');
  specSel.value = localStorage.getItem('ayadati-specialty') || 'pediatrics';
  specSel.onchange = () => localStorage.setItem('ayadati-specialty', specSel.value);
  statusEl.textContent = 'القالوس جاهز: ' + LEX.terms.length + ' مصطلح';
}
init();

worker = new Worker('./worker.js', { type: 'module' });
worker.onmessage = (e) => {
  const m = e.data;
  if (m.type === 'ready') { asrReady = true; el('rec').disabled = false; el('demo').disabled = false;
    statusEl.textContent = 'الموديل جاهز: ' + m.model; statusEl.className = 'pill ok'; }
  else if (m.type === 'progress') {
    const p = m.payload || {};
    if (p.status === 'progress' && p.total) {
      const pct = Math.round(p.loaded / p.total * 100);
      el('bar').style.display = 'block'; el('bar').firstElementChild.style.width = pct + '%';
      statusEl.textContent = 'بنزّل الموديل ' + pct + '%';
    }
  }
  // النص بيتعالج من pump عشان مايتكررش
  else if (m.type === 'error') { statusEl.textContent = 'خطأ: ' + m.error; statusEl.className = 'pill warn'; }
};

el('load').onclick = () => {
  statusEl.textContent = 'بنحمّل ' + modelSel.value; statusEl.className = 'pill';
  el('bar').style.display = 'block';
  worker.postMessage({ type: 'load', model: modelSel.value });
};

function showText(){
  textEl.textContent = rawText || '…';
  el('textState').textContent = recording ? 'بيتكتب…' : (rawText ? 'خلص' : '—');
  el('textState').className = recording ? 'pill warn' : 'pill ok';
}

function onChunkText(m){
  rawText = (rawText + ' ' + m.text).trim();
  showText();
  const res = LEX.correct(rawText, specSel.value);
  fixedText = res.text;
  allRewrites = res.rewrites; allFlags = res.flags;
  renderFixes(allRewrites, allFlags);
  latEl.textContent = 'المقطع ' + (m.seq + 1) + ': ' + m.seconds + ' ث • مستني ' + (queue.length + (sending ? 1 : 0));
  if (!recording) finishNote();
}

function renderFixes(rw, fg){
  const card = el('fixCard');
  if (!rw.length && !fg.length) { card.style.display = 'none'; return; }
  card.style.display = 'block';
  el('fixList').innerHTML = rw.map(x => `<li class="fix">«${x.from}» ← «${x.to}» (${x.confidence})</li>`).join('');
  el('flagList').innerHTML = fg.map(x => `<li class="fix">«${x.word}» — يمكن تقصد «${x.suggest}»</li>`).join('');
  el('flagTitle').style.display = fg.length ? 'block' : 'none';
}

function finishNote(){
  const note = buildNote(rawText, fixedText, { drugs: LEX.drugNames() });
  el('note').innerHTML = note.rows.map(r =>
    `<tr><th>${r.label}</th><td class="${r.missing ? 'miss' : ''}">${r.missing ? 'غير مذكور — لم يُخترع' : r.value}</td></tr>`).join('');
  el('problems').style.display = note.problems.length ? 'block' : 'none';
  el('problems').innerHTML = note.problems.map(p => `<div class="problem">⛔ ${p}</div>`).join('');
  el('approve').disabled = note.blocking;
  if (note.blocking) el('approve').checked = false;
  el('noteCard').style.display = 'block';
}

// ---------- تقطيع بالكلام ----------
el('rec').onclick = async () => {
  if (recording) { await stopRec(); return; }
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    micError('المتصفح ده مش بيدعم المايك. جرّب Chrome أو Edge على الكمبيوتر أو الموبايل.');
    return;
  }
  try {
    stream = await navigator.mediaDevices.getUserMedia({audio:{channelCount:1, echoCancellation:false, noiseSuppression:false, autoGainControl:false}});
  } catch (err) {
    micError(micMessage(err));
    return;
  }
  rawText = ''; fixedText = ''; allRewrites = []; allFlags = []; seq = 0; queue = []; recording = true;
  el('noteCard').style.display = 'none'; el('fixCard').style.display = 'none';
  showText();
  await startSegmenter();
  startedAt = Date.now(); el('rec').textContent = '■ وقف';
  tick = setInterval(() => {
    const s = Math.floor((Date.now() - startedAt) / 1000);
    el('timer').textContent = String(Math.floor(s/60)).padStart(2,'0') + ':' + String(s%60).padStart(2,'0');
  }, 500);
};

function micMessage(err){
  const name = (err && err.name) || '';
  if (name === 'NotAllowedError' || name === 'SecurityError')
    return 'المايك مقفول. المتصفح رفض الإذن — افتح إعدادات الموقع واسمح بالمايك، وبعدها دوس ابدأ التسجيل تاني.';
  if (name === 'NotFoundError' || name === 'OverconstrainedError')
    return 'مفيش مايك متاح على الجهاز ده. وصّل مايك أو استخدم ملف صوت من الزرار اللي تحت.';
  if (name === 'NotReadableError' || name === 'AbortError')
    return 'المايك مشغول بتطبيق تاني. اقفل البرنامج التاني وجرّب تاني.';
  return 'مش قادر أفتح المايك: ' + ((err && err.message) || name || 'سبب غير معروف');
}

function micError(msg){
  recording = false;
  clearInterval(tick);
  el('timer').textContent = '00:00';
  el('rec').textContent = '● ابدأ التسجيل';
  statusEl.textContent = 'التسجيل مشتغلش';
  statusEl.className = 'pill warn';
  latEl.textContent = msg;
}

async function startSegmenter(){
  audioCtx = new (window.AudioContext || window.webkitAudioContext)({ sampleRate: 16000 });
  srcNode = audioCtx.createMediaStreamSource(stream);
  procNode = audioCtx.createScriptProcessor(1024, 1, 1);
  const blockMs = 1024 / audioCtx.sampleRate * 1000;
  resetUtt();
  procNode.onaudioprocess = (ev) => {
    const inp = ev.inputBuffer.getChannelData(0);
    let sum = 0; for (let i=0;i<inp.length;i++) sum += inp[i]*inp[i];
    const rms = Math.sqrt(sum / inp.length);
    pcm.push(new Float32Array(inp)); uttSamples += inp.length; totalSamples += inp.length;
    frameRms.push(rms); framePos.push(uttSamples);
    if (frameRms.length > 400) { frameRms.shift(); framePos.shift(); }
    if (calMs < CAL_MS) { cal.push(rms); calMs += blockMs; return; }
    const thr = Math.max(noiseFloor, 0.008);
    if (rms > thr) { speechSeen = true; quietMs = 0; } else if (speechSeen) { quietMs += blockMs; }
    const uttMs = uttSamples / audioCtx.sampleRate * 1000;
    if (speechSeen && quietMs >= QUIET_MS && uttMs >= MIN_UTT_MS) cutUtt(null);
    else if (uttMs >= MAX_UTT_MS) {
      const back = Math.floor(SEARCH_MS / blockMs);
      const tail = frameRms.slice(-back), pos = framePos.slice(-back);
      let k = 0; for (let i=1;i<tail.length;i++) if (tail[i] < tail[k]) k = i;
      cutUtt(pos.length ? pos[k] : null);
    }
  };
  srcNode.connect(procNode); procNode.connect(audioCtx.destination);
  setTimeout(() => {
    if (!cal.length) return;
    const sorted = cal.slice().sort((a,b)=>a-b);
    noiseFloor = Math.min(0.05, sorted[Math.floor(sorted.length/2)] * 1.8 + 0.003);
  }, CAL_MS + 100);
}

function resetUtt(){ pcm = []; frameRms = []; framePos = []; quietMs = 0; speechSeen = false; uttSamples = 0; }

function cutUtt(atSample){
  const total = pcm.reduce((n,a)=>n+a.length, 0);
  let keep = (atSample != null && atSample > 0 && atSample < total) ? atSample : Math.max(0, total - Math.round(0.25*16000));
  if (keep < 1600) { resetUtt(); return; }
  const merged = new Float32Array(keep); let off = 0;
  for (const a of pcm){ if (off >= keep) break; const n = Math.min(a.length, keep-off); merged.set(a.subarray(0,n), off); off += n; }
  resetUtt();
  queue.push(merged); pump();
}

async function pump(){
  if (sending) return;
  sending = true;
  while (queue.length) {
    const audio = queue.shift();
    const t0 = performance.now();
    const done = new Promise(resolve => {
      const handler = (e) => { if (e.data.type === 'text' || e.data.type === 'error') { worker.removeEventListener('message', handler); resolve(e.data); } };
      worker.addEventListener('message', handler);
      worker.postMessage({ type: 'transcribe', audio, seq: seq++ }, [audio.buffer]);
    });
    const res = await done;
    if (res.type === 'text') onChunkText(res);
    else statusEl.textContent = 'خطأ: ' + res.error;
  }
  sending = false;
}

async function stopRec(){
  recording = false;
  if (pcm.length && speechSeen) cutUtt(null);
  try { procNode.disconnect(); srcNode.disconnect(); } catch(e){}
  try { await audioCtx.close(); } catch(e){}
  stream.getTracks().forEach(t=>t.stop());
  clearInterval(tick);
  el('rec').textContent = '● ابدأ التسجيل';
  while (queue.length || sending) await new Promise(r=>setTimeout(r,150));
  finishNote();
}

// مقطع محفوظ للتجربة (نفس المسار بدون مايك)
el('demo').onclick = async () => {
  statusEl.textContent = 'بنقرا المقطع';
  rawText=''; fixedText=''; seq=0;
  const buf = await (await fetch('./clip12.wav')).arrayBuffer();
  const ctx = new OfflineAudioContext(1, 16000, 16000);
  const dec = await ctx.decodeAudioData(buf);
  const audio = Float32Array.from(dec.getChannelData(0));
  queue.push(audio); await pump();
};

el('file').onchange = async (e) => {
  const f = e.target.files[0]; if (!f) return;
  const buf = await f.arrayBuffer();
  const ctx = new OfflineAudioContext(1, 16000, 16000);
  const dec = await ctx.decodeAudioData(buf);
  const audio = Float32Array.from(dec.getChannelData(0));
  rawText=''; fixedText=''; seq=0;
  queue.push(audio); await pump();
};

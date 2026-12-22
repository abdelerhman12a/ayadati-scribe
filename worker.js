import { pipeline, env } from './vendor/transformers.js';
// الموديل بيتحمّل من Hugging Face مرة واحدة وبيتخزن في المتصفح (الصوت مش بيطلع)
env.allowLocalModels = false;
env.allowRemoteModels = true;
env.useBrowserCache = true;
// مسارات الـ wasm المحلية — من غيرها بيروح على CDN وبطيء
try {
  env.backends.onnx.wasm.wasmPaths = './vendor/';
  env.backends.onnx.wasm.numThreads = 1;
} catch (e) {}

let asr = null, current = null;

self.onmessage = async (e) => {
  const msg = e.data;
  if (msg.type === 'load') {
    if (current === msg.model && asr) { self.postMessage({type:'ready', model: msg.model}); return; }
    try {
      const t0 = performance.now();
      asr = await pipeline('automatic-speech-recognition', msg.model, {
        quantized: true,
        progress_callback: (p) => self.postMessage({type:'progress', payload:p})
      });
      current = msg.model;
      self.postMessage({type:'ready', model: msg.model, seconds: +((performance.now()-t0)/1000).toFixed(1)});
    } catch (err) {
      self.postMessage({type:'error', error: String(err)});
    }
    return;
  }
  if (msg.type === 'transcribe') {
    if (!asr) { self.postMessage({type:'error', error:'الموديل لسه مش جاهز'}); return; }
    try {
      const t0 = performance.now();
      const out = await asr(msg.audio, {language:'ar', task:'transcribe'});
      self.postMessage({type:'text', seq: msg.seq, text: (out.text||'').trim(),
                        seconds: +((performance.now()-t0)/1000).toFixed(2)});
    } catch (err) {
      self.postMessage({type:'error', error: String(err)});
    }
  }
};

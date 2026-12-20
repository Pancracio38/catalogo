// Reconocimiento de voz dentro de la app (Whisper), para navegadores sin dictado propio, como Opera.
// El modelo se descarga una sola vez y queda guardado en el navegador.
import { pipeline, env } from 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@4.3.2/dist/transformers.min.js';
env.allowLocalModels = false;

const MODEL = 'onnx-community/whisper-base';
let asr = null;
function load() {
  if (!asr) asr = pipeline('automatic-speech-recognition', MODEL, {
    dtype: 'q8', device: 'wasm',
    progress_callback: p => { if (p.status === 'progress' || p.status === 'done') postMessage({t: 'progress', file: p.file, loaded: p.loaded, total: p.total, done: p.status === 'done'}); }
  }).catch(e => { asr = null; throw e; });
  return asr;
}
onmessage = async e => {
  const {t, id, audio} = e.data;
  try {
    if (t === 'load') { await load(); postMessage({t: 'ready'}); }
    else if (t === 'run') {
      const run = await load();
      const out = await run(audio, {language: 'spanish', task: 'transcribe', chunk_length_s: 30});
      postMessage({t: 'text', id, text: (out && out.text || '').trim()});
    }
  } catch (err) { postMessage({t: 'error', id, msg: String(err && err.message || err)}); }
};

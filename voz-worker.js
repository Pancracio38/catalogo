// Reconocimiento de voz dentro de la app (Whisper), para navegadores sin dictado propio, como Opera.
// El modelo se descarga una sola vez y queda guardado en el navegador.
// Se le da un "vocabulario" (marcas y productos, o ejemplos de precios) para que reconozca mejor esas palabras.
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
async function transcribe(audio, prompt) {
  const p = await load();
  if (!prompt) return ((await p(audio, {language: 'spanish', task: 'transcribe'})).text || '').trim();
  const tok = p.tokenizer, gc = p.model.generation_config || {};
  const one = s => { const r = tok.encode(s, {add_special_tokens: false}); return r.length === 1 ? r[0] : null; };
  const pre = tok.encode(' ' + prompt.trim(), {add_special_tokens: false}).slice(-200);
  const init = [one('<|startofprev|>'), ...pre, gc.decoder_start_token_id ?? one('<|startoftranscript|>'), gc.lang_to_id?.['<|es|>'] ?? one('<|es|>'), gc.task_to_id?.transcribe ?? one('<|transcribe|>'), gc.no_timestamps_token_id ?? one('<|notimestamps|>')];
  if (init.some(x => x == null)) return ((await p(audio, {language: 'spanish', task: 'transcribe'})).text || '').trim();
  const inputs = await p.processor(audio);
  const out = await p.model.generate({...inputs, decoder_input_ids: init, max_new_tokens: 60});
  const ids = (out.tolist ? out.tolist() : out)[0].map(Number).slice(init.length);
  return tok.decode(ids, {skip_special_tokens: true}).trim();
}
onmessage = async e => {
  const {t, id, audio, prompt} = e.data;
  try {
    if (t === 'load') { await load(); postMessage({t: 'ready'}); }
    else if (t === 'run') postMessage({t: 'text', id, text: await transcribe(audio, prompt)});
  } catch (err) { postMessage({t: 'error', id, msg: String(err && err.message || err)}); }
};

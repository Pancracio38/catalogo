'use strict';
{
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const norm = s => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const newId = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2));
const fmt = n => n == null || n === '' || isNaN(n) ? 'Sin precio' : 'S/ ' + Number(n).toLocaleString('es-PE', {minimumFractionDigits: 2, maximumFractionDigits: 2});
const ls = {get: k => { try { return localStorage.getItem(k); } catch { return null; } }, set: (k, v) => { try { localStorage.setItem(k, v); } catch {} }};

let items = [], query = '', cat = '', sort = ls.get('catalogo.sort') || 'az', current = null;
$('sort').value = sort;

/* ================= Base de datos (IndexedDB, en el propio celular) ================= */
const idb = new Promise((res, rej) => {
  const r = indexedDB.open('catalogo', 1);
  r.onupgradeneeded = () => r.result.createObjectStore('productos', {keyPath: 'id'});
  r.onsuccess = () => res(r.result);
  r.onerror = () => rej(r.error);
});
const tx = (mode, fn) => idb.then(d => new Promise((res, rej) => {
  const t = d.transaction('productos', mode), s = t.objectStore('productos'); let out;
  const q = fn(s); if (q) q.onsuccess = () => out = q.result;
  t.oncomplete = () => res(out); t.onerror = t.onabort = () => rej(t.error || new Error('No se pudo guardar'));
}));
async function load() {
  try { items = await tx('readonly', s => s.getAll()) || []; }
  catch (e) { items = []; $('count').textContent = 'No se pudo abrir el catálogo en este navegador.'; return; }
  render();
}
async function put(p) {
  await tx('readwrite', s => s.put(p));
  const i = items.findIndex(x => x.id === p.id); i >= 0 ? items[i] = p : items.push(p);
  render();
  if (navigator.storage && navigator.storage.persist && !ls.get('catalogo.persist')) { ls.set('catalogo.persist', '1'); navigator.storage.persist().catch(() => {}); }
}
async function del(p) {
  await tx('readwrite', s => s.delete(p.id));
  items = items.filter(x => x.id !== p.id); render();
}

/* ================= Fotos ================= */
const urls = new Map();
function imgSrc(p) {
  if (p.foto instanceof Blob) {
    const c = urls.get(p.id);
    if (c && c.blob === p.foto) return c.url;
    if (c) URL.revokeObjectURL(c.url);
    const url = URL.createObjectURL(p.foto); urls.set(p.id, {blob: p.foto, url}); return url;
  }
  return /^https:\/\//.test(p.fotoUrl || '') ? p.fotoUrl : '';
}
function shrink(blob, max) {
  return new Promise((res, rej) => {
    const u = URL.createObjectURL(blob), im = new Image();
    im.onload = () => {
      const s = Math.min(1, max / Math.max(im.width, im.height));
      const cv = document.createElement('canvas'); cv.width = Math.round(im.width * s); cv.height = Math.round(im.height * s);
      const g = cv.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, cv.width, cv.height); g.drawImage(im, 0, 0, cv.width, cv.height); URL.revokeObjectURL(u);
      cv.toBlob(b => b ? res(b) : rej(new Error('No se pudo leer la imagen')), 'image/jpeg', .84);
    };
    im.onerror = () => { URL.revokeObjectURL(u); rej(new Error('No se pudo leer la imagen')); };
    im.src = u;
  });
}
const withTimeout = (ms, fn) => { const ac = new AbortController(), t = setTimeout(() => ac.abort(), ms); return fn(ac.signal).finally(() => clearTimeout(t)); };
const getJSON = (url, sig) => fetch(url, {signal: sig}).then(r => { if (!r.ok) throw new Error(r.status); return r.json(); });

/* Búsqueda de imágenes en internet: Open Food Facts (productos con marca),
   Wikipedia en español y Wikimedia Commons (objetos en general). */
const STOP = new Set('de del la las el los con sin para por una uno unos unas en y x marca tipo precio soles sol pack paquete bolsa caja botella lata frasco'.split(' '));
const UNIT = /\b\d+(?:[.,]\d+)?\s*(?:ml|cc|l|lt|lts|litros?|kg|kilos?|g|gr|grs|gramos?|un|und|unid|unidades|pzas?|piezas?|oz|cm|mm|m|metros?|x|%|pulg(?:adas)?|w|v)\b/gi;
function cleanQuery(name) { return name.replace(UNIT, ' ').replace(/\b\d+\b/g, ' ').replace(/[^\p{L}\p{N}\s-]/gu, ' ').replace(/\s+/g, ' ').trim(); }
const keyWords = q => norm(q).split(/[^a-z0-9ñ]+/).filter(w => w.length >= 3 && !STOP.has(w));
const hits = (words, text) => { const t = norm(text); return words.filter(w => t.includes(w)).length; };
async function searchImages(name) {
  const q = cleanQuery(name); const words = keyWords(q);
  if (!words.length) return [];
  const enc = encodeURIComponent;
  const need = Math.max(1, Math.ceil(words.length / 2));
  const off = withTimeout(9000, sig => getJSON(`https://search.openfoodfacts.org/search?q=${enc(q)}&page_size=12&fields=product_name,brands,image_front_url,image_front_small_url`, sig))
    .then(j => (j.hits || []).filter(h => h.image_front_url).map(h => {
      const title = [h.product_name, ...(Array.isArray(h.brands) ? h.brands : [h.brands || ''])].join(' ').replace(/xx:/g, '');
      return {src: h.image_front_url, thumb: h.image_front_small_url || h.image_front_url, from: 'Open Food Facts', score: hits(words, title)};
    }).filter(h => h.score >= need).sort((a, b) => b.score - a.score));
  const wiki = withTimeout(9000, sig => getJSON(`https://es.wikipedia.org/w/api.php?action=query&format=json&origin=*&generator=search&gsrsearch=${enc(q)}&gsrlimit=5&prop=pageimages&piprop=thumbnail&pithumbsize=600`, sig))
    .then(j => Object.values(j.query?.pages || {}).sort((a, b) => a.index - b.index).filter(p => p.thumbnail && hits(words, p.title) >= 1 && !/\.svg/i.test(p.thumbnail.source))
      .map(p => ({src: p.thumbnail.source, thumb: p.thumbnail.source, from: 'Wikipedia'})));
  const commons = withTimeout(9000, sig => getJSON(`https://commons.wikimedia.org/w/api.php?action=query&format=json&origin=*&generator=search&gsrnamespace=6&gsrsearch=${enc(q)}&gsrlimit=8&prop=imageinfo&iiprop=url|mime&iiurlwidth=600`, sig))
    .then(j => Object.values(j.query?.pages || {}).sort((a, b) => a.index - b.index).filter(p => /jpe?g|png|webp/.test(p.imageinfo?.[0]?.mime || ''))
      .map(p => ({src: p.imageinfo[0].thumburl, thumb: p.imageinfo[0].thumburl, from: 'Wikimedia Commons'})));
  const all = (await Promise.allSettled([off, wiki, commons])).flatMap(r => r.status === 'fulfilled' ? r.value : []);
  const seen = new Set(), out = [];
  for (const c of all) if (c.src && !seen.has(c.src)) { seen.add(c.src); out.push(c); }
  if (!out.length && words.length > 2) return searchImages(words.slice(0, 2).join(' '));
  return out.slice(0, 10);
}
async function fetchImage(src) {
  const b = await withTimeout(12000, sig => fetch(src, {signal: sig}).then(r => { if (!r.ok) throw new Error(r.status); return r.blob(); }));
  if (!/^image\//.test(b.type)) throw new Error('no es imagen');
  return b.size > 400000 ? shrink(b, 900) : b;
}
/* Pone la primera imagen encontrada a un producto ya guardado (por si se guardó antes de terminar la búsqueda) */
async function autoPhoto(p) {
  if (p.foto || p.fotoUrl || p.noAuto || !navigator.onLine) return false;
  try {
    const c = (await searchImages(p.name))[0]; if (!c) return false;
    const fresh = items.find(x => x.id === p.id); if (!fresh || fresh.foto || fresh.fotoUrl || fresh.noAuto) return false;
    let blob = null; try { blob = await fetchImage(c.src); } catch {}
    await put({...fresh, ...(blob ? {foto: blob} : {fotoUrl: c.src}), fotoDe: c.from});
    return true;
  } catch { return false; }
}

/* ================= Entender lo dicho: nombre y precio ================= */
const W = {cero:0,un:1,uno:1,una:1,dos:2,tres:3,cuatro:4,cinco:5,seis:6,siete:7,ocho:8,nueve:9,diez:10,once:11,doce:12,trece:13,catorce:14,quince:15,dieciseis:16,diecisiete:17,dieciocho:18,diecinueve:19,veinte:20,veintiun:21,veintiuno:21,veintidos:22,veintitres:23,veinticuatro:24,veinticinco:25,veintiseis:26,veintisiete:27,veintiocho:28,veintinueve:29,treinta:30,cuarenta:40,cincuenta:50,sesenta:60,setenta:70,ochenta:80,noventa:90,cien:100,ciento:100,doscientos:200,trescientos:300,cuatrocientos:400,quinientos:500,seiscientos:600,setecientos:700,ochocientos:800,novecientos:900,mil:1000};
function wordsToDigits(text) {
  const out = []; let run = [];
  const numOf = r => { let total = 0, cur = 0; for (const k of r) { if (k === 'y') continue; const v = W[k]; if (v === 1000) { total += (cur || 1) * 1000; cur = 0; } else cur += v; } return String(total + cur); };
  const flush = () => {
    const tail = []; while (run.length && run[run.length - 1].k === 'y') tail.unshift(run.pop().raw);
    if (run.length) out.push(numOf(run.map(r => r.k)));
    out.push(...tail); run = [];
  };
  for (const tok of text.split(/\s+/).filter(Boolean)) {
    const punct = (tok.match(/[.,;:!?]+$/) || [''])[0], k = norm(tok).replace(/[.,;:!?]+$/, '');
    if (k in W && k !== 'un' && k !== 'una') { /* "un/una" se quedan como palabra ("una caja") */ run.push({k, raw: tok}); if (punct) { flush(); out[out.length - 1] += punct; } }
    else if (k === 'y' && run.length) run.push({k, raw: tok});
    else { flush(); out.push(tok); }
  }
  flush();
  return out.join(' ');
}
const CUR = '(?:soles?|s\\/\\.?|pesos?|d[oó]lares?|lucas?)';
function parse(raw) {
  let t = wordsToDigits(String(raw).replace(/\s+/g, ' ').trim());
  // "12 con 50", "12 soles con 50 céntimos", "12 soles 50" -> 12.50
  t = t.replace(new RegExp(`(\\d+)\\s*${CUR}?\\s+con\\s+(\\d{1,2})(?:\\s*c[eé]ntimos?)?\\b`, 'gi'), (m, a, b) => a + '.' + b.padStart(2, '0') + ' soles');
  t = t.replace(new RegExp(`(\\d+)\\s*(${CUR})\\s+(\\d{1,2})(?:\\s*c[eé]ntimos?)?\\s*$`, 'i'), (m, a, c, b) => a + '.' + b.padStart(2, '0') + ' soles');
  const re = new RegExp(`(s\\/\\.?\\s*|\\$\\s*)?(\\d{1,3}(?:[.,]\\d{3})+(?:[.,]\\d{1,2})?|\\d+(?:[.,]\\d{1,2})?)(\\s*${CUR}(?![a-z]))?`, 'gi');
  const ms = [...t.matchAll(re)];
  if (!ms.length) return {name: clean(t), price: null};
  const after = m => t.slice(m.index + m[0].length);
  const score = m => (m[1] ? 3 : 0) + (m[3] ? 3 : 0)
    + (/(precio|cuesta|vale|a|en|por|sale|esta|está|es)\s*:?\s*$/i.test(t.slice(0, m.index)) ? 1 : 0)
    + (m.index + m[0].length >= t.replace(/[\s.,;:!?]+$/, '').length ? 1 : 0)
    - (/^\s*(ml|cc|l|lt|lts|litros?|kg|kilos?|g|gr|grs|gramos?|un|und|unid|unidades|pzas?|piezas?|cm|mm|m|metros?|oz|x|%|pulg(adas)?|w|v|watts?|voltios?)\b/i.test(after(m)) ? 6 : 0)
    - (/(x|de|por)\s*$/i.test(t.slice(0, m.index)) && !m[1] && !m[3] ? 1 : 0);
  let best = null, bs = -99;
  for (const m of ms) { const s = score(m); if (s >= bs) { best = m; bs = s; } }
  if (bs < 0) return {name: clean(t), price: null};
  let num = best[2];
  if (/^\d{1,3}([.,]\d{3})+$/.test(num)) num = num.replace(/[.,]/g, '');
  else if (/[.,]\d{3}[.,]\d{1,2}$/.test(num)) num = num.replace(/[.,](?=\d{3}[.,])/g, '');
  num = num.replace(',', '.');
  const name = t.slice(0, best.index) + ' ' + after(best);
  return {name: clean(name), price: parseFloat(num)};
}
function clean(s) {
  s = s.replace(/\s+/g, ' ').trim().replace(/^(?:agrega(?:r)?|anota(?:r)?|apunta(?:r)?|producto)\b\s*:?\s*/i, '');
  for (let i = 0; i < 5; i++) s = s.replace(/[\s,;:.\-]*(?:\b(?:el precio es|precio|cuesta|vale|sale|a|en|por|de|y|con|son|es|está|esta|soles?)\b)?[\s,;:.\-]*$/i, '').trim();
  return s ? s.charAt(0).toUpperCase() + s.slice(1) : '';
}

/* ================= Vista ================= */
function matches(p, words) { const h = norm([p.name, p.cat, p.desc, p.price != null ? p.price.toFixed(2) : ''].join(' ')); return words.every(w => h.includes(w)); }
function hl(text, words) {
  if (!words.length) return esc(text);
  const n = norm(text); if (n.length !== text.length) return esc(text);
  const marks = [];
  for (const w of words) { let i = n.indexOf(w); while (i >= 0) { marks.push([i, i + w.length]); i = n.indexOf(w, i + w.length); } }
  marks.sort((a, b) => a[0] - b[0]); let out = '', pos = 0;
  for (const [a, b] of marks) { if (a < pos) continue; out += esc(text.slice(pos, a)) + '<mark>' + esc(text.slice(a, b)) + '</mark>'; pos = b; }
  return out + esc(text.slice(pos));
}
function render() {
  const words = norm(query).split(/\s+/).filter(Boolean);
  let list = items.filter(p => (!cat || p.cat === cat) && matches(p, words));
  const pr = p => p.price == null ? Infinity : p.price;
  const cmp = {az: (a, b) => a.name.localeCompare(b.name, 'es'), new: (a, b) => (b.created || 0) - (a.created || 0), lo: (a, b) => pr(a) - pr(b), hi: (a, b) => (b.price ?? -1) - (a.price ?? -1)}[sort] || ((a, b) => 0);
  const w0 = words.join(' ');
  list.sort((a, b) => (w0 ? norm(b.name).startsWith(w0) - norm(a.name).startsWith(w0) : 0) || cmp(a, b));
  const cats = [...new Set(items.map(p => p.cat).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'es'));
  if (cat && !cats.includes(cat)) cat = '';
  $('chips').innerHTML = cats.length ? ['', ...cats].map(c => `<button class="chip" type="button" data-cat="${esc(c)}" aria-pressed="${c === cat}">${c ? esc(c) : 'Todas'}</button>`).join('') : '';
  $('cats').innerHTML = cats.map(c => `<option value="${esc(c)}">`).join('');
  $('count').textContent = items.length ? (list.length === items.length ? `${items.length} producto${items.length === 1 ? '' : 's'}` : `${list.length} de ${items.length} productos`) : 'Catálogo vacío';
  if (!items.length) { $('grid').innerHTML = `<div class="empty"><strong>Todavía no hay productos</strong>Toca <b>Agregar producto</b> y di el nombre y el precio.</div>`; return; }
  if (!list.length) { $('grid').innerHTML = `<div class="empty"><strong>Nada con “${esc(query)}”</strong>Prueba con otra palabra o agrégalo como producto nuevo.</div>`; return; }
  $('grid').innerHTML = list.map(p => {
    const src = imgSrc(p);
    return `<button class="card" type="button" data-id="${esc(p.id)}"><div class="ph${src ? '' : ' none'}">${src ? `<img src="${esc(src)}" alt="" loading="lazy">` : `<b>${esc((p.name || '?').trim().charAt(0).toUpperCase())}</b>`}</div>
      <div class="cb">${p.cat ? `<span class="cat">${hl(p.cat, words)}</span>` : ''}<h3>${hl(p.name, words)}</h3><span class="price">${esc(fmt(p.price))}</span>${p.desc ? `<p class="desc">${hl(p.desc, words)}</p>` : ''}</div></button>`;
  }).join('');
}

/* ================= Ficha del producto ================= */
function openView(p) {
  current = p;
  const src = imgSrc(p);
  $('vImg').className = 'big' + (src ? '' : ' none');
  $('vImg').innerHTML = src ? `<img src="${esc(src)}" alt="">` : `<b>${esc((p.name || '?').charAt(0).toUpperCase())}</b>`;
  $('vCat').textContent = p.cat || '';
  $('vName').textContent = p.name;
  $('vPrice').textContent = fmt(p.price);
  $('vDesc').textContent = p.desc || '';
  const d = t => t ? new Date(t).toLocaleDateString('es-PE', {day: 'numeric', month: 'long', year: 'numeric'}) : '';
  $('vMeta').textContent = 'Anotado el ' + d(p.created) + (p.updated && p.updated - p.created > 60000 ? ' · editado el ' + d(p.updated) : '') + (p.fotoDe ? ' · imagen: ' + p.fotoDe : '');
  if (!$('view').open) $('view').showModal();
}

/* ================= Agregar / editar ================= */
// img: {k:'keep'} | {k:'none'} | {k:'mine', blob, url} | {k:'web', c}
let reopen = false, img = {k: 'keep'}, imgManual = false, cands = [], searchGen = 0, searchT;
function openEdit(p, back) {
  reopen = !!back; current = p || null; imgManual = !!p; cands = []; img = {k: 'keep'};
  $('eTitle').textContent = p ? 'Editar producto' : 'Agregar producto';
  $('voiceBox').hidden = !!p;
  $('said').value = ''; $('eMsg').textContent = ''; $('vState').textContent = '';
  $('fName').value = p?.name || ''; $('fPrice').value = p?.price != null ? p.price.toFixed(2) : ''; $('fCat').value = p?.cat || cat || ''; $('fDesc').value = p?.desc || '';
  const src = p ? imgSrc(p) : '';
  setThumb(src, p?.fotoDe ? 'Imagen: ' + p.fotoDe : (src ? 'Tu foto' : (p ? 'Sin foto' : 'Al escribir el nombre busco una imagen en internet.')));
  paintAlts(); $('gLink').hidden = true; showSug([]);
  $('edit').showModal();
  if (!p && engine) startDict('add'); else if (!p) $('fName').focus();
}
function setThumb(src, note) {
  $('thumb').innerHTML = src ? `<img src="${esc(src)}" alt="Imagen del producto">` : 'Sin foto';
  $('isrc').textContent = note || '';
  $('noImg').hidden = !src;
}
function paintAlts() {
  $('alts').hidden = cands.length < 2;
  $('alts').innerHTML = cands.map((c, i) => `<button class="alt" type="button" data-i="${i}" aria-pressed="${img.k === 'web' && img.c === c}" aria-label="Usar imagen ${i + 1}"><img src="${esc(c.thumb)}" alt="" loading="lazy"></button>`).join('');
}
function useCand(c) { img = {k: 'web', c}; setThumb(c.thumb, 'Imagen de internet (' + c.from + '). Toca otra abajo si no es la correcta.'); paintAlts(); }
async function webSearch(force) {
  const name = $('fName').value.trim();
  clearTimeout(searchT);
  if (name.length < 3) return;
  if (!navigator.onLine) { if (force) $('isrc').textContent = 'Sin internet: no puedo buscar imágenes ahora.'; return; }
  const gen = ++searchGen;
  $('isrc').textContent = 'Buscando imagen…';
  const g = $('gLink'); g.href = 'https://www.google.com/search?tbm=isch&q=' + encodeURIComponent(name); g.hidden = false;
  let list = [];
  try { list = await searchImages(name); } catch {}
  if (gen !== searchGen) return;
  cands = list;
  if (!list.length) { if (img.k !== 'mine') $('isrc').textContent = 'No encontré una imagen. Puedes poner tu propia foto.'; paintAlts(); return; }
  if (force || !imgManual) useCand(list[0]); else { $('isrc').textContent = 'Encontré imágenes: toca una para usarla.'; paintAlts(); }
}
function nameChanged() {
  if (imgManual || current) return; // al editar no se cambia la foto sola
  clearTimeout(searchT); searchT = setTimeout(() => webSearch(false), 1100);
}
function fillFromSaid() {
  const {name, price} = parse($('said').value);
  if (name && name !== $('fName').value) { $('fName').value = name; nameChanged(); }
  if (price != null && !isNaN(price)) $('fPrice').value = price.toFixed(2);
  $('eMsg').textContent = '';
}
$('said').addEventListener('input', fillFromSaid);
$('fName').addEventListener('input', () => { showSug([]); nameChanged(); });
$('sug').onclick = e => { const b = e.target.closest('[data-sug]'); if (b) { $('fName').value = clean(b.dataset.sug); showSug([]); nameChanged(); } };
$('webBtn').onclick = () => { imgManual = false; webSearch(true); };
$('alts').onclick = e => { const b = e.target.closest('.alt'); if (b) { imgManual = true; useCand(cands[+b.dataset.i]); } };
$('fImg').onchange = async e => {
  const f = e.target.files[0]; e.target.value = ''; if (!f) return;
  try { const blob = await shrink(f, 1200); const old = img.k === 'mine' && img.url; img = {k: 'mine', blob, url: URL.createObjectURL(blob)}; if (old) URL.revokeObjectURL(old); imgManual = true; searchGen++; setThumb(img.url, 'Tu foto'); paintAlts(); }
  catch (err) { $('eMsg').textContent = err.message; }
};
$('noImg').onclick = () => { img = {k: 'none'}; imgManual = true; searchGen++; setThumb('', 'Sin foto'); paintAlts(); };
// pegar una imagen copiada (por ejemplo desde Google Imágenes) con Ctrl+V o "Pegar"
$('edit').addEventListener('paste', async e => {
  const f = [...(e.clipboardData?.items || [])].find(i => i.type.startsWith('image/'))?.getAsFile(); if (!f) return;
  e.preventDefault(); const blob = await shrink(f, 1200).catch(() => null); if (!blob) return;
  img = {k: 'mine', blob, url: URL.createObjectURL(blob)}; imgManual = true; searchGen++; setThumb(img.url, 'Imagen pegada'); paintAlts();
});
$('form').onsubmit = async e => {
  e.preventDefault();
  stopDict(true);
  if ($('said').value.trim() && !$('fName').value.trim()) fillFromSaid();
  const name = $('fName').value.trim();
  if (!name) { $('eMsg').textContent = 'Falta el nombre del producto.'; $('fName').focus(); return; }
  const pv = $('fPrice').value.trim().replace(/^s\/\.?|[\s$]/gi, '').replace(',', '.');
  const price = pv === '' ? null : Math.round(parseFloat(pv) * 100) / 100;
  if (pv !== '' && isNaN(price)) { $('eMsg').textContent = 'El precio no es un número.'; $('fPrice').focus(); return; }
  const now = Date.now(), was = current;
  const p = {...(was || {}), id: was?.id || newId(), name, price, cat: $('fCat').value.trim(), desc: $('fDesc').value.trim(), created: was?.created || now, updated: now};
  $('saveBtn').disabled = true; $('saveBtn').textContent = 'Guardando…';
  try {
    if (img.k === 'none') { delete p.foto; delete p.fotoUrl; delete p.fotoDe; p.noAuto = true; }
    else if (img.k === 'mine') { p.foto = img.blob; delete p.fotoUrl; delete p.fotoDe; delete p.noAuto; }
    else if (img.k === 'web') {
      delete p.noAuto; p.fotoDe = img.c.from;
      try { p.foto = await fetchImage(img.c.src); delete p.fotoUrl; } catch { delete p.foto; p.fotoUrl = img.c.src; }
    }
    searchGen++;
    await put(p);
    $('edit').close();
    if (was && reopen) openView(p);
    if (!was) {
      toast(`“${name}” agregado`, 'Agregar otro', () => openEdit(null));
      if (!p.foto && !p.fotoUrl && !p.noAuto) autoPhoto(p);
    } else toast('Cambios guardados');
  } catch (err) { $('eMsg').textContent = 'No se pudo guardar: ' + (err && err.message || err); }
  finally { $('saveBtn').disabled = false; $('saveBtn').textContent = 'Guardar producto'; }
};

/* ================= Corregir lo escuchado con el diccionario de productos y marcas ================= */
// Clave "fonética" del español: así "asaite" y "aceite", o "dombitorio" y "Don Vittorio", quedan cerca.
function fkey(s) {
  return norm(s).replace(/[^a-z0-9ñ]/g, '').replace(/ch/g, 'C').replace(/ll/g, 'y').replace(/qu/g, 'k').replace(/c(?=[ei])/g, 's').replace(/c/g, 'k')
    .replace(/z/g, 's').replace(/v/g, 'b').replace(/h/g, '').replace(/g(?=[ei])/g, 'j').replace(/x/g, 'ks').replace(/w/g, 'u').replace(/ñ/g, 'n').replace(/y$/, 'i').replace(/(.)\1+/g, '$1');
}
function lev(a, b) {
  if (a === b) return 0; const m = a.length, n = b.length; if (!m || !n) return m || n;
  let prev = Array.from({length: n + 1}, (_, j) => j);
  for (let i = 1; i <= m; i++) { const cur = [i]; for (let j = 1; j <= n; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); prev = cur; }
  return prev[n];
}
const sim = (a, b) => 1 - lev(a, b) / Math.max(a.length, b.length, 1);
const STOPW = new Set(['de', 'del', 'con', 'la', 'el', 'los', 'las', 'y', 'en', 'a', 'al', 'para', 'sin', 'un', 'una', 'su', 'por']);
let lexCache = null, lexN = -1;
function lexicon() {
  if (lexCache && lexN === items.length) return lexCache;
  const L = window.LEXICO || {productos: [], marcas: []}, map = new Map();
  const add = (text, kind) => { const k = fkey(text); if (k.length >= 3 && !map.has(k)) map.set(k, {text, kind, k}); };
  L.productos.forEach(w => add(w, 'prod'));
  L.marcas.forEach(w => add(w, 'marca'));
  // palabras de tus productos (con su forma escrita, por ejemplo marcas que no están en la lista)
  for (const p of items) for (const w of String(p.name).split(/\s+/)) if (/^[\p{L}]{4,}$/u.test(w) && !STOPW.has(norm(w))) add(w, /^\p{Lu}/u.test(w) ? 'marca' : 'prod');
  lexCache = [...map.values()]; lexN = items.length; return lexCache;
}
function bestMatch(raw, afterProduct, kinds, first) {
  const k = fkey(raw); if (k.length < 3) return null;
  let best = null, bs = 0;
  for (const e of lexicon()) {
    if (kinds && !kinds.includes(e.kind)) continue;
    if (Math.abs(e.k.length - k.length) > Math.max(3, e.k.length * 0.5)) continue;
    const s = sim(k, e.k);
    const need = e.k === k ? 0 : e.k.length < 5 ? 0.8 : (afterProduct && e.kind === 'marca' ? 0.55 : first && e.kind === 'prod' ? 0.6 : 0.7);
    if (s >= need && s > bs) { bs = s; best = {...e, score: s}; }
  }
  return best;
}
// recorre las palabras y reemplaza grupos de 1 a 3 palabras por la entrada del diccionario más parecida
function corregir(text) {
  const words = String(text).replace(/[.,;:!?]+/g, ' ').split(/\s+/).filter(Boolean), out = [];
  let i = 0, afterProd = false, slot = null;
  while (i < words.length) {
    if (/\d/.test(words[i])) { out.push(words[i]); i++; continue; }
    let pick = null, used = 1;
    for (let len = Math.min(3, words.length - i); len >= 1; len--) {
      const win = words.slice(i, i + len); if (win.some(w => /\d/.test(w))) continue;
      if (len === 1 && STOPW.has(norm(win[0]))) break;
      const m = bestMatch(win.join(' '), afterProd, null, i === 0 && len > 1);
      if (!m) continue;
      // no "comerse" un "de"/"con" si sin él la palabra ya coincide igual o mejor
      if (len > 1 && STOPW.has(norm(win[0]))) { const m2 = bestMatch(win.slice(1).join(' '), afterProd, null, false); if (m2 && m2.score + 0.05 >= m.score) continue; }
      if (!pick || m.score > pick.score + 0.02 || (m.score >= pick.score - 0.02 && len > used)) { pick = m; used = len; }
    }
    if (pick) {
      const orig = words.slice(i, i + used).join(' ');
      if (pick.kind === 'marca' && !slot) slot = {at: out.length, raw: orig};
      out.push(pick.kind === 'marca' || norm(orig) !== norm(pick.text) ? pick.text : orig);
      afterProd = pick.kind === 'prod'; i += used;
    } else {
      if (afterProd && !slot && !STOPW.has(norm(words[i]))) slot = {at: out.length, raw: words[i]};
      out.push(words[i]); if (!STOPW.has(norm(words[i]))) afterProd = false; i++;
    }
  }
  return {text: out.join(' '), words: out, slot};
}
// otras marcas parecidas para ofrecer "¿Quisiste decir?"
function sugerencias(c) {
  if (!c.slot) return [];
  const k = fkey(c.slot.raw), cur = norm(c.words[c.slot.at]);
  return lexicon().filter(e => e.kind === 'marca' && norm(e.text) !== cur).map(e => ({e, s: sim(k, e.k)})).filter(x => x.s >= 0.45).sort((a, b) => b.s - a.s).slice(0, 3)
    .map(x => { const w = c.words.slice(); w[c.slot.at] = x.e.text; return w.join(' '); });
}
function showSug(list) {
  const el = $('sug');
  el.hidden = !list.length;
  el.innerHTML = list.length ? '<span>¿Quisiste decir?</span>' + list.map(t => `<button type="button" class="chip" data-sug="${esc(t)}">${esc(t.charAt(0).toUpperCase() + t.slice(1))}</button>`).join('') : '';
}

/* ================= Dictado ================= */
// Dos motores: el dictado del navegador (Chrome, Edge, Samsung) y Whisper dentro de la app
// (voz-worker.js) para navegadores como Opera, que tienen la función pero no la hacen funcionar.
const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
const isOpera = /OPR\/|OPT\/|OPX\/|Opera|OPiOS|OPRGX/i.test(navigator.userAgent);
const canRec = !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia && window.MediaRecorder && window.Worker);
let engine = ls.get('catalogo.voz');
if (engine === 'nativo' && !SR) engine = null;
if (engine === 'whisper' && !canRec) engine = null;
if (!engine) engine = SR && !isOpera ? 'nativo' : (canRec ? 'whisper' : '');
const LANGS = ['es-PE', 'es-419', 'es-US', 'es-ES', 'es-MX', ''];
let rec = null, dTarget = null, dBase = '', phase = '', langI = Number(ls.get('catalogo.lang') || 0) || 0, heard = false, started = false, watch = 0;
if (engine) { $('mic').hidden = false; $('qMic').hidden = false; document.querySelectorAll('.fmic').forEach(b => b.hidden = false); }
else $('vHelp').textContent = 'Escribe el nombre y el precio, por ejemplo: “Aceite Primor 900 ml 12.50”. También puedes usar el micrófono de tu teclado.';

// los mensajes del dictado salen dentro de la ventana (un aviso suelto quedaría detrás de ella)
function vSay(msg, bad) {
  if (dTarget === 'q' || !$('edit').open) { if (msg && bad) toast(msg); return; }
  $('vState').textContent = msg || ''; $('vState').classList.toggle('bad', !!bad);
}
function paintMic() {
  const inForm = dTarget === 'name' || dTarget === 'price', what = dTarget === 'price' ? 'el precio' : 'el producto';
  $('mic').classList.toggle('on', inForm && phase === 'listen');
  $('mic').classList.toggle('wait', inForm && (phase === 'prep' || phase === 'think'));
  $('micTxt').textContent = !inForm ? 'Toca para hablar' : phase === 'prep' ? 'Preparando el micrófono…' : phase === 'think' ? 'Entendiendo ' + what + '…' : phase === 'listen' ? 'Di ' + what + '… toca para terminar' : 'Toca para hablar';
  document.querySelectorAll('.fmic').forEach(b => { const me = b.dataset.dict === dTarget; b.classList.toggle('on', me && phase === 'listen'); b.classList.toggle('wait', me && (phase === 'prep' || phase === 'think')); });
  $('fName').classList.toggle('hot', dTarget === 'name' && !!phase);
  $('fPrice').closest('.money').classList.toggle('hot', dTarget === 'price' && !!phase);
  $('qMic').classList.toggle('on', dTarget === 'q' && phase === 'listen');
}
function endDict() { phase = ''; dTarget = null; rec = null; paintMic(); }
let flow = false, gotText = false;
function putText(target, txt) {
  txt = String(txt || '').replace(/\s+/g, ' ').trim();
  if (txt) gotText = true;
  if (target === 'name') {
    // si dijo también el precio con "soles"/"con", se separa; si no, todo es el nombre
    const w = wordsToDigits(txt), r = parse(txt);
    if (r.price != null && /\b(soles?|s\/|lucas?|c[eé]ntimos?|con \d|precio|cuesta|vale)\b/i.test(w)) { $('fName').value = r.name; $('fPrice').value = r.price.toFixed(2); }
    else $('fName').value = clean(w);
    // corrige con el diccionario y ofrece otras marcas parecidas
    const c = corregir($('fName').value);
    if (c.text) $('fName').value = clean(c.text);
    showSug(sugerencias(c));
    nameChanged();
  } else if (target === 'price') {
    const v = parsePrice(txt); if (v != null) $('fPrice').value = v.toFixed(2);
  } else { const v = (dBase + ' ' + txt).trim(); $('q').value = v; query = v; render(); }
}
function parsePrice(raw) {
  const t = wordsToDigits(String(raw)).toLowerCase().replace(/[.!?]+$/, '').replace(/(\d)\s*[-–:]\s*(\d{2})\b/g, '$1 $2').replace(/,(?=\d{1,2}\b)/g, '.');
  const two = t.match(/^\D*?(\d+)\s+(?:soles?\s+)?(?:con\s+)?(\d{1,2})(?:\s*c[eé]ntimos?)?\D*$/);
  if (two) return Number(two[1]) + Number(two[2].padEnd(2, '0').slice(0, 2)) / 100;
  const m = t.match(/(\d+(?:\.\d{1,2})?)/);
  if (m && /c[eé]ntimos?/.test(t) && !/sol/.test(t) && !m[1].includes('.')) return Number(m[1]) / 100;
  const r = parse('precio ' + t).price;
  return r != null ? r : (m ? Number(m[1]) : null);
}
// vocabulario para Whisper: marcas y productos comunes en Perú + lo que ya anotaste
const VOCAB = 'aceite Primor, aceite Cocinero, aceite Ideal, arroz Costeño, arroz Paisana, azúcar rubia, leche Gloria, leche Laive, yogur, fideos Don Vittorio, fideos Molitalia, atún Florida, atún Campomar, Inca Kola, Coca Cola, Pepsi, agua San Luis, agua Cielo, detergente Bolívar, Ariel, Opal, Sapolio, lejía Clorox, jabón, papel higiénico Elite, Suave, galletas Soda Field, Casino, chocolate Sublime, café Altomayo, Nescafé, avena Quaker, harina Blanca Flor, margarina Dorina, mayonesa Alacena, sal Emsal, sillao, vinagre, gaseosa, cerveza Pilsen, Cristal, Cusqueña, un litro, medio kilo, 900 ml, paquete, botella, lata, bolsa';
function promptFor(target) {
  if (target === 'price') return 'Precio en soles.';
  if (target === 'q') return 'Buscar: ' + [...new Set(items.slice(-30).map(p => p.name))].join(', ');
  const mine = [...new Set(items.slice().sort((a, b) => (b.created || 0) - (a.created || 0)).slice(0, 25).map(p => p.name))].join(', ');
  return (VOCAB + (mine ? ', ' + mine : '')).slice(-700);
}
function sayNow(t) { return t === 'price' ? 'Ahora di el precio, por ejemplo “nueve soles con cincuenta”.' : t === 'name' ? 'Di el producto y la marca, por ejemplo “aceite Cocinero de un litro”.' : 'Di lo que buscas.'; }
// al terminar el producto, pasa solo al precio
function afterStep(target) {
  if (target === 'name' && flow && gotText && !$('fPrice').value && $('edit').open) { setTimeout(() => { if ($('edit').open && !phase) startDict('price', true); }, 250); return true; }
  flow = false; return false;
}
function doneMsg() { return $('fPrice').value ? 'Listo. Revisa el nombre y el precio y guarda.' : 'Listo. No escuché el precio: escríbelo en Precio.'; }
const DENIED = 'El micrófono está bloqueado para esta app. Toca el candado junto a la dirección (o el menú → Configuración del sitio) → Micrófono → Permitir. En el celular revisa también Ajustes → Aplicaciones → tu navegador → Permisos → Micrófono. Mientras tanto puedes escribir.';
function micError(e) { return e && (e.name === 'NotAllowedError' || e.name === 'SecurityError') ? DENIED : e && e.name === 'NotFoundError' ? 'No encuentro un micrófono en este equipo.' : 'No pude usar el micrófono: ' + (e && (e.message || e.name) || e); }

let cancelRec = false;
function stopDict(cancel) {
  if (cancel) { cancelRec = true; flow = false; }
  if (rec) { try { rec.stop(); } catch {} }
  if (recorder && recorder.state === 'recording') { try { recorder.stop(); } catch {} }
}
async function startDict(target, chained) {
  if (!engine) return;
  if (phase === 'prep' || phase === 'think') return; // ya está trabajando: no arrancar dos veces
  if (phase === 'listen') { flow = false; stopDict(); return; }   // tocar mientras escucha = terminar
  if (!chained) flow = target === 'add';
  if (target === 'add') target = 'name';
  dTarget = target; dBase = ''; cancelRec = false; gotText = false;
  if (target === 'q') $('q').value = '';
  phase = 'prep'; paintMic(); vSay(chained ? 'Ahora el precio…' : 'Preparando el micrófono…');
  if (engine === 'whisper') return startWhisper(target);
  // Pide el micrófono en cada toque: si el navegador aún no tiene tu respuesta, muestra el aviso de permiso.
  try { const m = await navigator.mediaDevices.getUserMedia({audio: true}); m.getTracks().forEach(t => t.stop()); await new Promise(r => setTimeout(r, 350)); }
  catch (e) { if (e && e.name !== 'NotFoundError' || !e) { vSay(micError(e), true); endDict(); return; } }
  if (dTarget !== target) return;
  listen(target);
}
function toWhisper(target, why) {
  if (!canRec) { vSay('El dictado no funciona en este navegador. Escríbelo o usa el micrófono del teclado.', true); endDict(); return; }
  engine = 'whisper'; ls.set('catalogo.voz', 'whisper');
  vSay(why); startWhisper(target);
}

/* ----- motor 1: dictado del navegador ----- */
function listen(target) {
  heard = false; started = false;
  const r = rec = new SR();
  if (LANGS[langI]) r.lang = LANGS[langI];
  r.interimResults = true; r.continuous = false; r.maxAlternatives = 1;
  r.onstart = r.onaudiostart = () => { if (!started) { started = true; clearTimeout(watch); phase = 'listen'; paintMic(); vSay(sayNow(target)); } };
  r.onresult = ev => { let txt = ''; for (const res of ev.results) txt += res[0].transcript + ' '; if (txt.trim()) heard = true; putText(target, txt); };
  r.onerror = ev => {
    const e = ev.error;
    if (e === 'language-not-supported' && langI < LANGS.length - 1) { langI++; ls.set('catalogo.lang', String(langI)); r.onend = null; listen(target); return; }
    if (e === 'network' || e === 'service-not-allowed' || e === 'language-not-supported') { r.onend = null; clearTimeout(watch); toWhisper(target, 'El dictado del navegador no responde; uso el reconocimiento de la app.'); return; }
    heard = true;
    if (e === 'not-allowed') vSay(DENIED, true);
    else if (e === 'audio-capture') vSay('Otra app está usando el micrófono. Ciérrala y vuelve a tocar el botón.', true);
    else if (e === 'no-speech') vSay('No te escuché. Toca el botón y habla más cerca.', true);
    else if (e !== 'aborted') vSay('El dictado falló (' + e + '). Puedes escribirlo.', true);
  };
  r.onend = () => {
    clearTimeout(watch);
    if (rec !== r) return;
    const bad = $('vState').classList.contains('bad');
    if (!heard) vSay('No te escuché. Toca el botón y habla más cerca.', true);
    endDict();
    if (heard && !bad && target !== 'q' && !afterStep(target)) vSay(doneMsg());
  };
  try { r.start(); } catch { toWhisper(target, 'Uso el reconocimiento de voz de la app.'); return; }
  clearTimeout(watch);
  // si en 5 s no arrancó, este navegador no tiene dictado de verdad: se pasa a Whisper
  watch = setTimeout(() => { if (rec === r && !started) { r.onend = null; r.onerror = null; try { r.abort(); } catch {} rec = null; toWhisper(target, 'Este navegador no tiene dictado propio; uso el reconocimiento de la app.'); } }, 5000);
}

/* ----- motor 2: Whisper dentro de la app ----- */
let vozModel = ls.get('catalogo.modelo') || 'base';
function setModel(m) { if (m === vozModel) return; vozModel = m; ls.set('catalogo.modelo', m); if (worker) { worker.terminate(); worker = null; dl = {}; dlOn = false; } }
let worker = null, wReady = null, wJobs = new Map(), wId = 0, dl = {}, dlOn = false;
function whisper() {
  if (!worker) {
    worker = new Worker('voz-worker.js', {type: 'module'});
    wReady = new Promise((res, rej) => {
      worker.onmessage = e => {
        const m = e.data;
        if (m.t === 'progress') { if (m.total) { dl[m.file] = [m.loaded || 0, m.total]; if (!m.done) dlOn = true; } showDl(); }
        else if (m.t === 'ready') { dlOn = false; res(); }
        else if (m.t === 'text' || m.t === 'error') { const j = wJobs.get(m.id); if (j) { wJobs.delete(m.id); m.t === 'text' ? j.res(m.text) : j.rej(new Error(m.msg)); } else if (m.t === 'error') rej(new Error(m.msg)); }
      };
      worker.onerror = e => { rej(new Error(e.message || 'no se pudo cargar')); };
    });
    wReady.catch(() => { worker && worker.terminate(); worker = null; dl = {}; dlOn = false; });
    worker.postMessage({t: 'load', model: vozModel});
  }
  return wReady;
}
function showDl() {
  if (!dlOn || !phase) return;
  const v = Object.values(dl), got = v.reduce((a, x) => a + x[0], 0), tot = v.reduce((a, x) => a + x[1], 0);
  if (!tot) return;
  const pct = Math.min(100, Math.round(got / tot * 100));
  const msg = `Descargando el reconocimiento de voz (solo la primera vez): ${pct} % de ${Math.round(tot / 1e6)} MB`;
  vSay(phase === 'listen' ? sayNow(dTarget) + ' ' + msg : msg);
}
const transcribe = (audio, prompt) => whisper().then(() => new Promise((res, rej) => { const id = ++wId; wJobs.set(id, {res, rej}); worker.postMessage({t: 'run', id, audio, prompt, model: vozModel}, [audio.buffer]); }));

let recorder = null, stream = null, meter = 0, meterAc = null, chunks = [];
async function startWhisper(target) {
  phase = 'prep'; paintMic();
  whisper().catch(() => {}); // empieza a cargar (o descargar) el modelo mientras hablas
  try { stream = await navigator.mediaDevices.getUserMedia({audio: {channelCount: 1, echoCancellation: true, noiseSuppression: true}}); }
  catch (e) { vSay(micError(e), true); endDict(); return; }
  if (dTarget !== target) { stream.getTracks().forEach(t => t.stop()); return; }
  chunks = [];
  try { recorder = new MediaRecorder(stream); } catch (e) { stream.getTracks().forEach(t => t.stop()); vSay('No pude grabar audio en este navegador.', true); endDict(); return; }
  recorder.ondataavailable = e => { if (e.data && e.data.size) chunks.push(e.data); };
  recorder.onstop = () => finishWhisper(target);
  recorder.start();
  phase = 'listen'; paintMic();
  vSay(sayNow(target)); showDl();
  // termina solo tras ~2 s de silencio después de hablar (o a los 25 s)
  try {
    meterAc = new AudioContext(); const an = meterAc.createAnalyser(); an.fftSize = 1024;
    meterAc.createMediaStreamSource(stream).connect(an);
    const buf = new Float32Array(an.fftSize), t0 = Date.now(); let spoke = false, quiet = 0;
    meter = setInterval(() => {
      an.getFloatTimeDomainData(buf); let s = 0; for (const x of buf) s += x * x;
      if (Math.sqrt(s / buf.length) > 0.025) { spoke = true; quiet = 0; } else quiet += 100;
      if ((spoke && quiet > 2000) || Date.now() - t0 > 25000 || (!spoke && Date.now() - t0 > 10000)) stopDict();
    }, 100);
  } catch {}
}
async function finishWhisper(target) {
  clearInterval(meter); stream && stream.getTracks().forEach(t => t.stop()); try { meterAc && meterAc.close(); } catch {}
  if (cancelRec || dTarget !== target) { endDict(); return; }
  phase = 'think'; paintMic(); vSay('Entendiendo lo que dijiste…'); showDl();
  try {
    const blob = new Blob(chunks, {type: recorder.mimeType || 'audio/webm'});
    const ac = new AudioContext({sampleRate: 16000});
    const ab = await ac.decodeAudioData(await blob.arrayBuffer()); ac.close();
    const audio = new Float32Array(ab.getChannelData(0));
    let peak = 0; for (let i = 0; i < audio.length; i += 4) peak = Math.max(peak, Math.abs(audio[i]));
    if (audio.length < 8000 || peak < 0.02) { vSay('No te escuché. Toca el botón y habla más cerca.', true); endDict(); return; }
    let text = await transcribe(audio, promptFor(target));
    if (cancelRec) { endDict(); return; }
    // Whisper a veces "inventa" frases de cierre cuando no hay voz clara
    if (/^[¡!¿\s]*(gracias( por ver)?|suscr[ií]bete|subt[ií]tulos|amara\.org|\[.*\]|\(.*\))[.!\s]*$/i.test(text)) text = '';
    text = text.replace(/[.。]+$/, '');
    if (!text) { vSay('No te escuché bien. Toca el botón y vuelve a decirlo.', true); flow = false; endDict(); return; }
    putText(target, text); endDict();
    if (target !== 'q' && !afterStep(target)) vSay(doneMsg());
    return;
  } catch (e) { vSay('No pude entender el audio: ' + (e.message || e) + '. Revisa tu internet (la primera vez descarga el reconocimiento) o escríbelo.', true); }
  flow = false; endDict();
}

$('mic').onclick = () => startDict('add');
document.querySelectorAll('.fmic').forEach(b => b.onclick = () => startDict(b.dataset.dict));
$('qMic').onclick = () => startDict('q');
$('edit').addEventListener('close', () => { if (dTarget === 'add') stopDict(true); searchGen++; clearTimeout(searchT); });

/* ================= Avisos y hojas ================= */
let tt;
function toast(msg, btn, fn) {
  $('tMsg').textContent = msg; $('tBtn').hidden = !btn; $('tBtn').textContent = btn || '';
  $('tBtn').onclick = () => { $('toast').hidden = true; fn && fn(); };
  $('toast').hidden = false; clearTimeout(tt); tt = setTimeout(() => $('toast').hidden = true, 6000);
}
function sheet(title, html) { $('sT').textContent = title; $('sB').innerHTML = html; if (!$('sheet').open) $('sheet').showModal(); }
document.addEventListener('click', e => {
  const c = e.target.closest('[data-close]'); if (c) c.closest('dialog').close();
  if (e.target.closest('[data-instalar]')) instalar();
  const a = e.target.closest('[data-act]'); if (a) menuAct(a.dataset.act);
  if (e.target.tagName === 'DIALOG') e.target.close(); // tocar fuera cierra
});

/* ================= Eventos de la lista ================= */
$('addBtn').onclick = () => openEdit(null);
$('q').addEventListener('input', e => { query = e.target.value; render(); });
$('sort').onchange = e => { sort = e.target.value; ls.set('catalogo.sort', sort); render(); };
$('chips').onclick = e => { const b = e.target.closest('.chip'); if (b) { cat = b.dataset.cat; render(); } };
$('grid').onclick = e => { const c = e.target.closest('.card'); if (c) { const p = items.find(x => x.id === c.dataset.id); p && openView(p); } };
$('editBtn').onclick = () => { const p = current; $('view').close(); openEdit(p, true); };
$('copyBtn').onclick = async () => { const p = current; try { await navigator.clipboard.writeText(`${p.name} — ${fmt(p.price)}${p.desc ? '\n' + p.desc : ''}`); toast('Copiado'); } catch { toast('No se pudo copiar'); } };
$('delBtn').onclick = () => {
  const p = current;
  sheet('¿Eliminar producto?', `<p style="margin:0">“${esc(p.name)}” se quitará del catálogo.</p><div class="act"><button class="btn" type="button" data-close>Cancelar</button><button class="btn pri" type="button" id="delYes">Eliminar</button></div>`);
  $('delYes').onclick = async () => {
    $('sheet').close(); $('view').close();
    try { await del(p); toast(`“${p.name}” eliminado`, 'Deshacer', () => put(p).catch(() => toast('No se pudo restaurar'))); } catch { toast('No se pudo eliminar'); }
  };
};
addEventListener('keydown', e => { if (e.key === '/' && document.activeElement === document.body) { e.preventDefault(); $('q').focus(); } });

/* ================= Menú: copia de seguridad, fotos, instalar ================= */
$('menuBtn').onclick = () => {
  const sin = items.filter(p => !p.foto && !p.fotoUrl && !p.noAuto).length;
  sheet('Más opciones', `
    ${standalone() ? '' : '<button class="btn pri" type="button" data-instalar>Instalar app en la pantalla de inicio</button>'}
    <p class="meta" style="margin:0">Tus productos y fotos se guardan solo en este dispositivo. Guarda una copia de vez en cuando (por ejemplo en Drive o WhatsApp) para no perderlos si cambias de celular.</p>
    <button class="btn" type="button" data-act="export">Guardar copia de seguridad</button>
    <button class="btn" type="button" data-act="import">Restaurar una copia</button>
    ${SR && canRec ? `<button class="btn" type="button" data-act="voz">Voz: ${engine === 'whisper' ? 'reconocimiento de la app' : 'dictado del navegador'} (cambiar)</button>` : ''}
    ${engine === 'whisper' ? `<button class="btn" type="button" data-act="modelo">${vozModel === 'small' ? 'Voz precisa activada (lenta) — volver a la rápida' : 'Usar voz más precisa (más lenta, descarga ~250 MB)'}</button>` : ''}
    ${sin ? `<button class="btn" type="button" data-act="fotos">Buscar imágenes para ${sin} producto${sin === 1 ? '' : 's'} sin foto</button>` : ''}
    <p class="meta" style="margin:0">Imágenes automáticas: Open Food Facts, Wikipedia y Wikimedia Commons.</p>`);
};
const toData = b => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = rej; r.readAsDataURL(b); });
async function menuAct(a) {
  if (a === 'export') {
    const out = [];
    for (const p of items) { const {foto, ...rest} = p; out.push(foto instanceof Blob ? {...rest, foto: await toData(foto)} : rest); }
    const blob = new Blob([JSON.stringify({app: 'catalogo', v: 1, fecha: new Date().toISOString(), productos: out})], {type: 'application/json'});
    const d = new Date(), f = `catalogo-${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}.json`;
    const file = new File([blob], f, {type: 'application/json'});
    if (navigator.canShare && navigator.canShare({files: [file]}) && /android|iphone|ipad/i.test(navigator.userAgent)) {
      try { await navigator.share({files: [file], title: 'Copia del catálogo'}); $('sheet').close(); return; } catch (e) { if (e.name === 'AbortError') return; }
    }
    const u = URL.createObjectURL(blob), l = document.createElement('a'); l.href = u; l.download = f; document.body.append(l); l.click(); l.remove(); setTimeout(() => URL.revokeObjectURL(u), 5000);
    $('sheet').close(); toast('Copia guardada: ' + f);
  } else if (a === 'import') $('impFile').click();
  else if (a === 'voz') { engine = engine === 'whisper' ? 'nativo' : 'whisper'; ls.set('catalogo.voz', engine); $('sheet').close(); toast(engine === 'whisper' ? 'Voz: reconocimiento de la app (funciona en Opera)' : 'Voz: dictado del navegador (Chrome, Edge)'); }
  else if (a === 'modelo') { setModel(vozModel === 'small' ? 'base' : 'small'); $('sheet').close(); toast(vozModel === 'small' ? 'Voz precisa activada: la próxima vez descarga el modelo (~250 MB, una sola vez)' : 'Voz rápida activada'); }
  else if (a === 'fotos') {
    $('sheet').close();
    const list = items.filter(p => !p.foto && !p.fotoUrl && !p.noAuto); let n = 0;
    toast(`Buscando imágenes… 0 de ${list.length}`);
    for (const [i, p] of list.entries()) { if (await autoPhoto(p)) n++; toast(`Buscando imágenes… ${i + 1} de ${list.length}`); await new Promise(r => setTimeout(r, 700)); }
    toast(n ? `Listo: ${n} producto${n === 1 ? '' : 's'} con imagen nueva` : 'No encontré imágenes nuevas');
  }
}
$('impFile').onchange = async e => {
  const f = e.target.files[0]; e.target.value = ''; if (!f) return;
  try {
    const j = JSON.parse(await f.text()); if (!j || !Array.isArray(j.productos)) throw new Error('El archivo no es una copia del catálogo');
    let n = 0;
    for (const r of j.productos) {
      if (!r || !r.id || !r.name) continue;
      const have = items.find(x => x.id === r.id); if (have && (have.updated || 0) >= (r.updated || 0)) continue;
      const p = {...r};
      if (typeof p.foto === 'string' && p.foto.startsWith('data:image/')) p.foto = await (await fetch(p.foto)).blob(); else delete p.foto;
      await tx('readwrite', s => s.put(p)); n++;
    }
    $('sheet').close(); await load(); toast(n ? `Restaurados ${n} producto${n === 1 ? '' : 's'}` : 'No había nada nuevo en la copia');
  } catch (err) { toast('No se pudo restaurar: ' + err.message); }
};

/* ================= Instalar (igual que Sazón) ================= */
let instEv = null;
const standalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const UA = navigator.userAgent;
const isIOS = /iphone|ipad|ipod/i.test(UA) || (/Macintosh/.test(UA) && navigator.maxTouchPoints > 1);
const inApp = /FBAN|FBAV|Instagram|WhatsApp|Line\/|; wv\)/i.test(UA);
const samsung = /SamsungBrowser/i.test(UA);
const mobile = /android|iphone|ipad|ipod/i.test(UA) || isIOS;
function paintInst() { $('inst').hidden = standalone() || !mobile || Date.now() < Number(ls.get('catalogo.inst') || 0); }
$('instNo').onclick = () => { ls.set('catalogo.inst', String(Date.now() + 14 * 864e5)); paintInst(); };
function instalar() {
  if (instEv) { instEv.prompt(); instEv.userChoice.then(() => { instEv = null; paintInst(); }).catch(() => {}); return; }
  let pasos;
  if (inApp) pasos = ['Estás viendo el Catálogo dentro de otra app (por ejemplo WhatsApp o Facebook), y desde ahí no se puede instalar.', 'Toca los tres puntos ⋮ arriba a la derecha y elige "Abrir en Chrome" o "Abrir en el navegador".', 'Ya en el navegador, vuelve a tocar "Instalar".'];
  else if (isIOS && /CriOS|FxiOS|EdgiOS/.test(UA)) pasos = ['Toca el botón Compartir (el cuadrado con una flecha hacia arriba), arriba a la derecha o junto a la barra de direcciones.', 'Toca "Agregar a pantalla de inicio" (si no aparece, abre este enlace en Safari).', 'Toca "Agregar". El ícono del Catálogo aparecerá en la pantalla.'];
  else if (isIOS) pasos = ['Abre este enlace en Safari (la brújula azul).', 'Toca el botón Compartir: el cuadrado con una flecha hacia arriba, abajo en el centro.', 'Desliza hacia abajo y toca "Agregar a inicio".', 'Toca "Agregar" arriba a la derecha. El ícono del Catálogo aparecerá en la pantalla.'];
  else if (samsung) pasos = ['Toca el menú ≡ (tres rayas) abajo a la derecha.', 'Elige "Añadir página a" y luego "Pantalla de inicio".', 'Confirma con "Añadir".'];
  else if (!mobile) pasos = ['En la barra de direcciones de Chrome o Edge, toca el ícono de instalar (una pantalla con una flecha) a la derecha.', 'O abre el menú ⋮ y elige "Instalar Catálogo" / "Instalar esta página como aplicación".', 'Confirma con "Instalar".'];
  else pasos = ['Toca los tres puntos ⋮ arriba a la derecha de Chrome.', 'Elige "Instalar aplicación" o "Agregar a la pantalla principal".', 'Confirma con "Instalar". El ícono del Catálogo aparecerá con tus apps.', 'Si no ves la opción, recarga la página, espera unos segundos y vuelve a mirar el menú.'];
  sheet('Instalar el Catálogo', `<p class="meta" style="margin:0">Así queda con su ícono en la pantalla de inicio y se abre como cualquier app.</p><ol class="steps">${pasos.map(t => `<li>${esc(t)}</li>`).join('')}</ol><div class="act"><button class="btn pri" type="button" data-close>Entendido</button></div>`);
}
addEventListener('beforeinstallprompt', e => { e.preventDefault(); instEv = e; paintInst(); });
addEventListener('appinstalled', () => { instEv = null; paintInst(); toast('El Catálogo quedó instalado'); });
paintInst();

if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
load();
window.__parse = parse; window.__transcribe = transcribe; window.__promptFor = promptFor; window.__parsePrice = parsePrice; window.__setModel = setModel; window.__corregir = t => corregir(t).text; window.__sug = t => sugerencias(corregir(t)); window.__search = searchImages;
}

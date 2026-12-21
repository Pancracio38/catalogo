'use strict';
{
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const norm = s => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const newId = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2));
const fmt = n => n == null || n === '' || isNaN(n) ? 'Sin precio' : 'S/ ' + Number(n).toLocaleString('es-PE', {minimumFractionDigits: 2, maximumFractionDigits: 2});
const ls = {get: k => { try { return localStorage.getItem(k); } catch { return null; } }, set: (k, v) => { try { localStorage.setItem(k, v); } catch {} }};

let items = [], query = '', cat = '', sub = '', sort = ls.get('catalogo.sort') || 'az', current = null;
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
async function fetchImage(src) {
  const b = await withTimeout(15000, sig => fetch(src, {signal: sig}).then(r => { if (!r.ok) throw new Error(r.status); return r.blob(); }));
  if (!/^image\//.test(b.type)) throw new Error('no es imagen');
  return b.size > 400000 ? shrink(b, 900) : b;
}

/* Índice de productos de Wong, Metro y Plaza Vea con su foto (imagenes.json, lo arma herramientas/indice.py).
   Las tiendas no dejan consultar su buscador desde otra página, por eso se guarda dentro de la app. */
const TIENDA = {w: 'Wong', m: 'Metro', p: 'Plaza Vea'};
let indice = null, indiceP = null;
function cargarIndice() {
  if (!indiceP) indiceP = fetch('imagenes.json').then(r => { if (!r.ok) throw new Error(r.status); return r.json(); }).then(j => {
    indice = {img: j.img, marcas: j.marcas, cuenta: j.n || [], cats: j.cats, v: j.v, pv: new Set(j.pv || []), partes: new Map()};
    indice.filas = aFilas(j.p);
    pintarChips(); // las marcas de las tiendas se suman a las sugerencias
    return indice;
  }).catch(e => { indiceP = null; throw e; });
  return indiceP;
}
function aFilas(p) {
  return p.map(([n, b, c, i]) => { const m = b >= 0 ? indice.marcas[b] : ''; return {n, b: m, bn: norm(m), c: c >= 0 ? indice.cats[c] : '', i, w: norm(n).split(/[^a-z0-9ñ]+/).filter(Boolean)}; });
}
// Plaza Vea va en archivos aparte por la inicial de la marca: solo se baja el que hace falta
function partePV(marca) {
  const k = norm(marca).replace(/[^a-z0-9]/g, ''), l = /^[a-z]/.test(k) ? k[0] : '_';
  if (!indice.pv.has(l)) return Promise.resolve([]);
  if (!indice.partes.has(l)) indice.partes.set(l, fetch(`imagenes/pv-${l}.json`).then(r => { if (!r.ok) throw new Error(r.status); return r.json(); }).then(aFilas).catch(e => { indice.partes.delete(l); throw e; }));
  return indice.partes.get(l);
}
const UNI = {ml: ['ml', 'mililitros'], L: ['l', 'lt', 'lts', 'litro', 'litros'], g: ['g', 'gr', 'grs', 'gramos'], kg: ['kg', 'kilo', 'kilos'], unid: ['un', 'und', 'unid', 'unidades', 'u'], m: ['m', 'mt', 'mts', 'metros'], cm: ['cm'], oz: ['oz'], gal: ['gal', 'galon']};
const fotoUrl = (f, size) => `https://${indice.img[f.i[0]]}/arquivos/ids/${f.i.slice(1)}-${size}-${size}/p.jpg`;
const STOP = new Set('de del la las el los con sin para por en y x a al su sus tipo pack paquete bolsa caja botella lata frasco unidad unidades und'.split(' '));
const palabras = s => norm(s).split(/[^a-z0-9ñ]+/).filter(w => w && !STOP.has(w));
const raiz = w => w.length > 5 ? w.slice(0, w.length - (/(es|s)$/.test(w) ? (w.endsWith('es') ? 2 : 1) : 0)) : w.replace(/s$/, '');
// busca en el índice: producto + marca (+ detalle como "900 ml" para afinar)
async function buscarFotos(prod, marca, detalle, cant, unidad) {
  await cargarIndice();
  const pw = palabras(prod).map(raiz), mn = norm(marca).trim(), mw = palabras(marca), dw = palabras(detalle || '').filter(w => /\d/.test(w) || w.length > 3).map(raiz);
  if (!pw.length && !mw.length) return [];
  const tiene = (f, w) => f.w.some(x => x.startsWith(w));
  // cantidad: "900 ml" coincide con "900ml" o "900 ml" en el nombre de la tienda
  const n = cant ? String(Number(cant)) : '', al = UNI[unidad] || [];
  const tieneCant = f => n && f.w.some((x, i) => al.some(a => x === n + a || (x === n && f.w[i + 1] === a)));
  const out = [];
  let filas = indice.filas;
  if (mn) filas = filas.concat(await partePV(marca).catch(() => []));
  for (const f of filas) {
    const pHit = pw.filter(w => tiene(f, w)).length;
    if (pw.length && (pHit === 0 || !tiene(f, pw[0]) && pHit < Math.ceil(pw.length / 2))) continue;
    let mHit = 0;
    if (mn) { mHit = f.bn === mn ? 2 : mw.length && mw.every(w => tiene(f, w) || f.bn.includes(w)) ? 1 : 0; if (!mHit) continue; }
    const s = pHit * 3 + (pHit === pw.length ? 2 : 0) + mHit * 2 + dw.filter(w => tiene(f, w)).length + (tieneCant(f) ? 4 : 0) - f.w.length * 0.05 + (pw[0] && f.w.slice(0, 2).some(x => x.startsWith(pw[0])) ? 2 : 0) + pw.filter(w => f.w.some(x => x === w || x === w + 's' || x === w + 'es')).length;
    out.push({f, s});
  }
  out.sort((a, b) => b.s - a.s);
  return out.slice(0, 12).map(({f}) => ({src: fotoUrl(f, 600), thumb: fotoUrl(f, 200), from: TIENDA[f.i[0]], title: f.n}));
}
// marcas que se venden para un producto (para ofrecerlas antes de escribir)
function marcasDe(prod) {
  if (!indice || !prod) return [];
  const pw = palabras(prod).map(raiz); if (!pw.length) return [];
  const cnt = new Map();
  for (const f of indice.filas) if (f.b && f.w.slice(0, 2).some(x => x.startsWith(pw[0])) && pw.every(w => f.w.some(x => x.startsWith(w)))) cnt.set(f.b, (cnt.get(f.b) || 0) + 1);
  return [...cnt].sort((a, b) => b[1] - a[1]).map(x => x[0]);
}
/* Pone una foto de tienda a un producto ya guardado */
async function autoPhoto(p) {
  if (p.foto || p.fotoUrl || p.noAuto || !navigator.onLine) return false;
  try {
    const c = (await buscarFotos(p.prod || p.name, p.marca || '', p.desc, p.cant, p.unidad))[0]; if (!c) return false;
    const fresh = items.find(x => x.id === p.id); if (!fresh || fresh.foto || fresh.fotoUrl || fresh.noAuto) return false;
    let blob = null; try { blob = await fetchImage(c.src); } catch {}
    await put({...fresh, ...(blob ? {foto: blob} : {fotoUrl: c.src}), fotoDe: c.from});
    return true;
  } catch { return false; }
}

/* ================= Etiquetas ================= */
// Tipos: prod (producto), marca, cat (categoría), sub (subcategoría). Vienen de etiquetas.js + las tuyas + lo que ya usaste.
const E0 = window.ETIQUETAS || {productos: {}, marcas: [], categorias: []};
const PROD_CAT = new Map(); // producto -> {cat, sub}
const SUBS = new Map();     // categoría -> [subcategorías]
const SUB_CAT = new Map();  // subcategoría -> categoría
for (const [c, subs] of Object.entries(E0.productos)) {
  SUBS.set(norm(c), Object.keys(subs));
  for (const [s, list] of Object.entries(subs)) {
    if (!SUB_CAT.has(norm(s))) SUB_CAT.set(norm(s), c);
    for (const t of list) if (!PROD_CAT.has(norm(t))) PROD_CAT.set(norm(t), {cat: c, sub: s});
  }
}
let mias = (() => { try { return JSON.parse(ls.get('catalogo.etiquetas')) || {}; } catch { return {}; } })();
for (const k of ['prod', 'marca', 'cat', 'sub']) if (!mias[k]) mias[k] = [];
if (!mias.ocultas) mias.ocultas = {};
for (const k of ['prod', 'marca', 'cat', 'sub']) if (!mias.ocultas[k]) mias.ocultas[k] = [];
const guardarMias = () => ls.set('catalogo.etiquetas', JSON.stringify(mias));
const NOMBRE = {prod: 'producto', marca: 'marca', cat: 'categoría', sub: 'subcategoría'};
const txt = x => typeof x === 'string' ? x : x.t;
// en: para subcategorías, la categoría elegida (muestra solo las suyas)
function etiquetas(tipo, en) {
  const map = new Map(), oc = new Set(mias.ocultas[tipo].map(norm)), enK = norm(en || '');
  const add = (t, src) => { t = String(t || '').trim(); const k = norm(t); if (t && !oc.has(k) && !map.has(k)) map.set(k, {t, src, n: 0}); };
  let base;
  if (tipo === 'prod') base = Object.values(E0.productos).flatMap(s => Object.values(s).flat());
  else if (tipo === 'marca') base = E0.marcas;
  else if (tipo === 'cat') base = E0.categorias;
  else base = enK ? (SUBS.get(enK) || []) : [...SUBS.values()].flat();
  mias[tipo].forEach(x => { if (tipo !== 'sub' || !enK || norm(x.cat || '') === enK || !x.cat) add(txt(x), 'mia'); });
  base.forEach(t => add(t, 'app'));
  for (const p of items) { const v = p[tipo]; if (v && (tipo !== 'sub' || !enK || norm(p.cat) === enK)) { add(v, 'uso'); const e = map.get(norm(v)); if (e) e.n++; } }
  if (tipo === 'marca' && indice) indice.marcas.forEach((t, i) => (indice.cuenta[i] || 2) >= 2 && add(t.length > 3 && t === t.toUpperCase() ? t.charAt(0) + t.slice(1).toLowerCase() : t, 'tienda'));
  return map;
}
// categoría y subcategoría de un producto (tus etiquetas, luego lo que ya anotaste, luego la lista de la app)
function catDe(prod) {
  const k = norm(prod);
  const mia = mias.prod.find(x => typeof x === 'object' && norm(x.t) === k && x.cat);
  if (mia) return {cat: mia.cat, sub: mia.sub || ''};
  const usado = items.filter(p => norm(p.prod) === k && p.cat).sort((a, b) => (b.updated || 0) - (a.updated || 0))[0];
  if (usado) return {cat: usado.cat, sub: usado.sub || ''};
  return PROD_CAT.get(k) || {cat: '', sub: ''};
}
function catDeSub(sub) {
  const k = norm(sub);
  const mia = mias.sub.find(x => typeof x === 'object' && norm(x.t) === k && x.cat);
  return mia ? mia.cat : SUB_CAT.get(k) || (items.find(p => norm(p.sub) === k && p.cat) || {}).cat || '';
}
// sugerencias que coinciden con lo escrito: primero las que empiezan igual
function sugerir(tipo, texto, extra, en) {
  const q = norm(texto).trim(), all = etiquetas(tipo, en), out = [];
  if (!q) {
    let base = tipo === 'sub' && en ? [...all.values()].map(e => e.t) : [...all.values()].filter(e => e.n).sort((a, b) => b.n - a.n).map(e => e.t);
    if (extra) base = [...extra, ...base];
    return [...new Set(base)].slice(0, tipo === 'sub' ? 30 : 12);
  }
  const ext = new Set((extra || []).map(norm));
  for (const e of all.values()) {
    const k = norm(e.t); let r;
    if (k.startsWith(q)) r = 0; else if (k.split(/[\s-]+/).some(w => w.startsWith(q))) r = 1; else if (q.length >= 3 && k.includes(q)) r = 2; else continue;
    out.push({t: e.t, r: r - (ext.has(k) ? 0.5 : 0) - (e.src !== 'tienda' ? 0.3 : 0) - Math.min(e.n, 5) * 0.05, l: k.length});
  }
  out.sort((a, b) => a.r - b.r || a.l - b.l || a.t.localeCompare(b.t, 'es'));
  return out.slice(0, 14).map(x => x.t);
}
// ctx: {cat, sub} para productos, {cat} para subcategorías
function agregarEtiqueta(tipo, t, ctx) {
  t = String(t || '').replace(/\s+/g, ' ').trim(); if (!t) return false;
  t = t.charAt(0).toUpperCase() + t.slice(1);
  mias.ocultas[tipo] = mias.ocultas[tipo].filter(x => norm(x) !== norm(t));
  if (ctx && !ctx.cat && ctx.sub) ctx = {...ctx, cat: catDeSub(ctx.sub)};
  const obj = tipo === 'prod' ? {t, cat: ctx?.cat || '', sub: ctx?.sub || ''} : tipo === 'sub' ? {t, cat: ctx?.cat || ''} : t;
  const i = mias[tipo].findIndex(x => norm(txt(x)) === norm(t));
  if (i < 0) mias[tipo].push(obj);
  else if (typeof obj === 'object' && obj.cat) mias[tipo][i] = obj;
  guardarMias();
  return t;
}
function quitarEtiqueta(tipo, t) {
  const k = norm(t);
  const n0 = mias[tipo].length;
  mias[tipo] = mias[tipo].filter(x => norm(txt(x)) !== k);
  if (mias[tipo].length === n0 || etiquetas(tipo).has(k)) { if (!mias.ocultas[tipo].some(x => norm(x) === k)) mias.ocultas[tipo].push(t); }
  guardarMias();
}

/* ================= Vista ================= */
const titulo = p => p.prod || p.name || '';
const cantTxt = p => p.cant ? `${String(p.cant).replace('.', ',')} ${p.unidad || ''}`.trim() : '';
const lineaMarca = p => [p.marca, cantTxt(p)].filter(Boolean).join(' · ');
const lineaCat = p => [p.cat, p.sub].filter(Boolean).join(' · ');
function matches(p, words) { const h = norm([p.name, p.prod, p.marca, p.cat, p.sub, cantTxt(p), p.desc, p.price != null ? p.price.toFixed(2) : ''].join(' ')); return words.every(w => h.includes(w)); }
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
  let list = items.filter(p => (!cat || p.cat === cat) && (!sub || p.sub === sub) && matches(p, words));
  const pr = p => p.price == null ? Infinity : p.price;
  const cmp = {az: (a, b) => (a.name || '').localeCompare(b.name || '', 'es'), new: (a, b) => (b.created || 0) - (a.created || 0), lo: (a, b) => pr(a) - pr(b), hi: (a, b) => (b.price ?? -1) - (a.price ?? -1)}[sort] || ((a, b) => 0);
  const w0 = words.join(' ');
  list.sort((a, b) => (w0 ? norm(b.name).startsWith(w0) - norm(a.name).startsWith(w0) : 0) || cmp(a, b));
  const cats = [...new Set(items.map(p => p.cat).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'es'));
  if (cat && !cats.includes(cat)) cat = '';
  $('chips').innerHTML = cats.length ? ['', ...cats].map(c => `<button class="chip" type="button" data-cat="${esc(c)}" aria-pressed="${c === cat}">${c ? esc(c) : 'Todas'}</button>`).join('') : '';
  // al elegir una categoría aparecen sus subcategorías (por ejemplo Abarrotes → Aceites)
  const subs = cat ? [...new Set(items.filter(p => p.cat === cat).map(p => p.sub).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'es')) : [];
  if (sub && !subs.includes(sub)) sub = '';
  $('subchips').innerHTML = subs.length ? ['', ...subs].map(c => `<button class="chip sm" type="button" data-sub="${esc(c)}" aria-pressed="${c === sub}">${c ? esc(c) : 'Todo ' + esc(cat.toLowerCase())}</button>`).join('') : '';
  $('subchips').hidden = !subs.length;
  $('count').textContent = items.length ? (list.length === items.length ? `${items.length} producto${items.length === 1 ? '' : 's'}` : `${list.length} de ${items.length} productos`) : 'Catálogo vacío';
  if (!items.length) { $('grid').innerHTML = `<div class="empty"><strong>Todavía no hay productos</strong>Toca <b>Agregar producto</b> y elige el producto, la marca, la categoría y el precio.</div>`; return; }
  if (!list.length) { $('grid').innerHTML = `<div class="empty"><strong>Nada con “${esc(query)}”</strong>Prueba con otra palabra o agrégalo como producto nuevo.</div>`; return; }
  $('grid').innerHTML = list.map(p => {
    const src = imgSrc(p);
    return `<button class="card" type="button" data-id="${esc(p.id)}"><div class="ph${src ? '' : ' none'}">${src ? `<img src="${esc(src)}" alt="" loading="lazy">` : `<b>${esc(titulo(p).trim().charAt(0).toUpperCase() || '?')}</b>`}</div>
      <div class="cb">${lineaCat(p) ? `<span class="cat">${hl(lineaCat(p), words)}</span>` : ''}<h3>${hl(titulo(p), words)}</h3>${lineaMarca(p) ? `<span class="brand">${hl(lineaMarca(p), words)}</span>` : ''}<span class="price">${esc(fmt(p.price))}</span>${p.desc ? `<p class="desc">${hl(p.desc, words)}</p>` : ''}</div></button>`;
  }).join('');
}

/* ================= Ficha del producto ================= */
function openView(p) {
  current = p;
  const src = imgSrc(p);
  $('vImg').className = 'big' + (src ? '' : ' none');
  $('vImg').innerHTML = src ? `<img src="${esc(src)}" alt="">` : `<b>${esc((titulo(p) || '?').charAt(0).toUpperCase())}</b>`;
  $('vCat').textContent = lineaCat(p);
  $('vName').textContent = titulo(p);
  $('vBrand').textContent = lineaMarca(p); $('vBrand').hidden = !lineaMarca(p);
  $('vPrice').textContent = fmt(p.price);
  $('vDesc').textContent = p.desc || '';
  const d = t => t ? new Date(t).toLocaleDateString('es-PE', {day: 'numeric', month: 'long', year: 'numeric'}) : '';
  $('vMeta').textContent = 'Anotado el ' + d(p.created) + (p.updated && p.updated - p.created > 60000 ? ' · editado el ' + d(p.updated) : '') + (p.fotoDe ? ' · imagen: ' + p.fotoDe : '');
  if (!$('view').open) $('view').showModal();
}

/* ================= Agregar / editar ================= */
// img: {k:'keep'} | {k:'none'} | {k:'mine', blob, url} | {k:'web', c}
let reopen = false, img = {k: 'keep'}, imgManual = false, cands = [], searchGen = 0, searchT, catAuto = false, subAuto = false;
const CAMPOS = {prod: 'fProd', marca: 'fMarca', cat: 'fCat', sub: 'fSub'};
function openEdit(p, back) {
  reopen = !!back; current = p || null; imgManual = !!p; cands = []; img = {k: 'keep'}; catAuto = subAuto = false;
  $('eTitle').textContent = p ? 'Editar producto' : 'Agregar producto';
  $('eMsg').textContent = '';
  $('fProd').value = p ? titulo(p) : ''; $('fMarca').value = p?.marca || '';
  $('fCat').value = p?.cat || (p ? '' : cat || ''); $('fSub').value = p?.sub || (p ? '' : sub || '');
  $('fCant').value = p?.cant || ''; $('fUni').value = p?.unidad || 'ml';
  $('fPrice').value = p?.price != null ? p.price.toFixed(2) : ''; $('fDesc').value = p?.desc || '';
  const src = p ? imgSrc(p) : '';
  setThumb(src, p?.fotoDe ? 'Imagen: ' + p.fotoDe : (src ? 'Tu foto' : (p ? 'Sin foto' : 'Al elegir producto y marca aparece aquí la foto de Wong, Metro o Plaza Vea.')));
  paintAlts(); $('tiendas').hidden = true; activo = null; pintarChips();
  $('edit').showModal();
  $('edit').scrollTop = 0;
  if (!p) $('fProd').focus();
  cargarIndice().catch(() => {});
}
// chips de sugerencias bajo cada campo
let activo = null;
const PLURAL = {prod: 'los productos', marca: 'las marcas', cat: 'las categorías', sub: 'las subcategorías'};
function pintarChips() {
  for (const [tipo, id] of Object.entries(CAMPOS)) {
    const box = $(id + 'S'), v = $(id).value.trim();
    const show = activo === tipo || (tipo === 'marca' && activo === null && !v && $('fProd').value.trim() && $('edit').open);
    if (!show) { box.hidden = true; box.innerHTML = ''; continue; }
    const extra = tipo === 'marca' ? marcasDe($('fProd').value).slice(0, 10) : null;
    const en = tipo === 'sub' ? $('fCat').value.trim() : '';
    let list = sugerir(tipo, v, extra, en);
    const exacta = v && list.some(t => norm(t) === norm(v));
    if (exacta && list.length === 1) list = [];
    let html = list.map(t => `<button type="button" class="tag${norm(t) === norm(v) ? ' sel' : ''}" data-tipo="${tipo}" data-t="${esc(t)}">${esc(t)}</button>`).join('');
    // siempre se puede crear una etiqueta nueva con lo escrito
    if (v && !exacta) html += `<button type="button" class="tag nueva" data-tipo="${tipo}" data-nueva="${esc(v)}" aria-label="Agregar ${esc(v)} como ${NOMBRE[tipo]}"><b aria-hidden="true">+</b> Agregar “${esc(v)}”</button>`;
    else if (!v) html += `<span class="tnote">${list.length ? `¿No está? Escribe ${tipo === 'marca' || tipo === 'cat' || tipo === 'sub' ? 'la nueva' : 'el nuevo'} y toca <b>+</b>.` : `Escribe para ver ${PLURAL[tipo]}${tipo === 'sub' && !en ? ' (o elige primero la categoría)' : ''}.`}</span>`;
    if (tipo === 'marca' && !v && extra && extra.length) html = `<span class="tnote">Marcas de ${esc($('fProd').value.trim().toLowerCase())}:</span>` + html;
    if (tipo === 'sub' && !v && en && list.length) html = `<span class="tnote">Subcategorías de ${esc(en)}:</span>` + html;
    box.innerHTML = html; box.hidden = !html;
  }
}
function siguiente() {
  for (const t of ['marca', 'cat', 'sub']) if (!$(CAMPOS[t]).value.trim()) { $(CAMPOS[t]).focus(); activo = t; pintarChips(); return; }
  activo = null; pintarChips();
  (!$('fCant').value.trim() ? $('fCant') : $('fPrice')).focus();
}
function elegir(tipo, t) {
  $(CAMPOS[tipo]).value = t;
  if (tipo === 'prod') {
    const c = catDe(t);
    if (c.cat && (!$('fCat').value.trim() || catAuto)) { $('fCat').value = c.cat; catAuto = true; }
    if (c.sub && norm(c.cat) === norm($('fCat').value) && (!$('fSub').value.trim() || subAuto)) { $('fSub').value = c.sub; subAuto = true; }
  } else if (tipo === 'cat') {
    catAuto = false;
    // si la subcategoría no es de esta categoría, se borra
    const s = $('fSub').value.trim();
    if (s && catDeSub(s) && norm(catDeSub(s)) !== norm(t)) { $('fSub').value = ''; subAuto = false; }
  } else if (tipo === 'sub') {
    subAuto = false;
    const c = catDeSub(t);
    if (c && !$('fCat').value.trim()) $('fCat').value = c;
  }
  siguiente();
  datosCambiaron();
}
for (const [tipo, id] of Object.entries(CAMPOS)) {
  const el = $(id);
  el.addEventListener('focus', () => { activo = tipo; pintarChips(); if (matchMedia('(max-width: 700px)').matches) setTimeout(() => el.closest('.f').scrollIntoView({block: 'start', behavior: 'smooth'}), 300); });
  el.addEventListener('input', () => { activo = tipo; if (tipo === 'cat') catAuto = false; if (tipo === 'sub') subAuto = false; pintarChips(); datosCambiaron(); });
  el.addEventListener('keydown', e => {
    if (e.key !== 'Enter') return;
    const first = $(id + 'S').querySelector('.tag[data-t]:not(.sel)');
    if (first && norm(el.value) !== norm(first.dataset.t)) { e.preventDefault(); elegir(tipo, first.dataset.t); }
  });
}
$('form').addEventListener('click', e => {
  const b = e.target.closest('.tag'); if (!b) return;
  const tipo = b.dataset.tipo;
  if (b.dataset.nueva != null) {
    const ctx = {cat: $('fCat').value.trim(), sub: $('fSub').value.trim()};
    const t = agregarEtiqueta(tipo, b.dataset.nueva, ctx);
    toast(`Etiqueta de ${NOMBRE[tipo]} agregada: ${t}`);
    elegir(tipo, t); return;
  }
  elegir(tipo, b.dataset.t);
});
// al tocar fuera de los campos se esconden las sugerencias
$('edit').addEventListener('focusin', e => { const t = Object.entries(CAMPOS).find(([, id]) => id === e.target.id); if (!t && !e.target.closest('.tags')) { activo = null; pintarChips(); } });
// al guardar, un producto nuevo recuerda su categoría y subcategoría para la próxima vez
function recordar(p) {
  const i = mias.prod.findIndex(x => norm(txt(x)) === norm(p.prod));
  if (i >= 0 && p.cat) { mias.prod[i] = {t: txt(mias.prod[i]), cat: p.cat, sub: p.sub || ''}; guardarMias(); }
  if (p.sub && p.cat) { const j = mias.sub.findIndex(x => norm(txt(x)) === norm(p.sub)); if (j >= 0 && !mias.sub[j].cat) { mias.sub[j] = {t: txt(mias.sub[j]), cat: p.cat}; guardarMias(); } }
}

function setThumb(src, note) {
  $('thumb').innerHTML = src ? `<img src="${esc(src)}" alt="Imagen del producto">` : 'Aquí aparece la foto del producto';
  $('isrc').textContent = note || '';
  $('noImg').hidden = !src;
}
function paintAlts() {
  $('alts').hidden = cands.length < 2;
  $('alts').innerHTML = cands.map((c, i) => `<button class="alt" type="button" data-i="${i}" aria-pressed="${img.k === 'web' && img.c === c}" title="${esc(c.title || '')}" aria-label="Usar imagen ${i + 1}: ${esc(c.title || '')}"><img src="${esc(c.thumb)}" alt="" loading="lazy"></button>`).join('');
}
function useCand(c) { img = {k: 'web', c}; setThumb(c.src, `Foto de ${c.from}: ${c.title}. Si no es, toca otra abajo.`); paintAlts(); }
function linksTiendas(q) {
  const e = encodeURIComponent(q);
  $('tWong').href = `https://www.wong.pe/${e}?_q=${e}&map=ft`;
  $('tMetro').href = `https://www.metro.pe/${e}?_q=${e}&map=ft`;
  $('tPlaza').href = `https://www.plazavea.com.pe/search/?_query=${e}`;
  $('tiendas').hidden = false;
}
async function webSearch(force) {
  const prod = $('fProd').value.trim(), marca = $('fMarca').value.trim();
  clearTimeout(searchT);
  if (prod.length < 3 && marca.length < 2) { if (force) $('isrc').textContent = 'Primero elige el producto.'; return; }
  const gen = ++searchGen;
  $('isrc').textContent = 'Buscando la foto en los supermercados…';
  linksTiendas([prod, marca].filter(Boolean).join(' '));
  let list = [];
  try { list = await buscarFotos(prod, marca, $('fDesc').value, $('fCant').value.replace(',', '.'), $('fUni').value); }
  catch { if (gen === searchGen) $('isrc').textContent = 'No pude cargar las fotos de los supermercados (¿sin internet?). Puedes poner tu propia foto.'; return; }
  if (gen !== searchGen) return;
  cands = list;
  if (!list.length) { if (img.k !== 'mine') { if (img.k === 'web') { img = {k: 'keep'}; setThumb(current ? imgSrc(current) : '', ''); } $('isrc').textContent = `No encontré “${[prod, marca].filter(Boolean).join(' ')}” en Wong, Metro ni Plaza Vea. Pon tu propia foto o búscala en las tiendas.`; } paintAlts(); return; }
  if (force || !imgManual) useCand(list[0]); else { $('isrc').textContent = 'Encontré fotos en los supermercados: toca una para usarla.'; paintAlts(); }
}
function datosCambiaron() {
  if (imgManual || current) return; // al editar no se cambia la foto sola
  clearTimeout(searchT); searchT = setTimeout(() => webSearch(false), 500);
}
$('fDesc').addEventListener('input', datosCambiaron);
$('fCant').addEventListener('input', datosCambiaron);
$('fUni').addEventListener('change', datosCambiaron);
$('webBtn').onclick = () => { imgManual = false; webSearch(true); };
$('alts').onclick = e => { const b = e.target.closest('.alt'); if (b) { imgManual = true; useCand(cands[+b.dataset.i]); } };
$('fImg').onchange = async e => {
  const f = e.target.files[0]; e.target.value = ''; if (!f) return;
  try { const blob = await shrink(f, 1200); const old = img.k === 'mine' && img.url; img = {k: 'mine', blob, url: URL.createObjectURL(blob)}; if (old) URL.revokeObjectURL(old); imgManual = true; searchGen++; setThumb(img.url, 'Tu foto'); paintAlts(); }
  catch (err) { $('eMsg').textContent = err.message; }
};
$('noImg').onclick = () => { img = {k: 'none'}; imgManual = true; searchGen++; setThumb('', 'Sin foto'); paintAlts(); };
// pegar una imagen copiada (por ejemplo desde la página del supermercado) con Ctrl+V o "Pegar"
$('edit').addEventListener('paste', async e => {
  const f = [...(e.clipboardData?.items || [])].find(i => i.type.startsWith('image/'))?.getAsFile(); if (!f) return;
  e.preventDefault(); const blob = await shrink(f, 1200).catch(() => null); if (!blob) return;
  img = {k: 'mine', blob, url: URL.createObjectURL(blob)}; imgManual = true; searchGen++; setThumb(img.url, 'Imagen pegada'); paintAlts();
});
$('form').onsubmit = async e => {
  e.preventDefault();
  const cap = s => { s = s.replace(/\s+/g, ' ').trim(); return s ? s.charAt(0).toUpperCase() + s.slice(1) : ''; };
  const prod = cap($('fProd').value), marca = cap($('fMarca').value), categoria = cap($('fCat').value), subcat = cap($('fSub').value);
  if (!prod) { $('eMsg').textContent = 'Falta el producto.'; $('fProd').focus(); return; }
  const pv = $('fPrice').value.trim().replace(/^s\/\.?|[\s$]/gi, '').replace(',', '.');
  const price = pv === '' ? null : Math.round(parseFloat(pv) * 100) / 100;
  if (pv !== '' && isNaN(price)) { $('eMsg').textContent = 'El precio no es un número.'; $('fPrice').focus(); return; }
  const cv = $('fCant').value.trim().replace(',', '.'), cant = cv === '' ? null : Number(cv);
  if (cv !== '' && !(cant > 0)) { $('eMsg').textContent = 'La cantidad no es un número.'; $('fCant').focus(); return; }
  const now = Date.now(), was = current;
  const p = {...(was || {}), id: was?.id || newId(), prod, marca, name: [prod, marca].filter(Boolean).join(' '), price, cat: categoria, sub: subcat, cant, unidad: cant ? $('fUni').value : '', desc: $('fDesc').value.trim(), created: was?.created || now, updated: now};
  $('saveBtn').disabled = true; $('saveBtn').textContent = 'Guardando…';
  try {
    if (img.k === 'none') { delete p.foto; delete p.fotoUrl; delete p.fotoDe; p.noAuto = true; }
    else if (img.k === 'mine') { p.foto = img.blob; delete p.fotoUrl; delete p.fotoDe; delete p.noAuto; }
    else if (img.k === 'web') {
      delete p.noAuto; p.fotoDe = img.c.from;
      try { p.foto = await fetchImage(img.c.src); delete p.fotoUrl; } catch { delete p.foto; p.fotoUrl = img.c.src; }
    }
    searchGen++;
    await put(p); recordar(p);
    $('edit').close();
    if (was && reopen) openView(p);
    if (!was) {
      toast(`“${p.name}” agregado`, 'Agregar otro', () => openEdit(null));
      if (!p.foto && !p.fotoUrl && !p.noAuto) autoPhoto(p);
    } else toast('Cambios guardados');
  } catch (err) { $('eMsg').textContent = 'No se pudo guardar: ' + (err && err.message || err); }
  finally { $('saveBtn').disabled = false; $('saveBtn').textContent = 'Guardar producto'; }
};
$('edit').addEventListener('close', () => { searchGen++; clearTimeout(searchT); activo = null; });

/* ================= Administrar etiquetas ================= */
let etTipo = 'prod';
function hojaEtiquetas() {
  const all = [...etiquetas(etTipo).values()].sort((a, b) => a.t.localeCompare(b.t, 'es'));
  const tuyas = all.filter(e => e.src === 'mia');
  sheet('Etiquetas', `
    <div class="seg" role="tablist">${Object.entries(NOMBRE).map(([k, v]) => `<button type="button" role="tab" data-et="${k}" aria-selected="${k === etTipo}">${{prod: 'Productos', marca: 'Marcas', cat: 'Categorías', sub: 'Subcategorías'}[k]}</button>`).join('')}</div>
    <form id="etForm" class="etadd"><input id="etNew" placeholder="Nueva etiqueta de ${NOMBRE[etTipo]}" autocomplete="off" aria-label="Nueva etiqueta">${etTipo === 'prod' || etTipo === 'sub' ? `<input id="etCat" list="etCats" placeholder="Categoría" autocomplete="off" aria-label="Categoría"><datalist id="etCats">${[...etiquetas('cat').values()].map(e => `<option value="${esc(e.t)}">`).join('')}</datalist>` : ''}${etTipo === 'prod' ? `<input id="etSub" list="etSubs" placeholder="Subcategoría" autocomplete="off" aria-label="Subcategoría"><datalist id="etSubs">${[...etiquetas('sub').values()].map(e => `<option value="${esc(e.t)}">`).join('')}</datalist>` : ''}<button class="btn pri" type="submit">Agregar</button></form>
    <input id="etQ" type="search" placeholder="Buscar entre ${all.length} etiquetas…" autocomplete="off" aria-label="Buscar etiqueta" class="etq">
    <p class="meta" style="margin:0">${tuyas.length ? `Agregaste ${tuyas.length}. ` : ''}Toca la × para quitar una etiqueta que no usas.</p>
    <div class="etlist" id="etList"></div>`);
  const pintar = () => {
    const q = norm($('etQ').value).trim();
    const list = all.filter(e => !q || norm(e.t).includes(q)).slice(0, 300);
    $('etList').innerHTML = list.map(e => `<span class="tag${e.src === 'mia' ? ' mia' : ''}">${esc(e.t)}<button type="button" data-quitar="${esc(e.t)}" aria-label="Quitar ${esc(e.t)}">×</button></span>`).join('') || '<span class="meta">Ninguna coincide.</span>';
  };
  pintar();
  $('etQ').oninput = pintar;
  $('etForm').onsubmit = ev => { ev.preventDefault(); const t = agregarEtiqueta(etTipo, $('etNew').value, {cat: $('etCat')?.value.trim() || '', sub: $('etSub')?.value.trim() || ''}); if (t) { toast(`Etiqueta agregada: ${t}`); hojaEtiquetas(); $('etNew').focus(); } };
  $('etList').onclick = ev => { const b = ev.target.closest('[data-quitar]'); if (b) { quitarEtiqueta(etTipo, b.dataset.quitar); b.parentElement.remove(); } };
  $('sB').querySelector('.seg').onclick = ev => { const b = ev.target.closest('[data-et]'); if (b) { etTipo = b.dataset.et; hojaEtiquetas(); } };
}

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
$('chips').onclick = e => { const b = e.target.closest('.chip'); if (b) { cat = b.dataset.cat; sub = ''; render(); } };
$('subchips').onclick = e => { const b = e.target.closest('.chip'); if (b) { sub = b.dataset.sub; render(); } };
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
    <button class="btn" type="button" data-act="etiquetas">Administrar etiquetas</button>
    ${sin ? `<button class="btn" type="button" data-act="fotos">Buscar imágenes para ${sin} producto${sin === 1 ? '' : 's'} sin foto</button>` : ''}
    <p class="meta" style="margin:0">Fotos de Wong, Metro y Plaza Vea${indice ? ` (lista del ${esc(indice.v)})` : ''}.</p>`);
};
const toData = b => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = rej; r.readAsDataURL(b); });
async function menuAct(a) {
  if (a === 'export') {
    const out = [];
    for (const p of items) { const {foto, ...rest} = p; out.push(foto instanceof Blob ? {...rest, foto: await toData(foto)} : rest); }
    const blob = new Blob([JSON.stringify({app: 'catalogo', v: 2, fecha: new Date().toISOString(), etiquetas: mias, productos: out})], {type: 'application/json'});
    const d = new Date(), f = `catalogo-${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}.json`;
    const file = new File([blob], f, {type: 'application/json'});
    if (navigator.canShare && navigator.canShare({files: [file]}) && /android|iphone|ipad/i.test(navigator.userAgent)) {
      try { await navigator.share({files: [file], title: 'Copia del catálogo'}); $('sheet').close(); return; } catch (e) { if (e.name === 'AbortError') return; }
    }
    const u = URL.createObjectURL(blob), l = document.createElement('a'); l.href = u; l.download = f; document.body.append(l); l.click(); l.remove(); setTimeout(() => URL.revokeObjectURL(u), 5000);
    $('sheet').close(); toast('Copia guardada: ' + f);
  } else if (a === 'import') $('impFile').click();
  else if (a === 'etiquetas') hojaEtiquetas();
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
    if (j.etiquetas) for (const k of ['prod', 'marca', 'cat', 'sub']) for (const x of j.etiquetas[k] || []) agregarEtiqueta(k, txt(x), x);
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
window.__fotos = buscarFotos; window.__sugerir = sugerir; window.__marcasDe = marcasDe;
}

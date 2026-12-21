"""Arma imagenes.json: productos de Wong, Metro y Plaza Vea con su foto.

Las tiendas no dejan que otra página consulte su buscador desde el navegador,
así que la app usa este índice guardado. Para actualizarlo:
    python herramientas/indice.py
(o con --reusar para rearmar sin volver a descargar) y luego git push.
"""
import json, re, sys, time, unicodedata, urllib.parse, urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

TIENDAS = {
    # letra: (dominio, servidor de imágenes)
    'w': ('www.wong.pe', 'wongfood.vteximg.com.br'),
    'm': ('www.metro.pe', 'metroio.vteximg.com.br'),
    'p': ('www.plazavea.com.pe', 'plazavea.vteximg.com.br'),
}
# secciones que se indexan (las de un supermercado / minimarket / ferretería)
SI = re.compile(r'abarrote|bebida|agua|limpieza|mascota|cerveza|vino|licor|higiene|cuidado personal|belleza|desayuno|l[aá]cteo|huevo|embutido|fiambre|queso|congelado|panader|beb[eé]|ni[nñ]o|librer|mejoramiento del hogar|frutas|carnes|saludable|vive sano|dermocosm', re.I)
NO = re.compile(r'juguet|ropa|vestuario|calzado|muebles|dormitorio|tecnolog|electro|deporte|navidad|donaci|promocional|flujo|garant|^[a-z]$', re.I)

UA = {'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/124 Safari/537.36'}

def get(url, tries=4):
    for i in range(tries):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=30) as r:
                return json.loads(r.read().decode('utf-8'))
        except Exception as e:
            if i == tries - 1:
                print('  falló', url[:100], e, file=sys.stderr)
                return None
            time.sleep(2 + i * 3)

def hojas(nodo, ruta):
    ruta = ruta + [nodo['id']]
    hijos = nodo.get('children') or []
    if not hijos:
        return [ruta]
    out = []
    for h in hijos:
        out += hojas(h, ruta)
    return out

def norm(s):
    return unicodedata.normalize('NFD', s).encode('ascii', 'ignore').decode().lower()

def tienda(letra):
    dom, img = TIENDAS[letra]
    arbol = get(f'https://{dom}/api/catalog_system/pub/category/tree/3') or []
    rutas = []
    for d in arbol:
        if SI.search(d['name']) and not NO.search(d['name']):
            rutas += hojas(d, [])
    print(f'{dom}: {len(rutas)} categorías', file=sys.stderr)
    prods = []

    def baja(ruta):
        out, desde = [], 0
        while desde < 2500:
            fq = urllib.parse.quote('C:/' + '/'.join(map(str, ruta)) + '/')
            j = get(f'https://{dom}/api/catalog_system/pub/products/search?fq={fq}&_from={desde}&_to={desde + 49}')
            if not j:
                break
            for p in j:
                try:
                    u = p['items'][0]['images'][0]['imageUrl']
                except (KeyError, IndexError):
                    continue
                m = re.search(r'/arquivos/ids/(\d+)', u)
                if not m or img not in u:
                    continue
                cats = (p.get('categories') or [''])[0].strip('/').split('/')
                out.append({'n': p['productName'].strip(), 'b': (p.get('brand') or '').strip(), 'i': letra + m.group(1), 'c': cats[1] if len(cats) > 1 else cats[0], 'd': cats[0]})
            if len(j) < 50:
                break
            desde += 50
        return out

    with ThreadPoolExecutor(6) as ex:
        for i, r in enumerate(ex.map(baja, rutas)):
            prods += r
    print(f'{dom}: {len(prods)} productos', file=sys.stderr)
    return prods

# secciones de Plaza Vea que no se guardan (casi todo es de vendedores externos y no son de catálogo de tienda)
PV_NO = re.compile(r'maquillaje|cosm[eé]tic|facial|perfume|fragancia|vitamina|juguete|estimulaci|coches|sillas para beb|mochila|dormitorio|regalos|fiestas|arte y dise|cer[aá]mico|jardiner|vestimenta|protecci[oó]n solar|piel corporal|libros|seguridad del beb|accesorios para (perros|gatos)', re.I)

def letra_marca(b):
    k = re.sub(r'[^a-z0-9]', '', norm(b))
    return k[0] if k and k[0].isalpha() else '_'

def construir(todos):
    # sin repetidos (mismo nombre en dos tiendas: se queda el primero, Wong > Metro > Plaza Vea)
    vistos, unicos = set(), []
    for p in todos:
        if p['i'][0] == 'p' and PV_NO.search(p['c']):
            continue
        k = re.sub(r'[^a-z0-9]', '', norm(p['n']))
        if k in vistos:
            continue
        vistos.add(k)
        unicos.append(p)
    cuenta = {}
    for p in unicos:
        if p['b']:
            cuenta[p['b']] = cuenta.get(p['b'], 0) + 1
    marcas = sorted(cuenta, key=norm)
    mi = {m: i for i, m in enumerate(marcas)}
    cats = sorted({p['c'] for p in unicos if p['c']}, key=norm)
    ci = {c: i for i, c in enumerate(cats)}
    fila = lambda p: [p['n'], mi.get(p['b'], -1), ci.get(p['c'], -1), p['i']]
    raiz = Path(__file__).resolve().parent.parent
    # imagenes.json: Wong y Metro (se carga siempre). imagenes/pv-<letra>.json: Plaza Vea por inicial de la marca.
    nucleo = [fila(p) for p in unicos if p['i'][0] != 'p']
    pv = {}
    for p in unicos:
        if p['i'][0] == 'p':
            pv.setdefault(letra_marca(p['b']), []).append(fila(p))
    carpeta = raiz / 'imagenes'
    carpeta.mkdir(exist_ok=True)
    for f in carpeta.glob('pv-*.json'):
        f.unlink()
    for l, filas in pv.items():
        (carpeta / f'pv-{l}.json').write_text(json.dumps(filas, ensure_ascii=False, separators=(',', ':')), encoding='utf-8')
    dest = raiz / 'imagenes.json'
    dest.write_text(json.dumps({'v': time.strftime('%Y-%m-%d'), 'img': {k: v[1] for k, v in TIENDAS.items()}, 'marcas': marcas, 'n': [cuenta[m] for m in marcas], 'cats': cats, 'pv': sorted(pv), 'p': nucleo}, ensure_ascii=False, separators=(',', ':')), encoding='utf-8')
    tot = sum(f.stat().st_size for f in carpeta.glob('pv-*.json'))
    print(f'{len(nucleo)} de Wong/Metro ({dest.stat().st_size // 1024} KB) + {sum(map(len, pv.values()))} de Plaza Vea en {len(pv)} archivos ({tot // 1024} KB); {len(marcas)} marcas', file=sys.stderr)

def main():
    crudo = Path(__file__).resolve().parent / 'crudo.json'
    if '--reusar' in sys.argv and crudo.exists():
        todos = json.loads(crudo.read_text(encoding='utf-8'))
    else:
        todos = []
        for letra in TIENDAS:
            todos += tienda(letra)
        crudo.write_text(json.dumps(todos, ensure_ascii=False), encoding='utf-8')
    construir(todos)

if __name__ == '__main__':
    main()

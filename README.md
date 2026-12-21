# Catálogo de productos

App web instalable (PWA) para anotar productos con producto, marca, categoría y precio.

- Cada campo sugiere etiquetas mientras escribes (etiquetas.js: unos 670 productos, marcas peruanas y 20 categorías, más las marcas de los supermercados). Puedes agregar las tuyas desde el formulario o en Más → Etiquetas.
- Al elegir un producto la categoría se completa sola, y se ofrecen las marcas que se venden de ese producto.
- Foto automática de Wong, Metro o Plaza Vea, o tu propia foto.
- Buscador instantáneo, edición y copia de seguridad (incluye tus etiquetas).
- Los datos se guardan solo en el dispositivo (IndexedDB).

## Fotos de los supermercados

Las tiendas no permiten consultar su buscador desde otra página, así que la lista de productos con foto se guarda en la app:
`imagenes.json` (Wong y Metro) e `imagenes/pv-*.json` (Plaza Vea, por inicial de la marca). Para actualizarla:

    python herramientas/indice.py

y luego `git push`.

Ábrela en https://pancracio38.github.io/catalogo/

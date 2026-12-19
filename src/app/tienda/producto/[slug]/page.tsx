// Ruta destino: C:\Users\Usuario\Documents\sistema-habitus-sd\src\app\tienda\producto\[slug]\page.tsx
//
// Página de detalle de un producto puntual (una variante/sabor = una URL
// propia, indexable). Lee de articulos_catalogo_web, igual que el listado —
// nunca de la tabla articulos directo (esa vista ya excluye costo_sin_iva
// y demás columnas internas).

//
// CACHÉ (06/11/2026): la ficha ya NO se calcula en cada visita. Se genera la
// primera vez que alguien (o un bot) la pide, queda en caché de Vercel y se
// regenera como máximo cada hora (ISR) o al instante cuando el panel guarda un
// artículo/precio/foto o se concreta una venta (lib/tienda/revalidarTiendaServidor.ts).
// Por eso usa el cliente público sin cookies (createPublicClient): leer
// cookies() la volvería dinámica de nuevo. El stock que se ve acá puede
// atrasar unos minutos, pero el checkout vuelve a validarlo en tiempo real.

import { cache } from 'react'
import { createPublicClient } from '@/lib/supabase/publico'
import { idDesdeSlugProducto, armarSlugProducto } from '@/lib/slug'
import { notFound } from 'next/navigation'
import Link from 'next/link'
import { ChevronRight, ChevronLeft } from 'lucide-react'
import DetalleAgregar from '@/components/tienda/DetalleAgregar'
import GaleriaProducto from '@/components/tienda/GaleriaProducto'
import CarritoBoton from '@/components/tienda/CarritoBoton'
import { Mail, Phone, MapPin } from 'lucide-react'
import type { Metadata } from 'next'
import { compararSabores } from '@/lib/ordenSabores'
import { BASE_URL, tieneUrlPropia, urlCategoria } from '@/lib/tienda/categorias'

interface ArticuloCatalogo {
  id: number
  nombre: string
  nombre_base: string | null
  descripcion: string | null
  precio: number
  precio_original: number
  en_oferta: boolean
  rubro: string | null
  marca_id: number | null
  marca: string | null
  atributo_nombre: string | null
  atributo_valor: string | null
  sabor: string | null
  stock: number
  imagen_url: string | null
  es_combo: boolean | null
  combo_items: { cantidad: number; nombre: string }[] | null
}

export const revalidate = 3600

// Sin generateStaticParams Next trata esta ruta como dinámica (ƒ) y la
// recalcula en cada visita aunque tenga revalidate. Devolver una lista vacía
// no genera nada al compilar (no consulta la base), pero habilita que cada
// ficha se genere la primera vez que alguien la pide y quede en caché.
// dynamicParams queda en true (valor por defecto): cualquier id válido funciona.
export function generateStaticParams() {
  return []
}

// Se vuelve a pedir '*' de la vista (como estaba antes del cambio de caché): una
// lista explícita de columnas rompió la ficha (404 en todos los productos)
// porque la vista no expone alguna de ellas. Es seguro: la vista ya excluye
// costo y demás datos internos, y ahora la consulta corre solo al regenerar
// la ficha, no en cada visita.
const COLUMNAS_FICHA = '*'

const fmt = (n: number) => '$' + n.toLocaleString('es-AR', { minimumFractionDigits: 2 })
const fmtEntero = (n: number) => '$' + n.toLocaleString('es-AR', { maximumFractionDigits: 0 })

// Texto para Google (meta description y datos estructurados): mismo contenido que la
// ficha pero sin emojis ni saltos de línea. No cambia ninguna palabra de la descripción.
function limpiarTexto(texto: string): string {
  return texto
    .replace(/[\u{1F000}-\u{1FAFF}\u{2300}-\u{23FF}\u{2600}-\u{27BF}\u{2B00}-\u{2BFF}\u{FE0F}\u{200D}]/gu, '')
    .replace(/\s+/g, ' ')
    .trim()
}

// Corta en el límite de una palabra (no a mitad) y agrega "…" si hubo recorte.
function cortarEnPalabra(texto: string, max: number): string {
  if (texto.length <= max) return texto
  const corte = texto.slice(0, max - 1)
  const ultimoEspacio = corte.lastIndexOf(' ')
  const base = ultimoEspacio > max * 0.6 ? corte.slice(0, ultimoEspacio) : corte
  return base.replace(/[\s,;:.\-–—]+$/, '') + '…'
}

// Nombre con el sabor/variante al final (cada sabor tiene su propia URL), sin repetirlo
// si el nombre ya lo incluye.
function nombreConVariante(titulo: string, etiqueta: string | null): string {
  return etiqueta && !titulo.toLowerCase().includes(etiqueta.toLowerCase()) ? `${titulo} - ${etiqueta}` : titulo
}

// Texto a mostrar por variante: prioriza el sabor (sabor_id) y, si no tiene,
// cae al atributo genérico (atributo_valor — hoy se usa para color en
// accesorios como shakers y botellas, pero sirve para cualquier atributo).
function etiquetaVariante(v: { sabor: string | null; atributo_valor: string | null }): string | null {
  return v.sabor || v.atributo_valor || null
}

// Glosa legal fija que se agrega al final de (casi) todas las descripciones
// cargadas manualmente. Se resalta en negrita sin tocar el dato en sí
// (articulos.descripcion sigue siendo texto plano) — si en algún momento
// cambia la redacción exacta de la glosa, hay que actualizarla acá también.
const GLOSA_DIETARIA =
  'Este producto es un suplemento dietario, no es un medicamento. Consulte a su médico y/o farmacéutico.'

function renderDescripcion(texto: string) {
  const idx = texto.indexOf(GLOSA_DIETARIA)
  if (idx === -1) return texto

  const antes = texto.slice(0, idx)
  const despues = texto.slice(idx + GLOSA_DIETARIA.length)

  return (
    <>
      {antes}
      <strong>{GLOSA_DIETARIA}</strong>
      {despues}
    </>
  )
}

// cache() de React: generateMetadata y la página llaman a esta función con el
// mismo slug en el mismo render; así las consultas se hacen una sola vez en
// vez de dos (antes eran 6 consultas por visita, ahora 3).
const buscarProducto = cache(async (slug: string) => {
  const id = idDesdeSlugProducto(slug)
  if (id === null) return null

  const supabase = createPublicClient()
  const { data: producto, error: errorProducto } = await supabase
    .from('articulos_catalogo_web')
    .select(COLUMNAS_FICHA)
    .eq('id', id)
    .maybeSingle()

  // Un error de consulta NO es "producto inexistente": si se tratara igual, un
  // fallo pasajero guardaría un 404 en caché. Se lanza para que Next conserve
  // la versión anterior (o muestre error sin cachearlo).
  if (errorProducto) throw new Error('Error al leer el producto ' + id + ': ' + errorProducto.message)

  if (!producto) return null

  const { data: imagenes } = await supabase
    .from('articulo_imagenes')
    .select('url, alt_text, orden, es_principal')
    .eq('articulo_id', producto.id)
    .order('orden', { ascending: true })

  // Mismo criterio de agrupación que el listado (tienda/page.tsx): variantes
  // = mismo nombre_base + misma marca. Si no tiene nombre_base, es un
  // artículo suelto sin sabores para elegir.
  let variantes: ArticuloCatalogo[] = [producto]
  if (producto.nombre_base) {
    let query = supabase
      .from('articulos_catalogo_web')
      .select(COLUMNAS_FICHA)
      .eq('nombre_base', producto.nombre_base)

    query = producto.marca_id === null ? query.is('marca_id', null) : query.eq('marca_id', producto.marca_id)

    const { data } = await query
    if (data && data.length > 0) variantes = data
  }

  // Alfabético, con "Neutro" siempre al final (ver lib/ordenSabores.ts)
  variantes = [...variantes].sort((a, b) => compararSabores(etiquetaVariante(a), etiquetaVariante(b)))

  const fotos = imagenes && imagenes.length > 0
    ? imagenes.map(img => ({ url: img.url, alt: img.alt_text || '' }))
    : producto.imagen_url
    ? [{ url: producto.imagen_url, alt: '' }]
    : []

  return { producto: producto as unknown as ArticuloCatalogo, variantes: variantes as unknown as ArticuloCatalogo[], fotos }
})

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await params
  const resultado = await buscarProducto(slug)
  if (!resultado) return { title: 'Producto no encontrado — Hábitus SD' }

  const { producto, fotos, variantes } = resultado
  const titulo = producto.nombre_base || producto.nombre
  // Foto para la vista previa: la primera de la galería (articulo_imagenes) y,
  // si no hay, imagen_url. Antes se usaba solo imagen_url, que en artículos con
  // varias fotos puede estar vacío y la tarjeta salía sin imagen (08/10/2026).
  const imagenVistaPrevia = fotos[0]?.url || producto.imagen_url
  // Cada sabor/variante tiene su propia URL: el título que ven Google y las
  // vistas previas (WhatsApp, redes) tiene que incluir el sabor, si no todas
  // las variantes se ven con el mismo nombre (pedido 08/10/2026).
  const etiquetaProducto = etiquetaVariante(producto)
  const tituloVariante = nombreConVariante(titulo, etiquetaProducto)
  // Si esta variante no tiene descripción propia se usa la de una hermana (igual que la ficha).
  const textoMeta = limpiarTexto(producto.descripcion || variantes.find(v => v.descripcion)?.descripcion || '')
  const descripcionCorta = textoMeta
    ? cortarEnPalabra(textoMeta, 155)
    : `${titulo}${producto.marca ? ` — ${producto.marca}` : ''}. Comprá online con envío en Cinco Saltos, Río Negro.`

  return {
    title: `${tituloVariante}${producto.marca ? ` — ${producto.marca}` : ''} | Hábitus SD`,
    description: descripcionCorta,
    // URL oficial de esta variante: sin esto, la misma ficha responde bajo cualquier slug
    // (/tienda/producto/1215-lo-que-sea) y Google la vería como páginas duplicadas.
    alternates: { canonical: `${BASE_URL}/tienda/producto/${armarSlugProducto(producto.id, titulo)}` },
    openGraph: {
      title: tituloVariante,
      // Texto corto para la tarjeta de WhatsApp/redes: solo la marca, sin precio
      // ni lugar de retiro — la idea es que la persona entre al link para ver
      // el detalle. La descripción larga (arriba) queda para Google.
      description: producto.marca || tituloVariante,
      images: imagenVistaPrevia ? [imagenVistaPrevia] : [],
    },
  }
}

export default async function DetalleProductoPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params
  const resultado = await buscarProducto(slug)
  if (!resultado) notFound()

  const { producto, variantes, fotos } = resultado
  const titulo = producto.nombre_base || producto.nombre
  const tieneVariantes = variantes.length > 1
  const sinStock = producto.stock <= 0
  // Una oferta solo cuenta si el precio de oferta es MENOR al precio normal:
  // si están iguales (o la oferta es mayor) no se muestra cartel, tachado ni %.
  const enOferta = producto.en_oferta && producto.precio < producto.precio_original

  // Casi todo el contenido de la descripción (composición, beneficios, modo
  // de uso) es igual entre sabores de un mismo producto — solo cambia el
  // sabor puntual. Si esta variante no tiene descripción propia cargada,
  // se usa la de cualquier hermana del mismo grupo que sí la tenga, en vez
  // de dejarlo en blanco. Así alcanza con cargar UNA descripción por
  // familia de producto, no una por cada sabor.
  const descripcionAMostrar = producto.descripcion || variantes.find(v => v.descripcion)?.descripcion || null

  // JSON-LD — mismos datos que después van a alimentar los feeds de
  // Facebook/Google Shopping, reutilizados acá para que Google entienda
  // precio/disponibilidad/marca de la página directamente. Todo sale de la base
  // (la disponibilidad se calcula con el stock real, nunca fija).
  const urlProducto = `${BASE_URL}/tienda/producto/${armarSlugProducto(producto.id, titulo)}`
  const urlsImagen = fotos.length > 0 ? fotos.slice(0, 5).map(f => f.url) : producto.imagen_url ? [producto.imagen_url] : []
  const textoLd = descripcionAMostrar ? cortarEnPalabra(limpiarTexto(descripcionAMostrar), 1000) : ''
  const jsonLd = {
    '@context': 'https://schema.org',
    '@type': 'Product',
    name: nombreConVariante(titulo, etiquetaVariante(producto)),
    description: textoLd || undefined,
    image: urlsImagen.length > 0 ? urlsImagen : undefined,
    brand: producto.marca ? { '@type': 'Brand', name: producto.marca } : undefined,
    sku: String(producto.id),
    category: producto.rubro || undefined,
    offers: {
      '@type': 'Offer',
      priceCurrency: 'ARS',
      price: producto.precio,
      availability: sinStock ? 'https://schema.org/OutOfStock' : 'https://schema.org/InStock',
      itemCondition: 'https://schema.org/NewCondition',
      url: urlProducto,
      seller: { '@type': 'Organization', name: 'Hábitus Suplementos Deportivos', url: BASE_URL },
    },
  }

  // Migas de pan para Google (Tienda > Categoría > Producto). La categoría solo se incluye
  // si tiene página propia.
  const migas = [
    { name: 'Tienda', url: `${BASE_URL}/tienda` },
    ...(producto.rubro && tieneUrlPropia(producto.rubro)
      ? [{ name: producto.rubro, url: `${BASE_URL}${urlCategoria(producto.rubro)}` }]
      : []),
    { name: titulo, url: urlProducto },
  ]
  const breadcrumbLd = {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: migas.map((m, i) => ({ '@type': 'ListItem', position: i + 1, name: m.name, item: m.url })),
  }

  return (
    <div className="min-h-screen bg-surface-subtle">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }} />
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(breadcrumbLd) }} />

      {/* Header — igual al del listado */}
      <header className="bg-charcoal text-white">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 py-6 relative flex items-center justify-center">
          <Link href="/tienda">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/logo-habitus-texto.svg" alt="Hábitus SD — Suplementos Deportivos" className="h-11 sm:h-20 md:h-24 w-auto" />
          </Link>
          <div className="absolute right-4 sm:right-6 top-1/2 -translate-y-1/2">
            <CarritoBoton />
          </div>
        </div>
      </header>

      <div className="max-w-6xl mx-auto px-4 sm:px-6 py-6">
        <Link
          href="/tienda"
          className="inline-flex items-center gap-1.5 text-sm font-medium text-charcoal hover:text-offer-teal transition-colors mb-4"
        >
          <ChevronLeft className="w-4 h-4" />
          Volver al catálogo
        </Link>

        {/* Breadcrumb */}
        <nav aria-label="Ruta de navegación" className="flex items-center gap-1.5 text-xs text-medium-gray mb-5 flex-wrap">
          <Link href="/tienda" className="hover:text-charcoal transition-colors">Tienda</Link>
          {producto.rubro && (
            <>
              <ChevronRight className="w-3 h-3" />
              <Link href={urlCategoria(producto.rubro)} className="hover:text-charcoal transition-colors">
                {producto.rubro}
              </Link>
            </>
          )}
          <ChevronRight className="w-3 h-3" />
          <span className="text-charcoal">{titulo}</span>
        </nav>

        <div className="bg-white border border-border-gray rounded-xl overflow-hidden grid grid-cols-1 md:grid-cols-2 gap-0">
          {/* Galería de fotos */}
          <GaleriaProducto titulo={titulo} fotos={fotos} enOferta={enOferta} sinStock={sinStock} />

          {/* Datos */}
          <div className="p-6 flex flex-col">
            {producto.marca && <p className="text-xs text-medium-gray uppercase tracking-wide">{producto.marca}</p>}
            <h1 className="text-xl sm:text-2xl font-semibold text-charcoal leading-snug mt-1">{titulo}</h1>

            {/* Selector de variante — links reales, cada uno con su propia URL indexable */}
            {tieneVariantes && (
              <div className="mt-4">
                <p className="text-xs font-medium text-medium-gray mb-1.5">
                  {producto.atributo_nombre || (variantes.some(v => v.sabor) ? 'Sabor' : 'Variante')}
                </p>
                <div role="group" aria-label="Variantes disponibles" className="flex flex-wrap gap-1.5">
                  {variantes.map(v => {
                    const esActual = v.id === producto.id
                    const etiqueta = etiquetaVariante(v)
                    return (
                      <Link
                        key={v.id}
                        href={`/tienda/producto/${armarSlugProducto(v.id, titulo)}`}
                        title={v.stock <= 0 ? `${etiqueta || 'Variante'} — sin stock` : etiqueta || ''}
                        aria-current={esActual ? 'page' : undefined}
                        className={`relative px-2 py-0.5 rounded-full text-xs font-medium border transition-colors before:content-[''] before:absolute before:inset-0 before:-m-2 before:pointer-events-none ${
                          esActual
                            ? 'bg-offer-teal text-white border-offer-teal ring-2 ring-offer-teal ring-offset-1'
                            : v.stock <= 0
                            ? 'bg-white text-gray-500 line-through border-border-gray'
                            : 'bg-white text-gray-600 border-gray-300 hover:border-offer-teal focus:ring-2 focus:ring-offer-teal focus:ring-offset-1'
                        }`}
                      >
                        {etiqueta || 'Variante'}
                      </Link>
                    )
                  })}
                </div>
              </div>
            )}

            {producto.es_combo && producto.combo_items && producto.combo_items.length > 0 && (
              <div className="mt-4 rounded-lg border border-border-gray bg-surface-subtle px-3 py-2.5">
                <p className="text-xs font-semibold text-charcoal uppercase tracking-wide mb-1">Este combo incluye</p>
                <ul className="text-sm text-medium-gray space-y-0.5">
                  {producto.combo_items.map((it, i) => (
                    <li key={i}>{it.cantidad} × {it.nombre}</li>
                  ))}
                </ul>
              </div>
            )}

            {!tieneVariantes && producto.atributo_valor && (
              <p className="text-sm text-medium-gray mt-2">{producto.atributo_valor}</p>
            )}

            {enOferta ? (
              <div className="flex items-baseline gap-2 flex-wrap mt-4">
                <p className="text-2xl font-bold text-offer-teal">{fmt(producto.precio)}</p>
                <p className="text-base text-medium-gray line-through">{fmt(producto.precio_original)}</p>
                <span className="text-sm font-semibold text-offer-teal">
                  {producto.es_combo
                    ? `Ahorro ${fmtEntero(producto.precio_original - producto.precio)}`
                    : `-${Math.round((1 - producto.precio / producto.precio_original) * 100)}%`}
                </span>
              </div>
            ) : (
              <p className="text-2xl font-bold text-charcoal mt-4">{fmt(producto.precio)}</p>
            )}

            <div className="mt-4">
              <DetalleAgregar
                articuloId={producto.id}
                titulo={titulo}
                sabor={producto.sabor || producto.atributo_valor}
                marca={producto.marca}
                rubro={producto.rubro}
                precio={producto.precio}
                imagenUrl={producto.imagen_url}
                stock={producto.stock}
              />
            </div>

            {descripcionAMostrar && (
              <div className="mt-6 pt-6 border-t border-border-gray">
                <h2 className="text-sm font-semibold text-charcoal mb-2">Descripción</h2>
                <p className="text-sm text-medium-gray whitespace-pre-line leading-relaxed">
                  {renderDescripcion(descripcionAMostrar)}
                </p>
              </div>
            )}

            <Link
              href="/tienda"
              className="mt-6 text-xs text-medium-gray hover:text-charcoal transition-colors underline w-fit"
            >
              ← Volver al catálogo
            </Link>
          </div>
        </div>
      </div>

      <footer className="bg-charcoal text-white mt-6">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 py-8 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 text-sm">
          <a href="mailto:habitus.sd@gmail.com" className="flex items-center gap-2 hover:text-offer-teal transition-colors">
            <Mail className="w-4 h-4 text-offer-teal shrink-0" />
            habitus.sd@gmail.com
          </a>
          <a href="tel:+5492993244332" className="flex items-center gap-2 hover:text-offer-teal transition-colors">
            <Phone className="w-4 h-4 text-offer-teal shrink-0" />
            +54 9 299 324-4332
          </a>
          <p className="flex items-center gap-2">
            <MapPin className="w-4 h-4 text-offer-teal shrink-0" />
            Avenida Roca 54 — Cinco Saltos — Río Negro — Patagonia
          </p>
        </div>
      </footer>
    </div>
  )
}

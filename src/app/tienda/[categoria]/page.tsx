// Ruta destino: C:\Users\Usuario\Documents\sistema-habitus-sd\src\app\tienda\[categoria]\page.tsx
//
// Página de categoría de la Vitrina (/tienda/creatinas, /tienda/proteinas, ...).
// Es una página de SERVIDOR con h1, texto propio y los productos reales en el
// HTML, para que Google la indexe (antes /tienda?rubro=X era la misma página
// estática que /tienda y además está bloqueada en robots por el "?").
//
// Mismo esquema de caché que /tienda: ISR, se regenera como máximo cada 10 min
// o al instante cuando el panel guarda un artículo/precio/foto (revalidarTienda).
// Usa el cliente público sin cookies (via traerFilasCatalogo), así sigue cacheable.
//
// Las rutas fijas (/tienda/producto, /tienda/carrito, /tienda/checkout,
// /tienda/pedido-confirmado) tienen prioridad sobre este segmento dinámico.

import { cache } from 'react'
import type { Metadata } from 'next'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { ChevronRight, Mail, Phone, MapPin } from 'lucide-react'
import CarritoBoton from '@/components/tienda/CarritoBoton'
import ProductoCard from '@/components/tienda/ProductoCard'
import { traerFilasCatalogo } from '@/lib/tienda/catalogo'
import { agrupar, hayStock } from '@/lib/tienda/catalogoUtil'
import {
  BASE_URL,
  LOGISTICA,
  SLUGS_RESERVADOS,
  datosCategoria,
  slugRubro,
  tieneUrlPropia,
  urlCategoria,
} from '@/lib/tienda/categorias'

export const revalidate = 600

// Lista vacía: no consulta la base al compilar, pero habilita que cada categoría
// se genere la primera vez que alguien la pide y quede en caché (igual que la ficha).
export function generateStaticParams() {
  return []
}

// cache() de React: generateMetadata y la página comparten una sola lectura.
const cargarCategoria = cache(async (slug: string) => {
  if (SLUGS_RESERVADOS.includes(slug)) return null

  const filas = await traerFilasCatalogo()
  const rubros = [...new Set(filas.map(a => a.rubro).filter((r): r is string => !!r))]
    .filter(tieneUrlPropia)
    .sort((a, b) => a.localeCompare(b, 'es'))

  const rubro = rubros.find(r => slugRubro(r) === slug)
  if (!rubro) return null

  // Mismo criterio que el filtro del catálogo: un combo también aparece en cada
  // rubro de los artículos que incluye.
  const delRubro = agrupar(filas).filter(g => g.rubro === rubro || g.rubrosIncluidos.includes(rubro))

  // Orden fijo (nada aleatorio: es lo que ve Google): combos con stock primero,
  // después el resto con stock y al final los sin stock; alfabético dentro de cada bloque.
  const combosConStock = delRubro.filter(g => g.esCombo && hayStock(g))
  const resto = delRubro.filter(g => !(g.esCombo && hayStock(g)))
  const grupos = [...combosConStock, ...resto.filter(hayStock), ...resto.filter(g => !hayStock(g))]

  return { rubro, grupos, otrosRubros: rubros.filter(r => r !== rubro) }
})

export async function generateMetadata({ params }: { params: Promise<{ categoria: string }> }): Promise<Metadata> {
  const { categoria } = await params
  const datos = await cargarCategoria(categoria)
  if (!datos) return { title: 'Categoría no encontrada | Hábitus SD', robots: { index: false, follow: false } }

  const d = datosCategoria(datos.rubro)
  const url = `${BASE_URL}${urlCategoria(datos.rubro)}`
  return {
    title: d.title,
    description: d.description,
    alternates: { canonical: url },
    openGraph: { title: d.title, description: d.description, url, type: 'website' },
  }
}

export default async function CategoriaPage({ params }: { params: Promise<{ categoria: string }> }) {
  const { categoria } = await params
  const datos = await cargarCategoria(categoria)
  if (!datos) notFound()

  const d = datosCategoria(datos.rubro)
  const cantidad = datos.grupos.length

  return (
    <div className="min-h-screen bg-surface-subtle">
      <header className="bg-charcoal text-white">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 py-6 relative flex items-center justify-center">
          <Link href="/tienda" aria-label="Hábitus SD — ir al inicio de la tienda">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/logo-habitus-texto.svg" alt="Hábitus SD — Suplementos Deportivos" className="h-11 sm:h-20 md:h-24 w-auto" />
          </Link>
          <div className="absolute right-4 sm:right-6 top-1/2 -translate-y-1/2">
            <CarritoBoton />
          </div>
        </div>
      </header>

      <div className="max-w-6xl mx-auto px-4 sm:px-6 py-6">
        <nav aria-label="Ruta de navegación" className="flex items-center gap-1.5 text-xs text-medium-gray mb-4 flex-wrap">
          <Link href="/tienda" className="hover:text-charcoal transition-colors">Tienda</Link>
          <ChevronRight className="w-3 h-3" aria-hidden="true" />
          <span className="text-charcoal">{d.h1}</span>
        </nav>

        <h1 className="text-2xl sm:text-3xl font-semibold text-charcoal">{d.h1}</h1>
        <p className="mt-2 text-sm text-medium-gray max-w-3xl leading-relaxed">
          {d.intro} {LOGISTICA}
        </p>

        <section aria-labelledby="titulo-productos" className="mt-6">
          <h2 id="titulo-productos" className="text-lg font-semibold text-charcoal mb-1">
            Productos en {d.h1}
          </h2>
          <p className="text-sm text-medium-gray mb-4">
            {cantidad} {cantidad === 1 ? 'producto' : 'productos'}
          </p>
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-3 xl:grid-cols-4 gap-4">
            {datos.grupos.map(g => (
              <ProductoCard
                key={g.key}
                titulo={g.titulo}
                marca={g.marca}
                rubro={g.rubro}
                variantes={g.variantes}
                esCombo={g.esCombo}
                items={g.items}
              />
            ))}
          </div>
        </section>

        {datos.otrosRubros.length > 0 && (
          <section aria-labelledby="titulo-otras" className="mt-10">
            <h2 id="titulo-otras" className="text-lg font-semibold text-charcoal mb-3">Otras categorías</h2>
            <ul className="flex flex-wrap gap-2">
              {datos.otrosRubros.map(r => (
                <li key={r}>
                  <Link
                    href={urlCategoria(r)}
                    className="inline-block px-3 py-1.5 rounded-full text-sm border border-gray-300 bg-white text-gray-600 hover:border-offer-teal hover:text-charcoal transition-colors"
                  >
                    {r}
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        )}

        <Link
          href="/tienda"
          className="inline-block mt-8 text-sm text-medium-gray hover:text-charcoal transition-colors underline"
        >
          Ver toda la tienda
        </Link>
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

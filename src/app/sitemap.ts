// Ruta destino: C:\Users\Usuario\Documents\sistema-habitus-sd\src\app\sitemap.ts
import type { MetadataRoute } from 'next'
import { traerFilasCatalogo } from '@/lib/tienda/catalogo'
import { armarSlugProducto } from '@/lib/slug'
import { BASE_URL, RUBROS_CON_CATEGORIA, urlCategoria } from '@/lib/tienda/categorias'

// Se regenera como máximo una vez por hora (queda en caché de Vercel).
export const revalidate = 3600

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const filas = await traerFilasCatalogo()

  // Categorías con página propia (/tienda/creatinas, etc.). Solo las que hoy tienen
  // al menos un producto en el catálogo público, para no listar páginas vacías.
  const rubrosConProductos = new Set(filas.map(f => f.rubro))
  const categorias: MetadataRoute.Sitemap = RUBROS_CON_CATEGORIA
    .filter(rubro => rubrosConProductos.has(rubro))
    .map(rubro => ({
      url: `${BASE_URL}${urlCategoria(rubro)}`,
      changeFrequency: 'daily',
    }))

  // Una URL por variante/sabor, con el mismo slug que arma la ficha
  // (título = nombre_base si existe, si no el nombre). Los productos sin stock
  // se mantienen: la ficha sigue activa con "Avisame cuando haya stock".
  // No se informa lastmod: la vista pública no tiene una fecha de modificación real.
  const fichas: MetadataRoute.Sitemap = filas.map(f => ({
    url: `${BASE_URL}/tienda/producto/${armarSlugProducto(f.id, f.nombre_base || f.nombre)}`,
    changeFrequency: 'weekly',
  }))

  return [{ url: `${BASE_URL}/tienda`, changeFrequency: 'daily' }, ...categorias, ...fichas]
}

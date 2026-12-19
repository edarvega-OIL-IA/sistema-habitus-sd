// Ruta destino: C:\Users\Usuario\Documents\sistema-habitus-sd\src\lib\tienda\categorias.ts
//
// Categorías (rubros) de la Vitrina con URL propia e indexable: /tienda/creatinas,
// /tienda/proteinas, etc. El slug se calcula desde el nombre del rubro (igual que
// los productos): NO hay columna nueva ni cambio en la base de datos.
//
// Módulo puro (sin acceso a base de datos): lo usan el servidor (página de
// categoría, ficha de producto) y el navegador (carrusel de banners).

import { slugify } from '@/lib/slug'

// Segmentos que ya existen bajo /tienda: una categoría nunca puede llamarse así.
export const SLUGS_RESERVADOS = ['producto', 'carrito', 'checkout', 'pedido-confirmado']

export const BASE_URL = 'https://www.habitussd.com'

// Rubros que tuvieron enlaces del tipo /tienda?rubro=X. El proxy redirige solo estos
// (con el nombre exacto) a su URL limpia. Un rubro nuevo no rompe nada: su enlace viejo
// sigue funcionando como filtro en el navegador; para redirigirlo, sumarlo acá.
export const RUBROS_CON_CATEGORIA = [
  'Geles', 'Proteínas', 'Salud y bienestar', 'Barras de proteína', 'Pre-entrenamiento',
  'Bebidas Isotónicas', 'Creatinas', 'Aminoácidos', 'Foods', 'Shakers', 'Colágenos',
  'Quemadores', 'Pro Hormonal', 'Energía', 'Proteínas Vegetales', 'Óxido Nítrico',
  'Combos', 'Glutamina', 'Multivitamínicos', 'Sales',
]

export function slugRubro(rubro: string): string {
  return slugify(rubro)
}

export function urlCategoria(rubro: string): string {
  return `/tienda/${slugRubro(rubro)}`
}

// Un rubro puede tener página propia si su slug no choca con una ruta fija.
export function tieneUrlPropia(rubro: string): boolean {
  const s = slugRubro(rubro)
  return s !== '' && !SLUGS_RESERVADOS.includes(s)
}

// Frase común de retiro y envíos (envíos a todo el país: confirmado por Ariel).
export const LOGISTICA =
  'Retirá en nuestro local de Cinco Saltos (Av. Roca 54) o recibí tu pedido en todo el país.'

interface TextoCategoria {
  h1: string
  intro: string
}

// Textos propios, solo descripción objetiva (sin promesas de salud ni de resultados).
// La clave es el slug. Un rubro nuevo que no figure acá usa la plantilla genérica.
const TEXTOS: Record<string, TextoCategoria> = {
  creatinas: {
    h1: 'Creatinas',
    intro: 'Creatina monohidrato y micronizada, de distintas marcas y presentaciones.',
  },
  proteinas: {
    h1: 'Proteínas',
    intro: 'Proteínas de distintas marcas, presentaciones y sabores.',
  },
  geles: {
    h1: 'Geles',
    intro: 'Geles energéticos con y sin cafeína, de distintas marcas.',
  },
  combos: {
    h1: 'Combos',
    intro: 'Combos armados con productos de la tienda a precio de combo; cada ficha detalla qué incluye.',
  },
  colagenos: {
    h1: 'Colágenos',
    intro: 'Colágeno de distintas marcas, presentaciones y sabores.',
  },
  quemadores: {
    h1: 'Quemadores',
    intro: 'Carnitina y otras fórmulas de la categoría, de distintas marcas.',
  },
  'pre-entrenamiento': {
    h1: 'Pre-entrenamiento',
    intro: 'Pre-entrenos de distintas marcas y sabores.',
  },
  'bebidas-isotonicas': {
    h1: 'Bebidas isotónicas',
    intro: 'Bebidas isotónicas de distintas marcas y presentaciones.',
  },
  aminoacidos: {
    h1: 'Aminoácidos',
    intro: 'BCAA, HMB y otras fórmulas de aminoácidos, de distintas marcas y presentaciones.',
  },
  'barras-de-proteina': {
    h1: 'Barras de proteína',
    intro: 'Barras de proteína de distintas marcas y sabores.',
  },
  'salud-y-bienestar': {
    h1: 'Salud y bienestar',
    intro: 'Magnesio, omega 3, resveratrol y vitaminas, de distintas marcas y presentaciones.',
  },
  foods: {
    h1: 'Foods',
    intro: 'Pancakes proteicos, pasta de maní y salsas, de distintas marcas.',
  },
  shakers: {
    h1: 'Shakers',
    intro: 'Shakers de distintas marcas, capacidades y modelos.',
  },
  'pro-hormonal': {
    h1: 'Pro hormonal',
    intro: 'ZMA y otras fórmulas en cápsulas de la línea pro hormonal, de distintas marcas.',
  },
  energia: {
    h1: 'Energía',
    intro: 'Cafeína en cápsulas, de distintas marcas y presentaciones.',
  },
  'proteinas-vegetales': {
    h1: 'Proteínas vegetales',
    intro: 'Proteínas de origen vegetal de distintas marcas, presentaciones y sabores.',
  },
  'oxido-nitrico': {
    h1: 'Óxido nítrico',
    intro: 'Productos de óxido nítrico de distintas marcas y presentaciones.',
  },
  glutamina: {
    h1: 'Glutamina',
    intro: 'Glutamina de distintas marcas y presentaciones.',
  },
  multivitaminicos: {
    h1: 'Multivitamínicos',
    intro: 'Multivitamínicos de distintas marcas y presentaciones.',
  },
  sales: {
    h1: 'Sales',
    intro: 'Sales y electrolitos en cápsulas, de distintas marcas.',
  },
}

export interface DatosCategoria {
  rubro: string
  slug: string
  h1: string
  intro: string
  title: string
  description: string
}

export function datosCategoria(rubro: string): DatosCategoria {
  const slug = slugRubro(rubro)
  const propio = TEXTOS[slug]
  const h1 = propio?.h1 ?? rubro
  const intro = propio?.intro ?? `Productos de la categoría ${rubro} de Hábitus Suplementos Deportivos.`
  return {
    rubro,
    slug,
    h1,
    intro,
    title: `${h1} en Cinco Saltos | Comprá online | Hábitus SD`,
    description: `${intro} ${LOGISTICA}`,
  }
}

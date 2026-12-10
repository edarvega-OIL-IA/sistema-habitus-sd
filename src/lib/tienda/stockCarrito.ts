// Ruta destino: C:\Users\Usuario\Documents\sistema-habitus-sd\src\lib\tienda\stockCarrito.ts
//
// Validación de stock de un carrito que puede mezclar artículos sueltos y combos.
// Un combo no tiene stock propio: consume sus componentes (tabla articulo_combo_items).
// La demanda de cada componente se SUMA entre todas las líneas: 1 combo de 2 creatinas
// + 1 creatina suelta necesitan 3 creatinas en total (y no se puede chequear cada línea
// por separado contra el mismo stock).
//
// Lo usan el checkout (api/tienda/checkout) y el webhook de Mercado Pago (que
// re-chequea al aprobar el pago). Hay que llamarlo con el cliente admin (service_role).

import type { createAdminClient } from '@/lib/supabase/admin'

type Admin = ReturnType<typeof createAdminClient>

export interface ItemDemanda {
  articuloId: number
  cantidad: number
}

export interface FaltanteStock {
  // Cuántas unidades (o combos) de ESA línea se pueden vender hoy, descontando lo que piden las otras líneas
  disponibles: number
  // Solo combos: nombre del componente que limita
  limitante: string | null
}

// Devuelve, por articuloId, solo las líneas que NO tienen stock suficiente.
// Mapa vacío = el carrito entero se puede vender.
export async function verificarStockCarrito(
  admin: Admin,
  sucursalId: number,
  items: ItemDemanda[]
): Promise<Map<number, FaltanteStock>> {
  const ids = [...new Set(items.map(i => i.articuloId))]

  const { data: filasCombo, error: errCombo } = await admin
    .from('articulo_combo_items')
    .select('combo_id, articulo_id, cantidad')
    .in('combo_id', ids)
  if (errCombo) throw new Error('Error al leer combos: ' + errCombo.message)

  const recetas = new Map<number, { articulo_id: number; cantidad: number }[]>()
  for (const f of filasCombo || []) {
    if (!recetas.has(f.combo_id)) recetas.set(f.combo_id, [])
    recetas.get(f.combo_id)!.push({ articulo_id: f.articulo_id, cantidad: Number(f.cantidad) })
  }

  // Demanda total por artículo físico (componentes de combos + sueltos)
  const demanda = new Map<number, number>()
  const sumar = (id: number, n: number) => demanda.set(id, (demanda.get(id) || 0) + n)
  for (const it of items) {
    const receta = recetas.get(it.articuloId)
    if (receta) for (const c of receta) sumar(c.articulo_id, c.cantidad * it.cantidad)
    else sumar(it.articuloId, it.cantidad)
  }

  const idsFisicos = [...demanda.keys()]
  const { data: stockData, error: errStock } = await admin
    .from('articulo_stock')
    .select('articulo_id, stock_actual')
    .eq('sucursal_id', sucursalId)
    .in('articulo_id', idsFisicos)
  if (errStock) throw new Error('Error al leer stock: ' + errStock.message)
  const stock = new Map<number, number>((stockData || []).map((s: any) => [s.articulo_id, Number(s.stock_actual)]))

  const idsComponentes = [...new Set([...recetas.values()].flat().map(c => c.articulo_id))]
  const nombres = new Map<number, string>()
  if (idsComponentes.length > 0) {
    const { data: arts } = await admin.from('articulos').select('id, nombre').in('id', idsComponentes)
    for (const a of arts || []) nombres.set(a.id, a.nombre)
  }

  const faltantes = new Map<number, FaltanteStock>()
  for (const it of items) {
    const receta = recetas.get(it.articuloId)
    if (receta) {
      // Combo: cuántos combos se pueden armar con lo que queda tras las demás líneas
      let disponibles = Infinity
      let limitante: string | null = null
      for (const c of receta) {
        const otros = (demanda.get(c.articulo_id) || 0) - c.cantidad * it.cantidad
        const libre = Math.max(0, (stock.get(c.articulo_id) ?? 0) - otros)
        const alcanza = Math.floor(libre / c.cantidad)
        if (alcanza < disponibles) {
          disponibles = alcanza
          limitante = nombres.get(c.articulo_id) ?? null
        }
      }
      if (!Number.isFinite(disponibles)) disponibles = 0 // combo sin contenido: no se puede vender
      if (disponibles < it.cantidad) faltantes.set(it.articuloId, { disponibles, limitante })
    } else {
      const otros = (demanda.get(it.articuloId) || 0) - it.cantidad
      const libre = Math.max(0, (stock.get(it.articuloId) ?? 0) - otros)
      if (libre < it.cantidad) faltantes.set(it.articuloId, { disponibles: libre, limitante: null })
    }
  }
  return faltantes
}

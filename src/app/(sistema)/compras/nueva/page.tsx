'use client'

import { useEffect, useState, useRef } from 'react'
import { createClient } from '@/lib/supabase/client'
import { useRouter } from 'next/navigation'
import { Save, X, FileCheck, Search, Trash2 } from 'lucide-react'
import { RECUPERA_IVA_COMPRAS } from '@/lib/config'
import { FECHA_MIN, fechaMax, fechaFueraDeRango } from '@/lib/fechaLimites'

interface Proveedor { id: number; nombre_comercial: string }
interface Transportista { id: number; nombre: string }
interface TasaIva { id: number; porcentaje: number }
interface Articulo {
  id: number; nombre: string
  codigo_interno: string | null; codigo_barra: string | null
  rubro_nombre: string | null; marca_nombre: string | null
  costo_sin_iva: number | null; tasa_iva_id: number | null
  precio_local: number | null; precio_web: number | null
  precio_mayorista: number | null; precio_oferta_web: number | null
  disponible_local: boolean | null
}
interface ItemOrden {
  articulo_id: number; articulo_nombre: string
  tasa_iva_id: number | null
  precio_local: number | null; precio_web: number | null
  precio_mayorista: number | null; precio_oferta_web: number | null
  cant_facturada: number; cant_recibida: number
  precio_unitario: number; descuento_pct: number; descuento_monto: number; subtotal: number
}

// Quita acentos y pasa a minúsculas para que la búsqueda no dependa de tildes
// ni mayúsculas (mismo criterio que el buscador del POS).
function normalizar(s: string): string {
  return s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
}

// Supabase devuelve como máximo 1000 filas por consulta: el catálogo se pide
// en bloques para no dejar artículos afuera del buscador.
async function cargarCatalogoArticulos(): Promise<any[]> {
  const supabase = createClient()
  const todos: any[] = []
  const TAM = 1000
  for (let desde = 0; ; desde += TAM) {
    const { data, error } = await supabase.from('articulos').select(`
      id, nombre, codigo_interno, codigo_barra, costo_sin_iva, tasa_iva_id,
      precio_local, precio_web, precio_mayorista, precio_oferta_web, disponible_local,
      rubros ( nombre ), marcas ( nombre )
    `).eq('activo', true).eq('es_combo', false).order('nombre').order('id').range(desde, desde + TAM - 1) // los combos no se compran: se arman con artículos que ya se compran
    if (error || !data) break
    todos.push(...data)
    if (data.length < TAM) break
  }
  return todos
}

const MEDIOS_PAGO = [
  { id: 1, nombre: 'Efectivo' },
  { id: 2, nombre: 'Débito' },
  { id: 3, nombre: 'Crédito' },
  { id: 4, nombre: 'Transferencia' },
]

export default function ComprasNuevaPage() {
  const router = useRouter()
  const [loading, setLoading] = useState(false)
  const [notif, setNotif] = useState<{ tipo: 'error' | 'ok'; msg: string } | null>(null)
  const [proveedores, setProveedores] = useState<Proveedor[]>([])
  const [transportistas, setTransportistas] = useState<Transportista[]>([])
  const [tasasIva, setTasasIva] = useState<TasaIva[]>([])
  const [articulos, setArticulos] = useState<Articulo[]>([])
  const [items, setItems] = useState<ItemOrden[]>([])

  // Form
  const [tieneComprobante, setTieneComprobante] = useState(false)
  const [nroFactura, setNroFactura] = useState('')
  const [nroRemito, setNroRemito] = useState('')
  const [fechaFactura, setFechaFactura] = useState('')
  const [proveedorId, setProveedorId] = useState<number | ''>('')
  const [fechaOrden, setFechaOrden] = useState(
    new Date().toLocaleDateString('en-CA', { timeZone: 'America/Argentina/Buenos_Aires' })
  )
  // Fecha en que la mercadería llega realmente al local — separada de
  // "fechaOrden" (pedido/pago), para poder medir el tiempo real entre pedir
  // y recibir. Solo se usa para el movimiento de stock, no para el financiero.
  const [fechaRecepcion, setFechaRecepcion] = useState(
    new Date().toLocaleDateString('en-CA', { timeZone: 'America/Argentina/Buenos_Aires' })
  )
  const [nroPedidoExterno, setNroPedidoExterno] = useState('')
  const [medioPagoId, setMedioPagoId] = useState<number>(1)
  const [fleteMonto, setFleteMonto] = useState<number>(0)
  const [fleteFecha, setFleteFecha] = useState('')
  const [errFechaFactura, setErrFechaFactura] = useState(false)
  const [errFechaOrden, setErrFechaOrden] = useState(false)
  const [errFechaRecepcion, setErrFechaRecepcion] = useState(false)
  const [errFleteFecha, setErrFleteFecha] = useState(false)
  const [fleteTransportistaId, setFleteTransportistaId] = useState<number | ''>('')
  const [fleteMedioPagoId, setFleteMedioPagoId] = useState<number>(1)
  const [distribuirFlete, setDistribuirFlete] = useState(true)
  const [observaciones, setObservaciones] = useState('')
  const [montoComprobante, setMontoComprobante] = useState<number>(0)
  const [diferenciaPendiente, setDiferenciaPendiente] = useState<{
    diferencia: number; confirmarPendiente: boolean
  } | null>(null)

  // Texto crudo en edición para inputs de monto (evita que se pierda el
  // separador decimal mientras se tipea — ver actualizarMontoTexto)
  const [montoComprobanteTexto, setMontoComprobanteTexto] = useState<string | null>(null)
  const [fleteMontoTexto, setFleteMontoTexto] = useState<string | null>(null)
  const [precioTexto, setPrecioTexto] = useState<Record<number, string>>({})
  const [descMontoTexto, setDescMontoTexto] = useState<Record<number, string>>({})
  const [descPctTexto, setDescPctTexto] = useState<Record<number, string>>({})

  // Buscador
  const [busqueda, setBusqueda] = useState('')
  const [resultados, setResultados] = useState<Articulo[]>([])
  const [indiceSeleccionado, setIndiceSeleccionado] = useState(-1)
  const busquedaRef = useRef<HTMLInputElement>(null)
  const cantRef = useRef<HTMLInputElement>(null)

  useEffect(() => { cargarDatos() }, [])

  useEffect(() => {
    const termino = busqueda.trim()
    if (!termino) { setResultados([]); setIndiceSeleccionado(-1); return }
    const tokens = normalizar(termino).split(/\s+/).filter(Boolean)
    const textoNorm = tokens.join(' ')
    // Orden: primero los artículos activos en el local (disponible_local), y
    // dentro de cada grupo por relevancia (empieza con lo escrito → lo
    // contiene tal cual → el resto), después alfabético. Así los productos
    // que hace mucho no se venden quedan al final de la lista.
    const puntaje = (a: Articulo) => {
      const nombreNorm = normalizar(a.nombre)
      if (nombreNorm.startsWith(textoNorm)) return 0
      if (nombreNorm.includes(textoNorm)) return 1
      return 2
    }
    const filtrados = articulos
      .filter(a => {
        const haystack = normalizar([a.nombre, a.codigo_interno, a.codigo_barra, a.rubro_nombre, a.marca_nombre]
          .filter(Boolean).join(' '))
        return tokens.every(t => haystack.includes(t))
      })
      .sort((a, b) =>
        (a.disponible_local ? 0 : 1) - (b.disponible_local ? 0 : 1) ||
        puntaje(a) - puntaje(b) ||
        a.nombre.localeCompare(b.nombre))
    setResultados(filtrados.slice(0, 40))
    setIndiceSeleccionado(-1)
  }, [busqueda, articulos])

  async function cargarDatos() {
    const supabase = createClient()
    const [provRes, transRes, artRes, tasasRes] = await Promise.all([
      supabase.from('proveedores').select('id, nombre_comercial').eq('activo', true).order('nombre_comercial'),
      supabase.from('transportistas').select('id, nombre').eq('activo', true).order('nombre'),
      cargarCatalogoArticulos(),
      supabase.from('tasas_iva').select('id, porcentaje'),
    ])
    setProveedores(provRes.data || [])
    setTransportistas(transRes.data || [])
    setTasasIva(tasasRes.data || [])
    setArticulos((artRes || []).map((a: any) => ({
      ...a,
      rubro_nombre: a.rubros?.nombre || null,
      marca_nombre: a.marcas?.nombre || null,
    })))
  }

  function getDivisorIva(tasaIvaId: number | null): number {
    // Mientras no se recupere IVA (monotributista), el costo real es el
    // total pagado — nunca se descuenta nada. Ver src/lib/config.ts
    if (!RECUPERA_IVA_COMPRAS) return 1
    const tasa = tasasIva.find(t => t.id === tasaIvaId)
    return tasa ? 1 + tasa.porcentaje / 100 : 1.21
  }

  function agregarArticulo(art: Articulo) {
    if (items.find(i => i.articulo_id === art.id)) {
      setBusqueda(''); setResultados([]); return
    }
    const divisor = getDivisorIva(art.tasa_iva_id)
    const precio = art.costo_sin_iva ? Math.round(art.costo_sin_iva * divisor * 100) / 100 : 0
    setItems(prev => [...prev, {
      articulo_id: art.id,
      articulo_nombre: art.nombre,
      tasa_iva_id: art.tasa_iva_id,
      precio_local: art.precio_local,
      precio_web: art.precio_web,
      precio_mayorista: art.precio_mayorista,
      precio_oferta_web: art.precio_oferta_web,
      cant_facturada: 1, cant_recibida: 1,
      precio_unitario: precio, descuento_pct: 0, descuento_monto: 0,
      subtotal: precio,
    }])
    setBusqueda(''); setResultados([])
    setTimeout(() => cantRef.current?.focus(), 50)
  }

  function actualizarItem(index: number, campo: keyof ItemOrden, valor: any) {
    setItems(prev => {
      const next = [...prev]
      next[index] = { ...next[index], [campo]: valor }
      if (campo === 'cant_facturada') next[index].cant_recibida = valor
      const it = next[index]
      const base = it.cant_facturada * it.precio_unitario
      // Desc. % y Desc. $ se sincronizan de ida y vuelta; el subtotal sale
      // siempre del monto en $ (nunca recalculado desde el %), para no
      // arrastrar el redondeo que tenía "cantidad × precio × (1 - %/100)".
      if (campo === 'descuento_monto') {
        next[index].descuento_pct = base > 0 ? Math.min(100, (valor / base) * 100) : 0
      } else if (campo === 'descuento_pct') {
        next[index].descuento_monto = base * (valor / 100)
      } else {
        // Cambió cantidad o precio: recalcular el $ desde el % vigente
        next[index].descuento_monto = base * (it.descuento_pct / 100)
      }
      next[index].subtotal = base - next[index].descuento_monto
      return next
    })
  }

  function eliminarItem(index: number) {
    setItems(prev => prev.filter((_, i) => i !== index))
    setPrecioTexto(prev => {
      const next: Record<number, string> = {}
      Object.entries(prev).forEach(([k, v]) => {
        const i = Number(k)
        if (i < index) next[i] = v
        else if (i > index) next[i - 1] = v
        // i === index se descarta (la fila fue eliminada)
      })
      return next
    })
    setDescMontoTexto(prev => {
      const next: Record<number, string> = {}
      Object.entries(prev).forEach(([k, v]) => {
        const i = Number(k)
        if (i < index) next[i] = v
        else if (i > index) next[i - 1] = v
      })
      return next
    })
    setDescPctTexto(prev => {
      const next: Record<number, string> = {}
      Object.entries(prev).forEach(([k, v]) => {
        const i = Number(k)
        if (i < index) next[i] = v
        else if (i > index) next[i - 1] = v
      })
      return next
    })
  }

  function handleKeyDown(e: React.KeyboardEvent) {
    if (!resultados.length) return
    if (e.key === 'ArrowDown') { e.preventDefault(); setIndiceSeleccionado(i => Math.min(i + 1, resultados.length - 1)) }
    if (e.key === 'ArrowUp') { e.preventDefault(); setIndiceSeleccionado(i => Math.max(i - 1, 0)) }
    if (e.key === 'Enter' && indiceSeleccionado >= 0) { e.preventDefault(); agregarArticulo(resultados[indiceSeleccionado]) }
    if (e.key === 'Escape') { setResultados([]); setBusqueda('') }
  }

  function mostrarError(msg: string) {
    setNotif({ tipo: 'error', msg })
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  const subtotalArticulos = items.reduce((s, i) => s + i.subtotal, 0)
  const totalGeneral = subtotalArticulos + fleteMonto

  const UMBRAL_BLOQUEO = 500 // diferencia >= $500 -> bloquea, probablemente falta un artículo

  function calcularDiferenciaComprobante(): number | null {
    if (!montoComprobante || montoComprobante <= 0) return null
    return Math.round((montoComprobante - subtotalArticulos) * 100) / 100
  }

  function costoConFlete(item: ItemOrden): number | null {
    if (!distribuirFlete || fleteMonto === 0 || subtotalArticulos === 0) return null
    const prop = item.subtotal / subtotalArticulos
    // Costo por unidad CON IVA (misma base que "Precio Unit. (c/IVA)"), para
    // que se vea claramente que el flete SUMA al costo, nunca resta. El valor
    // sin IVA que se persiste como costo_sin_iva al confirmar la orden se
    // calcula aparte, en handleGuardar — esta función es solo para mostrar.
    return (item.subtotal + fleteMonto * prop) / item.cant_recibida
  }

  function validar(): string | null {
    if (!proveedorId) return 'Seleccioná un proveedor'
    if (!fechaOrden) return 'La fecha es requerida'
    if (items.length === 0) return 'Agregá al menos un artículo'
    if (fleteMonto > 0 && !fleteTransportistaId) return 'Si hay flete, especificá el transportista'
    if (fleteMonto > 0 && !fleteFecha) return 'Si hay flete, especificá la fecha en que se pagó'
    const dif = calcularDiferenciaComprobante()
    if (dif !== null && Math.abs(dif) >= UMBRAL_BLOQUEO) {
      return `El total de artículos ($${subtotalArticulos.toLocaleString('es-AR', { minimumFractionDigits: 2 })}) ` +
        `difiere del monto del comprobante ($${montoComprobante.toLocaleString('es-AR', { minimumFractionDigits: 2 })}) ` +
        `en $${Math.abs(dif).toLocaleString('es-AR', { minimumFractionDigits: 2 })}. ` +
        `Revisá si falta algún artículo o si hay un precio mal cargado.`
    }
    return null
  }

  async function guardar(confirmar: boolean, montoAjustado?: number) {
    const err = validar()
    if (err) { mostrarError(err); return }

    // Si hay diferencia chica contra el comprobante y todavía no se resolvió, mostrar aviso y pausar
    if (montoAjustado === undefined) {
      const dif = calcularDiferenciaComprobante()
      if (dif !== null && dif !== 0 && Math.abs(dif) < UMBRAL_BLOQUEO) {
        setDiferenciaPendiente({ diferencia: dif, confirmarPendiente: confirmar })
        return
      }
    }

    if (confirmar && !confirm('¿Confirmar la orden? Se actualizará el stock y los costos de los artículos.')) return

    setLoading(true)
    setNotif(null)
    const supabase = createClient()

    try {
      const { data: { user } } = await supabase.auth.getUser()
      if (!user) throw new Error('No autenticado')
      const { data: usuarioData } = await supabase
        .from('usuarios').select('id, sucursal_id').eq('id', user.id).single()
      if (!usuarioData) throw new Error('Usuario no encontrado')
      const sucursalId = usuarioData.sucursal_id

      // Calcular flete prorrateado
      const itemsConFlete = items.map(item => {
        const prop = subtotalArticulos > 0 ? item.subtotal / subtotalArticulos : 0
        const fleteItem = distribuirFlete ? fleteMonto * prop : 0
        const divisorIva = getDivisorIva(item.tasa_iva_id)
        const costoFinal = item.cant_recibida > 0
          ? (item.subtotal + fleteItem) / item.cant_recibida / divisorIva
          : item.precio_unitario / divisorIva
        return { ...item, flete_prorrateado: fleteItem, costo_final_unitario: costoFinal }
      })

      // Crear orden
      const { data: orden, error: ordenError } = await supabase
        .from('ordenes_compra')
        .insert({
          proveedor_id: proveedorId,
          fecha_orden: fechaOrden,
          fecha_recepcion: confirmar ? (fechaRecepcion || fechaOrden) : (fechaRecepcion || null),
          tipo_orden_compra_id: tieneComprobante ? 2 : 1,
          estado_orden_compra_id: confirmar ? 2 : 1,
          tiene_comprobante: tieneComprobante,
          numero_factura_proveedor: tieneComprobante ? nroFactura.trim() || null : null,
          numero_remito_proveedor: tieneComprobante ? nroRemito.trim() || null : null,
          fecha_factura: tieneComprobante ? fechaFactura || null : null,
          numero_pedido_externo: nroPedidoExterno || null,
          medio_pago_id: medioPagoId,
          flete_monto: fleteMonto,
          flete_fecha: fleteMonto > 0 ? fleteFecha || null : null,
          flete_medio_pago_id: fleteMonto > 0 ? fleteMedioPagoId : null,
          flete_transportista_id: fleteMonto > 0 && fleteTransportistaId ? fleteTransportistaId : null,
          monto_comprobante: tieneComprobante && montoComprobante > 0 ? montoComprobante : null,
          sucursal_id: sucursalId,
          subtotal: subtotalArticulos,
          total: montoAjustado !== undefined ? montoAjustado + fleteMonto : totalGeneral,
          observaciones: observaciones || null,
          usuario_id: usuarioData.id,
        })
        .select('id')
        .single()

      if (ordenError) throw new Error('Error al crear orden: ' + ordenError.message)
      const ordenId = orden.id

      // Insertar items (artículos reales)
      await supabase.from('orden_compra_items').insert(
        itemsConFlete.map(it => ({
          orden_compra_id: ordenId,
          articulo_id: it.articulo_id,
          cantidad_facturada: it.cant_facturada,
          cantidad_recibida: it.cant_recibida,
          precio_unitario_con_iva: it.precio_unitario, // tal cual se cargó en pantalla
          precio_unitario_sin_iva: it.precio_unitario / getDivisorIva(it.tasa_iva_id),
          descuento_pct: it.descuento_pct,
          flete_prorrateado: it.flete_prorrateado,
          costo_final_unitario: it.costo_final_unitario,
          subtotal: it.subtotal,
          es_ajuste_redondeo: false,
        }))
      )

      // Marcar como visible en salón todo artículo que se carga en una orden
      // de compra, sin importar si queda en Borrador o se confirma — así no
      // hace falta ir a activarlo a mano en Artículos después de cada pedido.
      const articuloIds = itemsConFlete.map(it => it.articulo_id).filter((id): id is number => id !== null)
      if (articuloIds.length > 0) {
        const { error: visibleError } = await supabase
          .from('articulos')
          .update({ disponible_local: true })
          .in('id', articuloIds)
          .eq('disponible_local', false)
        if (visibleError) console.error('Error al marcar artículos como visibles:', visibleError.message)
      }

      // Si hay ajuste de redondeo, insertar ítem especial que documenta la diferencia
      if (montoAjustado !== undefined && montoAjustado !== subtotalArticulos) {
        const ajuste = Math.round((montoAjustado - subtotalArticulos) * 100) / 100
        await supabase.from('orden_compra_items').insert({
          orden_compra_id: ordenId,
          articulo_id: null,
          cantidad_facturada: 1,
          cantidad_recibida: 0,
          precio_unitario_sin_iva: ajuste,
          flete_prorrateado: 0,
          costo_final_unitario: 0,
          subtotal: ajuste,
          es_ajuste_redondeo: true,
        })
      }

      // Movimiento de MERCADERÍA — se genera siempre que el monto sea > 0,
      // sea Borrador o Confirmada. Si el usuario eligió "Ajustar automáticamente"
      // por una diferencia de redondeo contra el comprobante, se usa ese monto final.
      const montoMercaderia = montoAjustado ?? subtotalArticulos
      if (montoMercaderia > 0) {
        const { error: movError } = await supabase.from('movimientos').insert({
          sucursal_id: sucursalId, tipo: 'Egreso',
          categoria_gasto_id: 1, concepto_gasto_id: 33,
          monto: montoMercaderia, medio_pago_id: medioPagoId,
          fecha_utc: fechaOrden, mes_contable: fechaOrden.substring(0, 7) + '-01',
          origen_tipo: 'orden_compra', origen_id: ordenId, origen_subtipo: 'mercaderia',
          usuario_id: usuarioData.id,
          observaciones: `Compra a proveedor - Orden #${ordenId}` +
            (montoAjustado !== undefined && montoAjustado !== subtotalArticulos
              ? ` (ajustado por redondeo vs. comprobante: $${(montoAjustado - subtotalArticulos).toFixed(2)})`
              : ''),
        })
        if (movError) console.error('Error al generar movimiento de mercadería:', movError.message)
      }

      // Movimiento de FLETE — solo si ya está pagado (monto > 0)
      if (fleteMonto > 0) {
        const transNombre = transportistas.find(t => t.id === fleteTransportistaId)?.nombre || ''
        const { error: movFleteError } = await supabase.from('movimientos').insert({
          sucursal_id: sucursalId, tipo: 'Egreso',
          categoria_gasto_id: 1, concepto_gasto_id: 44,
          monto: fleteMonto, medio_pago_id: fleteMedioPagoId,
          fecha_utc: fleteFecha || fechaOrden, mes_contable: (fleteFecha || fechaOrden).substring(0, 7) + '-01',
          origen_tipo: 'orden_compra', origen_id: ordenId, origen_subtipo: 'flete',
          usuario_id: usuarioData.id,
          observaciones: `Flete Orden #${ordenId}${transNombre ? ' - ' + transNombre : ''}`,
        })
        if (movFleteError) console.error('Error al generar movimiento de flete:', movFleteError.message)
      }

      // Stock + costo + histórico — SOLO si la orden se crea directamente Confirmada
      if (confirmar) {
        // Stock: un solo movimiento de Ingreso con origen en esta orden, para
        // que quede trazable en el historial y el trigger fn_aplicar_item_stock
        // haga la suma (antes se pisaba articulo_stock con un UPDATE directo,
        // sin dejar ningún rastro — mismo bug encontrado y corregido el
        // 22/07 en compras/[id]/page.tsx, replicado acá).
        const fechaRecepcionFinal = fechaRecepcion || fechaOrden
        const itemsConStock = itemsConFlete.filter(it => it.articulo_id !== null && it.cant_recibida > 0)

        // Stock ANTES de aplicar esta compra (para el promedio ponderado de
        // costo, calculado más abajo) — se captura antes de cualquier INSERT
        // que dispare el trigger fn_aplicar_item_stock y sume la cantidad.
        const stockAntesMap = new Map<number, number>()

        if (itemsConStock.length > 0) {
          const { data: stockExistente } = await supabase
            .from('articulo_stock').select('articulo_id, stock_actual')
            .eq('sucursal_id', sucursalId)
            .in('articulo_id', itemsConStock.map(it => it.articulo_id))
          const idsConFila = new Set((stockExistente || []).map((s: any) => s.articulo_id))
          for (const s of stockExistente || []) stockAntesMap.set(s.articulo_id, s.stock_actual)
          const faltantes = itemsConStock.filter(it => !idsConFila.has(it.articulo_id))
          if (faltantes.length > 0) {
            await supabase.from('articulo_stock').insert(
              faltantes.map(it => ({
                articulo_id: it.articulo_id, sucursal_id: sucursalId,
                stock_actual: 0, stock_min: 0, stock_max: null,
              }))
            )
          }

          const { data: movIngreso, error: errMovIngreso } = await supabase
            .from('movimientos_stock')
            .insert({
              sucursal_id: sucursalId, tipo_movimiento_stock_id: 1, subtipo_movimiento_stock_id: null,
              origen_tipo: 'orden_compra', origen_id: ordenId,
              observaciones: `Compra Orden #${ordenId}`,
              fecha_utc: fechaRecepcionFinal, creado_en: new Date().toISOString(),
            })
            .select('id').single()
          if (errMovIngreso) throw new Error('Error al aplicar stock: ' + errMovIngreso.message)

          const { error: errItemsIngreso } = await supabase.from('movimiento_stock_items').insert(
            itemsConStock.map(it => ({
              movimiento_stock_id: movIngreso.id,
              articulo_id: it.articulo_id,
              cantidad: it.cant_recibida,
            }))
          )
          if (errItemsIngreso) throw new Error('Error al aplicar stock: ' + errItemsIngreso.message)
        }

        for (const it of itemsConFlete) {
          const costoSinIva = it.costo_final_unitario
          const artPrevio = articulos.find(a => a.id === it.articulo_id)

          await supabase.from('historico_precios').insert({
            articulo_id: it.articulo_id, fecha: fechaOrden, tipo: 'costo',
            costo_sin_iva: costoSinIva,
            precio_local: artPrevio?.precio_local, precio_web: artPrevio?.precio_web,
            precio_mayorista: artPrevio?.precio_mayorista, precio_oferta_web: artPrevio?.precio_oferta_web,
            tasa_iva_id: it.tasa_iva_id, origen_id: ordenId, usuario_id: usuarioData.id,
          })

          // Una orden recién creada y confirmada siempre es la compra más reciente
          // (no puede haber otra orden posterior para el mismo artículo todavía)
          // Promedio ponderado (29/07): pondera contra el stock que ya había
          // antes de sumar esta orden, en vez de reemplazar directo.
          const stockAntes = stockAntesMap.get(it.articulo_id) ?? 0
          const costoAnterior = artPrevio?.costo_sin_iva
          const cantidadNueva = it.cant_recibida
          let costoPromedio = costoSinIva
          if (stockAntes > 0 && costoAnterior != null && (stockAntes + cantidadNueva) > 0) {
            costoPromedio = (stockAntes * costoAnterior + cantidadNueva * costoSinIva) / (stockAntes + cantidadNueva)
            costoPromedio = Math.round(costoPromedio * 100) / 100
          }
          await supabase.from('articulos').update({ costo_sin_iva: costoPromedio }).eq('id', it.articulo_id)
        }
      }

      router.push('/compras')
      router.refresh()
    } catch (e: any) {
      mostrarError(e.message)
    } finally {
      setLoading(false)
    }
  }

  function parsearMonto(v: string): number {
    const s = (v || '').trim()
    if (!s) return 0
    const lastComma = s.lastIndexOf(',')
    const lastDot = s.lastIndexOf('.')
    const lastSep = Math.max(lastComma, lastDot)
    if (lastSep === -1) {
      // sin separadores: solo dígitos
      const n = parseFloat(s.replace(/[^\d]/g, ''))
      return isNaN(n) ? 0 : n
    }
    const despuesDelSeparador = s.slice(lastSep + 1).replace(/[^\d]/g, '')
    if (despuesDelSeparador.length === 1 || despuesDelSeparador.length === 2) {
      // el último separador es decimal (coma o punto, da igual cuál)
      const parteEntera = s.slice(0, lastSep).replace(/[.,]/g, '')
      const n = parseFloat((parteEntera || '0') + '.' + despuesDelSeparador)
      return isNaN(n) ? 0 : n
    }
    // 3 dígitos después (o 0, o 4+): se interpreta como separador de miles
    const n = parseFloat(s.replace(/[.,]/g, ''))
    return isNaN(n) ? 0 : n
  }
  // Precio Unit. (c/IVA) necesita más precisión que el resto de los montos
  // del sistema: acá sí puede haber 3 decimales reales (ej. 2183,378), así
  // que a diferencia de parsearMonto (donde 3+ dígitos después del
  // separador se leen como miles) este SIEMPRE toma el último separador
  // como el decimal, y redondea el resultado a 2 decimales.
  function parsearPrecioUnitario(v: string): number {
    const s = (v || '').trim()
    if (!s) return 0
    const lastComma = s.lastIndexOf(',')
    const lastDot = s.lastIndexOf('.')
    const lastSep = Math.max(lastComma, lastDot)
    let n: number
    if (lastSep === -1) {
      n = parseFloat(s.replace(/[^\d]/g, ''))
    } else {
      const despuesDelSeparador = s.slice(lastSep + 1).replace(/[^\d]/g, '')
      const parteEntera = s.slice(0, lastSep).replace(/[.,]/g, '')
      n = parseFloat((parteEntera || '0') + '.' + (despuesDelSeparador || '0'))
    }
    if (isNaN(n)) return 0
    return Math.round(n * 100) / 100
  }
  function fmtInput(n: number): string {
    if (!n) return ''
    return n.toLocaleString('es-AR', { maximumFractionDigits: 2 })
  }
  // Desc. %: se guarda con toda la precisión que dé el cálculo (la columna
  // no tiene escala fija), pero en pantalla se redondea a 3 decimales para
  // que no se vea "7,69230769..." — mismo criterio que fmtInput con precio.
  function parsearPct(v: string): number {
    const s = (v || '').trim().replace(',', '.')
    const n = parseFloat(s)
    return isNaN(n) ? 0 : n
  }
  function fmtPct(n: number): string {
    if (!n) return '0'
    return (Math.round(n * 1000) / 1000).toLocaleString('es-AR', { maximumFractionDigits: 3 })
  }
  const fmt = (n: number) => '$' + n.toLocaleString('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

  return (
    <div className="space-y-6">
      {/* Encabezado */}
      <div className="flex items-center justify-between">
        <h1 className="text-xl font-semibold text-[#3c3c3b]">Nueva orden de compra</h1>
        <div className="flex gap-2">
          <button type="button" onClick={() => router.push('/compras')}
            className="px-4 py-2 border border-gray-300 rounded text-sm text-gray-700 hover:bg-gray-50 flex items-center gap-2">
            <X className="w-4 h-4" /> Cancelar
          </button>
          <button type="button" onClick={() => guardar(false)} disabled={loading}
            className="px-4 py-2 border border-[#00a19a] text-[#00a19a] rounded text-sm hover:bg-[#00a19a] hover:text-white flex items-center gap-2 disabled:opacity-50">
            <Save className="w-4 h-4" /> Guardar borrador
          </button>
          <button type="button" onClick={() => guardar(true)} disabled={loading}
            className="px-4 py-2 bg-[#00a19a] text-white rounded text-sm hover:bg-[#008f89] flex items-center gap-2 disabled:opacity-50">
            <FileCheck className="w-4 h-4" />
            {loading ? 'Procesando...' : 'Confirmar orden'}
          </button>
        </div>
      </div>

      {/* Notificación */}
      {notif && (
        <div className={`rounded-lg border px-4 py-3 flex items-center justify-between gap-3 ${
          notif.tipo === 'error' ? 'bg-red-50 border-red-200 text-red-700' : 'bg-green-50 border-green-200 text-green-700'
        }`}>
          <p className="text-sm font-medium">{notif.msg}</p>
          <button onClick={() => setNotif(null)} className="opacity-50 hover:opacity-100 text-lg leading-none">✕</button>
        </div>
      )}

      {/* Aviso de diferencia chica contra el comprobante */}
      {diferenciaPendiente && (
        <div className="rounded-lg border px-4 py-3 bg-amber-50 border-amber-200 text-amber-800">
          <p className="text-sm font-medium mb-3">
            Hay una diferencia de ${Math.abs(diferenciaPendiente.diferencia).toLocaleString('es-AR', { minimumFractionDigits: 2 })} entre
            el monto del comprobante y la suma de los artículos cargados.
            ¿Generar un movimiento ajustado por redondeo, o preferís corregir manualmente algún ítem?
          </p>
          <div className="flex gap-2">
            <button type="button"
              onClick={() => {
                const conf = diferenciaPendiente.confirmarPendiente
                const monto = montoComprobante
                setDiferenciaPendiente(null)
                guardar(conf, monto)
              }}
              className="px-3 py-1.5 bg-amber-600 text-white rounded text-xs font-medium hover:bg-amber-700">
              Ajustar automáticamente
            </button>
            <button type="button" onClick={() => setDiferenciaPendiente(null)}
              className="px-3 py-1.5 border border-amber-300 text-amber-800 rounded text-xs font-medium hover:bg-amber-100">
              Corrijo yo manualmente
            </button>
          </div>
        </div>
      )}

      {/* Comprobante */}
      <div className="bg-white rounded-lg border border-gray-200 p-4">
        <div className="flex items-center gap-3">
          <input type="checkbox" id="tiene_comprobante" checked={tieneComprobante}
            onChange={e => setTieneComprobante(e.target.checked)}
            className="w-4 h-4 text-[#00a19a] border-gray-300 rounded focus:ring-[#00a19a]" />
          <label htmlFor="tiene_comprobante" className="text-sm font-semibold text-gray-700">
            Tiene comprobante (factura / remito)
          </label>
        </div>
        {tieneComprobante && (
          <div className="grid grid-cols-1 md:grid-cols-4 gap-4 mt-4 pt-4 border-t border-gray-200">
            <div>
              <label className="block text-xs font-medium text-gray-600 mb-1">Nro. Factura</label>
              <input type="text" value={nroFactura} onChange={e => setNroFactura(e.target.value)}
                placeholder="0001-00001234"
                className="w-full px-3 py-2 border border-gray-300 rounded text-sm focus:outline-none focus:ring-2 focus:ring-[#00a19a]" />
            </div>
            <div>
              <label className="block text-xs font-medium text-gray-600 mb-1">Nro. Remito</label>
              <input type="text" value={nroRemito} onChange={e => setNroRemito(e.target.value)}
                placeholder="Opcional"
                className="w-full px-3 py-2 border border-gray-300 rounded text-sm focus:outline-none focus:ring-2 focus:ring-[#00a19a]" />
            </div>
            <div>
              <label className="block text-xs font-medium text-gray-600 mb-1">Fecha factura</label>
              <input type="date" value={fechaFactura} onChange={e => setFechaFactura(e.target.value)}
                min={FECHA_MIN} max={fechaMax()}
                onBlur={e => {
                  if (fechaFueraDeRango(e.target.value)) { setFechaFactura(''); setErrFechaFactura(true) }
                  else setErrFechaFactura(false)
                }}
                className={`w-full px-3 py-2 border rounded text-sm focus:outline-none focus:ring-2 focus:ring-[#00a19a] ${errFechaFactura && !fechaFactura ? 'border-red-500' : 'border-gray-300'}`} />
              {errFechaFactura && !fechaFactura && (
                <p className="mt-1 text-xs text-red-600">Fecha fuera de rango, revisá el año</p>
              )}
            </div>
            <div>
              <label className="block text-xs font-medium text-gray-600 mb-1">Monto según comprobante</label>
              <input type="text" inputMode="decimal"
                value={montoComprobanteTexto !== null ? montoComprobanteTexto : fmtInput(montoComprobante)}
                onFocus={e => e.target.select()}
                onChange={e => {
                  const raw = e.target.value
                  setMontoComprobanteTexto(raw)
                  setMontoComprobante(parsearMonto(raw))
                }}
                onBlur={() => setMontoComprobanteTexto(null)}
                placeholder="Opcional — para validar contra los artículos"
                className="w-full px-3 py-2 border border-gray-300 rounded text-sm focus:outline-none focus:ring-2 focus:ring-[#00a19a]" />
            </div>
          </div>
        )}
      </div>

      {/* Datos generales */}
      <div className="bg-white rounded-lg border border-gray-200 p-6">
        <h2 className="text-sm font-semibold text-gray-700 mb-4">Datos de la orden</h2>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          <div>
            <label className="block text-xs font-medium text-gray-600 mb-1">Proveedor <span className="text-red-500">*</span></label>
            <select value={proveedorId} onChange={e => setProveedorId(Number(e.target.value))}
              className="w-full px-3 py-2 border border-gray-300 rounded text-sm focus:outline-none focus:ring-2 focus:ring-[#00a19a]">
              <option value="">Seleccionar proveedor</option>
              {proveedores.map(p => <option key={p.id} value={p.id}>{p.nombre_comercial}</option>)}
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-gray-600 mb-1">
              Fecha (pedido / pago mercadería) <span className="text-red-500">*</span>
            </label>
            <input type="date" value={fechaOrden} onChange={e => setFechaOrden(e.target.value)}
              min={FECHA_MIN} max={fechaMax()}
              onBlur={e => {
                if (fechaFueraDeRango(e.target.value)) { setFechaOrden(''); setErrFechaOrden(true) }
                else setErrFechaOrden(false)
              }}
              className={`w-full px-3 py-2 border rounded text-sm focus:outline-none focus:ring-2 focus:ring-[#00a19a] ${errFechaOrden && !fechaOrden ? 'border-red-500' : 'border-gray-300'}`} />
            {errFechaOrden && !fechaOrden && (
              <p className="mt-1 text-xs text-red-600">Fecha fuera de rango, revisá el año</p>
            )}
          </div>
          <div>
            <label className="block text-xs font-medium text-gray-600 mb-1">
              Fecha de recepción real
            </label>
            <input type="date" value={fechaRecepcion} onChange={e => setFechaRecepcion(e.target.value)}
              min={FECHA_MIN} max={fechaMax()}
              onBlur={e => {
                if (fechaFueraDeRango(e.target.value)) { setFechaRecepcion(''); setErrFechaRecepcion(true) }
                else setErrFechaRecepcion(false)
              }}
              className={`w-full px-3 py-2 border rounded text-sm focus:outline-none focus:ring-2 focus:ring-[#00a19a] ${errFechaRecepcion && !fechaRecepcion ? 'border-red-500' : 'border-gray-300'}`} />
            {errFechaRecepcion && !fechaRecepcion && (
              <p className="mt-1 text-xs text-red-600">Fecha fuera de rango, revisá el año</p>
            )}
          </div>
          <div>
            <label className="block text-xs font-medium text-gray-600 mb-1">Nro. Pedido externo</label>
            <input type="text" value={nroPedidoExterno} onChange={e => setNroPedidoExterno(e.target.value)}
              placeholder="Opcional"
              className="w-full px-3 py-2 border border-gray-300 rounded text-sm focus:outline-none focus:ring-2 focus:ring-[#00a19a]" />
          </div>
          <div>
            <label className="block text-xs font-medium text-gray-600 mb-1">Medio de pago (mercadería)</label>
            <select value={medioPagoId} onChange={e => setMedioPagoId(Number(e.target.value))}
              className="w-full px-3 py-2 border border-gray-300 rounded text-sm focus:outline-none focus:ring-2 focus:ring-[#00a19a]">
              {MEDIOS_PAGO.map(m => <option key={m.id} value={m.id}>{m.nombre}</option>)}
            </select>
          </div>
        </div>
      </div>

      {/* Artículos */}
      <div className="bg-white rounded-lg border border-gray-200 p-6">
        <h2 className="text-sm font-semibold text-gray-700 mb-4">Artículos</h2>
        <div className="mb-4 relative">
          <label className="block text-xs font-medium text-gray-600 mb-1">Buscar artículo</label>
          <div className="relative">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400 w-4 h-4" />
            <input ref={busquedaRef} type="text" value={busqueda}
              onChange={e => setBusqueda(e.target.value)} onKeyDown={handleKeyDown}
              placeholder="Nombre, código, rubro o marca — ej: 'creat ena'"
              className="w-full pl-10 pr-3 py-2 border border-gray-300 rounded text-sm focus:outline-none focus:ring-2 focus:ring-[#00a19a]" />
          </div>
          {resultados.length > 0 && (
            <div className="absolute z-10 w-full mt-1 border border-gray-200 rounded bg-white shadow-lg max-h-64 overflow-y-auto">
              {resultados.map((art, i) => (
                <button key={art.id} type="button" onClick={() => agregarArticulo(art)}
                  className={`w-full text-left px-3 py-2 border-b border-gray-100 last:border-0 text-sm ${
                    i === indiceSeleccionado ? 'bg-[#00a19a]/10' : 'hover:bg-gray-50'
                  }`}>
                  <div className="font-medium text-[#3c3c3b]">{art.nombre}</div>
                  <div className="text-xs text-gray-400">
                    {[art.rubro_nombre, art.marca_nombre, art.codigo_interno, art.codigo_barra].filter(Boolean).join(' · ')}
                      {!art.disponible_local && <span className="ml-2 text-gray-300">· fuera del local</span>}
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Tabla items */}
        {items.length === 0 ? (
          <div className="text-center py-8 text-gray-400 text-sm border border-gray-200 rounded">
            Usá el buscador para agregar artículos
          </div>
        ) : (
          <div className="overflow-x-auto border border-gray-200 rounded">
            <table className="w-full text-sm">
              <thead className="bg-gray-50 border-b border-gray-200">
                <tr>
                  <th className="text-left px-3 py-2 text-xs text-gray-600 font-semibold">Artículo</th>
                  <th className="text-center px-3 py-2 text-xs text-gray-600 font-semibold w-20">Cant. Fact.</th>
                  <th className="text-center px-3 py-2 text-xs text-gray-600 font-semibold w-20">Cant. Recib.</th>
                  <th className="text-right px-3 py-2 text-xs text-gray-600 font-semibold w-36">Precio Unit. (c/IVA)</th>
                  <th className="text-right px-3 py-2 text-xs text-gray-600 font-semibold w-20">Desc. %</th>
                  <th className="text-right px-3 py-2 text-xs text-gray-600 font-semibold w-24">Desc. $</th>
                  <th className="text-right px-3 py-2 text-xs text-gray-600 font-semibold w-32">Subtotal</th>
                  {distribuirFlete && fleteMonto > 0 && (
                    <th className="text-right px-3 py-2 text-xs text-gray-500 font-semibold w-32">Costo c/flete (c/IVA)</th>
                  )}
                  <th className="w-10"></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {items.map((item, index) => {
                  const cf = costoConFlete(item)
                  return (
                    <tr key={index} className="hover:bg-gray-50">
                      <td className="px-3 py-2 text-[#3c3c3b] font-medium text-xs">{item.articulo_nombre}</td>
                      <td className="px-3 py-2">
                        <input
                          ref={index === items.length - 1 ? cantRef : undefined}
                          type="number" min="0" step="1" value={item.cant_facturada}
                          onFocus={e => e.target.select()}
                          onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); busquedaRef.current?.focus() } }}
                          onChange={e => actualizarItem(index, 'cant_facturada', parseFloat(e.target.value) || 0)}
                          className="w-full px-2 py-1 border border-gray-300 rounded text-center text-sm focus:outline-none focus:ring-1 focus:ring-[#00a19a]" />
                      </td>
                      <td className="px-3 py-2">
                        <input type="number" min="0" step="1" value={item.cant_recibida}
                          onFocus={e => e.target.select()}
                          onChange={e => actualizarItem(index, 'cant_recibida', parseFloat(e.target.value) || 0)}
                          className="w-full px-2 py-1 border border-gray-300 rounded text-center text-sm focus:outline-none focus:ring-1 focus:ring-[#00a19a]" />
                      </td>
                      <td className="px-3 py-2">
                        <input type="text" inputMode="decimal"
                          value={precioTexto[index] !== undefined ? precioTexto[index] : fmtInput(item.precio_unitario)}
                          onFocus={e => e.target.select()}
                          onChange={e => {
                            const raw = e.target.value
                            setPrecioTexto(prev => ({ ...prev, [index]: raw }))
                            actualizarItem(index, 'precio_unitario', parsearPrecioUnitario(raw))
                          }}
                          onBlur={() => setPrecioTexto(prev => {
                            const next = { ...prev }; delete next[index]; return next
                          })}
                          className="w-full px-2 py-1 border border-gray-300 rounded text-right text-sm focus:outline-none focus:ring-1 focus:ring-[#00a19a]" />
                      </td>
                      <td className="px-3 py-2">
                        <input type="text" inputMode="decimal"
                          value={descPctTexto[index] !== undefined ? descPctTexto[index] : fmtPct(item.descuento_pct)}
                          onFocus={e => e.target.select()}
                          onChange={e => {
                            const raw = e.target.value
                            setDescPctTexto(prev => ({ ...prev, [index]: raw }))
                            actualizarItem(index, 'descuento_pct', parsearPct(raw))
                          }}
                          onBlur={() => setDescPctTexto(prev => {
                            const next = { ...prev }; delete next[index]; return next
                          })}
                          className="w-full px-2 py-1 border border-gray-300 rounded text-right text-sm focus:outline-none focus:ring-1 focus:ring-[#00a19a]" />
                      </td>
                      <td className="px-3 py-2">
                        <input type="text" inputMode="decimal"
                          value={descMontoTexto[index] !== undefined ? descMontoTexto[index] : (fmtInput(item.descuento_monto) || '0')}
                          onFocus={e => e.target.select()}
                          onChange={e => {
                            const raw = e.target.value
                            setDescMontoTexto(prev => ({ ...prev, [index]: raw }))
                            actualizarItem(index, 'descuento_monto', parsearMonto(raw))
                          }}
                          onBlur={() => setDescMontoTexto(prev => {
                            const next = { ...prev }; delete next[index]; return next
                          })}
                          className="w-full px-2 py-1 border border-gray-300 rounded text-right text-sm focus:outline-none focus:ring-1 focus:ring-[#00a19a]" />
                      </td>
                      <td className="px-3 py-2 text-right font-semibold text-[#3c3c3b]">
                        {fmt(item.subtotal)}
                      </td>
                      {distribuirFlete && fleteMonto > 0 && (
                        <td className="px-3 py-2 text-right text-xs text-gray-500">
                          {cf !== null ? fmt(cf) : '—'}
                        </td>
                      )}
                      <td className="px-3 py-2 text-center">
                        <button type="button" onClick={() => eliminarItem(index)}
                          className="text-red-400 hover:text-red-600 p-1">
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Flete */}
      <div className="bg-white rounded-lg border border-gray-200 p-6">
        <h2 className="text-sm font-semibold text-gray-700 mb-4">Flete</h2>
        <p className="text-xs text-gray-400 -mt-2 mb-4">
          Cargar solo cuando el flete ya fue pagado. Si todavía no se pagó, dejar en $0.
        </p>
        <div className="grid grid-cols-1 md:grid-cols-4 gap-6 mb-4">
          <div>
            <label className="block text-xs font-medium text-gray-600 mb-1">Monto</label>
            <input type="text" inputMode="decimal"
              value={fleteMontoTexto !== null ? fleteMontoTexto : fmtInput(fleteMonto)}
              onFocus={e => e.target.select()}
              onChange={e => {
                const raw = e.target.value
                setFleteMontoTexto(raw)
                setFleteMonto(parsearMonto(raw))
              }}
              onBlur={() => setFleteMontoTexto(null)}
              placeholder="0,00"
              className="w-full px-3 py-2 border border-gray-300 rounded text-sm focus:outline-none focus:ring-2 focus:ring-[#00a19a]" />
          </div>
          <div>
            <label className="block text-xs font-medium text-gray-600 mb-1">Fecha de pago del flete</label>
            <input type="date" value={fleteFecha} onChange={e => setFleteFecha(e.target.value)}
              min={FECHA_MIN} max={fechaMax()}
              onBlur={e => {
                if (fechaFueraDeRango(e.target.value)) { setFleteFecha(''); setErrFleteFecha(true) }
                else setErrFleteFecha(false)
              }}
              disabled={fleteMonto === 0}
              className={`w-full px-3 py-2 border rounded text-sm focus:outline-none focus:ring-2 focus:ring-[#00a19a] disabled:bg-gray-50 ${errFleteFecha && !fleteFecha ? 'border-red-500' : 'border-gray-300'}`} />
            {errFleteFecha && !fleteFecha && (
              <p className="mt-1 text-xs text-red-600">Fecha fuera de rango, revisá el año</p>
            )}
          </div>
          <div>
            <label className="block text-xs font-medium text-gray-600 mb-1">Transportista</label>
            <select value={fleteTransportistaId}
              onChange={e => setFleteTransportistaId(Number(e.target.value) || '')}
              className="w-full px-3 py-2 border border-gray-300 rounded text-sm focus:outline-none focus:ring-2 focus:ring-[#00a19a]">
              <option value="">Seleccionar</option>
              {transportistas.map(t => <option key={t.id} value={t.id}>{t.nombre}</option>)}
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-gray-600 mb-1">Medio de pago (flete)</label>
            <select value={fleteMedioPagoId} onChange={e => setFleteMedioPagoId(Number(e.target.value))}
              className="w-full px-3 py-2 border border-gray-300 rounded text-sm focus:outline-none focus:ring-2 focus:ring-[#00a19a]">
              {MEDIOS_PAGO.map(m => <option key={m.id} value={m.id}>{m.nombre}</option>)}
            </select>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <input type="checkbox" id="distribuir_flete" checked={distribuirFlete}
            onChange={e => setDistribuirFlete(e.target.checked)}
            className="w-4 h-4 text-[#00a19a] border-gray-300 rounded focus:ring-[#00a19a]" />
          <label htmlFor="distribuir_flete" className="text-xs text-gray-600">
            Distribuir en costo de artículos (proporcional al subtotal de cada uno)
          </label>
        </div>
      </div>

      {/* Resumen */}
      <div className="bg-white rounded-lg border border-gray-200 p-6">
        <h2 className="text-sm font-semibold text-gray-700 mb-4">Resumen</h2>
        <div className="space-y-2">
          <div className="flex justify-between text-sm">
            <span className="text-gray-600">Subtotal artículos:</span>
            <span className="font-semibold text-[#3c3c3b]">{fmt(subtotalArticulos)}</span>
          </div>
          <div className="flex justify-between text-sm">
            <span className="text-gray-600">Flete:</span>
            <span className="font-semibold text-[#3c3c3b]">{fmt(fleteMonto)}</span>
          </div>
          <div className="flex justify-between text-lg pt-2 border-t border-gray-200">
            <span className="font-bold text-[#3c3c3b]">Total:</span>
            <span className="font-bold text-[#00a19a]">{fmt(totalGeneral)}</span>
          </div>
          <p className="text-xs text-gray-400 pt-1">
            El total refleja la factura del proveedor. El flete se registra como movimiento separado, solo si ya fue pagado.
          </p>
        </div>
      </div>

      {/* Observaciones */}
      <div className="bg-white rounded-lg border border-gray-200 p-6">
        <label className="block text-xs font-medium text-gray-600 mb-2">Observaciones</label>
        <textarea value={observaciones} onChange={e => setObservaciones(e.target.value)}
          rows={3} placeholder="Información adicional (opcional)"
          className="w-full px-3 py-2 border border-gray-300 rounded text-sm focus:outline-none focus:ring-2 focus:ring-[#00a19a]" />
      </div>

    </div>
  )
}

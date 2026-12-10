'use client'

import { useEffect, useMemo, useState } from 'react'
import { createClient } from '@/lib/supabase/client'
import {
  BarChart, Bar, ComposedChart, LineChart, Line, XAxis, YAxis, CartesianGrid,
  Tooltip, Legend, ResponsiveContainer, LabelList, ReferenceLine,
} from 'recharts'
import { TrendingUp, Percent, Calendar, ShoppingCart, Wallet, Layers, Tag } from 'lucide-react'
import { ARTICULO_ENVIO_ID } from '@/lib/config'

interface MesData {
  mes: string      // 'YYYY-MM'
  label: string     // 'Jul 2026'
  labelCorto: string // 'Jul 26' — eje X en celular
  ventas: number
  ventasT1: number  // ventas del día 1 al 10
  ventasT2: number  // del 11 al 20
  ventasT3: number  // del 21 al fin de mes
  costoMercaderia: number
  costosFijos: number
  utilidadBruta: number
  utilidadNeta: number
  objetivoPE: number | null // Punto de equilibrio estimado de ese mes (null si no se pudo calcular)
}

// Colores de los 3 tramos del mes en Ventas mensuales (de claro a oscuro, tonos del verde de marca)
const COLOR_T1 = '#7fd4cf' // días 1 a 10
const COLOR_T2 = '#00a19a' // días 11 a 20
const COLOR_T3 = '#00615d' // días 21 a fin de mes

// Compras mensuales por proveedor: una fila por mes con una columna numérica
// por proveedor (clave `p<id>`), más el total del mes.
interface FilaCompras {
  mes: string
  label: string
  labelCorto: string
  totalMes: number
  [clave: string]: string | number
}

interface ProveedorCompras {
  key: string     // 'p<id>' — nombre de la columna en FilaCompras
  nombre: string
  color: string
}

// Medio de pago del gráfico "Ganancia real por medio de pago".
interface MedioGrafico {
  id: number
  key: string     // 'm<id>'
  nombre: string
  color: string
}

interface DetalleMedio { ventas: number; costo: number; comision: number }
interface DetalleRubro { ventas: number; costo: number }

// Fila de un gráfico con una columna por serie (clave dinámica) + datos del mes.
interface FilaSerie {
  mes: string
  label: string
  labelCorto: string
  [clave: string]: string | number | undefined
}

// Comisión ESTIMADA de Mercado Pago por medio de pago (clave = id en `medios_pago`), en %.
// Promedios reales de sep-nov 2026 del informe de ventas de Mercado Pago (cargos e
// impuestos ÷ cobro): Débito (Point) 3,63 · QR (todos los tipos juntos) 1,91 ·
// Crédito (Point) 11,52. El sistema no guarda las cuotas de cada venta, por eso el
// crédito es un promedio: sube cuando más clientes pagan en cuotas (7,4 % en julio,
// 14,2 % en noviembre). Efectivo, Transferencia y Cuenta Corriente: sin comisión.
// Para cambiar un porcentaje, editar solo este objeto.
const COMISION_POR_MEDIO: Record<number, number> = {
  1: 0,      // Efectivo
  2: 3.63,   // Débito
  3: 11.52,  // Crédito
  4: 0,      // Transferencia
  5: 1.91,   // QR Mercado Pago
  10: 0,     // Cuenta Corriente
}

// Margen mínimo sobre el precio para que un producto "aguante" 2 cuotas sin interés
// (costo de esa venta en Mercado Pago: 16,79 %).
const PISO_MARGEN_CUOTAS = 16.79

// Las líneas de las OC #1 a #12 (julio 2026) quedaron guardadas sin IVA (se dividían
// por 1,21; ver ESTADO-PROYECTO, Bloque 25.2). Para que la evolución del costo no
// muestre un salto falso, esos costos se llevan a costo real multiplicando por 1,21.
const ORDEN_SIN_IVA_HASTA_ID = 12
const IVA_COMPRAS = 1.21

// Cantidad máxima de rubros dibujados en Margen por rubro (los de mayor venta) y de
// productos comparables en Evolución del costo.
const MAX_RUBROS = 6
const MAX_ARTICULOS_COSTO = 6

// Un color por proveedor (de mayor a menor compra); si hubiera más de 8 se repiten.
const COLORES_PROVEEDOR = ['#00a19a', '#3c3c3b', '#D97706', '#2563EB', '#7C3AED', '#DB2777', '#65A30D', '#0891B2']

// Tarjetas de la pantalla: una por gráfico. Para sumar un gráfico nuevo: agregar
// una tarjeta acá y envolver su bloque en `abiertos.includes('<id>') && (...)`.
const GRAFICOS = [
  { id: 'utilidad', titulo: 'Utilidad mensual', descripcion: 'Utilidad bruta, gastos fijos y utilidad neta mes a mes.', icono: Percent },
  { id: 'ventas', titulo: 'Ventas mensuales', descripcion: 'Ventas por tramo del mes y punto de equilibrio.', icono: TrendingUp },
  { id: 'compras', titulo: 'Compras por proveedor', descripcion: 'Lo comprado a cada proveedor, mes a mes.', icono: ShoppingCart },
  { id: 'ganancia', titulo: 'Ganancia real por medio de pago', descripcion: 'Lo que te queda de cada medio de pago, descontados costo y comisiones.', icono: Wallet },
  { id: 'margen', titulo: 'Margen por rubro', descripcion: 'Utilidad bruta en % por rubro, mes a mes.', icono: Layers },
  { id: 'costos', titulo: 'Evolución del costo', descripcion: 'Cómo cambió lo que pagás por tus productos en cada compra.', icono: Tag },
]

const NOMBRES_MES = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic']

// Supabase devuelve como máximo 1.000 filas por consulta: se pide por páginas
// (siempre con .order() estable para que las páginas no se pisen).
async function traerTodo(
  pagina: (desde: number, hasta: number) => PromiseLike<{ data: any[] | null; error: any }>
): Promise<any[]> {
  const out: any[] = []
  for (let desde = 0; ; desde += 1000) {
    const { data, error } = await pagina(desde, desde + 999)
    if (error) throw error
    out.push(...(data || []))
    if (!data || data.length < 1000) break
  }
  return out
}

export default function ReportesPage() {
  const supabase = createClient()

  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [datos, setDatos] = useState<MesData[]>([])
  // null = "automático": en PC arranca en el primer mes real; en celular,
  // en la ventana que termina en el mes actual. Al navegar con las flechas
  // pasa a ser un número explícito.
  const [ventanaInicio, setVentanaInicio] = useState<number | null>(null)
  const [mesActualIdx, setMesActualIdx] = useState(0)
  const [esMovil, setEsMovil] = useState(false)
  // Gráficos abiertos (se pueden ver varios a la vez para compararlos), el último
  // elegido primero (arriba). Arranca con Utilidad mensual.
  const [abiertos, setAbiertos] = useState<string[]>(['utilidad'])
  // Compras: monto por mes ('YYYY-MM') y por proveedor ('p<id>'), y la lista de proveedores
  const [comprasPorMes, setComprasPorMes] = useState<Record<string, Record<string, number>>>({})
  const [proveedoresCompras, setProveedoresCompras] = useState<ProveedorCompras[]>([])
  // Ganancia real por medio de pago: mes -> medio -> ventas/costo/comisión
  const [medioMes, setMedioMes] = useState<Record<string, Record<number, DetalleMedio>>>({})
  const [mediosGrafico, setMediosGrafico] = useState<MedioGrafico[]>([])
  // Margen por rubro: mes -> 'r<id>' -> ventas/costo
  const [rubroMes, setRubroMes] = useState<Record<string, Record<string, DetalleRubro>>>({})
  const [nombresRubro, setNombresRubro] = useState<Record<string, string>>({})
  // Evolución del costo: artículo -> mes -> costo unitario promedio de las compras de ese mes
  const [costosPorArticulo, setCostosPorArticulo] = useState<Record<number, Record<string, number>>>({})
  const [articulosCompra, setArticulosCompra] = useState<{ id: number; nombre: string }[]>([])
  const [seleccionCosto, setSeleccionCosto] = useState<number[]>([])

  // Celular = ancho < 640px (breakpoint `sm` de Tailwind). En celular los
  // gráficos muestran menos meses, etiquetas compactas y sin rotar, para que
  // las barras y los textos no se pisen.
  useEffect(() => {
    const media = window.matchMedia('(max-width: 639px)')
    setEsMovil(media.matches)
    const listener = (e: MediaQueryListEvent) => setEsMovil(e.matches)
    media.addEventListener('change', listener)
    return () => media.removeEventListener('change', listener)
  }, [])

  useEffect(() => { cargarReportes() }, [])

  function generarMeses(desde: string, hasta: string) {
    const [y1, m1] = desde.slice(0, 7).split('-').map(Number)
    const [y2, m2] = hasta.slice(0, 7).split('-').map(Number)
    const out: { mes: string; label: string; labelCorto: string }[] = []
    let y = y1, m = m1
    while (y < y2 || (y === y2 && m <= m2)) {
      out.push({
        mes: `${y}-${String(m).padStart(2, '0')}`,
        label: `${NOMBRES_MES[m - 1]} ${y}`,
        labelCorto: `${NOMBRES_MES[m - 1]} ${String(y).slice(2)}`,
      })
      m++
      if (m > 12) { m = 1; y++ }
    }
    return out
  }

  // Suma n meses a un 'YYYY-MM' — usado para generar los meses futuros
  // (todavía sin ventas) que completan la ventana fija de 13.
  function sumarMeses(mesYYYYMM: string, n: number): string {
    const [y, m] = mesYYYYMM.split('-').map(Number)
    const total = y * 12 + (m - 1) + n
    const y2 = Math.floor(total / 12)
    const m2 = (total % 12) + 1
    return `${y2}-${String(m2).padStart(2, '0')}`
  }

  function alternarGrafico(id: string) {
    setAbiertos(prev => prev.includes(id) ? prev.filter(x => x !== id) : [id, ...prev])
  }

  function partirEnLotes<T>(arr: T[], tam: number): T[][] {
    const out: T[][] = []
    for (let i = 0; i < arr.length; i += tam) out.push(arr.slice(i, i + tam))
    return out
  }

  async function cargarReportes() {
    setLoading(true)
    setError(null)
    try {
      const hoy = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Argentina/Buenos_Aires' })

      // Rango: desde la primera venta real del sistema hasta hoy
      const { data: primeraVenta, error: primeraVentaError } = await supabase
        .from('ventas')
        .select('fecha_utc')
        .eq('sucursal_id', 1)
        .neq('estado_venta_id', 3)
        .order('fecha_utc', { ascending: true })
        .limit(1)
        .maybeSingle()

      if (primeraVentaError) throw primeraVentaError

      if (!primeraVenta) {
        setDatos([])
        return
      }

      // Rango real desde la primera venta — la ventana de 13 meses con
      // navegación (más abajo) es la que evita mostrar meses vacíos, en
      // vez de forzar el año calendario completo.
      const meses = generarMeses(primeraVenta.fecha_utc, hoy)
      const mesInicio = meses[0].mes + '-01'

      // Artículos (rubro y nombre), rubros y medios de pago — para los gráficos de
      // margen por rubro, ganancia por medio de pago y evolución del costo.
      const articulosRows = await traerTodo((d, h) =>
        supabase.from('articulos').select('id, nombre, rubro_id').order('id').range(d, h))
      const { data: rubrosRows, error: rubrosError } = await supabase.from('rubros').select('id, nombre')
      if (rubrosError) throw rubrosError
      const { data: mediosRows, error: mediosError } = await supabase.from('medios_pago').select('id, nombre')
      if (mediosError) throw mediosError

      const rubroDeArticulo = new Map<number, number | null>(articulosRows.map(a => [a.id, a.rubro_id]))
      const nombreArticulo = new Map<number, string>(articulosRows.map(a => [a.id, a.nombre]))
      const nombresRubroMap: Record<string, string> = { r0: 'Sin rubro' }
      ;(rubrosRows || []).forEach(r => { nombresRubroMap[`r${r.id}`] = r.nombre })
      const nombreMedio = new Map<number, string>((mediosRows || []).map(m => [m.id, m.nombre]))

      // Ventas del rango (por páginas: Supabase corta en 1.000 filas)
      const ventasRes = await traerTodo((d, h) =>
        supabase
          .from('ventas')
          .select('id, total, subtotal, fecha_utc')
          .eq('sucursal_id', 1)
          .neq('estado_venta_id', 3)
          .gte('fecha_utc', mesInicio)
          .lte('fecha_utc', hoy)
          .order('id')
          .range(d, h))

      const ventaMesMap = new Map<number, string>()
      // Proporción entre lo cobrado y la suma de los ítems (descuento/recargo general
      // de la venta): se aplica a cada ítem para repartir el ingreso real por rubro.
      const ventaFactor = new Map<number, number>()
      const ventasPorMes = new Map<string, number>()
      const ventasTramoPorMes = new Map<string, [number, number, number]>()
      ventasRes.forEach(v => {
        const mes = v.fecha_utc.slice(0, 7)
        ventaMesMap.set(v.id, mes)
        ventaFactor.set(v.id, v.subtotal > 0 ? v.total / v.subtotal : 1)
        ventasPorMes.set(mes, (ventasPorMes.get(mes) || 0) + v.total)
        const dia = Number(v.fecha_utc.slice(8, 10))
        const tramo = dia <= 10 ? 0 : dia <= 20 ? 1 : 2
        const acum = ventasTramoPorMes.get(mes) || [0, 0, 0]
        acum[tramo] += v.total
        ventasTramoPorMes.set(mes, acum)
      })

      const ventaIds = ventasRes.map(v => v.id)
      const costoPorMes = new Map<string, number>()
      const costoPorVenta = new Map<number, number>()
      const rubroMesAcum: Record<string, Record<string, DetalleRubro>> = {}

      for (const lote of partirEnLotes(ventaIds, 300)) {
        const itemsData = await traerTodo((d, h) =>
          supabase
            .from('venta_items')
            .select('id, venta_id, articulo_id, cantidad, costo_unitario, subtotal')
            .in('venta_id', lote)
            .order('id')
            .range(d, h))

        itemsData.forEach(i => {
          const mes = ventaMesMap.get(i.venta_id)
          if (!mes) return
          const costo = i.cantidad * (i.costo_unitario || 0)
          costoPorMes.set(mes, (costoPorMes.get(mes) || 0) + costo)
          costoPorVenta.set(i.venta_id, (costoPorVenta.get(i.venta_id) || 0) + costo)

          // Margen por rubro: el envío no es un producto, no entra.
          if (i.articulo_id === ARTICULO_ENVIO_ID) return
          const clave = `r${rubroDeArticulo.get(i.articulo_id) ?? 0}`
          const ingreso = (i.subtotal || 0) * (ventaFactor.get(i.venta_id) ?? 1)
          rubroMesAcum[mes] = rubroMesAcum[mes] || {}
          const acc = rubroMesAcum[mes][clave] || { ventas: 0, costo: 0 }
          acc.ventas += ingreso
          acc.costo += costo
          rubroMesAcum[mes][clave] = acc
        })
      }

      // Ganancia por medio de pago: cada pago se lleva la parte del costo de la venta
      // proporcional a lo que pagó, y la comisión estimada de su medio de pago.
      const medioMesAcum: Record<string, Record<number, DetalleMedio>> = {}
      const totalPorMedio = new Map<number, number>()
      for (const lote of partirEnLotes(ventaIds, 300)) {
        const pagosData = await traerTodo((d, h) =>
          supabase
            .from('venta_pagos')
            .select('id, venta_id, medio_pago_id, monto')
            .in('venta_id', lote)
            .order('id')
            .range(d, h))

        const pagosPorVenta = new Map<number, any[]>()
        pagosData.forEach(p => {
          const lista = pagosPorVenta.get(p.venta_id) || []
          lista.push(p)
          pagosPorVenta.set(p.venta_id, lista)
        })
        pagosPorVenta.forEach((pagos, ventaId) => {
          const mes = ventaMesMap.get(ventaId)
          if (!mes) return
          const sumaPagos = pagos.reduce((a, p) => a + (p.monto || 0), 0)
          if (sumaPagos <= 0) return
          const costoVenta = costoPorVenta.get(ventaId) || 0
          pagos.forEach(p => {
            const monto = p.monto || 0
            medioMesAcum[mes] = medioMesAcum[mes] || {}
            const acc = medioMesAcum[mes][p.medio_pago_id] || { ventas: 0, costo: 0, comision: 0 }
            acc.ventas += monto
            acc.costo += costoVenta * (monto / sumaPagos)
            acc.comision += monto * ((COMISION_POR_MEDIO[p.medio_pago_id] ?? 0) / 100)
            medioMesAcum[mes][p.medio_pago_id] = acc
            totalPorMedio.set(p.medio_pago_id, (totalPorMedio.get(p.medio_pago_id) || 0) + monto)
          })
        })
      }
      const mediosOrdenados: MedioGrafico[] = [...totalPorMedio.entries()]
        .sort((a, b) => b[1] - a[1])
        .map(([id], i) => ({
          id,
          key: `m${id}`,
          nombre: nombreMedio.get(id) || `Medio ${id}`,
          color: COLORES_PROVEEDOR[i % COLORES_PROVEEDOR.length],
        }))
      setMedioMes(medioMesAcum)
      setMediosGrafico(mediosOrdenados)
      setRubroMes(rubroMesAcum)
      setNombresRubro(nombresRubroMap)

      // Movimientos (Egresos) del rango, para costos fijos reales por mes —
      // misma exclusión que en Dashboard: Compras Mercadería y Retiro de caja
      // no son "costos fijos", ya están contemplados en otro lado.
      const movData = await traerTodo((d, h) =>
        supabase
          .from('movimientos')
          .select('id, monto, categoria_gasto_id, concepto_gasto_id, mes_contable')
          .eq('sucursal_id', 1)
          .eq('tipo', 'Egreso')
          .eq('anulado', false)
          .gte('mes_contable', mesInicio)
          .lte('mes_contable', hoy)
          .order('id')
          .range(d, h))

      const costosFijosPorMes = new Map<string, number>()
      movData.forEach(m => {
        if (m.categoria_gasto_id === 1 || m.concepto_gasto_id === 41) return
        const mes = m.mes_contable.slice(0, 7)
        costosFijosPorMes.set(mes, (costosFijosPorMes.get(mes) || 0) + m.monto)
      })

      // Compras: órdenes de compra Confirmadas (estado 2), por proveedor y por
      // mes de la fecha de la orden. Se suma `total` (incluye el flete).
      const { data: ocData, error: ocError } = await supabase
        .from('ordenes_compra')
        .select('id, proveedor_id, fecha_orden, total')
        .eq('estado_orden_compra_id', 2)
        .gte('fecha_orden', mesInicio)

      if (ocError) throw ocError

      const { data: provData, error: provError } = await supabase
        .from('proveedores')
        .select('id, nombre_comercial')

      if (provError) throw provError

      const nombreProveedor = new Map<number, string>((provData || []).map(p => [p.id, p.nombre_comercial]))
      const comprasMes: Record<string, Record<string, number>> = {}
      const totalPorProveedor = new Map<number, number>()
      ;(ocData || []).forEach(oc => {
        const mes = oc.fecha_orden.slice(0, 7)
        const clave = `p${oc.proveedor_id}`
        const monto = oc.total || 0
        comprasMes[mes] = comprasMes[mes] || {}
        comprasMes[mes][clave] = (comprasMes[mes][clave] || 0) + monto
        totalPorProveedor.set(oc.proveedor_id, (totalPorProveedor.get(oc.proveedor_id) || 0) + monto)
      })
      const proveedoresOrdenados: ProveedorCompras[] = [...totalPorProveedor.entries()]
        .sort((a, b) => b[1] - a[1])
        .map(([id], i) => ({
          key: `p${id}`,
          nombre: nombreProveedor.get(id) || `Proveedor ${id}`,
          color: COLORES_PROVEEDOR[i % COLORES_PROVEEDOR.length],
        }))
      setComprasPorMes(comprasMes)
      setProveedoresCompras(proveedoresOrdenados)

      // Evolución del costo: costo final unitario (con flete prorrateado) de cada línea
      // de las OC Confirmadas, promediado por mes según la cantidad comprada.
      const mesDeOrden = new Map<number, string>((ocData || []).map(oc => [oc.id, oc.fecha_orden.slice(0, 7)]))
      const acumCosto: Record<number, Record<string, { suma: number; cant: number }>> = {}
      const totalComprado = new Map<number, number>()
      for (const lote of partirEnLotes([...mesDeOrden.keys()], 25)) {
        const itemsOC = await traerTodo((d, h) =>
          supabase
            .from('orden_compra_items')
            .select('id, orden_compra_id, articulo_id, cantidad_facturada, costo_final_unitario')
            .in('orden_compra_id', lote)
            .eq('es_ajuste_redondeo', false)
            .not('articulo_id', 'is', null)
            .order('id')
            .range(d, h))
        itemsOC.forEach(it => {
          const mes = mesDeOrden.get(it.orden_compra_id)
          if (!mes) return
          const costo = (it.costo_final_unitario || 0) * (it.orden_compra_id <= ORDEN_SIN_IVA_HASTA_ID ? IVA_COMPRAS : 1)
          const cant = it.cantidad_facturada || 0
          if (costo <= 0 || cant <= 0) return
          acumCosto[it.articulo_id] = acumCosto[it.articulo_id] || {}
          const acc = acumCosto[it.articulo_id][mes] || { suma: 0, cant: 0 }
          acc.suma += costo * cant
          acc.cant += cant
          acumCosto[it.articulo_id][mes] = acc
          totalComprado.set(it.articulo_id, (totalComprado.get(it.articulo_id) || 0) + costo * cant)
        })
      }
      const costosArticulo: Record<number, Record<string, number>> = {}
      Object.entries(acumCosto).forEach(([id, meses]) => {
        costosArticulo[Number(id)] = {}
        Object.entries(meses).forEach(([mes, a]) => { costosArticulo[Number(id)][mes] = a.suma / a.cant })
      })
      const articulosOrdenados = [...totalComprado.entries()].sort((a, b) => b[1] - a[1]).map(([id]) => id)
      setCostosPorArticulo(costosArticulo)
      setArticulosCompra(articulosOrdenados.map(id => ({ id, nombre: nombreArticulo.get(id) || `Artículo ${id}` })))
      // Por defecto se comparan los productos a los que más plata les destinás.
      setSeleccionCosto(prev => prev.length > 0 ? prev : articulosOrdenados.slice(0, 5))

      // Serie mensual completa (con ceros en los meses sin datos, para que no
      // se corte el eje de tiempo). Se extiende más allá de "hoy" hasta
      // cubrir siempre al menos 13 meses desde el primer mes real — así la
      // ventana de abajo nunca queda con menos de 13 barras (los meses
      // futuros simplemente no tienen ventas todavía, quedan en $0).
      const mesFinDisplay = sumarMeses(hoy.slice(0, 7), 12) + '-01'
      const mesesDisplay = generarMeses(mesInicio, mesFinDisplay)
      const serie: MesData[] = mesesDisplay.map(({ mes, label, labelCorto }) => {
        const ventas = ventasPorMes.get(mes) || 0
        const [ventasT1, ventasT2, ventasT3] = ventasTramoPorMes.get(mes) || [0, 0, 0]
        const costoMercaderia = costoPorMes.get(mes) || 0
        const costosFijos = costosFijosPorMes.get(mes) || 0
        const utilidadBruta = ventas - costoMercaderia
        const utilidadNeta = utilidadBruta - costosFijos
        const margen = ventas > 0 ? utilidadBruta / ventas : 0
        const objetivoPE = margen > 0 ? costosFijos / margen : null
        return { mes, label, labelCorto, ventas, ventasT1, ventasT2, ventasT3, costoMercaderia, costosFijos, utilidadBruta, utilidadNeta, objetivoPE }
      })

      setDatos(serie)
      // Ventana siempre anclada al primer mes real (ej. Jul 2026), mostrando
      // 13 meses hacia adelante — los que todavía no llegaron quedan en $0
      // hasta que haya ventas reales. Con las flechas se navega más
      // adelante en el tiempo a medida que se acumulan más meses.
      setMesActualIdx(meses.length - 1) // `meses` llega hasta el mes actual
      setVentanaInicio(null)
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : JSON.stringify(err))
    } finally {
      setLoading(false)
    }
  }

  const ventana = esMovil ? 6 : 13
  const inicioMax = Math.max(0, datos.length - ventana)
  const inicioAuto = esMovil ? Math.max(0, mesActualIdx - ventana + 1) : 0
  const inicio = Math.min(ventanaInicio ?? inicioAuto, inicioMax)

  const datosFiltrados = useMemo(() => {
    return datos.slice(inicio, inicio + ventana)
  }, [datos, inicio, ventana])

  // Compras mensuales por proveedor, para la misma ventana de meses.
  const datosCompras = useMemo<FilaCompras[]>(() => {
    return datosFiltrados.map(d => {
      const porProveedor = comprasPorMes[d.mes] || {}
      const totalMes = Object.values(porProveedor).reduce((a, n) => a + n, 0)
      return { mes: d.mes, label: d.label, labelCorto: d.labelCorto, ...porProveedor, totalMes }
    })
  }, [datosFiltrados, comprasPorMes])

  // Total de cada proveedor dentro de la ventana visible (se muestra en la leyenda).
  const totalVentanaPorProveedor = useMemo(() => {
    return proveedoresCompras.map(p => ({
      ...p,
      total: datosCompras.reduce((a, d) => a + (Number(d[p.key]) || 0), 0),
    }))
  }, [proveedoresCompras, datosCompras])

  // Ganancia real por medio de pago, para la ventana de meses visible.
  // Ganancia real = lo cobrado − costo de la mercadería − comisión estimada del medio.
  const datosGanancia = useMemo<FilaSerie[]>(() => {
    return datosFiltrados.map(d => {
      const fila: FilaSerie = { mes: d.mes, label: d.label, labelCorto: d.labelCorto }
      mediosGrafico.forEach(m => {
        const x = medioMes[d.mes]?.[m.id]
        fila[m.key] = x ? x.ventas - x.costo - x.comision : 0
      })
      return fila
    })
  }, [datosFiltrados, medioMes, mediosGrafico])

  const resumenMedios = useMemo(() => {
    return mediosGrafico.map(m => {
      let ventas = 0, costo = 0, comision = 0
      datosFiltrados.forEach(d => {
        const x = medioMes[d.mes]?.[m.id]
        if (x) { ventas += x.ventas; costo += x.costo; comision += x.comision }
      })
      return { ...m, ventas, costo, comision, ganancia: ventas - costo - comision }
    })
  }, [datosFiltrados, medioMes, mediosGrafico])

  // Margen por rubro: los MAX_RUBROS rubros que más vendieron en la ventana visible.
  const { datosRubros, rubrosTop } = useMemo(() => {
    const totales = new Map<string, DetalleRubro>()
    datosFiltrados.forEach(d => {
      Object.entries(rubroMes[d.mes] || {}).forEach(([clave, x]) => {
        const acc = totales.get(clave) || { ventas: 0, costo: 0 }
        acc.ventas += x.ventas
        acc.costo += x.costo
        totales.set(clave, acc)
      })
    })
    const top = [...totales.entries()]
      .filter(([, x]) => x.ventas > 0)
      .sort((a, b) => b[1].ventas - a[1].ventas)
      .slice(0, MAX_RUBROS)
      .map(([clave, x], i) => ({
        key: clave,
        nombre: nombresRubro[clave] || clave,
        color: COLORES_PROVEEDOR[i % COLORES_PROVEEDOR.length],
        ventas: x.ventas,
        margen: ((x.ventas - x.costo) / x.ventas) * 100,
      }))
    const filas: FilaSerie[] = datosFiltrados.map(d => {
      const fila: FilaSerie = { mes: d.mes, label: d.label, labelCorto: d.labelCorto }
      top.forEach(r => {
        const x = rubroMes[d.mes]?.[r.key]
        fila[r.key] = x && x.ventas > 0 ? ((x.ventas - x.costo) / x.ventas) * 100 : undefined
      })
      return fila
    })
    return { datosRubros: filas, rubrosTop: top }
  }, [datosFiltrados, rubroMes, nombresRubro])

  // Evolución del costo: una línea por producto elegido (costo unitario de sus compras).
  const productosCosto = useMemo(() => {
    return seleccionCosto.map((id, i) => {
      const porMes = costosPorArticulo[id] || {}
      const meses = Object.keys(porMes).sort()
      const primero = meses.length > 0 ? porMes[meses[0]] : 0
      const ultimo = meses.length > 0 ? porMes[meses[meses.length - 1]] : 0
      return {
        id,
        key: `a${id}`,
        nombre: articulosCompra.find(a => a.id === id)?.nombre || `Artículo ${id}`,
        color: COLORES_PROVEEDOR[i % COLORES_PROVEEDOR.length],
        ultimo,
        variacion: primero > 0 && meses.length > 1 ? ((ultimo - primero) / primero) * 100 : null,
      }
    })
  }, [seleccionCosto, costosPorArticulo, articulosCompra])

  const datosCostos = useMemo<FilaSerie[]>(() => {
    return datosFiltrados.map(d => {
      const fila: FilaSerie = { mes: d.mes, label: d.label, labelCorto: d.labelCorto }
      seleccionCosto.forEach(id => { fila[`a${id}`] = costosPorArticulo[id]?.[d.mes] })
      return fila
    })
  }, [datosFiltrados, seleccionCosto, costosPorArticulo])

  function agregarProductoCosto(id: number) {
    if (!id) return
    setSeleccionCosto(prev => prev.includes(id) || prev.length >= MAX_ARTICULOS_COSTO ? prev : [...prev, id])
  }

  function quitarProductoCosto(id: number) {
    setSeleccionCosto(prev => prev.filter(x => x !== id))
  }

  const puedeRetroceder = inicio > 0
  const puedeAvanzar = inicio < inicioMax
  const rangoLabel = datosFiltrados.length > 0
    ? `${datosFiltrados[0].label} — ${datosFiltrados[datosFiltrados.length - 1].label}`
    : ''

  const altoGrafico = esMovil ? 300 : 380
  const margenGrafico = esMovil
    ? { top: 24, right: 8, left: 0, bottom: 4 }
    : { top: 30, right: 20, left: 10, bottom: 10 }

  const fmt = (n: number) => '$' + Math.round(n).toLocaleString('es-AR')
  const fmtEtiqueta = (n: any) => Math.round(Number(n ?? 0)).toLocaleString('es-AR')
  const fmtPct = (n: any) => Number(n ?? 0).toLocaleString('es-AR', { maximumFractionDigits: 1 }) + '%'
  const fmtEje = (n: any) => {
    const num = Number(n ?? 0)
    const abs = Math.abs(num)
    if (abs >= 1_000_000) return (num / 1_000_000).toLocaleString('es-AR', { maximumFractionDigits: 1 }) + 'M'
    if (abs >= 1_000) return (num / 1_000).toLocaleString('es-AR', { maximumFractionDigits: 0 }) + 'K'
    return num.toString()
  }

  if (loading) return (
    <div className="flex items-center justify-center h-64">
      <p className="text-sm text-gray-400">Cargando reportes...</p>
    </div>
  )

  if (error) return (
    <div className="mx-auto max-w-xl mt-8 p-4 bg-red-50 border border-red-200 rounded-lg text-red-700 text-sm">
      {error}
    </div>
  )

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between flex-wrap gap-3">
        <h1 className="text-xl font-semibold text-[#3c3c3b] pl-14 md:pl-0">Reportes</h1>
        {datos.length > 0 && (
          <div className="flex items-center gap-2">
            <Calendar className="w-4 h-4 text-gray-400" />
            <button
              onClick={() => setVentanaInicio(Math.max(0, inicio - 1))}
              disabled={!puedeRetroceder}
              className="w-7 h-7 flex items-center justify-center rounded border border-gray-200 text-gray-500 hover:bg-gray-50 disabled:opacity-30 disabled:hover:bg-transparent"
            >‹</button>
            <span className="text-sm text-[#3c3c3b] font-medium min-w-[150px] sm:min-w-[180px] text-center">{rangoLabel}</span>
            <button
              onClick={() => setVentanaInicio(Math.min(inicioMax, inicio + 1))}
              disabled={!puedeAvanzar}
              className="w-7 h-7 flex items-center justify-center rounded border border-gray-200 text-gray-500 hover:bg-gray-50 disabled:opacity-30 disabled:hover:bg-transparent"
            >›</button>
          </div>
        )}
      </div>

      {datos.length === 0 ? (
        <div className="bg-white rounded-lg border border-gray-200 p-8 text-center text-sm text-gray-400">
          Todavía no hay ventas registradas en el sistema para armar los reportes.
        </div>
      ) : (
        <>
          <p className="text-xs text-gray-400">
            El costo de mercadería de las ventas anteriores al 30/07/2026 es una aproximación (costo del artículo
            al momento del backfill, no el costo real de esa fecha). Desde el 30/07 el costo por venta es exacto.
          </p>

          {/* Tarjetas: una por gráfico. Al tocarla se muestra/oculta su gráfico más abajo. */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {GRAFICOS.map(g => {
              const activo = abiertos.includes(g.id)
              const Icono = g.icono
              return (
                <button
                  key={g.id}
                  type="button"
                  onClick={() => alternarGrafico(g.id)}
                  aria-pressed={activo}
                  className={`text-left rounded-lg border p-3 sm:p-4 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#00a19a] ${
                    activo ? 'border-[#00a19a] bg-[#00a19a]/5' : 'border-gray-200 bg-white hover:border-gray-300'
                  }`}
                >
                  <span className="flex items-center gap-2">
                    <Icono className={`w-4 h-4 ${activo ? 'text-[#00a19a]' : 'text-gray-400'}`} />
                    <span className="text-sm font-semibold text-[#3c3c3b]">{g.titulo}</span>
                  </span>
                  <span className="block text-xs text-gray-500 mt-1">{g.descripcion}</span>
                </button>
              )
            })}
          </div>

          {abiertos.length === 0 && (
            <div className="bg-white rounded-lg border border-gray-200 p-6 text-center text-sm text-gray-400">
              Elegí una o más tarjetas para ver los gráficos.
            </div>
          )}

          {/* Gráficos abiertos: columna flex; `order` pone arriba el último elegido. */}
          <div className="flex flex-col gap-6">
          {/* Utilidad mensual */}
          {abiertos.includes('utilidad') && (
          <div style={{ order: abiertos.indexOf('utilidad') }} className="bg-white rounded-lg border border-gray-200 p-3 sm:p-4">
            <h2 className="text-sm font-semibold text-gray-500 uppercase tracking-wide mb-4 flex items-center gap-2">
              <Percent className="w-4 h-4 text-gray-400" />
              Utilidad mensual
            </h2>
            <ResponsiveContainer width="100%" height={altoGrafico}>
              <BarChart
                data={datosFiltrados}
                margin={margenGrafico}
                barGap={esMovil ? 2 : 4}
                barCategoryGap={esMovil ? '15%' : '10%'}
              >
                <CartesianGrid strokeDasharray="3 3" stroke="#f0f0f0" />
                <XAxis
                  dataKey={esMovil ? 'labelCorto' : 'label'}
                  tick={{ fontSize: esMovil ? 10 : 11 }}
                  interval={0}
                  angle={esMovil ? 0 : -35}
                  textAnchor={esMovil ? 'middle' : 'end'}
                  height={esMovil ? 28 : 60}
                />
                <YAxis tickFormatter={fmtEje} tick={{ fontSize: esMovil ? 10 : 11 }} width={esMovil ? 40 : 60} />
                <Tooltip formatter={(value: any) => fmt(Number(value ?? 0))} />
                <Legend
                  content={() => (
                    <div className="flex items-center justify-center flex-wrap gap-x-4 gap-y-1 text-xs text-[#3c3c3b] mt-2">
                      <span className="flex items-center gap-1.5">
                        <span className="w-3 h-3 rounded-sm inline-block" style={{ background: '#00a19a' }} />
                        Utilidad Bruta
                      </span>
                      <span className="flex items-center gap-1.5">
                        <span className="w-3 h-3 rounded-sm inline-block" style={{ background: '#DC2626' }} />
                        Gastos fijos
                      </span>
                      <span className="flex items-center gap-1.5">
                        <span className="w-3 h-3 rounded-sm inline-block" style={{ background: '#3c3c3b' }} />
                        Utilidad Neta
                      </span>
                    </div>
                  )}
                />
                {/* En celular las etiquetas de las 3 barras se pisan: se omiten y los
                    valores exactos van en la tabla de abajo. */}
                <Bar dataKey="utilidadBruta" name="Utilidad Bruta" fill="#00a19a" radius={[4, 4, 0, 0]}>
                  {!esMovil && <LabelList dataKey="utilidadBruta" position="top" formatter={fmtEtiqueta} style={{ fontSize: 10, fill: '#3c3c3b' }} />}
                </Bar>
                <Bar dataKey="costosFijos" name="Gastos fijos" fill="#DC2626" radius={[4, 4, 0, 0]}>
                  {!esMovil && <LabelList dataKey="costosFijos" position="top" formatter={fmtEtiqueta} style={{ fontSize: 10, fill: '#3c3c3b' }} />}
                </Bar>
                <Bar dataKey="utilidadNeta" name="Utilidad Neta" fill="#3c3c3b" radius={[4, 4, 0, 0]}>
                  {!esMovil && <LabelList dataKey="utilidadNeta" position="top" formatter={fmtEtiqueta} style={{ fontSize: 10, fill: '#3c3c3b' }} />}
                </Bar>
              </BarChart>
            </ResponsiveContainer>

            {/* Tabla de valores — solo celular, solo meses con datos */}
            {esMovil && (
              <div className="mt-3 overflow-x-auto">
                <table className="w-full text-xs text-[#3c3c3b]">
                  <thead>
                    <tr className="text-gray-500 border-b border-gray-200">
                      <th className="text-left font-medium py-1.5 pr-2">Mes</th>
                      <th className="text-right font-medium py-1.5 px-1">Bruta</th>
                      <th className="text-right font-medium py-1.5 px-1">Gastos</th>
                      <th className="text-right font-medium py-1.5 pl-1">Neta</th>
                    </tr>
                  </thead>
                  <tbody>
                    {datosFiltrados
                      .filter(d => d.ventas > 0 || d.costosFijos > 0)
                      .map(d => (
                        <tr key={d.mes} className="border-b border-gray-100 last:border-0">
                          <td className="py-1.5 pr-2 whitespace-nowrap">{d.labelCorto}</td>
                          <td className="text-right py-1.5 px-1 tabular-nums">{fmt(d.utilidadBruta)}</td>
                          <td className="text-right py-1.5 px-1 tabular-nums">{fmt(d.costosFijos)}</td>
                          <td className={`text-right py-1.5 pl-1 tabular-nums font-medium ${d.utilidadNeta < 0 ? 'text-red-600' : ''}`}>
                            {fmt(d.utilidadNeta)}
                          </td>
                        </tr>
                      ))}
                  </tbody>
                </table>
              </div>
            )}

            <p className="text-[11px] text-gray-400 mt-2">
              Bruta = Ventas − Costo de mercadería vendida (costo real grabado en cada venta). Gastos fijos = mismos
              movimientos que usa Punto de equilibrio (excluye Compras Mercadería y Retiro de caja). Neta = Bruta −
              Gastos fijos.
            </p>
          </div>
          )}

          {/* Ventas mensuales + Punto de equilibrio */}
          {abiertos.includes('ventas') && (
          <div style={{ order: abiertos.indexOf('ventas') }} className="bg-white rounded-lg border border-gray-200 p-3 sm:p-4">
            <h2 className="text-sm font-semibold text-gray-500 uppercase tracking-wide mb-4 flex items-center gap-2">
              <TrendingUp className="w-4 h-4 text-gray-400" />
              Ventas mensuales
            </h2>
            <ResponsiveContainer width="100%" height={altoGrafico}>
              <ComposedChart data={datosFiltrados} margin={margenGrafico}>
                <CartesianGrid strokeDasharray="3 3" stroke="#f0f0f0" />
                <XAxis
                  dataKey={esMovil ? 'labelCorto' : 'label'}
                  tick={{ fontSize: esMovil ? 10 : 11 }}
                  interval={0}
                  angle={esMovil ? 0 : -35}
                  textAnchor={esMovil ? 'middle' : 'end'}
                  height={esMovil ? 28 : 60}
                />
                <YAxis tickFormatter={fmtEje} tick={{ fontSize: esMovil ? 10 : 11 }} width={esMovil ? 40 : 60} />
                <Tooltip
                  content={({ active, payload, label }: any) => {
                    if (!active || !payload || payload.length === 0) return null
                    const d = payload[0].payload as MesData
                    return (
                      <div className="bg-white border border-gray-200 rounded shadow-sm px-3 py-2 text-xs text-[#3c3c3b]">
                        <p className="font-semibold mb-1">{label}</p>
                        <p><span style={{ color: COLOR_T1 }}>■</span> Del 1 al 10: {fmt(d.ventasT1)}</p>
                        <p><span style={{ color: COLOR_T2 }}>■</span> Del 11 al 20: {fmt(d.ventasT2)}</p>
                        <p><span style={{ color: COLOR_T3 }}>■</span> Del 21 al fin de mes: {fmt(d.ventasT3)}</p>
                        <p className="font-semibold mt-1 pt-1 border-t border-gray-100">Total: {fmt(d.ventas)}</p>
                        {d.objetivoPE !== null && (
                          <p style={{ color: '#D97706' }}>Punto de equilibrio: {fmt(d.objetivoPE)}</p>
                        )}
                      </div>
                    )
                  }}
                />
                <Legend
                  content={() => (
                    <div className="flex items-center justify-center flex-wrap gap-x-4 gap-y-1 text-xs text-[#3c3c3b] mt-2">
                      <span className="flex items-center gap-1.5">
                        <span className="w-3 h-3 rounded-sm inline-block" style={{ background: COLOR_T1 }} />
                        Del 1 al 10
                      </span>
                      <span className="flex items-center gap-1.5">
                        <span className="w-3 h-3 rounded-sm inline-block" style={{ background: COLOR_T2 }} />
                        Del 11 al 20
                      </span>
                      <span className="flex items-center gap-1.5">
                        <span className="w-3 h-3 rounded-sm inline-block" style={{ background: COLOR_T3 }} />
                        Del 21 al fin de mes
                      </span>
                      <span className="flex items-center gap-1.5">
                        <span className="w-4 border-t-2 border-dashed inline-block" style={{ borderColor: '#D97706' }} />
                        <span style={{ color: '#D97706' }}>Punto de equilibrio</span>
                      </span>
                    </div>
                  )}
                />
                {/* Una sola columna por mes, apilada en 3 tramos. La etiqueta con el
                    total del mes va sobre el último tramo (el de más arriba). */}
                <Bar dataKey="ventasT1" name="Del 1 al 10" stackId="ventas" fill={COLOR_T1} />
                <Bar dataKey="ventasT2" name="Del 11 al 20" stackId="ventas" fill={COLOR_T2} />
                <Bar dataKey="ventasT3" name="Del 21 al fin de mes" stackId="ventas" fill={COLOR_T3} radius={[4, 4, 0, 0]}>
                  <LabelList
                    dataKey="ventas"
                    position="top"
                    formatter={esMovil ? fmtEje : fmtEtiqueta}
                    style={{ fontSize: esMovil ? 9 : 10, fill: '#3c3c3b' }}
                  />
                </Bar>
                <Line
                  type="monotone" dataKey="objetivoPE" name="Punto de equilibrio"
                  stroke="#D97706" strokeWidth={2} strokeDasharray="5 4" dot={{ r: esMovil ? 2 : 3 }} connectNulls
                />
              </ComposedChart>
            </ResponsiveContainer>
            <p className="text-[11px] text-gray-400 mt-2">
              Cada columna es el total del mes, dividido por tramos según el día de la venta. El Punto de equilibrio se calcula mes a mes con los gastos fijos y el margen reales de ese mismo mes
              (misma lógica que el Dashboard). Los meses sin margen positivo no muestran línea.
            </p>
          </div>
          )}

          {/* Compras mensuales por proveedor */}
          {abiertos.includes('compras') && (
          <div style={{ order: abiertos.indexOf('compras') }} className="bg-white rounded-lg border border-gray-200 p-3 sm:p-4">
            <h2 className="text-sm font-semibold text-gray-500 uppercase tracking-wide mb-4 flex items-center gap-2">
              <ShoppingCart className="w-4 h-4 text-gray-400" />
              Compras mensuales por proveedor
            </h2>
            {proveedoresCompras.length === 0 ? (
              <p className="text-sm text-gray-400 py-6 text-center">Todavía no hay órdenes de compra confirmadas.</p>
            ) : (
              <>
                <ResponsiveContainer width="100%" height={altoGrafico}>
                  <BarChart
                    data={datosCompras}
                    margin={margenGrafico}
                    barGap={esMovil ? 1 : 2}
                    barCategoryGap={esMovil ? '12%' : '10%'}
                  >
                    <CartesianGrid strokeDasharray="3 3" stroke="#f0f0f0" />
                    <XAxis
                      dataKey={esMovil ? 'labelCorto' : 'label'}
                      tick={{ fontSize: esMovil ? 10 : 11 }}
                      interval={0}
                      angle={esMovil ? 0 : -35}
                      textAnchor={esMovil ? 'middle' : 'end'}
                      height={esMovil ? 28 : 60}
                    />
                    <YAxis tickFormatter={fmtEje} tick={{ fontSize: esMovil ? 10 : 11 }} width={esMovil ? 40 : 60} />
                    <Tooltip
                      content={({ active, payload, label }: any) => {
                        if (!active || !payload || payload.length === 0) return null
                        const fila = payload[0].payload as FilaCompras
                        const lineas = [...payload]
                          .filter((p: any) => Number(p.value) > 0)
                          .sort((a: any, b: any) => Number(b.value) - Number(a.value))
                        return (
                          <div className="bg-white border border-gray-200 rounded shadow-sm px-3 py-2 text-xs text-[#3c3c3b]">
                            <p className="font-semibold mb-1">{label}</p>
                            {lineas.length === 0 && <p className="text-gray-400">Sin compras</p>}
                            {lineas.map((p: any) => (
                              <p key={p.dataKey}><span style={{ color: p.fill }}>■</span> {p.name}: {fmt(Number(p.value))}</p>
                            ))}
                            {lineas.length > 0 && (
                              <p className="font-semibold mt-1 pt-1 border-t border-gray-100">Total: {fmt(fila.totalMes)}</p>
                            )}
                          </div>
                        )
                      }}
                    />
                    <Legend
                      content={() => (
                        <div className="flex items-center justify-center flex-wrap gap-x-4 gap-y-1 text-xs text-[#3c3c3b] mt-2">
                          {totalVentanaPorProveedor.map(p => (
                            <span key={p.key} className="flex items-center gap-1.5">
                              <span className="w-3 h-3 rounded-sm inline-block" style={{ background: p.color }} />
                              {p.nombre}
                              <span className="text-gray-400">({fmt(p.total)})</span>
                            </span>
                          ))}
                        </div>
                      )}
                    />
                    {/* Una columna por proveedor dentro de cada mes. Sin etiquetas sobre las
                        columnas (se pisarían): los montos exactos están en el tooltip y el
                        total de cada proveedor en la leyenda. */}
                    {proveedoresCompras.map(p => (
                      <Bar key={p.key} dataKey={p.key} name={p.nombre} fill={p.color} radius={[3, 3, 0, 0]} />
                    ))}
                  </BarChart>
                </ResponsiveContainer>
                <p className="text-[11px] text-gray-400 mt-2">
                  Suma el total de cada orden de compra Confirmada (incluye el flete), en el mes de la fecha de la orden.
                  Los borradores no cuentan. Entre paréntesis, lo comprado a cada proveedor en los meses que muestra el
                  gráfico. No tiene por qué coincidir con el costo de mercadería de Utilidad mensual, que sale de lo vendido.
                </p>
              </>
            )}
          </div>
          )}

          {/* Ganancia real por medio de pago */}
          {abiertos.includes('ganancia') && (
          <div style={{ order: abiertos.indexOf('ganancia') }} className="bg-white rounded-lg border border-gray-200 p-3 sm:p-4">
            <h2 className="text-sm font-semibold text-gray-500 uppercase tracking-wide mb-4 flex items-center gap-2">
              <Wallet className="w-4 h-4 text-gray-400" />
              Ganancia real por medio de pago
            </h2>
            {mediosGrafico.length === 0 ? (
              <p className="text-sm text-gray-400 py-6 text-center">Todavía no hay ventas con pagos registrados.</p>
            ) : (
              <>
                <ResponsiveContainer width="100%" height={altoGrafico}>
                  <BarChart
                    data={datosGanancia}
                    margin={margenGrafico}
                    barGap={esMovil ? 1 : 2}
                    barCategoryGap={esMovil ? '12%' : '10%'}
                  >
                    <CartesianGrid strokeDasharray="3 3" stroke="#f0f0f0" />
                    <XAxis
                      dataKey={esMovil ? 'labelCorto' : 'label'}
                      tick={{ fontSize: esMovil ? 10 : 11 }}
                      interval={0}
                      angle={esMovil ? 0 : -35}
                      textAnchor={esMovil ? 'middle' : 'end'}
                      height={esMovil ? 28 : 60}
                    />
                    <YAxis tickFormatter={fmtEje} tick={{ fontSize: esMovil ? 10 : 11 }} width={esMovil ? 40 : 60} />
                    <Tooltip
                      content={({ active, payload, label }: any) => {
                        if (!active || !payload || payload.length === 0) return null
                        const mes = (payload[0].payload as FilaSerie).mes
                        const lineas = mediosGrafico
                          .map(m => ({ m, x: medioMes[mes]?.[m.id] }))
                          .filter(l => l.x && l.x.ventas !== 0)
                        let tVentas = 0, tCosto = 0, tComision = 0
                        lineas.forEach(l => { tVentas += l.x!.ventas; tCosto += l.x!.costo; tComision += l.x!.comision })
                        return (
                          <div className="bg-white border border-gray-200 rounded shadow-sm px-3 py-2 text-xs text-[#3c3c3b]">
                            <p className="font-semibold mb-1">{label}</p>
                            {lineas.length === 0 && <p className="text-gray-400">Sin ventas</p>}
                            {lineas.map(({ m, x }) => (
                              <div key={m.key} className="mb-1">
                                <p><span style={{ color: m.color }}>■</span> <span className="font-medium">{m.nombre}</span>: {fmt(x!.ventas - x!.costo - x!.comision)}</p>
                                <p className="text-gray-400 pl-4">
                                  Vendido {fmt(x!.ventas)} · costo {fmt(x!.costo)}{x!.comision > 0 ? ` · comisión ${fmt(x!.comision)}` : ''}
                                </p>
                              </div>
                            ))}
                            {lineas.length > 0 && (
                              <p className="font-semibold mt-1 pt-1 border-t border-gray-100">
                                Ganancia real: {fmt(tVentas - tCosto - tComision)} (comisiones {fmt(tComision)})
                              </p>
                            )}
                          </div>
                        )
                      }}
                    />
                    <Legend
                      content={() => (
                        <div className="flex items-center justify-center flex-wrap gap-x-4 gap-y-1 text-xs text-[#3c3c3b] mt-2">
                          {resumenMedios.map(m => (
                            <span key={m.key} className="flex items-center gap-1.5">
                              <span className="w-3 h-3 rounded-sm inline-block" style={{ background: m.color }} />
                              {m.nombre}
                              <span className="text-gray-400">({fmt(m.ganancia)})</span>
                            </span>
                          ))}
                        </div>
                      )}
                    />
                    {mediosGrafico.map(m => (
                      <Bar key={m.key} dataKey={m.key} name={m.nombre} fill={m.color} radius={[3, 3, 0, 0]} />
                    ))}
                  </BarChart>
                </ResponsiveContainer>
                <p className="text-xs text-[#3c3c3b] mt-2">
                  Comisiones de Mercado Pago estimadas en estos meses:{' '}
                  <span className="font-semibold">{fmt(resumenMedios.reduce((a, m) => a + m.comision, 0))}</span>
                  {' '}({fmtPct(
                    resumenMedios.reduce((a, m) => a + m.ventas, 0) > 0
                      ? (resumenMedios.reduce((a, m) => a + m.comision, 0) / resumenMedios.reduce((a, m) => a + m.ventas, 0)) * 100
                      : 0
                  )} de lo cobrado).
                </p>
                <p className="text-[11px] text-gray-400 mt-1">
                  Ganancia real = lo cobrado con cada medio − costo de la mercadería (repartido según lo que se pagó con
                  cada medio) − comisión estimada. Comisiones usadas (promedio sep-nov 2026 del informe de Mercado Pago):
                  Débito {COMISION_POR_MEDIO[2]}%, Crédito {COMISION_POR_MEDIO[3]}% (promedio: el sistema no guarda las
                  cuotas), QR {COMISION_POR_MEDIO[5]}%. Efectivo, Transferencia y Cuenta Corriente sin comisión. Entre
                  paréntesis, la ganancia real de cada medio en los meses que muestra el gráfico.
                </p>
              </>
            )}
          </div>
          )}

          {/* Margen por rubro */}
          {abiertos.includes('margen') && (
          <div style={{ order: abiertos.indexOf('margen') }} className="bg-white rounded-lg border border-gray-200 p-3 sm:p-4">
            <h2 className="text-sm font-semibold text-gray-500 uppercase tracking-wide mb-4 flex items-center gap-2">
              <Layers className="w-4 h-4 text-gray-400" />
              Margen por rubro
            </h2>
            {rubrosTop.length === 0 ? (
              <p className="text-sm text-gray-400 py-6 text-center">No hay ventas en los meses que muestra el gráfico.</p>
            ) : (
              <>
                <ResponsiveContainer width="100%" height={altoGrafico}>
                  <LineChart data={datosRubros} margin={margenGrafico}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#f0f0f0" />
                    <XAxis
                      dataKey={esMovil ? 'labelCorto' : 'label'}
                      tick={{ fontSize: esMovil ? 10 : 11 }}
                      interval={0}
                      angle={esMovil ? 0 : -35}
                      textAnchor={esMovil ? 'middle' : 'end'}
                      height={esMovil ? 28 : 60}
                    />
                    <YAxis
                      tickFormatter={(v: any) => `${Math.round(Number(v))}%`}
                      tick={{ fontSize: esMovil ? 10 : 11 }}
                      width={esMovil ? 40 : 60}
                      domain={['auto', 'auto']}
                    />
                    <ReferenceLine
                      y={PISO_MARGEN_CUOTAS}
                      stroke="#DC2626"
                      strokeDasharray="5 4"
                      label={{ value: `Piso 2 cuotas ${PISO_MARGEN_CUOTAS}%`, position: 'insideBottomRight', fontSize: 10, fill: '#DC2626' }}
                    />
                    <Tooltip
                      content={({ active, payload, label }: any) => {
                        if (!active || !payload || payload.length === 0) return null
                        const mes = (payload[0].payload as FilaSerie).mes
                        const lineas = rubrosTop
                          .map(r => ({ r, x: rubroMes[mes]?.[r.key] }))
                          .filter(l => l.x && l.x.ventas > 0)
                          .sort((a, b) => (b.x!.ventas - b.x!.costo) / b.x!.ventas - (a.x!.ventas - a.x!.costo) / a.x!.ventas)
                        return (
                          <div className="bg-white border border-gray-200 rounded shadow-sm px-3 py-2 text-xs text-[#3c3c3b]">
                            <p className="font-semibold mb-1">{label}</p>
                            {lineas.length === 0 && <p className="text-gray-400">Sin ventas</p>}
                            {lineas.map(({ r, x }) => (
                              <p key={r.key}>
                                <span style={{ color: r.color }}>■</span> {r.nombre}: <span className="font-medium">{fmtPct(((x!.ventas - x!.costo) / x!.ventas) * 100)}</span>
                                <span className="text-gray-400"> · vendido {fmt(x!.ventas)}</span>
                              </p>
                            ))}
                          </div>
                        )
                      }}
                    />
                    <Legend
                      content={() => (
                        <div className="flex items-center justify-center flex-wrap gap-x-4 gap-y-1 text-xs text-[#3c3c3b] mt-2">
                          {rubrosTop.map(r => (
                            <span key={r.key} className="flex items-center gap-1.5">
                              <span className="w-3 h-3 rounded-sm inline-block" style={{ background: r.color }} />
                              {r.nombre}
                              <span className="text-gray-400">({fmtPct(r.margen)})</span>
                            </span>
                          ))}
                          <span className="flex items-center gap-1.5">
                            <span className="w-4 border-t-2 border-dashed inline-block" style={{ borderColor: '#DC2626' }} />
                            <span style={{ color: '#DC2626' }}>Piso para 2 cuotas sin interés</span>
                          </span>
                        </div>
                      )}
                    />
                    {rubrosTop.map(r => (
                      <Line
                        key={r.key}
                        type="monotone"
                        dataKey={r.key}
                        name={r.nombre}
                        stroke={r.color}
                        strokeWidth={2}
                        dot={{ r: esMovil ? 2 : 3 }}
                        connectNulls
                      />
                    ))}
                  </LineChart>
                </ResponsiveContainer>
                <p className="text-[11px] text-gray-400 mt-2">
                  Margen = (vendido − costo) ÷ vendido, con el costo real grabado en cada venta y el descuento general ya
                  aplicado. Se muestran los {MAX_RUBROS} rubros que más vendieron en estos meses (el envío no cuenta). Entre
                  paréntesis, el margen de cada rubro en el período. Por debajo de la línea roja, una venta en 2 cuotas sin
                  interés ({PISO_MARGEN_CUOTAS}% de costo en Mercado Pago) deja pérdida.
                </p>
              </>
            )}
          </div>
          )}

          {/* Evolución del costo */}
          {abiertos.includes('costos') && (
          <div style={{ order: abiertos.indexOf('costos') }} className="bg-white rounded-lg border border-gray-200 p-3 sm:p-4">
            <h2 className="text-sm font-semibold text-gray-500 uppercase tracking-wide mb-4 flex items-center gap-2">
              <Tag className="w-4 h-4 text-gray-400" />
              Evolución del costo
            </h2>
            {articulosCompra.length === 0 ? (
              <p className="text-sm text-gray-400 py-6 text-center">Todavía no hay compras confirmadas.</p>
            ) : (
              <>
                <div className="flex flex-wrap items-center gap-2 mb-3">
                  {productosCosto.map(p => (
                    <span
                      key={p.id}
                      className="inline-flex items-center gap-1.5 text-xs border border-gray-200 rounded-full pl-2 pr-1 py-0.5 text-[#3c3c3b]"
                    >
                      <span className="w-2.5 h-2.5 rounded-full inline-block" style={{ background: p.color }} />
                      {p.nombre}
                      <button
                        type="button"
                        onClick={() => quitarProductoCosto(p.id)}
                        aria-label={`Quitar ${p.nombre}`}
                        className="w-5 h-5 flex items-center justify-center rounded-full text-gray-400 hover:text-red-500 hover:bg-gray-100"
                      >
                        ✕
                      </button>
                    </span>
                  ))}
                  {seleccionCosto.length < MAX_ARTICULOS_COSTO && (
                    <select
                      value=""
                      onChange={e => agregarProductoCosto(Number(e.target.value))}
                      className="text-xs border border-gray-300 rounded px-2 py-1 text-[#3c3c3b] max-w-[260px] focus:outline-none focus:ring-2 focus:ring-[#00a19a]"
                    >
                      <option value="">+ Agregar producto…</option>
                      {[...articulosCompra]
                        .filter(a => !seleccionCosto.includes(a.id))
                        .sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'))
                        .map(a => <option key={a.id} value={a.id}>{a.nombre}</option>)}
                    </select>
                  )}
                  <span className="text-[11px] text-gray-400">Hasta {MAX_ARTICULOS_COSTO} productos</span>
                </div>
                {seleccionCosto.length === 0 ? (
                  <p className="text-sm text-gray-400 py-6 text-center">Elegí uno o más productos para ver cómo cambió su costo.</p>
                ) : (
                  <>
                    <ResponsiveContainer width="100%" height={altoGrafico}>
                      <LineChart data={datosCostos} margin={margenGrafico}>
                        <CartesianGrid strokeDasharray="3 3" stroke="#f0f0f0" />
                        <XAxis
                          dataKey={esMovil ? 'labelCorto' : 'label'}
                          tick={{ fontSize: esMovil ? 10 : 11 }}
                          interval={0}
                          angle={esMovil ? 0 : -35}
                          textAnchor={esMovil ? 'middle' : 'end'}
                          height={esMovil ? 28 : 60}
                        />
                        <YAxis tickFormatter={fmtEje} tick={{ fontSize: esMovil ? 10 : 11 }} width={esMovil ? 40 : 60} />
                        <Tooltip
                          content={({ active, payload, label }: any) => {
                            if (!active || !payload || payload.length === 0) return null
                            const mes = (payload[0].payload as FilaSerie).mes
                            const lineas = productosCosto.filter(p => costosPorArticulo[p.id]?.[mes] !== undefined)
                            return (
                              <div className="bg-white border border-gray-200 rounded shadow-sm px-3 py-2 text-xs text-[#3c3c3b]">
                                <p className="font-semibold mb-1">{label}</p>
                                {lineas.length === 0 && <p className="text-gray-400">Sin compras de estos productos</p>}
                                {lineas.map(p => (
                                  <p key={p.id}><span style={{ color: p.color }}>■</span> {p.nombre}: {fmt(costosPorArticulo[p.id][mes])}</p>
                                ))}
                              </div>
                            )
                          }}
                        />
                        <Legend
                          content={() => (
                            <div className="flex items-center justify-center flex-wrap gap-x-4 gap-y-1 text-xs text-[#3c3c3b] mt-2">
                              {productosCosto.map(p => (
                                <span key={p.id} className="flex items-center gap-1.5">
                                  <span className="w-3 h-3 rounded-sm inline-block" style={{ background: p.color }} />
                                  {p.nombre}
                                  <span className="text-gray-400">
                                    (último {fmt(p.ultimo)}{p.variacion !== null ? ` · ${p.variacion > 0 ? '+' : ''}${fmtPct(p.variacion)} desde la 1.ª compra` : ''})
                                  </span>
                                </span>
                              ))}
                            </div>
                          )}
                        />
                        {productosCosto.map(p => (
                          <Line
                            key={p.key}
                            type="monotone"
                            dataKey={p.key}
                            name={p.nombre}
                            stroke={p.color}
                            strokeWidth={2}
                            dot={{ r: esMovil ? 2 : 3 }}
                            connectNulls
                          />
                        ))}
                      </LineChart>
                    </ResponsiveContainer>
                    <p className="text-[11px] text-gray-400 mt-2">
                      Costo unitario real de cada compra confirmada (incluye el flete repartido), promediado por mes según la
                      cantidad comprada. Los meses sin compra de un producto no tienen punto: la línea une las compras. Por
                      defecto se muestran los 5 productos a los que más plata destinaste; podés cambiarlos. Las compras de
                      julio (OC 1 a 12) se llevan a costo con IVA (×1,21) porque se cargaron sin IVA. La variación entre
                      paréntesis es de la primera a la última compra.
                    </p>
                  </>
                )}
              </>
            )}
          </div>
          )}
          </div>
        </>
      )}
    </div>
  )
}

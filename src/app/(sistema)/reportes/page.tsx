'use client'

import { useEffect, useMemo, useState } from 'react'
import { createClient } from '@/lib/supabase/client'
import {
  BarChart, Bar, ComposedChart, LineChart, Line, XAxis, YAxis, CartesianGrid,
  Tooltip, Legend, ResponsiveContainer, LabelList, ReferenceLine, Cell,
} from 'recharts'
import { TrendingUp, Percent, Calendar, ShoppingCart, Wallet, Layers, Tag, BarChart3, Store, CalendarDays, Receipt, Activity, ChevronLeft, ChevronRight, Archive, History, Boxes, Banknote } from 'lucide-react'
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

// Histórico: barras anteriores al sistema (Excel de caja + Cover) en gris; las del sistema en el verde de marca.
const COLOR_HISTORICO = '#6B7280'
const COLOR_SISTEMA = '#00a19a'

// Una fila de la tabla `historico_ventas_mensual` (ventas de Cover, ya agregadas por mes).
interface MesHistorico {
  mes: string      // 'YYYY-MM'
  tickets: number
  unidades: number
  ventas: number
  nota?: string
}

// Notas de la tabla que se muestran en los gráficos: meses parciales y meses anteriores a la apertura del local.
function notaVisible(nota?: string) {
  return nota && /^(Mes parcial|Antes de abrir)/.test(nota) ? nota : undefined
}
function esMesParcial(nota?: string) {
  return !!nota && nota.startsWith('Mes parcial')
}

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
interface DetalleCanal { ventas: number; cant: number }
interface CanalMes { local: DetalleCanal; web: DetalleCanal }
// Celda del gráfico por día de la semana: clave `<día 0-6 (0 = lunes)>-<turno>`.
type Turno = 'manana' | 'tarde' | 'web' | 'otro'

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

// Categorías dibujadas en Ventas por rubro/marca (las de mayor venta; el resto va a "Otros").
const MAX_CATEGORIAS = 8
const COLOR_OTROS = '#9CA3AF'
const COLOR_LOCAL = '#00a19a'
const COLOR_WEB = '#2563EB'
const NOMBRES_DIA = ['Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado', 'Domingo']
// Turnos del gráfico por día de la semana (mismos colores y nombres que el Dashboard).
const TURNOS: { id: Turno; nombre: string; color: string }[] = [
  { id: 'manana', nombre: 'Turno mañana', color: '#7fd4cf' },
  { id: 'tarde', nombre: 'Turno tarde', color: '#00a19a' },
  { id: 'web', nombre: 'Web', color: '#00615d' },
  { id: 'otro', nombre: 'Otro turno', color: COLOR_OTROS },
]

// Un color por proveedor (de mayor a menor compra); si hubiera más de 8 se repiten.
const COLORES_PROVEEDOR = ['#00a19a', '#3c3c3b', '#D97706', '#2563EB', '#7C3AED', '#DB2777', '#65A30D', '#0891B2']

// Tarjetas de la pantalla: una por gráfico. Para sumar un gráfico nuevo: agregar
// una tarjeta acá y envolver su bloque en `abiertos.includes('<id>') && (...)`.
const GRAFICOS = [
  // Ventas
  { id: 'ventas', titulo: 'Ventas mensuales', descripcion: 'Ventas por tramo del mes y punto de equilibrio.', icono: TrendingUp },
  { id: 'categorias', titulo: 'Ventas por rubro o marca', descripcion: 'Qué categorías crecen y cuáles caen, apiladas mes a mes.', icono: BarChart3 },
  { id: 'diario', titulo: 'Ventas por día del mes', descripcion: 'Ventas de cada día del mes y acumulado del año por día del mes.', icono: Activity },
  { id: 'semana', titulo: 'Ventas por día y turno', descripcion: 'Promedio vendido cada día de la semana, por turno.', icono: CalendarDays },
  { id: 'ticket', titulo: 'Ticket promedio', descripcion: 'Cantidad de ventas y ticket promedio por mes.', icono: Receipt },
  { id: 'canal', titulo: 'Local contra tienda web', descripcion: 'Cuánto aporta cada canal por mes y si la web despega.', icono: Store },
  // Compras
  { id: 'compras', titulo: 'Compras por proveedor', descripcion: 'Lo comprado a cada proveedor, mes a mes.', icono: ShoppingCart },
  { id: 'compras_rubro', titulo: 'Compras por rubro o marca', descripcion: 'En qué rubros y marcas se va la plata de las compras, mes a mes.', icono: Boxes },
  { id: 'costos', titulo: 'Evolución del costo', descripcion: 'Cómo cambió lo que pagás por tus productos en cada compra.', icono: Tag },
  // Rentabilidad
  { id: 'utilidad', titulo: 'Utilidad mensual', descripcion: 'Utilidad bruta, gastos fijos y utilidad neta mes a mes.', icono: Percent },
  { id: 'margen', titulo: 'Margen por rubro', descripcion: 'Utilidad bruta en % por rubro, mes a mes.', icono: Layers },
  { id: 'ganancia', titulo: 'Ganancia por medio de pago', descripcion: 'Lo que te queda de cada medio de pago, descontados costo y comisiones.', icono: Wallet },
  // Histórico
  { id: 'hist_cover', titulo: 'Histórico previo', descripcion: 'Ventas mes a mes antes del sistema (Excel de caja y Cover, mar 2024 – jun 2026).', icono: Archive },
  { id: 'hist_total', titulo: 'Histórico + sistema', descripcion: 'Ventas mes a mes del histórico previo y del sistema, en una sola serie.', icono: History },
  { id: 'hist_anios', titulo: 'Año contra año', descripcion: 'Cada mes del año con una barra por año, para ver la evolución mes a mes entre años.', icono: Calendar },
  { id: 'sueldos', titulo: 'Sueldos', descripcion: 'Sueldos pagados mes a mes.', icono: Banknote },
]

// Una fila de la tabla `sueldos`: `recibo` + `aparte` = lo pagado en el mes.
interface FilaSueldo {
  mes: string      // 'Abr 25' / 'Aguin. Jun 25'
  recibo: number
  aparte: number
  total: number
}
// Para volver a mostrar la tarjeta "Sueldos", cambiar a true.
const MOSTRAR_SUELDOS: boolean = false
const COLOR_RECIBO = '#00807a'
const COLOR_APARTE = '#c55a11'
const fmtSueldo = (n: number) =>
  '$ ' + n.toLocaleString('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

// Filas de tarjetas, por tema. Un gráfico nuevo tiene que figurar en una de estas filas.
const GRUPOS_GRAFICOS: { nombre: string; ids: string[] }[] = [
  { nombre: 'Rentabilidad', ids: ['utilidad', 'margen', 'ganancia'] },
  { nombre: 'Compras', ids: ['compras', 'compras_rubro', 'costos'] },
  { nombre: 'Ventas', ids: ['ventas', 'categorias', 'diario', 'semana', 'ticket', 'canal'] },
  { nombre: 'Histórico', ids: ['hist_cover', 'hist_total', 'hist_anios', 'sueldos'] },
]

const NOMBRES_MES = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic']

// Colores de las barras por año en "Año contra año": del más viejo (claro) al más nuevo (verde fuerte).
const COLORES_ANIO = ['#b9bfc9', '#6B7280', '#00a19a', '#00615d', '#D97706']

// 'YYYY-MM' -> 'Nov 2024' / 'Nov 24'
function etiquetaMes(mes: string) {
  const [y, m] = mes.split('-').map(Number)
  return `${NOMBRES_MES[m - 1]} ${y}`
}
function etiquetaMesCorto(mes: string) {
  const [y, m] = mes.split('-').map(Number)
  return `${NOMBRES_MES[m - 1]} ${String(y).slice(2)}`
}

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
  // Gráfico abierto: se ve uno solo a la vez (la lista queda con un único id).
  // Arranca con Utilidad mensual.
  const [abiertos, setAbiertos] = useState<string[]>(['utilidad'])
  // Compras: monto por mes ('YYYY-MM') y por proveedor ('p<id>'), y la lista de proveedores
  const [comprasPorMes, setComprasPorMes] = useState<Record<string, Record<string, number>>>({})
  const [proveedoresCompras, setProveedoresCompras] = useState<ProveedorCompras[]>([])
  // Compras por rubro y por marca: mes ('YYYY-MM') -> 'r<id>' / 'k<id>' -> monto (con el flete repartido)
  const [comprasRubroMes, setComprasRubroMes] = useState<Record<string, Record<string, number>>>({})
  const [comprasMarcaMes, setComprasMarcaMes] = useState<Record<string, Record<string, number>>>({})
  const [agrupacionCompras, setAgrupacionCompras] = useState<'rubro' | 'marca'>('rubro')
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
  // Ventas por rubro o marca: mes -> 'k<id>' -> ventas/costo (marcas); rubros ya están en rubroMes
  const [marcaMes, setMarcaMes] = useState<Record<string, Record<string, DetalleRubro>>>({})
  const [nombresMarca, setNombresMarca] = useState<Record<string, string>>({})
  const [agrupacion, setAgrupacion] = useState<'rubro' | 'marca'>('rubro')
  // Local contra web, por mes
  const [canalMes, setCanalMes] = useState<Record<string, CanalMes>>({})
  // Día de la semana x turno: mes -> '<día>-<turno>' -> ventas/cantidad; y días con ventas por mes y día
  const [semanaMes, setSemanaMes] = useState<Record<string, Record<string, DetalleCanal>>>({})
  const [diasConVentas, setDiasConVentas] = useState<Record<string, Record<number, number>>>({})
  // Primer día con ventas y hoy: para contar los días de calendario de cada día de la semana
  // Ventas por día del mes: mes -> '<día>-<turno>' -> monto; y mes elegido en el gráfico (null = el mes en curso)
  const [diaTurnoMes, setDiaTurnoMes] = useState<Record<string, Record<string, number>>>({})
  const [mesDiario, setMesDiario] = useState<string | null>(null)
  const [rangoVentas, setRangoVentas] = useState<{ desde: string; hasta: string } | null>(null)
  // Histórico de Cover (tabla independiente `historico_ventas_mensual`)
  const [historico, setHistorico] = useState<MesHistorico[]>([])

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

  // Sueldos: la tarjeta se muestra solo si el usuario puede leer la tabla (RLS).
  const [sueldos, setSueldos] = useState<FilaSueldo[]>([])
  useEffect(() => {
    if (!MOSTRAR_SUELDOS) return
    supabase
      .from('sueldos')
      .select('periodo, tipo, recibo, aparte')
      .order('periodo')
      .order('tipo', { ascending: false }) // sueldo antes que aguinaldo
      .then(({ data, error }) => {
        if (error) console.warn('No se pudo leer sueldos:', error)
        setSueldos((data || []).map((f: any) => {
          const mes = etiquetaMesCorto(String(f.periodo).slice(0, 7))
          const recibo = Number(f.recibo || 0)
          const aparte = Number(f.aparte || 0)
          return {
            mes: f.tipo === 'aguinaldo' ? `Aguin. ${mes}` : mes,
            recibo,
            aparte,
            total: recibo + aparte,
          }
        }))
      })
  }, [])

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
    setAbiertos([id])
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

      // Histórico de Cover: tabla independiente. Si falla, no se rompen los demás reportes.
      const { data: histRows, error: histError } = await supabase
        .from('historico_ventas_mensual')
        .select('mes, tickets, unidades, ventas, nota')
        .order('mes', { ascending: true })
      if (histError) {
        console.warn('No se pudo leer historico_ventas_mensual:', histError)
        setHistorico([])
      } else {
        setHistorico((histRows || []).map((h: any) => ({
          mes: String(h.mes).slice(0, 7),
          tickets: Number(h.tickets ?? 0),
          unidades: Number(h.unidades || 0),
          ventas: Number(h.ventas || 0),
          nota: h.nota ?? undefined,
        })))
      }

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
        supabase.from('articulos').select('id, nombre, rubro_id, marca_id').order('id').range(d, h))
      const { data: rubrosRows, error: rubrosError } = await supabase.from('rubros').select('id, nombre')
      if (rubrosError) throw rubrosError
      const { data: mediosRows, error: mediosError } = await supabase.from('medios_pago').select('id, nombre')
      if (mediosError) throw mediosError
      const { data: marcasRows, error: marcasError } = await supabase.from('marcas').select('id, nombre')
      if (marcasError) throw marcasError
      // Turno de cada caja (para separar mañana / tarde; las ventas sin caja son de la web)
      const cierresRows = await traerTodo((d, h) =>
        supabase.from('cierres_turno').select('id, turno_id').order('id').range(d, h))
      const turnoDeCierre = new Map<number, number>(cierresRows.map(c => [c.id, c.turno_id]))

      const rubroDeArticulo = new Map<number, number | null>(articulosRows.map(a => [a.id, a.rubro_id]))
      const marcaDeArticulo = new Map<number, number | null>(articulosRows.map(a => [a.id, a.marca_id]))
      const nombreArticulo = new Map<number, string>(articulosRows.map(a => [a.id, a.nombre]))
      const nombresMarcaMap: Record<string, string> = { k0: 'Sin marca' }
      ;(marcasRows || []).forEach(m => { nombresMarcaMap[`k${m.id}`] = m.nombre })
      const nombresRubroMap: Record<string, string> = { r0: 'Sin rubro' }
      ;(rubrosRows || []).forEach(r => { nombresRubroMap[`r${r.id}`] = r.nombre })
      const nombreMedio = new Map<number, string>((mediosRows || []).map(m => [m.id, m.nombre]))

      // Ventas del rango (por páginas: Supabase corta en 1.000 filas)
      const ventasRes = await traerTodo((d, h) =>
        supabase
          .from('ventas')
          .select('id, total, subtotal, fecha_utc, cierre_turno_id')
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
      const canalMesAcum: Record<string, CanalMes> = {}
      const semanaMesAcum: Record<string, Record<string, DetalleCanal>> = {}
      const fechasPorDia = new Map<string, Set<string>>() // 'mes|día' -> fechas con ventas
      const diaTurnoAcum: Record<string, Record<string, number>> = {}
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

        // Canal y turno: sin caja (cierre_turno_id vacío) = venta de la tienda web, igual
        // que en el Dashboard; con caja, el turno de esa caja (1 mañana, 2 tarde).
        const esWeb = v.cierre_turno_id == null
        const turnoId = esWeb ? null : turnoDeCierre.get(v.cierre_turno_id)
        const turno: Turno = esWeb ? 'web' : turnoId === 1 ? 'manana' : turnoId === 2 ? 'tarde' : 'otro'
        const canal = canalMesAcum[mes] || { local: { ventas: 0, cant: 0 }, web: { ventas: 0, cant: 0 } }
        const destino = esWeb ? canal.web : canal.local
        destino.ventas += v.total
        destino.cant += 1
        canalMesAcum[mes] = canal

        const [yy, mm, dd] = v.fecha_utc.slice(0, 10).split('-').map(Number)
        const diaSemana = (new Date(yy, mm - 1, dd).getDay() + 6) % 7 // 0 = lunes
        const celdas = semanaMesAcum[mes] = semanaMesAcum[mes] || {}
        const celda = celdas[`${diaSemana}-${turno}`] || { ventas: 0, cant: 0 }
        celda.ventas += v.total
        celda.cant += 1
        celdas[`${diaSemana}-${turno}`] = celda
        const porDia = diaTurnoAcum[mes] = diaTurnoAcum[mes] || {}
        porDia[`${dd}-${turno}`] = (porDia[`${dd}-${turno}`] || 0) + v.total
        const claveDia = `${mes}|${diaSemana}`
        const fechas = fechasPorDia.get(claveDia) || new Set<string>()
        fechas.add(v.fecha_utc.slice(0, 10))
        fechasPorDia.set(claveDia, fechas)
      })
      const diasConVentasAcum: Record<string, Record<number, number>> = {}
      fechasPorDia.forEach((fechas, clave) => {
        const [mes, dia] = clave.split('|')
        diasConVentasAcum[mes] = diasConVentasAcum[mes] || {}
        diasConVentasAcum[mes][Number(dia)] = fechas.size
      })

      const ventaIds = ventasRes.map(v => v.id)
      const costoPorMes = new Map<string, number>()
      const costoPorVenta = new Map<number, number>()
      const rubroMesAcum: Record<string, Record<string, DetalleRubro>> = {}
      const marcaMesAcum: Record<string, Record<string, DetalleRubro>> = {}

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

          const claveMarca = `k${marcaDeArticulo.get(i.articulo_id) ?? 0}`
          marcaMesAcum[mes] = marcaMesAcum[mes] || {}
          const accM = marcaMesAcum[mes][claveMarca] || { ventas: 0, costo: 0 }
          accM.ventas += ingreso
          accM.costo += costo
          marcaMesAcum[mes][claveMarca] = accM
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
      setMarcaMes(marcaMesAcum)
      setNombresMarca(nombresMarcaMap)
      setCanalMes(canalMesAcum)
      setSemanaMes(semanaMesAcum)
      setDiasConVentas(diasConVentasAcum)
      setDiaTurnoMes(diaTurnoAcum)
      setRangoVentas({ desde: primeraVenta.fecha_utc.slice(0, 10), hasta: hoy })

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
      // Importe de cada artículo dentro de cada orden, para Compras por rubro o marca.
      const pesosPorOrden = new Map<number, Map<number, number>>()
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
          if (it.articulo_id !== ARTICULO_ENVIO_ID) {
            const pesos = pesosPorOrden.get(it.orden_compra_id) || new Map<number, number>()
            pesos.set(it.articulo_id, (pesos.get(it.articulo_id) || 0) + costo * cant)
            pesosPorOrden.set(it.orden_compra_id, pesos)
          }
          acumCosto[it.articulo_id] = acumCosto[it.articulo_id] || {}
          const acc = acumCosto[it.articulo_id][mes] || { suma: 0, cant: 0 }
          acc.suma += costo * cant
          acc.cant += cant
          acumCosto[it.articulo_id][mes] = acc
          totalComprado.set(it.articulo_id, (totalComprado.get(it.articulo_id) || 0) + costo * cant)
        })
      }
      // Compras por rubro y por marca: se reparte el `total` de cada orden (flete y
      // redondeo incluidos) en proporción al importe de sus ítems, así el total de
      // cada mes coincide con el de Compras por proveedor.
      const rubrosCompra: Record<string, Record<string, number>> = {}
      const marcasCompra: Record<string, Record<string, number>> = {}
      ;(ocData || []).forEach(oc => {
        const mes = oc.fecha_orden.slice(0, 7)
        const pesos = [...(pesosPorOrden.get(oc.id) || new Map<number, number>()).entries()]
        const suma = pesos.reduce((a, [, n]) => a + n, 0)
        // Orden sin ítems con importe: va entera a "Sin rubro" / "Sin marca" para no perder el monto.
        const partes: [number, number][] = suma > 0 ? pesos.map(([id, n]) => [id, n / suma]) : [[0, 1]]
        rubrosCompra[mes] = rubrosCompra[mes] || {}
        marcasCompra[mes] = marcasCompra[mes] || {}
        partes.forEach(([id, parte]) => {
          const monto = (oc.total || 0) * parte
          const r = `r${rubroDeArticulo.get(id) ?? 0}`
          const k = `k${marcaDeArticulo.get(id) ?? 0}`
          rubrosCompra[mes][r] = (rubrosCompra[mes][r] || 0) + monto
          marcasCompra[mes][k] = (marcasCompra[mes][k] || 0) + monto
        })
      })
      setComprasRubroMes(rubrosCompra)
      setComprasMarcaMes(marcasCompra)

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

  // Compras por rubro o marca, apiladas por mes (las MAX_CATEGORIAS mayores + "Otros").
  const comprasCat = useMemo(() => {
    const fuente = agrupacionCompras === 'rubro' ? comprasRubroMes : comprasMarcaMes
    const nombres = agrupacionCompras === 'rubro' ? nombresRubro : nombresMarca
    const totales = new Map<string, number>()
    datosFiltrados.forEach(d => {
      Object.entries(fuente[d.mes] || {}).forEach(([k, n]) => totales.set(k, (totales.get(k) || 0) + n))
    })
    const ordenadas = [...totales.entries()].filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1])
    const granTotal = ordenadas.reduce((a, [, n]) => a + n, 0)
    const top = ordenadas.slice(0, MAX_CATEGORIAS).map(([k, n], i) => ({
      key: k,
      nombre: nombres[k] || k,
      color: COLORES_PROVEEDOR[i % COLORES_PROVEEDOR.length],
      total: n,
      parte: granTotal > 0 ? (n / granTotal) * 100 : 0,
    }))
    const clavesTop = new Set(top.map(t => t.key))
    let totalOtros = 0
    const filas: FilaSerie[] = datosFiltrados.map(d => {
      const fila: FilaSerie = { mes: d.mes, label: d.label, labelCorto: d.labelCorto }
      let total = 0, otros = 0
      Object.entries(fuente[d.mes] || {}).forEach(([k, n]) => {
        total += n
        if (clavesTop.has(k)) fila[k] = n
        else otros += n
      })
      totalOtros += otros
      fila.otros = otros
      fila.totalMes = total
      // Sin valor en los meses vacíos, para no dibujar un "0" sobre el eje.
      fila.totalEtiqueta = total > 0 ? total : undefined
      return fila
    })
    // Mayores subas y bajas entre los dos últimos meses COMPLETOS con compras.
    const mesCorriente = datos[mesActualIdx]?.mes
    const completos = filas.filter(f => f.mes !== mesCorriente && Number(f.totalMes) > 0)
    let subas: { nombre: string; dif: number; pct: number | null }[] = []
    let bajas: { nombre: string; dif: number; pct: number | null }[] = []
    let mesesComparados: [string, string] | null = null
    if (completos.length >= 2) {
      const a = completos[completos.length - 2]
      const b = completos[completos.length - 1]
      mesesComparados = [a.label, b.label]
      const variaciones = ordenadas.map(([k]) => {
        const va = fuente[a.mes]?.[k] || 0
        const vb = fuente[b.mes]?.[k] || 0
        // pct null: el mes anterior no se compró, no hay porcentaje que calcular.
        return { nombre: nombres[k] || k, dif: vb - va, pct: va > 0 ? ((vb - va) / va) * 100 : null }
      })
      subas = variaciones.filter(x => x.dif > 0).sort((x, y) => y.dif - x.dif).slice(0, 3)
      bajas = variaciones.filter(x => x.dif < 0).sort((x, y) => x.dif - y.dif).slice(0, 3)
    }
    return { filas, top, totalOtros, granTotal, subas, bajas, mesesComparados }
  }, [datosFiltrados, agrupacionCompras, comprasRubroMes, comprasMarcaMes, nombresRubro, nombresMarca, datos, mesActualIdx])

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

  // Ventas por rubro o marca, apiladas por mes (las MAX_CATEGORIAS mayores + "Otros").
  const { datosCategorias, categoriasTop, hayOtros, subas, bajas, mesesComparados } = useMemo(() => {
    const fuente = agrupacion === 'rubro' ? rubroMes : marcaMes
    const nombres = agrupacion === 'rubro' ? nombresRubro : nombresMarca
    const totales = new Map<string, number>()
    datosFiltrados.forEach(d => {
      Object.entries(fuente[d.mes] || {}).forEach(([k, x]) => totales.set(k, (totales.get(k) || 0) + x.ventas))
    })
    const ordenadas = [...totales.entries()].filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1])
    const granTotal = ordenadas.reduce((a, [, v]) => a + v, 0)
    const top = ordenadas.slice(0, MAX_CATEGORIAS).map(([k, v], i) => ({
      key: k,
      nombre: nombres[k] || k,
      color: COLORES_PROVEEDOR[i % COLORES_PROVEEDOR.length],
      total: v,
      parte: granTotal > 0 ? (v / granTotal) * 100 : 0,
    }))
    const clavesTop = new Set(top.map(t => t.key))
    const filas: FilaSerie[] = datosFiltrados.map(d => {
      const fila: FilaSerie = { mes: d.mes, label: d.label, labelCorto: d.labelCorto }
      let total = 0, otros = 0
      Object.entries(fuente[d.mes] || {}).forEach(([k, x]) => {
        total += x.ventas
        if (clavesTop.has(k)) fila[k] = x.ventas
        else otros += x.ventas
      })
      fila.otros = otros
      fila.totalMes = total
      return fila
    })
    // Mayores subas y bajas entre los dos últimos meses COMPLETOS de la ventana
    // (el mes en curso se deja afuera porque está a medias).
    const mesCorriente = datos[mesActualIdx]?.mes
    const completos = datosFiltrados.filter(d => d.mes !== mesCorriente && Number(filas.find(f => f.mes === d.mes)?.totalMes || 0) > 0)
    let subasOut: { nombre: string; dif: number; pct: number }[] = []
    let bajasOut: { nombre: string; dif: number; pct: number }[] = []
    let comparados: [string, string] | null = null
    if (completos.length >= 2) {
      const a = completos[completos.length - 2]
      const b = completos[completos.length - 1]
      comparados = [a.label, b.label]
      const variaciones = ordenadas.map(([k]) => {
        const va = fuente[a.mes]?.[k]?.ventas || 0
        const vb = fuente[b.mes]?.[k]?.ventas || 0
        return { nombre: nombres[k] || k, dif: vb - va, pct: va > 0 ? ((vb - va) / va) * 100 : 0, va }
      }).filter(x => x.va > 0)
      subasOut = variaciones.filter(x => x.dif > 0).sort((x, y) => y.dif - x.dif).slice(0, 3)
      bajasOut = variaciones.filter(x => x.dif < 0).sort((x, y) => x.dif - y.dif).slice(0, 3)
    }
    return {
      datosCategorias: filas,
      categoriasTop: top,
      hayOtros: filas.some(f => Number(f.otros) > 0),
      subas: subasOut,
      bajas: bajasOut,
      mesesComparados: comparados,
    }
  }, [datosFiltrados, agrupacion, rubroMes, marcaMes, nombresRubro, nombresMarca, datos, mesActualIdx])

  // Local contra web.
  const datosCanal = useMemo<FilaSerie[]>(() => {
    return datosFiltrados.map(d => {
      const c = canalMes[d.mes]
      const local = c?.local.ventas || 0
      const web = c?.web.ventas || 0
      return {
        mes: d.mes, label: d.label, labelCorto: d.labelCorto,
        local, web,
        cantLocal: c?.local.cant || 0,
        cantWeb: c?.web.cant || 0,
        pctWeb: local + web > 0 ? (web / (local + web)) * 100 : undefined,
      }
    })
  }, [datosFiltrados, canalMes])

  const resumenCanal = useMemo(() => {
    let local = 0, web = 0, cantLocal = 0, cantWeb = 0
    datosFiltrados.forEach(d => {
      const c = canalMes[d.mes]
      if (c) { local += c.local.ventas; web += c.web.ventas; cantLocal += c.local.cant; cantWeb += c.web.cant }
    })
    return { local, web, cantLocal, cantWeb, pctWeb: local + web > 0 ? (web / (local + web)) * 100 : 0 }
  }, [datosFiltrados, canalMes])

  // Promedio vendido en cada día de la semana, por turno. Mañana y tarde se dividen por los
  // días en que el local vendió; la Web, por TODOS los días de calendario de ese día de la
  // semana (desde la primera venta hasta hoy), porque la web puede no vender ningún día.
  const datosSemana = useMemo(() => {
    const diasCalendario = [0, 0, 0, 0, 0, 0, 0]
    if (rangoVentas) {
      datosFiltrados.forEach(d => {
        const [y, m] = d.mes.split('-').map(Number)
        const ultimo = new Date(y, m, 0).getDate()
        for (let dia = 1; dia <= ultimo; dia++) {
          const fecha = `${d.mes}-${String(dia).padStart(2, '0')}`
          if (fecha < rangoVentas.desde || fecha > rangoVentas.hasta) continue
          diasCalendario[(new Date(y, m - 1, dia).getDay() + 6) % 7] += 1
        }
      })
    }
    return NOMBRES_DIA.map((nombre, idx) => {
      let diasLocal = 0
      const monto: Record<Turno, number> = { manana: 0, tarde: 0, web: 0, otro: 0 }
      const cant: Record<Turno, number> = { manana: 0, tarde: 0, web: 0, otro: 0 }
      datosFiltrados.forEach(d => {
        diasLocal += diasConVentas[d.mes]?.[idx] || 0
        TURNOS.forEach(t => {
          const x = semanaMes[d.mes]?.[`${idx}-${t.id}`]
          if (x) { monto[t.id] += x.ventas; cant[t.id] += x.cant }
        })
      })
      const diasWeb = diasCalendario[idx]
      const porDiaLocal = (n: number) => (diasLocal > 0 ? n / diasLocal : 0)
      const porDiaWeb = (n: number) => (diasWeb > 0 ? n / diasWeb : 0)
      const manana = porDiaLocal(monto.manana)
      const tarde = porDiaLocal(monto.tarde)
      const otro = porDiaLocal(monto.otro)
      const web = porDiaWeb(monto.web)
      const cantLocal = cant.manana + cant.tarde + cant.otro
      return {
        dia: nombre,
        diaCorto: nombre.slice(0, 3),
        diasLocal,
        diasWeb,
        manana, tarde, web, otro,
        promedio: manana + tarde + otro + web,
        ventasTotal: monto.manana + monto.tarde + monto.web + monto.otro,
        cantTotal: cantLocal + cant.web,
        cantPromedio: porDiaLocal(cantLocal) + porDiaWeb(cant.web),
      }
    })
  }, [datosFiltrados, semanaMes, diasConVentas, rangoVentas])

  const turnosVisibles = useMemo(
    () => TURNOS.filter(t => datosSemana.some(d => Number((d as any)[t.id]) > 0)),
    [datosSemana]
  )

  // Ticket promedio y cantidad de ventas por mes.
  const datosTicket = useMemo<FilaSerie[]>(() => {
    return datosFiltrados.map(d => {
      const c = canalMes[d.mes]
      const cant = (c?.local.cant || 0) + (c?.web.cant || 0)
      const ventas = (c?.local.ventas || 0) + (c?.web.ventas || 0)
      return {
        mes: d.mes, label: d.label, labelCorto: d.labelCorto,
        cant,
        ventas,
        ticket: cant > 0 ? ventas / cant : undefined,
      }
    })
  }, [datosFiltrados, canalMes])

  const resumenTicket = useMemo(() => {
    const cant = datosTicket.reduce((a, d) => a + Number(d.cant || 0), 0)
    const ventas = datosTicket.reduce((a, d) => a + Number(d.ventas || 0), 0)
    return { cant, ventas, ticket: cant > 0 ? ventas / cant : 0 }
  }, [datosTicket])

  // Ventas por día del mes: meses con datos (hasta el mes en curso) y mes elegido.
  const mesesConDatos = useMemo(() => datos.slice(0, mesActualIdx + 1), [datos, mesActualIdx])
  const mesDiarioSel = useMemo(() => {
    if (mesesConDatos.length === 0) return null
    if (mesDiario && mesesConDatos.some(m => m.mes === mesDiario)) return mesDiario
    return mesesConDatos[mesesConDatos.length - 1].mes
  }, [mesesConDatos, mesDiario])
  const idxMesDiario = mesesConDatos.findIndex(m => m.mes === mesDiarioSel)

  // Gráfico 1: lo vendido cada día del mes elegido, por turno.
  const datosDiario = useMemo(() => {
    if (!mesDiarioSel) return []
    const [y, m] = mesDiarioSel.split('-').map(Number)
    const cantDias = new Date(y, m, 0).getDate()
    // Siempre 31 columnas (aunque el mes tenga menos días) para que cada día quede en la
    // misma posición que en el gráfico de abajo; los días que no existen quedan vacíos.
    return Array.from({ length: 31 }, (_, i) => {
      const dia = i + 1
      const existe = dia <= cantDias
      const celdas = existe ? diaTurnoMes[mesDiarioSel] || {} : {}
      const manana = celdas[`${dia}-manana`] || 0
      const tarde = celdas[`${dia}-tarde`] || 0
      const web = celdas[`${dia}-web`] || 0
      const otro = celdas[`${dia}-otro`] || 0
      return {
        dia,
        existe,
        diaSemana: existe ? NOMBRES_DIA[(new Date(y, m - 1, dia).getDay() + 6) % 7] : '',
        manana, tarde, web, otro,
        total: manana + tarde + web + otro,
      }
    })
  }, [mesDiarioSel, diaTurnoMes])

  const totalMesDiario = useMemo(() => datosDiario.reduce((a, d) => a + d.total, 0), [datosDiario])
  const turnosDiario = useMemo(
    () => TURNOS.filter(t => datosDiario.some(d => Number((d as any)[t.id]) > 0)),
    [datosDiario]
  )

  // Gráfico 2: para cada día del mes (1 a 31), suma de ese día en todos los meses del año elegido
  // (el 1 de enero + el 1 de febrero + ...), con la cantidad de meses que se sumaron.
  const anioDiario = mesDiarioSel ? mesDiarioSel.slice(0, 4) : null
  const datosAnual = useMemo(() => {
    if (!anioDiario) return []
    const mesesAnio = mesesConDatos.filter(m => m.mes.startsWith(anioDiario))
    return Array.from({ length: 31 }, (_, i) => {
      const dia = i + 1
      let manana = 0, tarde = 0, web = 0, otro = 0, meses = 0
      mesesAnio.forEach(mm => {
        const [y, m] = mm.mes.split('-').map(Number)
        if (dia > new Date(y, m, 0).getDate()) return
        const fecha = `${mm.mes}-${String(dia).padStart(2, '0')}`
        if (rangoVentas && (fecha < rangoVentas.desde || fecha > rangoVentas.hasta)) return
        meses += 1
        const celdas = diaTurnoMes[mm.mes] || {}
        manana += celdas[`${dia}-manana`] || 0
        tarde += celdas[`${dia}-tarde`] || 0
        web += celdas[`${dia}-web`] || 0
        otro += celdas[`${dia}-otro`] || 0
      })
      const total = manana + tarde + web + otro
      return { dia, manana, tarde, web, otro, total, meses, promedio: meses > 0 ? total / meses : 0 }
    })
  }, [anioDiario, mesesConDatos, diaTurnoMes, rangoVentas])

  const totalAnual = useMemo(() => datosAnual.reduce((a, d) => a + d.total, 0), [datosAnual])
  const turnosAnual = useMemo(
    () => TURNOS.filter(t => datosAnual.some(d => Number((d as any)[t.id]) > 0)),
    [datosAnual]
  )

  // Histórico de Cover (solo lo anterior al sistema), con etiquetas y ticket promedio.
  const datosHistCover = useMemo(() => historico.map(h => ({
    mes: h.mes,
    label: etiquetaMes(h.mes),
    labelCorto: etiquetaMesCorto(h.mes),
    ventas: h.ventas,
    tickets: h.tickets,
    unidades: h.unidades,
    ticket: h.tickets > 0 ? h.ventas / h.tickets : undefined,
    nota: notaVisible(h.nota),
    parcial: esMesParcial(h.nota),
  })), [historico])

  const resumenHistorico = useMemo(() => {
    const total = historico.reduce((a, h) => a + h.ventas, 0)
    const mejor = historico.reduce<MesHistorico | null>((m, h) => (!m || h.ventas > m.ventas ? h : m), null)
    const porAnio = new Map<string, { total: number; meses: number }>()
    historico.forEach(h => {
      const y = h.mes.slice(0, 4)
      const a = porAnio.get(y) || { total: 0, meses: 0 }
      a.total += h.ventas
      a.meses += 1
      porAnio.set(y, a)
    })
    return {
      total,
      promedio: historico.length > 0 ? total / historico.length : 0,
      mejor,
      porAnio: [...porAnio.entries()].map(([anio, v]) => ({ anio, ...v })),
    }
  }, [historico])

  // Serie continua: meses de Cover (columna `historico`) + meses del sistema (columna `sistema`).
  // Cada mes sale de una sola fuente: si Cover ya lo cubre, el sistema no se suma (evita duplicar).
  const datosHistSistema = useMemo(() => {
    const ultimoCover = historico.length > 0 ? historico[historico.length - 1].mes : ''
    const filas: {
      mes: string; label: string; labelCorto: string
      historico?: number; sistema?: number; tickets: number
      fuente: 'Histórico' | 'Sistema'; enCurso: boolean; nota?: string; parcial: boolean
    }[] = historico.map(h => ({
      mes: h.mes, label: etiquetaMes(h.mes), labelCorto: etiquetaMesCorto(h.mes),
      historico: h.ventas, tickets: h.tickets, fuente: 'Histórico', enCurso: false,
      nota: notaVisible(h.nota), parcial: esMesParcial(h.nota),
    }))
    const mesCorriente = datos[mesActualIdx]?.mes
    datos.slice(0, mesActualIdx + 1).forEach(d => {
      if (d.mes <= ultimoCover) return
      const c = canalMes[d.mes]
      filas.push({
        mes: d.mes, label: d.label, labelCorto: d.labelCorto,
        sistema: d.ventas, tickets: (c?.local.cant || 0) + (c?.web.cant || 0),
        fuente: 'Sistema', enCurso: d.mes === mesCorriente, parcial: false,
      })
    })
    return filas
  }, [historico, datos, mesActualIdx, canalMes])

  const resumenHistSistema = useMemo(() => {
    const cover = datosHistSistema.filter(f => f.fuente === 'Histórico')
    const sis = datosHistSistema.filter(f => f.fuente === 'Sistema')
    return {
      totalCover: cover.reduce((a, f) => a + (f.historico || 0), 0),
      mesesCover: cover.length,
      totalSistema: sis.reduce((a, f) => a + (f.sistema || 0), 0),
      mesesSistema: sis.length,
    }
  }, [datosHistSistema])

  // Año contra año: una fila por mes del año (Ene a Dic) y una columna por año (`a<año>`).
  // Sale de la misma serie Cover + sistema, así cada mes viene de una sola fuente.
  const { datosAnios, seriesAnios, mesCorrienteStr, notasMes, parcialesMes } = useMemo(() => {
    const valores = new Map<string, number>()
    datosHistSistema.forEach(f => valores.set(f.mes, f.historico ?? f.sistema ?? 0))
    const anios = [...new Set(datosHistSistema.map(f => f.mes.slice(0, 4)))].sort()
    const filas = NOMBRES_MES.map((nombre, i) => {
      const fila: Record<string, string | number | undefined> = { mesNum: i + 1, label: nombre }
      anios.forEach(a => { fila[`a${a}`] = valores.get(`${a}-${String(i + 1).padStart(2, '0')}`) })
      return fila
    })
    const series = anios.map((a, idx) => {
      const delAnio = datosHistSistema.filter(f => f.mes.startsWith(a))
      return {
        anio: a,
        key: `a${a}`,
        color: COLORES_ANIO[idx % COLORES_ANIO.length],
        total: delAnio.reduce((acc, f) => acc + (f.historico ?? f.sistema ?? 0), 0),
        meses: delAnio.length,
      }
    })
    const notasMes: Record<string, string> = {}
    const parcialesMes = new Set<string>()
    historico.forEach(h => {
      const n = notaVisible(h.nota)
      if (n) notasMes[h.mes] = n
      if (esMesParcial(h.nota)) parcialesMes.add(h.mes)
    })
    return { datosAnios: filas, seriesAnios: series, mesCorrienteStr: datos[mesActualIdx]?.mes, notasMes, parcialesMes }
  }, [datosHistSistema, datos, mesActualIdx, historico])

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

          {/* Tarjetas: una por gráfico. Al tocarla se muestra su gráfico más abajo (uno solo a la vez). */}
          <div className="space-y-2">
            {GRUPOS_GRAFICOS.map(grupo => (
              <div key={grupo.nombre} className="flex flex-col sm:flex-row sm:items-center gap-1 sm:gap-3">
                <span className="sm:w-24 shrink-0 text-[11px] font-semibold uppercase tracking-wide text-gray-400">{grupo.nombre}</span>
                <div className="flex-1 grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-2">
                {GRAFICOS.filter(g => grupo.ids.includes(g.id) && (g.id !== 'sueldos' || sueldos.length > 0)).map(g => {
                  const activo = abiertos.includes(g.id)
                  const Icono = g.icono
                  return (
                    <button
                      key={g.id}
                      type="button"
                      onClick={() => alternarGrafico(g.id)}
                      aria-pressed={activo}
                      title={g.descripcion}
                      className={`text-left rounded-lg border px-3 py-2 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#00a19a] ${
                        activo ? 'border-[#00a19a] bg-[#00a19a]/5' : 'border-gray-200 bg-white hover:border-gray-300'
                      }`}
                    >
                      <span className="flex items-center gap-2">
                        <Icono className={`w-4 h-4 shrink-0 ${activo ? 'text-[#00a19a]' : 'text-gray-400'}`} />
                        <span className="text-xs sm:text-sm leading-tight font-semibold text-[#3c3c3b]">{g.titulo}</span>
                      </span>
                    </button>
                  )
                })}
                </div>
              </div>
            ))}
          </div>

          {abiertos.length === 0 && (
            <div className="bg-white rounded-lg border border-gray-200 p-6 text-center text-sm text-gray-400">
              Elegí una tarjeta para ver su gráfico.
            </div>
          )}

          {/* Gráficos abiertos: columna flex; `order` pone arriba el último elegido. */}
          <div className="flex flex-col gap-6">
          {/* Sueldos: todos los meses cargados (no depende del período de arriba) */}
          {abiertos.includes('sueldos') && (
          <div style={{ order: abiertos.indexOf('sueldos') }} className="bg-white rounded-lg border border-gray-200 p-3 sm:p-4">
            <h2 className="text-sm font-semibold text-gray-500 uppercase tracking-wide mb-4 flex items-center gap-2">
              <Banknote className="w-4 h-4 text-gray-400" />
              Sueldos
            </h2>
            <div className="overflow-x-auto">
              <div style={{ minWidth: Math.max(320, sueldos.length * 48) }}>
                <ResponsiveContainer width="100%" height={altoGrafico}>
                  <ComposedChart data={sueldos} margin={margenGrafico}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#f0f0f0" />
                    <XAxis dataKey="mes" tick={{ fontSize: 10 }} interval={0} angle={-45} textAnchor="end" height={70} />
                    <YAxis tickFormatter={fmtEje} tick={{ fontSize: esMovil ? 10 : 11 }} width={esMovil ? 40 : 60} />
                    <Tooltip
                      content={({ active, payload }: any) => {
                        if (!active || !payload || payload.length === 0) return null
                        const f = payload[0].payload as FilaSueldo
                        return (
                          <div className="bg-white border border-gray-200 rounded shadow-sm px-3 py-2 text-xs text-[#3c3c3b] tabular-nums">
                            <p className="font-semibold mb-1">{f.mes}</p>
                            <p style={{ color: COLOR_RECIBO }}>{fmtSueldo(f.recibo)}</p>
                            {f.aparte > 0 && <p style={{ color: COLOR_APARTE }}>{fmtSueldo(f.aparte)}</p>}
                            <p className="font-semibold mt-1 pt-1 border-t border-gray-100">{fmtSueldo(f.total)}</p>
                          </div>
                        )
                      }}
                    />
                    <Bar dataKey="recibo" stackId="sueldo" fill={COLOR_RECIBO} />
                    <Bar dataKey="aparte" stackId="sueldo" fill={COLOR_APARTE} />
                    {/* Línea invisible: solo sirve para escribir el total arriba de cada columna */}
                    <Line dataKey="total" stroke="none" dot={false} activeDot={false} isAnimationActive={false}>
                      <LabelList dataKey="total" position="top" formatter={fmtEtiqueta} style={{ fontSize: 9, fill: '#3c3c3b' }} />
                    </Line>
                  </ComposedChart>
                </ResponsiveContainer>
              </div>
            </div>
          </div>
          )}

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

          {/* Compras por rubro o marca */}
          {abiertos.includes('compras_rubro') && (
          <div style={{ order: abiertos.indexOf('compras_rubro') }} className="bg-white rounded-lg border border-gray-200 p-3 sm:p-4">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
              <h2 className="text-sm font-semibold text-gray-500 uppercase tracking-wide flex items-center gap-2">
                <Boxes className="w-4 h-4 text-gray-400" />
                Compras por {agrupacionCompras}
              </h2>
              <div className="inline-flex rounded border border-gray-300 overflow-hidden text-xs">
                {(['rubro', 'marca'] as const).map(op => (
                  <button
                    key={op}
                    type="button"
                    onClick={() => setAgrupacionCompras(op)}
                    aria-pressed={agrupacionCompras === op}
                    className={`px-3 py-1.5 ${agrupacionCompras === op ? 'bg-[#00a19a] text-white' : 'bg-white text-[#3c3c3b] hover:bg-gray-50'}`}
                  >
                    {op === 'rubro' ? 'Por rubro' : 'Por marca'}
                  </button>
                ))}
              </div>
            </div>
            {comprasCat.top.length === 0 ? (
              <p className="text-sm text-gray-400 py-6 text-center">No hay compras confirmadas en los meses que muestra el gráfico.</p>
            ) : (
              <>
                <ResponsiveContainer width="100%" height={altoGrafico}>
                  {/* La `key` rearma el gráfico al cambiar las series, para que "Otros" quede siempre arriba. */}
                  <ComposedChart key={comprasCat.top.map(r => r.key).join()} data={comprasCat.filas} margin={margenGrafico}>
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
                        const fila = payload[0].payload as FilaSerie
                        const totalMes = Number(fila.totalMes || 0)
                        const lineas = [
                          ...comprasCat.top.map(r => ({ nombre: r.nombre, color: r.color, valor: Number(fila[r.key] || 0) })),
                          { nombre: 'Otros', color: COLOR_OTROS, valor: Number(fila.otros || 0) },
                        ].filter(l => l.valor > 0).sort((a, b) => b.valor - a.valor)
                        return (
                          <div className="bg-white border border-gray-200 rounded shadow-sm px-3 py-2 text-xs text-[#3c3c3b]">
                            <p className="font-semibold mb-1">{label}</p>
                            {lineas.length === 0 && <p className="text-gray-400">Sin compras</p>}
                            {lineas.map(l => (
                              <p key={l.nombre}>
                                <span style={{ color: l.color }}>■</span> {l.nombre}: <span className="font-medium">{fmt(l.valor)}</span>
                                <span className="text-gray-400"> · {fmtPct(totalMes > 0 ? (l.valor / totalMes) * 100 : 0)}</span>
                              </p>
                            ))}
                            {lineas.length > 0 && <p className="font-semibold mt-1 pt-1 border-t border-gray-100">Total: {fmt(totalMes)}</p>}
                          </div>
                        )
                      }}
                    />
                    <Legend
                      content={() => (
                        <div className="flex items-center justify-center flex-wrap gap-x-4 gap-y-1 text-xs text-[#3c3c3b] mt-2">
                          {comprasCat.top.map(r => (
                            <span key={r.key} className="flex items-center gap-1.5">
                              <span className="w-3 h-3 rounded-sm inline-block" style={{ background: r.color }} />
                              {r.nombre}
                              <span className="text-gray-400">({fmt(r.total)} · {fmtPct(r.parte)})</span>
                            </span>
                          ))}
                          {comprasCat.totalOtros > 0 && (
                            <span className="flex items-center gap-1.5">
                              <span className="w-3 h-3 rounded-sm inline-block" style={{ background: COLOR_OTROS }} />
                              Otros
                              <span className="text-gray-400">({fmt(comprasCat.totalOtros)} · {fmtPct((comprasCat.totalOtros / comprasCat.granTotal) * 100)})</span>
                            </span>
                          )}
                        </div>
                      )}
                    />
                    {comprasCat.top.map(r => (
                      <Bar key={r.key} dataKey={r.key} name={r.nombre} stackId="compra" fill={r.color} />
                    ))}
                    <Bar dataKey="otros" name="Otros" stackId="compra" fill={COLOR_OTROS} />
                    {/* Línea invisible: solo sostiene la etiqueta del total sobre cada columna
                        (una etiqueta en el último tramo desaparece cuando ese tramo vale 0). */}
                    <Line dataKey="totalEtiqueta" stroke="none" dot={false} activeDot={false} isAnimationActive={false}>
                      <LabelList
                        dataKey="totalEtiqueta"
                        position="top"
                        formatter={(v: any) => (v ? (esMovil ? fmtEje(v) : fmtEtiqueta(v)) : '')}
                        style={{ fontSize: esMovil ? 9 : 10, fill: '#3c3c3b' }}
                      />
                    </Line>
                  </ComposedChart>
                </ResponsiveContainer>
                {comprasCat.mesesComparados && (comprasCat.subas.length > 0 || comprasCat.bajas.length > 0) && (
                  <div className="mt-3 grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-2 text-xs text-[#3c3c3b]">
                    <div>
                      <p className="font-semibold text-gray-500 mb-1">Más crecieron ({comprasCat.mesesComparados[0]} → {comprasCat.mesesComparados[1]})</p>
                      {comprasCat.subas.length === 0 && <p className="text-gray-400">Ninguna</p>}
                      {comprasCat.subas.map(x => (
                        <p key={x.nombre}>
                          <span className="text-green-600">▲</span> {x.nombre}: +{fmt(x.dif)} <span className="text-gray-400">({x.pct === null ? 'sin compras el mes anterior' : fmtPct(x.pct)})</span>
                        </p>
                      ))}
                    </div>
                    <div>
                      <p className="font-semibold text-gray-500 mb-1">Más cayeron</p>
                      {comprasCat.bajas.length === 0 && <p className="text-gray-400">Ninguna</p>}
                      {comprasCat.bajas.map(x => (
                        <p key={x.nombre}>
                          <span className="text-red-600">▼</span> {x.nombre}: −{fmt(Math.abs(x.dif))} <span className="text-gray-400">({fmtPct(x.pct)})</span>
                        </p>
                      ))}
                    </div>
                  </div>
                )}
                <p className="text-[11px] text-gray-400 mt-2">
                  Órdenes de compra Confirmadas, en el mes de la fecha de la orden. El total de cada orden (con el flete) se
                  reparte en proporción al importe de sus ítems, así cada mes coincide con Compras por proveedor. Se dibujan
                  las {MAX_CATEGORIAS} con más compras en estos meses y el resto va en "Otros". El rubro y la marca son los
                  que tiene hoy cada artículo. Entre paréntesis, lo comprado en el período y su parte del total. Las subas y
                  bajas comparan los dos últimos meses completos con compras (el mes en curso no se usa).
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
                      domain={[(min: number) => Math.min(0, Math.floor(min / 10) * 10), 'auto']}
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

          {/* Ventas por rubro o marca */}
          {abiertos.includes('categorias') && (
          <div style={{ order: abiertos.indexOf('categorias') }} className="bg-white rounded-lg border border-gray-200 p-3 sm:p-4">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
              <h2 className="text-sm font-semibold text-gray-500 uppercase tracking-wide flex items-center gap-2">
                <BarChart3 className="w-4 h-4 text-gray-400" />
                Ventas por {agrupacion === 'rubro' ? 'rubro' : 'marca'}
              </h2>
              <div className="inline-flex rounded border border-gray-300 overflow-hidden text-xs">
                {(['rubro', 'marca'] as const).map(op => (
                  <button
                    key={op}
                    type="button"
                    onClick={() => setAgrupacion(op)}
                    aria-pressed={agrupacion === op}
                    className={`px-3 py-1.5 ${agrupacion === op ? 'bg-[#00a19a] text-white' : 'bg-white text-[#3c3c3b] hover:bg-gray-50'}`}
                  >
                    {op === 'rubro' ? 'Por rubro' : 'Por marca'}
                  </button>
                ))}
              </div>
            </div>
            {categoriasTop.length === 0 ? (
              <p className="text-sm text-gray-400 py-6 text-center">No hay ventas en los meses que muestra el gráfico.</p>
            ) : (
              <>
                <ResponsiveContainer width="100%" height={altoGrafico}>
                  <BarChart key={categoriasTop.map(c => c.key).join()} data={datosCategorias} margin={margenGrafico}>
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
                        const fila = payload[0].payload as FilaSerie
                        const totalMes = Number(fila.totalMes || 0)
                        const lineas = [
                          ...categoriasTop.map(c => ({ nombre: c.nombre, color: c.color, valor: Number(fila[c.key] || 0) })),
                          { nombre: 'Otros', color: COLOR_OTROS, valor: Number(fila.otros || 0) },
                        ].filter(l => l.valor > 0).sort((a, b) => b.valor - a.valor)
                        return (
                          <div className="bg-white border border-gray-200 rounded shadow-sm px-3 py-2 text-xs text-[#3c3c3b]">
                            <p className="font-semibold mb-1">{label}</p>
                            {lineas.length === 0 && <p className="text-gray-400">Sin ventas</p>}
                            {lineas.map(l => (
                              <p key={l.nombre}>
                                <span style={{ color: l.color }}>■</span> {l.nombre}: <span className="font-medium">{fmt(l.valor)}</span>
                                <span className="text-gray-400"> · {fmtPct(totalMes > 0 ? (l.valor / totalMes) * 100 : 0)}</span>
                              </p>
                            ))}
                            {lineas.length > 0 && <p className="font-semibold mt-1 pt-1 border-t border-gray-100">Total: {fmt(totalMes)}</p>}
                          </div>
                        )
                      }}
                    />
                    <Legend
                      content={() => (
                        <div className="flex items-center justify-center flex-wrap gap-x-4 gap-y-1 text-xs text-[#3c3c3b] mt-2">
                          {categoriasTop.map(c => (
                            <span key={c.key} className="flex items-center gap-1.5">
                              <span className="w-3 h-3 rounded-sm inline-block" style={{ background: c.color }} />
                              {c.nombre}
                              <span className="text-gray-400">({fmt(c.total)} · {fmtPct(c.parte)})</span>
                            </span>
                          ))}
                          {hayOtros && (
                            <span className="flex items-center gap-1.5">
                              <span className="w-3 h-3 rounded-sm inline-block" style={{ background: COLOR_OTROS }} />
                              Otros
                            </span>
                          )}
                        </div>
                      )}
                    />
                    {categoriasTop.map(c => (
                      <Bar key={c.key} dataKey={c.key} name={c.nombre} stackId="cat" fill={c.color} />
                    ))}
                    <Bar dataKey="otros" name="Otros" stackId="cat" fill={COLOR_OTROS} radius={[3, 3, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
                {mesesComparados && (subas.length > 0 || bajas.length > 0) && (
                  <div className="mt-3 grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-2 text-xs text-[#3c3c3b]">
                    <div>
                      <p className="font-semibold text-gray-500 mb-1">Más crecieron ({mesesComparados[0]} → {mesesComparados[1]})</p>
                      {subas.length === 0 && <p className="text-gray-400">Ninguna</p>}
                      {subas.map(x => (
                        <p key={x.nombre}>
                          <span className="text-green-600">▲</span> {x.nombre}: +{fmt(x.dif)} <span className="text-gray-400">({fmtPct(x.pct)})</span>
                        </p>
                      ))}
                    </div>
                    <div>
                      <p className="font-semibold text-gray-500 mb-1">Más cayeron</p>
                      {bajas.length === 0 && <p className="text-gray-400">Ninguna</p>}
                      {bajas.map(x => (
                        <p key={x.nombre}>
                          <span className="text-red-600">▼</span> {x.nombre}: −{fmt(Math.abs(x.dif))} <span className="text-gray-400">({fmtPct(x.pct)})</span>
                        </p>
                      ))}
                    </div>
                  </div>
                )}
                <p className="text-[11px] text-gray-400 mt-2">
                  Lo vendido por {agrupacion === 'rubro' ? 'rubro' : 'marca'} (con el descuento general de cada venta ya aplicado; el envío no
                  cuenta). Se dibujan las {MAX_CATEGORIAS} que más vendieron en estos meses y el resto va en "Otros". Entre
                  paréntesis, lo vendido en el período y su parte del total. Las subas y bajas comparan los dos últimos meses
                  completos (el mes en curso no se usa porque está a medias).
                </p>
              </>
            )}
          </div>
          )}

          {/* Local contra tienda web */}
          {abiertos.includes('canal') && (
          <div style={{ order: abiertos.indexOf('canal') }} className="bg-white rounded-lg border border-gray-200 p-3 sm:p-4">
            <h2 className="text-sm font-semibold text-gray-500 uppercase tracking-wide mb-4 flex items-center gap-2">
              <Store className="w-4 h-4 text-gray-400" />
              Local contra tienda web
            </h2>
            {resumenCanal.local + resumenCanal.web === 0 ? (
              <p className="text-sm text-gray-400 py-6 text-center">No hay ventas en los meses que muestra el gráfico.</p>
            ) : (
              <>
                <ResponsiveContainer width="100%" height={altoGrafico}>
                  <ComposedChart data={datosCanal} margin={{ ...margenGrafico, right: esMovil ? 28 : 40 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#f0f0f0" />
                    <XAxis
                      dataKey={esMovil ? 'labelCorto' : 'label'}
                      tick={{ fontSize: esMovil ? 10 : 11 }}
                      interval={0}
                      angle={esMovil ? 0 : -35}
                      textAnchor={esMovil ? 'middle' : 'end'}
                      height={esMovil ? 28 : 60}
                    />
                    <YAxis yAxisId="izq" tickFormatter={fmtEje} tick={{ fontSize: esMovil ? 10 : 11 }} width={esMovil ? 40 : 60} />
                    <YAxis
                      yAxisId="der"
                      orientation="right"
                      tickFormatter={(v: any) => `${Math.round(Number(v))}%`}
                      tick={{ fontSize: esMovil ? 10 : 11, fill: COLOR_WEB }}
                      width={esMovil ? 34 : 44}
                      domain={[0, (max: number) => Math.max(5, Math.ceil(max / 5) * 5)]}
                    />
                    <Tooltip
                      content={({ active, payload, label }: any) => {
                        if (!active || !payload || payload.length === 0) return null
                        const f = payload[0].payload as FilaSerie
                        const total = Number(f.local || 0) + Number(f.web || 0)
                        return (
                          <div className="bg-white border border-gray-200 rounded shadow-sm px-3 py-2 text-xs text-[#3c3c3b]">
                            <p className="font-semibold mb-1">{label}</p>
                            <p><span style={{ color: COLOR_LOCAL }}>■</span> Local: <span className="font-medium">{fmt(Number(f.local || 0))}</span> <span className="text-gray-400">· {fmtEtiqueta(f.cantLocal)} ventas</span></p>
                            <p><span style={{ color: COLOR_WEB }}>■</span> Web: <span className="font-medium">{fmt(Number(f.web || 0))}</span> <span className="text-gray-400">· {fmtEtiqueta(f.cantWeb)} ventas</span></p>
                            <p className="font-semibold mt-1 pt-1 border-t border-gray-100">
                              Total {fmt(total)}{f.pctWeb !== undefined ? ` · la web es el ${fmtPct(f.pctWeb)}` : ''}
                            </p>
                          </div>
                        )
                      }}
                    />
                    <Legend
                      content={() => (
                        <div className="flex items-center justify-center flex-wrap gap-x-4 gap-y-1 text-xs text-[#3c3c3b] mt-2">
                          <span className="flex items-center gap-1.5">
                            <span className="w-3 h-3 rounded-sm inline-block" style={{ background: COLOR_LOCAL }} />
                            Local <span className="text-gray-400">({fmt(resumenCanal.local)} · {fmtEtiqueta(resumenCanal.cantLocal)} ventas)</span>
                          </span>
                          <span className="flex items-center gap-1.5">
                            <span className="w-3 h-3 rounded-sm inline-block" style={{ background: COLOR_WEB }} />
                            Web <span className="text-gray-400">({fmt(resumenCanal.web)} · {fmtEtiqueta(resumenCanal.cantWeb)} ventas)</span>
                          </span>
                          <span className="flex items-center gap-1.5">
                            <span className="w-4 border-t-2 inline-block" style={{ borderColor: '#D97706' }} />
                            % que representa la web <span className="text-gray-400">({fmtPct(resumenCanal.pctWeb)} en el período)</span>
                          </span>
                        </div>
                      )}
                    />
                    <Bar yAxisId="izq" dataKey="local" name="Local" stackId="canal" fill={COLOR_LOCAL} />
                    <Bar yAxisId="izq" dataKey="web" name="Web" stackId="canal" fill={COLOR_WEB} radius={[3, 3, 0, 0]} />
                    <Line
                      yAxisId="der"
                      type="monotone"
                      dataKey="pctWeb"
                      name="% web"
                      stroke="#D97706"
                      strokeWidth={2}
                      dot={{ r: esMovil ? 2 : 3 }}
                      connectNulls
                    />
                  </ComposedChart>
                </ResponsiveContainer>
                <p className="text-[11px] text-gray-400 mt-2">
                  Web = ventas de la tienda online (las que no pasan por una caja del local), igual que en el Dashboard. Local =
                  todo lo vendido en las cajas. La línea naranja es el porcentaje que representó la web sobre el total de cada mes
                  (eje de la derecha), para ver si crece aunque las barras azules sean chicas. No incluye ventas mayoristas.
                </p>
              </>
            )}
          </div>
          )}

          {/* Ventas por día de la semana y turno */}
          {abiertos.includes('semana') && (
          <div style={{ order: abiertos.indexOf('semana') }} className="bg-white rounded-lg border border-gray-200 p-3 sm:p-4">
            <h2 className="text-sm font-semibold text-gray-500 uppercase tracking-wide mb-4 flex items-center gap-2">
              <CalendarDays className="w-4 h-4 text-gray-400" />
              Ventas por día de la semana y turno
            </h2>
            {turnosVisibles.length === 0 ? (
              <p className="text-sm text-gray-400 py-6 text-center">No hay ventas en los meses que muestra el gráfico.</p>
            ) : (
              <>
                <ResponsiveContainer width="100%" height={altoGrafico}>
                  <BarChart data={datosSemana} margin={margenGrafico}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#f0f0f0" />
                    <XAxis dataKey={esMovil ? 'diaCorto' : 'dia'} tick={{ fontSize: esMovil ? 10 : 12 }} interval={0} />
                    <YAxis tickFormatter={fmtEje} tick={{ fontSize: esMovil ? 10 : 11 }} width={esMovil ? 40 : 60} />
                    <Tooltip
                      content={({ active, payload, label }: any) => {
                        if (!active || !payload || payload.length === 0) return null
                        const f = payload[0].payload as (typeof datosSemana)[number]
                        return (
                          <div className="bg-white border border-gray-200 rounded shadow-sm px-3 py-2 text-xs text-[#3c3c3b]">
                            <p className="font-semibold mb-1">{label}</p>
                            {turnosVisibles.map(t => (
                              <p key={t.id}><span style={{ color: t.color }}>■</span> {t.nombre}: <span className="font-medium">{fmt(Number((f as any)[t.id] || 0))}</span> por día</p>
                            ))}
                            <p className="font-semibold mt-1 pt-1 border-t border-gray-100">Promedio: {fmt(f.promedio)} por día</p>
                            <p className="text-gray-400">
                              {f.cantPromedio.toLocaleString('es-AR', { maximumFractionDigits: 1 })} ventas por día · {fmtEtiqueta(f.cantTotal)} ventas en total ({fmt(f.ventasTotal)})
                            </p>
                          </div>
                        )
                      }}
                    />
                    <Legend
                      content={() => (
                        <div className="flex items-center justify-center flex-wrap gap-x-4 gap-y-1 text-xs text-[#3c3c3b] mt-2">
                          {turnosVisibles.map(t => (
                            <span key={t.id} className="flex items-center gap-1.5">
                              <span className="w-3 h-3 rounded-sm inline-block" style={{ background: t.color }} />
                              {t.nombre}
                            </span>
                          ))}
                        </div>
                      )}
                    />
                    {turnosVisibles.map((t, i) => (
                      <Bar
                        key={t.id}
                        dataKey={t.id}
                        name={t.nombre}
                        stackId="turno"
                        fill={t.color}
                        radius={i === turnosVisibles.length - 1 ? [3, 3, 0, 0] : undefined}
                      />
                    ))}
                  </BarChart>
                </ResponsiveContainer>
                <p className="text-[11px] text-gray-400 mt-2">
                  Cada barra es lo que se vendió <span className="font-semibold">en promedio</span> un día de esa semana. Mañana y
                  tarde se dividen por los días en que el local vendió (así un feriado o un día cerrado no baja el promedio). La
                  Web se divide por todos los días de calendario de ese día de la semana desde la primera venta, porque la tienda
                  online puede pasar días enteros sin vender. El turno sale de la caja en la que se hizo la venta. Cambia con los
                  meses que muestra el gráfico. Pasá el mouse para ver cuántas ventas fueron.
                </p>
              </>
            )}
          </div>
          )}

          {/* Ticket promedio y cantidad de ventas */}
          {abiertos.includes('ticket') && (
          <div style={{ order: abiertos.indexOf('ticket') }} className="bg-white rounded-lg border border-gray-200 p-3 sm:p-4">
            <h2 className="text-sm font-semibold text-gray-500 uppercase tracking-wide mb-4 flex items-center gap-2">
              <Receipt className="w-4 h-4 text-gray-400" />
              Ticket promedio y cantidad de ventas
            </h2>
            {resumenTicket.cant === 0 ? (
              <p className="text-sm text-gray-400 py-6 text-center">No hay ventas en los meses que muestra el gráfico.</p>
            ) : (
              <>
                <ResponsiveContainer width="100%" height={altoGrafico}>
                  <ComposedChart data={datosTicket} margin={{ ...margenGrafico, right: esMovil ? 34 : 50 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#f0f0f0" />
                    <XAxis
                      dataKey={esMovil ? 'labelCorto' : 'label'}
                      tick={{ fontSize: esMovil ? 10 : 11 }}
                      interval={0}
                      angle={esMovil ? 0 : -35}
                      textAnchor={esMovil ? 'middle' : 'end'}
                      height={esMovil ? 28 : 60}
                    />
                    <YAxis yAxisId="izq" tick={{ fontSize: esMovil ? 10 : 11 }} width={esMovil ? 36 : 50} allowDecimals={false} />
                    <YAxis
                      yAxisId="der"
                      orientation="right"
                      tickFormatter={fmtEje}
                      tick={{ fontSize: esMovil ? 10 : 11, fill: '#D97706' }}
                      width={esMovil ? 40 : 56}
                      domain={[0, 'auto']}
                    />
                    <Tooltip
                      content={({ active, payload, label }: any) => {
                        if (!active || !payload || payload.length === 0) return null
                        const f = payload[0].payload as FilaSerie
                        return (
                          <div className="bg-white border border-gray-200 rounded shadow-sm px-3 py-2 text-xs text-[#3c3c3b]">
                            <p className="font-semibold mb-1">{label}</p>
                            <p><span style={{ color: COLOR_LOCAL }}>■</span> Ventas: <span className="font-medium">{fmtEtiqueta(f.cant)}</span></p>
                            <p><span style={{ color: '#D97706' }}>●</span> Ticket promedio: <span className="font-medium">{f.ticket !== undefined ? fmt(Number(f.ticket)) : '-'}</span></p>
                            <p className="text-gray-400">Total vendido: {fmt(Number(f.ventas || 0))}</p>
                          </div>
                        )
                      }}
                    />
                    <Legend
                      content={() => (
                        <div className="flex items-center justify-center flex-wrap gap-x-4 gap-y-1 text-xs text-[#3c3c3b] mt-2">
                          <span className="flex items-center gap-1.5">
                            <span className="w-3 h-3 rounded-sm inline-block" style={{ background: COLOR_LOCAL }} />
                            Cantidad de ventas <span className="text-gray-400">({fmtEtiqueta(resumenTicket.cant)} en el período)</span>
                          </span>
                          <span className="flex items-center gap-1.5">
                            <span className="w-4 border-t-2 inline-block" style={{ borderColor: '#D97706' }} />
                            Ticket promedio <span className="text-gray-400">({fmt(resumenTicket.ticket)} en el período)</span>
                          </span>
                        </div>
                      )}
                    />
                    <Bar yAxisId="izq" dataKey="cant" name="Cantidad de ventas" fill={COLOR_LOCAL} radius={[3, 3, 0, 0]}>
                      <LabelList dataKey="cant" position="top" formatter={fmtEtiqueta} style={{ fontSize: esMovil ? 9 : 10, fill: '#3c3c3b' }} />
                    </Bar>
                    <Line
                      yAxisId="der"
                      type="monotone"
                      dataKey="ticket"
                      name="Ticket promedio"
                      stroke="#D97706"
                      strokeWidth={2}
                      dot={{ r: esMovil ? 2 : 3 }}
                      connectNulls
                    />
                  </ComposedChart>
                </ResponsiveContainer>
                <p className="text-[11px] text-gray-400 mt-2">
                  Ticket promedio = total vendido del mes ÷ cantidad de ventas (local y web juntas, sin las anuladas). Para saber
                  por qué cambian las ventas: si suben las barras vienen más clientes; si sube la línea, cada uno compra más. El
                  mes en curso está a medias, así que su cantidad todavía va a crecer.
                </p>
              </>
            )}
          </div>
          )}

          {/* Ventas por día del mes */}
          {abiertos.includes('diario') && (
          <div style={{ order: abiertos.indexOf('diario') }} className="bg-white rounded-lg border border-gray-200 p-3 sm:p-4">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
              <h2 className="text-sm font-semibold text-gray-500 uppercase tracking-wide flex items-center gap-2">
                <Activity className="w-4 h-4 text-gray-400" />
                Ventas por día — {mesDiarioSel ? mesesConDatos.find(m => m.mes === mesDiarioSel)?.label : ''}
              </h2>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => idxMesDiario > 0 && setMesDiario(mesesConDatos[idxMesDiario - 1].mes)}
                  disabled={idxMesDiario <= 0}
                  aria-label="Mes anterior"
                  className="w-8 h-8 flex items-center justify-center rounded border border-gray-200 text-[#3c3c3b] hover:bg-gray-50 disabled:opacity-30 disabled:hover:bg-white"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
                <span className="text-sm text-[#3c3c3b] w-24 text-center">
                  {mesDiarioSel ? mesesConDatos.find(m => m.mes === mesDiarioSel)?.label : ''}
                </span>
                <button
                  type="button"
                  onClick={() => idxMesDiario >= 0 && idxMesDiario < mesesConDatos.length - 1 && setMesDiario(mesesConDatos[idxMesDiario + 1].mes)}
                  disabled={idxMesDiario < 0 || idxMesDiario >= mesesConDatos.length - 1}
                  aria-label="Mes siguiente"
                  className="w-8 h-8 flex items-center justify-center rounded border border-gray-200 text-[#3c3c3b] hover:bg-gray-50 disabled:opacity-30 disabled:hover:bg-white"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>
            </div>
            {!mesDiarioSel ? (
              <p className="text-sm text-gray-400 py-6 text-center">Todavía no hay ventas.</p>
            ) : (
              <>
                <p className="text-xs text-[#3c3c3b] mb-2">
                  Total del mes: <span className="font-semibold">{fmt(totalMesDiario)}</span>
                </p>
                <ResponsiveContainer width="100%" height={altoGrafico}>
                  <BarChart data={datosDiario} margin={margenGrafico}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#f0f0f0" />
                    <XAxis
                      dataKey="dia"
                      tick={{ fontSize: esMovil ? 9 : 11 }}
                      interval={esMovil ? 1 : 0}
                      tickFormatter={(d: any) => (datosDiario[Number(d) - 1]?.existe ? String(d) : '')}
                    />
                    <YAxis tickFormatter={fmtEje} tick={{ fontSize: esMovil ? 10 : 11 }} width={esMovil ? 40 : 60} />
                    <Tooltip
                      content={({ active, payload }: any) => {
                        if (!active || !payload || payload.length === 0) return null
                        const f = payload[0].payload as (typeof datosDiario)[number]
                        if (!f.existe) return null
                        return (
                          <div className="bg-white border border-gray-200 rounded shadow-sm px-3 py-2 text-xs text-[#3c3c3b]">
                            <p className="font-semibold mb-1">{f.diaSemana} {f.dia}</p>
                            {turnosDiario.filter(t => Number((f as any)[t.id]) > 0).map(t => (
                              <p key={t.id}><span style={{ color: t.color }}>■</span> {t.nombre}: <span className="font-medium">{fmt(Number((f as any)[t.id]))}</span></p>
                            ))}
                            {f.total === 0 && <p className="text-gray-400">Sin ventas</p>}
                            {f.total > 0 && <p className="font-semibold mt-1 pt-1 border-t border-gray-100">Total: {fmt(f.total)}</p>}
                          </div>
                        )
                      }}
                    />
                    <Legend
                      content={() => (
                        <div className="flex items-center justify-center flex-wrap gap-x-4 gap-y-1 text-xs text-[#3c3c3b] mt-2">
                          {turnosDiario.map(t => (
                            <span key={t.id} className="flex items-center gap-1.5">
                              <span className="w-3 h-3 rounded-sm inline-block" style={{ background: t.color }} />
                              {t.nombre}
                            </span>
                          ))}
                        </div>
                      )}
                    />
                    {turnosDiario.map((t, i) => (
                      <Bar
                        key={t.id}
                        dataKey={t.id}
                        name={t.nombre}
                        stackId="dia"
                        fill={t.color}
                        radius={i === turnosDiario.length - 1 ? [3, 3, 0, 0] : undefined}
                      />
                    ))}
                  </BarChart>
                </ResponsiveContainer>

                <h3 className="text-sm font-semibold text-gray-500 uppercase tracking-wide mt-8 mb-1">
                  Acumulado {anioDiario} por día del mes
                </h3>
                <p className="text-xs text-[#3c3c3b] mb-2">
                  Total de {anioDiario}: <span className="font-semibold">{fmt(totalAnual)}</span>
                </p>
                <ResponsiveContainer width="100%" height={altoGrafico}>
                  <BarChart data={datosAnual} margin={margenGrafico}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#f0f0f0" />
                    <XAxis dataKey="dia" tick={{ fontSize: esMovil ? 9 : 11 }} interval={esMovil ? 1 : 0} />
                    <YAxis tickFormatter={fmtEje} tick={{ fontSize: esMovil ? 10 : 11 }} width={esMovil ? 40 : 60} />
                    <Tooltip
                      content={({ active, payload }: any) => {
                        if (!active || !payload || payload.length === 0) return null
                        const f = payload[0].payload as (typeof datosAnual)[number]
                        return (
                          <div className="bg-white border border-gray-200 rounded shadow-sm px-3 py-2 text-xs text-[#3c3c3b]">
                            <p className="font-semibold mb-1">Día {f.dia} de cada mes de {anioDiario}</p>
                            {turnosAnual.filter(t => Number((f as any)[t.id]) > 0).map(t => (
                              <p key={t.id}><span style={{ color: t.color }}>■</span> {t.nombre}: <span className="font-medium">{fmt(Number((f as any)[t.id]))}</span></p>
                            ))}
                            {f.total === 0 && <p className="text-gray-400">Sin ventas</p>}
                            {f.total > 0 && <p className="font-semibold mt-1 pt-1 border-t border-gray-100">Total: {fmt(f.total)}</p>}
                            <p className="text-gray-400">
                              Suma de {f.meses} {f.meses === 1 ? 'mes' : 'meses'}{f.meses > 0 ? ` · promedio ${fmt(f.promedio)} por mes` : ''}
                            </p>
                          </div>
                        )
                      }}
                    />
                    <Legend
                      content={() => (
                        <div className="flex items-center justify-center flex-wrap gap-x-4 gap-y-1 text-xs text-[#3c3c3b] mt-2">
                          {turnosAnual.map(t => (
                            <span key={t.id} className="flex items-center gap-1.5">
                              <span className="w-3 h-3 rounded-sm inline-block" style={{ background: t.color }} />
                              {t.nombre}
                            </span>
                          ))}
                        </div>
                      )}
                    />
                    {turnosAnual.map((t, i) => (
                      <Bar
                        key={t.id}
                        dataKey={t.id}
                        name={t.nombre}
                        stackId="anual"
                        fill={t.color}
                        radius={i === turnosAnual.length - 1 ? [3, 3, 0, 0] : undefined}
                      />
                    ))}
                  </BarChart>
                </ResponsiveContainer>
                <p className="text-[11px] text-gray-400 mt-2">
                  Arriba, lo vendido cada día del mes elegido (usá las flechas para cambiar de mes), por turno, igual que en el
                  Dashboard. Abajo, para cada día del 1 al 31, la suma de ese mismo día en todos los meses de {anioDiario}: el
                  día 1 es la suma de los días 1 de enero, febrero, marzo, etc. Cambia de año cuando elegís un mes de otro año.
                  Pasá el mouse para ver cuántos meses se sumaron y el promedio por mes: los días 29, 30 y 31 suman menos meses,
                  y los meses en curso solo cuentan hasta hoy. No incluye ventas mayoristas.
                </p>
              </>
            )}
          </div>
          )}

          {/* Histórico Cover (antes del sistema) */}
          {abiertos.includes('hist_cover') && (
          <div style={{ order: abiertos.indexOf('hist_cover') }} className="bg-white rounded-lg border border-gray-200 p-3 sm:p-4">
            <h2 className="text-sm font-semibold text-gray-500 uppercase tracking-wide mb-4 flex items-center gap-2">
              <Archive className="w-4 h-4 text-gray-400" />
              Ventas históricas previas al sistema{historico.length > 0 ? ` — ${etiquetaMes(historico[0].mes)} a ${etiquetaMes(historico[historico.length - 1].mes)}` : ''}
            </h2>
            {historico.length === 0 ? (
              <p className="text-sm text-gray-400 py-6 text-center">Todavía no hay histórico cargado.</p>
            ) : (
              <>
                <div className="text-xs text-[#3c3c3b] mb-2 space-y-0.5">
                  <p>
                    Total: <span className="font-semibold">{fmt(resumenHistorico.total)}</span>
                    {' '}· Promedio mensual: <span className="font-semibold">{fmt(resumenHistorico.promedio)}</span>
                    {resumenHistorico.mejor && (
                      <> · Mejor mes: <span className="font-semibold">{etiquetaMes(resumenHistorico.mejor.mes)}</span> ({fmt(resumenHistorico.mejor.ventas)})</>
                    )}
                  </p>
                  <p className="text-gray-500">
                    {resumenHistorico.porAnio.map(a => `${a.anio}: ${fmt(a.total)} (${a.meses} ${a.meses === 1 ? 'mes' : 'meses'})`).join(' · ')}
                  </p>
                </div>
                <ResponsiveContainer width="100%" height={altoGrafico}>
                  <BarChart data={datosHistCover} margin={margenGrafico} barCategoryGap={esMovil ? '12%' : '15%'}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#f0f0f0" />
                    <XAxis
                      dataKey={esMovil ? 'labelCorto' : 'label'}
                      tick={{ fontSize: esMovil ? 10 : 11 }}
                      interval={esMovil ? 2 : 0}
                      angle={esMovil ? 0 : -35}
                      textAnchor={esMovil ? 'middle' : 'end'}
                      height={esMovil ? 28 : 60}
                    />
                    <YAxis tickFormatter={fmtEje} tick={{ fontSize: esMovil ? 10 : 11 }} width={esMovil ? 40 : 60} />
                    <Tooltip
                      content={({ active, payload, label }: any) => {
                        if (!active || !payload || payload.length === 0) return null
                        const f = payload[0].payload as (typeof datosHistCover)[number]
                        return (
                          <div className="bg-white border border-gray-200 rounded shadow-sm px-3 py-2 text-xs text-[#3c3c3b]">
                            <p className="font-semibold mb-1">{label}</p>
                            <p><span style={{ color: COLOR_HISTORICO }}>■</span> Vendido: <span className="font-medium">{fmt(f.ventas)}</span></p>
                            <p className="text-gray-400">
                              {f.tickets > 0 ? `≈ ${fmtEtiqueta(f.tickets)} ventas` : 'sin dato de cantidad de ventas'}
                              {f.unidades > 0 ? ` · ${fmtEtiqueta(f.unidades)} unidades` : ''}
                              {f.ticket !== undefined ? ` · ticket ${fmt(f.ticket)}` : ''}
                            </p>
                            {f.nota && <p className="text-gray-400 mt-1">{f.nota}</p>}
                          </div>
                        )
                      }}
                    />
                    <Legend
                      content={() => (
                        <div className="flex items-center justify-center flex-wrap gap-x-4 gap-y-1 text-xs text-[#3c3c3b] mt-2">
                          <span className="flex items-center gap-1.5">
                            <span className="w-3 h-3 rounded-sm inline-block" style={{ background: COLOR_HISTORICO }} />
                            Histórico previo <span className="text-gray-400">({fmt(resumenHistorico.total)} en {historico.length} meses)</span>
                          </span>
                        </div>
                      )}
                    />
                    <Bar dataKey="ventas" name="Ventas (histórico previo)" fill={COLOR_HISTORICO} radius={[3, 3, 0, 0]}>
                      {datosHistCover.map(f => (
                        <Cell key={f.mes} fill={COLOR_HISTORICO} fillOpacity={f.parcial ? 0.45 : 1} />
                      ))}
                      {!esMovil && <LabelList dataKey="ventas" position="top" formatter={fmtEje} style={{ fontSize: 10, fill: '#3c3c3b' }} />}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
                <p className="text-[11px] text-gray-400 mt-2">
                  Ventas anteriores a este sistema. Desde mar 2024 hasta el 14/11/2024 salen del Excel de la caja diaria (lo cobrado en el
                  local y en la web, sin cantidad de ventas ni unidades). Desde el 15/11/2024 salen del respaldo de Cover (detalle
                  por artículo, precio total con IVA, neto de notas de crédito, incluye ventas sin factura). Pueden diferir un
                  poco de lo realmente vendido en los meses del Excel, por ejemplo ventas a cuenta corriente que no pasaron por
                  la caja. Mayo 2024 se ve más claro porque el local abrió el 10/05. Este gráfico muestra todo el período y no cambia con las flechas de arriba.
                </p>
              </>
            )}
          </div>
          )}

          {/* Histórico Cover + sistema */}
          {abiertos.includes('hist_total') && (
          <div style={{ order: abiertos.indexOf('hist_total') }} className="bg-white rounded-lg border border-gray-200 p-3 sm:p-4">
            <h2 className="text-sm font-semibold text-gray-500 uppercase tracking-wide mb-4 flex items-center gap-2">
              <History className="w-4 h-4 text-gray-400" />
              Ventas mes a mes: histórico previo + sistema
            </h2>
            {datosHistSistema.length === 0 ? (
              <p className="text-sm text-gray-400 py-6 text-center">Todavía no hay ventas.</p>
            ) : (
              <>
                <p className="text-xs text-[#3c3c3b] mb-2">
                  Histórico previo: <span className="font-semibold">{fmt(resumenHistSistema.totalCover)}</span> ({resumenHistSistema.mesesCover} meses)
                  {' '}· Sistema: <span className="font-semibold">{fmt(resumenHistSistema.totalSistema)}</span> ({resumenHistSistema.mesesSistema} {resumenHistSistema.mesesSistema === 1 ? 'mes' : 'meses'})
                </p>
                <ResponsiveContainer width="100%" height={altoGrafico}>
                  <BarChart data={datosHistSistema} margin={margenGrafico} barCategoryGap={esMovil ? '12%' : '15%'}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#f0f0f0" />
                    <XAxis
                      dataKey={esMovil ? 'labelCorto' : 'label'}
                      tick={{ fontSize: esMovil ? 10 : 11 }}
                      interval={esMovil ? 2 : 0}
                      angle={esMovil ? 0 : -35}
                      textAnchor={esMovil ? 'middle' : 'end'}
                      height={esMovil ? 28 : 60}
                    />
                    <YAxis tickFormatter={fmtEje} tick={{ fontSize: esMovil ? 10 : 11 }} width={esMovil ? 40 : 60} />
                    <Tooltip
                      content={({ active, payload, label }: any) => {
                        if (!active || !payload || payload.length === 0) return null
                        const f = payload[0].payload as (typeof datosHistSistema)[number]
                        const valor = f.fuente === 'Histórico' ? f.historico : f.sistema
                        const color = f.fuente === 'Histórico' ? COLOR_HISTORICO : COLOR_SISTEMA
                        return (
                          <div className="bg-white border border-gray-200 rounded shadow-sm px-3 py-2 text-xs text-[#3c3c3b]">
                            <p className="font-semibold mb-1">{label}</p>
                            <p><span style={{ color }}>■</span> {f.fuente === 'Histórico' ? 'Histórico previo' : 'Sistema'}: <span className="font-medium">{fmt(Number(valor || 0))}</span></p>
                            <p className="text-gray-400">
                              {f.tickets > 0 ? `${f.fuente === 'Histórico' ? '≈ ' : ''}${fmtEtiqueta(f.tickets)} ventas` : 'sin dato de cantidad de ventas'}{f.enCurso ? ' · mes en curso, a medias' : ''}
                            </p>
                            {f.nota && <p className="text-gray-400 mt-1">{f.nota}</p>}
                          </div>
                        )
                      }}
                    />
                    <Legend
                      content={() => (
                        <div className="flex items-center justify-center flex-wrap gap-x-4 gap-y-1 text-xs text-[#3c3c3b] mt-2">
                          <span className="flex items-center gap-1.5">
                            <span className="w-3 h-3 rounded-sm inline-block" style={{ background: COLOR_HISTORICO }} />
                            Histórico previo (Excel de caja y Cover)
                          </span>
                          <span className="flex items-center gap-1.5">
                            <span className="w-3 h-3 rounded-sm inline-block" style={{ background: COLOR_SISTEMA }} />
                            Sistema
                          </span>
                        </div>
                      )}
                    />
                    {/* Dos columnas con el mismo stackId: cada mes tiene valor en una sola, así la barra queda centrada. */}
                    <Bar dataKey="historico" name="Histórico previo" stackId="hist" fill={COLOR_HISTORICO} radius={[3, 3, 0, 0]}>
                      {datosHistSistema.map(f => (
                        <Cell key={f.mes} fill={COLOR_HISTORICO} fillOpacity={f.parcial ? 0.45 : 1} />
                      ))}
                      {!esMovil && <LabelList dataKey="historico" position="top" formatter={(v: any) => (v ? fmtEje(v) : '')} style={{ fontSize: 10, fill: '#3c3c3b' }} />}
                    </Bar>
                    <Bar dataKey="sistema" name="Sistema" stackId="hist" fill={COLOR_SISTEMA} radius={[3, 3, 0, 0]}>
                      {!esMovil && <LabelList dataKey="sistema" position="top" formatter={(v: any) => (v ? fmtEje(v) : '')} style={{ fontSize: 10, fill: '#3c3c3b' }} />}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
                <p className="text-[11px] text-gray-400 mt-2">
                  Gris: ventas anteriores al sistema (Excel de caja desde mar 2024 hasta el 14/11/2024; Cover desde el 15/11/2024 hasta jun 2026). Verde: ventas del sistema (sin anuladas ni mayoristas),
                  desde que empezó a usarse. Cada mes sale de una sola fuente, así no se duplica nada. El mes en curso está a
                  medias, y mayo 2024 también (el local abrió el 10/05): ambos se ven más claros. Este gráfico muestra todo el período y no cambia con las flechas de arriba.
                </p>
              </>
            )}
          </div>
          )}

          {/* Año contra año: cada mes del año, una barra por año */}
          {abiertos.includes('hist_anios') && (
          <div style={{ order: abiertos.indexOf('hist_anios') }} className="bg-white rounded-lg border border-gray-200 p-3 sm:p-4">
            <h2 className="text-sm font-semibold text-gray-500 uppercase tracking-wide mb-4 flex items-center gap-2">
              <Calendar className="w-4 h-4 text-gray-400" />
              Año contra año: ventas de cada mes
            </h2>
            {seriesAnios.length === 0 ? (
              <p className="text-sm text-gray-400 py-6 text-center">Todavía no hay ventas.</p>
            ) : (
              <>
                <ResponsiveContainer width="100%" height={altoGrafico}>
                  <BarChart data={datosAnios} margin={margenGrafico} barGap={esMovil ? 1 : 2} barCategoryGap={esMovil ? '12%' : '14%'}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#f0f0f0" />
                    <XAxis dataKey="label" tick={{ fontSize: esMovil ? 10 : 12 }} interval={0} />
                    <YAxis tickFormatter={fmtEje} tick={{ fontSize: esMovil ? 10 : 11 }} width={esMovil ? 40 : 60} />
                    <Tooltip
                      content={({ active, payload, label }: any) => {
                        if (!active || !payload || payload.length === 0) return null
                        const f = payload[0].payload as Record<string, string | number | undefined>
                        const mm = String(f.mesNum).padStart(2, '0')
                        const lineas = seriesAnios
                          .map((sa, i) => {
                            const v = f[sa.key]
                            const prev = i > 0 ? f[seriesAnios[i - 1].key] : undefined
                            return { sa, v: v === undefined ? undefined : Number(v), prev: prev === undefined ? undefined : Number(prev) }
                          })
                          .filter(l => l.v !== undefined)
                        return (
                          <div className="bg-white border border-gray-200 rounded shadow-sm px-3 py-2 text-xs text-[#3c3c3b]">
                            <p className="font-semibold mb-1">{label}</p>
                            {lineas.length === 0 && <p className="text-gray-400">Sin datos</p>}
                            {lineas.map(({ sa, v, prev }) => (
                              <p key={sa.key}>
                                <span style={{ color: sa.color }}>■</span> {sa.anio}: <span className="font-medium">{fmt(v as number)}</span>
                                {prev !== undefined && prev > 0 && (
                                  <span className={(v as number) >= prev ? 'text-green-600' : 'text-red-600'}>
                                    {' '}· {(v as number) >= prev ? '+' : ''}{fmtPct((((v as number) - prev) / prev) * 100)} vs {Number(sa.anio) - 1}
                                  </span>
                                )}
                                {`${sa.anio}-${mm}` === mesCorrienteStr && <span className="text-gray-400"> · mes en curso, a medias</span>}
                                {notasMes[`${sa.anio}-${mm}`] && <span className="text-gray-400"> · {notasMes[`${sa.anio}-${mm}`]}</span>}
                              </p>
                            ))}
                          </div>
                        )
                      }}
                    />
                    <Legend
                      content={() => (
                        <div className="flex items-center justify-center flex-wrap gap-x-4 gap-y-1 text-xs text-[#3c3c3b] mt-2">
                          {seriesAnios.map(sa => (
                            <span key={sa.key} className="flex items-center gap-1.5">
                              <span className="w-3 h-3 rounded-sm inline-block" style={{ background: sa.color }} />
                              {sa.anio}
                              <span className="text-gray-400">({fmt(sa.total)} · {sa.meses} {sa.meses === 1 ? 'mes' : 'meses'})</span>
                            </span>
                          ))}
                        </div>
                      )}
                    />
                    {seriesAnios.map(sa => (
                      <Bar key={sa.key} dataKey={sa.key} name={sa.anio} fill={sa.color} radius={[3, 3, 0, 0]}>
                        {datosAnios.map(f => (
                          <Cell
                            key={String(f.mesNum)}
                            fill={sa.color}
                            fillOpacity={(() => { const k = `${sa.anio}-${String(f.mesNum).padStart(2, '0')}`; return k === mesCorrienteStr || parcialesMes.has(k) ? 0.45 : 1 })()}
                          />
                        ))}
                        {!esMovil && <LabelList dataKey={sa.key} position="top" formatter={(v: any) => (v ? fmtEje(v) : '')} style={{ fontSize: 9, fill: '#3c3c3b' }} />}
                      </Bar>
                    ))}
                  </BarChart>
                </ResponsiveContainer>
                <p className="text-[11px] text-gray-400 mt-2">
                  Cada mes del año tiene una barra por año, de la más vieja (clara) a la más nueva (verde), para comparar cómo
                  evolucionó ese mismo mes. Los datos son el histórico previo (Excel de caja y Cover) hasta jun 2026 y los del sistema desde jul 2026. Los
                  meses sin datos quedan vacíos (el historial arranca en mar 2024) y el mes en curso se ve más
                  claro porque está a medias (igual que mayo 2024, cuando el local abrió el 10/05). Pasá el mouse para ver la variación contra el mismo mes del año anterior. Este
                  gráfico muestra todo el período y no cambia con las flechas de arriba.
                </p>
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

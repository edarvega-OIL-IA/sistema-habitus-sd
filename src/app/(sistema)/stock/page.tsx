'use client'

import React, { useEffect, useState } from 'react'
import { createClient } from '@/lib/supabase/client'
import { useRouter } from 'next/navigation'
import { FECHA_MIN, fechaMax, fechaFueraDeRango } from '@/lib/fechaLimites'

// Tope de filas que trae la consulta; si se alcanza, se avisa en pantalla.
const LIMITE_FILAS = 1000

interface MovimientoStock {
  id: number
  fecha_utc: string
  origen_tipo: string | null
  tipo_movimiento_stock: { nombre: string }
  subtipo_movimiento_stock: { nombre: string } | null
  deportista: { nombre: string; apellido: string } | null
  observaciones: string | null
  movimiento_stock_items: { cantidad: number; costo_unitario: number | null; articulo: { nombre: string } }[]
}

// Formato de moneda argentina ($ 1.234,56)
const fmtMoneda = new Intl.NumberFormat('es-AR', { style: 'currency', currency: 'ARS' })

// Costo de un movimiento = suma de cantidad × costo_unitario guardado en cada
// ítem. Los ítems sin costo guardado (artículo sin costo, o movimiento
// automático de venta/compra) no suman y se cuentan aparte.
function costoMovimiento(m: MovimientoStock) {
  const items = m.movimiento_stock_items || []
  let total = 0
  let conCosto = 0
  items.forEach(i => {
    if (i.costo_unitario != null) {
      total += Number(i.cantidad) * Number(i.costo_unitario)
      conCosto++
    }
  })
  return { total, conCosto, sinCosto: items.length - conCosto }
}

export default function StockPage() {
  const router = useRouter()
  const [movimientos, setMovimientos] = useState<MovimientoStock[]>([])
  const [cargando, setCargando] = useState(true)
  const [filtroTipo, setFiltroTipo] = useState('')
  const [filtroTexto, setFiltroTexto] = useState('')
  const [filtroMotivo, setFiltroMotivo] = useState('')
  // Período — mismo selector que Registro de ventas; arranca en el mes en curso.
  const [modoPeriodo, setModoPeriodo] = useState<'dia' | 'mes' | 'anio' | 'libre' | 'todos'>('mes')
  const [fechaRef, setFechaRef] = useState<Date>(new Date())
  const [fechaDesde, setFechaDesde] = useState('')
  const [fechaHasta, setFechaHasta] = useState('')
  const [errFechaDesde, setErrFechaDesde] = useState(false)
  const [errFechaHasta, setErrFechaHasta] = useState(false)
  const [excluirAutomaticos, setExcluirAutomaticos] = useState(true)
  const [eliminando, setEliminando] = useState<number | null>(null)
  const [expandidos, setExpandidos] = useState<Set<number>>(new Set())
  const [errorCarga, setErrorCarga] = useState('')
  const [truncado, setTruncado] = useState(false)

  function getDesdeHasta() {
    if (modoPeriodo === 'todos') return { desde: '', hasta: '' }
    if (modoPeriodo === 'libre') return { desde: fechaDesde, hasta: fechaHasta }
    const y = fechaRef.getFullYear()
    const m = fechaRef.getMonth()
    const d = fechaRef.getDate()
    if (modoPeriodo === 'dia') {
      const s = `${y}-${String(m + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`
      return { desde: s, hasta: s }
    }
    if (modoPeriodo === 'mes') {
      const desde = `${y}-${String(m + 1).padStart(2, '0')}-01`
      const ultimo = new Date(y, m + 1, 0).getDate()
      const hasta = `${y}-${String(m + 1).padStart(2, '0')}-${String(ultimo).padStart(2, '0')}`
      return { desde, hasta }
    }
    return { desde: `${y}-01-01`, hasta: `${y}-12-31` }
  }

  function avanzar() {
    const d = new Date(fechaRef)
    if (modoPeriodo === 'dia') d.setDate(d.getDate() + 1)
    else if (modoPeriodo === 'mes') d.setMonth(d.getMonth() + 1)
    else if (modoPeriodo === 'anio') d.setFullYear(d.getFullYear() + 1)
    setFechaRef(d)
  }

  function retroceder() {
    const d = new Date(fechaRef)
    if (modoPeriodo === 'dia') d.setDate(d.getDate() - 1)
    else if (modoPeriodo === 'mes') d.setMonth(d.getMonth() - 1)
    else if (modoPeriodo === 'anio') d.setFullYear(d.getFullYear() - 1)
    setFechaRef(d)
  }

  function labelFechaRef() {
    if (modoPeriodo === 'dia') return fechaRef.toLocaleDateString('es-AR', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'America/Argentina/Buenos_Aires' })
    if (modoPeriodo === 'mes') return fechaRef.toLocaleDateString('es-AR', { month: 'long', year: 'numeric', timeZone: 'America/Argentina/Buenos_Aires' })
    if (modoPeriodo === 'anio') return fechaRef.getFullYear().toString()
    return ''
  }

  const { desde, hasta } = getDesdeHasta()

  useEffect(() => { cargarMovimientos() }, [excluirAutomaticos, desde, hasta])

  async function cargarMovimientos() {
    const supabase = createClient()
    let consulta = supabase
      .from('movimientos_stock')
      .select(`
        id, fecha_utc, observaciones, origen_tipo,
        tipo_movimiento_stock:tipos_movimiento_stock(nombre),
        subtipo_movimiento_stock:subtipos_movimiento_stock(nombre),
        deportista:deportistas(nombre, apellido),
        movimiento_stock_items(cantidad, costo_unitario, articulo:articulos!movimiento_stock_items_articulo_id_fkey(nombre))
      `)
    // Con "Excluir venta/compra" tildado se piden solo los movimientos manuales
    // (origen_tipo nulo), así los totales de costo cubren todo el historial y no
    // solo los últimos movimientos de venta/compra. Destildado trae TODO
    // (manuales + venta + compra) para seguimiento por artículo.
    if (excluirAutomaticos) consulta = consulta.is('origen_tipo', null)
    // El período se filtra en la consulta (no en pantalla) para que el tope de
    // filas no recorte el rango elegido. fecha_utc es DATE: se compara como texto.
    if (desde) consulta = consulta.gte('fecha_utc', desde)
    if (hasta) consulta = consulta.lte('fecha_utc', hasta)
    const { data, error } = await consulta
      .order('fecha_utc', { ascending: false })
      .limit(LIMITE_FILAS)

    // Antes el error se descartaba en silencio y la pantalla decía "Sin movimientos".
    if (error) {
      console.error('Error al cargar movimientos de stock:', error)
      setErrorCarga(error.message + (error.details ? ' — ' + error.details : '') + (error.hint ? ' (' + error.hint + ')' : ''))
    } else {
      setErrorCarga('')
    }

    setMovimientos((data as any) || [])
    setTruncado((data?.length ?? 0) >= LIMITE_FILAS)
    setCargando(false)
  }

  async function eliminar(id: number, origenTipo: string | null, subtipoNombre: string | undefined) {
    if (origenTipo) return // traba defensiva: nunca debería llegar acá un movimiento automático
    if (subtipoNombre === 'Saldo inicial') return // se insertó con el trigger desactivado; borrarlo descuadraría el stock real
    if (!confirm('¿Eliminar este movimiento? El stock de todos los artículos será revertido.')) return
    setEliminando(id)
    const supabase = createClient()
    const { error } = await supabase.rpc('eliminar_movimiento_stock', { p_movimiento_id: id })
    if (error) {
      alert('Error al eliminar: ' + error.message)
    } else {
      setMovimientos(prev => prev.filter(m => m.id !== id))
    }
    setEliminando(null)
  }

  function toggleExpandir(id: number) {
    setExpandidos(prev => {
      const nuevo = new Set(prev)
      nuevo.has(id) ? nuevo.delete(id) : nuevo.add(id)
      return nuevo
    })
  }

  const movimientosFiltrados = movimientos.filter(m => {
    const esSaldoInicial = m.subtipo_movimiento_stock?.nombre === 'Saldo inicial'
    const matchOrigen = !excluirAutomaticos || (!m.origen_tipo && !esSaldoInicial)
    const matchTipo = !filtroTipo || m.tipo_movimiento_stock?.nombre === filtroTipo
    const matchTexto = !filtroTexto ||
      m.movimiento_stock_items?.some(i => i.articulo?.nombre.toLowerCase().includes(filtroTexto.toLowerCase())) ||
      m.deportista?.apellido.toLowerCase().includes(filtroTexto.toLowerCase()) ||
      m.subtipo_movimiento_stock?.nombre.toLowerCase().includes(filtroTexto.toLowerCase())
    const matchMotivo = !filtroMotivo || m.subtipo_movimiento_stock?.nombre === filtroMotivo
    // fecha_utc y los inputs date son 'YYYY-MM-DD': se comparan como texto.
    const matchFecha = (!desde || m.fecha_utc >= desde) && (!hasta || m.fecha_utc <= hasta)
    return matchOrigen && matchTipo && matchTexto && matchMotivo && matchFecha
  })

  const motivosDisponibles = Array.from(new Set(
    movimientos.map(m => m.subtipo_movimiento_stock?.nombre).filter((n): n is string => !!n)
  )).sort((a, b) => a.localeCompare(b))

  // Totales de costo de lo que se ve en pantalla (respeta todos los filtros).
  const totales = movimientosFiltrados.reduce((acc, m) => {
    const c = costoMovimiento(m)
    const nombre = m.tipo_movimiento_stock?.nombre
    if (nombre === 'Egreso') acc.egresos += c.total
    else if (nombre === 'Ingreso') acc.ingresos += c.total
    if (!m.origen_tipo) acc.sinCosto += c.sinCosto // solo manuales: en venta/compra no se guarda costo
    return acc
  }, { egresos: 0, ingresos: 0, sinCosto: 0 })

  // fecha_utc es tipo DATE (sin hora) — nunca usar new Date() sobre este
  // valor, corre un día para atrás por conversión de huso horario.
  function formatFecha(fecha: string) {
    return fecha.split('-').reverse().join('/')
  }

  function colorTipo(nombre: string) {
    if (nombre === 'Ingreso') return 'text-[#00a19a] font-medium'
    if (nombre === 'Egreso') return 'text-red-500 font-medium'
    return 'text-gray-500 font-medium'
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h1 className="text-xl font-semibold text-[#3c3c3b]">Movimientos de stock</h1>
        <button onClick={() => router.push('/stock/nuevo')}
          className="px-4 py-2 bg-[#00a19a] text-white rounded-lg text-sm font-medium hover:bg-[#008f89]">
          + Nuevo movimiento
        </button>
      </div>

      {/* Filtros */}
      <div className="bg-white rounded-lg border border-gray-200 p-4 space-y-4">
        {/* Período */}
        <div className="flex flex-wrap items-center gap-2">
          {(['dia', 'mes', 'anio', 'libre'] as const).map(m => (
            <div key={m} className="flex items-center">
              {m !== 'libre' && modoPeriodo === m && (
                <button onClick={retroceder} className="w-7 h-7 flex items-center justify-center rounded-l border border-r-0 border-gray-300 hover:bg-gray-100 text-gray-600 text-sm">‹</button>
              )}
              <button
                onClick={() => {
                  if (m === 'libre') { setFechaDesde(desde); setFechaHasta(hasta) }
                  setModoPeriodo(m)
                }}
                className={`px-3 py-1.5 text-sm font-medium border transition-colors ${
                  modoPeriodo === m ? 'bg-[#00a19a] text-white border-[#00a19a]' : 'bg-white text-gray-600 border-gray-300 hover:bg-gray-50'
                } ${m !== 'libre' && modoPeriodo === m ? '' : 'rounded'}`}
              >
                {modoPeriodo === m && m !== 'libre' ? labelFechaRef() : m === 'dia' ? 'Día' : m === 'mes' ? 'Mes' : m === 'anio' ? 'Año' : 'Libre'}
              </button>
              {m !== 'libre' && modoPeriodo === m && (
                <button onClick={avanzar} className="w-7 h-7 flex items-center justify-center rounded-r border border-l-0 border-gray-300 hover:bg-gray-100 text-gray-600 text-sm">›</button>
              )}
            </div>
          ))}
          <button
            onClick={() => setModoPeriodo('todos')}
            className={`px-3 py-1.5 text-sm font-medium border rounded transition-colors ${
              modoPeriodo === 'todos' ? 'bg-[#00a19a] text-white border-[#00a19a]' : 'bg-white text-gray-500 border-gray-300 hover:bg-gray-50'
            }`}
          >
            Todos
          </button>
          {modoPeriodo !== 'todos' && (
            <div className="flex flex-col gap-1 ml-2">
              <div className="flex items-center gap-2">
                <input type="date" value={desde}
                  onChange={e => { setFechaDesde(e.target.value); setFechaHasta(hasta); setModoPeriodo('libre') }}
                  min={FECHA_MIN} max={fechaMax()}
                  onBlur={e => {
                    if (fechaFueraDeRango(e.target.value)) { setFechaDesde(''); setErrFechaDesde(true) }
                    else setErrFechaDesde(false)
                  }}
                  className={`px-2 py-1.5 border rounded text-sm focus:outline-none focus:ring-2 focus:ring-[#00a19a] ${errFechaDesde && !fechaDesde && modoPeriodo === 'libre' ? 'border-red-500' : 'border-gray-300'}`} />
                <span className="text-gray-400 text-sm">—</span>
                <input type="date" value={hasta}
                  onChange={e => { setFechaHasta(e.target.value); setFechaDesde(desde); setModoPeriodo('libre') }}
                  min={FECHA_MIN} max={fechaMax()}
                  onBlur={e => {
                    if (fechaFueraDeRango(e.target.value)) { setFechaHasta(''); setErrFechaHasta(true) }
                    else setErrFechaHasta(false)
                  }}
                  className={`px-2 py-1.5 border rounded text-sm focus:outline-none focus:ring-2 focus:ring-[#00a19a] ${errFechaHasta && !fechaHasta && modoPeriodo === 'libre' ? 'border-red-500' : 'border-gray-300'}`} />
              </div>
              {errFechaDesde && !fechaDesde && modoPeriodo === 'libre' && (
                <p className="text-xs text-red-600">Desde: fecha fuera de rango, revisá el año</p>
              )}
              {errFechaHasta && !fechaHasta && modoPeriodo === 'libre' && (
                <p className="text-xs text-red-600">Hasta: fecha fuera de rango, revisá el año</p>
              )}
            </div>
          )}
        </div>

        <div className="flex flex-wrap gap-4 items-end">
        <div>
          <label className="block text-xs text-gray-500 mb-1">Tipo</label>
          <select value={filtroTipo} onChange={e => setFiltroTipo(e.target.value)}
            className="h-8 px-2 border border-gray-300 rounded text-sm focus:outline-none focus:border-[#00a19a]">
            <option value="">Todos</option>
            <option value="Ingreso">Ingreso</option>
            <option value="Egreso">Egreso</option>
            <option value="Ajuste">Ajuste</option>
          </select>
        </div>
        <div>
          <label className="block text-xs text-gray-500 mb-1">Motivo</label>
          <select value={filtroMotivo} onChange={e => setFiltroMotivo(e.target.value)}
            className="h-8 px-2 border border-gray-300 rounded text-sm focus:outline-none focus:border-[#00a19a]">
            <option value="">Todos</option>
            {motivosDisponibles.map(n => <option key={n} value={n}>{n}</option>)}
          </select>
        </div>
        <div className="flex-1 min-w-[200px]">
          <label className="block text-xs text-gray-500 mb-1">Buscar artículo o deportista</label>
          <input type="text" value={filtroTexto} onChange={e => setFiltroTexto(e.target.value)}
            placeholder="Nombre del artículo o deportista..."
            className="w-full h-8 px-3 border border-gray-300 rounded text-sm focus:outline-none focus:border-[#00a19a]" />
        </div>
        <label className="flex items-center gap-2 text-sm text-gray-600 whitespace-nowrap pb-1.5">
          <input type="checkbox" checked={excluirAutomaticos}
            onChange={e => setExcluirAutomaticos(e.target.checked)}
            className="w-4 h-4 accent-[#00a19a]" />
          Excluir venta/compra
        </label>
        <button onClick={() => {
            setFiltroTipo(''); setFiltroTexto(''); setFiltroMotivo('')
            setFechaDesde(''); setFechaHasta(''); setErrFechaDesde(false); setErrFechaHasta(false)
            setModoPeriodo('mes'); setFechaRef(new Date())
          }}
          className="h-8 px-3 border border-gray-300 rounded text-sm text-gray-500 hover:bg-gray-50">
          Limpiar
        </button>
        </div>
      </div>

      {/* Totales de costo (de lo filtrado) */}
      <div className="bg-white rounded-lg border border-gray-200 px-4 py-3 flex flex-wrap gap-x-8 gap-y-1 items-baseline">
        <div className="flex items-baseline gap-2">
          <span className="text-xs text-gray-500 uppercase">Costo egresos</span>
          <span className="text-base font-semibold text-red-500">{fmtMoneda.format(totales.egresos)}</span>
        </div>
        <div className="flex items-baseline gap-2">
          <span className="text-xs text-gray-500 uppercase">Costo ingresos</span>
          <span className="text-base font-semibold text-[#00a19a]">{fmtMoneda.format(totales.ingresos)}</span>
        </div>
        {totales.sinCosto > 0 && (
          <span className="text-xs text-amber-600">
            {totales.sinCosto} artículo{totales.sinCosto > 1 ? 's' : ''} sin costo guardado: no suma{totales.sinCosto > 1 ? 'n' : ''}
          </span>
        )}
      </div>

      {truncado && (
        <div className="bg-amber-50 border border-amber-200 text-amber-700 rounded-lg px-4 py-3 text-sm">
          Se muestran solo los {LIMITE_FILAS} movimientos más recientes del período. Acotá el período para ver el resto.
        </div>
      )}

      {errorCarga && (
        <div className="bg-red-50 border border-red-200 text-red-700 rounded-lg px-4 py-3 text-sm">
          No se pudieron cargar los movimientos: {errorCarga}
        </div>
      )}

      {/* Listado */}
      <div className="bg-white rounded-lg border border-gray-200 overflow-hidden">
        {cargando ? (
          <div className="p-8 text-center text-gray-400 text-sm">Cargando...</div>
        ) : movimientosFiltrados.length === 0 ? (
          <div className="p-8 text-center text-gray-400 text-sm">Sin movimientos registrados</div>
        ) : (
          <table className="w-full text-sm">
            <thead className="bg-gray-50 text-xs text-gray-500 uppercase border-b border-gray-200">
              <tr>
                <th className="px-4 py-3 text-left">Fecha</th>
                <th className="px-4 py-3 text-center">Tipo</th>
                <th className="px-4 py-3 text-center">Motivo</th>
                <th className="px-4 py-3 text-left">Artículos</th>
                <th className="px-4 py-3 text-right">Costo</th>
                <th className="px-4 py-3 text-left">Deportista / Obs.</th>
                <th className="px-4 py-3 text-center w-32">Acciones</th>
              </tr>
            </thead>
            <tbody>
              {movimientosFiltrados.map(m => {
                const items = m.movimiento_stock_items || []
                const expandido = expandidos.has(m.id)
                const resumen = items.length === 1
                  ? `${items[0].articulo?.nombre} (${items[0].cantidad})`
                  : `${items.length} artículos`
                const esManual = !m.origen_tipo && m.subtipo_movimiento_stock?.nombre !== 'Saldo inicial'
                const costo = costoMovimiento(m)

                return (
                  <React.Fragment key={m.id}>
                    <tr key={m.id} className="border-t border-gray-100 hover:bg-gray-50">
                      <td className="px-4 py-3 text-gray-500 whitespace-nowrap">{formatFecha(m.fecha_utc)}</td>
                      <td className={`px-4 py-3 text-center ${colorTipo(m.tipo_movimiento_stock?.nombre)}`}>
                        {m.tipo_movimiento_stock?.nombre}
                      </td>
                      <td className="px-4 py-3 text-center text-gray-500">
                        {m.subtipo_movimiento_stock?.nombre
                          ?? (m.origen_tipo === 'orden_compra' ? 'Compra' : m.origen_tipo ? m.origen_tipo.charAt(0).toUpperCase() + m.origen_tipo.slice(1) : '—')}
                      </td>
                      <td className="px-4 py-3 text-[#3c3c3b]">
                        <button onClick={() => items.length > 1 && toggleExpandir(m.id)}
                          className={`text-left ${items.length > 1 ? 'hover:text-[#00a19a] cursor-pointer' : ''}`}>
                          {resumen}
                          {items.length > 1 && (
                            <span className="ml-1 text-gray-400">{expandido ? '▲' : '▼'}</span>
                          )}
                        </button>
                      </td>
                      <td className="px-4 py-3 text-right whitespace-nowrap text-[#3c3c3b]">
                        {costo.conCosto === 0 ? (
                          <span className="text-gray-300">—</span>
                        ) : (
                          <span title={costo.sinCosto > 0 ? `${costo.sinCosto} artículo(s) sin costo guardado` : undefined}>
                            {fmtMoneda.format(costo.total)}{costo.sinCosto > 0 ? ' *' : ''}
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-gray-500 text-xs">
                        {m.deportista
                          ? `${m.deportista.apellido}, ${m.deportista.nombre}`
                          : m.observaciones ?? '—'}
                      </td>
                      <td className="px-4 py-3 text-center">
                        <div className="flex gap-3 justify-center">
                          <button onClick={() => esManual && router.push(`/stock/${m.id}`)}
                            disabled={!esManual}
                            className="text-xs text-[#00a19a] hover:underline disabled:text-gray-300 disabled:no-underline disabled:cursor-not-allowed">
                            Editar
                          </button>
                          <button onClick={() => eliminar(m.id, m.origen_tipo, m.subtipo_movimiento_stock?.nombre)}
                            disabled={!esManual || eliminando === m.id}
                            className="text-xs text-red-500 hover:underline disabled:opacity-50 disabled:cursor-not-allowed">
                            {eliminando === m.id ? '...' : 'Eliminar'}
                          </button>
                        </div>
                      </td>
                    </tr>
                    {expandido && items.map((item, idx) => (
                      <tr key={`${m.id}-${idx}`} className="bg-gray-50 border-t border-gray-100">
                        <td colSpan={2}></td>
                        <td></td>
                        <td className="px-4 py-2 text-xs text-gray-600 pl-8">
                          — {item.articulo?.nombre}
                        </td>
                        <td className="px-4 py-2 text-xs text-gray-500 text-right whitespace-nowrap">
                          {item.costo_unitario != null
                            ? fmtMoneda.format(Number(item.cantidad) * Number(item.costo_unitario))
                            : '—'}
                        </td>
                        <td className="px-4 py-2 text-xs text-gray-500">{item.cantidad} u.</td>
                        <td></td>
                      </tr>
                    ))}
                  </React.Fragment>
                )
              })}
            </tbody>
          </table>
        )}
      </div>

      <div className="text-xs text-gray-400 text-right">
        {movimientosFiltrados.length} movimiento{movimientosFiltrados.length !== 1 ? 's' : ''}
      </div>
    </div>
  )
}

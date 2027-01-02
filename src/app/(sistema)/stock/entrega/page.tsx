// Ruta destino: C:\Users\Usuario\Documents\sistema-habitus-sd\src\app\(sistema)\stock\entrega\page.tsx
'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import { createClient } from '@/lib/supabase/client'

type Articulo = { id: number; nombre: string; codigo_interno: string | null; codigo_barra: string | null; haystack: string }
type Sucursal = { id: number; nombre: string }
type Item = { articulo_id: number; cantidad: number }

const SUCURSAL_LOCAL = 1
const TAM = 1000

const normalizar = (t: string) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()

async function traerStock(sucursalId: number) {
  const supabase = createClient()
  const mapa = new Map<number, number>()
  for (let desde = 0; ; desde += TAM) {
    const { data, error } = await supabase
      .from('articulo_stock')
      .select('articulo_id, stock_actual')
      .eq('sucursal_id', sucursalId)
      .order('id')
      .range(desde, desde + TAM - 1)
    if (error) throw new Error('No se pudo leer el stock: ' + error.message)
    for (const f of data || []) mapa.set(f.articulo_id, Number(f.stock_actual) || 0)
    if (!data || data.length < TAM) return mapa
  }
}

async function traerFotos() {
  const supabase = createClient()
  const mapa = new Map<number, string>()
  for (let desde = 0; ; desde += TAM) {
    const { data, error } = await supabase
      .from('articulo_imagenes')
      .select('articulo_id, url, es_principal, orden')
      .order('articulo_id')
      .order('es_principal', { ascending: false })
      .order('orden')
      .range(desde, desde + TAM - 1)
    if (error) return mapa // sin fotos la pantalla funciona igual
    for (const f of data || []) if (!mapa.has(f.articulo_id)) mapa.set(f.articulo_id, f.url)
    if (!data || data.length < TAM) return mapa
  }
}

function Miniatura({ url }: { url?: string }) {
  return url
    // eslint-disable-next-line @next/next/no-img-element
    ? <img src={url} alt="" loading="lazy" className="w-12 h-12 shrink-0 rounded border border-gray-200 bg-white object-contain" />
    : <span aria-hidden className="w-12 h-12 shrink-0 rounded border border-gray-200 bg-gray-50 flex items-center justify-center text-gray-300">📦</span>
}

export default function EntregaGimnasioPage() {
  const [sucursales, setSucursales] = useState<Sucursal[]>([])
  const [destino, setDestino] = useState(0)
  const [catalogo, setCatalogo] = useState<Articulo[]>([])
  const [stockLocal, setStockLocal] = useState(new Map<number, number>())
  const [stockGym, setStockGym] = useState(new Map<number, number>())
  const [fotos, setFotos] = useState(new Map<number, string>())
  const [items, setItems] = useState<Item[]>([])
  const [query, setQuery] = useState('')
  const [observaciones, setObservaciones] = useState('')
  const [cargando, setCargando] = useState(true)
  const [guardando, setGuardando] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [exito, setExito] = useState<string | null>(null)

  useEffect(() => {
    async function cargar() {
      const supabase = createClient()
      try {
        const { data: suc, error: sucError } = await supabase
          .from('sucursales').select('id, nombre').eq('activo', true).neq('id', SUCURSAL_LOCAL).order('nombre')
        if (sucError) throw new Error(sucError.message)
        setSucursales(suc || [])
        if (suc?.length) setDestino(suc[0].id)

        const todos: Articulo[] = []
        for (let desde = 0; ; desde += TAM) {
          const { data, error: catError } = await supabase
            .from('articulos')
            .select('id, nombre, codigo_interno, codigo_barra')
            .eq('activo', true)
            .eq('es_combo', false)
            .order('id')
            .range(desde, desde + TAM - 1)
          if (catError) throw new Error(catError.message)
          for (const a of data || []) {
            todos.push({ ...a, haystack: normalizar([a.nombre, a.codigo_interno, a.codigo_barra].filter(Boolean).join(' ')) })
          }
          if (!data || data.length < TAM) break
        }
        setCatalogo(todos)
        traerFotos().then(setFotos)
        setStockLocal(await traerStock(SUCURSAL_LOCAL))
      } catch (e) {
        setError(e instanceof Error ? e.message : 'No se pudo cargar la pantalla')
      } finally {
        setCargando(false)
      }
    }
    cargar()
  }, [])

  const cargarGym = useCallback(async (id: number) => {
    try {
      setStockGym(await traerStock(id))
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No se pudo leer el stock del gimnasio')
    }
  }, [])

  useEffect(() => { if (destino) cargarGym(destino) }, [destino, cargarGym])

  const porId = useMemo(() => new Map(catalogo.map(a => [a.id, a])), [catalogo])

  const resultados = useMemo(() => {
    const tokens = normalizar(query.trim()).split(/\s+/).filter(Boolean)
    if (!tokens.length) return []
    return catalogo
      .filter(a => tokens.every(t => a.haystack.includes(t)))
      .sort((a, b) => a.nombre.localeCompare(b.nombre))
      .slice(0, 40)
  }, [query, catalogo])

  const enGimnasio = useMemo(
    () => catalogo
      .filter(a => (stockGym.get(a.id) ?? 0) !== 0)
      .sort((a, b) => a.nombre.localeCompare(b.nombre)),
    [catalogo, stockGym]
  )

  function agregar(a: Articulo) {
    setQuery('')
    setExito(null)
    if ((stockLocal.get(a.id) ?? 0) < 1) { setError(`Sin stock en el local: ${a.nombre}`); return }
    setError(null)
    setItems(prev => prev.some(i => i.articulo_id === a.id)
      ? prev.map(i => i.articulo_id === a.id ? { ...i, cantidad: i.cantidad + 1 } : i)
      : [...prev, { articulo_id: a.id, cantidad: 1 }])
  }

  function onKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'Escape') { setQuery(''); return }
    if (e.key !== 'Enter') return
    e.preventDefault()
    const v = query.trim().toLowerCase()
    const exacto = catalogo.find(a => a.codigo_barra?.toLowerCase() === v || a.codigo_interno?.toLowerCase() === v)
    const elegido = exacto ?? (resultados.length === 1 ? resultados[0] : null)
    if (elegido) agregar(elegido)
  }

  const nombreDestino = sucursales.find(s => s.id === destino)?.nombre ?? ''
  const hayInvalidos = items.some(i => !Number.isInteger(i.cantidad) || i.cantidad < 1 || i.cantidad > (stockLocal.get(i.articulo_id) ?? 0))
  const unidades = items.reduce((s, i) => s + (i.cantidad || 0), 0)

  async function confirmar() {
    if (!destino || !items.length || hayInvalidos) return
    if (!window.confirm(`¿Entregar ${unidades} unidades a ${nombreDestino}? Se descuentan del local.`)) return
    setGuardando(true)
    setError(null)
    const supabase = createClient()
    const { error: rpcError } = await supabase.rpc('entregar_mercaderia', {
      p_destino: destino,
      p_items: items,
      p_observaciones: observaciones || null,
    })
    if (rpcError) {
      setError('No se pudo registrar la entrega: ' + rpcError.message)
    } else {
      setExito(`Entrega registrada: ${unidades} unidades a ${nombreDestino}`)
      setItems([])
      setObservaciones('')
      try {
        setStockLocal(await traerStock(SUCURSAL_LOCAL))
      } catch (e) {
        setError(e instanceof Error ? e.message : 'No se pudo actualizar el stock')
      }
      await cargarGym(destino)
    }
    setGuardando(false)
  }

  const inputClass = 'w-full px-3 py-2 border border-gray-300 rounded text-sm focus:outline-none focus:ring-2 focus:ring-[#00a19a]'

  if (cargando) return <div className="max-w-2xl mx-auto mt-10 text-center text-gray-400 text-sm">Cargando...</div>

  return (
    <div className="max-w-3xl mx-auto space-y-6">
      <h1 className="text-xl font-semibold text-[#3c3c3b]">Entrega a gimnasios</h1>

      {exito && <div className="bg-[#e8f7f6] border border-[#00a19a] rounded-lg px-4 py-3 text-sm text-[#00796b]">✓ {exito}</div>}
      {error && <div className="bg-red-50 border border-red-200 rounded-lg px-4 py-3 text-sm text-red-700">{error}</div>}

      {!sucursales.length ? (
        <p className="text-sm text-gray-500">Todavía no hay ningún gimnasio cargado como sucursal.</p>
      ) : (
        <>
          <div className="bg-white rounded-lg border border-gray-200 p-6 space-y-5">
            <label className="block text-sm font-medium text-gray-700">
              Destino
              <select value={destino} disabled={guardando} onChange={e => setDestino(Number(e.target.value))} className={`${inputClass} mt-1`}>
                {sucursales.map(s => <option key={s.id} value={s.id}>{s.nombre}</option>)}
              </select>
            </label>

            <div className="relative">
              <label className="block text-sm font-medium text-gray-700 mb-1" htmlFor="buscar">Agregar producto</label>
              <input id="buscar" type="text" value={query} autoComplete="off" autoFocus
                onChange={e => setQuery(e.target.value)} onKeyDown={onKeyDown}
                placeholder="Escanear código o buscar por nombre..."
                className="w-full h-11 px-4 border-2 border-[#00a19a] rounded-lg text-sm focus:outline-none bg-white" />
              {resultados.length > 0 && (
                <div className="absolute z-20 w-full bg-white border border-gray-200 rounded-lg shadow-lg mt-1 max-h-64 overflow-y-auto">
                  {resultados.map(a => (
                    <button key={a.id} type="button" onClick={() => agregar(a)}
                      className="w-full flex items-center gap-3 text-left px-4 py-2 hover:bg-[#e8f7f6] border-b border-gray-100 last:border-0">
                      <Miniatura url={fotos.get(a.id)} />
                      <div>
                        <div className="text-sm font-medium text-[#3c3c3b]">{a.nombre}</div>
                        <div className="text-xs text-gray-400">Local: {stockLocal.get(a.id) ?? 0} · Gimnasio: {stockGym.get(a.id) ?? 0}</div>
                      </div>
                    </button>
                  ))}
                </div>
              )}
            </div>

            {items.length > 0 && (
              <div className="border border-gray-200 rounded-lg overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="bg-gray-50 text-xs text-gray-500 uppercase">
                    <tr>
                      <th className="px-3 py-2 text-left">Producto</th>
                      <th className="px-3 py-2 text-center">Local</th>
                      <th className="px-3 py-2 text-center">Gimnasio</th>
                      <th className="px-3 py-2 text-center w-24">Entrego</th>
                      <th className="w-10"></th>
                    </tr>
                  </thead>
                  <tbody>
                    {items.map(i => {
                      const local = stockLocal.get(i.articulo_id) ?? 0
                      const mal = !Number.isInteger(i.cantidad) || i.cantidad < 1 || i.cantidad > local
                      return (
                        <tr key={i.articulo_id} className="border-t border-gray-100">
                          <td className="px-3 py-2 text-[#3c3c3b]">
                            <div className="flex items-center gap-3"><Miniatura url={fotos.get(i.articulo_id)} />{porId.get(i.articulo_id)?.nombre}</div>
                          </td>
                          <td className="px-3 py-2 text-center text-gray-500">{local}</td>
                          <td className="px-3 py-2 text-center text-gray-500">{stockGym.get(i.articulo_id) ?? 0}</td>
                          <td className="px-3 py-2">
                            <input type="number" min="1" max={local} value={i.cantidad || ''}
                              aria-label={`Cantidad de ${porId.get(i.articulo_id)?.nombre}`}
                              onChange={e => setItems(prev => prev.map(x => x.articulo_id === i.articulo_id ? { ...x, cantidad: Number(e.target.value) } : x))}
                              className={`w-full text-center border rounded px-2 py-1 text-sm focus:outline-none ${mal ? 'border-red-500' : 'border-gray-300 focus:border-[#00a19a]'}`} />
                          </td>
                          <td className="px-2 py-2 text-center">
                            <button type="button" aria-label="Quitar" onClick={() => setItems(prev => prev.filter(x => x.articulo_id !== i.articulo_id))}
                              className="text-gray-300 hover:text-red-500">✕</button>
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            )}

            <label className="block text-sm font-medium text-gray-700">
              Observaciones
              <textarea value={observaciones} onChange={e => setObservaciones(e.target.value)} rows={2} className={`${inputClass} mt-1`} />
            </label>

            <button type="button" onClick={confirmar} disabled={guardando || !items.length || hayInvalidos}
              className="px-5 py-2.5 rounded-lg text-sm font-medium bg-[#00a19a] text-white disabled:opacity-50">
              {guardando ? 'Registrando...' : `Registrar entrega${unidades ? ` (${unidades} u.)` : ''}`}
            </button>
          </div>

          <div className="bg-white rounded-lg border border-gray-200 p-6">
            <h2 className="text-sm font-semibold text-[#3c3c3b] mb-3">Stock en {nombreDestino}</h2>
            {!enGimnasio.length ? (
              <p className="text-sm text-gray-500">Sin mercadería por ahora.</p>
            ) : (
              <ul className="divide-y divide-gray-100 text-sm">
                {enGimnasio.map(a => (
                  <li key={a.id} className="flex items-center gap-3 py-2">
                    <Miniatura url={fotos.get(a.id)} />
                    <span className="flex-1 text-[#3c3c3b]">{a.nombre}</span>
                    <span className="font-medium">{stockGym.get(a.id)}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </>
      )}
    </div>
  )
}

// Ruta destino: C:\Users\Usuario\Documents\sistema-habitus-sd\src\app\gimnasio\page.tsx
'use client'

import { useCallback, useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { createClient } from '@/lib/supabase/client'

type Producto = { id: number; nombre: string; precio: number | null; stock: number; imagen: string | null }
type Venta = {
  id: number; fecha: string; hora: string; nombre: string; cantidad: number; precio: number
  comision_pct: number; usuario: string; anulada: boolean; anulada_por: string | null; puede_anular: boolean
}
type Panel = {
  sucursal: { id: number; nombre: string }
  sucursales: { id: number; nombre: string }[] | null
  es_personal: boolean
  hoy: string
  desde: string
  productos: Producto[]
  ventas: Venta[]
}

const pesos = new Intl.NumberFormat('es-AR', { style: 'currency', currency: 'ARS', maximumFractionDigits: 0 })
const normalizar = (t: string) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()

function sumarDias(fecha: string, dias: number) {
  const d = new Date(fecha + 'T00:00:00Z')
  d.setUTCDate(d.getUTCDate() + dias)
  return d.toISOString().slice(0, 10)
}
const fechaCorta = (f: string) => `${f.slice(8, 10)}/${f.slice(5, 7)}`

function Foto({ url }: { url: string | null }) {
  return url
    // eslint-disable-next-line @next/next/no-img-element
    ? <img src={url} alt="" loading="lazy" className="w-16 h-16 shrink-0 rounded border border-gray-200 bg-white object-contain" />
    : <span aria-hidden className="w-16 h-16 shrink-0 rounded border border-gray-200 bg-gray-50 flex items-center justify-center text-gray-300 text-xl">📦</span>
}

export default function GimnasioPage() {
  const router = useRouter()
  const [panel, setPanel] = useState<Panel | null>(null)
  const [sucursal, setSucursal] = useState<number | null>(null)
  const [semana, setSemana] = useState<string | null>(null)
  const [vista, setVista] = useState<'vender' | 'ventas'>('vender')
  const [query, setQuery] = useState('')
  const [elegido, setElegido] = useState<Producto | null>(null)
  const [cantidad, setCantidad] = useState(1)
  const [ocupado, setOcupado] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [aviso, setAviso] = useState<string | null>(null)

  const cargar = useCallback(async () => {
    const supabase = createClient()
    const { data, error: rpcError } = await supabase.rpc('gimnasio_panel', { p_sucursal: sucursal, p_semana: semana })
    if (rpcError) { setError('No se pudieron cargar los datos: ' + rpcError.message); return }
    setPanel(data as Panel)
  }, [sucursal, semana])

  // Recarga también al volver a la pestaña: el celular puede quedar abierto horas
  useEffect(() => {
    cargar()
    const alVolver = () => { if (document.visibilityState === 'visible') cargar() }
    document.addEventListener('visibilitychange', alVolver)
    return () => document.removeEventListener('visibilitychange', alVolver)
  }, [cargar])

  async function salir() {
    await createClient().auth.signOut()
    router.push('/login')
    router.refresh()
  }

  async function vender() {
    if (!panel || !elegido) return
    setOcupado(true)
    setError(null)
    const { error: rpcError } = await createClient().rpc('gimnasio_vender', {
      p_sucursal: panel.sucursal.id, p_articulo: elegido.id, p_cantidad: cantidad,
    })
    if (rpcError) {
      setError('No se registró la venta: ' + rpcError.message)
    } else {
      setAviso(`Venta registrada: ${cantidad} × ${elegido.nombre}`)
      setQuery('')
    }
    setElegido(null)
    setSemana(null)
    await cargar()
    setOcupado(false)
  }

  async function anular(v: Venta) {
    if (!window.confirm(`¿Anular la venta de ${v.cantidad} × ${v.nombre}? El producto vuelve al stock.`)) return
    setOcupado(true)
    setError(null)
    setAviso(null)
    const { error: rpcError } = await createClient().rpc('gimnasio_anular', { p_venta: v.id })
    if (rpcError) setError('No se pudo anular: ' + rpcError.message)
    else setAviso('Venta anulada')
    await cargar()
    setOcupado(false)
  }

  if (!panel) {
    return (
      <div className="max-w-xl mx-auto p-4 text-center text-sm">
        {error ? <p className="text-red-700">{error}</p> : <p className="text-gray-400">Cargando...</p>}
        <button type="button" onClick={salir} className="mt-4 underline text-gray-500">Salir</button>
      </div>
    )
  }

  const tokens = normalizar(query.trim()).split(/\s+/).filter(Boolean)
  const productos = panel.productos.filter(p => tokens.every(t => normalizar(p.nombre).includes(t)))
  const validas = panel.ventas.filter(v => !v.anulada)
  const vendido = validas.reduce((s, v) => s + v.precio * v.cantidad, 0)
  const comision = validas.reduce((s, v) => s + v.precio * v.cantidad * v.comision_pct / 100, 0)
  const esSemanaActual = sumarDias(panel.desde, 7) > panel.hoy
  const pestana = (activa: boolean) =>
    `flex-1 py-3 text-sm font-medium border-b-2 ${activa ? 'border-[#00a19a] text-[#00a19a]' : 'border-transparent text-gray-500'}`

  return (
    <div className="max-w-xl mx-auto pb-10">
      <header className="bg-white px-4 pt-3 sticky top-0 z-10 border-b border-gray-200">
        <div className="flex items-center justify-between gap-3">
          {panel.sucursales && panel.sucursales.length > 1 ? (
            <select value={panel.sucursal.id} onChange={e => setSucursal(Number(e.target.value))}
              aria-label="Gimnasio" className="font-semibold text-[#3c3c3b] bg-white">
              {panel.sucursales.map(s => <option key={s.id} value={s.id}>{s.nombre}</option>)}
            </select>
          ) : (
            <h1 className="font-semibold text-[#3c3c3b]">{panel.sucursal.nombre}</h1>
          )}
          <div className="flex gap-3 text-sm text-gray-500">
            {panel.es_personal && <button type="button" onClick={() => router.push('/dashboard')} className="underline">Sistema</button>}
            <button type="button" onClick={salir} className="underline">Salir</button>
          </div>
        </div>
        <nav className="flex mt-2">
          <button type="button" onClick={() => { setVista('vender'); setSemana(null) }} className={pestana(vista === 'vender')}>Vender</button>
          <button type="button" onClick={() => setVista('ventas')} className={pestana(vista === 'ventas')}>Ventas</button>
        </nav>
      </header>

      <div className="p-4 space-y-3">
        {aviso && <div role="status" className="bg-[#e8f7f6] border border-[#00a19a] rounded-lg px-4 py-3 text-sm text-[#00796b]">✓ {aviso}</div>}
        {error && <div role="alert" className="bg-red-50 border border-red-200 rounded-lg px-4 py-3 text-sm text-red-700">{error}</div>}

        {vista === 'vender' ? (
          <>
            <input type="search" value={query} onChange={e => setQuery(e.target.value)} aria-label="Buscar producto"
              placeholder="Buscar producto..."
              className="w-full h-12 px-4 border border-gray-300 rounded-lg bg-white text-base focus:outline-none focus:border-[#00a19a]" />
            {!productos.length && <p className="text-sm text-gray-500 text-center py-6">No hay productos para mostrar.</p>}
            {productos.map(p => {
              const sin = p.stock < 1
              return (
                <button key={p.id} type="button" disabled={sin}
                  onClick={() => { setElegido(p); setCantidad(1); setAviso(null); setError(null) }}
                  className="w-full flex items-center gap-3 bg-white rounded-lg border border-gray-200 p-3 text-left disabled:opacity-50">
                  <Foto url={p.imagen} />
                  <span className="flex-1 min-w-0">
                    <span className="block text-sm text-[#3c3c3b]">{p.nombre}</span>
                    <span className="block text-base font-semibold text-[#3c3c3b]">{p.precio ? pesos.format(p.precio) : 'Sin precio'}</span>
                  </span>
                  <span className={`text-xs shrink-0 ${sin ? 'text-red-600' : 'text-gray-500'}`}>{sin ? 'Sin stock' : `Stock ${p.stock}`}</span>
                </button>
              )
            })}
          </>
        ) : (
          <>
            <div className="flex items-center justify-between bg-white rounded-lg border border-gray-200">
              <button type="button" aria-label="Semana anterior" onClick={() => setSemana(sumarDias(panel.desde, -7))} className="px-5 py-3">‹</button>
              <span className="text-sm text-[#3c3c3b]">Semana del {fechaCorta(panel.desde)} al {fechaCorta(sumarDias(panel.desde, 6))}</span>
              <button type="button" aria-label="Semana siguiente" disabled={esSemanaActual}
                onClick={() => setSemana(sumarDias(panel.desde, 7))} className="px-5 py-3 disabled:opacity-30">›</button>
            </div>

            <dl className="bg-white rounded-lg border border-gray-200 p-4 text-sm space-y-2">
              <div className="flex justify-between"><dt className="text-gray-500">Vendido</dt><dd>{pesos.format(vendido)}</dd></div>
              <div className="flex justify-between"><dt className="text-gray-500">Comisión del gimnasio</dt><dd>{pesos.format(comision)}</dd></div>
              <div className="flex justify-between text-base font-semibold border-t border-gray-100 pt-2">
                <dt>A transferir a Hábitus</dt><dd className="text-[#00a19a]">{pesos.format(vendido - comision)}</dd>
              </div>
            </dl>

            {!panel.ventas.length && <p className="text-sm text-gray-500 text-center py-6">Sin ventas en esta semana.</p>}
            {panel.ventas.map(v => (
              <div key={v.id} className={`bg-white rounded-lg border border-gray-200 p-3 ${v.anulada ? 'opacity-60' : ''}`}>
                <div className="flex justify-between gap-3 text-sm text-[#3c3c3b]">
                  <span className={v.anulada ? 'line-through' : ''}>{v.cantidad} × {v.nombre}</span>
                  <span className={`font-semibold shrink-0 ${v.anulada ? 'line-through' : ''}`}>{pesos.format(v.precio * v.cantidad)}</span>
                </div>
                <div className="flex justify-between items-center gap-3 mt-1 text-xs text-gray-500">
                  <span>
                    {v.fecha === panel.hoy ? 'Hoy' : fechaCorta(v.fecha)} {v.hora} · {v.usuario}
                    {v.anulada && ` · Anulada por ${v.anulada_por}`}
                  </span>
                  {v.puede_anular && (
                    <button type="button" disabled={ocupado} onClick={() => anular(v)} className="text-red-600 underline px-2 py-1">Anular</button>
                  )}
                </div>
              </div>
            ))}
          </>
        )}
      </div>

      {elegido && (
        <div className="fixed inset-0 z-20 bg-black/40 flex items-end justify-center" onClick={() => !ocupado && setElegido(null)}>
          <div role="dialog" aria-modal="true" aria-label="Confirmar venta"
            className="bg-white w-full max-w-xl rounded-t-2xl p-5 space-y-4" onClick={e => e.stopPropagation()}>
            <div className="flex items-center gap-3">
              <Foto url={elegido.imagen} />
              <p className="text-sm text-[#3c3c3b]">{elegido.nombre}</p>
            </div>
            <div className="flex items-center justify-center gap-6">
              <button type="button" aria-label="Restar uno" disabled={cantidad <= 1} onClick={() => setCantidad(c => c - 1)}
                className="w-12 h-12 rounded-full border border-gray-300 text-2xl disabled:opacity-30">−</button>
              <span className="text-2xl font-semibold w-10 text-center">{cantidad}</span>
              <button type="button" aria-label="Sumar uno" disabled={cantidad >= elegido.stock} onClick={() => setCantidad(c => c + 1)}
                className="w-12 h-12 rounded-full border border-gray-300 text-2xl disabled:opacity-30">+</button>
            </div>
            <button type="button" onClick={vender} disabled={ocupado || !elegido.precio}
              className="w-full h-12 rounded-lg bg-[#00a19a] text-white font-medium disabled:opacity-50">
              {ocupado ? 'Registrando...' : `Confirmar venta ${pesos.format((elegido.precio ?? 0) * cantidad)}`}
            </button>
            <button type="button" disabled={ocupado} onClick={() => setElegido(null)} className="w-full text-sm text-gray-500 py-1">Cancelar</button>
          </div>
        </div>
      )}
    </div>
  )
}

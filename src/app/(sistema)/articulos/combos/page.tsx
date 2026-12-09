// Ruta destino: C:\Users\Usuario\Documents\sistema-habitus-sd\src\app\(sistema)\articulos\combos\page.tsx
//
// Administrar Combos (menú Artículos). Un combo es una fila de `articulos` con
// es_combo = true (rubro "Combos") y su contenido vive en `articulo_combo_items`
// (combo_id, articulo_id, cantidad). El combo NO tiene stock propio: su stock es
// el menor de floor(stock del componente ÷ cantidad) entre sus componentes (mismo
// cálculo que la vista articulos_catalogo_web). Al venderse, un trigger de la base
// (fn_expandir_combo_stock) descuenta el stock de los componentes.
//
// Costo y peso del combo los recalcula la base solos (suma de los componentes).
// La composición de un combo que ya se vendió no se puede cambiar (trigger).
'use client'

import { useEffect, useMemo, useState } from 'react'
import { createClient } from '@/lib/supabase/client'
import Link from 'next/link'
import { Search, ArrowLeft, ImageOff, Plus, Trash2, Pencil } from 'lucide-react'
import ImagenesArticulo from '@/components/articulos/ImagenesArticulo'
import { revalidarTienda } from '@/lib/tienda/revalidarTienda'

interface Combo {
  id: number
  nombre: string
  precio_local: number
  precio_web: number | null
  precio_oferta_web: number | null
  costo_sin_iva: number
  peso_kg: number | null
  disponible_local: boolean
  disponible_web: boolean
  activo: boolean
}

interface ItemCombo {
  combo_id: number
  articulo_id: number
  cantidad: number
}

interface ArticuloMini {
  id: number
  nombre: string
  codigo_interno: string | null
  codigo_barra: string | null
  precio_local: number
  precio_web: number | null
  precio_oferta_web: number | null
  tasa_iva_id: number
}

interface Componente {
  articulo_id: number
  cantidad: number
}

interface EditorState {
  id: number | null // null = combo nuevo (todavía sin guardar)
  nombre: string
  precio: string
  local: boolean
  web: boolean
  activo: boolean
  componentes: Componente[]
  yaVendido: boolean // con ventas, la composición queda bloqueada (trigger de la base)
}

const TAMANO_PAGINA = 1000

// Supabase corta cada consulta en 1.000 filas sin avisar: se pagina con orden estable.
async function traerTodo(armar: (desde: number, hasta: number) => PromiseLike<{ data: any[] | null; error: any }>): Promise<any[]> {
  const filas: any[] = []
  for (let desde = 0; ; desde += TAMANO_PAGINA) {
    const { data, error } = await armar(desde, desde + TAMANO_PAGINA - 1)
    if (error) throw error
    filas.push(...(data || []))
    if (!data || data.length < TAMANO_PAGINA) break
  }
  return filas
}

function normalizar(s: string): string {
  return s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
}

const fmtPrecio = (n: number) => '$' + n.toLocaleString('es-AR', { minimumFractionDigits: 0, maximumFractionDigits: 2 })

// Acepta "35000", "35.000", "35000,50" y "35.000,50".
function parsePrecio(s: string): number {
  const limpio = s.trim().replace(/\s/g, '').replace('$', '')
  if (!limpio) return NaN
  if (limpio.includes(',')) return Number(limpio.replace(/\./g, '').replace(',', '.'))
  if (/^\d{1,3}(\.\d{3})+$/.test(limpio)) return Number(limpio.replace(/\./g, ''))
  return Number(limpio)
}

// Precio con el que se vende hoy un artículo en la tienda (mismo criterio que la vista).
function precioWebDe(a: ArticuloMini | undefined): number {
  if (!a) return 0
  return a.precio_oferta_web ?? a.precio_web ?? a.precio_local
}

export default function AdministrarCombosPage() {
  const [cargando, setCargando] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [combos, setCombos] = useState<Combo[]>([])
  const [itemsPorCombo, setItemsPorCombo] = useState<Map<number, ItemCombo[]>>(new Map())
  const [catalogo, setCatalogo] = useState<ArticuloMini[]>([])
  const [stockMap, setStockMap] = useState<Map<number, number>>(new Map())
  const [imagenMap, setImagenMap] = useState<Map<number, string>>(new Map())
  const [rubroComboId, setRubroComboId] = useState<number | null>(null)

  const [busqueda, setBusqueda] = useState('')
  const [estadoFiltro, setEstadoFiltro] = useState('activos') // activos | inactivos | todos

  const [editor, setEditor] = useState<EditorState | null>(null)
  const [busquedaComp, setBusquedaComp] = useState('')
  const [guardando, setGuardando] = useState(false)
  const [errorEditor, setErrorEditor] = useState<string | null>(null)
  const [avisoEditor, setAvisoEditor] = useState<string | null>(null)

  useEffect(() => { cargar() }, [])

  async function cargar() {
    const supabase = createClient()
    try {
      const [combosData, itemsData, catalogoData, stockData, imagenesData, rubroRes] = await Promise.all([
        traerTodo((a, b) => supabase.from('articulos')
          .select('id, nombre, precio_local, precio_web, precio_oferta_web, costo_sin_iva, peso_kg, disponible_local, disponible_web, activo')
          .eq('es_combo', true).order('id').range(a, b)),
        traerTodo((a, b) => supabase.from('articulo_combo_items')
          .select('combo_id, articulo_id, cantidad').order('id').range(a, b)),
        traerTodo((a, b) => supabase.from('articulos')
          .select('id, nombre, codigo_interno, codigo_barra, precio_local, precio_web, precio_oferta_web, tasa_iva_id')
          .eq('activo', true).eq('es_combo', false).order('id').range(a, b)),
        traerTodo((a, b) => supabase.from('articulo_stock')
          .select('articulo_id, stock_actual').eq('sucursal_id', 1).order('id').range(a, b)),
        traerTodo((a, b) => supabase.from('articulo_imagenes')
          .select('articulo_id, url, es_principal').order('id').range(a, b)),
        supabase.from('rubros').select('id').eq('nombre', 'Combos').maybeSingle(),
      ])

      const mapItems = new Map<number, ItemCombo[]>()
      for (const it of itemsData as ItemCombo[]) {
        if (!mapItems.has(it.combo_id)) mapItems.set(it.combo_id, [])
        mapItems.get(it.combo_id)!.push({ combo_id: it.combo_id, articulo_id: it.articulo_id, cantidad: Number(it.cantidad) })
      }

      const mapImagen = new Map<number, string>()
      for (const img of imagenesData) {
        if (img.es_principal || !mapImagen.has(img.articulo_id)) mapImagen.set(img.articulo_id, img.url)
      }

      setCombos((combosData as Combo[]).map(c => ({ ...c, precio_local: Number(c.precio_local) })))
      setItemsPorCombo(mapItems)
      setCatalogo((catalogoData as ArticuloMini[]).sort((x, y) => x.nombre.localeCompare(y.nombre, 'es')))
      setStockMap(new Map<number, number>(stockData.map((s: any) => [s.articulo_id, Number(s.stock_actual)])))
      setImagenMap(mapImagen)
      setRubroComboId(rubroRes.data?.id ?? null)
    } catch (err: any) {
      setError(err.message || String(err))
    } finally {
      setCargando(false)
    }
  }

  const nombreDe = useMemo(() => {
    const m = new Map<number, string>(catalogo.map(a => [a.id, a.nombre]))
    return (id: number) => m.get(id) ?? `Artículo #${id}`
  }, [catalogo])

  // Stock del combo: el menor de floor(stock ÷ cantidad) entre sus componentes.
  // Si algún componente está en cero, el combo queda en cero ("Sin stock").
  function calcularStock(items: { articulo_id: number; cantidad: number }[]) {
    if (items.length === 0) return { stock: 0, limitante: null as number | null }
    let minimo = Infinity
    let limitante: number | null = null
    for (const it of items) {
      const disponible = Math.floor(Math.max(stockMap.get(it.articulo_id) ?? 0, 0) / it.cantidad)
      if (disponible < minimo) { minimo = disponible; limitante = it.articulo_id }
    }
    return { stock: minimo, limitante }
  }

  async function toggleCampo(id: number, campo: 'disponible_local' | 'disponible_web', valorActual: boolean) {
    const supabase = createClient()
    setCombos(prev => prev.map(c => c.id === id ? { ...c, [campo]: !valorActual } : c))
    const { error: updError } = await supabase.from('articulos').update({ [campo]: !valorActual }).eq('id', id)
    if (updError) {
      setCombos(prev => prev.map(c => c.id === id ? { ...c, [campo]: valorActual } : c))
      const etiqueta = campo === 'disponible_web' ? 'Visible en tienda' : 'Disponible en local'
      setError(`No se pudo actualizar "${etiqueta}": ` + updError.message)
    } else {
      revalidarTienda()
    }
  }

  function abrirNuevo() {
    setErrorEditor(null)
    setAvisoEditor(null)
    setBusquedaComp('')
    // Local y tienda arrancan sin tildar: se publica a propósito, con el combo ya armado.
    setEditor({ id: null, nombre: '', precio: '', local: false, web: false, activo: true, componentes: [], yaVendido: false })
  }

  async function abrirEditar(c: Combo) {
    setErrorEditor(null)
    setAvisoEditor(null)
    setBusquedaComp('')
    const supabase = createClient()
    const { count } = await supabase.from('venta_items').select('id', { count: 'exact', head: true }).eq('articulo_id', c.id)
    setEditor({
      id: c.id,
      nombre: c.nombre,
      precio: String(c.precio_local).replace('.', ','),
      local: c.disponible_local,
      web: c.disponible_web,
      activo: c.activo,
      componentes: (itemsPorCombo.get(c.id) || []).map(i => ({ articulo_id: i.articulo_id, cantidad: i.cantidad })),
      yaVendido: (count ?? 0) > 0,
    })
  }

  function cerrarEditor() {
    setEditor(null)
    cargar() // refresca miniaturas, precios y stock
  }

  function agregarComponente(articuloId: number) {
    setEditor(prev => {
      if (!prev || prev.yaVendido) return prev
      const existe = prev.componentes.find(c => c.articulo_id === articuloId)
      return {
        ...prev,
        componentes: existe
          ? prev.componentes.map(c => c.articulo_id === articuloId ? { ...c, cantidad: c.cantidad + 1 } : c)
          : [...prev.componentes, { articulo_id: articuloId, cantidad: 1 }],
      }
    })
    setBusquedaComp('')
  }

  function cambiarCantidad(articuloId: number, valor: string) {
    const n = Math.max(1, Math.floor(Number(valor) || 1))
    setEditor(prev => prev ? { ...prev, componentes: prev.componentes.map(c => c.articulo_id === articuloId ? { ...c, cantidad: n } : c) } : prev)
  }

  function quitarComponente(articuloId: number) {
    setEditor(prev => prev ? { ...prev, componentes: prev.componentes.filter(c => c.articulo_id !== articuloId) } : prev)
  }

  // Guarda el contenido sin dejar nunca el combo vacío: primero inserta/actualiza
  // los componentes que quedan y recién después borra los que se sacaron.
  async function guardarComponentes(comboId: number, comps: Componente[]): Promise<string | null> {
    const supabase = createClient()
    const { error: errUpsert } = await supabase.from('articulo_combo_items').upsert(
      comps.map(c => ({ combo_id: comboId, articulo_id: c.articulo_id, cantidad: c.cantidad })),
      { onConflict: 'combo_id,articulo_id' }
    )
    if (errUpsert) return errUpsert.message
    const ids = comps.map(c => c.articulo_id)
    const { error: errDelete } = await supabase.from('articulo_combo_items')
      .delete().eq('combo_id', comboId).not('articulo_id', 'in', `(${ids.join(',')})`)
    return errDelete ? errDelete.message : null
  }

  const sumaComponentes = useMemo(() => {
    if (!editor) return 0
    return editor.componentes.reduce((s, c) => s + c.cantidad * precioWebDe(catalogo.find(a => a.id === c.articulo_id)), 0)
  }, [editor, catalogo])

  async function guardar() {
    if (!editor) return
    setErrorEditor(null)
    setAvisoEditor(null)

    const nombre = editor.nombre.trim()
    const precio = parsePrecio(editor.precio)
    if (nombre.length < 3) return setErrorEditor('Escribí el nombre del combo (mínimo 3 letras).')
    if (!Number.isFinite(precio) || precio <= 0) return setErrorEditor('Escribí el precio del combo (mayor a cero).')
    if (editor.componentes.length === 0) return setErrorEditor('Agregá al menos un artículo al combo.')
    if (editor.id === null && rubroComboId === null) return setErrorEditor('No se encontró el rubro "Combos" en la base.')

    // Con descuento: la tienda muestra el precio normal (suma de componentes) tachado.
    // Sin descuento: precio único. El precio del local es siempre el del combo.
    const hayDescuento = sumaComponentes > precio + 0.005
    const campos = {
      nombre,
      precio_local: precio,
      precio_web: hayDescuento ? sumaComponentes : precio,
      precio_oferta_web: hayDescuento ? precio : null,
      disponible_local: editor.local,
      disponible_web: editor.web,
      activo: editor.activo,
    }

    setGuardando(true)
    const supabase = createClient()
    try {
      let comboId = editor.id

      if (comboId === null) {
        const primero = catalogo.find(a => a.id === editor.componentes[0].articulo_id)
        if (!primero) throw new Error('No se encontró el primer artículo del combo en el catálogo.')
        const { data: nuevo, error: errNuevo } = await supabase.from('articulos')
          .insert({ ...campos, es_combo: true, rubro_id: rubroComboId, tasa_iva_id: primero.tasa_iva_id })
          .select('id').single()
        if (errNuevo) throw new Error('No se pudo crear el combo: ' + errNuevo.message)
        comboId = nuevo.id
        // Desde acá el combo existe: si falla algo más, reintentar edita este mismo combo (no crea otro).
        setEditor(prev => prev ? { ...prev, id: comboId } : prev)
      } else {
        const { error: errUpd } = await supabase.from('articulos').update(campos).eq('id', comboId)
        if (errUpd) throw new Error('No se pudo guardar el combo: ' + errUpd.message)
      }

      if (!editor.yaVendido) {
        const errComp = await guardarComponentes(comboId!, editor.componentes)
        if (errComp) throw new Error('El combo se guardó pero no sus artículos: ' + errComp)
      }

      revalidarTienda()
      await cargar()
      setAvisoEditor(editor.id === null
        ? 'Combo creado. Ahora podés subir las fotos acá abajo.'
        : 'Cambios guardados.')
    } catch (err: any) {
      setErrorEditor(err.message || String(err))
    } finally {
      setGuardando(false)
    }
  }

  const combosVisibles = useMemo(() => {
    const tokens = normalizar(busqueda).trim().split(/\s+/).filter(Boolean)
    return combos.filter(c => {
      if (estadoFiltro === 'activos' && !c.activo) return false
      if (estadoFiltro === 'inactivos' && c.activo) return false
      if (tokens.length > 0) {
        const haystack = normalizar(c.nombre + ' ' + (itemsPorCombo.get(c.id) || []).map(i => nombreDe(i.articulo_id)).join(' '))
        if (!tokens.every(t => haystack.includes(t))) return false
      }
      return true
    })
  }, [combos, busqueda, estadoFiltro, itemsPorCombo, nombreDe])

  const resultadosComp = useMemo(() => {
    const tokens = normalizar(busquedaComp).trim().split(/\s+/).filter(Boolean)
    if (tokens.length === 0) return []
    return catalogo
      .filter(a => {
        const haystack = normalizar([a.nombre, a.codigo_interno, a.codigo_barra].filter(Boolean).join(' '))
        return tokens.every(t => haystack.includes(t))
      })
      .slice(0, 40)
  }, [busquedaComp, catalogo])

  if (cargando) return <p className="text-sm text-gray-500">Cargando combos...</p>

  const stockEditor = editor ? calcularStock(editor.componentes) : null

  return (
    <div>
      <div className="mb-6 flex items-end justify-between gap-3">
        <div>
          <Link href="/articulos" className="text-xs text-gray-400 hover:text-[#00a19a] flex items-center gap-1 mb-1">
            <ArrowLeft className="w-3 h-3" /> Volver a Artículos
          </Link>
          <h1 className="text-xl font-semibold text-[#3c3c3b]">Administrar combos</h1>
        </div>
        <button onClick={abrirNuevo}
          className="bg-[#00a19a] text-white px-4 py-2 rounded text-sm hover:bg-[#008f89] transition-colors flex items-center gap-1.5">
          <Plus className="w-4 h-4" /> Nuevo combo
        </button>
      </div>

      {error && (
        <div className="rounded-lg border px-4 py-3 flex items-center justify-between gap-3 mb-4 bg-red-50 border-red-200 text-red-700">
          <p className="text-sm font-medium">{error}</p>
          <button onClick={() => setError(null)} className="opacity-50 hover:opacity-100 text-lg leading-none">✕</button>
        </div>
      )}

      {/* Filtros */}
      <div className="bg-white rounded-lg border border-gray-200 p-4 mb-4">
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div className="md:col-span-2">
            <label className="block text-xs font-medium text-gray-600 mb-1">Buscar</label>
            <div className="relative">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400 w-4 h-4" />
              <input type="text" placeholder="Nombre del combo o de alguno de sus artículos"
                value={busqueda} onChange={e => setBusqueda(e.target.value)}
                className="w-full pl-10 pr-3 py-2 border border-gray-300 rounded text-sm focus:outline-none focus:ring-2 focus:ring-[#00a19a]" />
            </div>
          </div>
          <div>
            <label className="block text-xs font-medium text-gray-600 mb-1">Estado</label>
            <select value={estadoFiltro} onChange={e => setEstadoFiltro(e.target.value)}
              className="w-full px-3 py-2 border border-gray-300 rounded text-sm focus:outline-none focus:ring-2 focus:ring-[#00a19a]">
              <option value="activos">Activos</option>
              <option value="inactivos">Inactivos</option>
              <option value="todos">Todos</option>
            </select>
          </div>
        </div>
        <p className="text-xs text-gray-500 mt-3">
          {combosVisibles.length} {combosVisibles.length === 1 ? 'combo' : 'combos'}
        </p>
      </div>

      {/* Grilla de combos */}
      {combosVisibles.length === 0 ? (
        <div className="bg-white rounded-lg border border-gray-200 p-8 text-center text-sm text-gray-500">
          {combos.length === 0 ? 'Todavía no hay combos. Armá el primero con "Nuevo combo".' : 'No se encontraron combos con los filtros aplicados.'}
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3">
          {combosVisibles.map(c => {
            const items = itemsPorCombo.get(c.id) || []
            const { stock, limitante } = calcularStock(items)
            const sinStock = stock <= 0
            const imagen = imagenMap.get(c.id)
            const enOferta = c.precio_oferta_web !== null && c.precio_web !== null && c.precio_oferta_web < c.precio_web
            return (
              <div key={c.id} className={`bg-white rounded-lg border border-gray-200 overflow-hidden flex flex-col ${c.activo ? '' : 'opacity-60'}`}>
                <button onClick={() => abrirEditar(c)} className="aspect-square bg-[#f5f5f4] flex items-center justify-center relative group">
                  {imagen ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={imagen} alt="" className="w-full h-full object-cover" />
                  ) : (
                    <ImageOff className="w-8 h-8 text-gray-300" />
                  )}
                  {!imagen && (
                    <span className="absolute top-1.5 left-1.5 bg-amber-500 text-white text-[9px] font-semibold px-1.5 py-0.5 rounded">SIN FOTOS</span>
                  )}
                  {!c.activo && (
                    <span className="absolute top-1.5 right-1.5 bg-gray-500 text-white text-[9px] font-semibold px-1.5 py-0.5 rounded">INACTIVO</span>
                  )}
                </button>
                <div className="p-2.5 flex flex-col gap-1.5 flex-1">
                  <p className="text-xs font-medium text-[#3c3c3b] leading-snug">{c.nombre}</p>
                  <ul className="text-[11px] text-gray-500 space-y-0.5">
                    {items.length === 0 && <li className="text-red-500">Sin artículos cargados</li>}
                    {items.map(i => {
                      const sinStockComp = (stockMap.get(i.articulo_id) ?? 0) < i.cantidad
                      return (
                        <li key={i.articulo_id} className={sinStockComp ? 'text-red-500' : ''}>
                          {i.cantidad} × {nombreDe(i.articulo_id)}
                        </li>
                      )
                    })}
                  </ul>
                  <div className="flex items-baseline gap-1.5 flex-wrap">
                    <span className="text-sm font-semibold text-[#3c3c3b]">{fmtPrecio(c.precio_local)}</span>
                    {enOferta && <span className="text-[11px] text-gray-400 line-through">{fmtPrecio(c.precio_web as number)}</span>}
                  </div>
                  <div className="flex items-end justify-between gap-2 mt-auto pt-1">
                    <div className="flex flex-col gap-1.5">
                      <label className="flex items-center gap-1.5 text-[11px] text-gray-500 cursor-pointer">
                        <input type="checkbox" checked={c.disponible_local}
                          onChange={() => toggleCampo(c.id, 'disponible_local', c.disponible_local)}
                          className="rounded border-gray-300 text-[#00a19a] focus:ring-[#00a19a]" />
                        Disponible en local
                      </label>
                      <label className="flex items-center gap-1.5 text-[11px] text-gray-500 cursor-pointer">
                        <input type="checkbox" checked={c.disponible_web}
                          onChange={() => toggleCampo(c.id, 'disponible_web', c.disponible_web)}
                          className="rounded border-gray-300 text-[#00a19a] focus:ring-[#00a19a]" />
                        Visible en tienda
                      </label>
                    </div>
                    <div
                      title={sinStock
                        ? (limitante ? `Sin stock — limita: ${nombreDe(limitante)}` : 'Sin stock')
                        : (limitante ? `Limita: ${nombreDe(limitante)}` : '')}
                      className={`shrink-0 min-w-[2.75rem] rounded-md border px-2 py-0.5 text-center leading-none ${
                        sinStock ? 'border-red-300 bg-red-50 text-red-600' : 'border-green-300 bg-green-50 text-green-700'
                      }`}
                    >
                      <span className="block text-[8px] font-medium uppercase tracking-wider opacity-70">{sinStock ? 'Sin stock' : 'Stock'}</span>
                      <span className="block text-xl font-semibold tabular-nums mt-0.5">{stock}</span>
                    </div>
                  </div>
                  <button onClick={() => abrirEditar(c)}
                    className="mt-1.5 flex items-center justify-center gap-1.5 border border-gray-300 rounded py-1 text-xs text-gray-600 hover:bg-gray-50">
                    <Pencil className="w-3 h-3" /> Editar combo
                  </button>
                </div>
              </div>
            )
          })}
        </div>
      )}

      {/* Modal de alta / edición */}
      {editor && (
        <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-lg border border-gray-200 w-full max-w-2xl max-h-[90vh] overflow-y-auto">
            <div className="p-4 border-b border-gray-200 flex items-center justify-between sticky top-0 bg-white z-10">
              <h2 className="text-sm font-semibold text-[#3c3c3b]">{editor.id === null ? 'Nuevo combo' : 'Editar combo'}</h2>
              <button onClick={cerrarEditor} className="text-gray-400 hover:text-gray-600 text-sm">Cerrar</button>
            </div>

            <div className="p-4 space-y-4">
              {errorEditor && <div className="rounded border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{errorEditor}</div>}
              {avisoEditor && <div className="rounded border border-green-200 bg-green-50 px-3 py-2 text-sm text-green-700">{avisoEditor}</div>}

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-gray-600 mb-1">Nombre del combo</label>
                  <input type="text" value={editor.nombre}
                    onChange={e => setEditor({ ...editor, nombre: e.target.value })}
                    placeholder="Ej: Combo 2 Creatina Micronizada - 200 gr"
                    className="w-full px-3 py-2 border border-gray-300 rounded text-sm focus:outline-none focus:ring-2 focus:ring-[#00a19a]" />
                </div>
                <div>
                  <label className="block text-xs font-medium text-gray-600 mb-1">Precio del combo ($)</label>
                  <input type="text" inputMode="decimal" value={editor.precio}
                    onChange={e => setEditor({ ...editor, precio: e.target.value })}
                    placeholder="Ej: 35000"
                    className="w-full px-3 py-2 border border-gray-300 rounded text-sm focus:outline-none focus:ring-2 focus:ring-[#00a19a]" />
                </div>
              </div>

              {/* Contenido del combo */}
              <div>
                <label className="block text-xs font-medium text-gray-600 mb-1">Artículos del combo</label>
                {editor.yaVendido ? (
                  <p className="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded px-3 py-2 mb-2">
                    Este combo ya tiene ventas: su contenido no se puede cambiar (para devolver el stock correcto en una anulación).
                    Si necesitás otro contenido, creá un combo nuevo y desactivá este.
                  </p>
                ) : (
                  <div className="relative mb-2">
                    <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400 w-4 h-4" />
                    <input type="text" value={busquedaComp} onChange={e => setBusquedaComp(e.target.value)}
                      placeholder="Buscar artículo para agregar (nombre, código interno o de barras)"
                      className="w-full pl-10 pr-3 py-2 border border-gray-300 rounded text-sm focus:outline-none focus:ring-2 focus:ring-[#00a19a]" />
                    {busquedaComp.trim() !== '' && (
                      <div className="absolute z-20 mt-1 w-full bg-white border border-gray-200 rounded-lg shadow-lg max-h-64 overflow-y-auto">
                        {resultadosComp.length === 0 ? (
                          <p className="px-3 py-2 text-sm text-gray-400">Sin resultados para «{busquedaComp}»</p>
                        ) : resultadosComp.map(a => (
                          <button key={a.id} type="button" onClick={() => agregarComponente(a.id)}
                            className="w-full text-left px-3 py-2 text-sm hover:bg-gray-50 flex items-center justify-between gap-2">
                            <span className="text-[#3c3c3b]">{a.nombre}</span>
                            <span className="text-xs text-gray-400 shrink-0">stock {stockMap.get(a.id) ?? 0}</span>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                {editor.componentes.length === 0 ? (
                  <p className="text-xs text-gray-400">Todavía no agregaste artículos.</p>
                ) : (
                  <div className="border border-gray-200 rounded divide-y divide-gray-100">
                    {editor.componentes.map(c => (
                      <div key={c.articulo_id} className="px-3 py-2 flex items-center gap-3">
                        <input type="number" min={1} step={1} value={c.cantidad} disabled={editor.yaVendido}
                          onChange={e => cambiarCantidad(c.articulo_id, e.target.value)}
                          className="w-16 px-2 py-1 border border-gray-300 rounded text-sm text-center disabled:bg-gray-50 focus:outline-none focus:ring-2 focus:ring-[#00a19a]" />
                        <span className="text-xs text-gray-400">×</span>
                        <span className="flex-1 text-sm text-[#3c3c3b]">{nombreDe(c.articulo_id)}</span>
                        <span className={`text-xs ${(stockMap.get(c.articulo_id) ?? 0) < c.cantidad ? 'text-red-500' : 'text-gray-400'}`}>
                          stock {stockMap.get(c.articulo_id) ?? 0}
                        </span>
                        {!editor.yaVendido && (
                          <button type="button" onClick={() => quitarComponente(c.articulo_id)} title="Quitar del combo"
                            className="text-gray-400 hover:text-red-500">
                            <Trash2 className="w-4 h-4" />
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Resumen de precio y stock */}
              {editor.componentes.length > 0 && (
                <div className="rounded border border-gray-200 bg-gray-50 px-3 py-2 text-xs text-gray-600 space-y-0.5">
                  <p>Suma de los artículos sueltos (precio en la tienda): <b>{fmtPrecio(sumaComponentes)}</b></p>
                  {Number.isFinite(parsePrecio(editor.precio)) && parsePrecio(editor.precio) > 0 && (
                    sumaComponentes > parsePrecio(editor.precio) + 0.005 ? (
                      <p>Ahorro del cliente: <b>{fmtPrecio(sumaComponentes - parsePrecio(editor.precio))}</b> — la tienda va a mostrar {fmtPrecio(sumaComponentes)} tachado.</p>
                    ) : (
                      <p>El combo no tiene descuento: la tienda muestra un solo precio.</p>
                    )
                  )}
                  {stockEditor && (
                    <p>Stock disponible del combo: <b className={stockEditor.stock <= 0 ? 'text-red-600' : 'text-green-700'}>{stockEditor.stock}</b>
                      {stockEditor.limitante && <> — limita: {nombreDe(stockEditor.limitante)}</>}</p>
                  )}
                </div>
              )}

              <div className="flex flex-wrap gap-x-6 gap-y-2">
                <label className="flex items-center gap-1.5 text-sm text-gray-600 cursor-pointer">
                  <input type="checkbox" checked={editor.local} onChange={e => setEditor({ ...editor, local: e.target.checked })}
                    className="rounded border-gray-300 text-[#00a19a] focus:ring-[#00a19a]" />
                  Disponible en local
                </label>
                <label className="flex items-center gap-1.5 text-sm text-gray-600 cursor-pointer">
                  <input type="checkbox" checked={editor.web} onChange={e => setEditor({ ...editor, web: e.target.checked })}
                    className="rounded border-gray-300 text-[#00a19a] focus:ring-[#00a19a]" />
                  Visible en tienda
                </label>
                <label className="flex items-center gap-1.5 text-sm text-gray-600 cursor-pointer">
                  <input type="checkbox" checked={editor.activo} onChange={e => setEditor({ ...editor, activo: e.target.checked })}
                    className="rounded border-gray-300 text-[#00a19a] focus:ring-[#00a19a]" />
                  Activo
                </label>
              </div>

              <div className="flex justify-end">
                <button onClick={guardar} disabled={guardando}
                  className="bg-[#00a19a] text-white px-5 py-2 rounded text-sm hover:bg-[#008f89] transition-colors disabled:opacity-50">
                  {guardando ? 'Guardando...' : editor.id === null ? 'Crear combo' : 'Guardar cambios'}
                </button>
              </div>

              {/* Fotos: mismo componente que Artículos / Actualizar fotos (necesita el combo ya creado) */}
              <div className="border-t border-gray-200 pt-4">
                {editor.id === null ? (
                  <p className="text-xs text-gray-400">Primero creá el combo; después vas a poder subir las fotos.</p>
                ) : (
                  <ImagenesArticulo articuloId={editor.id} />
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

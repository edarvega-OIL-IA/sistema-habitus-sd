'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { useEffect, useMemo, useState } from 'react'
import { Menu, X, ChevronDown } from 'lucide-react'
import { createClient } from '@/lib/supabase/client'

// Pantallas con cosas "para atender": si una entrada del menú tiene `pendiente`,
// se le muestra un punto rojo cuando hay pendientes de ese tipo (ver cargar()
// más abajo). Para sumar otra pantalla: agregar su clave acá, su consulta en
// cargar() y la propiedad `pendiente` en la entrada del menú.
type ClavePendiente = 'avisos' | 'pedidos'
type NavHijo = { label: string; href: string; pendiente?: ClavePendiente }
type NavItem = {
  label: string
  icon: string
  href?: string
  children?: NavHijo[]
}

const nav: NavItem[] = [
  { label: 'Dashboard', href: '/dashboard', icon: '⊞' },
  { label: 'Caja', href: '/cierre-turno', icon: '🔒' },
  { label: 'Ventas', href: '/ventas', icon: '🛒' },
  { label: 'Registro Ventas', href: '/ventas/registro', icon: '🧾' },
  {
    label: 'Pedidos',
    icon: '🌐',
    children: [
      { label: 'Pedidos Web', href: '/pedidos-web', pendiente: 'pedidos' },
      { label: 'Avisos Stock', href: '/avisos-stock', pendiente: 'avisos' },
    ],
  },
  { label: 'Presupuestos', href: '/presupuestos', icon: '📋' },
  {
    label: 'Clientes',
    icon: '👥',
    children: [
      { label: 'Listado', href: '/clientes' },
      { label: 'Cuenta Corriente', href: '/clientes/cuenta-corriente' },
    ],
  },
  { label: 'Mayoristas', href: '/mayoristas', icon: '🏷️' },
  { label: 'Fiscalización', href: '/fiscalizacion', icon: '⚠️' },
  { label: 'Movimientos', href: '/movimientos', icon: '💰' },
  { label: 'Obligaciones', href: '/obligaciones', icon: '📇' },
  {
    label: 'Artículos',
    icon: '📦',
    children: [
      { label: 'Administrar Artículos', href: '/articulos' },
      { label: 'Administrar Combos', href: '/articulos/combos' },
      { label: 'Actualizar Precios', href: '/articulos/precios' },
      { label: 'Actualizar Fotos', href: '/articulos/fotos' },
      { label: 'Historial de Artículos', href: '/articulos/historial' },
      { label: 'Movimientos de Stock', href: '/stock' },
      { label: 'Entrega a gimnasios', href: '/stock/entrega' },
      { label: 'Ventas de gimnasios', href: '/gimnasio' },
    ],
  },
  {
    label: 'Compras',
    icon: '🚚',
    children: [
      { label: 'Órdenes de Compra', href: '/compras' },
      { label: 'Sugerencia de Compra', href: '/compras/sugerencia' },
    ],
  },
  {
    label: 'Reportes',
    icon: '📊',
    children: [
      { label: 'Gráficos', href: '/reportes' },
      { label: 'Ventas', href: '/reportes/ventas' },
    ],
  },
  { label: 'Configuración', href: '/configuracion', icon: '⚙️' },
]

export default function Sidebar() {
  const pathname = usePathname()
  const [abierto, setAbierto] = useState(false)
  const supabase = useMemo(() => createClient(), [])
  const [pendientes, setPendientes] = useState<Record<ClavePendiente, number>>({ avisos: 0, pedidos: 0 })

  // Cantidad de pendientes por tipo — se recalcula al cambiar de pantalla (así
  // el punto desaparece apenas se marcan los avisos) y cada 60 segundos.
  // Mismos criterios que las alertas del Dashboard.
  useEffect(() => {
    let cancelado = false
    async function cargar() {
      try {
        const [avisosRes, pedidosRes] = await Promise.all([
          supabase.from('avisos_stock').select('id', { count: 'exact', head: true }).eq('avisado', false),
          supabase
            .from('pedidos_web')
            .select('id', { count: 'exact', head: true })
            .or('estado.eq.pendiente_pago,estado.eq.pendiente_retiro,and(estado.eq.confirmado,entregado_en.is.null)'),
        ])
        if (!cancelado) {
          setPendientes({ avisos: avisosRes.count ?? 0, pedidos: pedidosRes.count ?? 0 })
        }
      } catch {
        // si falla la consulta, simplemente no se muestra el punto
      }
    }
    cargar()
    const timer = setInterval(cargar, 60000)
    return () => { cancelado = true; clearInterval(timer) }
  }, [pathname, supabase])

  // Todos los grupos con children del nav (hoy: Artículos y Reportes)
  const grupos = nav.filter(item => item.children)

  // ¿La ruta actual pertenece a este grupo? (usado para resaltarlo y para
  // decidir con qué grupos arranca abierto el acordeón)
  function grupoActivo(item: NavItem) {
    if (!item.children) return false
    return item.children.some(c => pathname === c.href || pathname.startsWith(c.href + '/'))
  }

  // Set de labels de grupos abiertos — arranca con los grupos cuya ruta
  // actual está activa (puede haber más de uno abierto a la vez).
  const [gruposAbiertos, setGruposAbiertos] = useState<Set<string>>(
    () => new Set(grupos.filter(grupoActivo).map(g => g.label))
  )

  function toggleGrupo(label: string) {
    setGruposAbiertos(prev => {
      const next = new Set(prev)
      if (next.has(label)) {
        next.delete(label)
      } else {
        next.add(label)
      }
      return next
    })
  }

  // Cierra el menú mobile automáticamente al navegar a otra pantalla
  useEffect(() => {
    setAbierto(false)
  }, [pathname])

  function esActivo(href: string) {
    // Prefijo más largo entre todas las rutas del menú que matchea el
    // pathname actual — evita que, por ej., "/articulos" quede resaltado
    // al mismo tiempo que "/articulos/precios".
    const todasLasRutas = nav.flatMap(item => item.children ? item.children.map(c => c.href) : [item.href as string])
    let mejor: string | null = null
    for (const h of todasLasRutas) {
      if (pathname === h || pathname.startsWith(h + '/')) {
        if (!mejor || h.length > mejor.length) mejor = h
      }
    }
    return href === mejor
  }

  // Punto rojo de "hay algo para atender"
  const Punto = () => (
    <span
      className="inline-block w-2 h-2 rounded-full bg-red-500 shadow-[0_0_6px_rgba(239,68,68,0.9)] animate-pulse shrink-0"
      aria-label="Hay pendientes"
    />
  )

  return (
    <>
      {/* Botón hamburguesa — solo visible en mobile, oculto cuando el menú ya está abierto */}
      <button
        onClick={() => setAbierto(true)}
        className={`md:hidden fixed top-3 left-3 z-40 w-10 h-10 rounded-lg bg-[#3c3c3b] text-white flex items-center justify-center shadow-lg transition-opacity ${
          abierto ? 'opacity-0 pointer-events-none' : 'opacity-100'
        }`}
        aria-label="Abrir menú"
      >
        <Menu className="w-5 h-5" />
      </button>

      {/* Fondo oscuro al abrir el menú en mobile */}
      {abierto && (
        <div
          className="md:hidden fixed inset-0 bg-black/50 z-40"
          onClick={() => setAbierto(false)}
          aria-hidden="true"
        />
      )}

      {/* Fijo siempre (mobile y desktop) — antes en desktop era "static" y
          hacía scroll junto con el contenido de la página. El layout
          (SistemaLayout) compensa este cambio con un margen izquierdo en el
          contenido (md:ml-56) para que no quede tapado. */}
      <aside
        className={`w-56 h-screen bg-[#3c3c3b] flex flex-col fixed inset-y-0 left-0 z-50 transition-transform duration-200 ease-in-out ${
          abierto ? 'translate-x-0' : '-translate-x-full md:translate-x-0'
        }`}
      >
        <div className="px-4 py-5 border-b border-white/10 flex items-center justify-between shrink-0">
          <span className="text-white font-bold text-lg tracking-widest">HÁBITUS SD</span>
          <button
            onClick={() => setAbierto(false)}
            className="md:hidden text-white/70 hover:text-white"
            aria-label="Cerrar menú"
          >
            <X className="w-5 h-5" />
          </button>
        </div>
        <nav className="flex-1 py-4 overflow-y-auto">
          {nav.map(item => {
            if (item.children) {
              const activo = grupoActivo(item)
              const grupoAbierto = gruposAbiertos.has(item.label)
              const grupoConPendientes = item.children.some(c => c.pendiente && pendientes[c.pendiente] > 0)
              return (
                <div key={item.label}>
                  <button
                    onClick={() => toggleGrupo(item.label)}
                    className={`w-full flex items-center gap-3 px-4 py-2.5 text-sm transition-colors ${
                      activo ? 'text-white' : 'text-white/70 hover:text-white hover:bg-white/5'
                    }`}
                  >
                    <span>{item.icon}</span>
                    <span className="flex-1 text-left">{item.label}</span>
                    {grupoConPendientes && !grupoAbierto && <Punto />}
                    <ChevronDown className={`w-3.5 h-3.5 transition-transform ${grupoAbierto ? 'rotate-180' : ''}`} />
                  </button>
                  {grupoAbierto && (
                    <div className="pb-1">
                      {item.children.map(child => (
                        <Link
                          key={child.href}
                          href={child.href}
                          className={`flex items-center gap-3 pl-11 pr-4 py-2 text-sm transition-colors ${
                            esActivo(child.href)
                              ? 'bg-[#00a19a] text-white'
                              : 'text-white/60 hover:text-white hover:bg-white/5'
                          }`}
                        >
                          <span>{child.label}</span>
                          {child.pendiente && pendientes[child.pendiente] > 0 && <Punto />}
                        </Link>
                      ))}
                    </div>
                  )}
                </div>
              )
            }

            return (
              <Link
                key={item.href}
                href={item.href as string}
                className={`flex items-center gap-3 px-4 py-2.5 text-sm transition-colors ${
                  esActivo(item.href as string)
                    ? 'bg-[#00a19a] text-white'
                    : 'text-white/70 hover:text-white hover:bg-white/5'
                }`}
              >
                <span>{item.icon}</span>
                <span>{item.label}</span>
              </Link>
            )
          })}
        </nav>
      </aside>
    </>
  )
}

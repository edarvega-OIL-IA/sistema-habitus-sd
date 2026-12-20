import { createServerClient } from '@supabase/ssr'
import { NextResponse, type NextRequest } from 'next/server'
import { RUBROS_CON_CATEGORIA, urlCategoria } from '@/lib/tienda/categorias'

// Rutas públicas: no requieren login. /login por supuesto, /tienda (la
// Vitrina web — catálogo público + checkout) porque cualquier visitante
// externo tiene que poder verla sin cuenta en el sistema, y /api/tienda
// (checkout + webhook de Mercado Pago) por la misma razón — son endpoints
// de servidor que nunca tienen una sesión de usuario detrás, y NO
// arrancan con "/tienda" sino con "/api/tienda" (bug real, 08/08/2026:
// startsWith('/tienda') no matcheaba '/api/tienda/checkout', el
// middleware redirigía cualquier llamada al checkout a /login).
// /api/avisos-stock es el formulario "Avisame cuando haya stock" de la
// Vitrina: lo usa cualquier visitante sin sesión (mismo bug, 08/10/2026:
// sin esta entrada el POST se redirigía a /login y el formulario recibía
// una respuesta vacía).
const RUTAS_PUBLICAS = ['/login', '/tienda', '/api/tienda', '/api/avisos-stock']

export async function proxy(request: NextRequest) {
  // SEO: enlace viejo /tienda?rubro=Creatinas -> /tienda/creatinas (308, sin el query,
  // porque robots.txt bloquea todo lo que lleva "?"). Solo el caso simple: un único
  // parámetro "rubro" con un nombre conocido; cualquier otra combinación sigue como filtro.
  // Corre antes que el chequeo de sesión y no toca Supabase. El matcher (abajo) hace que
  // solo se ejecute para /tienda?rubro=..., no para el resto de las visitas a la Vitrina.
  if (request.nextUrl.pathname === '/tienda') {
    const params = request.nextUrl.searchParams
    const rubro = params.get('rubro')
    if (rubro && [...params.keys()].length === 1 && RUBROS_CON_CATEGORIA.includes(rubro)) {
      const destino = request.nextUrl.clone()
      destino.pathname = urlCategoria(rubro)
      destino.search = ''
      return NextResponse.redirect(destino, 308)
    }
    return NextResponse.next()
  }

  let supabaseResponse = NextResponse.next({
    request,
  })

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll()
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value }) =>
            request.cookies.set(name, value)
          )
          supabaseResponse = NextResponse.next({
            request,
          })
          cookiesToSet.forEach(({ name, value, options }) =>
            supabaseResponse.cookies.set(name, value, options)
          )
        },
      },
    }
  )

  const {
    data: { user },
  } = await supabase.auth.getUser()

  // La raíz '/' se trata aparte (comparación exacta, nunca con startsWith
  // — si no, matchearía TODO y anularía el resto del chequeo de sesión).
  // Sin esto, cualquier visitante sin sesión que entra a habitussd.com/
  // quedaba atrapado acá y nunca llegaba a ejecutarse el redirect propio
  // de page.tsx hacia /tienda — terminaba viendo el login del sistema
  // interno en vez de la Vitrina (bug real, reportado por un cliente real
  // el 22/08/2026).
  const esRutaPublica = request.nextUrl.pathname === '/' || RUTAS_PUBLICAS.some(ruta => request.nextUrl.pathname.startsWith(ruta))

  if (!user && !esRutaPublica) {
    const url = request.nextUrl.clone()
    url.pathname = '/login'
    return NextResponse.redirect(url)
  }

  return supabaseResponse
}

// El matcher deja FUERA del proxy a las rutas 100 % públicas de la Vitrina
// (/tienda y sus páginas, /api/tienda/*, /api/avisos-stock) y a robots.txt /
// sitemap.xml. En Vercel el proxy corre antes que la caché: si las incluyera,
// cada visita pública —aun con la página cacheada— ejecutaría una función y
// consumiría CPU activa por nada, porque estas rutas nunca necesitan sesión.
// (Ojo: '/api/tienda-revalidar' NO se excluye a propósito: exige login.)
// Todo lo demás (panel, /api/ventas, etc.) sigue pasando por el chequeo de login.
export const config = {
  matcher: [
    '/((?!_next/static|_next/image|favicon.ico|robots\\.txt|sitemap\\.xml|google24d6c2c64e02d777\\.html|tienda(?:/|$)|api/tienda(?:/|$)|api/avisos-stock(?:/|$)|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)',
    // Único caso de /tienda que pasa por el proxy: el enlace viejo con ?rubro= (ver arriba).
    { source: '/tienda', has: [{ type: 'query', key: 'rubro' }] },
  ],
}

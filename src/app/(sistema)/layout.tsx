import type { Metadata } from 'next'
import { redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'
import Sidebar from '@/components/layout/Sidebar'
import Header from '@/components/layout/Header'

// El sistema (rutas protegidas) no debe aparecer en buscadores.
export const metadata: Metadata = {
  robots: { index: false, follow: false },
}

export default async function SistemaLayout({
  children,
}: {
  children: React.ReactNode
}) {
  // El usuario de un gimnasio (rol 3) solo tiene su pantalla. Los datos ya
  // están bloqueados en la base; esto evita que vea el menú del sistema.
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (user) {
    const { data: usuario } = await supabase.from('usuarios').select('rol_id').eq('id', user.id).maybeSingle()
    if (usuario?.rol_id === 3) redirect('/gimnasio')
  }

  return (
    <div className="flex min-h-screen bg-[#ededed]">
      <Sidebar />
      {/* md:ml-56 compensa que el Sidebar pasó a "fixed" en desktop (antes
          era "static" y el flex reservaba el espacio solo; al sacarlo del
          flujo normal, el contenido necesita este margen para no quedar
          tapado debajo del menú) */}
      <div className="flex-1 flex flex-col md:ml-56">
        <Header />
        <main className="flex-1 p-6">
          {children}
        </main>
      </div>
    </div>
  )
}

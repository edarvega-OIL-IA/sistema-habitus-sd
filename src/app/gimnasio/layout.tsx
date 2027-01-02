// Ruta destino: C:\Users\Usuario\Documents\sistema-habitus-sd\src\app\gimnasio\layout.tsx
import type { Metadata } from 'next'

export const metadata: Metadata = {
  title: 'Gimnasio | Hábitus SD',
  robots: { index: false, follow: false },
}

export default function GimnasioLayout({ children }: { children: React.ReactNode }) {
  return <div className="min-h-screen bg-[#ededed]">{children}</div>
}

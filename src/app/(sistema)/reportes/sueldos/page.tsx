'use client'

import { useEffect, useState } from 'react'
import { createClient } from '@/lib/supabase/client'

type Fila = {
  id: number
  periodo: string
  tipo: 'sueldo' | 'aguinaldo'
  recibo: number
  aparte: number
}

const MESES = [
  'Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio',
  'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre',
]

function etiqueta({ periodo, tipo }: Fila) {
  const [anio, mes] = periodo.split('-').map(Number)
  if (tipo === 'aguinaldo') return `${mes <= 6 ? '1.º' : '2.º'} aguinaldo ${anio}`
  return `${MESES[mes - 1]} ${anio}`
}

const formato = new Intl.NumberFormat('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const monto = (n: number) => (n === 0 ? '-' : `$ ${formato.format(n)}`)

export default function ReporteSueldosPage() {
  const [filas, setFilas] = useState<Fila[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    async function cargar() {
      const supabase = createClient()
      const { data, error } = await supabase
        .from('sueldos')
        .select('id, periodo, tipo, recibo, aparte')
        .order('periodo')
        .order('tipo', { ascending: false }) // sueldo antes que aguinaldo

      if (error) setError(error.message)
      else setFilas((data ?? []) as Fila[])
      setLoading(false)
    }
    cargar()
  }, [])

  if (loading) return <p className="text-sm text-gray-500">Cargando...</p>
  if (error) return <p className="text-sm text-red-600">Error: {error}</p>

  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-bold text-[#3c3c3b]">Sueldos</h1>

      {filas.length === 0 ? (
        <p className="text-sm text-gray-500">Sin datos.</p>
      ) : (
        <div className="max-w-3xl overflow-x-auto rounded-lg border bg-white">
          <table className="w-full text-xs sm:text-sm">
            <thead className="bg-[#3c3c3b] text-white">
              <tr>
                <th className="px-3 py-2 text-left">Mes</th>
                <th className="px-3 py-2 text-center" colSpan={3}>Monto</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {filas.map((f) => (
                <tr key={f.id}>
                  <td className="px-3 py-2 text-[#3c3c3b]">{etiqueta(f)}</td>
                  <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums text-[#00807a]">
                    {monto(Number(f.recibo))}
                  </td>
                  <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums text-[#c55a11]">
                    {monto(Number(f.aparte))}
                  </td>
                  <td className="whitespace-nowrap px-3 py-2 text-right font-bold tabular-nums">
                    {monto(Number(f.recibo) + Number(f.aparte))}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}

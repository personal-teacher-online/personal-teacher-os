'use client'

import { useEffect } from 'react'
import { reportClientError } from '@/lib/telemetry/report'

export default function ErroDaFicha({ error }: { error: Error & { digest?: string } }) {
  useEffect(() => {
    reportClientError('Falha ao abrir a ficha', error.stack, undefined, error.name)
  }, [error])

  return (
    <main className="card-ac flex max-w-xl flex-col items-start gap-4 p-5">
      <h2 role="alert" className="title-section text-ink-900">Não foi possível carregar a ficha.</h2>
      <button className="btn-ac min-h-11" type="button" onClick={() => window.location.reload()}>
        Tentar de novo
      </button>
    </main>
  )
}

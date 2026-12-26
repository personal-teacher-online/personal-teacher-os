'use client'

import { useEffect } from 'react'
import { reportClientError } from '@/lib/telemetry/report'

export default function ErroDaFicha({ error }: { error: Error & { digest?: string } }) {
  useEffect(() => {
    // Em produção o Next troca a mensagem do servidor por um código (digest), que é a ligação com o
    // log. Ele vai junto do TIPO do erro: na mensagem, a redação de dados pessoais toma os dez
    // dígitos por telefone, e falhas diferentes dividiriam o mesmo registro.
    const tipo = error.digest ? `${error.name} [digest ${error.digest}]` : error.name
    reportClientError(`Falha ao abrir a ficha: ${error.message}`, error.stack, undefined, tipo)
  }, [error])

  return (
    <main className="card-ac flex max-w-xl flex-col items-start gap-4 p-5">
      <h2 role="alert" className="title-section text-ink-900">Não foi possível carregar a ficha.</h2>
      {error.digest && (
        <p className="font-mono text-xs break-words text-ink-400">Código para o suporte: {error.digest}</p>
      )}
      <button className="btn-ac min-h-11" type="button" onClick={() => window.location.reload()}>
        Tentar de novo
      </button>
    </main>
  )
}

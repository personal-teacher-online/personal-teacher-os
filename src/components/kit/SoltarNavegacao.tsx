'use client'

// O CLIQUE NUM LINK ABRE A TELA assim que a resposta chega.
//
// É a corrida do ADR-030 numa troca de tela: em parte dos cliques o React recebe a
// tela nova e não a desenha até que algo peça um render. Enquanto a navegação está
// em curso, este componente pede. É o par do `SoltarEnvio`, que faz o mesmo no envio
// de formulário. A medição está no adendo do ADR-030.
//
// Uso: dentro do `<Link>`, porque `useLinkStatus` só enxerga o link que o contém.
// Não desenha nada.
import { useEffect } from 'react'
import { useLinkStatus } from 'next/link'

import { pedirRender } from '@/components/ClickFeedback'
import { RITMO_DO_ENVIO_MS } from '@/components/kit/SoltarEnvio'

export function SoltarNavegacao() {
  const { pending } = useLinkStatus()

  useEffect(() => {
    if (!pending) return
    const id = setInterval(pedirRender, RITMO_DO_ENVIO_MS)
    return () => clearInterval(id)
  }, [pending])

  return null
}

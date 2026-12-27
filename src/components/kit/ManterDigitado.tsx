'use client'

// O TEXTO DIGITADO FICA NO CAMPO quando a gravação é recusada.
//
// O React 19 limpa o `<form action={…}>` quando a ação termina, com ou sem sucesso:
// ele chama `form.reset()`, e cada campo volta ao valor que veio do servidor. Na
// recusa, a pessoa perdia o que escreveu, e o segundo clique gravava o texto antigo.
// Aqui o evento `reset` é cancelado.
//
// Uso: dentro do formulário que SOME quando a gravação dá certo (painel que fecha).
// Num formulário que fica na tela depois do sucesso, o campo continuaria preenchido.
import { useEffect, useRef } from 'react'

export function ManterDigitado() {
  const marca = useRef<HTMLSpanElement>(null)

  useEffect(() => {
    const form = marca.current?.closest('form')
    if (!form) return
    const manter = (e: Event) => e.preventDefault()
    form.addEventListener('reset', manter)
    return () => form.removeEventListener('reset', manter)
  }, [])

  return <span ref={marca} hidden />
}

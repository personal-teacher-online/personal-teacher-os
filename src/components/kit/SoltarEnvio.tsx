'use client'

// SOLTA O FORMULÁRIO QUANDO A AÇÃO TERMINA NA MESMA TELA.
//
// O `ClickFeedback` trava o formulário no envio e o solta quando o endereço muda
// ou depois de 12 s. A ação que termina em `refresh()` não troca de endereço: a
// tela já mostra o dado novo e o recado, e o botão seguia girando até os 12 s.
//
// `pending` volta a falso quando a árvore nova está na tela, então a trava contra
// envio em dobro vale durante a ação inteira. O formulário que não monta este
// componente continua como sempre.
//
// Uso: dentro do `<form action={…}>`, porque `useFormStatus` só enxerga o
// formulário que o contém. Não desenha nada.
import { useEffect, useRef } from 'react'
import { useFormStatus } from 'react-dom'

import { destravar } from '@/components/ClickFeedback'

export function SoltarEnvio() {
  const { pending } = useFormStatus()
  const marca = useRef<HTMLSpanElement>(null)
  const enviando = useRef(false)

  useEffect(() => {
    if (pending) {
      enviando.current = true
      return
    }
    if (!enviando.current) return
    enviando.current = false
    const form = marca.current?.closest('form')
    if (form) destravar(form)
  }, [pending])

  return <span ref={marca} hidden />
}

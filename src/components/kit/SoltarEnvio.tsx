'use client'

// O DESFECHO DA AÇÃO, assim que a resposta chega: o dado novo, o recado e o botão
// de volta. Vale para a que termina na mesma tela (`refresh()`) e para a que leva a
// outra (`redirect`).
//
// São duas esperas a encurtar:
//   1. O `ClickFeedback` trava o formulário no envio e só o solta quando o
//      endereço muda ou depois de 12 s. Com `refresh()` o endereço não muda.
//   2. Em parte dos cliques o React recebe a tela nova e não a desenha até que
//      algo peça um render (ADR-030). `pedirRender`, de tempo em tempo enquanto
//      o envio está em curso, é esse pedido.
//
// Por que não o `ResgateDoEnvio`: ele recarrega a página aos 3 s, e a sugestão da
// IA e a remarcação podem levar mais que isso. A medição está no adendo do ADR-030.
//
// `pending` volta a falso quando a tela nova está desenhada, e o cinto de 12 s fica
// desligado até lá: a trava contra envio em dobro vale durante a ação inteira. O
// formulário que não monta este componente continua como sempre.
//
// Uso: dentro do `<form action={…}>`, porque `useFormStatus` só enxerga o
// formulário que o contém. Não desenha nada.
import { useEffect, useRef } from 'react'
import { useFormStatus } from 'react-dom'

import { destravar, pedirRender, segurarAteTerminar } from '@/components/ClickFeedback'

export const RITMO_DO_ENVIO_MS = 400

export function SoltarEnvio({ ritmo = RITMO_DO_ENVIO_MS }: { ritmo?: number }) {
  const { pending } = useFormStatus()
  const marca = useRef<HTMLSpanElement>(null)

  useEffect(() => {
    if (!pending) return
    const form = marca.current?.closest('form')
    if (form) segurarAteTerminar(form)
    const id = setInterval(pedirRender, ritmo)
    // A limpeza roda quando `pending` volta a falso (ou a tela sai).
    return () => {
      clearInterval(id)
      if (form) destravar(form)
    }
  }, [pending, ritmo])

  return <span ref={marca} hidden />
}

'use client'

// PAINEL LATERAL ABERTO PELA URL (Onda 1 · M3) — a casca cliente dos painéis
// que uma tela hospeda por query string (o wizard de admissão em `?novo=1`, os
// formulários da ficha, os da agenda).
//
// MUDOU DE CASA na Onda da Agenda (A1): nasceu em `components/admin/alunos/`
// servindo só o hub, mas já era importado por Contratos — e a Agenda seria a
// terceira seção. Peça usada por três seções é peça do KIT; deixá-la na pasta
// de uma delas faz a Agenda importar de "alunos" para desenhar um painel de
// aula. Nada do comportamento mudou nesta mudança, só o endereço.
//
// Por que a URL e não um `useState` local: quem abre estes painéis é um item do
// split-button, que é ÂNCORA de verdade (regra §7 — nada de ação simulada com
// JS). Além disso o wizard velho navega entre etapas por `redirect` para
// `?novo=1&s=2&aluno=…`; painel preso a estado de componente perderia o passo
// a cada volta do servidor.
//
// O CONTEÚDO vem de fora, renderizado no SERVIDOR (o wizard faz queries): esta
// casca não sabe nem quer saber o que carrega. É só o Sheet do kit — foco
// preso, Esc, foco devolvido, véu — mais a volta para a lista ao fechar e, para
// quem pede, a pergunta antes de descartar o que ainda não foi salvo.

import { useRouter } from 'next/navigation'
import { startTransition, useCallback, useRef, useState, type ReactNode } from 'react'

import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/kit/alert-dialog'
import {
  Sheet,
  SheetBody,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/kit/sheet'

/** O que os formulários do painel mandariam se fossem enviados agora. */
function preenchido(painel: HTMLElement): string {
  return JSON.stringify([...painel.querySelectorAll('form')].map((f) => [...new FormData(f)]))
}

export function PainelDeUrl({
  titulo,
  descricao,
  voltarPara,
  bruto,
  confirmarDescarte,
  children,
}: {
  titulo: string
  descricao?: string
  /** para onde o ✕ (e o Esc, e o véu) devolvem */
  voltarPara: string
  /**
   * `bruto` entrega o corpo do painel CRU, sem o `SheetBody` em volta.
   *
   * É o que os painéis de formulário da ficha (M3-2) precisam: o rodapé fixo
   * [Cancelar | Salvar] só é fixo se estiver FORA da área que rola, e o
   * `<form>` tem de envolver corpo E rodapé para o submit levar os campos.
   * Quem passa `bruto` monta o próprio `SheetBody`/`SheetFooter` — e ganha a
   * responsabilidade de manter a anatomia medida.
   */
  bruto?: boolean
  /** ✕, Esc e véu perguntam antes de fechar quando há algo preenchido que ainda não foi salvo */
  confirmarDescarte?: boolean
  children: ReactNode
}) {
  const router = useRouter()
  const [aberto, setAberto] = useState(true)
  const [perguntando, setPerguntando] = useState(false)
  const painel = useRef<HTMLDivElement | null>(null)
  const comoVeio = useRef('')
  const cursor = useRef<HTMLElement | null>(null)
  const quemAbriu = useRef<HTMLElement | null>(null)

  // O conteúdo entra na tela depois desta casca, num portal: é aqui que se sabe como ele veio.
  const montar = useCallback(
    (el: HTMLDivElement | null) => {
      painel.current = el
      if (el && confirmarDescarte) comoVeio.current = preenchido(el)
    },
    [confirmarDescarte],
  )

  function fechar() {
    setAberto(false)
    // A navegação espera a animação de saída (180 ms, o mesmo
    // `--duration-overlay-exit` do kit): fechar e navegar no mesmo quadro
    // corta o painel pela metade.
    setTimeout(() => {
      startTransition(() => {
        // Vale junto com a tela nova, que não tem mais este painel. Se no meio
        // da volta a pessoa pediu este mesmo endereço, o painel nem sai da
        // árvore, e é isto que o abre de novo (ADR-030).
        setAberto(true)
        router.push(voltarPara, { scroll: false })
      })
    }, 180)
  }

  function pedirParaFechar() {
    if (perguntando) return
    const el = painel.current
    // Com a gravação em curso, o que está escrito já foi enviado.
    const semSalvar = confirmarDescarte && el && !el.querySelector('form[data-submitting]') && preenchido(el) !== comoVeio.current
    if (!semSalvar) return fechar()
    cursor.current = document.activeElement as HTMLElement | null
    setPerguntando(true)
  }

  return (
    <Sheet
      open={aberto}
      onOpenChange={(v) => {
        if (!v) pedirParaFechar()
      }}
    >
      <SheetContent
        ref={montar}
        // Quem abre é um link da página, que o Radix não conhece: sem isto o foco iria para o
        // corpo dela. A volta do foco não rola nada; onde a página para é decisão da navegação.
        onOpenAutoFocus={() => {
          quemAbriu.current = document.activeElement as HTMLElement | null
        }}
        onCloseAutoFocus={() => quemAbriu.current?.focus({ preventScroll: true })}
        onEscapeKeyDown={(e) => {
          // Com a lista de sugestões de um campo aberta, o Esc é dela. O painel
          // o recebe primeiro, então é ele que tem de abrir mão.
          if (document.activeElement?.matches('[role="combobox"][aria-expanded="true"]')) e.preventDefault()
        }}
      >
        <SheetHeader>
          <SheetTitle>{titulo}</SheetTitle>
          {descricao ? (
            <SheetDescription>{descricao}</SheetDescription>
          ) : (
            // O Radix exige uma descrição OU a renúncia explícita; sem uma das
            // duas ele avisa no console e o painel fica sem `aria-describedby`.
            <SheetDescription className="sr-only">{titulo}</SheetDescription>
          )}
        </SheetHeader>
        {bruto ? children : <SheetBody>{children}</SheetBody>}
        <AlertDialog open={perguntando} onOpenChange={setPerguntando}>
          <AlertDialogContent onCloseAutoFocus={() => cursor.current?.focus()}>
            <AlertDialogHeader>
              <AlertDialogTitle>Descartar o que você escreveu?</AlertDialogTitle>
              <AlertDialogDescription>As mudanças deste painel ainda não foram salvas.</AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>Continuar escrevendo</AlertDialogCancel>
              {/* Botão solto, e não o `AlertDialogAction`: a tinta que ele veste
                  vence o vermelho no toque. */}
              <button
                type="button"
                className="btn-danger"
                onClick={() => {
                  cursor.current = null
                  setPerguntando(false)
                  fechar()
                }}
              >
                Descartar
              </button>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </SheetContent>
    </Sheet>
  )
}

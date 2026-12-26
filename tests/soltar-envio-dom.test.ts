// @vitest-environment jsdom
//
// A trava contra envio em dobro vale enquanto a ação corre e sai quando ela termina.
// `SoltarEnvio` serve às ações que terminam na mesma tela (`refresh()`): sem troca de
// endereço, o `ClickFeedback` só soltaria o formulário aos 12 s. O formulário sem ele
// continua travado até a troca de endereço, como nas outras telas do portal.
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { act, createElement as h, Fragment, Profiler } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { ClickFeedback } from '@/components/ClickFeedback'
import { SoltarEnvio } from '@/components/kit/SoltarEnvio'

;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

vi.mock('next/navigation', () => ({
  usePathname: () => '/teacher/alunos/1',
  useSearchParams: () => new URLSearchParams(),
}))

let raiz: Root
let caixa: HTMLDivElement

afterEach(async () => {
  await act(async () => raiz.unmount())
  caixa.remove()
})

async function montar(comSoltar: boolean) {
  const emCurso: Array<() => void> = []
  let envios = 0
  let renders = 0
  const acao = () => {
    envios++
    return new Promise<void>((ok) => emCurso.push(ok))
  }
  caixa = document.createElement('div')
  document.body.appendChild(caixa)
  await act(async () => {
    raiz = createRoot(caixa)
    raiz.render(
      h(Fragment, null,
        h(Profiler, { id: 'casca', onRender: () => { renders++ } }, h(ClickFeedback)),
        h('form', { action: acao },
          comSoltar ? h(SoltarEnvio, { ritmo: 20 }) : null,
          h('button', { type: 'submit' }, 'Sugerir'))),
    )
  })
  const form = caixa.querySelector('form')!
  const botao = caixa.querySelector('button')!
  return {
    envios: () => envios,
    renders: () => renders,
    clicar: () => act(async () => botao.click()),
    terminar: () => act(async () => emCurso.shift()!()),
    preso: () => [form.hasAttribute('data-submitting'), botao.hasAttribute('data-pending')],
  }
}

describe('SoltarEnvio — a ação que termina na mesma tela', () => {
  it('segura o segundo clique enquanto a ação corre e libera o botão quando ela termina', async () => {
    const cena = await montar(true)
    await cena.clicar()
    await cena.clicar()
    expect(cena.envios()).toBe(1)
    expect(cena.preso()).toEqual([true, true])

    await cena.terminar()
    expect(cena.preso()).toEqual([false, false])

    // O novo envio passa, e volta a travar.
    await cena.clicar()
    await cena.clicar()
    expect(cena.envios()).toBe(2)
    expect(cena.preso()).toEqual([true, true])
    await cena.terminar()
  })

  it('pede render enquanto a ação corre, para a tela nova não ficar parada (ADR-030), e para no fim', async () => {
    const cena = await montar(true)
    await cena.clicar()
    // Fora do `act`, que guardaria os renders para o fim: aqui se mede o ritmo, como no navegador.
    const ambiente = globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }
    const esperar = () => new Promise((ok) => setTimeout(ok, 200))
    ambiente.IS_REACT_ACT_ENVIRONMENT = false
    try {
      const noEnvio = cena.renders()
      await esperar()
      expect(cena.renders()).toBeGreaterThan(noEnvio + 1)
      // A trava segue valendo depois dos renders: a ação ainda não terminou.
      expect(cena.preso()).toEqual([true, true])
    } finally {
      ambiente.IS_REACT_ACT_ENVIRONMENT = true
    }
    await cena.terminar()
    const noFim = cena.renders()
    ambiente.IS_REACT_ACT_ENVIRONMENT = false
    await esperar()
    ambiente.IS_REACT_ACT_ENVIRONMENT = true
    expect(cena.renders()).toBe(noFim)
  })

  it('sem ele, o formulário segue travado depois da ação, até a troca de endereço', async () => {
    const cena = await montar(false)
    await cena.clicar()
    await cena.terminar()
    expect(cena.preso()).toEqual([true, true])
    await cena.clicar()
    expect(cena.envios()).toBe(1)
  })

  it('todo formulário da ficha do aluno, no painel da professora, o monta', () => {
    const fonte = readFileSync(path.resolve(__dirname, '../src/app/teacher/alunos/[contract]/page.tsx'), 'utf8')
    const formularios = fonte.match(/<form action=\{.*>\n\s*<\w+/g) ?? []
    expect(formularios).toHaveLength(4)
    for (const f of formularios) expect(f).toMatch(/<SoltarEnvio$/)
  })
})

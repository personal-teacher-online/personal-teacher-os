// @vitest-environment jsdom
//
// A trava contra envio em dobro vale enquanto a ação corre e sai quando ela termina.
// `SoltarEnvio` traz a tela nova e o botão de volta assim que a resposta chega: sem ele,
// o `ClickFeedback` só soltaria o formulário na troca de endereço ou aos 12 s. O
// `SoltarNavegacao` faz o mesmo no clique de um link, e o `ManterDigitado` guarda o texto
// quando a gravação é recusada. Quem não os monta continua como nas outras telas do portal.
import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { act, createElement as h, Fragment, Profiler, type ComponentProps } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { ClickFeedback } from '@/components/ClickFeedback'
import { ManterDigitado } from '@/components/kit/ManterDigitado'
import { SoltarEnvio } from '@/components/kit/SoltarEnvio'
import { Link } from '@/components/kit/SoltarNavegacao'
import { SidePanel } from '@/components/ui'

;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

vi.mock('next/navigation', () => ({
  usePathname: () => '/teacher/alunos/1',
  useSearchParams: () => new URLSearchParams(),
}))

let navegando = false
vi.mock('next/link', () => ({
  default: (props: ComponentProps<'a'>) => h('a', props),
  useLinkStatus: () => ({ pending: navegando }),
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

  it('a ação que passa de 12 s continua com o botão travado até terminar', async () => {
    const cena = await montar(true)
    vi.useFakeTimers()
    try {
      await cena.clicar()
      await act(async () => vi.advanceTimersByTime(60_000))
      await cena.clicar()
      expect(cena.envios()).toBe(1)
      expect(cena.preso()).toEqual([true, true])
      await cena.terminar()
      expect(cena.preso()).toEqual([false, false])
    } finally {
      vi.useRealTimers()
    }
  })

  it('sem ele, o cinto de 12 s segue valendo', async () => {
    const cena = await montar(false)
    vi.useFakeTimers()
    try {
      await cena.clicar()
      await act(async () => vi.advanceTimersByTime(12_000))
      expect(cena.preso()).toEqual([false, false])
      // Ação em curso segura as dos testes seguintes: o React as termina juntas.
      await cena.terminar()
    } finally {
      vi.useRealTimers()
    }
  })

  it('todo formulário da ficha do aluno e da remarcação, no painel da professora, o monta', () => {
    const formularios = (fonte('alunos/[contract]') + fonte('remarcar/[instance]')).match(/<form action=\{.*>\n\s*<\w+/g) ?? []
    expect(formularios).toHaveLength(5)
    for (const f of formularios) expect(f).toMatch(/<SoltarEnvio$/)
  })
})

const fonte = (rota: string) => readFileSync(path.resolve(__dirname, `../src/app/teacher/${rota}/page.tsx`), 'utf8')

describe('SoltarNavegacao — o clique num link que abre outra tela', () => {
  it('pede render enquanto a navegação está em curso, e só enquanto está', async () => {
    let renders = 0
    const cena = () => h(Fragment, null,
      h(Profiler, { id: 'casca', onRender: () => { renders++ } }, h(ClickFeedback)),
      h(Link, { href: '/teacher/alunos/1' }, 'Abrir'))
    caixa = document.createElement('div')
    document.body.appendChild(caixa)
    raiz = createRoot(caixa)
    vi.useFakeTimers()
    try {
      const medir = async (pendente: boolean) => {
        navegando = pendente
        await act(async () => raiz.render(cena()))
        const antes = renders
        for (let i = 0; i < 3; i++) await act(async () => vi.advanceTimersByTime(400))
        return renders - antes
      }
      expect(await medir(false)).toBe(0)
      expect(await medir(true)).toBe(3)
      expect(await medir(false)).toBe(0)
    } finally {
      navegando = false
      vi.useRealTimers()
    }
  })

  it('todo link do painel da professora o leva dentro', () => {
    const raiz = path.resolve(__dirname, '../src')
    const telas = readdirSync(path.join(raiz, 'app/teacher'), { recursive: true, encoding: 'utf8' })
      .filter((f) => f.endsWith('.tsx')).map((f) => `app/teacher/${f}`)
    expect(telas.length).toBeGreaterThanOrEqual(4)
    for (const tela of [...telas, 'components/CalendarGrid.tsx']) {
      const codigo = readFileSync(path.join(raiz, tela), 'utf8')
      expect(codigo, tela).not.toMatch(/['"]next\/link['"]/)
      // O "fechar" do painel lateral mora em `ui.tsx`, dividido com a administração.
      for (const painel of codigo.match(/<SidePanel\b[^>]*>/g) ?? []) expect(painel, tela).toContain('Link={Link}')
    }
  })

  it('o painel lateral fecha pelo link que a tela lhe passa, no "fechar" e no clique fora', () => {
    const DaTela = ({ children }: ComponentProps<typeof Link>) => h('a', { 'data-da-tela': '' }, children)
    const html = renderToStaticMarkup(
      h(SidePanel, { title: 'Disponibilidade', closeHref: '/teacher', Link: DaTela, children: null }))
    expect(html.match(/<a\b/g)).toHaveLength(2)
    expect(html.match(/<a data-da-tela/g) ?? []).toHaveLength(2)
  })
})

describe('ManterDigitado — a gravação recusada não apaga o texto', () => {
  async function gravarRecusado(comManter: boolean) {
    caixa = document.createElement('div')
    document.body.appendChild(caixa)
    await act(async () => {
      raiz = createRoot(caixa)
      raiz.render(h('form', { action: () => new Promise<void>((ok) => setTimeout(ok, 5)) },
        comManter ? h(ManterDigitado) : null,
        h('textarea', { name: 'theme', defaultValue: 'Tema salvo' }),
        h('button', { type: 'submit' }, 'Salvar')))
    })
    const campo = caixa.querySelector('textarea')!
    campo.value = 'Tema novo'
    await act(async () => {
      caixa.querySelector('button')!.click()
      await new Promise((ok) => setTimeout(ok, 50))
    })
    return campo.value
  }

  it('sem ele, o React devolve ao campo o que estava salvo', async () => {
    expect(await gravarRecusado(false)).toBe('Tema salvo')
  })

  it('com ele, o texto digitado fica no campo', async () => {
    expect(await gravarRecusado(true)).toBe('Tema novo')
  })

  it('o formulário do módulo o monta', () => {
    expect(fonte('alunos/[contract]')).toMatch(/<ManterDigitado \/>\n\s*<input type="hidden" name="editor"/)
  })
})

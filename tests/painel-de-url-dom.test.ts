// @vitest-environment jsdom
//
// O painel lateral aberto pela URL (`PainelDeUrl`): fechar e abrir o mesmo de novo, o lugar da
// página em que a pessoa estava, o Esc de uma lista de sugestões aberta dentro dele, o texto
// que ainda não foi salvo e a gravação em curso.
//
// O roteador daqui imita o do Next no que importa: a troca de endereço é uma transição, e a
// tela só muda quando a resposta chega. Pedido novo passa na frente do que ainda corre.
import { act, createElement as h, Fragment, startTransition, use, useEffect, useState, type ReactNode } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { ClickFeedback } from '@/components/ClickFeedback'
import { FlexgeLessonPicker } from '@/components/FlexgeLessonPicker'
import { ManterDigitado } from '@/components/kit/ManterDigitado'
import { PainelDeUrl } from '@/components/kit/painel-de-url'
import { SoltarEnvio } from '@/components/kit/SoltarEnvio'

;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const FICHA = '/teacher/alunos/1'
const MODULO = `${FICHA}?modulo=2`

const roteador = vi.hoisted(() => ({
  ir: (() => {}) as (para: string) => void,
  opcoes: undefined as unknown,
  responder: [] as Array<() => void>,
}))
vi.mock('next/navigation', () => ({
  useRouter: () => ({
    push: (para: string, opcoes?: unknown) => {
      roteador.opcoes = opcoes
      roteador.ir(para)
    },
  }),
  usePathname: () => FICHA,
  useSearchParams: () => SEM_BUSCA,
}))
const SEM_BUSCA = new URLSearchParams()

function Tela({ children }: { children: ReactNode }) {
  const [rota, mudar] = useState<string | Promise<string>>(MODULO)
  useEffect(() => {
    roteador.ir = (para) =>
      startTransition(() => mudar(new Promise<string>((ok) => roteador.responder.push(() => ok(para)))))
  }, [])
  return (typeof rota === 'string' ? rota : use(rota)) === MODULO ? children : null
}

/** A gravação fica em curso até o caso responder por ela. */
const gravacoes: Array<() => void> = []
const gravar = () => new Promise<void>((ok) => gravacoes.push(ok))
const gravacaoTerminar = () => act(async () => { for (const ok of gravacoes.splice(0)) ok() })

let caixa: HTMLDivElement
let raiz: Root

beforeEach(() => {
  roteador.responder.length = 0
  vi.stubGlobal('fetch', async () => Response.json({
    aulas: [{ id: 'f1', href: '/f1', title: 'Travel plans', sequence: 'A1', levels: ['A1'], skill: null, topics: [] }],
  }))
})
afterEach(async () => {
  // A volta de um painel fechado no fim do caso é pedida aqui, e não no caso seguinte.
  await gravacaoTerminar()
  await saidaTerminar()
  await act(async () => raiz.unmount())
  caixa.remove()
  vi.unstubAllGlobals()
})

async function abrir({ pergunta = true } = {}) {
  caixa = document.createElement('div')
  document.body.appendChild(caixa)
  await act(async () => {
    raiz = createRoot(caixa)
    raiz.render(h(Fragment, null,
      h(ClickFeedback),
      h('a', { href: MODULO }, 'Personalizar'),
      h(Tela, null,
        h(PainelDeUrl, {
          titulo: 'Módulo 2',
          voltarPara: FICHA,
          confirmarDescarte: pergunta,
          children: h('form', { action: gravar },
            h(SoltarEnvio),
            h(ManterDigitado),
            h('textarea', { name: 'theme', defaultValue: 'Tema salvo' }),
            h(FlexgeLessonPicker, { idName: 'aula_id', hrefName: 'aula_href' }),
            h('button', { type: 'submit' }, 'Salvar')),
        }))))
  })
}

const tema = () => document.querySelector('textarea')
const pergunta = () => document.querySelector('[role=alertdialog]')
const lista = () => document.querySelector('[role=listbox]')
const pedidos = () => roteador.responder.length
const botao = (nome: string) => {
  const b = [...document.querySelectorAll('button')].find((x) => x.textContent === nome)
  if (!b) throw new Error(`sem botão "${nome}" na tela`)
  return b
}
const clicar = (nome: string) => act(async () => botao(nome).click())
const esc = () => act(async () => {
  document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
})
const clicarFora = () => act(async () => {
  const veu = document.querySelector<HTMLElement>('[data-slot=sheet-overlay]')!
  veu.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }))
  veu.click()
})
/** A volta espera a animação de saída antes de pedir a tela. */
const saidaTerminar = () => act(async () => { await new Promise((ok) => setTimeout(ok, 220)) })
const respostaChegar = () => act(async () => roteador.responder.at(-1)!())
const escrever = (texto: string) => { tema()!.value = texto }
async function buscarAula() {
  const campo = document.querySelector<HTMLInputElement>('[role=combobox]')!
  await act(async () => campo.focus())
  expect(lista()).not.toBeNull()
}

describe('PainelDeUrl — fechar e abrir o mesmo de novo', () => {
  it('pedido outra vez antes de a volta terminar, o painel abre', async () => {
    await abrir()
    await clicar('Fechar')
    expect(tema()).toBeNull()
    await saidaTerminar()
    expect(pedidos()).toBe(1)

    // O clique no mesmo módulo, com a volta ainda no caminho: o endereço nem chega a mudar.
    await act(async () => roteador.ir(MODULO))
    expect(tema()).toBeNull()
    await respostaChegar()
    expect(tema()).not.toBeNull()

    // E fecha de novo, como da primeira vez.
    await clicar('Fechar')
    await saidaTerminar()
    await respostaChegar()
    expect(tema()).toBeNull()
  })

  it('fechado, continua fechado enquanto a volta corre e depois dela', async () => {
    await abrir()
    await clicar('Fechar')
    await saidaTerminar()
    expect(tema()).toBeNull()
    await respostaChegar()
    expect(tema()).toBeNull()
  })
})

describe('PainelDeUrl — quem sai dele continua no mesmo lugar da página', () => {
  const link = () => caixa.querySelector('a')!
  const irPara = async (rota: string) => {
    await act(async () => roteador.ir(rota))
    await respostaChegar()
  }

  it.each([
    ['quando ela fecha', async () => {
      await clicar('Fechar')
      await saidaTerminar()
      expect(roteador.opcoes).toEqual({ scroll: false })
    }],
    // A gravação aceita traz a ficha sem o painel, e é a ação quem escolhe onde a página para.
    ['quando a tela nova chega sem ele', async () => {
      await irPara(FICHA)
      await saidaTerminar()
    }],
  ])('%s, a página não rola e o foco volta ao link que o abriu', async (_, sair) => {
    await abrir()
    await irPara(FICHA)
    link().focus()
    await irPara(MODULO)
    expect(document.activeElement).toBe(tema())

    const foco = vi.spyOn(link(), 'focus')
    await sair()
    expect(tema()).toBeNull()
    expect(document.activeElement).toBe(link())
    expect(foco).toHaveBeenLastCalledWith({ preventScroll: true })
  })
})

describe('PainelDeUrl — o Esc com uma lista de sugestões aberta', () => {
  it('fecha só a lista, e o texto fica; o Esc seguinte vale para o painel', async () => {
    await abrir()
    escrever('Falar da viagem')
    await buscarAula()
    await esc()
    expect(lista()).toBeNull()
    expect(pergunta()).toBeNull()
    expect(tema()!.value).toBe('Falar da viagem')

    escrever('Tema salvo')
    await esc()
    expect(tema()).toBeNull()
  })
})

describe('PainelDeUrl — o que ainda não foi salvo', () => {
  it.each([
    ['no X', () => clicar('Fechar')],
    ['no Esc', () => esc()],
  ])('fechar %s pergunta antes, e "Continuar escrevendo" devolve o texto e o cursor', async (_, sair) => {
    await abrir()
    await act(async () => tema()!.focus())
    escrever('Falar da viagem')
    await sair()
    expect(pergunta()!.textContent).toContain('Descartar o que você escreveu?')

    await clicar('Continuar escrevendo')
    expect(pergunta()).toBeNull()
    await saidaTerminar()
    expect(tema()!.value).toBe('Falar da viagem')
    expect(document.activeElement).toBe(tema())
    expect(pedidos()).toBe(0)
  })

  it('"Descartar" fecha o painel e volta para a ficha', async () => {
    await abrir()
    escrever('Falar da viagem')
    await clicar('Fechar')
    await clicar('Descartar')
    expect(tema()).toBeNull()
    await saidaTerminar()
    await respostaChegar()
    expect(document.querySelector('[role=dialog], [role=alertdialog]')).toBeNull()
  })

  it('a aula escolhida na lista também conta; texto que voltou ao que era, não', async () => {
    await abrir()
    escrever('Falar da viagem')
    escrever('Tema salvo')
    await buscarAula()
    await act(async () => document.querySelector<HTMLButtonElement>('[role=option]')!.click())
    await clicar('Fechar')
    expect(pergunta()).not.toBeNull()
    await clicar('Descartar')

    await saidaTerminar()
    await act(async () => roteador.ir(MODULO))
    await respostaChegar()
    escrever('Falar da viagem')
    escrever('Tema salvo')
    await clicar('Fechar')
    expect(pergunta()).toBeNull()
    expect(tema()).toBeNull()
  })

  it.each([['', async () => {}], [', também com a gravação em curso', () => clicar('Salvar')]])(
    'painel que não pede a pergunta fecha direto, como sempre%s', async (_, antes) => {
      await abrir({ pergunta: false })
      escrever('Falar da viagem')
      await antes()
      await clicar('Fechar')
      expect(pergunta()).toBeNull()
      expect(tema()).toBeNull()
      await saidaTerminar()
      expect(pedidos()).toBe(1)
    })

  it('o painel do módulo, na ficha da professora, pede', () => {
    const ficha = readFileSync(path.resolve(__dirname, '../src/app/teacher/alunos/[contract]/page.tsx'), 'utf8')
    expect(ficha).toMatch(/<PainelDeUrl [^>]*\bconfirmarDescarte\b/)
  })
})

describe('PainelDeUrl — com a gravação em curso', () => {
  it.each([
    ['o X', () => clicar('Fechar')],
    ['o Esc', () => esc()],
    ['o clique fora', () => clicarFora()],
  ])('%s não fecha nem pergunta; se ela é recusada, o texto está no campo e o painel volta a fechar', async (_, sair) => {
    await abrir()
    escrever('Falar da viagem')
    await clicar('Salvar')
    await sair()
    await saidaTerminar()
    expect(pergunta()).toBeNull()
    expect(tema()!.value).toBe('Falar da viagem')

    await gravacaoTerminar()
    expect(tema()!.value).toBe('Falar da viagem')
    await sair()
    expect(pergunta()!.textContent).toContain('Descartar o que você escreveu?')
    expect(pedidos()).toBe(0)
  })

  it('a que não responde não prende ninguém: o X passa a perguntar, e quem sai carrega a página de novo', async () => {
    const carregar = vi.fn()
    const deVerdade = window.location
    Object.defineProperty(window, 'location', { value: { href: MODULO, assign: carregar }, configurable: true, writable: true })
    try {
      await abrir()
      escrever('Falar da viagem')
      await clicar('Salvar')
      const salvou = Date.now()
      const relogio = vi.spyOn(Date, 'now').mockReturnValue(salvou + 11_000)
      await clicar('Fechar')
      expect(pergunta()).toBeNull()

      relogio.mockReturnValue(salvou + 13_000)
      await clicar('Fechar')
      expect(pergunta()!.textContent).toContain('Fechar sem esperar a gravação?')
      await clicar('Continuar esperando')
      expect(tema()!.value).toBe('Falar da viagem')
      await clicar('Fechar')
      await clicar('Fechar assim mesmo')
      expect(tema()).toBeNull()
      await saidaTerminar()
      // O roteador só trocaria de tela quando ela respondesse.
      expect(carregar).toHaveBeenCalledExactlyOnceWith(FICHA)
      expect(pedidos()).toBe(0)
    } finally {
      vi.restoreAllMocks()
      Object.defineProperty(window, 'location', { value: deVerdade, configurable: true, writable: true })
    }
  })
})

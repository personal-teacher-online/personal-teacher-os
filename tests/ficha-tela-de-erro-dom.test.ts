// @vitest-environment jsdom
//
// A tela de erro da ficha liga a falha ao log do servidor: o código que o Next devolve no lugar da
// mensagem chega ao registro e aparece, discreto, na tela.
import { act, createElement as h } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import ErroDaFicha from '@/app/admin/alunos/[id]/error'
import { handleClientError, type TelemetrySink } from '@/lib/telemetry/handle'

const { relatar } = vi.hoisted(() => ({ relatar: vi.fn() }))
vi.mock('@/lib/telemetry/report', () => ({ reportClientError: relatar }))

;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let container: HTMLDivElement
let root: Root

async function abrir(error: Error & { digest?: string }) {
  await act(async () => root.render(h(ErroDaFicha, { error })))
  return container.textContent ?? ''
}

/** O que o servidor grava com o relatório que a tela mandou, depois da redação de dados pessoais. */
async function gravado() {
  const linhas: { hash: string; message: string }[] = []
  const sink: TelemetrySink = {
    async uiEvent() {},
    async clientError(linha) {
      linhas.push(linha)
    },
  }
  const [message, stack, , name] = relatar.mock.lastCall!
  const corpo = JSON.stringify({ message, stack, name, path: '/admin/alunos/aluna' })
  await handleClientError(corpo, { userId: 'dona', anonKey: null }, sink, () => true)
  return linhas[0]
}

beforeEach(() => {
  relatar.mockClear()
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
})
afterEach(async () => {
  await act(async () => root.unmount())
  container.remove()
})

describe('tela de erro da ficha', () => {
  it('leva o código do servidor para o registro e para a tela', async () => {
    // Dez dígitos: o tamanho comum do digest, e o de um telefone fixo com DDD.
    const tela = await abrir(Object.assign(new Error('mensagem do servidor'), { digest: '3141592653' }))
    expect((await gravado()).message).toBe(
      'Error [digest 3141592653]: Falha ao abrir a ficha: mensagem do servidor',
    )
    expect(tela).toContain('Não foi possível carregar a ficha.')
    expect(tela).toContain('Código para o suporte: 3141592653')
    expect(tela).not.toContain('mensagem do servidor')
  })

  it('falhas com códigos diferentes ficam em registros diferentes', async () => {
    const mesma = 'a mensagem que o Next põe no lugar da original'
    await abrir(Object.assign(new Error(mesma), { digest: '3141592653' }))
    const primeira = await gravado()
    await abrir(Object.assign(new Error(mesma), { digest: '2718281828' }))
    expect((await gravado()).hash).not.toBe(primeira.hash)
  })

  it('sem código, o registro leva a mensagem e a tela não inventa um', async () => {
    const tela = await abrir(new TypeError('algo quebrou no navegador'))
    expect((await gravado()).message).toBe('TypeError: Falha ao abrir a ficha: algo quebrou no navegador')
    expect(tela).not.toContain('Código para o suporte')
    expect(tela).not.toContain('algo quebrou')
  })
})

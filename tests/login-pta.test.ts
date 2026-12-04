// @vitest-environment jsdom
//
// O LOGIN DA PTA NO MOLDE DO TUTORBIRD (04/12/2026), provado no DOM.
//
// O dono decidiu o D11 do login trocando a tela oficial direto. Este arquivo
// herda do `portal-p6-login.test.ts` o contrato que o login sempre teve e que
// a troca não pode romper: os mesmos campos (`email`, `password`, `next`), a
// mesma server action recebendo o mesmo FormData, os mesmos recados de erro,
// validação nativa do navegador e a rede do ADR-030. E cobra o que é novo: a
// tela é ÚNICA (nenhum `?visual=` desvia mais) e o olho da senha só troca o
// `type`, sem mexer no que o servidor recebe.
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { act, type ReactElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const acoes = vi.hoisted(() => {
  const chamadas: { qual: string; dados: [string, string][] }[] = []
  return {
    chamadas,
    signInWithPassword: async (formData: FormData) => {
      chamadas.push({
        qual: 'signInWithPassword',
        dados: Array.from(formData.entries()).map(([k, v]) => [k, String(v)] as [string, string]),
      })
    },
  }
})

vi.mock('@/app/login/actions', () => ({ signInWithPassword: acoes.signInWithPassword }))

const { default: LoginPage } = await import('@/app/login/page')

let raiz: Root | null = null
let caixa: HTMLDivElement | null = null

async function montar(elemento: ReactElement): Promise<HTMLDivElement> {
  caixa = document.createElement('div')
  document.body.appendChild(caixa)
  await act(async () => {
    raiz = createRoot(caixa!)
    raiz.render(elemento)
  })
  return caixa
}

async function desmontar() {
  if (raiz) await act(async () => raiz!.unmount())
  caixa?.remove()
  raiz = null
  caixa = null
}

beforeEach(() => {
  acoes.chamadas.length = 0
})
afterEach(desmontar)

const login = (q: Record<string, string> = {}) =>
  LoginPage({ searchParams: Promise.resolve(q) })

const texto = (el: Element | null) => (el?.textContent ?? '').replace(/\s+/g, ' ').trim()

function assinaturaDoForm(c: HTMLElement): string[] {
  const form = c.querySelector('form')
  expect(form, 'a tela precisa ter um formulário').not.toBeNull()
  return Array.from(form!.querySelectorAll('input, select, textarea')).map((el) =>
    [
      el.getAttribute('name') ?? '(sem nome)',
      el.getAttribute('type') ?? '(sem tipo)',
      el.hasAttribute('required') ? 'obrigatório' : 'opcional',
      el.getAttribute('autocomplete') ?? '-',
    ].join('|'),
  )
}

async function enviar(c: HTMLElement, valores: Record<string, string> = {}) {
  const form = c.querySelector('form')!
  for (const [nome, valor] of Object.entries(valores)) {
    const campo = form.querySelector<HTMLInputElement>(`[name="${nome}"]`)
    expect(campo, `o campo ${nome} precisa existir`).not.toBeNull()
    campo!.value = valor
  }
  const botao = form.querySelector<HTMLButtonElement>('button[type="submit"]')!
  await act(async () => {
    botao.click()
  })
  return botao
}

describe('login PTA · a tela é única', () => {
  it('/login serve o login no molde do TutorBird: superfície PTA, faixa de marca, sem a capa noturna', async () => {
    const c = await montar(await login())
    expect(c.querySelector('main')?.getAttribute('data-visual')).toBe('pta')
    expect(c.querySelector('[data-surface="pta"]')).not.toBeNull()
    expect(c.querySelector('.pta-cartao .pta-faixa img')?.getAttribute('alt')).toBe(
      'Personal Teacher Academy',
    )
    expect(c.querySelector('.glass')).toBeNull()
    expect(c.querySelector('[data-visual="proposta"]')).toBeNull()
    expect(texto(c.querySelector('h1'))).toBe('Entre na sua conta')
  })

  it('nenhum `?visual=` desvia mais — nem a palavra que abria a bancada', async () => {
    for (const visual of ['proposta', 'noturna', 'clara', '']) {
      const c = await montar(await login({ visual }))
      expect(c.querySelector('main')?.getAttribute('data-visual'), `?visual=${visual}`).toBe('pta')
      await desmontar()
    }
  })
})

describe('login PTA · o contrato com o servidor não mudou', () => {
  it('os mesmos campos, na mesma ordem, com o mesmo contrato', async () => {
    expect(assinaturaDoForm(await montar(await login()))).toEqual([
      'email|email|obrigatório|email',
      'password|password|obrigatório|current-password',
    ])
  })

  it('o `next` escondido viaja na frente (deep link do aviso)', async () => {
    const c = await montar(await login({ next: '/portal/aulas' }))
    expect(assinaturaDoForm(c)[0]).toBe('next|hidden|opcional|-')
    expect(c.querySelector('input[name="next"]')?.getAttribute('value')).toBe('/portal/aulas')
  })

  it('o clique em Entrar entrega à signInWithPassword o mesmo FormData de sempre', async () => {
    const c = await montar(await login({ next: '/portal/aulas' }))
    const botao = await enviar(c, { email: 'aluna@exemplo.com', password: 'segredo-1' })
    expect(texto(botao)).toBe('Entrar')
    expect(botao.hasAttribute('formaction')).toBe(false)
    expect(acoes.chamadas).toEqual([
      {
        qual: 'signInWithPassword',
        dados: [
          ['next', '/portal/aulas'],
          ['email', 'aluna@exemplo.com'],
          ['password', 'segredo-1'],
        ],
      },
    ])
  })

  it('envio vazio: o navegador segura, a action não roda', async () => {
    const c = await montar(await login())
    expect(c.querySelector('form')!.hasAttribute('novalidate')).toBe(false)
    expect(c.querySelectorAll('[data-slot="campo-erro"]')).toHaveLength(0)
    expect(c.querySelectorAll('[data-slot="campo"]')).toHaveLength(0)
    await enviar(c)
    expect(acoes.chamadas).toHaveLength(0)
  })

  it('os rótulos existem para leitor de tela, ligados aos campos', async () => {
    const c = await montar(await login())
    expect(texto(c.querySelector('label[for="email"]'))).toBe('E-mail')
    expect(texto(c.querySelector('label[for="password"]'))).toBe('Senha')
    const ph = Array.from(c.querySelectorAll('form input:not([type="hidden"])')).map((i) =>
      i.getAttribute('placeholder'),
    )
    expect(ph).toEqual(['E-mail', 'Senha'])
  })
})

describe('login PTA · recados de erro', () => {
  const esperado: Record<string, string> = {
    credenciais:
      'E-mail ou senha incorretos. Se você ainda não criou sua senha, use “Esqueci minha senha” abaixo.',
    'link-invalido':
      'Este link expirou ou já foi usado. Entre com sua senha ou peça um novo em “Esqueci minha senha”.',
  }

  for (const erro of Object.keys(esperado)) {
    it(`?erro=${erro} diz a frase inteira, como alerta`, async () => {
      const c = await montar(await login({ erro }))
      const alertas = Array.from(c.querySelectorAll('[role="alert"]')).map(texto)
      expect(alertas).toEqual([esperado[erro]])
    })
  }

  it('sem erro, nenhum alerta', async () => {
    const c = await montar(await login())
    expect(c.querySelectorAll('[role="alert"]')).toHaveLength(0)
  })
})

describe('login PTA · o olho da senha', () => {
  it('mostra e esconde trocando só o `type`; nome e valor ficam', async () => {
    const c = await montar(await login())
    const campo = c.querySelector<HTMLInputElement>('input[name="password"]')!
    const olho = c.querySelector<HTMLButtonElement>('button[aria-label="Mostrar senha"]')!
    expect(olho.getAttribute('type')).toBe('button')
    campo.value = 'segredo-1'

    await act(async () => olho.click())
    expect(campo.getAttribute('type')).toBe('text')
    expect(olho.getAttribute('aria-pressed')).toBe('true')
    // rótulo fixo + aria-pressed: o leitor de tela diz "Mostrar senha, pressionado"
    expect(olho.getAttribute('aria-label')).toBe('Mostrar senha')

    await act(async () => olho.click())
    expect(campo.getAttribute('type')).toBe('password')
    expect(campo.value).toBe('segredo-1')
    expect(campo.getAttribute('name')).toBe('password')
    // o olho não é botão de envio: clicar nele não chama a action
    expect(acoes.chamadas).toHaveLength(0)
  })

  it('enviar com a senha à mostra a esconde de novo (o gerenciador de senhas reconhece o campo)', async () => {
    const c = await montar(await login())
    const olho = c.querySelector<HTMLButtonElement>('button[aria-label="Mostrar senha"]')!
    await act(async () => olho.click())
    const campo = c.querySelector<HTMLInputElement>('input[name="password"]')!
    expect(campo.getAttribute('type')).toBe('text')

    await enviar(c, { email: 'aluna@exemplo.com', password: 'segredo-1' })
    expect(campo.getAttribute('type')).toBe('password')
    expect(olho.getAttribute('aria-pressed')).toBe('false')
    // e o servidor recebeu a senha do mesmo jeito
    expect(acoes.chamadas[0]?.dados).toContainEqual(['password', 'segredo-1'])
  })

  it('o olho usa a classe `.pta-olho`, que declara 44px de alvo (pino de fonte)', async () => {
    const c = await montar(await login())
    const olho = c.querySelector('button[aria-label="Mostrar senha"]')!
    expect(olho.className).toContain('pta-olho')
    const css = readFileSync(path.resolve(__dirname, '../src/app/globals.css'), 'utf8')
    const regra = css.slice(css.indexOf('.pta-olho {'), css.indexOf('}', css.indexOf('.pta-olho {')))
    expect(regra).toContain('width: 44px')
    expect(regra).toContain('height: 44px')
  })

  it('o campo de senha reserva o espaço do olho em CSS fora de camada (utility do Tailwind perderia)', async () => {
    const c = await montar(await login())
    const campo = c.querySelector('input[name="password"]')!
    expect(campo.className).toContain('pta-campo-com-olho')
    expect(campo.className).not.toMatch(/\bpr-\d/)
    const css = readFileSync(path.resolve(__dirname, '../src/app/globals.css'), 'utf8')
    const ini = css.indexOf('.pta-campo-com-olho {')
    expect(css.slice(ini, css.indexOf('}', ini))).toContain('padding-right: 48px')
  })
})

describe('login PTA · links e fonte', () => {
  it('"Esqueci minha senha" leva à recuperação (sem a bancada) e o pé tem Privacidade', async () => {
    const c = await montar(await login())
    const links = Array.from(c.querySelectorAll('a')).map((a) => [texto(a), a.getAttribute('href')])
    expect(links).toEqual([
      ['Esqueci minha senha', '/recuperar-senha'],
      ['Privacidade', '/privacidade'],
    ])
  })

  it('a rede do ADR-030 está DENTRO do <form>', () => {
    const fonte = readFileSync(path.resolve(__dirname, '../src/app/login/page.tsx'), 'utf8')
    const form = fonte.slice(fonte.indexOf('<form action={'), fonte.indexOf('</form>'))
    expect(form).toContain('<ResgateDoEnvio />')
  })
})

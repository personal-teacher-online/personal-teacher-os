// PR 3 do ADR-048 (Lei 1): o container roda em UTC por declaração, não por
// acaso da imagem base. O `builder` também: o `next build` pré-renderiza páginas.
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

interface Estagio {
  /** todo valor que algum ENV deu ao TZ, na ordem */
  valores: string[]
  /** o TZ em vigor em cada RUN (undefined: ninguém declarou ainda) */
  tzNosRun: (string | undefined)[]
  /** o TZ em vigor no fim do estágio: o que o CMD herda */
  final: string | undefined
  /** `ARG TZ`: no Docker, o ARG vira variável de ambiente do RUN */
  argTz: boolean
}

const semAspas = (v: string) => v.trim().replace(/^["']|["']$/g, '')

/** Lê o Dockerfile instrução a instrução, seguindo o TZ em vigor em cada estágio. */
function analisar(dockerfile: string): Map<string, Estagio> {
  const linhas = dockerfile.replace(/\\\r?\n/g, ' ').split(/\r?\n/)
  const estagios = new Map<string, Estagio>()
  let atual: Estagio | null = null
  for (const linha of linhas) {
    const from = linha.match(/^\s*FROM\s+\S+(?:\s+AS\s+(\S+))?/i)
    if (from) {
      atual = { valores: [], tzNosRun: [], final: undefined, argTz: false }
      estagios.set((from[1] ?? `sem-nome-${estagios.size}`).toLowerCase(), atual)
      continue
    }
    if (!atual) continue
    if (/^\s*ARG\s+TZ(\s|=|$)/i.test(linha)) {
      atual.argTz = true
      continue
    }
    if (/^\s*RUN\s/i.test(linha)) {
      atual.tzNosRun.push(atual.final)
      continue
    }
    const env = linha.match(/^\s*ENV\s+(.*)$/i)
    if (!env) continue
    const corpo = env[1].trim()
    // forma antiga: `ENV CHAVE valor com espaços` (uma variável só)
    const antiga = corpo.match(/^([A-Za-z_][A-Za-z0-9_]*)\s+([^=].*)$/)
    if (antiga) {
      if (antiga[1] === 'TZ') {
        atual.final = semAspas(antiga[2])
        atual.valores.push(atual.final)
      }
      continue
    }
    for (const par of corpo.matchAll(/(?:^|\s)TZ=("[^"]*"|'[^']*'|\S+)/g)) {
      atual.final = semAspas(par[1])
      atual.valores.push(atual.final)
    }
  }
  return estagios
}

/** O que a Lei 1 exige do Dockerfile; devolve os defeitos, em português. */
function defeitos(dockerfile: string): string[] {
  const estagios = analisar(dockerfile)
  const erros: string[] = []
  for (const nome of ['builder', 'runner']) {
    if (!estagios.has(nome)) erros.push(`estágio ${nome} sumiu`)
  }
  for (const [nome, e] of estagios) {
    if (e.argTz) erros.push(`${nome}: ARG TZ`)
    for (const v of e.valores) if (v !== 'UTC') erros.push(`${nome}: TZ=${v}`)
    if (nome === 'builder' || nome === 'runner') {
      e.tzNosRun.forEach((tz, i) => {
        if (tz !== 'UTC') erros.push(`${nome}: RUN ${i + 1} sem TZ=UTC`)
      })
      if (e.final !== 'UTC') erros.push(`${nome}: termina sem TZ=UTC`)
    }
  }
  return erros
}

describe('Dockerfile em UTC (Lei 1)', () => {
  it('builder e runner rodam todo RUN e terminam em UTC; nenhum outro fuso, nenhum ARG TZ', () => {
    expect(defeitos(readFileSync('Dockerfile', 'utf8'))).toEqual([])
  })
})

// Revisão de risco, leituras 1 e 2: a leitura do Dockerfile não pode ser
// enganada pela forma antiga do ENV, por um TZ posterior, por um fuso trocado
// só na hora do build nem por um ARG.
describe('a leitura do Dockerfile pega o fuso que vale em cada passo', () => {
  const bom = 'FROM x AS builder\nENV A=1 TZ=UTC\nRUN npm run build\nFROM x AS runner\nENV TZ=UTC\nCMD ["node"]\n'

  it('o modelo bom passa', () => {
    expect(defeitos(bom)).toEqual([])
  })

  it.each([
    ['forma antiga com outro fuso', bom.replace('ENV TZ=UTC\nCMD', 'ENV TZ America/Sao_Paulo\nCMD')],
    ['outro fuso depois do UTC', bom.replace('CMD', 'ENV B=2 TZ=America/Cuiaba\nCMD')],
    ['Brasília no build e UTC depois', 'FROM x AS builder\nENV TZ=America/Sao_Paulo\nRUN npm run build\nENV TZ=UTC\nFROM x AS runner\nENV TZ=UTC\n'],
    ['UTC só depois do build', 'FROM x AS builder\nRUN npm run build\nENV TZ=UTC\nFROM x AS runner\nENV TZ=UTC\n'],
    ['ARG TZ', bom.replace('ENV A=1 TZ=UTC', 'ARG TZ=America/Sao_Paulo\nENV A=1 TZ=UTC')],
    ['runner sem TZ', bom.replace('ENV TZ=UTC\nCMD', 'ENV NODE_ENV=production\nCMD')],
    ['estágio sem nome com outro fuso', `FROM x\nENV TZ=America/Sao_Paulo\n${bom}`],
  ])('reprova: %s', (_nome, texto) => {
    expect(defeitos(texto).length).toBeGreaterThan(0)
  })

  it('continuação de linha e aspas', () => {
    expect(defeitos('FROM x AS builder\nENV A=1 \\\n    TZ="UTC" \\\n    B=2\nRUN y\nFROM x AS runner\nENV TZ UTC\n')).toEqual([])
  })
})

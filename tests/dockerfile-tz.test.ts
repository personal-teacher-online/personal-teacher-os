// PR 3 do ADR-048 (Lei 1): o container roda em UTC por declaração, não por
// acaso da imagem base. O `builder` também: o `next build` pré-renderiza páginas.
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

/**
 * O `TZ` que vale no fim de cada estágio (`FROM … AS nome`): o último `ENV` que o
 * define ganha, nas duas formas do Dockerfile (`ENV TZ=UTC …` e `ENV TZ UTC`).
 * `undefined` quando o estágio não define `TZ`.
 */
function tzPorEstagio(dockerfile: string): Map<string, string | undefined> {
  const linhas = dockerfile.replace(/\\\r?\n/g, ' ').split(/\r?\n/)
  const estagios = new Map<string, string | undefined>()
  let atual: string | null = null
  for (const linha of linhas) {
    const from = linha.match(/^\s*FROM\s+\S+(?:\s+AS\s+(\S+))?/i)
    if (from) {
      atual = (from[1] ?? `sem-nome-${estagios.size}`).toLowerCase()
      estagios.set(atual, undefined)
      continue
    }
    const env = linha.match(/^\s*ENV\s+(.*)$/i)
    if (!atual || !env) continue
    const corpo = env[1].trim()
    // forma antiga: `ENV CHAVE valor com espaços` (uma variável só)
    const antiga = corpo.match(/^([A-Za-z_][A-Za-z0-9_]*)\s+([^=].*)$/)
    if (antiga && !antiga[1].includes('=')) {
      if (antiga[1] === 'TZ') estagios.set(atual, antiga[2].trim().replace(/^["']|["']$/g, ''))
      continue
    }
    for (const par of corpo.matchAll(/(?:^|\s)TZ=("[^"]*"|'[^']*'|\S+)/g)) {
      estagios.set(atual, par[1].replace(/^["']|["']$/g, ''))
    }
  }
  return estagios
}

describe('Dockerfile em UTC (Lei 1)', () => {
  const estagios = tzPorEstagio(readFileSync('Dockerfile', 'utf8'))

  it.each(['builder', 'runner'])('o estágio %s termina com TZ=UTC', (nome) => {
    expect(estagios.has(nome), `estágio ${nome} sumiu do Dockerfile`).toBe(true)
    expect(estagios.get(nome)).toBe('UTC')
  })

  it('nenhum estágio termina com outro fuso', () => {
    for (const [nome, tz] of estagios) {
      if (tz !== undefined) expect(tz, `estágio ${nome}`).toBe('UTC')
    }
  })
})

// Revisão de risco, leitura 1 (Aviso 5): a leitura do Dockerfile não pode ser
// enganada pela forma antiga do ENV nem por um TZ posterior que ganha do UTC.
describe('a leitura do Dockerfile vê o TZ que vale', () => {
  it.each([
    ['forma nova', 'FROM x AS runner\nENV A=1 TZ=UTC\n', 'UTC'],
    ['forma antiga', 'FROM x AS runner\nENV TZ America/Sao_Paulo\n', 'America/Sao_Paulo'],
    ['forma antiga depois do UTC ganha', 'FROM x AS runner\nENV TZ=UTC\nENV TZ America/Sao_Paulo\n', 'America/Sao_Paulo'],
    ['forma nova depois do UTC ganha', 'FROM x AS runner\nENV TZ=UTC\nENV B=2 TZ=America/Cuiaba\n', 'America/Cuiaba'],
    ['continuação de linha', 'FROM x AS runner\nENV A=1 \\\n    TZ="UTC" \\\n    B=2\n', 'UTC'],
    ['sem TZ', 'FROM x AS runner\nENV NODE_ENV=production\n', undefined],
  ])('%s', (_nome, texto, esperado) => {
    expect(tzPorEstagio(texto).get('runner')).toBe(esperado)
  })
})

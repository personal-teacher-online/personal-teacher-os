// PR 3 do ADR-048 (Lei 1): o container roda em UTC por declaração, não por
// acaso da imagem base. O `builder` também: o `next build` pré-renderiza páginas.
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

/** Instruções ENV de cada estágio (`FROM … AS nome`), com as linhas `\` juntadas. */
function envPorEstagio(dockerfile: string): Map<string, string[]> {
  const linhas = dockerfile.replace(/\\\r?\n/g, ' ').split(/\r?\n/)
  const estagios = new Map<string, string[]>()
  let atual: string[] | null = null
  for (const linha of linhas) {
    const from = linha.match(/^\s*FROM\s+\S+(?:\s+AS\s+(\S+))?/i)
    if (from) {
      atual = []
      estagios.set((from[1] ?? `sem-nome-${estagios.size}`).toLowerCase(), atual)
      continue
    }
    if (atual && /^\s*ENV\s/i.test(linha)) atual.push(linha.trim())
  }
  return estagios
}

describe('Dockerfile em UTC (Lei 1)', () => {
  const estagios = envPorEstagio(readFileSync('Dockerfile', 'utf8'))

  it.each(['builder', 'runner'])('o estágio %s declara TZ=UTC', (nome) => {
    const envs = estagios.get(nome)
    expect(envs, `estágio ${nome} sumiu do Dockerfile`).toBeDefined()
    expect(envs!.some((env) => /(^|\s)TZ=UTC(\s|$)/.test(env))).toBe(true)
  })

  it('nenhum estágio põe outro fuso', () => {
    for (const [nome, envs] of estagios) {
      for (const env of envs) {
        const tz = env.match(/(?:^|\s)TZ=(\S+)/)
        if (tz) expect(tz[1], `estágio ${nome}`).toBe('UTC')
      }
    }
  })
})

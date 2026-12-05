// Lei 7: a CI barra a PR que altera, renomeia ou apaga migration que já está na `main`.
// Roda o script de verdade (o mesmo que a CI chama) em repositórios git temporários.
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { RAIZ, RepoTemporario } from './helpers/repo-temporario'

const SCRIPT = path.join(RAIZ, '.github', 'scripts', 'migrations-imutaveis.mjs')
const ANTIGA = 'supabase/migrations/20260101000000_antiga.sql'

describe('migration que já está na main não muda', () => {
  let repo: RepoTemporario

  beforeEach(() => {
    repo = new RepoTemporario()
    repo.escrever(ANTIGA, 'create table a (id int);\n')
    repo.escrever('docs/a.md', 'a\n')
    repo.git('add', '.')
    repo.git('commit', '-q', '-m', 'base')
    repo.git('checkout', '-q', '-b', 'pr')
  })
  afterEach(() => repo.limpar())

  const conferir = (...args: string[]) => {
    repo.git('add', '-A')
    repo.git('commit', '-q', '-m', 'mudanca')
    return spawnSync(process.execPath, [SCRIPT, ...args], { cwd: repo.dir, encoding: 'utf8' })
  }

  it('migration nova passa, e mudança fora da pasta também', () => {
    repo.escrever('supabase/migrations/20260102000000_nova.sql', 'create table b (id int);\n')
    repo.escrever('docs/a.md', 'b\n')
    const r = conferir('main')
    expect(r.status, r.stderr).toBe(0)
  })

  it('migration nova que entrou na main depois não conta como apagada pela PR', () => {
    repo.git('checkout', '-q', 'main')
    repo.escrever('supabase/migrations/20260103000000_de_outra_pr.sql', 'select 1;\n')
    repo.git('add', '.')
    repo.git('commit', '-q', '-m', 'outra pr')
    repo.git('checkout', '-q', 'pr')
    repo.escrever('docs/a.md', 'b\n')
    const r = conferir('main')
    expect(r.status, r.stderr).toBe(0)
  })

  it('alterar uma migration antiga barra', () => {
    repo.escrever(ANTIGA, 'create table a (id bigint);\n')
    const r = conferir('main')
    expect(r.status).toBe(1)
    expect(r.stderr).toContain(ANTIGA)
  })

  it('renomear uma migration antiga barra', () => {
    repo.git('mv', ANTIGA, 'supabase/migrations/20260102000000_outro_nome.sql')
    const r = conferir('main')
    expect(r.status).toBe(1)
    expect(r.stderr).toContain(ANTIGA)
  })

  it('apagar uma migration antiga barra', () => {
    repo.git('rm', '-q', ANTIGA)
    expect(conferir('main').status).toBe(1)
  })

  it('migration nova com timestamp anterior ao último da main barra', () => {
    repo.escrever('supabase/migrations/20251231000000_atrasada.sql', 'select 1;\n')
    const r = conferir('main')
    expect(r.status).toBe(1)
    expect(r.stderr).toContain('atrasada')
  })

  it('timestamp igual ao último barra', () => {
    repo.escrever('supabase/migrations/20260101000000_mesmo.sql', 'select 1;\n')
    expect(conferir('main').status).toBe(1)
  })

  it('arquivo fora do formato da CLI barra (ele seria ignorado, e um README trancaria a pasta)', () => {
    repo.escrever('supabase/migrations/README.md', 'leia-me\n')
    expect(conferir('main').status).toBe(1)
  })

  it('timestamp de amanhã passa', () => {
    const amanha = new Date(Date.now() + 86_400_000).toISOString().replace(/\D/g, '').slice(0, 14)
    repo.escrever(`supabase/migrations/${amanha}_amanha.sql`, 'select 1;\n')
    const r = conferir('main')
    expect(r.status, r.stderr).toBe(0)
  })

  it('arquivo fora do formato que já está na main não vira o "último"', () => {
    repo.git('checkout', '-q', 'main')
    repo.escrever('supabase/migrations/README.md', 'leia-me\n')
    repo.git('add', '.')
    expect(repo.git('commit', '-q', '-m', 'readme').status).toBe(0)
    repo.git('checkout', '-q', 'pr')
    expect(repo.git('merge', '-q', 'main').status).toBe(0)
    repo.escrever('supabase/migrations/20260102000000_nova.sql', 'select 1;\n')
    const r = conferir('main')
    expect(r.status, r.stderr).toBe(0)
  })

  it('timestamp muito no futuro barra (trancaria as próximas)', () => {
    repo.escrever('supabase/migrations/20990101000000_futuro.sql', 'select 1;\n')
    const r = conferir('main')
    expect(r.status).toBe(1)
    expect(r.stderr).toContain('7 dias')
  })

  it('sem base, ou com base que não existe, barra em vez de passar', () => {
    repo.escrever('docs/a.md', 'b\n')
    expect(conferir().status).toBe(1)
    expect(conferir('nao-existe').status).toBe(1)
  })

  it('a CI chama a checagem dentro do job obrigatório, em PR e na fila de merge', () => {
    const ci = readFileSync(path.join(RAIZ, '.github', 'workflows', 'ci.yml'), 'utf8')
    const obrigatorio = ci.slice(ci.indexOf('\n  verificar:'), ci.indexOf('\n  vazamento:'))
    expect(obrigatorio).toContain('name: tsc + lint + suíte')
    const passo = obrigatorio.split(/\n {6}- /).find((p) => p.includes('migrations-imutaveis.mjs'))
    expect(passo, 'o passo saiu do job obrigatório').toBeDefined()
    expect(passo).toContain("\n        if: github.event_name != 'push'\n")
    expect(passo).toContain(
      "BASE: ${{ github.event_name == 'merge_group' && github.event.merge_group.base_sha || 'origin/main' }}\n",
    )
    expect(passo).toContain('\n        run: node .github/scripts/migrations-imutaveis.mjs "$BASE"\n')
    expect(passo).not.toMatch(/continue-on-error|shell:|working-directory:/)
    expect(ci.slice(0, ci.indexOf('\njobs:')), '`defaults` no workflow muda o passo').not.toMatch(/^['"]?defaults['"]?\s*:/m)
    const cabecalho = obrigatorio.slice(0, obrigatorio.indexOf('\n    steps:'))
    // `needs` com um job pulado deixa este pulado, e check obrigatório pulado conta como aprovado.
    expect(cabecalho).not.toMatch(/^ {4}['"]?(if|continue-on-error|needs|defaults)['"]?\s*:/m)
  })
})

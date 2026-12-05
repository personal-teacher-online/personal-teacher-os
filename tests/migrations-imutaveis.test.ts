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
    expect(desviosDaChamada(ci)).toEqual([])
  })

  it('a conferência do ci.yml acusa os jeitos conhecidos de neutralizar o passo', () => {
    const ci = readFileSync(path.join(RAIZ, '.github', 'workflows', 'ci.yml'), 'utf8')
    const job = '\n  verificar:\n'
    const casos = [
      ci.replace('node .github/scripts/migrations-imutaveis.mjs "$BASE"', 'true'),
      ci.replace(job, `${job}    if: false\n`),
      ci.replace(job, `${job}    "needs": [outro]\n`),
      ci.replace('\n  vazamento:', '\n    continue-on-error: true\n\n  vazamento:'),
      `${ci}\ndefaults:\n  run:\n    working-directory: falso\n`,
      ci.replace('\njobs:', '\nenv:\n  NODE_OPTIONS: --require ./falso.js\n\njobs:'),
      ci.replace("        if: github.event_name != 'push'\n", "        if: github.event_name != 'push'\n        shell: sh\n"),
      ci.replace('          BASE: ', '          OUTRA: x\n          BASE: '),
      ci.replace('      - name: Migration que já está na main não muda (Lei 7)\n', '      - continue-on-error: true\n'),
      ci.replace('\njobs:', '\nenv:\n  GIT_LITERAL_PATHSPECS: 1\n\njobs:'),
      ci.replace('      TZ: UTC', '      GIT_LITERAL_PATHSPECS: 1\n      TZ: UTC'),
      ci.replace('          fetch-depth: 0\n', '          fetch-depth: 0\n          ref: main\n'),
      ci.replace('      - name: Dependências\n        run: npm ci\n', '').replace(
        '      # Lei 7.',
        '      - name: Dependências\n        run: npm ci\n\n      # Lei 7.',
      ),
    ]
    for (const caso of casos) expect(desviosDaChamada(caso)).not.toEqual([])
  })
})

/**
 * O que, no ci.yml, faria o passo da Lei 7 deixar de barrar. Lombada contra descuido: a PR pode reescrever
 * este teste junto (fica com a revisão de risco e com a issue de levar a checagem para fora da PR).
 */
function desviosDaChamada(ci: string): string[] {
  const desvios: string[] = []
  // `defaults` em qualquer ponto do workflow muda o shell ou a pasta de todos os passos.
  if (/^['"]?defaults['"]?\s*:/m.test(ci)) desvios.push('defaults no workflow')
  // `env` no topo vale para todos os passos; variável do git muda o que o `git diff` do script enxerga.
  if (/^['"]?env['"]?\s*:/m.test(ci)) desvios.push('env no topo do workflow')
  if (/^\s+['"]?GIT_[A-Z_]+['"]?\s*:/m.test(ci)) desvios.push('variável GIT_ no workflow')
  // NODE_OPTIONS só para memória (o tsc usa); `--require` ou `--import` trocariam o que o node roda.
  for (const linha of ci.match(/^.*NODE_OPTIONS.*$/gm) ?? []) {
    if (!/^\s+NODE_OPTIONS: --max-old-space-size=\d+$/.test(linha)) desvios.push(`NODE_OPTIONS: ${linha.trim()}`)
  }
  const inicio = ci.indexOf('\n  verificar:')
  if (inicio < 0) return [...desvios, 'job verificar sumiu']
  const resto = ci.slice(inicio + 1)
  const fim = resto.slice(1).search(/\n {2}['"]?[\w-]+['"]?\s*:/)
  const job = fim < 0 ? resto : resto.slice(0, fim + 1)
  if (!job.includes('name: tsc + lint + suíte')) desvios.push('o job não é o obrigatório')
  // `needs` com um job pulado deixa este pulado, e check obrigatório pulado conta como aprovado.
  for (const m of job.matchAll(/^ {4}['"]?(if|continue-on-error|needs|defaults)['"]?\s*:/gm)) desvios.push(`job: ${m[1]}`)
  const passos = job.split(/\n {6}- /)
  const indice = passos.findIndex((p) => p.includes('migrations-imutaveis.mjs'))
  if (indice < 0) return [...desvios, 'o passo saiu do job obrigatório']
  // Logo depois de checkout e setup-node: antes do `npm ci`, nenhum script do package.json mexe no ambiente.
  if (indice !== 3) desvios.push('o passo não é o primeiro depois de checkout e setup-node')
  if (/^\s+['"]?ref['"]?\s*:/m.test(passos[1] ?? '')) desvios.push('checkout com ref: HEAD deixaria de ser a PR')
  const passo = passos[indice]
  const esperado = [
    'name: Migration que já está na main não muda (Lei 7)',
    "        if: github.event_name != 'push'",
    '        env:',
    "          BASE: ${{ github.event_name == 'merge_group' && github.event.merge_group.base_sha || 'origin/main' }}",
    '        run: node .github/scripts/migrations-imutaveis.mjs "$BASE"',
  ]
  // A primeira linha (a do traço) entra na comparação: ela também pode trazer uma chave do passo.
  const linhas = passo.split('\n').filter((l) => l.trim() && !l.trim().startsWith('#'))
  if (linhas.join('\n') !== esperado.join('\n')) desvios.push('o passo não é exatamente o esperado')
  return desvios
}

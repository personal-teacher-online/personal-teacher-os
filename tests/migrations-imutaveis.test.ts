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
      ci.replace('      - uses: actions/setup-node@v4', '      - run: echo GIT_LITERAL_PATHSPECS=1 >> "$GITHUB_ENV"\n      - uses: actions/setup-node@v4'),
      ci.replace('      TZ: UTC', '      TZ: UTC\n      BASH_ENV: ./falso.sh'),
      ci.replace('    env:\n      TZ: UTC', '    env: { TZ: UTC, GIT_LITERAL_PATHSPECS: "1" }'),
      ci.replace('        run: node .github/scripts/migrations-imutaveis.mjs "$BASE"\n', '        run: node .github/scripts/migrations-imutaveis.mjs "$BASE"\n        continue-on-error: true\n'),
      ci.replace('    timeout-minutes: 45\n', '').replace('\n  vazamento:', '\n    timeout-minutes: 45\n    needs: [outro]\n\n  vazamento:'),
      ci.replace('  pull_request:\n', '').replace('  merge_group:\n', ''),
      ci.replace('    branches: [main]\n', ''),
      ci.replace('permissions:\n  contents: read\n', 'permissions: write-all\n'),
      ci.replace('\n  vazamento:', '\n  copia:\n    name: tsc + lint + suíte\n    runs-on: ubuntu-24.04\n    steps:\n      - run: true\n\n  vazamento:'),
      ci.replace('# CI —', '# CI\u2028env:\n#'),
      ci.replace('      - name: Dependências\n        run: npm ci\n', '').replace(
        '      # Lei 7.',
        '      - name: Dependências\n        run: npm ci\n\n      # Lei 7.',
      ),
    ]
    for (const caso of casos) {
      expect(caso).not.toBe(ci) // o `replace` achou o trecho; senão o caso não testaria nada
      expect(desviosDaChamada(caso)).not.toEqual([])
    }
  })
})

/** O começo do job obrigatório, até o passo da Lei 7, sem comentários. Mudar aqui é mudar a trava. */
const COMECO_DO_JOB = [
  '  verificar:',
  '    name: tsc + lint + suíte',
  '    runs-on: ubuntu-24.04',
  '    timeout-minutes: 45',
  '    env:',
  '      TZ: UTC',
  '    steps:',
  '      - uses: actions/checkout@v4',
  '        with:',
  '          fetch-depth: 0',
  '      - uses: actions/setup-node@v4',
  '        with:',
  '          node-version: 24',
  '          cache: npm',
  '      - name: Migration que já está na main não muda (Lei 7)',
  "        if: github.event_name != 'push'",
  '        env:',
  "          BASE: ${{ github.event_name == 'merge_group' && github.event.merge_group.base_sha || 'origin/main' }}",
  '        run: node .github/scripts/migrations-imutaveis.mjs "$BASE"',
]
/** O topo do workflow, até `jobs:`, sem comentários. Gatilho (`on`) mudado pode pular o passo e deixar o check verde. */
const TOPO = [
  'name: CI',
  'on:',
  '  pull_request:',
  '  push:',
  '    branches: [main]',
  '  merge_group:',
  'concurrency:',
  "  group: ci-${{ github.event_name == 'pull_request' && github.ref || github.sha }}",
  '  cancel-in-progress: true',
  'permissions:',
  '  contents: read',
  'jobs:',
]
const CHAVES_DO_JOB = ['name', 'runs-on', 'timeout-minutes', 'env', 'steps']

/**
 * O que, no ci.yml, faria o passo da Lei 7 deixar de barrar. Compara por lista do que é permitido (o começo do
 * job, letra a letra, e as chaves do topo e do job), não por lista do que é proibido. Lombada contra descuido: a PR
 * pode reescrever este teste junto (fica com a revisão de risco e com a #233, que leva a checagem para fora da PR).
 */
function desviosDaChamada(ci: string): string[] {
  const desvios: string[] = []
  const util = (l: string) => l.trim() !== '' && !l.trim().startsWith('#')
  const semComentario = (l: string) => l.replace(/\s+#.*$/, '')
  // Quebra de linha que o YAML enxerga e o `split('\n')` não (e tab, CR, BOM): recusar em vez de interpretar.
  if (/[\r\t\u0085\u2028\u2029\uFEFF]/.test(ci)) desvios.push('caractere de controle ou quebra invisível no arquivo')
  // Topo letra a letra: gatilhos, `concurrency`, `permissions`; e `env` ou `defaults` ali valeriam para todos os passos.
  const linhas = ci.split('\n').filter(util).map(semComentario)
  const fimDoTopo = linhas.indexOf('jobs:')
  if (fimDoTopo < 0 || linhas.slice(0, fimDoTopo + 1).join('\n') !== TOPO.join('\n')) desvios.push('o topo não é exatamente o esperado')
  for (const l of linhas.slice(fimDoTopo + 1).filter((l) => /^\S/.test(l))) desvios.push(`topo depois de jobs: ${l}`)
  // O job obrigatório aparece uma vez só (cópia com o mesmo nome deixaria dois checks com esse nome).
  if (ci.split('\n  verificar:').length !== 2) desvios.push('job verificar ausente ou repetido')
  if (ci.split('name: tsc + lint + suíte').length !== 2) desvios.push('nome do check obrigatório ausente ou repetido')
  const inicio = ci.indexOf('\n  verificar:')
  if (inicio < 0) return [...desvios, 'job verificar sumiu']
  const resto = ci.slice(inicio + 1)
  // O job termina na próxima chave de 2 espaços; comentário nessa coluna não fecha o job.
  const fim = resto.slice(1).search(/\n {2}[^\s#]/)
  const job = (fim < 0 ? resto : resto.slice(0, fim + 1)).split('\n').filter(util).map(semComentario)
  // Começo do job letra a letra: nenhum passo, ambiente ou opção de checkout antes do passo da Lei 7.
  const comeco = job.slice(0, COMECO_DO_JOB.length)
  if (comeco.join('\n') !== COMECO_DO_JOB.join('\n')) desvios.push('o começo do job não é exatamente o esperado')
  // O passo seguinte começa um passo novo, nunca acrescenta chave ao da Lei 7.
  const seguinte = job[COMECO_DO_JOB.length]
  if (seguinte !== undefined && !/^ {6}- /.test(seguinte)) desvios.push(`depois do passo da Lei 7: ${seguinte}`)
  // Chaves do job em qualquer ponto (`needs` com um job pulado deixa este pulado, e pulado conta como aprovado).
  for (const l of job.filter((l) => /^ {4}\S/.test(l))) {
    const chave = /^ {4}['"]?([\w-]+)['"]?\s*:/.exec(l)?.[1]
    if (!chave || !CHAVES_DO_JOB.includes(chave)) desvios.push(`job: ${l.trim()}`)
  }
  return desvios
}

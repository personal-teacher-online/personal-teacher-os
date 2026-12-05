// Lei 7: migration que já está na `main` não muda (nem renomeia, nem some); mudança é migration nova, com timestamp
// maior que o da última.
//
// O Supabase não reaplica arquivo editado, então o erro passaria calado até o banco de produção e o repositório
// divergirem. Roda dentro do job obrigatório da CI ("tsc + lint + suíte"), em PR e na fila de merge.
//
// Uso: node .github/scripts/migrations-imutaveis.mjs <commit ou ref da base>
// Desfazer uma migration também é migration nova. Exceção (dado real achado numa antiga, como no ADR-039) é decisão do
// dono: a PR muda esta checagem e o merge é dele.
//
// Sem base, ou com a comparação falhando, barra: sem a lista de arquivos a checagem não decide nada.
import { spawnSync } from 'node:child_process'
import path from 'node:path'

const base = process.argv[2]
if (!base) {
  console.error('::error::Faltou a base da comparação; sem ela a checagem de migrations não decide.')
  process.exit(1)
}

// `...`: só o que esta mudança fez desde que saiu da base. `--no-renames`: renomear aparece como apagar + criar.
// `-z`: nome de arquivo cru, sem aspas nem escape.
function git(...args) {
  const r = spawnSync('git', args, { encoding: 'utf8' })
  if (r.status !== 0) {
    console.error(`::error::Não consegui comparar com ${base}; sem isso a checagem de migrations não decide.`)
    console.error(r.stderr)
    process.exit(1)
  }
  return r.stdout.split('\0').filter(Boolean)
}

const campos = git('diff', '--name-status', '--no-renames', '-z', `${base}...HEAD`, '--', ':/supabase/migrations')
const timestamp = (caminho) => path.posix.basename(caminho).slice(0, 14)
const ultimo = git('ls-tree', '--full-tree', '--name-only', '-z', base, 'supabase/migrations/').map(timestamp).sort().at(-1) ?? ''
const mudadas = []
const atrasadas = []
for (let i = 0; i < campos.length; i += 2) {
  const caminho = campos[i + 1]
  if (campos[i] !== 'A') mudadas.push(JSON.stringify(caminho))
  else if (timestamp(caminho) <= ultimo) atrasadas.push(JSON.stringify(caminho))
}

if (mudadas.length > 0) {
  console.error(
    '::error::Migration que já está na main não se altera, renomeia nem apaga (Lei 7). Crie uma migration nova.',
  )
  for (const m of mudadas) console.error(`  ${m}`)
  process.exit(1)
}
if (atrasadas.length > 0) {
  console.error(`::error::Migration nova com timestamp igual ou anterior ao último da main (${ultimo}). Renomeie com um posterior.`)
  for (const a of atrasadas) console.error(`  ${a}`)
  process.exit(1)
}
console.log(`Nenhuma migration existente alterada (${campos.length / 2} nova(s)).`)

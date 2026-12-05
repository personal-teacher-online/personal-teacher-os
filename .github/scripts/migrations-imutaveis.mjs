// Lei 7: migration que já está na `main` não muda (nem renomeia, nem some); mudança é migration nova, com timestamp
// maior que o da última.
//
// O Supabase não reaplica arquivo editado, então o erro passaria calado até o banco de produção e o repositório
// divergirem. Roda dentro do job obrigatório da CI ("tsc + lint + suíte"), em PR e na fila de merge.
//
// Desfazer uma migration também é migration nova. Exceção (dado real achado numa antiga) exige ADR novo, como diz o
// ADR-039; a PR que a abre muda esta checagem, e o merge dela é do dono.
//
// Uso: node .github/scripts/migrations-imutaveis.mjs <commit ou ref da base>
// Sem base, ou com a comparação falhando, barra: sem a lista de arquivos a checagem não decide nada.
import { spawnSync } from 'node:child_process'

const base = process.argv[2]
if (!base) {
  console.error('::error::Faltou a base da comparação; sem ela a checagem de migrations não decide.')
  process.exit(1)
}

/** Saída do git separada por NUL (`-z`: nome de arquivo cru, sem aspas nem escape); falha do git barra. */
function git(...args) {
  const r = spawnSync('git', args, { encoding: 'utf8' })
  if (r.status !== 0) {
    console.error(`::error::Não consegui comparar com ${base}; sem isso a checagem de migrations não decide.`)
    console.error(r.stderr)
    process.exit(1)
  }
  return r.stdout.split('\0').filter(Boolean)
}

// O formato que a CLI do Supabase aplica; arquivo fora dele seria ignorado em silêncio.
const FORMATO = /^supabase\/migrations\/(\d{14})_[^/]+\.sql$/
// Timestamp muito à frente trancaria todas as migrations seguintes.
const FOLGA_MS = 7 * 86_400_000
const teto = new Date(Date.now() + FOLGA_MS).toISOString().replace(/\D/g, '').slice(0, 14)

// `...`: só o que esta mudança fez desde que saiu da base. `--no-renames`: renomear aparece como apagar + criar.
const campos = git('diff', '--name-status', '--no-renames', '-z', `${base}...HEAD`, '--', ':/supabase/migrations')
const ultimo =
  git('ls-tree', '--full-tree', '--name-only', '-z', base, 'supabase/migrations/')
    .map((c) => FORMATO.exec(c)?.[1])
    .filter(Boolean)
    .sort()
    .at(-1) ?? ''

const erros = []
for (let i = 0; i < campos.length; i += 2) {
  const [status, caminho] = [campos[i], campos[i + 1]]
  const nome = JSON.stringify(caminho)
  const ts = FORMATO.exec(caminho)?.[1]
  if (status !== 'A') erros.push(`${nome}: já está na main; não se altera, renomeia nem apaga. Crie uma migration nova.`)
  else if (!ts) erros.push(`${nome}: fora do formato AAAAMMDDHHMMSS_nome.sql direto na pasta.`)
  else if (ts <= ultimo) erros.push(`${nome}: timestamp igual ou anterior ao último da main (${ultimo}).`)
  else if (ts > teto) erros.push(`${nome}: timestamp mais de 7 dias à frente; trancaria as próximas migrations.`)
}

if (erros.length > 0) {
  console.error('::error::Migrations fora da Lei 7 (veja abaixo).')
  for (const e of erros) console.error(`  ${e}`)
  process.exit(1)
}
console.log(`Migrations em ordem (${campos.length / 2} nova(s), última da main ${ultimo}).`)

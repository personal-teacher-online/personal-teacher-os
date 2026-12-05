// Lei 4: toda tabela dos schemas que a API expõe tem RLS ligado. Tabela sem RLS fica aberta a quem tiver a chave
// pública do navegador. A conta sai do catálogo do banco, não de uma lista: tabela nova entra aqui sozinha.
import { readFileSync } from 'node:fs'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { Sql } from 'postgres'
import { connect } from './helpers/db'

/** Tabela que pode ficar sem RLS, com o motivo. Vazia de propósito: exceção nova é decisão do dono. */
const EXCECOES: Record<string, string> = {}

/** Os schemas expostos pela API (`[api] schemas` do config.toml), para um schema exposto novo também ser cobrado. */
function schemasExpostos(): string[] {
  const config = readFileSync(new URL('../supabase/config.toml', import.meta.url), 'utf8')
  const lista = config.match(/^schemas = (\[.*\])/m)?.[1]
  if (!lista) throw new Error('não achei `schemas = [...]` em supabase/config.toml')
  return JSON.parse(lista) as string[]
}

async function tabelasSemRls(sql: Sql): Promise<string[]> {
  const linhas = await sql<{ nome: string }[]>`
    select n.nspname || '.' || c.relname as nome
      from pg_class c
      join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = any(${schemasExpostos()})
       -- view materializada (m) e tabela estrangeira (f) não aceitam RLS: nos schemas da API não podem existir
       and c.relkind in ('r', 'p', 'm', 'f')
       and not c.relrowsecurity
     order by 1`
  return linhas.map((l) => l.nome).filter((nome) => !(nome in EXCECOES))
}

describe('RLS em toda tabela', () => {
  let sql: Sql
  beforeAll(() => {
    sql = connect(1)
  })
  afterAll(async () => {
    await sql.end()
  })

  it('nenhuma tabela exposta está sem RLS', async () => {
    expect(schemasExpostos()).toContain('public')
    expect(
      await tabelasSemRls(sql),
      'tabela: `alter table ... enable row level security` na migration; view materializada ou tabela estrangeira: fora do schema exposto',
    ).toEqual([])
  })

  it('a conta acusa uma tabela sem RLS e se cala quando ela liga (tabela de mentira, em transação desfeita)', async () => {
    const desfazer = new Error('desfazer')
    await expect(
      sql.begin(async (tx) => {
        const t = tx as unknown as Sql
        await t`create table public._rls_fixture_sem_trava (id int)`
        expect(await tabelasSemRls(t)).toContain('public._rls_fixture_sem_trava')
        await t`alter table public._rls_fixture_sem_trava enable row level security`
        expect(await tabelasSemRls(t)).not.toContain('public._rls_fixture_sem_trava')
        await t`create materialized view public._rls_fixture_vista as select 1 as id`
        expect(await tabelasSemRls(t)).toContain('public._rls_fixture_vista')
        throw desfazer
      }),
    ).rejects.toBe(desfazer)
  })
})

// PR 3 do ADR-048 (Lei 2): crédito de reposição só entra pelas funções oficiais,
// sob a trava do contrato. Paridade com o "caso 23" da mentoria
// (tests/nucleo45-refund.test.ts): nenhum papel grava direto no ledger pela API.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { Sql } from 'postgres'
import type { SupabaseClient } from '@supabase/supabase-js'
import { clientAs, createAuthUser, serviceClient } from './helpers/auth'
import { connect, createPrivateContract, daysFromToday } from './helpers/db'

let sql: Sql
let admin: SupabaseClient
const service = serviceClient()

beforeAll(async () => {
  sql = connect(3)
  admin = await clientAs(await createAuthUser(sql, 'admin', 'Admin reposicao'), 'admin')
})
afterAll(async () => {
  await sql.end()
})

const saldo = async (contractId: string) => {
  const [{ s }] = await sql`
    select coalesce(sum(delta), 0)::int as s from makeup_ledger where contract_id = ${contractId}`
  return s as number
}

describe('makeup_ledger sem INSERT direto (Lei 2)', () => {
  it('JWT admin pela API → permission denied, nada gravado', async () => {
    const c = await createPrivateContract(sql)
    const { error } = await admin.from('makeup_ledger').insert({
      contract_id: c.contractId,
      delta: 5,
      reason: 'manual_adjust',
    })
    expect(error?.message).toMatch(/permission denied/)
    expect(await saldo(c.contractId)).toBe(0)
  })

  it('service_role pela API → permission denied, nada gravado', async () => {
    const c = await createPrivateContract(sql)
    const { error } = await service.from('makeup_ledger').insert({
      contract_id: c.contractId,
      delta: 5,
      reason: 'manual_adjust',
    })
    expect(error?.message).toMatch(/permission denied/)
    expect(await saldo(c.contractId)).toBe(0)
  })

  it('o ajuste oficial da admin continua lançando (e a leitura dela continua)', async () => {
    const c = await createPrivateContract(sql)
    const { error } = await admin.rpc('admin_makeup_adjust', {
      p_contract: c.contractId,
      p_delta: 1,
      p_expires_on: daysFromToday(30),
      p_note: 'pr3: ajuste pela porta oficial',
    })
    expect(error).toBeNull()
    expect(await saldo(c.contractId)).toBe(1)

    const lidas = await admin.from('makeup_ledger').select('delta').eq('contract_id', c.contractId)
    expect(lidas.error).toBeNull()
    expect(lidas.data).toEqual([{ delta: 1 }])
  })
})

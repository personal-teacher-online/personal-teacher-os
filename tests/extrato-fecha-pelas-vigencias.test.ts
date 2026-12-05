// Extrato da professora: o fechamento paga pelas vigências, grava base_cents
// do próprio fechamento, e a correção retroativa do período seguinte parte do
// que foi pago de verdade (migration 20261205000100).
//
// O uso normal da ficha: rascunho gerado no meio do mês, fechado depois que o
// mês termina, sem gerar de novo. Tudo o que muda entre o rascunho e o
// fechamento tem de ser pago (ou descontado) uma vez só.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { Sql } from 'postgres'
import type { SupabaseClient } from '@supabase/supabase-js'
import { clientAs, createAuthUser } from './helpers/auth'
import { connect, createPrivateContract, daysFromToday } from './helpers/db'

let sql: Sql
let admin: SupabaseClient

beforeAll(async () => {
  sql = connect(3)
  admin = await clientAs(await createAuthUser(sql, 'admin', 'Admin extrato vigencias'), 'admin')
})
afterAll(async () => {
  await sql.end()
})

/** Aula de 60 min já passada, na hora local (Cuiabá) da data dada. */
async function pastClass(
  c: { contractId: string; teacherId: string },
  dateISO: string,
  state = 'completed',
  timeLocal = '10:00',
): Promise<string> {
  const [r] = await sql`
    insert into class_instances
      (contract_id, teacher_id, starts_at_utc, ends_at_utc, local_time_snapshot, state)
    values (${c.contractId}, ${c.teacherId},
            (${dateISO}::date + ${timeLocal}::time) at time zone 'America/Cuiaba',
            ((${dateISO}::date + ${timeLocal}::time) at time zone 'America/Cuiaba') + interval '60 minutes',
            'fixture extrato', ${state})
    returning id`
  return r.id as string
}

async function generate(teacherId: string, start: string, end: string): Promise<string> {
  const { data, error } = await admin.rpc('generate_teacher_statement', {
    p_teacher: teacherId, p_period_start: start, p_period_end: end,
  })
  expect(error).toBeNull()
  return data as string
}

async function close(statementId: string): Promise<void> {
  const { error } = await admin.rpc('close_teacher_statement', { p_statement: statementId })
  expect(error).toBeNull()
}

async function statement(id: string) {
  const [row] = await sql`
    select base_cents, adjustments_cents, manual_adjustments_cents, total_cents, rate_cents, status
    from teacher_statements where id = ${id}`
  return row
}

const D10 = () => daysFromToday(-10)
const D5 = () => daysFromToday(-5)
const D1 = () => daysFromToday(-1)
const D0 = () => daysFromToday(0)

describe('fechamento depois do rascunho, sem gerar de novo', () => {
  it('aula dada depois do rascunho é paga no fechamento e não volta como ajuste', async () => {
    const c = await createPrivateContract(sql) // professora a R$ 100/h
    await pastClass(c, D10())
    const st = await generate(c.teacherId, D10(), D1())
    expect((await statement(st)).base_cents).toBe(10000)

    await pastClass(c, D5()) // aconteceu depois do rascunho
    await close(st)
    const fechado = await statement(st)
    expect(fechado.total_cents).toBe(20000)
    expect(fechado.base_cents).toBe(20000)

    const seguinte = await statement(await generate(c.teacherId, D0(), D0()))
    expect(seguinte.adjustments_cents).toBe(0)
    expect(seguinte.total_cents).toBe(0)
  })

  it('valor do cadastro trocado antes de fechar não muda o que o fechamento paga', async () => {
    const c = await createPrivateContract(sql)
    await pastClass(c, D10())
    await pastClass(c, D5())
    const st = await generate(c.teacherId, D10(), D1())

    await sql`update teachers set hourly_rate_cents = 15000 where id = ${c.teacherId}`
    await close(st)
    const fechado = await statement(st)
    expect(fechado.total_cents).toBe(20000) // 2 h pela vigência de R$ 100/h
    expect(fechado.base_cents).toBe(20000)
    expect(fechado.rate_cents).toBe(10000)

    const seguinte = await statement(await generate(c.teacherId, D0(), D0()))
    expect(seguinte.adjustments_cents).toBe(0)
  })

  it('aula que deixa de ser pagável entre rascunho e fechamento é descontada uma vez só', async () => {
    const c = await createPrivateContract(sql)
    await pastClass(c, D10())
    const faltou = await pastClass(c, D5())
    const st = await generate(c.teacherId, D10(), D1())
    expect((await statement(st)).base_cents).toBe(20000)

    await sql`update class_instances set state = 'no_show_teacher' where id = ${faltou}`
    await close(st)
    const fechado = await statement(st)
    expect(fechado.total_cents).toBe(10000)
    expect(fechado.base_cents).toBe(10000)

    const seguinte = await statement(await generate(c.teacherId, D0(), D0()))
    expect(seguinte.adjustments_cents).toBe(0)
  })

  it('ajustes do rascunho entram no total e não contam como pagamento de aula do período', async () => {
    const c = await createPrivateContract(sql)
    await pastClass(c, D10())
    const st = await generate(c.teacherId, D10(), D1())
    const adj = await admin.rpc('adjust_teacher_statement', {
      p_statement: st, p_delta_cents: -3000, p_reason: 'desconto combinado',
    })
    expect(adj.error).toBeNull()

    await pastClass(c, D5())
    await close(st)
    const fechado = await statement(st)
    expect(fechado.base_cents).toBe(20000)
    expect(fechado.total_cents).toBe(17000)

    const seguinte = await statement(await generate(c.teacherId, D0(), D0()))
    expect(seguinte.adjustments_cents).toBe(0)
  })
})

describe('vigência inicial de toda professora com valor/hora', () => {
  it('professora nova nasce com vigência; editar o valor na ficha não gera ajuste nos fechados', async () => {
    const c = await createPrivateContract(sql)
    const vig = await sql`
      select valid_from::text as desde, rate_cents
      from teacher_rate_periods where teacher_id = ${c.teacherId}`
    expect(vig).toEqual([{ desde: '1900-01-01', rate_cents: 10000 }])

    await pastClass(c, D10())
    const st = await generate(c.teacherId, D10(), D1())
    await close(st)

    await sql`update teachers set hourly_rate_cents = 25000 where id = ${c.teacherId}`
    const seguinte = await statement(await generate(c.teacherId, D0(), D0()))
    expect(seguinte.adjustments_cents).toBe(0)
  })

  it('professora cadastrada sem valor não ganha vigência ao receber valor depois (vale o cadastro, como antes)', async () => {
    const [t] = await sql`insert into teachers (hourly_rate_cents) values (0) returning id`
    await sql`update teachers set hourly_rate_cents = 8000 where id = ${t.id}`
    expect(await sql`select 1 from teacher_rate_periods where teacher_id = ${t.id}`).toHaveLength(0)
  })

  it('professora sem história continua podendo ser apagada, e a vigência sai com registro', async () => {
    const [t] = await sql`insert into teachers (hourly_rate_cents) values (10000) returning id`
    const [vig] = await sql`select id from teacher_rate_periods where teacher_id = ${t.id}`
    const { error } = await admin.rpc('delete_teacher', { p_teacher: t.id })
    expect(error).toBeNull()
    expect(await sql`select 1 from teacher_rate_periods where teacher_id = ${t.id}`).toHaveLength(0)
    const trilha = await sql`
      select diff->>'origem' as origem from audit_log
      where action = 'remove_rate_period' and entity_id = ${vig.id}::text`
    expect(trilha).toEqual([{ origem: 'delete_teacher' }])
  })

  it('vigência de professora com história não some: apagar a professora é recusado', async () => {
    const c = await createPrivateContract(sql)
    const { error } = await admin.rpc('delete_teacher', { p_teacher: c.teacherId })
    expect(error?.message).toContain('PROFESSORA_COM_HISTORICO')
    expect(await sql`select 1 from teacher_rate_periods where teacher_id = ${c.teacherId}`).toHaveLength(1)
  })

  it('apagar a professora por fora da RPC não leva a vigência junto (a FK não tem cascade)', async () => {
    const [t] = await sql`insert into teachers (hourly_rate_cents) values (10000) returning id`
    await expect(sql`delete from teachers where id = ${t.id}`).rejects.toThrow(/foreign key/)
  })
})

describe('extrato fechado antes desta correção', () => {
  it('a correção parte do que foi pago (total − ajustes), não do base_cents do rascunho', async () => {
    const c = await createPrivateContract(sql)
    await pastClass(c, D10())
    await pastClass(c, D5())
    // Fechado no formato antigo: base_cents do rascunho (1 aula), total pago
    // pelas 2 aulas mais um desconto manual de R$ 10.
    await sql`
      insert into teacher_statements
        (teacher_id, period_start, period_end, audited_hours, rate_cents,
         base_cents, adjustments_cents, manual_adjustments_cents, total_cents, status)
      values (${c.teacherId}, ${D10()}, ${D1()}, 2, 10000,
              10000, 0, -1000, 19000, 'closed')`

    const seguinte = await statement(await generate(c.teacherId, D0(), D0()))
    expect(seguinte.adjustments_cents).toBe(0)
  })

  it('com aula esquecida, a correção é a diferença entre a verdade e o pago', async () => {
    const c = await createPrivateContract(sql)
    await pastClass(c, D10())
    await pastClass(c, D5())
    await pastClass(c, D5(), 'completed', '15:00')
    // Pagou 2 aulas; o rascunho tinha 1; a verdade agora são 3.
    await sql`
      insert into teacher_statements
        (teacher_id, period_start, period_end, audited_hours, rate_cents,
         base_cents, adjustments_cents, manual_adjustments_cents, total_cents, status)
      values (${c.teacherId}, ${D10()}, ${D1()}, 2, 10000,
              10000, 0, 0, 20000, 'closed')`

    const seguinte = await statement(await generate(c.teacherId, D0(), D0()))
    expect(seguinte.adjustments_cents).toBe(10000)
  })
})

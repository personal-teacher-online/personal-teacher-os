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
    select base_cents, adjustments_cents, manual_adjustments_cents, total_cents, paid_base_cents, rate_cents, status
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

describe('o fechamento refaz o rascunho inteiro', () => {
  it('correção de período fechado que muda depois do rascunho entra pelo valor de agora', async () => {
    const c = await createPrivateContract(sql)
    const D20 = daysFromToday(-20)
    const D11 = daysFromToday(-11)
    await pastClass(c, D20)
    await close(await generate(c.teacherId, D20, D11))

    const st = await generate(c.teacherId, D10(), D1())
    expect((await statement(st)).adjustments_cents).toBe(0)
    await pastClass(c, daysFromToday(-15)) // aula esquecida do período fechado
    await close(st)
    const fechado = await statement(st)
    expect(fechado.adjustments_cents).toBe(10000)
    expect(fechado.total_cents).toBe(10000)

    const seguinte = await statement(await generate(c.teacherId, D0(), D0()))
    expect(seguinte.adjustments_cents).toBe(0)
  })

  it('vigência que começa no meio do período: cada aula pelo valor da sua data', async () => {
    const c = await createPrivateContract(sql)
    await sql`
      insert into teacher_rate_periods (teacher_id, valid_from, rate_cents)
      values (${c.teacherId}, ${D5()}, 15000)`
    await pastClass(c, D10())
    await pastClass(c, D5())
    const st = await generate(c.teacherId, D10(), D1())
    await close(st)
    const fechado = await statement(st)
    expect(fechado.base_cents).toBe(25000)
    expect(fechado.total_cents).toBe(25000)
    expect(fechado.paid_base_cents).toBe(25000)
    expect(fechado.rate_cents).toBe(10000) // informativo: o do início do período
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

  it('cadastrada sem valor e sem aula: o valor que chega depois vira a vigência inicial', async () => {
    const [t] = await sql`insert into teachers (hourly_rate_cents) values (0) returning id`
    expect(await sql`select 1 from teacher_rate_periods where teacher_id = ${t.id}`).toHaveLength(0)
    await sql`update teachers set hourly_rate_cents = 8000 where id = ${t.id}`
    await sql`update teachers set hourly_rate_cents = 9000 where id = ${t.id}`
    const vig = await sql`
      select valid_from::text as desde, rate_cents
      from teacher_rate_periods where teacher_id = ${t.id}`
    expect(vig).toEqual([{ desde: '1900-01-01', rate_cents: 8000 }])
  })

  it('cadastrada sem valor e com aula dada: mudar o valor no cadastro é recusado', async () => {
    const [t] = await sql`insert into teachers (hourly_rate_cents) values (0) returning id`
    const c = await createPrivateContract(sql, { teacherId: t.id as string })
    await pastClass(c, D5())
    await expect(sql`update teachers set hourly_rate_cents = 8000 where id = ${t.id}`).rejects.toThrow(
      /crie uma vigência/,
    )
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

describe('backfill da vigência pela história paga', () => {
  /** Professora como antes desta migration: valor no cadastro, sem vigência. */
  async function semVigencia(c: { teacherId: string }) {
    await sql`delete from teacher_rate_periods where teacher_id = ${c.teacherId}`
  }

  async function fechadoAntigo(teacherId: string, ini: string, fim: string, horas: number, rate: number) {
    await sql`
      insert into teacher_statements
        (teacher_id, period_start, period_end, audited_hours, rate_cents,
         base_cents, adjustments_cents, manual_adjustments_cents, total_cents, status)
      values (${teacherId}, ${ini}, ${fim}, ${horas}, ${rate},
              ${horas * rate}, 0, 0, ${horas * rate}, 'closed')`
  }

  it('valor que mudou na ficha entre fechamentos: cada período fica com o valor que pagou', async () => {
    const c = await createPrivateContract(sql)
    await sql`update teachers set hourly_rate_cents = 12000 where id = ${c.teacherId}`
    await semVigencia(c)
    const [a1, a2, b1, b2] = [-25, -16, -15, -6].map(daysFromToday)
    await pastClass(c, daysFromToday(-20))
    await pastClass(c, daysFromToday(-10))
    await fechadoAntigo(c.teacherId, a1, a2, 1, 8000)
    await fechadoAntigo(c.teacherId, b1, b2, 1, 9000)

    const [{ n }] = await sql`select public._backfill_initial_rate_periods(${c.teacherId}) as n`
    expect(n).toBe(3)
    const vig = await sql`
      select valid_from::text as desde, rate_cents from teacher_rate_periods
      where teacher_id = ${c.teacherId} order by valid_from`
    expect(vig).toEqual([
      { desde: '1900-01-01', rate_cents: 8000 },
      { desde: b1, rate_cents: 9000 },
      { desde: daysFromToday(-5), rate_cents: 12000 },
    ])

    await pastClass(c, D1())
    const seguinte = await statement(await generate(c.teacherId, daysFromToday(-5), D1()))
    expect(seguinte.adjustments_cents).toBe(0)
    expect(seguinte.base_cents).toBe(12000)
  })

  it('extrato fechado pago e cadastro zerado depois: o backfill para em vez de descontar tudo', async () => {
    const c = await createPrivateContract(sql)
    await sql`update teachers set hourly_rate_cents = 0 where id = ${c.teacherId}`
    await semVigencia(c)
    await pastClass(c, D10())
    await fechadoAntigo(c.teacherId, D10(), D1(), 1, 10000)
    await expect(sql`select public._backfill_initial_rate_periods(${c.teacherId})`).rejects.toThrow(
      /cadastro está sem valor/,
    )
  })
})

describe('pagamento em dobro que a regra antiga já lançou', () => {
  it('volta uma vez, como ajuste de sinal contrário', async () => {
    const c = await createPrivateContract(sql)
    await pastClass(c, D10())
    await pastClass(c, D5())
    const [a1, a2] = [D10(), D1()]
    // fechado no formato antigo: pagou as 2 aulas, base do rascunho com 1
    const [ant] = await sql`
      insert into teacher_statements
        (teacher_id, period_start, period_end, audited_hours, rate_cents,
         base_cents, adjustments_cents, manual_adjustments_cents, total_cents, status)
      values (${c.teacherId}, ${a1}, ${a2}, 2, 10000, 10000, 0, 0, 20000, 'closed')
      returning id`
    // e o período seguinte, fechado pela regra antiga, já pagou a aula de novo
    const [seg] = await sql`
      insert into teacher_statements
        (teacher_id, period_start, period_end, audited_hours, rate_cents,
         base_cents, adjustments_cents, manual_adjustments_cents, total_cents, status)
      values (${c.teacherId}, ${D0()}, ${D0()}, 0, 10000, 0, 10000, 0, 10000, 'draft')
      returning id`
    await sql`
      insert into statement_retro_adjustments (divergent_statement_id, applied_in_statement_id, delta_cents)
      values (${ant.id}, ${seg.id}, 10000)`
    await sql`update teacher_statements set status = 'closed' where id = ${seg.id}`

    const D2 = daysFromToday(1)
    const proximo = await statement(await generate(c.teacherId, D2, D2))
    expect(proximo.adjustments_cents).toBe(-10000)
  })
})

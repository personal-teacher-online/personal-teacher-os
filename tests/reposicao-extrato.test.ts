import type { SupabaseClient } from '@supabase/supabase-js'
import { DateTime } from 'luxon'
import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

import AulasPage from '@/app/portal/aulas/page'
import CreditosPage from '@/app/portal/creditos/page'
import { AbaContrato, AbaCreditos, AbaVisaoGeral } from '@/components/admin/alunos/ficha/abas'
import { getStudentFile } from '@/data/admin/ficha'
import { fmtLocal } from '@/lib/format'
import { buildStudentExport } from '@/lib/lgpd/export'
import { extratoDeCreditos, reposicoesDoPortal } from '@/lib/portal/data'
import { clientAs, createAuthUser } from './helpers/auth'
import {
  connect,
  createInstanceAt,
  createMentorshipContract,
  createPrivateContract,
  daysFromToday,
  instanteEm,
  nomeDeConfirmacao,
} from './helpers/db'

const sql = connect(5)
const privada = 'Justificativa exclusiva da equipe'
let admin: SupabaseClient
let sessao: SupabaseClient

// Apenas a sessão do Next é injetada. As leituras passam pelo PostgREST e pela RLS.
vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/server', () => ({ createClient: async () => sessao }))

async function portal(aluna: SupabaseClient) {
  sessao = aluna
  return renderToStaticMarkup(await CreditosPage())
}

async function fichaInteira(studentId: string) {
  sessao = admin
  return (await getStudentFile(studentId))!
}

const ficha = async (studentId: string) => (await fichaInteira(studentId)).creditos

/** A aba Créditos da ficha, como a administração a vê. */
const abaCreditos = async (studentId: string) =>
  renderToStaticMarkup(h(AbaCreditos, { ficha: await fichaInteira(studentId) }))

/** O arquivo com os dados da aluna, como a administração o baixa. */
async function exportar(studentId: string) {
  const arquivo = await buildStudentExport(admin, studentId)
  if (!arquivo.ok) throw Error(arquivo.detail)
  return arquivo.payload
}

beforeAll(async () => {
  admin = await clientAs(await createAuthUser(sql, 'admin', 'Admin reposições'), 'admin')
})
afterAll(() => sql.end())

/** A sessão de uma aluna, ligada ao cadastro quando há um. */
async function entrarComoAluna(studentId?: string) {
  const uid = await createAuthUser(sql, 'student', 'Aluna reposições')
  if (studentId) await sql`update students set profile_id = ${uid} where id = ${studentId}`
  return clientAs(uid, 'student')
}

async function preparar({ creditos = 1, allowance = 4 } = {}) {
  const { studentId, contractId, teacherId } = await createPrivateContract(sql, { allowance })
  const aluna = await entrarComoAluna(studentId)
  const { error } = await admin.rpc('admin_makeup_adjust', {
    p_contract: contractId, p_delta: creditos, p_expires_on: daysFromToday(60),
    p_duration_min: 60, p_note: privada,
  })
  expect(error).toBeNull()
  return { aluna, studentId, contractId, teacherId }
}

type Preparada = Awaited<ReturnType<typeof preparar>>

/** Abre um horário às 15h e o ocupa como a aluna: remarca a aula dada ou, sem ela, agenda uma reposição. */
async function agendar({ aluna, contractId, teacherId }: Preparada, emDias: number, remarcar?: string) {
  const quando = instanteEm(daysFromToday(emDias), '15:00')
  const janela = await admin.rpc('publish_reschedule_window', {
    p_teacher: teacherId, p_starts_at_utc: quando,
  })
  expect(janela.error).toBeNull()
  const marcada = await aluna.rpc('book_reschedule_window', {
    p_window: janela.data, ...(remarcar ? { p_instance: remarcar } : { p_contract: contractId }),
  })
  expect(marcada.error).toBeNull()
  return { aula: marcada.data as string, quando }
}

async function pausar(contractId: string) {
  expect((await admin.rpc('pause_contract', { p_contract: contractId })).error).toBeNull()
}

/** Renova com virada daqui a 30 dias: os créditos vão para o contrato novo. */
async function renovar(contractId: string) {
  const renovado = await admin.rpc('admin_renew_contract', {
    p_old: contractId, p_switch_on: daysFromToday(30), p_plan_name: 'Plano renovado',
    p_hourly_rate_cents: 15000, p_allowance: 4, p_min_notice: 24, p_expiry_days: 90, p_school_fault_days: 180,
  })
  expect(renovado.error).toBeNull()
}

describe('Reposições e privacidade da ficha', () => {
  it('o portal recebe prazo e duração sem o texto interno, inclusive na resposta bruta', async () => {
    const { aluna } = await preparar()
    const resposta = await aluna.rpc('student_credit_statement')
    expect(resposta.error).toBeNull()
    expect(resposta.data).toMatchObject([{ duration_min: 60, expires_on: daysFromToday(60) }])
    expect(JSON.stringify(resposta.data)).not.toContain(privada)
    const { dado, erro } = await extratoDeCreditos(aluna)
    expect(erro).toBe(false)
    expect(dado.vivos[0]).not.toHaveProperty('nota')
    const html = await portal(aluna)
    expect(html).toContain('1 reposição disponível')
    expect(html).toContain('60 min')
    expect(html).toContain('Agendar reposição')
    expect(html).not.toContain(privada)
  })

  it('a leitura direta dos movimentos continua permitida sem a coluna interna', async () => {
    const { aluna, contractId } = await preparar()
    const linhas = aluna.from('makeup_ledger')
    const leitura = await linhas.select('contract_id, delta').eq('contract_id', contractId)
    expect(leitura.data).toEqual([{ contract_id: contractId, delta: 1 }])
    const nota = await linhas.select('note').eq('contract_id', contractId)
    expect(nota.error?.code).toBe('42501')
  })

  it('só a administração lê a justificativa na ficha', async () => {
    const { aluna, contractId } = await preparar()
    const args = { p_contract_ids: [contractId] }
    const ficha = await admin.rpc('admin_makeup_statement', args)
    expect(ficha.error).toBeNull()
    expect(ficha.data).toMatchObject([{ delta: 1, note: privada }])
    const professora = await clientAs(await createAuthUser(sql, 'teacher', 'Professora'), 'teacher')
    for (const perfil of [aluna, professora]) {
      const { error } = await perfil.rpc('admin_makeup_statement', args)
      expect(error?.code).toBe('42501')
    }
  })

  it('a exportação conserva o movimento e exclui a justificativa', async () => {
    const { studentId } = await preparar()
    const arquivo = await exportar(studentId)
    expect(arquivo.creditos).toMatchObject([{ delta: 1, duration_min: 60 }])
    expect(JSON.stringify(arquivo)).not.toContain(privada)
  })

  it('a exportação conta as observações internas, da equipe ou do sistema, e não leva o texto', async () => {
    const { contractId, studentId } = await createPrivateContract(sql)
    await sql`select public.earn_makeup(${contractId}, 'initial_backlog', ${daysFromToday(30)})`
    expect(await exportar(studentId)).toMatchObject({ creditos: [{ delta: 1 }], observacoes: [] })

    // Na renovação, é o sistema que escreve: na baixa do contrato antigo e no crédito do novo.
    await renovar(contractId)
    const renovado = await exportar(studentId)
    expect(renovado.observacoes).toEqual([
      '2 movimentos de crédito têm observação interna, escrita pela equipe ou pelo sistema. O texto dessas observações não faz parte deste arquivo.',
    ])
    for (const movimento of renovado.creditos) expect(movimento).not.toHaveProperty('note')

    expect((await exportar((await preparar()).studentId)).observacoes).toEqual([
      '1 movimento de crédito tem observação interna, escrita pela equipe ou pelo sistema. O texto dessa observação não faz parte deste arquivo.',
    ])
  })

  it('a ficha diz tudo o que o arquivo da exportação traz', async () => {
    const { studentId } = await preparar()
    const nomeNaTela: Record<string, string> = {
      aluno: 'cadastro', contratos: 'contratos individuais', aulas: 'aulas', creditos: 'créditos de reposição',
      pagamentos: 'pagamentos', relatorios: 'lista de relatórios', politicas_aceitas: 'aceites',
      eventos_de_uso: 'uso do portal', erros_de_cliente: 'uso do portal',
    }
    const secoes = Object.keys(await exportar(studentId)).filter((s) => !['exported_at', 'observacoes'].includes(s))
    const tela = renderToStaticMarkup(h(AbaVisaoGeral, { ficha: await fichaInteira(studentId) }))
    const frase = /Exportar entrega [^.]*\./.exec(tela)![0]
    for (const secao of secoes) expect(frase, secao).toContain(nomeNaTela[secao])
  })

  it('depois de agendar, só a dona vê a reposição marcada e o saldo disponível fica vazio', async () => {
    const c = await preparar()
    const { aluna, contractId, studentId } = c
    expect(await ficha(studentId)).toMatchObject({ disponiveis: 1, agendados: 0 })
    const outra = await preparar()
    const { aula, quando } = await agendar(c, 4)
    expect(await extratoDeCreditos(aluna)).toMatchObject({ erro: false, dado: { vivos: [] } })
    const marcadas = await aluna.rpc('student_reserved_lessons')
    expect(marcadas.error).toBeNull()
    expect(marcadas.data).toMatchObject([{ instance_id: aula, duration_min: 60, paused: false, past: false }])
    expect((await outra.aluna.rpc('student_reserved_lessons')).data).toEqual([])
    expect(await ficha(studentId)).toMatchObject({ disponiveis: 0, agendados: 1, suspensas: [] })
    const html = await portal(aluna)
    expect(html).toContain('Nenhuma reposição disponível')
    expect(html).toContain(`/portal/aula/${aula}`)
    expect(html).not.toContain('Agendar reposição')

    await pausar(contractId)
    expect(await ficha(studentId)).toMatchObject({
      disponiveis: 0, agendados: 0, suspensas: [{ id: aula, passou: false }],
    })
    const pausa = await portal(aluna)
    expect(pausa).toContain(fmtLocal(quando, 'America/Cuiaba'))
    expect(pausa).toContain('Na volta, a escola confirma com você como fica esta aula.')
    expect(pausa).not.toContain(`/portal/aula/${aula}`)
    expect((await admin.rpc('resume_contract', { p_contract: contractId })).error).toBeNull()
    expect(await ficha(studentId)).toMatchObject({ disponiveis: 0, agendados: 1, suspensas: [] })
    expect(await portal(aluna)).toContain(`/portal/aula/${aula}`)
  })

  it('a aula que a pausa alcançou continua nas duas telas até a retomada decidir', async () => {
    const c = await preparar({ creditos: 2 })
    const { aula } = await agendar(c, 2)
    await pausar(c.contractId)
    // Cinco dias de pausa: a aula estava marcada para depois de ela começar, e a data passou.
    await sql`update contract_pauses set paused_on = public.business_today() - 5 where contract_id = ${c.contractId}`
    await sql`
      update class_instances
         set starts_at_utc = starts_at_utc - interval '4 days', ends_at_utc = ends_at_utc - interval '4 days'
       where id = ${aula}`
    expect(await ficha(c.studentId)).toMatchObject({
      disponiveis: 0, agendados: 0, parados: 1, suspensas: [{ id: aula, passou: true }],
    })
    expect(await portal(c.aluna)).toContain('a data já passou')
    const aba = await abaCreditos(c.studentId)
    expect(aba).toMatch(/Em pausa<\/dt><dd[^>]*>1</)
    expect(aba).toContain('1 aula agendada, suspensa pela pausa')
    expect(aba).toContain('a data já passou')

    expect((await admin.rpc('resume_contract', { p_contract: c.contractId })).error).toBeNull()
    expect(await ficha(c.studentId)).toMatchObject({ disponiveis: 1, agendados: 0, parados: 0, suspensas: [] })
    expect(await portal(c.aluna)).not.toContain('a data já passou')
  })

  it('a aula suspensa de quem mora em outro fuso mostra também a hora da aluna', async () => {
    const c = await preparar()
    const { quando } = await agendar(c, 4)
    await pausar(c.contractId)
    expect((await ficha(c.studentId)).suspensas).toMatchObject([{ horaDoAluno: null }])
    await sql`update students set iana_tz = 'Europe/Lisbon' where id = ${c.studentId}`
    const hora = DateTime.fromISO(quando).setZone('Europe/Lisbon').toFormat('HH:mm')
    expect(await abaCreditos(c.studentId)).toContain(`15:00 · ${hora} para o aluno`)
  })

  it('aula sem registro de antes da pausa não conta como suspensa por ela', async () => {
    const c = await preparar()
    const { aula } = await agendar(c, 2)
    await pausar(c.contractId)
    await sql`
      update class_instances
         set starts_at_utc = starts_at_utc - interval '4 days', ends_at_utc = ends_at_utc - interval '4 days'
       where id = ${aula}`
    expect(await ficha(c.studentId)).toMatchObject({ agendados: 0, suspensas: [] })
    expect((await c.aluna.rpc('student_reserved_lessons')).data).toEqual([])
  })

  it('a aula em andamento continua nas duas telas até terminar', async () => {
    const c = await preparar()
    const { aula } = await agendar(c, 4)
    const mudarPara = (comeco: string, fim: string) => sql`
      update class_instances
         set starts_at_utc = now() + ${comeco}::interval, ends_at_utc = now() + ${fim}::interval
       where id = ${aula}`

    await mudarPara('-5 minutes', '55 minutes')
    expect(await ficha(c.studentId)).toMatchObject({ agendados: 1, suspensas: [] })
    expect((await c.aluna.rpc('student_reserved_lessons')).data).toMatchObject([{ instance_id: aula, past: false }])
    expect(await portal(c.aluna)).toContain(`/portal/aula/${aula}`)

    await mudarPara('-65 minutes', '-5 minutes')
    expect(await ficha(c.studentId)).toMatchObject({ agendados: 0, suspensas: [] })
    expect((await c.aluna.rpc('student_reserved_lessons')).data).toEqual([])
  })

  it('duas remarcações pagas com crédito terminam numa aula só, na ficha e no portal', async () => {
    const c = await preparar({ creditos: 2, allowance: 0 })
    const original = await createInstanceAt(sql, c, instanteEm(daysFromToday(8), '10:00'))
    const primeira = await agendar(c, 9, original)
    const segunda = await agendar(c, 11, primeira.aula)
    expect((await sql`
      select count(*)::int as n from makeup_ledger where contract_id = ${c.contractId} and delta < 0`)[0].n).toBe(2)

    expect(await ficha(c.studentId)).toMatchObject({ disponiveis: 0, agendados: 1, suspensas: [] })
    expect((await c.aluna.rpc('student_reserved_lessons')).data).toMatchObject([{ instance_id: segunda.aula }])
    const html = await portal(c.aluna)
    expect(html).toContain(`/portal/aula/${segunda.aula}`)
    expect(html).not.toContain(`/portal/aula/${primeira.aula}`)

    await pausar(c.contractId)
    expect(await ficha(c.studentId)).toMatchObject({ agendados: 0, suspensas: [{ id: segunda.aula }] })
    expect((await c.aluna.rpc('student_reserved_lessons')).data).toHaveLength(1)
  })

  it('a renovação com virada futura mantém nas duas telas a aula marcada antes da virada', async () => {
    const c = await preparar({ creditos: 2 })
    const { aula } = await agendar(c, 4)
    await renovar(c.contractId)
    expect((await sql`select status from contracts where id = ${c.contractId}`)[0].status).toBe('ended')

    // O crédito que sobrou foi para o contrato novo; a aula fica no antigo até acontecer.
    expect(await ficha(c.studentId)).toMatchObject({ disponiveis: 1, agendados: 1, suspensas: [] })
    const html = await portal(c.aluna)
    expect(html).toContain('1 reposição disponível')
    expect(html).toContain(`/portal/aula/${aula}`)
  })

  it('encerrar o contrato tira a aula das duas telas', async () => {
    const c = await preparar()
    await agendar(c, 4)
    const encerrado = await admin.rpc('admin_end_contract', {
      p_contract: c.contractId, p_confirm_name: await nomeDeConfirmacao(sql, c.contractId),
    })
    expect(encerrado.error).toBeNull()
    expect(await ficha(c.studentId)).toMatchObject({ disponiveis: 0, agendados: 0, suspensas: [] })
    expect((await c.aluna.rpc('student_reserved_lessons')).data).toEqual([])
  })

  it('as aulas marcadas com crédito são da administração e da própria aluna', async () => {
    const c = await preparar()
    await agendar(c, 4)
    const args = { p_contract_ids: [c.contractId] }
    expect((await admin.rpc('admin_reserved_lessons', args)).data).toHaveLength(1)
    const professora = await clientAs(await createAuthUser(sql, 'teacher', 'Professora'), 'teacher')
    for (const perfil of [c.aluna, professora]) {
      expect((await perfil.rpc('admin_reserved_lessons', args)).error?.code).toBe('42501')
      expect((await perfil.rpc('_reserved_lessons', args)).error?.code).toBe('42501')
    }
    expect((await professora.rpc('student_reserved_lessons')).data).toEqual([])
  })

  it('separa pausa de vencimento na ficha e no portal e bloqueia as duas ações', async () => {
    const { aluna, contractId, studentId } = await preparar()
    await sql`select public.earn_makeup(${contractId}, 'manual_adjust', public.business_today() - 2,
      p_duration_min => 45, p_note => ${privada})`
    await pausar(contractId)
    const saldo = await ficha(studentId)
    // o vencido antes da pausa não está parado: acabou
    expect(saldo).toMatchObject({ disponiveis: 0, parados: 1 })
    expect(saldo.vivos).toMatchObject([
      { situacao: 'congelado', extensivel: false },
      { situacao: 'vencido', extensivel: false },
    ])
    expect(saldo.extrato.map((l) => l.situacao?.rotulo)).toContain('contagem parada')
    const html = await portal(aluna)
    expect(html).toContain('contagem parada')
    expect(html).toContain('venceu em')
    expect(html).not.toContain('/portal/resgatar/')
    expect(html).not.toContain(privada)
  })

  it('contrato pausado: o botão do contrato e a coluna contam os mesmos créditos parados', async () => {
    const { contractId, studentId } = await preparar()
    await sql`select public.earn_makeup(${contractId}, 'manual_adjust', public.business_today() - 2)`
    await pausar(contractId)
    // Cinco dias de pausa: a data do segundo crédito passou com a contagem parada, e ele volta na retomada.
    await sql`update contract_pauses set paused_on = public.business_today() - 5 where contract_id = ${contractId}`
    const pausada = await fichaInteira(studentId)
    expect(pausada.creditos.parados).toBe(2)
    expect(renderToStaticMarkup(h(AbaContrato, { ficha: pausada }))).toContain('Ver créditos (2)')
  })

  it('a extensão mantém o saldo e a duração sem revelar o motivo', async () => {
    const { aluna, studentId } = await preparar()
    const origem = (await ficha(studentId)).vivos[0]
    const resultado = await admin.rpc('admin_extend_credit', {
      p_ledger: origem.ledgerId, p_new_expires_on: daysFromToday(66), p_note: privada,
    })
    expect(resultado.error).toBeNull()
    expect(await reposicoesDoPortal(aluna)).toMatchObject({
      total: 1, disponiveis: [{ creditos: [{ duracaoMin: 60, validade: daysFromToday(66) }] }],
    })
    expect(await portal(aluna)).not.toContain(privada)
    const depois = await ficha(studentId)
    expect(depois.disponiveis).toBe(1)
    expect(depois.extrato[0].texto).toContain('Validade estendida')
    expect(depois.extrato[0].texto).toContain(privada)
    expect(depois.extrato[2].situacao?.rotulo).toBe('ajustado')
  })

  it('crédito com a validade estendida continua dizendo de que aula veio', async () => {
    const { contractId, studentId, teacherId } = await createPrivateContract(sql)
    const aluna = await entrarComoAluna(studentId)
    const quando = instanteEm(daysFromToday(3), '10:00')
    const aula = await createInstanceAt(sql, { contractId, teacherId }, quando)
    const cancelada = await admin.rpc('cancel_class', { p_instance: aula, p_cancelled_by: 'teacher' })
    expect(cancelada.error).toBeNull()
    const credito = (await ficha(studentId)).vivos[0]
    const estendido = await admin.rpc('admin_extend_credit', {
      p_ledger: credito.ledgerId, p_new_expires_on: daysFromToday(300), p_note: privada,
    })
    expect(estendido.error).toBeNull()
    const html = await portal(aluna)
    expect(html).toContain(`referente à aula de ${fmtLocal(quando, 'America/Cuiaba')}`)
    expect(html).not.toContain(privada)
  })

  it('o crédito usado sai como usado mesmo quando a baixa dele fica fora do corte do extrato', async () => {
    const { contractId, studentId } = await createPrivateContract(sql)
    const [credito] = await sql`
      insert into makeup_ledger (contract_id, delta, reason, expires_on, created_at)
      values (${contractId}, 1, 'manual_adjust', public.business_today() - 10, now() - interval '50 days')
      returning id`
    await sql`
      insert into makeup_ledger (contract_id, delta, reason, consumes_ledger_id, created_at)
      values (${contractId}, -1, 'spend_reschedule', ${credito.id}, now() - interval '51 days')`
    await sql`
      insert into makeup_ledger (contract_id, delta, reason, expires_on, created_at)
      select ${contractId}, 1, 'manual_adjust', public.business_today() + 30, now() - make_interval(days => dia::int)
        from generate_series(1, 49) dia, generate_series(1, 3) vez
       limit 99`
    const saldo = await ficha(studentId)
    expect(saldo.extratoTruncado).toBe(true)
    expect(saldo.extrato.find((l) => l.id === Number(credito.id))?.situacao?.rotulo).toBe('usado')
  })

  it('conta sem cadastro de aluno vê a tela vazia, não um aviso de falha', async () => {
    const html = await portal(await entrarComoAluna())
    expect(html).toContain('Nenhuma reposição disponível')
    expect(html).not.toContain('Tentar de novo')
  })

  it('"Ver créditos" aparece para quem tem aula particular, ativa ou pausada, e não para quem só tem mentoria', async () => {
    const aulas = async (aluna: SupabaseClient) => {
      sessao = aluna
      return renderToStaticMarkup(await AulasPage({ searchParams: Promise.resolve({}) }))
    }
    const c = await preparar()
    expect(await aulas(c.aluna)).toContain('href="/portal/creditos"')
    await pausar(c.contractId)
    expect(await aulas(c.aluna)).toContain('href="/portal/creditos"')
    const { studentId } = await createMentorshipContract(sql)
    expect(await aulas(await entrarComoAluna(studentId))).not.toContain('href="/portal/creditos"')
  })

  it('uma consulta que falha oferece nova tentativa sem simular saldo zero', async () => {
    const { aluna } = await preparar()
    const rpc = aluna.rpc.bind(aluna)
    vi.spyOn(aluna, 'rpc').mockImplementation((nome, ...args) =>
      rpc(nome === 'student_reserved_lessons' ? 'consulta_indisponivel' : nome, ...args),
    )
    const html = await portal(aluna)
    expect(html).toContain('Tentar de novo')
    expect(html).not.toContain('Nenhuma reposição disponível')
    expect(html).not.toContain('Agendar reposição')
  })
})

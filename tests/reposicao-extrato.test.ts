import type { SupabaseClient } from '@supabase/supabase-js'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

import CreditosPage from '@/app/portal/creditos/page'
import { getStudentFile } from '@/data/admin/ficha'
import { buildStudentExport } from '@/lib/lgpd/export'
import { extratoDeCreditos, reposicoesDoPortal } from '@/lib/portal/data'
import { clientAs, createAuthUser } from './helpers/auth'
import { connect, createPrivateContract, daysFromToday, instanteEm } from './helpers/db'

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

async function ficha(studentId: string) {
  sessao = admin
  return (await getStudentFile(studentId))?.creditos
}

beforeAll(async () => {
  admin = await clientAs(await createAuthUser(sql, 'admin', 'Admin reposições'), 'admin')
})
afterAll(() => sql.end())

async function preparar() {
  const { studentId, contractId, teacherId } = await createPrivateContract(sql)
  const uid = await createAuthUser(sql, 'student', 'Aluna reposições')
  await sql`update students set profile_id = ${uid} where id = ${studentId}`
  const aluna = await clientAs(uid, 'student')
  const { error } = await admin.rpc('admin_makeup_adjust', {
    p_contract: contractId, p_delta: 1, p_expires_on: daysFromToday(60),
    p_duration_min: 60, p_note: privada,
  })
  expect(error).toBeNull()
  return { aluna, studentId, contractId, teacherId }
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
    const arquivo = await buildStudentExport(admin, studentId)
    if (!arquivo.ok) throw Error(arquivo.detail)
    expect(arquivo.payload.creditos).toMatchObject([{ delta: 1, duration_min: 60 }])
    expect(JSON.stringify(arquivo.payload)).not.toContain(privada)
  })

  it('depois de agendar, só a dona vê a reposição marcada e o saldo disponível fica vazio', async () => {
    const { aluna, contractId, teacherId, studentId } = await preparar()
    expect(await ficha(studentId)).toMatchObject({ disponiveis: 1, agendados: 0 })
    const outra = await preparar()
    const janela = await admin.rpc('publish_reschedule_window', {
      p_teacher: teacherId, p_starts_at_utc: instanteEm(daysFromToday(4), '15:00'),
    })
    expect(janela.error).toBeNull()
    const reserva = await aluna.rpc('book_reschedule_window', {
      p_window: janela.data, p_contract: contractId,
    })
    expect(reserva.error).toBeNull()
    expect(await extratoDeCreditos(aluna)).toMatchObject({ erro: false, dado: { vivos: [] } })
    const marcadas = await aluna.rpc('student_reserved_lessons')
    expect(marcadas.error).toBeNull()
    expect(marcadas.data).toMatchObject([{ instance_id: reserva.data, duration_min: 60 }])
    expect((await outra.aluna.rpc('student_reserved_lessons')).data).toEqual([])
    expect(await ficha(studentId)).toMatchObject({ disponiveis: 0, agendados: 1 })
    const html = await portal(aluna)
    expect(html).toContain('Nenhuma reposição disponível')
    expect(html).toContain(`/portal/aula/${reserva.data}`)
    expect(html).not.toContain('Agendar reposição')

    expect((await admin.rpc('pause_contract', { p_contract: contractId })).error).toBeNull()
    expect(await ficha(studentId)).toMatchObject({ disponiveis: 0, agendados: 0, suspensas: 1 })
    const pausa = await portal(aluna)
    expect(pausa).toContain('1 reserva suspensa')
    expect(pausa).not.toContain(`/portal/aula/${reserva.data}`)
    expect((await admin.rpc('resume_contract', { p_contract: contractId })).error).toBeNull()
    expect(await ficha(studentId)).toMatchObject({ disponiveis: 0, agendados: 1, suspensas: 0 })
    expect(await portal(aluna)).toContain(`/portal/aula/${reserva.data}`)
  })

  it('separa pausa de vencimento na ficha e no portal e bloqueia as duas ações', async () => {
    const { aluna, contractId, studentId } = await preparar()
    await sql`select public.earn_makeup(${contractId}, 'manual_adjust', public.business_today() - 2,
      p_duration_min => 45, p_note => ${privada})`
    expect((await admin.rpc('pause_contract', { p_contract: contractId })).error).toBeNull()
    const saldo = await ficha(studentId)
    expect(saldo?.disponiveis).toBe(0)
    expect(saldo?.vivos).toMatchObject([
      { situacao: 'congelado', extensivel: false },
      { situacao: 'vencido', extensivel: false },
    ])
    expect(saldo?.extrato.map((l) => l.situacao?.rotulo)).toContain('contagem parada')
    const html = await portal(aluna)
    expect(html).toContain('contagem parada')
    expect(html).toContain('venceu em')
    expect(html).not.toContain('/portal/resgatar/')
    expect(html).not.toContain(privada)
  })

  it('a extensão mantém o saldo e a duração sem revelar o motivo', async () => {
    const { aluna, studentId } = await preparar()
    const origem = (await ficha(studentId))?.vivos[0]
    const resultado = await admin.rpc('admin_extend_credit', {
      p_ledger: origem?.ledgerId, p_new_expires_on: daysFromToday(66), p_note: privada,
    })
    expect(resultado.error).toBeNull()
    expect(await reposicoesDoPortal(aluna)).toMatchObject({
      total: 1, disponiveis: [{ creditos: [{ duracaoMin: 60, validade: daysFromToday(66) }] }],
    })
    expect(await portal(aluna)).not.toContain(privada)
    const depois = await ficha(studentId)
    expect(depois?.disponiveis).toBe(1)
    expect(depois?.extrato[0].texto).toContain('Validade estendida')
    expect(depois?.extrato[0].texto).toContain(privada)
    expect(depois?.extrato[2].situacao?.rotulo).toBe('ajustado')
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

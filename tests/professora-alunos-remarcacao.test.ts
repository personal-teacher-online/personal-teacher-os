import type { SupabaseClient, User } from '@supabase/supabase-js'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { suggestPlanAction } from '@/app/teacher/actions'
import { suggestStudyPlan } from '@/lib/ai/study-plan'
import TeacherPage from '@/app/teacher/page'
import PlanoDoAlunoPage from '@/app/teacher/alunos/[contract]/page'
import RemarcarProfessoraPage from '@/app/teacher/remarcar/[instance]/page'
import { anonClient, clientAs, createAuthUser, serviceClient } from './helpers/auth'
import { connect, createInstanceAt, createPrivateContract, daysFromToday, instanteEm } from './helpers/db'

// Só a sessão do Next e as integrações são simuladas. A página lê pelo
// PostgREST com o papel real da professora, inclusive nas consultas de agenda.
vi.mock('next/cache', () => ({ revalidatePath: vi.fn(), refresh: vi.fn() }))
vi.mock('@/lib/portal/flash', () => ({ gravarFlash: vi.fn() }))
vi.mock('@/lib/ai/study-plan', () => ({ suggestStudyPlan: vi.fn().mockResolvedValue(0) }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/server', () => ({ createClient: async () => sessao }))
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => serviceClient() }))
vi.mock('@/lib/google/sync', () => ({ googleBusyForTeacher: async () => ({ status: 'desconectada' }) }))
vi.mock('@/lib/google/oauth', () => ({ googleOAuthConfigFromEnv: () => null }))

const sql = connect(4)
let sessao: SupabaseClient
let perfil: string
let dona: Awaited<ReturnType<typeof createPrivateContract>>
let segunda: typeof dona
let alheia: typeof dona
let aula: string
let modulo: string
let grupo: string
let plano: string
let outroPlano: string
const destino = instanteEm(daysFromToday(5), '14:00')
const pontual = instanteEm(daysFromToday(6), '16:00')

async function entrar(id: string, role: 'teacher' | 'admin' = 'teacher') {
  const client = await clientAs(id, role)
  const user: User = { id, app_metadata: { role }, user_metadata: {}, aud: 'authenticated', created_at: new Date().toISOString() }
  vi.spyOn(client.auth, 'getUser').mockResolvedValue({ data: { user }, error: null })
  return client
}

beforeAll(async () => {
  perfil = await createAuthUser(sql, 'teacher', 'Professora do painel')
  sessao = await entrar(perfil)
  dona = await createPrivateContract(sql)
  segunda = await createPrivateContract(sql, { teacherId: dona.teacherId })
  alheia = await createPrivateContract(sql)
  await sql`update teachers set profile_id = ${perfil} where id = ${dona.teacherId}`
  await sql`update students set level = 'A1' where id in (${dona.studentId}, ${alheia.studentId})`
  const admin = await clientAs(await createAuthUser(sql, 'admin', 'Admin do painel'), 'admin')
  for (const c of [alheia, dona]) {
    const r = await admin.rpc('generate_study_plan', { p_contract: c.contractId })
    expect(r.error).toBeNull()
    if (c === alheia) outroPlano = r.data
    else plano = r.data
  }
  const [item] = await sql`select title from study_plan_items where plan_id = ${plano} and position = 1`
  modulo = item.title
  const [g] = await sql`insert into student_groups (label) values ('Dupla da manhã') returning id`
  await sql`insert into student_group_members (group_id, student_id)
    values (${g.id}, ${dona.studentId}), (${g.id}, ${segunda.studentId})`
  const [cg] = await sql`insert into contracts
    (contract_type, student_group_id, teacher_id, plan_name, hourly_rate_cents,
     monthly_reschedule_allowance, min_notice_hours, makeup_credit_expiry_days, started_on, group_tz_anchor_student)
    values ('private_1on1', ${g.id}, ${dona.teacherId}, 'Pacote interno', 12345, 2, 24, 90,
            public.business_today(), ${dona.studentId}) returning id`
  grupo = cg.id

  aula = await createInstanceAt(sql, dona, instanteEm(daysFromToday(3), '09:00'))
  await sql`insert into teacher_weekly_availability (teacher_id, weekday, start_local, end_local, iana_tz)
    values (${dona.teacherId}, extract(dow from ${daysFromToday(5)}::date), '14:00', '16:00', 'America/Cuiaba')`
  await sql`insert into teacher_availability_exceptions
    (teacher_id, kind, starts_at_utc, ends_at_utc, local_snapshot)
    values (${dona.teacherId}, 'open', ${pontual}, ${pontual}::timestamptz + interval '45 minutes', 'teste')`
  await createInstanceAt(sql, segunda, instanteEm(daysFromToday(5), '15:00'))
})
afterAll(() => sql.end())

const lista = async () => renderToStaticMarkup(await TeacherPage({ searchParams: Promise.resolve({ aba: 'alunos' }) }))
const ficha = async (contract: string) =>
  renderToStaticMarkup(await PlanoDoAlunoPage({ params: Promise.resolve({ contract }), searchParams: Promise.resolve({}) }))
const remarcar = async (escolha?: string) => renderToStaticMarkup(await RemarcarProfessoraPage({
  params: Promise.resolve({ instance: aula }), searchParams: Promise.resolve({ escolha }),
}))

describe('Professora vinculada — lista, ficha e remarcação', () => {
  it('lista seus dois vínculos individuais e o grupo, sem contrato alheio ou preço', async () => {
    const html = await lista()
    expect(html).toContain(`/teacher/alunos/${dona.contractId}`)
    expect(html).toContain(`/teacher/alunos/${segunda.contractId}`)
    expect(html).toContain('Dupla da manhã')
    expect(html).not.toContain(alheia.contractId)
    expect(html).not.toContain('Pacote interno')
    expect(html).not.toContain('R$')
  })

  it('abre a ficha e o módulo já criado para a aluna', async () => {
    const html = await ficha(dona.contractId)
    expect(html).toContain(modulo)
    expect(html).not.toContain('Gerar plano do semestre')
  })

  it('lê só o plano e os itens próprios com a sessão da professora', async () => {
    const planos = await sessao.from('study_plans').select('id')
    expect(planos.error).toBeNull()
    expect(planos.data).toEqual([{ id: plano }])
    const itens = await sessao.from('study_plan_items').select('plan_id')
    expect(itens.error).toBeNull()
    expect(itens.data?.map((item) => item.plan_id)).toEqual(Array(7).fill(plano))
    const contratos = await sessao.from('contracts').select('hourly_rate_cents, plan_name')
    expect(contratos.data).toEqual([])
  })

  it('identifica a dupla sem oferecer a geração de um plano individual', async () => {
    const html = await ficha(grupo)
    expect(html).toContain('Dupla da manhã')
    expect(html).not.toContain('Gerar plano do semestre')
    expect(html).not.toContain('Briefing ainda não respondido')
  })

  it('oferece o horário semanal livre e exclui o que já está ocupado', async () => {
    const html = await remarcar()
    expect(html).toContain('Escolha o novo horário')
    expect(html).toContain(encodeURIComponent('t' + destino))
    for (const hora of ['14:30', '15:00']) {
      const inicio = instanteEm(daysFromToday(5), hora)
      expect(html).not.toContain(encodeURIComponent('t' + inicio))
    }
  })

  it('chega à confirmação para uma abertura pontual de duração exata', async () => {
    const html = await remarcar('t' + pontual)
    expect(html).toContain('Confirmar remarcação')
    expect(html).toContain(pontual)
  })

  it('um plano alheio ou um endereço inválido fica inacessível', async () => {
    for (const id of [alheia.contractId, 'invalido']) {
      await expect(ficha(id)).rejects.toThrow(/404/)
    }
  })

  it('a consulta da lista é só de leitura, vinculada à professora e sem colunas financeiras', async () => {
    const res = await sessao.rpc('teacher_roster')
    expect(res.error).toBeNull()
    expect(res.data).toHaveLength(3)
    expect(Object.keys(res.data[0]).sort()).toEqual(
      ['contract_id', 'display_name', 'level', 'members', 'status', 'student_id'],
    )
    const outra = await sessao.rpc('teacher_roster', { p_contract: alheia.contractId })
    expect(outra.data).toEqual([])
    const aluna = await clientAs(perfil, 'student')
    expect((await aluna.rpc('teacher_roster')).data).toEqual([])
    expect((await anonClient().rpc('teacher_roster')).error).toBeTruthy()
  })

  it('distingue uma professora sem alunos de uma falha de leitura', async () => {
    const anterior = sessao
    const uid = await createAuthUser(sql, 'teacher', 'Professora sem turma')
    const c = await createPrivateContract(sql)
    await sql`update teachers set profile_id = ${uid} where id = ${c.teacherId}`
    await sql`update contracts set status = 'ended' where id = ${c.contractId}`
    sessao = await entrar(uid)
    try {
      const html = await lista()
      expect(html).toContain('Nenhum aluno ativo')
      expect(html).not.toContain('Tentar de novo')
    } finally {
      sessao = anterior
    }
  })

  it('não transforma uma falha de leitura em lista vazia ou ficha inexistente', async () => {
    const rpc = sessao.rpc.bind(sessao)
    const falha = vi.spyOn(sessao, 'rpc').mockImplementation((nome, ...args) =>
      rpc(nome === 'teacher_roster' ? 'leitura_indisponivel' : nome, ...args),
    )
    try {
      const html = await lista()
      expect(html).toContain('Tentar de novo')
      expect(html).not.toContain('Nenhum aluno ativo')
      expect(await ficha(dona.contractId)).toContain('Tentar de novo')
    } finally {
      falha.mockRestore()
    }
  })

  it('bloqueia o acesso de outra professora mesmo quando ela também é administradora', async () => {
    const anterior = sessao
    const uid = await createAuthUser(sql, 'admin', 'Admin com aulas')
    await sql`update teachers set profile_id = ${uid} where id = ${alheia.teacherId}`
    sessao = await entrar(uid, 'admin')
    try {
      await expect(ficha(dona.contractId)).rejects.toThrow(/404/)
      expect(await ficha(alheia.contractId)).toContain(modulo)
      expect(await lista()).not.toContain(dona.contractId)
    } finally {
      sessao = anterior
    }
  })

  it('só pede sugestões para um plano da própria ficha', async () => {
    const form = new FormData()
    form.set('contract_id', dona.contractId)
    form.set('plan_id', outroPlano)
    await suggestPlanAction(form)
    expect(suggestStudyPlan).not.toHaveBeenCalled()
    form.set('plan_id', plano)
    await suggestPlanAction(form)
    expect(suggestStudyPlan).toHaveBeenCalledWith(expect.anything(), plano)
  })

  it('mantém o vínculo pausado e omite o encerrado mesmo sem aulas na quinzena', async () => {
    const c = await createPrivateContract(sql, { teacherId: dona.teacherId })
    await sql`update contracts set status = 'paused' where id = ${c.contractId}`
    expect(await lista()).toContain(c.contractId)
    expect(await ficha(c.contractId)).toContain('Em pausa')
    await sql`update contracts set status = 'ended' where id = ${c.contractId}`
    expect(await lista()).not.toContain(c.contractId)
    await expect(ficha(c.contractId)).rejects.toThrow(/404/)
  })

  it('não oferece horários se não conseguir conferir as janelas de reposição', async () => {
    const rpc = sessao.rpc.bind(sessao)
    const falha = vi.spyOn(sessao, 'rpc').mockImplementation((nome, ...args) =>
      rpc(nome === 'teacher_window_span_min' ? 'leitura_indisponivel' : nome, ...args),
    )
    try {
      const html = await remarcar('t' + destino)
      expect(html).toContain('Tentar de novo')
      expect(html).not.toContain('Confirmar remarcação')
      expect(html).not.toContain('Nenhum horário livre')
    } finally {
      falha.mockRestore()
    }
  })

  it('avisa se a escolha perdeu a vaga e mantém os outros horários disponíveis', async () => {
    const ocupado = instanteEm(daysFromToday(5), '15:00')
    const html = await remarcar('t' + ocupado)
    expect(html).toContain('O horário escolhido não está mais disponível')
    expect(html).not.toContain('Confirmar remarcação')
    expect(html).toContain(encodeURIComponent('t' + destino))
  })

  it('permite confirmar o novo instante semanal', async () => {
    const html = await remarcar('t' + destino)
    expect(html).toContain('Confirmar remarcação')
    expect(html).toContain(destino)
  })
})

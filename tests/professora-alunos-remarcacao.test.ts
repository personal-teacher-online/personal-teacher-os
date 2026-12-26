import type { SupabaseClient, User } from '@supabase/supabase-js'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { refresh, revalidatePath } from 'next/cache'
import { generateStudyPlanAction, suggestPlanAction } from '@/app/teacher/actions'
import { suggestStudyPlan } from '@/lib/ai/study-plan'
import { gravarFlash } from '@/lib/portal/flash'
import TeacherPage from '@/app/teacher/page'
import PlanoDoAlunoPage from '@/app/teacher/alunos/[contract]/page'
import RemarcarProfessoraPage from '@/app/teacher/remarcar/[instance]/page'
import { anonClient, clientAs, createAuthUser, serviceClient } from './helpers/auth'
import { connect, createInstanceAt, createPrivateContract, createSlot, createStudent, daysFromToday, instanteEm } from './helpers/db'
import { fmtCivilDate, fmtStudentLocal } from '@/lib/format'

// Só a sessão do Next e as integrações são simuladas. A página lê pelo
// PostgREST com o papel real da professora, inclusive nas consultas de agenda.
vi.mock('next/cache', () => ({ revalidatePath: vi.fn(), refresh: vi.fn() }))
vi.mock('@/lib/portal/flash', () => ({ gravarFlash: vi.fn() }))
vi.mock('@/lib/ai/study-plan', () => ({ suggestStudyPlan: vi.fn().mockResolvedValue(0) }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/server', () => ({ createClient: async () => sessao }))
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => servidor() }))
vi.mock('@/lib/google/sync', () => ({ googleBusyForTeacher: async () => ({ status: 'desconectada' }) }))
vi.mock('@/lib/google/oauth', () => ({ googleOAuthConfigFromEnv: () => null }))

const sql = connect(4)
let sessao: SupabaseClient
let administracao: SupabaseClient
let servidor = serviceClient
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
  administracao = await clientAs(await createAuthUser(sql, 'admin', 'Admin do painel'), 'admin')
  for (const c of [alheia, dona]) {
    const r = await administracao.rpc('generate_study_plan', { p_contract: c.contractId })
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
  await createInstanceAt(sql, segunda, instanteEm(daysFromToday(5), '15:00'))
})
afterAll(() => sql.end())

const lista = async () => renderToStaticMarkup(await TeacherPage({ searchParams: Promise.resolve({ aba: 'alunos' }) }))
const ficha = async (contract: string) =>
  renderToStaticMarkup(await PlanoDoAlunoPage({ params: Promise.resolve({ contract }), searchParams: Promise.resolve({}) }))
const remarcar = async (escolha?: string, instance = aula) => renderToStaticMarkup(await RemarcarProfessoraPage({
  params: Promise.resolve({ instance }), searchParams: Promise.resolve({ escolha }),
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
      ['contract_id', 'display_name', 'ends_on', 'level', 'members', 'starts_on', 'status', 'student_id', 'weekly'],
    )
    const outra = await sessao.rpc('teacher_roster', { p_contract: alheia.contractId })
    expect(outra.data).toEqual([])
    for (const papel of ['student', 'sales'] as const) {
      const alheio = await clientAs(perfil, papel)
      expect((await alheio.rpc('teacher_roster')).data, papel).toEqual([])
      expect((await alheio.from('study_plans').select('id')).data, papel).toEqual([])
    }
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
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    const falha = vi.spyOn(sessao, 'rpc').mockImplementation((nome, ...args) =>
      rpc(nome === 'teacher_roster' ? 'leitura_indisponivel' : nome, ...args),
    )
    try {
      const html = await lista()
      expect(html).toContain('Tentar de novo')
      expect(html).not.toContain('Nenhum aluno ativo')
      expect(log).toHaveBeenCalledWith('[alunos da professora · leitura da lista falhou]', expect.any(String))
      expect(await ficha(dona.contractId)).toContain('Tentar de novo')
      expect(log).toHaveBeenCalledWith('[alunos da professora · leitura do vínculo falhou]', expect.any(String))
    } finally {
      falha.mockRestore()
      log.mockRestore()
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

  it('plano gerado atualiza a ficha e, por último, a lista de alunos', async () => {
    const form = new FormData()
    form.set('contract_id', dona.contractId)
    await generateStudyPlanAction(form)
    expect(gravarFlash).toHaveBeenLastCalledWith('Plano do semestre pronto — personalize os módulos. ✓')
    expect(revalidatePath).toHaveBeenLastCalledWith('/teacher')
    const ordem = (f: unknown) => vi.mocked(f as () => void).mock.invocationCallOrder.at(-1)!
    expect(ordem(revalidatePath)).toBeGreaterThan(ordem(refresh))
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

  it('o plano continua legível no contrato pausado e no encerrado, só para a professora dele', async () => {
    const c = await createPrivateContract(sql, { teacherId: dona.teacherId })
    await sql`update students set level = 'A1' where id = ${c.studentId}`
    const doContrato = async () => {
      const r = await sessao.from('study_plans').select('id').eq('contract_id', c.contractId)
      expect(r.error).toBeNull()
      return r.data?.length
    }
    expect((await administracao.rpc('generate_study_plan', { p_contract: c.contractId })).error).toBeNull()
    for (const status of ['paused', 'ended']) {
      await sql`update contracts set status = ${status} where id = ${c.contractId}`
      expect(await doContrato(), status).toBe(1)
    }
    const anterior = sessao
    const uid = await createAuthUser(sql, 'teacher', 'Professora de outra turma')
    await sql`update teachers set profile_id = ${uid} where id = ${(await createPrivateContract(sql)).teacherId}`
    sessao = await entrar(uid)
    try {
      expect(await doContrato()).toBe(0)
    } finally {
      sessao = anterior
    }
  })

  it('na renovação com virada futura, os dois contratos aparecem com o período de cada um', async () => {
    const c = await createPrivateContract(sql, { teacherId: dona.teacherId })
    await sql`update students set level = 'A1' where id = ${c.studentId}`
    await createSlot(sql, c, { weekday: 2, localTime: '06:00', tz: 'America/Cuiaba', activeFrom: daysFromToday(0) })
    expect((await administracao.rpc('generate_study_plan', { p_contract: c.contractId })).error).toBeNull()
    expect(await lista()).not.toContain('A partir de')

    const virada = daysFromToday(42)
    const novo = await administracao.rpc('admin_renew_contract', {
      p_old: c.contractId, p_switch_on: virada, p_plan_name: 'teste', p_hourly_rate_cents: 15000,
      p_allowance: 4, p_min_notice: 24, p_expiry_days: 90, p_school_fault_days: 90,
    })
    expect(novo.error).toBeNull()
    const antigo = `De ${fmtCivilDate(daysFromToday(0))} a ${fmtCivilDate(daysFromToday(41))} · ter 06:00 (horário de Cuiabá)`
    const seguinte = `A partir de ${fmtCivilDate(virada)} · ter 06:00 (horário de Cuiabá)`

    const html = await lista()
    const linha = (id: string) => html.split('<li>').find((li) => li.includes(id))
    expect(linha(c.contractId)).toContain(antigo)
    expect(linha(c.contractId)).toContain('Plano criado')
    expect(linha(novo.data)).toContain(seguinte)
    expect(linha(novo.data)).toContain('Sem plano')
    expect(linha(dona.contractId)).not.toContain('A partir de')
    const antiga = await ficha(c.contractId)
    expect(antiga).toContain(antigo)
    expect(antiga).toContain(modulo)
    expect(await ficha(novo.data)).toContain(seguinte)

    // A aula dada antes da virada continua no contrato antigo, com os módulos dele.
    const dada = await createInstanceAt(sql, c, instanteEm(daysFromToday(-1), '06:00'))
    const aulas = renderToStaticMarkup(await TeacherPage({ searchParams: Promise.resolve({ aba: 'aulas' }) }))
    const daAula = aulas.split('<li').find((li) => li.includes(dada))
    expect(daAula).toContain('Módulo do plano')
    expect(daAula).toContain(modulo)

    // Chegou o dia da virada: fica só o contrato novo, sem precisar de período.
    await sql`update contracts set started_on = public.business_today() where id = ${novo.data}`
    const depois = await lista()
    expect(depois).not.toContain(c.contractId)
    expect(depois).toContain(novo.data)
    expect(depois).not.toContain('A partir de')
    await expect(ficha(c.contractId)).rejects.toThrow(/404/)
  })

  it('aluno com dois contratos ao mesmo tempo aparece com o horário de cada um', async () => {
    const c = await createPrivateContract(sql, { teacherId: dona.teacherId })
    const reforco = await createPrivateContract(sql, { teacherId: dona.teacherId, studentId: c.studentId })
    await createSlot(sql, c, { weekday: 1, localTime: '05:00', tz: 'America/Cuiaba' })
    await createSlot(sql, c, { weekday: 3, localTime: '05:00', tz: 'America/Cuiaba' })
    await createSlot(sql, reforco, { weekday: 5, localTime: '09:30', tz: 'Europe/Lisbon' })
    const html = await lista()
    const linha = (id: string) => html.split('<li>').find((li) => li.includes(id))
    expect(linha(c.contractId)).toContain('seg 05:00, qua 05:00 (horário de Cuiabá)')
    expect(linha(reforco.contractId)).toContain('sex 09:30 (horário de Lisboa)')
  })

  it('aula experimental fica na aba Aulas e fora de "Seus alunos" até haver contrato', async () => {
    const inicio = instanteEm(daysFromToday(7), '07:00')
    const nova = await administracao.rpc('admin_create_trial_class', {
      p_student_name: 'Pessoa da experimental', p_iana_tz: 'America/Cuiaba', p_teacher: dona.teacherId,
      p_starts_at_utc: inicio, p_duration_min: 45,
    })
    expect(nova.error).toBeNull()
    const [exp] = await sql`select c.id, c.student_id from contracts c join students s on s.id = c.student_id
      where c.is_trial and c.teacher_id = ${dona.teacherId}`
    expect(await lista()).not.toContain('Pessoa da experimental')
    await expect(ficha(exp.id)).rejects.toThrow(/404/)
    const aulas = renderToStaticMarkup(await TeacherPage({ searchParams: Promise.resolve({ aba: 'aulas' }) }))
    expect(aulas).toContain('Pessoa da experimental')

    const cidade = await administracao.rpc('confirm_student_location', {
      p_student: exp.student_id, p_city: 'Cuiabá', p_country: 'BR', p_iana_tz: 'America/Cuiaba',
    })
    expect(cidade.error).toBeNull()
    const real = await createPrivateContract(sql, { teacherId: dona.teacherId, studentId: exp.student_id })
    const html = await lista()
    expect(html.split('Pessoa da experimental')).toHaveLength(2)
    expect(html).toContain(real.contractId)
    expect(html).not.toContain(exp.id)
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

  it('mostra a hora do aluno no fuso do cadastro dele, com o dia, na aula atual e na nova', async () => {
    const c = await createPrivateContract(sql, { teacherId: dona.teacherId })
    const inicio = instanteEm(daysFromToday(4), '21:00')
    const id = await createInstanceAt(sql, c, inicio)
    expect(await remarcar('t' + destino, id)).not.toContain('Aluno:')

    // A aula foi marcada em Cuiabá; o aluno mudou de cidade depois.
    const mudou = await administracao.rpc('confirm_student_location', {
      p_student: c.studentId, p_city: 'Lisboa', p_country: 'PT', p_iana_tz: 'Europe/Lisbon',
    })
    expect(mudou.error).toBeNull()
    const html = await remarcar('t' + destino, id)
    // 21:00 em Cuiabá já é o dia seguinte em Lisboa.
    expect(html).toContain(`Aluno: ${fmtStudentLocal(inicio, 'Europe/Lisbon')}`)
    expect(html).toContain(`Aluno: ${fmtStudentLocal(destino, 'Europe/Lisbon')}`)
    expect(html).toContain('Ao confirmar, o aluno é avisado por e-mail e WhatsApp.')
  })

  it('em dupla, uma linha para os dois no mesmo fuso e uma por pessoa em fusos diferentes', async () => {
    const pessoas = await Promise.all(['Europe/Lisbon', 'Europe/Lisbon'].map((tz) => createStudent(sql, tz)))
    const [g] = await sql`insert into student_groups (label) values ('Dupla de fora') returning id`
    for (const p of pessoas) await sql`insert into student_group_members (group_id, student_id) values (${g.id}, ${p})`
    const [c] = await sql`insert into contracts
      (contract_type, student_group_id, teacher_id, plan_name, hourly_rate_cents,
       monthly_reschedule_allowance, min_notice_hours, makeup_credit_expiry_days, started_on, group_tz_anchor_student)
      values ('private_1on1', ${g.id}, ${dona.teacherId}, 'teste', 15000, 2, 24, 90,
              public.business_today(), ${pessoas[0]}) returning id`
    const id = await createInstanceAt(
      sql, { contractId: c.id, teacherId: dona.teacherId }, instanteEm(daysFromToday(4), '18:00'),
    )
    const juntos = await remarcar('t' + destino, id)
    expect(juntos).toContain(`Alunos: ${fmtStudentLocal(destino, 'Europe/Lisbon')}`)
    expect(juntos).toContain('Ao confirmar, os alunos são avisados por e-mail e WhatsApp.')

    await sql`update students set iana_tz = 'America/Cuiaba' where id = ${pessoas[1]}`
    const nomes = await sql`select id, display_name from students where id in ${sql(pessoas)}`
    const nome = (p: string) => nomes.find((n) => n.id === p)!.display_name
    const html = await remarcar('t' + destino, id)
    expect(html).toContain(`${nome(pessoas[0])}: ${fmtStudentLocal(destino, 'Europe/Lisbon')}`)
    expect(html).toContain(`${nome(pessoas[1])}: ${fmtStudentLocal(destino, 'America/Cuiaba')}`)
  })

  it('sem conseguir ler o fuso do aluno, pede nova tentativa em vez de confirmar', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    servidor = anonClient
    try {
      const html = await remarcar('t' + destino)
      expect(html).toContain('Tentar de novo')
      expect(html).not.toContain('Confirmar remarcação')
      expect(log).toHaveBeenCalledWith('[remarcar · leitura dos alunos da aula falhou]', expect.any(String))
    } finally {
      servidor = serviceClient
      log.mockRestore()
    }
  })

  it('aula que não muda para horário nenhum: a tela diz antes da lista, e o banco confirma a recusa', async () => {
    const c = await createPrivateContract(sql, { teacherId: dona.teacherId })
    const id = await createInstanceAt(sql, c, instanteEm(daysFromToday(4), '10:00'))
    const recusa = async (texto: string) => {
      const html = await remarcar('t' + destino, id)
      expect(html).toContain(texto)
      expect(html).toContain('Ver suas aulas')
      expect(html).not.toContain('Escolha o novo horário')
      expect(html).not.toContain('Confirmar remarcação')
      const r = await sessao.rpc('teacher_reschedule_own_class', {
        p_instance: id, p_starts_at_utc: destino, p_reason: 'viagem',
      })
      return r.error?.message
    }
    expect(await remarcar('t' + destino, id)).toContain('Confirmar remarcação')

    // Aviso mínimo maior que o tempo que falta: a troca já não é possível.
    await sql`update contracts set min_notice_hours = 240 where id = ${c.contractId}`
    expect(await recusa('Faltam menos de 240 h para esta aula')).toContain('aviso mínimo')
    await sql`update contracts set min_notice_hours = 24 where id = ${c.contractId}`

    // Renovado com virada depois da aula: ela continua no contrato anterior.
    const novo = await administracao.rpc('admin_renew_contract', {
      p_old: c.contractId, p_switch_on: daysFromToday(42), p_plan_name: 'teste', p_hourly_rate_cents: 15000,
      p_allowance: 4, p_min_notice: 24, p_expiry_days: 90, p_school_fault_days: 90,
    })
    expect(novo.error).toBeNull()
    expect(await recusa('já foi renovado')).toContain('não está ativo')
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

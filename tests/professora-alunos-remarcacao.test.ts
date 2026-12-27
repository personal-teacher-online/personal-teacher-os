import type { SupabaseClient, User } from '@supabase/supabase-js'
import { DateTime } from 'luxon'
import type { Sql } from 'postgres'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { refresh, revalidatePath } from 'next/cache'
import { generateStudyPlanAction, suggestPlanAction, updatePlanItemAction } from '@/app/teacher/actions'
import { suggestStudyPlan } from '@/lib/ai/study-plan'
import { gravarFlash } from '@/lib/portal/flash'
import TeacherPage from '@/app/teacher/page'
import PlanoDoAlunoPage from '@/app/teacher/alunos/[contract]/page'
import RemarcarProfessoraPage from '@/app/teacher/remarcar/[instance]/page'
import { anonClient, clientAs, createAuthUser } from './helpers/auth'
import {
  connect, createInstanceAt, createMentorshipContract, createPrivateContract, createSlot, createStudent, daysFromToday, instanteEm,
} from './helpers/db'
import { fmtCivilDate, fmtStudentLocal } from '@/lib/format'

// Só a sessão do Next e as integrações são simuladas. A página lê pelo
// PostgREST com o papel real da professora, inclusive nas consultas de agenda.
vi.mock('next/cache', () => ({ revalidatePath: vi.fn(), refresh: vi.fn() }))
vi.mock('@/lib/portal/flash', () => ({ gravarFlash: vi.fn() }))
vi.mock('@/lib/ai/study-plan', () => ({ suggestStudyPlan: vi.fn().mockResolvedValue(0) }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/server', () => ({ createClient: async () => sessao }))
// As telas leem tudo com a sessão da professora: aqui o cliente do servidor não tem acesso a nada.
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => anonClient() }))
vi.mock('@/lib/google/sync', () => ({ googleBusyForTeacher: async () => ({ status: 'desconectada' }) }))
vi.mock('@/lib/google/oauth', () => ({ googleOAuthConfigFromEnv: () => null }))

const sql = connect(4)
let sessao: SupabaseClient
let administracao: SupabaseClient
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

const abrirPainel = async (onde: { aba?: string; d?: string }) =>
  renderToStaticMarkup(await TeacherPage({ searchParams: Promise.resolve(onde) }))
const lista = () => abrirPainel({ aba: 'alunos' })
const ficha = async (contract: string) =>
  renderToStaticMarkup(await PlanoDoAlunoPage({ params: Promise.resolve({ contract }), searchParams: Promise.resolve({}) }))
const remarcar = async (escolha?: string, instance = aula) => renderToStaticMarkup(await RemarcarProfessoraPage({
  params: Promise.resolve({ instance }), searchParams: Promise.resolve({ escolha }),
}))

async function contratoDeDupla(label: string, pessoas: string[]): Promise<string> {
  const [g] = await sql`insert into student_groups (label) values (${label}) returning id`
  for (const p of pessoas) await sql`insert into student_group_members (group_id, student_id) values (${g.id}, ${p})`
  const [c] = await sql`insert into contracts
    (contract_type, student_group_id, teacher_id, plan_name, hourly_rate_cents,
     monthly_reschedule_allowance, min_notice_hours, makeup_credit_expiry_days, started_on, group_tz_anchor_student)
    values ('private_1on1', ${g.id}, ${dona.teacherId}, 'teste', 15000, 2, 24, 90,
            public.business_today(), ${pessoas[0]}) returning id`
  return c.id
}

/** Renova com virada em seis semanas: as aulas até lá continuam no contrato anterior. */
async function renovar(contrato: string): Promise<string> {
  const r = await administracao.rpc('admin_renew_contract', {
    p_old: contrato, p_switch_on: daysFromToday(42), p_plan_name: 'teste', p_hourly_rate_cents: 15000,
    p_allowance: 4, p_min_notice: 24, p_expiry_days: 90, p_school_fault_days: 90,
  })
  expect(r.error).toBeNull()
  return r.data
}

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
    const nomes = await sql`select display_name from students where id in (${dona.studentId}, ${segunda.studentId})`
    for (const { display_name } of nomes) expect(html).toContain(`<li>${display_name}</li>`)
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

  it('módulo salvo no painel: a ficha volta com o recado, no cartão que ela salvou', async () => {
    const [item] = await sql`select id from study_plan_items where plan_id = ${plano} and position = 3`
    const form = new FormData()
    for (const [campo, valor] of Object.entries({
      editor: '1', contract_id: dona.contractId, item_id: item.id, theme: 'Pedir informações no aeroporto',
    })) form.set(campo, valor)
    const volta = await updatePlanItemAction(form).then(() => '', (e: { digest: string }) => e.digest.split(';')[2])
    expect(gravarFlash).toHaveBeenLastCalledWith('Módulo atualizado. ✓')
    const [endereco, lugar] = volta.split('#')
    expect(endereco).toBe(`/teacher/alunos/${dona.contractId}`)
    const cartao = (await ficha(dona.contractId)).split('<li').find((li) => li.includes(`id="${lugar}"`))
    expect(cartao ?? `nada na ficha com o id "${lugar}"`).toContain('Pedir informações no aeroporto')
  })

  it('módulo recusado pelo banco: o recado sai e a ficha não troca de endereço, para o texto ficar no campo', async () => {
    const form = new FormData()
    for (const [campo, valor] of Object.entries({
      editor: '1', contract_id: dona.contractId, item_id: '00000000-0000-4000-8000-000000000000', theme: 'Pedir informações no aeroporto',
    })) form.set(campo, valor)
    vi.mocked(refresh).mockClear()
    await updatePlanItemAction(form) // um redirect lançaria aqui
    expect(refresh).toHaveBeenCalledOnce()
    expect(gravarFlash).toHaveBeenLastCalledWith(expect.stringMatching(/^Falha ao salvar o módulo/))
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

  it('o plano é lido enquanto o contrato está nas telas dela, e até 14 dias depois do fim; os alunos da aula, sem prazo', async () => {
    const c = await createPrivateContract(sql, { teacherId: dona.teacherId })
    await sql`update students set level = 'A1' where id = ${c.studentId}`
    const criado = await administracao.rpc('generate_study_plan', { p_contract: c.contractId })
    expect(criado.error).toBeNull()
    await sql`update contracts set started_on = ${daysFromToday(-60)} where id = ${c.contractId}`
    const dada = await createInstanceAt(sql, c, instanteEm(daysFromToday(-20), '07:00'))
    const lidos = async () => {
      const [planos, itens, aulas] = await Promise.all([
        sessao.from('study_plans').select('id').eq('contract_id', c.contractId),
        sessao.from('study_plan_items').select('id').eq('plan_id', criado.data),
        sessao.rpc('teacher_class_details', { p_instances: [dada] }),
      ])
      expect(planos.error ?? itens.error ?? aulas.error).toBeNull()
      return [planos.data?.length, itens.data?.length, aulas.data.length]
    }
    for (const [status, fim, visto] of [
      ['active', null, true],
      ['paused', null, true],
      ['ended', daysFromToday(41), true], // renovado: as aulas continuam nele até a virada
      ['ended', daysFromToday(-14), true],
      ['ended', daysFromToday(-15), false],
      ['ended', null, false],
    ] as const) {
      await sql`update contracts set status = ${status}, ended_on = ${fim} where id = ${c.contractId}`
      expect(await lidos(), `${status} ${fim}`).toEqual(visto ? [1, 7, 1] : [0, 0, 1])
    }

    await sql`update contracts set status = 'active', ended_on = null where id = ${c.contractId}`
    const anterior = sessao
    const uid = await createAuthUser(sql, 'teacher', 'Professora de outra turma')
    await sql`update teachers set profile_id = ${uid} where id = ${(await createPrivateContract(sql)).teacherId}`
    try {
      sessao = await entrar(uid)
      expect(await lidos()).toEqual([0, 0, 0])
      // Papel que não é de professora não recebe nada, nem com a conta vinculada.
      for (const papel of ['student', 'sales'] as const) {
        sessao = await clientAs(perfil, papel)
        expect(await lidos(), papel).toEqual([0, 0, 0])
        expect((await sessao.rpc('teacher_plan_contract_ids')).data, papel).toEqual([])
      }
    } finally {
      sessao = anterior
    }
    expect((await anonClient().rpc('teacher_plan_contract_ids')).error).toBeTruthy()
  })

  it('na renovação com virada futura, os dois contratos aparecem com o período de cada um', async () => {
    const c = await createPrivateContract(sql, { teacherId: dona.teacherId })
    await sql`update students set level = 'A1' where id = ${c.studentId}`
    await createSlot(sql, c, { weekday: 2, localTime: '06:00', tz: 'America/Cuiaba', activeFrom: daysFromToday(0) })
    expect((await administracao.rpc('generate_study_plan', { p_contract: c.contractId })).error).toBeNull()
    expect(await lista()).not.toMatch(/Desde|A partir de/)

    const virada = daysFromToday(42)
    const novo = await renovar(c.contractId)
    const antigo = `De ${fmtCivilDate(daysFromToday(0))} a ${fmtCivilDate(daysFromToday(41))} · ter 06:00 (horário de Cuiabá)`
    const seguinte = `A partir de ${fmtCivilDate(virada)} · ter 06:00 (horário de Cuiabá)`

    const html = await lista()
    const linha = (id: string) => html.split('<li>').find((li) => li.includes(id))
    expect(linha(c.contractId)).toContain(antigo)
    expect(linha(c.contractId)).toContain('Plano criado')
    expect(linha(novo)).toContain(seguinte)
    expect(linha(novo)).toContain('Sem plano')
    expect(linha(dona.contractId)).not.toMatch(/Desde|A partir de/)
    const antiga = await ficha(c.contractId)
    expect(antiga).toContain(antigo)
    expect(antiga).toContain(modulo)
    expect(await ficha(novo)).toContain(seguinte)

    // A aula dada antes da virada continua no contrato antigo, com os módulos dele.
    const dada = await createInstanceAt(sql, c, instanteEm(daysFromToday(-1), '06:00'))
    const aulas = await abrirPainel({ aba: 'aulas' })
    const daAula = aulas.split('<li').find((li) => li.includes(dada))
    expect(daAula).toContain('Módulo do plano')
    expect(daAula).toContain(modulo)

    // Chegou o dia da virada: fica só o contrato novo, sem precisar de período.
    await sql`update contracts set started_on = public.business_today() where id = ${novo}`
    const depois = await lista()
    expect(depois).not.toContain(c.contractId)
    expect(depois).toContain(novo)
    expect(depois).not.toMatch(/Desde|A partir de/)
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
    const desde = `Desde ${fmtCivilDate(daysFromToday(0))}`
    expect(linha(c.contractId)).toContain(`${desde} · seg 05:00, qua 05:00 (horário de Cuiabá)`)
    expect(linha(reforco.contractId)).toContain(`${desde} · sex 09:30 (horário de Lisboa)`)
  })

  it('dois alunos com o mesmo nome aparecem com o período e o horário de cada um', async () => {
    const [um, outro] = [
      await createPrivateContract(sql, { teacherId: dona.teacherId }),
      await createPrivateContract(sql, { teacherId: dona.teacherId }),
    ]
    await sql`update students set display_name = 'Pessoa de mesmo nome' where id in (${um.studentId}, ${outro.studentId})`
    await sql`update contracts set started_on = ${daysFromToday(-90)} where id = ${um.contractId}`
    await createSlot(sql, outro, { weekday: 4, localTime: '05:30', tz: 'America/Cuiaba' })
    const html = await lista()
    const linha = (id: string) => html.split('<li>').find((li) => li.includes(id))
    expect(linha(um.contractId)).toContain(`Desde ${fmtCivilDate(daysFromToday(-90))}`)
    expect(linha(outro.contractId)).toContain(`Desde ${fmtCivilDate(daysFromToday(0))} · qui 05:30 (horário de Cuiabá)`)
  })

  it('no dia da troca do horário fixo, o vínculo mostra só o horário que vale hoje', async () => {
    const c = await createPrivateContract(sql, { teacherId: dona.teacherId })
    const slot = await createSlot(sql, c, { weekday: 6, localTime: '05:00', tz: 'America/Cuiaba' })
    const troca = await administracao.rpc('close_and_create_slot', {
      p_slot: slot, p_new_weekday: 0, p_new_local_time: '05:00', p_active_to: daysFromToday(0),
    })
    expect(troca.error).toBeNull()
    const r = await sessao.rpc('teacher_roster', { p_contract: c.contractId }).single<{ weekly: unknown }>()
    expect(r.data?.weekly).toEqual([{ weekday: 6, local_time: '05:00', iana_tz: 'America/Cuiaba' }])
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
    const aulas = await abrirPainel({ aba: 'aulas' })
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

  it('a hora do aluno é a do cadastro dele, com o dia, igual em Aulas, na grade e em remarcar, antes e depois da troca', async () => {
    const c = await createPrivateContract(sql, { teacherId: dona.teacherId })
    const [{ display_name: aluno }] = await sql`select display_name from students where id = ${c.studentId}`
    const dia = daysFromToday(4)
    const inicio = instanteEm(dia, '21:00')
    const id = await createInstanceAt(sql, c, inicio)
    // O horário fixo é o de Cuiabá, e continua sendo depois que o aluno muda de cidade.
    const slot = await createSlot(sql, c, { weekday: DateTime.fromISO(dia).weekday % 7, localTime: '21:00', tz: 'America/Cuiaba' })
    await sql`update class_instances set slot_id = ${slot}, occurrence_date = ${dia}, local_time_snapshot = ${`${dia} 21:00 America/Cuiaba`}
      where id = ${id}`
    /** O pedaço de cada tela que fala desta aula. */
    const telas = async (aula: string, d: string) => ({
      aulas: (await abrirPainel({ aba: 'aulas' })).split('<li').find((li) => li.includes(aula)),
      grade: (await abrirPainel({ d })).split('<details').filter((e) => e.includes(aluno)).join(''),
      remarcar: await remarcar(undefined, aula),
    })
    for (const [tela, html] of Object.entries(await telas(id, dia))) expect(html, tela).not.toMatch(/aluno:/i)

    const mudou = await administracao.rpc('confirm_student_location', {
      p_student: c.studentId, p_city: 'Lisboa', p_country: 'PT', p_iana_tz: 'Europe/Lisbon',
    })
    expect(mudou.error).toBeNull()
    // 21:00 em Cuiabá já é o dia seguinte em Lisboa.
    for (const [tela, html] of Object.entries(await telas(id, dia))) {
      expect(html, tela).toContain(`Aluno: ${fmtStudentLocal(inicio, 'Europe/Lisbon')}`)
    }
    const html = await remarcar('t' + destino, id)
    expect(html).toContain(`Aluno: ${fmtStudentLocal(destino, 'Europe/Lisbon')}`)
    expect(html).toContain('Ao confirmar, o aluno é avisado por e-mail e WhatsApp.')

    const novoDia = daysFromToday(6)
    const novo = instanteEm(novoDia, '08:00')
    await sql`insert into teacher_availability_exceptions (teacher_id, kind, starts_at_utc, ends_at_utc, local_snapshot)
      values (${dona.teacherId}, 'open', ${novo}, ${novo}::timestamptz + interval '1 hour', 'fixture de teste')`
    const troca = await sessao.rpc('teacher_reschedule_own_class', { p_instance: id, p_starts_at_utc: novo, p_reason: 'viagem' })
    expect(troca.error).toBeNull()
    for (const [tela, depois] of Object.entries(await telas(troca.data, novoDia))) {
      expect(depois, tela).toContain(`Aluno: ${fmtStudentLocal(novo, 'Europe/Lisbon')}`)
    }
  })

  it('em dupla, uma linha para os dois no mesmo fuso e uma por pessoa em fusos diferentes', async () => {
    const pessoas = await Promise.all(['Europe/Lisbon', 'Europe/Lisbon'].map((tz) => createStudent(sql, tz)))
    const contrato = await contratoDeDupla('Dupla de fora', pessoas)
    const inicio = instanteEm(daysFromToday(4), '18:00')
    const id = await createInstanceAt(sql, { contractId: contrato, teacherId: dona.teacherId }, inicio)
    const juntos = await remarcar('t' + destino, id)
    expect(juntos).toContain(`Alunos: ${fmtStudentLocal(destino, 'Europe/Lisbon')}`)
    expect(juntos).toContain('Ao confirmar, os alunos são avisados por e-mail e WhatsApp.')

    await sql`update students set iana_tz = 'America/Cuiaba' where id = ${pessoas[1]}`
    const nomes = await sql`select id, display_name from students where id in ${sql(pessoas)}`
    const nome = (p: string) => nomes.find((n) => n.id === p)!.display_name
    const html = await remarcar('t' + destino, id)
    expect(html).toContain(`${nome(pessoas[0])}: ${fmtStudentLocal(destino, 'Europe/Lisbon')}`)
    expect(html).toContain(`${nome(pessoas[1])}: ${fmtStudentLocal(destino, 'America/Cuiaba')}`)
    for (const painel of [html, await abrirPainel({ aba: 'aulas' }), await abrirPainel({ d: daysFromToday(4) })]) {
      expect(painel).toContain(`${nome(pessoas[0])}: ${fmtStudentLocal(inicio, 'Europe/Lisbon')}`)
      expect(painel).toContain(`${nome(pessoas[1])}: ${fmtStudentLocal(inicio, 'America/Cuiaba')}`)
    }
  })

  it('aula cancelada de contrato que terminou há semanas continua com a hora do aluno, em Aulas e na grade', async () => {
    const c = await createPrivateContract(sql, { teacherId: dona.teacherId, tz: 'Europe/Lisbon' })
    const dia = daysFromToday(3)
    const inicio = instanteEm(dia, '11:00')
    await createInstanceAt(sql, c, inicio)
    await sql`update class_instances set state = 'cancelled' where contract_id = ${c.contractId}`
    await sql`update contracts set started_on = ${daysFromToday(-90)}, status = 'ended', ended_on = ${daysFromToday(-20)}
      where id = ${c.contractId}`
    // O cadastro de quem foi aluno dela ela já lê sem prazo, e por isso a hora também não tem.
    const cadastro = await sessao.from('students').select('display_name, iana_tz').eq('id', c.studentId).single()
    expect(cadastro.data?.iana_tz).toBe('Europe/Lisbon')
    const aluno = cadastro.data!.display_name
    const aulas = (await abrirPainel({ aba: 'aulas' })).split('<li').find((li) => li.includes(aluno))
    const grade = (await abrirPainel({ d: dia })).split('<details').filter((e) => e.includes(aluno)).join('')
    for (const [tela, html] of Object.entries({ aulas, grade })) {
      expect(html, tela).toContain('cancelada')
      expect(html, tela).toContain(`Aluno: ${fmtStudentLocal(inicio, 'Europe/Lisbon')}`)
    }
  })

  it('sem conseguir ler os alunos da aula, a tela avisa em vez de calar a hora deles', async () => {
    const rpc = sessao.rpc.bind(sessao)
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    const falha = vi.spyOn(sessao, 'rpc').mockImplementation((nome, ...args) =>
      rpc(nome === 'teacher_class_details' ? 'leitura_indisponivel' : nome, ...args),
    )
    try {
      const html = await remarcar('t' + destino)
      expect(html).toContain('Tentar de novo')
      expect(html).not.toContain('Confirmar remarcação')
      for (const aba of ['aulas', 'agenda']) {
        const painel = await abrirPainel({ aba })
        expect(painel, aba).toContain('Não foi possível carregar a hora dos alunos.')
        expect(painel, aba).toContain('Tentar de novo')
      }
      expect(log).toHaveBeenCalledWith('[aulas da professora · leitura dos alunos falhou]', expect.any(String))
    } finally {
      falha.mockRestore()
      log.mockRestore()
    }
    expect(await abrirPainel({ aba: 'aulas' })).not.toContain('Não foi possível carregar a hora dos alunos.')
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
    await renovar(c.contractId)
    expect(await recusa('já foi renovado')).toContain('não está ativo')
  })

  it('aula de contrato renovado: o que a tela manda pedir à administração é o que o banco aceita dela hoje', async () => {
    const duas = await Promise.all([createStudent(sql), createStudent(sql)])
    const individual = (await createPrivateContract(sql, { teacherId: dona.teacherId })).contractId
    const casal = await contratoDeDupla('Casal da renovação', duas)
    for (const [contrato, hora, emCasal] of [[individual, '11:00', false], [casal, '12:00', true]] as const) {
      const c = { contractId: contrato, teacherId: dona.teacherId }
      await createSlot(sql, c, { weekday: 1, localTime: hora, tz: 'America/Cuiaba', activeFrom: daysFromToday(0) })
      const id = await createInstanceAt(sql, c, instanteEm(daysFromToday(4), hora))
      const novo = await renovar(contrato)
      const tela = await remarcar(undefined, id)
      expect(tela.includes('ela cancela esta aula e marca outra no contrato novo'), hora).toBe(!emCasal)
      expect(tela.includes('A aula nova só pode ser marcada depois que o contrato novo começar'), hora).toBe(emCasal)

      const outroDia = instanteEm(daysFromToday(6), hora)
      const mover = await administracao.rpc('admin_reschedule_to_new_time', {
        p_instance: id, p_starts_at_utc: outroDia, p_courtesy_note: 'viagem', p_requested_by: 'school',
      })
      expect(mover.error?.message, hora).toContain('não está ativo')
      const cancelar = await administracao.rpc('cancel_class', { p_instance: id, p_cancelled_by: 'student' })
      expect(cancelar.error, hora).toBeNull()
      const marcar = () => administracao.rpc('admin_create_single_class', {
        p_contract: novo, p_starts_at_utc: outroDia, p_duration_min: 45, p_kind: 'courtesy',
      })
      if (emCasal) {
        expect((await marcar()).error?.message).toContain('zona IANA')
        // Chegou o dia da virada: a mesma aula é aceita.
        await sql`update contracts set started_on = public.business_today() where id = ${novo}`
        await sql`update recurring_slots set active_from = public.business_today() where contract_id = ${novo}`
      }
      expect((await marcar()).error, hora).toBeNull()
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

describe('teacher_class_details — o que a tela lê antes é o que a troca decide', () => {
  type Mudar = (tx: Sql, c: typeof dona, aula: string) => Promise<unknown>
  const contrato = (status: string, fim: string | null = null): Mudar => (tx, c) =>
    tx`update contracts set status = ${status}, ended_on = ${fim} where id = ${c.contractId}`

  /** Uma transação só, desfeita no fim: `now()` não anda entre a leitura e a troca, e a borda é exata.
   *  A professora nasce aqui, para nenhuma outra aula dela cruzar com "agora + N horas". */
  async function lerETrocar(falta: string, aviso: number, mudar?: Mudar) {
    const desfazer = new Error('desfazer')
    let efeito: string | undefined
    let recusa: string | null | undefined
    await sql.begin(async (t) => {
      const tx = t as unknown as Sql
      const conta = await createAuthUser(tx, 'teacher', 'Professora das bordas')
      const c = await createPrivateContract(tx, { minNotice: aviso })
      await tx`update teachers set profile_id = ${conta} where id = ${c.teacherId}`
      await tx`insert into teacher_availability_exceptions (teacher_id, kind, starts_at_utc, ends_at_utc, local_snapshot)
        values (${c.teacherId}, 'open', ${destino}, ${destino}::timestamptz + interval '1 hour', 'fixture de teste')`
      const [aula] = await tx`insert into class_instances (contract_id, teacher_id, starts_at_utc, ends_at_utc, local_time_snapshot)
        values (${c.contractId}, ${c.teacherId}, now() + ${falta}::interval, now() + ${falta}::interval + interval '45 minutes', 'fixture de teste')
        returning id`
      await mudar?.(tx, c, aula.id)
      await tx`select set_config('request.jwt.claims',
        ${JSON.stringify({ sub: conta, role: 'authenticated', app_metadata: { role: 'teacher' } })}, true)`
      ;[{ efeito }] = await tx`select efeito from public.teacher_class_details(array[${aula.id}]::uuid[])`
      recusa = await t.savepoint((s) => s`select public.teacher_reschedule_own_class(${aula.id}, ${destino}, 'viagem')`)
        .then(() => null, (e: Error) => e.message)
      throw desfazer
    }).catch((e) => {
      if (e !== desfazer) throw e
    })
    return { efeito, recusa }
  }

  it.each<[string, string, number, Mudar | undefined, string, string | null]>([
    ['na hora exata do aviso mínimo', '24 hours', 24, undefined, 'remarcavel', null],
    ['logo depois do aviso mínimo', '23:59:59.999999', 24, undefined, 'fora_do_aviso', 'exige 24 h de aviso mínimo'],
    ['contrato com aviso maior', '47 hours', 48, undefined, 'fora_do_aviso', 'exige 48 h de aviso mínimo'],
    ['sem aviso mínimo, na hora do começo', '0', 0, undefined, 'remarcavel', null],
    ['sem aviso mínimo, logo depois do começo', '-1 microsecond', 0, undefined, 'ja_comecou', 'aviso mínimo'],
    ['com aviso mínimo, aula em curso', '-10 minutes', 24, undefined, 'ja_comecou', 'aviso mínimo'],
    ['contrato renovado, aula de antes da virada', '72 hours', 24, contrato('ended', daysFromToday(41)), 'contrato_inativo', 'não está ativo'],
    ['contrato em pausa', '72 hours', 24, contrato('paused'), 'contrato_inativo', 'não está ativo'],
    ['contrato renovado e dentro do aviso', '1 hour', 24, contrato('ended', daysFromToday(41)), 'contrato_inativo', 'não está ativo'],
    ['aula já cancelada', '72 hours', 24, (tx, _, aula) => tx`update class_instances set state = 'cancelled' where id = ${aula}`,
      'nao_agendada', 'não está agendada'],
    ['aula de contrato que não é particular', '72 hours', 24, async (tx, _, aula) =>
      tx`update class_instances set contract_id = ${(await createMentorshipContract(tx)).contractId} where id = ${aula}`,
      'nao_remarcavel', 'só se aplica a contratos private_1on1'],
  ])('%s', async (_, falta, aviso, mudar, efeito, recusa) => {
    const r = await lerETrocar(falta, aviso, mudar)
    expect(r.efeito).toBe(efeito)
    if (recusa === null) expect(r.recusa).toBeNull()
    else expect(r.recusa).toContain(recusa)
  })

  it('responde só sobre as aulas de quem pergunta, e só o que a tela usa', async () => {
    const daAdmin = await createPrivateContract(sql)
    const uid = await createAuthUser(sql, 'admin', 'Administradora que dá aula')
    await sql`update teachers set profile_id = ${uid} where id = ${daAdmin.teacherId}`
    const inicio = instanteEm(daysFromToday(8), '10:00')
    const dela = await createInstanceAt(sql, segunda, inicio)
    const outra = await createInstanceAt(sql, daAdmin, inicio)
    const [{ display_name }] = await sql`select display_name from students where id = ${segunda.studentId}`
    const pedir = (c: SupabaseClient) => c.rpc('teacher_class_details', { p_instances: [dela, outra] })

    expect((await pedir(sessao)).data).toEqual([
      { instance_id: dela, efeito: 'remarcavel', min_notice_hours: 24, students: [{ display_name, iana_tz: 'America/Cuiaba' }] },
    ])
    const vinculada = await pedir(await clientAs(uid, 'admin'))
    expect(vinculada.data?.map((d: { instance_id: string }) => d.instance_id)).toEqual([outra])
    for (const papel of ['student', 'sales'] as const) {
      expect((await pedir(await clientAs(perfil, papel))).data, papel).toEqual([])
    }
    expect((await pedir(administracao)).data).toEqual([])
    expect((await pedir(anonClient())).error).toBeTruthy()
  })
})

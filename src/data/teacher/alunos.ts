import type { SupabaseClient } from '@supabase/supabase-js'
import { DateTime } from 'luxon'
import { BUSINESS_TZ } from '@/lib/brand/constants'
import { fmtCivilDate, tzSuffix } from '@/lib/format'

// A chave da ficha é o contrato. Um aluno pode ter mais de um vínculo e
// o contrato de um grupo não tem student_id nem plano individual.
// 'ended' é o contrato já renovado cuja virada ainda não chegou.
interface Vinculo {
  contract_id: string
  status: 'active' | 'paused' | 'ended'
  student_id: string | null
  display_name: string
  level: string | null
  members: string[]
  starts_on: string
  ends_on: string | null
  weekly: { weekday: number; local_time: string; iana_tz: string }[]
}

const DIAS = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb']

/** "Desde 10/03/2026 · ter 17:00, qui 17:00 (horário de Cuiabá)": o que separa dois vínculos com o mesmo nome. */
function periodoDoVinculo(v: Vinculo): string {
  const inicio = fmtCivilDate(v.starts_on)
  const comecou = v.starts_on <= DateTime.now().setZone(BUSINESS_TZ).toISODate()!
  const periodo = v.ends_on ? `De ${inicio} a ${fmtCivilDate(v.ends_on)}` : `${comecou ? 'Desde' : 'A partir de'} ${inicio}`
  const horarios = [...new Set(v.weekly.map((h) => h.iana_tz))].map((tz) => {
    const doFuso = v.weekly.filter((h) => h.iana_tz === tz).map((h) => `${DIAS[h.weekday]} ${h.local_time}`)
    return `${[...new Set(doFuso)].join(', ')} (${tzSuffix(tz)})`
  })
  return [periodo, ...horarios].join(' · ')
}

/** O período só entra quando o nome se repete na lista: a mesma pessoa em dois contratos, ou duas com o mesmo nome. */
function comPeriodo(vinculos: Vinculo[]) {
  const vezes = new Map<string, number>()
  for (const v of vinculos) vezes.set(v.display_name, (vezes.get(v.display_name) ?? 0) + 1)
  return vinculos.map((v) => ({ ...v, periodo: vezes.get(v.display_name)! > 1 ? periodoDoVinculo(v) : null }))
}

function registrarFalha(leitura: string, error: { message: string } | null) {
  console.error(`[alunos da professora · leitura ${leitura} falhou]`, error?.message ?? 'resposta incompleta')
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export async function listarAlunos(client: SupabaseClient) {
  const { data, count, error } = await client.rpc('teacher_roster', {}, { count: 'exact' })
  if (error || !data || (count !== null && count > data.length)) {
    registrarFalha('da lista', error)
    return null
  }

  const vinculos = comPeriodo(data as Vinculo[])
  const individuais = vinculos.filter((v) => v.student_id !== null)
  const enviados = new Set<string>()
  const comPlano = new Set<string>()
  if (individuais.length) {
    const [briefings, planos] = await Promise.all([
      client.from('briefings').select('student_id', { count: 'exact' })
        .in('student_id', individuais.map((v) => v.student_id)).eq('status', 'submitted'),
      client.from('study_plans').select('contract_id', { count: 'exact' })
        .in('contract_id', individuais.map((v) => v.contract_id)),
    ])
    // Uma resposta truncada não prova que faltam planos ou briefings.
    if (briefings.error || !briefings.data || (briefings.count ?? 0) > briefings.data.length) {
      registrarFalha('dos briefings', briefings.error)
      return null
    }
    if (planos.error || !planos.data || (planos.count ?? 0) > planos.data.length) {
      registrarFalha('dos planos', planos.error)
      return null
    }
    for (const b of briefings.data) enviados.add(b.student_id)
    for (const p of planos.data) comPlano.add(p.contract_id)
  }

  return vinculos.map((v) => ({
    ...v,
    briefingEnviado: v.student_id !== null && enviados.has(v.student_id),
    temPlano: comPlano.has(v.contract_id),
  }))
}

export async function carregarFicha(client: SupabaseClient, contract: string) {
  if (!UUID.test(contract)) return { tipo: 'ausente' } as const
  // A lista inteira, e não só este contrato: é ela que diz se o nome se repete.
  const lista = await client.rpc('teacher_roster')
  if (lista.error || !lista.data) {
    registrarFalha('do vínculo', lista.error)
    return { tipo: 'erro' } as const
  }
  const aluno = comPeriodo(lista.data as Vinculo[]).find((v) => v.contract_id === contract.toLowerCase())
  if (!aluno) return { tipo: 'ausente' } as const
  if (!aluno.student_id) return { tipo: 'grupo', aluno } as const

  const [resumo, planos] = await Promise.all([
    client.from('briefings').select('kolb_style, answers')
      .eq('student_id', aluno.student_id).eq('status', 'submitted').maybeSingle(),
    client.from('study_plans').select('id, semester_no, level_snapshot')
      .eq('contract_id', contract).order('semester_no', { ascending: false }).limit(1).maybeSingle(),
  ])
  if (resumo.error || planos.error) {
    registrarFalha('do briefing ou do plano', resumo.error ?? planos.error)
    return { tipo: 'erro' } as const
  }
  const briefing = resumo.data
  const plan = planos.data

  const [modulos, efetivo] = await Promise.all([
    plan
      ? client.from('study_plan_items')
          .select('id, position, title, theme, approach, flexge_lesson_id, flexge_lesson_href, suggested_theme, suggested_approach')
          .eq('plan_id', plan.id).order('position')
      : { data: [], error: null },
    plan && briefing
      ? client.rpc('briefing_effective', {
          p_student: aluno.student_id, p_contract: contract, p_semester: plan.semester_no,
        })
      : { data: null, error: null },
  ])
  if (modulos.error || !modulos.data) {
    registrarFalha('dos módulos', modulos.error)
    return { tipo: 'erro' } as const
  }
  if (efetivo.error) registrarFalha('da atualização do briefing', efetivo.error)
  const itens = modulos.data
  const apontados = new Set<string>()
  if (itens.length) {
    const reports = await client.from('class_content_reports')
      .select('plan_item_id').in('plan_item_id', itens.map((i) => i.id))
    if (reports.error || !reports.data) {
      registrarFalha('dos apontamentos', reports.error)
      return { tipo: 'erro' } as const
    }
    for (const r of reports.data) if (r.plan_item_id) apontados.add(r.plan_item_id)
  }

  return {
    tipo: 'ok' as const, aluno, briefing, plan, itens, apontados,
    // Sem a atualização do ciclo, a tela identifica explicitamente o original.
    respostas: efetivo.data ?? briefing?.answers ?? null,
    efetivoDegradado: Boolean(efetivo.error),
  }
}

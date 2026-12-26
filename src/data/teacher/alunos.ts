import type { SupabaseClient } from '@supabase/supabase-js'

// A chave da ficha é o contrato. Um aluno pode ter mais de um vínculo e
// o contrato de um grupo não tem student_id nem plano individual.
interface Vinculo {
  contract_id: string
  status: 'active' | 'paused'
  student_id: string | null
  display_name: string
  level: string | null
  members: string[]
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export async function listarAlunos(client: SupabaseClient) {
  const { data, count, error } = await client.rpc('teacher_roster', {}, { count: 'exact' })
  if (error || !data || (count !== null && count > data.length)) return null

  const vinculos = data as Vinculo[]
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
    if (briefings.error || planos.error || !briefings.data || !planos.data) return null
    if ((briefings.count ?? 0) > briefings.data.length || (planos.count ?? 0) > planos.data.length) return null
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
  const vinculo = await client.rpc('teacher_roster', { p_contract: contract }).maybeSingle<Vinculo>()
  if (vinculo.error) return { tipo: 'erro' } as const
  const aluno = vinculo.data
  if (!aluno) return { tipo: 'ausente' } as const
  if (!aluno.student_id) return { tipo: 'grupo', aluno } as const

  const [resumo, planos] = await Promise.all([
    client.from('briefings').select('kolb_style, answers')
      .eq('student_id', aluno.student_id).eq('status', 'submitted').maybeSingle(),
    client.from('study_plans').select('id, semester_no, level_snapshot')
      .eq('contract_id', contract).order('semester_no', { ascending: false }).limit(1).maybeSingle(),
  ])
  if (resumo.error || planos.error) return { tipo: 'erro' } as const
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
  if (modulos.error || !modulos.data) return { tipo: 'erro' } as const
  const itens = modulos.data
  const apontados = new Set<string>()
  if (itens.length) {
    const reports = await client.from('class_content_reports')
      .select('plan_item_id').in('plan_item_id', itens.map((i) => i.id))
    if (reports.error || !reports.data) return { tipo: 'erro' } as const
    for (const r of reports.data) if (r.plan_item_id) apontados.add(r.plan_item_id)
  }

  return {
    tipo: 'ok' as const, aluno, briefing, plan, itens, apontados,
    // Sem a atualização do ciclo, a tela identifica explicitamente o original.
    respostas: efetivo.data ?? briefing?.answers ?? null,
    efetivoDegradado: Boolean(efetivo.error),
  }
}

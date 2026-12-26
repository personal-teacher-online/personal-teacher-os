// CARREGADOR DA TELA DE REMARCAR DA PROFESSORA (M2 · A6 do gate Sol).
//
// Antes a página consultava inline e tratava QUALQUER falha de leitura como
// "conta não vinculada" ou 404: um erro de rede/banco virava mentira sobre a
// conta ou sobre a aula. Aqui os quatro desfechos são distintos e a página só
// os pinta:
//   · sem_sessao     — a sessão venceu (a página manda para o login);
//   · sem_vinculo    — leu e a conta não é de uma professora;
//   · nao_encontrada — leu e a aula não existe OU é de outra professora (404);
//   · erro           — a LEITURA falhou (nada se sabe sobre conta nem aula);
//   · ok             — professora + aula.
//
// A POSSE continua sendo da view `teacher_agenda` (filtra por my_teacher_id()
// no banco): aula de outra professora volta como "não encontrada".
// Recebe o cliente por parâmetro (sem `server-only`): testável com um falso.

import type { SupabaseClient } from '@supabase/supabase-js'
import { DateTime } from 'luxon'
import { one } from '@/lib/embed'
import { fmtStudentLocal } from '@/lib/format'
import { janelaEncosta, medidaDaJanelaMs } from '@/lib/windows'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** O supabase-js devolve `AuthSessionMissingError` (status 400, sem sessão) quando não há cookie. */
function ehSessaoAusente(e: { name?: string; status?: number; message: string }): boolean {
  return (
    e.name === 'AuthSessionMissingError' ||
    e.status === 401 ||
    e.status === 403 ||
    /session (from session )?missing|jwt|refresh token/i.test(e.message)
  )
}

export interface ProfessoraDaRemarcacao {
  id: string
  iana_tz: string | null
  display_name: string | null
}

export interface AulaDaRemarcacao {
  id: string
  starts_at_utc: string
  ends_at_utc: string
  state: string
  contract_id: string
  student_label: string | null
}

export type CarregamentoDaRemarcacao =
  | { tipo: 'sem_sessao' }
  | { tipo: 'sem_vinculo' }
  | { tipo: 'nao_encontrada' }
  | { tipo: 'erro' }
  | { tipo: 'ok'; professora: ProfessoraDaRemarcacao; aula: AulaDaRemarcacao }

export async function carregarRemarcacao(
  supabase: SupabaseClient,
  instanceId: string,
): Promise<CarregamentoDaRemarcacao> {
  // Endereço que nem é um id: 404 de verdade, sem gastar leitura (e sem o erro
  // de sintaxe de uuid do Postgres virar "falha de leitura").
  if (!UUID.test(instanceId)) return { tipo: 'nao_encontrada' }

  const {
    data: { user },
    error: erroSessao,
  } = await supabase.auth.getUser()
  if (!user) {
    // "Sem sessão" é a AUSÊNCIA de sessão (cookie sumiu/venceu). Um erro de outra
    // natureza (GoTrue fora do ar, rede) não prova que a sessão acabou: mandar
    // ao login quem está logada seria mentir — é falha de leitura.
    if (erroSessao && !ehSessaoAusente(erroSessao)) {
      console.error('[remarcar · leitura da sessão falhou]', erroSessao.message)
      return { tipo: 'erro' }
    }
    return { tipo: 'sem_sessao' }
  }

  // A própria professora — filtro EXPLÍCITO por auth.uid() (a dona é admin
  // vinculada; `limit(1)` pegaria qualquer linha).
  const { data: professora, error: erroProfessora } = await supabase
    .from('teachers')
    .select('id, iana_tz, display_name')
    .eq('profile_id', user.id)
    .maybeSingle()
  if (erroProfessora) {
    console.error('[remarcar · leitura da professora falhou]', erroProfessora.message)
    return { tipo: 'erro' }
  }
  if (!professora) return { tipo: 'sem_vinculo' }

  const { data: aula, error: erroAula } = await supabase
    .from('teacher_agenda')
    .select('id, starts_at_utc, ends_at_utc, state, contract_id, student_label')
    .eq('id', instanceId)
    .maybeSingle()
  if (erroAula) {
    console.error('[remarcar · leitura da aula falhou]', erroAula.message)
    return { tipo: 'erro' }
  }
  if (!aula) return { tipo: 'nao_encontrada' }

  return { tipo: 'ok', professora, aula }
}

// ── O CONTRATO DA AULA: a hora do aluno e o que impede a troca ──
//
// O fuso é o do CADASTRO de cada aluno, o mesmo que o e-mail da remarcação usa
// (`src/lib/email/notify.ts`): o da aula é o do dia em que o horário foi marcado.
// Lê pelo cliente do servidor, depois de `carregarRemarcacao` provar que a aula é
// dela: o papel teacher não lê `contracts` (ADR-010).
//
// O impedimento antecipa as duas recusas de `reschedule_class_at` que valem para
// qualquer horário escolhido (contrato fora de 'active' e aviso mínimo): a tela diz
// antes de ela escolher e escrever o motivo. Quem decide continua sendo a RPC.

export interface AlunoDaAula {
  nome: string
  tz: string
}

export interface ContratoDaAula {
  alunos: AlunoDaAula[]
  /** por que esta aula não muda para horário nenhum; null = pode remarcar */
  impedimento: string | null
}

function impedimentoDaTroca(status: string, avisoMinimoHoras: number, startsAtUtc: string): string | null {
  // Na renovação o contrato antigo encerra na hora, e as aulas até a virada continuam
  // nele. Em pausa não chega aqui: `teacher_agenda` não mostra a aula.
  if (status !== 'active')
    return 'Esta aula é de um contrato que já foi renovado ou encerrado, e por isso não muda de horário por aqui. Fale com a administração.'
  if (Date.now() >= Date.parse(startsAtUtc)) return 'Esta aula já começou e não muda mais de horário.'
  if (Date.now() > Date.parse(startsAtUtc) - avisoMinimoHoras * 3_600_000)
    return `Faltam menos de ${avisoMinimoHoras} h para esta aula, o aviso mínimo do contrato, e por isso ela não muda mais de horário. Se não puder acontecer, cancele em Suas aulas: o aluno ganha crédito.`
  return null
}

export async function lerContratoDaAula(
  admin: SupabaseClient,
  aula: Pick<AulaDaRemarcacao, 'contract_id' | 'starts_at_utc'>,
): Promise<ContratoDaAula | null> {
  type Aluno = { display_name: string; iana_tz: string }
  const { data, error } = await admin
    .from('contracts')
    .select(
      'status, min_notice_hours, students!contracts_student_id_fkey(display_name, iana_tz), student_groups(student_group_members(students(display_name, iana_tz)))',
    )
    .eq('id', aula.contract_id)
    .maybeSingle()
  if (error || !data) {
    console.error('[remarcar · leitura dos alunos da aula falhou]', error?.message ?? 'contrato não encontrado')
    return null
  }
  const individual = one(data.students) as Aluno | null
  const membros = individual
    ? [individual]
    : (one(data.student_groups)?.student_group_members ?? []).map((m) => one(m.students) as Aluno | null)
  return {
    alunos: membros
      .filter((m) => m !== null)
      .map((m) => ({ nome: m.display_name, tz: m.iana_tz }))
      .sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR')),
    impedimento: impedimentoDaTroca(data.status, data.min_notice_hours, aula.starts_at_utc),
  }
}

/**
 * O que a tela diz da hora do aluno num instante, com o dia. Vazio quando o
 * relógio dele marca o mesmo que o dela. Em turma com fusos diferentes, uma
 * linha por pessoa.
 */
export function horaDosAlunos(isoUtc: string, tzDaProfessora: string, alunos: readonly AlunoDaAula[]): string[] {
  const relogio = (tz: string) => DateTime.fromISO(isoUtc).setZone(tz).toFormat('yyyy-LL-dd HH:mm')
  if (alunos.every((a) => relogio(a.tz) === relogio(tzDaProfessora))) return []
  if (new Set(alunos.map((a) => a.tz)).size === 1) {
    return [`${alunos.length > 1 ? 'Alunos' : 'Aluno'}: ${fmtStudentLocal(isoUtc, alunos[0].tz)}`]
  }
  return alunos.map((a) => `${a.nome}: ${fmtStudentLocal(isoUtc, a.tz)}`)
}

// ── OS HORÁRIOS QUE ENCOSTAM EM REPOSIÇÃO PUBLICADA (migration 20261029000100) ──
//
// A RPC recusa destino cujo intervalo cruze o de um horário de reposição
// publicado dela; a janela não guarda duração e é medida pelo banco
// (`teacher_window_span_min`: maior slot vigente, maior aula futura), nunca
// menos que a aula movida. A tela lê a MESMA medida pela mesma função e só
// deixa de oferecer o que a RPC recusaria (Lei 3: antecipa, não decide).

export interface JanelasEMedida {
  /** instantes (ISO) dos horários de reposição publicados e ainda futuros */
  janelas: string[]
  /** a medida do banco, em minutos; null = só a aula movida conta */
  medidaMin: number | null
}

export async function lerJanelasEMedida(
  supabase: SupabaseClient,
  teacherId: string,
): Promise<{ ok: true; dado: JanelasEMedida } | { ok: false }> {
  const [janelas, medida] = await Promise.all([
    supabase
      .from('reschedule_windows')
      .select('starts_at_utc')
      .eq('teacher_id', teacherId)
      .eq('state', 'publicada')
      .gt('starts_at_utc', new Date().toISOString()),
    supabase.rpc('teacher_window_span_min', { p_teacher: teacherId }),
  ])
  if (janelas.error) {
    console.error('[remarcar · leitura das janelas falhou]', janelas.error.message)
    return { ok: false }
  }
  if (medida.error) {
    console.error('[remarcar · leitura da medida da janela falhou]', medida.error.message)
    return { ok: false }
  }
  const medidaMin = typeof medida.data === 'number' ? medida.data : null
  return {
    ok: true,
    dado: { janelas: (janelas.data ?? []).map((w) => String(w.starts_at_utc)), medidaMin },
  }
}

/** Fica só o que NÃO encosta: nem o próprio horário publicado, nem o que cruza
 *  [janela, janela + medida), com a medida nunca menor que a aula movida. */
export function semEncostoEmJanela<S extends { startsAtUtc: string; windowId: string | null }>(
  slots: readonly S[],
  { janelas, medidaMin }: JanelasEMedida,
  duracaoMs: number,
): S[] {
  // A conta é a de `src/lib/windows.ts` (a mesma da grade e das RPCs).
  const medidaMs = medidaDaJanelaMs(medidaMin, duracaoMs)
  const inicios = janelas.map((j) => Date.parse(j))
  return slots.filter((s) => {
    if (s.windowId !== null) return false
    const inicio = Date.parse(s.startsAtUtc)
    return !inicios.some((w) => janelaEncosta(w, medidaMs, inicio, inicio + duracaoMs))
  })
}

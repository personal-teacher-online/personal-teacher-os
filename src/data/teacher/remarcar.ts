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
    .select('id, starts_at_utc, ends_at_utc, state, student_label')
    .eq('id', instanceId)
    .maybeSingle()
  if (erroAula) {
    console.error('[remarcar · leitura da aula falhou]', erroAula.message)
    return { tipo: 'erro' }
  }
  if (!aula) return { tipo: 'nao_encontrada' }

  return { tipo: 'ok', professora, aula }
}

// ── OS ALUNOS DE CADA AULA E O EFEITO DA TROCA (`teacher_class_details`) ──
//
// Aulas, grade e remarcar leem a hora do aluno daqui, e por isso dizem a mesma: o fuso é
// o do CADASTRO dele, o do e-mail da remarcação (`src/lib/email/notify.ts`).
//
// O efeito é do banco, na ordem de decisão de `reschedule_class_at`. Aqui ele só vira
// frase, antes de ela escolher e escrever o motivo. Quem decide é a RPC (Lei 3).

export interface AlunoDaAula {
  display_name: string
  iana_tz: string
}

export interface DetalheDaAula {
  instance_id: string
  efeito: string
  min_notice_hours: number
  students: AlunoDaAula[]
}

/** null = a leitura falhou. A tela diz: calar a hora do aluno afirmaria que ela é igual à dela. */
export async function lerDetalhesDasAulas(
  supabase: SupabaseClient,
  aulas: string[],
): Promise<Map<string, DetalheDaAula> | null> {
  if (!aulas.length) return new Map()
  const { data, error } = await supabase.rpc('teacher_class_details', { p_instances: aulas })
  if (error || !Array.isArray(data) || data.length < aulas.length) {
    console.error('[aulas da professora · leitura dos alunos falhou]', error?.message ?? 'resposta incompleta')
    return null
  }
  return new Map((data as DetalheDaAula[]).map((d) => [d.instance_id, d]))
}

/** Por que esta aula não muda para horário nenhum; null = pode remarcar. */
export function impedimentoDaTroca(
  { efeito, min_notice_hours, students }: Pick<DetalheDaAula, 'efeito' | 'min_notice_hours' | 'students'>,
): string | null {
  switch (efeito) {
    case 'contrato_inativo':
      // Renovado: o contrato antigo encerra na hora, e as aulas até a virada continuam nele.
      // A administração também não troca o horário (#255). O que ela consegue é o que a frase
      // diz: em casal, o banco só aceita aula avulsa no contrato novo depois que ele começa.
      return `Esta aula ainda é do contrato anterior, que já foi renovado, e por isso não muda de horário. Se ela não puder acontecer, peça à administração${
        students.length > 1
          ? ' para cancelar. A aula nova só pode ser marcada depois que o contrato novo começar.'
          : ': ela cancela esta aula e marca outra no contrato novo.'
      }`
    case 'ja_comecou':
      return 'Esta aula já começou e não muda mais de horário.'
    case 'fora_do_aviso':
      return `Faltam menos de ${min_notice_hours} h para esta aula, o aviso mínimo do contrato, e por isso ela não muda mais de horário. Se não puder acontecer, cancele em Suas aulas: o aluno ganha crédito.`
    case 'nao_agendada':
      return 'Essa aula já não está agendada.'
    case 'nao_remarcavel':
      return 'Só aula particular muda de horário por aqui.'
    default:
      return null
  }
}

/**
 * O que a tela diz da hora do aluno num instante, com o dia. Vazio quando o
 * relógio dele marca o mesmo que o dela. Em turma com fusos diferentes, uma
 * linha por pessoa.
 */
export function horaDosAlunos(isoUtc: string, tzDaProfessora: string, alunos: readonly AlunoDaAula[]): string[] {
  const relogio = (tz: string) => DateTime.fromISO(isoUtc).setZone(tz).toFormat('yyyy-LL-dd HH:mm')
  if (alunos.every((a) => relogio(a.iana_tz) === relogio(tzDaProfessora))) return []
  if (new Set(alunos.map((a) => a.iana_tz)).size === 1) {
    return [`${alunos.length > 1 ? 'Alunos' : 'Aluno'}: ${fmtStudentLocal(isoUtc, alunos[0].iana_tz)}`]
  }
  return alunos.map((a) => `${a.display_name}: ${fmtStudentLocal(isoUtc, a.iana_tz)}`)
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

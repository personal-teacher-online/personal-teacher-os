// REMARCAR A PRÓPRIA AULA (Onda Agenda e Mensagens · M2, 01/09/2026).
//
// Decisão do dono: a professora remarca só para horário livre para os dois
// (a agenda semanal dela − aulas − bloqueios − ocupado do Google), SEM consumir
// a alçada do aluno. Quem DECIDE é o banco (`teacher_reschedule_own_class`,
// Lei 3); esta tela só antecipa, com a mesma grade do portal
// (`availableSlots`) — e sem os horários que ENCOSTAM em reposição publicada
// dela, que a RPC recusa (despublicar antes; migration 20261029000100).
//
// Horários no relógio DELA (F3-D2), com a hora de cada aluno ao lado quando
// for diferente, no fuso do cadastro dele (o mesmo do e-mail).
import Link from 'next/link'
import { DateTime } from 'luxon'
import { notFound, redirect } from 'next/navigation'

import { fmtLocal, tzSuffix } from '@/lib/format'
import { availableSlots } from '@/lib/portal/computed-slots'
import { createAdminClient } from '@/lib/supabase/admin'
import { createClient } from '@/lib/supabase/server'
import {
  carregarRemarcacao,
  horaDosAlunos,
  lerContratoDaAula,
  lerJanelasEMedida,
  semEncostoEmJanela,
} from '@/data/teacher/remarcar'
import { SoltarEnvio } from '@/components/kit/SoltarEnvio'
import { SoltarNavegacao } from '@/components/kit/SoltarNavegacao'
import { btnInk, input, Card } from '@/components/ui'
import { rescheduleOwnClassAction } from '../../actions'

export const metadata = { title: 'Remarcar aula — Painel da professora' }

function Moldura({ children }: { children: React.ReactNode }) {
  return (
    <main className="mx-auto flex max-w-3xl flex-col gap-4">
      <header>
        <Link href="/teacher?aba=aulas" className="btn-ac-soft">
          ← Suas aulas
        </Link>
        <h1 className="mt-1 font-display text-2xl font-bold text-ink-900">Remarcar aula</h1>
      </header>
      {children}
    </main>
  )
}

export default async function RemarcarProfessoraPage({
  params,
  searchParams,
}: {
  params: Promise<{ instance: string }>
  searchParams: Promise<{ escolha?: string }>
}) {
  const { instance } = await params
  const { escolha } = await searchParams
  const supabase = await createClient()

  // Leitura em `src/data/teacher/` (A6 do gate Sol): conta sem vínculo, aula
  // inexistente/alheia (404) e FALHA de leitura são três coisas diferentes.
  const carga = await carregarRemarcacao(supabase, instance)
  if (carga.tipo === 'nao_encontrada') notFound()
  if (carga.tipo === 'sem_sessao') redirect('/login')
  if (carga.tipo === 'sem_vinculo') {
    return (
      <Moldura>
        <Card className="p-6">
          <p className="text-base font-semibold text-ink-900">Sua conta não está vinculada a uma professora.</p>
          <p className="mt-1 text-sm text-ink-600">Fale com a administração para vincular o seu acesso.</p>
        </Card>
      </Moldura>
    )
  }
  if (carga.tipo === 'erro') {
    return (
      <Moldura>
        <Card className="p-6">
          <p className="text-base font-semibold text-ink-900">Não consegui abrir esta aula agora.</p>
          <a href={`/teacher/remarcar/${encodeURIComponent(instance)}`} className="btn-ac-soft mt-3">Tentar de novo</a>
        </Card>
      </Moldura>
    )
  }
  const { professora: teacher, aula } = carga
  const tz: string = teacher.iana_tz ?? 'America/Cuiaba'

  if (aula.state !== 'scheduled') {
    return (
      <Moldura>
        <Card className="flex flex-col items-center gap-3 p-8 text-center">
          <p className="text-base font-semibold text-ink-900">Essa aula já não está agendada.</p>
          <Link href="/teacher?aba=aulas" className={btnInk}>
            Ver suas aulas
          </Link>
        </Card>
      </Moldura>
    )
  }

  // F1 (M1-5): a remarcação herda a duração REAL da aula — o intervalo exato
  // vai para o filtro (S5: minutos arredondados oferecem um vão onde ela não cabe).
  const duracaoMs = Math.max(15 * 60_000, Date.parse(aula.ends_at_utc) - Date.parse(aula.starts_at_utc))
  const duracaoMin = Math.round(duracaoMs / 60_000)

  // A sessão da professora lê a agenda e a antecedência. O cliente do
  // servidor atende a integração do calendário, a medida das janelas e o fuso
  // dos alunos desta aula.
  const admin = createAdminClient()
  const [grade, janelas, contrato] = await Promise.all([
    availableSlots(supabase, admin, teacher.id, { durationMs: duracaoMs }),
    lerJanelasEMedida(supabase, teacher.id),
    lerContratoDaAula(admin, aula),
  ])
  if (contrato?.impedimento) {
    return (
      <Moldura>
        <Card className="flex flex-col items-start gap-3 p-6">
          <p className="text-base font-semibold text-ink-900">{aula.student_label ?? 'Aula'} · {fmtLocal(aula.starts_at_utc, tz)}</p>
          <p className="text-base font-medium text-ink-900">{contrato.impedimento}</p>
          <Link href="/teacher?aba=aulas" className={btnInk}>
            Ver suas aulas
          </Link>
        </Card>
      </Moldura>
    )
  }
  if (grade.erro || !grade.dado || !janelas.ok || !contrato) {
    return (
      <Moldura>
        <Card className="flex flex-col items-start gap-3 p-6">
          <p role="alert" className="text-base font-semibold text-ink-900">
            Não foi possível carregar os horários livres. A aula continua marcada.
          </p>
          <a href={`/teacher/remarcar/${aula.id}`} className="btn-ac-soft">Tentar de novo</a>
        </Card>
      </Moldura>
    )
  }
  const { alunos } = contrato
  const slots = semEncostoEmJanela(grade.dado.slots, janelas.dado, duracaoMs)
  const googleDegraded = grade.dado.googleDegraded
  const escolhida = escolha ? slots.find((s) => s.key === escolha) : undefined
  const dias = [...new Set(slots.map((s) => DateTime.fromISO(s.startsAtUtc).setZone(tz).toFormat('yyyy-LL-dd')))]

  return (
    <Moldura>
      <Card className="flex flex-col gap-1 p-5">
        <p className="text-base font-semibold text-ink-900">{aula.student_label ?? 'Aula'} · {duracaoMin} min</p>
        <p className="mt-1 text-sm text-ink-600">Aula atual · {tzSuffix(tz)}</p>
        <p className="text-base font-semibold text-ink-900 first-letter:uppercase">{fmtLocal(aula.starts_at_utc, tz)}</p>
        {horaDosAlunos(aula.starts_at_utc, tz, alunos).map((linha) => (
          <p key={linha} className="text-sm font-medium text-ink-900">{linha}</p>
        ))}
        <p className="mt-2 text-sm font-medium text-ink-900">
          A troca pela escola não usa crédito nem remarcação do aluno.
        </p>
      </Card>

      {googleDegraded && (
        <p role="alert" className="text-sm font-medium text-warn-700">
          Google Agenda indisponível. Confira se há conflito antes de confirmar.
        </p>
      )}
      {escolha && !escolhida && (
        <p role="alert" className="text-sm font-medium text-warn-700">
          O horário escolhido não está mais disponível. A aula continua marcada.
        </p>
      )}

      {escolhida ? (
        <Card className="flex flex-col gap-4 p-5">
          <div className="flex flex-col gap-1">
            <h2 className="text-sm text-ink-600">Novo horário · {tzSuffix(tz)}</h2>
            <p className="text-base font-semibold text-ink-900 first-letter:uppercase">
              {fmtLocal(escolhida.startsAtUtc, tz)}
            </p>
            {horaDosAlunos(escolhida.startsAtUtc, tz, alunos).map((linha) => (
              <p key={linha} className="text-sm font-medium text-ink-900">{linha}</p>
            ))}
          </div>
          <form action={rescheduleOwnClassAction} className="flex flex-col gap-3">
            <SoltarEnvio />
            <input type="hidden" name="instance_id" value={aula.id} />
            <input type="hidden" name="starts_at_utc" value={escolhida.startsAtUtc} />
            {googleDegraded && <input type="hidden" name="google_degraded" value="1" />}
            <label className="flex flex-col gap-1 text-sm font-medium text-ink-900">
              Motivo para a administração (obrigatório)
              <textarea name="reason" required minLength={3} maxLength={500} rows={3} className={`${input} text-base`} />
            </label>
            <p className="text-sm font-medium text-ink-900">
              {alunos.length > 1
                ? 'Ao confirmar, os alunos são avisados por e-mail e WhatsApp.'
                : 'Ao confirmar, o aluno é avisado por e-mail e WhatsApp.'}
            </p>
            <button type="submit" className={btnInk}>
              Confirmar remarcação
            </button>
          </form>
          <Link href={`/teacher/remarcar/${aula.id}`} className="btn-ac-soft self-center">
            Escolher outro horário
            <SoltarNavegacao />
          </Link>
        </Card>
      ) : slots.length === 0 ? (
        <Card className="flex flex-col items-center gap-3 p-8 text-center">
          <p className="max-w-md text-base font-semibold text-ink-900">
            Nenhum horário livre nas próximas 2 semanas.
          </p>
          <p className="max-w-md text-sm text-ink-600">
            Confira a disponibilidade semanal e os bloqueios da sua agenda.
          </p>
          <Link href="/teacher?painel=janelas" className={btnInk}>
            Ver minha disponibilidade
          </Link>
        </Card>
      ) : (
        <section className="flex flex-col gap-3">
          <h2 className="font-display text-base font-bold text-ink-900">Escolha o novo horário</h2>
          {dias.map((dia) => (
            <Card key={dia} className="flex flex-col gap-3 p-4">
              <p className="text-sm font-medium text-ink-900 first-letter:uppercase">
                {DateTime.fromISO(dia).setLocale('pt-BR').toFormat("cccc, dd 'de' LLLL")}
              </p>
              <ul className="flex flex-wrap gap-2">
                {slots
                  .filter((s) => DateTime.fromISO(s.startsAtUtc).setZone(tz).toFormat('yyyy-LL-dd') === dia)
                  .map((s) => (
                    <li key={s.key}>
                      <Link
                        href={`/teacher/remarcar/${aula.id}?escolha=${encodeURIComponent(s.key)}`}
                        className="btn-ac-soft tabular-nums"
                      >
                        {DateTime.fromISO(s.startsAtUtc).setZone(tz).toFormat('HH:mm')}
                        <SoltarNavegacao />
                      </Link>
                    </li>
                  ))}
              </ul>
            </Card>
          ))}
        </section>
      )}
    </Moldura>
  )
}

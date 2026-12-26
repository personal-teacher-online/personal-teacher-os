import Link from 'next/link'

import { AvisoDeLeitura } from '@/components/portal/AvisoDeLeitura'
import { WHATSAPP_ATENDIMENTO_URL } from '@/lib/contact'
import { fmtCivilDate, fmtLocal, fmtLocalDate } from '@/lib/format'
import { fraseDeContagem, fraseDeOrigem, fraseDeSaldo } from '@/lib/portal/creditos'
import { portalStudent, reposicoesDoPortal, type CreditoDoAluno } from '@/lib/portal/data'
import { createClient } from '@/lib/supabase/server'

export const metadata = { title: 'Seus créditos — Personal Teacher Academy' }

function Credito({ credito: c, tz }: { credito: CreditoDoAluno; tz: string }) {
  const prazo = c.validade ? fmtCivilDate(c.validade) : null
  const urgente =
    c.contratoStatus === 'active' && !c.vencido && c.diasRestantes !== null && c.diasRestantes <= 15

  return (
    <div className="flex flex-col gap-1">
      <p className={`text-base font-semibold tabular-nums ${urgente ? 'text-warn-700' : 'text-ink-900'}`}>
        {c.duracaoMin && `${c.duracaoMin} min · `}
        {c.congelado
          ? `valia até ${prazo} · contagem parada`
          : c.vencido
            ? `venceu em ${prazo}`
            : prazo
              ? `válida até ${prazo}`
              : 'sem prazo para usar'}
        {urgente && c.diasRestantes !== null && ` · ${fraseDeContagem(c.diasRestantes)}`}
      </p>
      <p className="text-sm font-medium text-ink-900">
        {fraseDeOrigem(c.motivo, {
          em: c.criadoEmUtc ? fmtLocalDate(c.criadoEmUtc, tz) : '—',
          aula: c.aulaStartsAtUtc ? fmtLocal(c.aulaStartsAtUtc, tz) : null,
          autor: c.origemAutor,
        })}
      </p>
    </div>
  )
}

function Ajuda() {
  return (
    <>
      <section className="flex flex-col gap-1">
        <h2 className="title-section text-ink-900">Remarcar uma aula</h2>
        <p className="text-sm text-ink-900">
          A reposição não mexe nas suas outras aulas. Para mudar uma aula já marcada, use Remarcar
          nela: antes de confirmar, a tela diz se isso usa uma remarcação do mês ou um crédito.
        </p>
      </section>
      <details>
        <summary className="min-h-11 w-fit cursor-pointer py-3 text-sm font-semibold text-ac-deep">
          Como funciona a reposição
        </summary>
        <div className="flex flex-col gap-3 text-sm text-ink-900">
          <p>
            Você pode receber crédito se a escola desmarcar uma aula, se a professora faltar ou
            se a escola fizer um ajuste. Se você cancelar, não ganha crédito.
          </p>
          <p>
            Créditos antigos e devoluções também aparecem aqui, como os de aulas que você cancelou
            quando a regra da escola era outra, e valem até a data de cada um. Se uma reposição
            antiga não aconteceu e o crédito não voltou, peça à escola para conferir.
          </p>
          <p>
            Depois do vencimento, o crédito não pode mais ser usado. Perto dessa data, a escola
            envia um aviso por e-mail e, se tiver seu número, pelo WhatsApp.
          </p>
          {WHATSAPP_ATENDIMENTO_URL && (
            <a href={WHATSAPP_ATENDIMENTO_URL} target="_blank" rel="noreferrer" className="btn-ac-soft self-start">
              Falar com a escola
            </a>
          )}
        </div>
      </details>
    </>
  )
}

export default async function CreditosPage() {
  const supabase = await createClient()
  const [aluno, reposicoes] = await Promise.all([
    portalStudent(supabase),
    reposicoesDoPortal(supabase),
  ])
  const titulo = <h1 className="title-page text-ink-900">Seus créditos</h1>
  if (aluno.erro || !reposicoes) {
    return (
      <main className="flex flex-col gap-4">
        {titulo}
        <AvisoDeLeitura oQue="seus créditos" tentarEm="/portal/creditos" />
      </main>
    )
  }

  // Conta sem cadastro de aluno não é falha de leitura: ela só não tem nada aqui.
  const tz = aluno.dado?.ianaTz ?? 'America/Cuiaba'
  const { total, disponiveis, agendadas, suspensas, pausadas, vencidos } = reposicoes
  return (
    <main className="flex flex-col gap-5">
      {titulo}
      <section className="card-ac flex flex-col gap-4 p-4 sm:p-5">
        <h2 className="title-section text-ink-900">
          {total === 0
            ? 'Nenhuma reposição disponível'
            : `${fraseDeSaldo(total)} ${total === 1 ? 'disponível' : 'disponíveis'}`}
        </h2>
        {total === 0 && agendadas.length === 0 && (
          <Link href="/portal/aulas" className="btn-ac min-h-11 sm:self-start">
            Ver suas aulas
          </Link>
        )}
        {disponiveis.map(({ contrato, creditos }) => (
          <div key={contrato.contractId} className="flex flex-col gap-3 border-t border-line pt-4 first-of-type:border-0 first-of-type:pt-0">
            {disponiveis.length > 1 && (
              <h3 className="text-base font-semibold text-ink-900">
                {contrato.teacherName ?? contrato.planName}
              </h3>
            )}
            {creditos.map((c, i) => (
              <div key={c.ord} className="flex flex-col gap-1">
                {i === 0 && creditos.length > 1 && (
                  <p className="text-sm font-medium text-ac-deep">Próxima a usar</p>
                )}
                <Credito credito={c} tz={tz} />
              </div>
            ))}
            {creditos[0].duracaoMin ? (
              <Link href={`/portal/resgatar/${contrato.contractId}`} className="btn-ac min-h-11 sm:self-start">
                Agendar reposição
              </Link>
            ) : (
              <p className="text-sm font-medium text-warn-700">
                Confirme a duração com a escola antes de agendar.
              </p>
            )}
          </div>
        ))}
      </section>

      {agendadas.length > 0 && (
        <section className="card-ac flex flex-col gap-3 p-4 sm:p-5">
          <h2 className="title-section text-ink-900">Aulas agendadas com crédito</h2>
          {agendadas.map((a) => (
            <div key={a.instance_id} className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-base font-semibold text-ink-900 tabular-nums">
                {fmtLocal(a.starts_at_utc, tz)} · {a.duration_min} min
              </p>
              <Link className="btn-ac-soft min-h-11" href={`/portal/aula/${a.instance_id}`}>
                Ver aula
              </Link>
            </div>
          ))}
        </section>
      )}

      {(pausadas.length > 0 || suspensas.length > 0) && (
        <section className="card-ac flex flex-col gap-3 p-4 sm:p-5">
          <h2 className="title-section text-ink-900">Em pausa</h2>
          {pausadas.length > 0 && (
            <p className="text-sm text-ink-900">Você pode agendar quando o contrato for retomado.</p>
          )}
          {pausadas.map((c) => (
            <Credito key={`${c.contractId}-${c.ord}`} credito={c} tz={tz} />
          ))}
          {suspensas.length > 0 && (
            <div className="flex flex-col gap-1 border-t border-line pt-3 first-of-type:border-0 first-of-type:pt-0">
              <h3 className="text-sm font-medium text-ink-900">
                {suspensas.length === 1
                  ? 'Aula agendada com crédito antes da pausa'
                  : 'Aulas agendadas com crédito antes da pausa'}
              </h3>
              {suspensas.map((a) => (
                <p key={a.instance_id} className="text-base font-semibold text-ink-900 tabular-nums">
                  {fmtLocal(a.starts_at_utc, tz)} · {a.duration_min} min
                  {a.past && ' · a data já passou'}
                </p>
              ))}
              <p className="text-sm text-ink-900">
                Na volta, a escola confirma com você{' '}
                {suspensas.length === 1 ? 'como fica esta aula' : 'como ficam estas aulas'}.
              </p>
            </div>
          )}
        </section>
      )}

      {vencidos.length > 0 && (
        <section className="card-ac flex flex-col gap-3 p-4 sm:p-5">
          <h2 className="title-section text-ink-900">Reposições vencidas</h2>
          {vencidos.map((c) => (
            <Credito key={`${c.contractId}-${c.ord}`} credito={c} tz={tz} />
          ))}
        </section>
      )}
      <Ajuda />
    </main>
  )
}

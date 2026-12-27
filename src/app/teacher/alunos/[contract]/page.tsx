// Cronograma M3-UI (20/07/2026) — o PLANO DO ALUNO no painel da professora:
// briefing resumido (estilo Kolb + interesses), módulos da trilha com a
// personalização dela, sugestões da IA para aceitar/editar, e a aula da
// Flexge de cada módulo. A lista de vínculos vem de teacher_roster.
import { notFound, redirect } from 'next/navigation'
import { carregarFicha } from '@/data/teacher/alunos'
import { createClient } from '@/lib/supabase/server'
import { KOLB_STYLE_LABEL } from '@/lib/briefing/schema'
import { resumoDoBriefing } from '@/lib/briefing/leitura'
import { FlexgeLessonPicker } from '@/components/FlexgeLessonPicker'
import { ManterDigitado } from '@/components/kit/ManterDigitado'
import { PainelDeUrl } from '@/components/kit/painel-de-url'
import { SoltarEnvio } from '@/components/kit/SoltarEnvio'
import { Link } from '@/components/kit/SoltarNavegacao'
import { btnBrand, btnInk, input, Card, Field, SectionTitle } from '@/components/ui'
import { generateStudyPlanAction, suggestPlanAction, updatePlanItemAction } from '../../actions'

export const metadata = { title: 'Plano do aluno — Personal Teacher Academy' }

const area = `${input} min-h-24 w-full text-base`

export default async function PlanoDoAlunoPage({
  params,
  searchParams,
}: {
  params: Promise<{ contract: string }>
  searchParams: Promise<{ modulo?: string }>
}) {
  const [{ contract }, { modulo }] = await Promise.all([params, searchParams])
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) redirect('/login')

  const ficha = await carregarFicha(supabase, contract)
  if (ficha.tipo === 'ausente') notFound()
  const voltar = (
    <Link href="/teacher?aba=alunos" className="btn-ac-soft self-start">
      ← Seus alunos
    </Link>
  )
  if (ficha.tipo === 'erro') {
    return (
      <main className="flex flex-col items-start gap-4">
        {voltar}
        <p role="alert" className="text-base font-medium text-ink-900">Não foi possível carregar a ficha.</p>
        <a href={`/teacher/alunos/${contract}`} className="btn-ac-soft">Tentar de novo</a>
      </main>
    )
  }

  const student = ficha.aluno
  const cabecalho = (
    <header className="flex flex-col gap-3">
      {voltar}
      <div className="flex flex-wrap items-baseline gap-2">
        <h1 className="title-page text-ink-900 [overflow-wrap:anywhere]">{student.display_name}</h1>
        {student.level && <span className="text-base font-semibold text-ac-deep">{student.level}</span>}
        {student.status === 'paused' && <span className="text-sm font-medium text-ink-900">Em pausa</span>}
      </div>
      {student.periodo && <p className="text-sm font-medium text-ink-900">{student.periodo}</p>}
    </header>
  )
  if (ficha.tipo === 'grupo') {
    return (
      <main className="mx-auto flex max-w-4xl flex-col gap-5">
        {cabecalho}
        <Card className="flex flex-col gap-3 p-5">
          <SectionTitle>Alunos do grupo</SectionTitle>
          <ul className="flex flex-col gap-2 font-medium text-ink-900">
            {student.members.map((nome, i) => <li key={i}>{nome}</li>)}
          </ul>
          <Link href="/teacher?aba=aulas" className="btn-ac-soft self-start">Ver minhas aulas</Link>
        </Card>
      </main>
    )
  }

  const { briefing, plan, itens, apontados, efetivoDegradado } = ficha
  const kolb = briefing?.kolb_style ? KOLB_STYLE_LABEL[briefing.kolb_style] : null
  const resumo = resumoDoBriefing(ficha.respostas)

  return (
    <main className="mx-auto flex max-w-4xl flex-col gap-5">
      {cabecalho}
      <Card className="flex flex-col gap-2 p-5">
        <SectionTitle>Briefing do aluno</SectionTitle>
        {briefing ? (
          <>
            {efetivoDegradado && (
              <p className="text-sm font-medium text-warn-700">
                A atualização deste semestre está indisponível. Você está vendo o briefing original.
              </p>
            )}
            {kolb && (
              <p className="text-sm text-ink-900">
                Estilo de aprendizagem: <strong>{kolb.nome}</strong>{' '}
                <span className="text-ink-600">— {kolb.leitura}</span>
              </p>
            )}
            {resumo.hobbies.length > 0 && (
              <p className="text-sm font-medium text-ink-900">
                Gosta de: {resumo.hobbies.join(' · ')}
              </p>
            )}
            {resumo.finalidades && (
              <p className="text-sm font-medium text-ink-900">
                Quer o inglês para: {resumo.finalidades}
              </p>
            )}
          </>
        ) : (
          <p className="text-sm font-medium text-warn-700">
            Briefing pendente.
          </p>
        )}
      </Card>

      {!plan ? (
        <Card className="flex flex-col items-start gap-3 p-5">
          <SectionTitle>Sem plano de estudos</SectionTitle>
          {student.level ? (
            <form action={generateStudyPlanAction}>
              <SoltarEnvio />
              <input type="hidden" name="contract_id" value={contract} />
              <button type="submit" className={btnBrand}>Gerar plano do semestre</button>
            </form>
          ) : (
            <p className="text-sm font-medium text-ink-900">Peça à administração para definir o nível do aluno.</p>
          )}
        </Card>
      ) : (
        <section className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <SectionTitle>
              Plano — semestre {plan.semester_no} · {plan.level_snapshot}
            </SectionTitle>
            <form action={suggestPlanAction}>
              <SoltarEnvio />
              <input type="hidden" name="contract_id" value={contract} />
              <input type="hidden" name="plan_id" value={plan.id} />
              <button type="submit" className="btn-ac-soft">
                Sugerir temas com IA
              </button>
            </form>
          </div>

          <ul className="flex flex-col gap-3">
            {itens.map((i) => (
              <li key={i.id} className="[overflow-wrap:anywhere]">
                <Card className="flex flex-col gap-2 p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-sm font-semibold text-ink-900">
                      <span className="mr-1.5 font-mono text-sm font-medium text-ink-600">{i.position}.</span>
                      {i.title}
                      {apontados.has(i.id) && <span className="ml-2 text-sm font-semibold text-ok-700">aplicado em aula ✓</span>}
                    </p>
                    {/* Salvar volta a este id, e o foco também. A folga deixa o cartão abaixo do recado. */}
                    <Link
                      id={`modulo-${i.id}`}
                      href={`/teacher/alunos/${contract}?modulo=${i.id}`}
                      className="btn-ac-soft scroll-mt-36"
                      scroll={false}
                      aria-label={`Personalizar módulo ${i.position}`}
                    >
                      Personalizar
                    </Link>
                    {modulo === i.id && (
                      <PainelDeUrl titulo={`Módulo ${i.position} — ${i.title}`} voltarPara={`/teacher/alunos/${contract}`} confirmarDescarte>
                        <form action={updatePlanItemAction} className="flex flex-col gap-4 [&_label>span]:text-sm">
                          <SoltarEnvio />
                          <ManterDigitado />
                          <input type="hidden" name="editor" value="1" />
                          <input type="hidden" name="contract_id" value={contract} />
                          <input type="hidden" name="item_id" value={i.id} />
                          <Field label="Tema para este aluno">
                            <textarea name="theme" defaultValue={i.theme ?? i.suggested_theme ?? ''} className={area} />
                          </Field>
                          <Field label="Como aplicar">
                            <textarea name="approach" defaultValue={i.approach ?? i.suggested_approach ?? ''} className={area} />
                          </Field>
                          <Field label="Aula pronta da Flexge (opcional)">
                            <FlexgeLessonPicker
                              idName="flexge_lesson_id"
                              hrefName="flexge_lesson_href"
                              level={plan.level_snapshot}
                              defaultId={i.flexge_lesson_id}
                              defaultTitle={i.flexge_lesson_id ? 'aula já escolhida (buscar para trocar)' : null}
                            />
                          </Field>
                          <button type="submit" className={btnInk}>
                            Salvar módulo
                          </button>
                        </form>
                      </PainelDeUrl>
                    )}
                  </div>

                  {(i.theme || i.approach) && (
                    <div className="text-sm font-medium text-ink-900">
                      {i.theme && <p><span className="font-semibold text-ink-900">Tema:</span> {i.theme}</p>}
                      {i.approach && <p><span className="font-semibold text-ink-900">Como:</span> {i.approach}</p>}
                    </div>
                  )}

                  {!i.theme && i.suggested_theme && (
                    <div className="rounded-input border border-brand-700/25 bg-brand-700/4 p-3 text-sm">
                      <p className="text-sm font-semibold text-brand-700">Sugestão da IA</p>
                      <p className="mt-1 text-ink-900">{i.suggested_theme}</p>
                      {i.suggested_approach && <p className="mt-0.5 text-ink-600">{i.suggested_approach}</p>}
                      <form action={updatePlanItemAction} className="mt-2">
                        <SoltarEnvio />
                        <input type="hidden" name="contract_id" value={contract} />
                        <input type="hidden" name="item_id" value={i.id} />
                        <input type="hidden" name="theme" value={i.suggested_theme} />
                        <input type="hidden" name="approach" value={i.suggested_approach ?? ''} />
                        <input type="hidden" name="flexge_lesson_id" value={i.flexge_lesson_id ?? ''} />
                        <input type="hidden" name="flexge_lesson_href" value={i.flexge_lesson_href ?? ''} />
                        <button type="submit" className="btn-ac-soft">
                          Usar sugestão
                        </button>
                      </form>
                    </div>
                  )}

                  {i.flexge_lesson_href && (
                    <a
                      href={`https://app.flexge.com${i.flexge_lesson_href}`}
                      target="_blank"
                      rel="noreferrer"
                      className="btn-ac-soft self-start"
                    >
                      Abrir a aula no Flexge →
                    </a>
                  )}
                </Card>
              </li>
            ))}
          </ul>
        </section>
      )}
    </main>
  )
}

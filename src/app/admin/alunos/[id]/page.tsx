// Na aba Créditos, o saldo e o extrato ocupam a largura da ficha.
// As outras abas mantêm a coluna de identidade e o resumo dos contratos.
import { notFound } from 'next/navigation'
import Link from 'next/link'

import { AvisoLegado } from '@/components/kit/aviso-legado'
import { ColunaDeIdentidade } from '@/components/admin/alunos/ficha/ColunaDeIdentidade'
import { PaineisDaFicha } from '@/components/admin/alunos/ficha/paineis'
import {
  AbaBriefing,
  AbaContrato,
  AbaCreditos,
  AbaHistorico,
  AbaVisaoGeral,
} from '@/components/admin/alunos/ficha/abas'
import { CardPanel, CardPanelTabs } from '@/components/kit/card-panel'
import { getStudentFile } from '@/data/admin/ficha'
import {
  ABAS,
  ABA_ROTULO,
  abaAtiva,
  ehPainel,
  enderecoDaFicha,
} from '@/data/admin/ficha-gramatica'
import {
  chaveDoCancelamentoDaFicha,
  lerRascunho,
} from '@/lib/admin/rascunho-do-formulario'

export const metadata = { title: 'Ficha do aluno — Admin' }

export default async function FichaDoAlunoPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>
  searchParams: Promise<{
    aba?: string
    painel?: string
    alvo?: string
    // recado das actions velhas (convivência do M3-1)
    msg?: string
    n?: string
  }>
}) {
  const { id } = await params
  const sp = await searchParams

  const ficha = await getStudentFile(id)
  if (!ficha) notFound()

  const aba = abaAtiva(sp.aba, sp.painel)
  const painel = ehPainel(sp.painel) ? sp.painel : null

  // O RASCUNHO DA VOLTA DE ERRO DO PAINEL "CANCELAR" (revisão independente do
  // A6, M2). Ler cookie é operação de PÁGINA — Server Component não pode
  // escrever cookie durante o render, mas ler pode, e é assim que a Agenda já
  // faz. A chave é DERIVADA da aula que está no endereço (`?alvo=`), a mesma
  // que a action derivou ao gravar: escritor e leitor não têm como divergir.
  // Nenhum outro painel tem gaveta hoje, e pedir a chave errada devolve `{}`.
  const rascunho =
    painel === 'cancelar' && sp.alvo
      ? await lerRascunho(chaveDoCancelamentoDaFicha(sp.alvo))
      : undefined

  const emCreditos = aba === 'creditos'
  const abas = ABAS.map((a) => ({
    label: ABA_ROTULO[a],
    href: enderecoDaFicha(ficha.id, { aba: a }),
    active: a === aba,
    count: emCreditos
      ? undefined
      : a === 'contrato'
        ? ficha.contratos.length
        : a === 'creditos'
          ? // Os de contrato pausado existem, só não dá para agendar agora.
            ficha.creditos.disponiveis + ficha.creditos.parados
          : undefined,
  }))

  return (
    <main className={`view-enter flex min-w-0 flex-col ${emCreditos ? 'gap-3' : 'gap-6'}`}>
      <AvisoLegado mensagem={sp.msg ?? ''} chave={sp.n} />

      <header className="flex flex-col gap-1">
        <nav aria-label="Trilha">
          {/* Voltar é NAVEGAÇÃO: 14px, tinta legível, alvo de toque de sobra. */}
          <Link
            href="/admin/alunos"
            className="inline-flex min-h-9 items-center gap-1 text-sm font-medium text-ink-600 transition-colors duration-(--duration-hover) ease-(--ease-in-out) hover:text-ac-deep"
          >
            <span aria-hidden>←</span> Alunos
          </Link>
        </nav>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="title-page min-w-0 break-words text-ink-900">{ficha.nome}</h2>
          {emCreditos && (
            <Link href={enderecoDaFicha(ficha.id, { aba: 'visao' })} className="btn-ac-soft min-h-11">
              Ver cadastro
            </Link>
          )}
        </div>
        {emCreditos && (
          <p className="text-sm font-medium text-ink-900">
            {[ficha.cidade, ficha.nivel].filter(Boolean).join(' · ')}
          </p>
        )}
      </header>

      {emCreditos ? (
        <>
          <CardPanelTabs tabs={abas} className="gap-x-3 gap-y-0 px-0 [&_a]:px-0" />
          <AbaCreditos ficha={ficha} />
        </>
      ) : (
        <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-[minmax(300px,360px)_1fr]">
          <ColunaDeIdentidade ficha={ficha} />

          <CardPanel>
            <CardPanelTabs tabs={abas} />
            {aba === 'visao' && <AbaVisaoGeral ficha={ficha} />}
            {aba === 'contrato' && <AbaContrato ficha={ficha} />}
            {aba === 'briefing' && <AbaBriefing ficha={ficha} />}
            {aba === 'historico' && <AbaHistorico ficha={ficha} />}
          </CardPanel>
        </div>
      )}

      {painel && (
        <PaineisDaFicha ficha={ficha} painel={painel} alvo={sp.alvo} digitado={rascunho} />
      )}
    </main>
  )
}

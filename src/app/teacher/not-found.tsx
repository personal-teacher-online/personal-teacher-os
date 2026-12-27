// O `notFound()` da ficha do aluno e da remarcação, dentro da moldura do painel.
//
// Chega aqui o clique numa lista aberta há tempo, cujo contrato a administração pausou ou
// encerrou, e o endereço que nunca foi dela. A frase é a mesma: a tela não diz se o dado existe.
import { Link } from '@/components/kit/SoltarNavegacao'
import { btnInk, btnPaper, Card } from '@/components/ui'

export default function ForaDaLista() {
  return (
    <main className="mx-auto w-full max-w-3xl">
      <Card className="flex flex-col items-start gap-3 p-6">
        <h1 className="text-base font-semibold text-ink-900">Este aluno ou esta aula não está na sua lista.</h1>
        <p className="text-sm font-medium text-ink-900">
          O contrato pode ter sido pausado ou encerrado. Se era para estar aqui, fale com a administração.
        </p>
        <div className="flex flex-wrap gap-3">
          <Link href="/teacher?aba=alunos" className={btnInk}>Seus alunos</Link>
          <Link href="/teacher?aba=aulas" className={btnPaper}>Suas aulas</Link>
        </div>
      </Card>
    </main>
  )
}

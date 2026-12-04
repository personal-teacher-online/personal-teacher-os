// O login da Personal Teacher Academy no molde do login do TutorBird
// (04/12/2026). O dono decidiu a disputa do D11 trocando direto a tela oficial:
// a capa noturna e a proposta clara saíram desta rota. A recuperação de senha
// segue com a disputa dela, intocada.
//
// O que vem do TutorBird é a ESTRUTURA, medida ao vivo: cartão estreito,
// faixa de marca com onda, campos e botão de 48px, título forte centrado,
// "Esqueci minha senha" à direita. Logo, cores, onda e textos são nossos
// (identidade PTA; tokens em `globals.css`, bloco `[data-surface='pta']`).
//
// A MECÂNICA de auth é a da ADR-014 e não mudou: form action
// signInWithPassword, campos `email`/`password`/`next`, erros via searchParams,
// validação nativa do navegador e a rede do ADR-030 (`ResgateDoEnvio`).
import Image from 'next/image'
import Link from 'next/link'
import { signInWithPassword } from './actions'
import { CampoSenha } from './CampoSenha'
import { ResgateDoEnvio } from '@/components/kit/ResgateDoEnvio'
import { LinkPrivacidade } from '@/components/privacidade/LinkPrivacidade'

export const metadata = { title: 'Entrar — Personal Teacher Academy' }

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ erro?: string; next?: string }>
}) {
  const { erro, next } = await searchParams

  return (
    <div data-surface="pta" className="flex min-h-dvh flex-col">
      <main
        data-visual="pta"
        className="flex w-full flex-1 justify-center px-4 pt-[clamp(32px,12vh,112px)] pb-16"
      >
        <div className="pta-cartao self-start">
          <div className="pta-faixa">
            <Image
              src="/brand/pta-completa-branco.png"
              alt="Personal Teacher Academy"
              width={800}
              height={453}
              className="relative h-auto w-[196px]"
              priority
            />
            {/* A onda é desenho nosso: duas camadas brancas fechando a faixa. */}
            <svg
              viewBox="0 0 370 78"
              preserveAspectRatio="none"
              aria-hidden="true"
              className="absolute inset-x-0 -bottom-px h-[78px] w-full text-white"
            >
              <path
                d="M0 40 C 70 18, 120 56, 200 44 S 320 14, 370 30 L370 78 L0 78Z"
                fill="currentColor"
                fillOpacity=".18"
              />
              <path d="M0 58 C 90 34, 160 70, 240 56 S 340 40, 370 50 L370 78 L0 78Z" fill="currentColor" />
            </svg>
          </div>

          <div className="px-6 py-8 min-[401px]:p-12">
            <h1 className="mb-6 text-center text-[28px] leading-[42px] font-bold tracking-[-0.01em] text-[var(--pta-texto)]">
              Entre na sua conta
            </h1>

            {erro === 'credenciais' && (
              <p
                role="alert"
                className="mb-5 rounded border-l-[3px] border-[var(--pta-erro)] bg-[var(--pta-erro-fundo)] p-3 text-sm text-[var(--pta-texto)]"
              >
                E-mail ou senha incorretos. Se você ainda não criou sua senha, use
                &ldquo;Esqueci minha senha&rdquo; abaixo.
              </p>
            )}
            {erro === 'link-invalido' && (
              <p
                role="alert"
                className="mb-5 rounded border-l-[3px] border-[var(--pta-erro)] bg-[var(--pta-erro-fundo)] p-3 text-sm text-[var(--pta-texto)]"
              >
                Este link expirou ou já foi usado. Entre com sua senha ou peça um novo em
                &ldquo;Esqueci minha senha&rdquo;.
              </p>
            )}

            <form action={signInWithPassword} className="flex flex-col gap-5">
              {/* F0 (M8-3): deep link do aviso — a action valida pela allowlist */}
              {next && <input type="hidden" name="next" value={next} />}
              <div>
                <label htmlFor="email" className="sr-only">
                  E-mail
                </label>
                <input
                  id="email"
                  name="email"
                  type="email"
                  required
                  autoComplete="email"
                  placeholder="E-mail"
                  className="pta-campo"
                />
              </div>
              <CampoSenha />
              <button type="submit" className="pta-botao">
                Entrar
              </button>
              {/* A9/ADR-030: a recusa volta para `/login?erro=credenciais`, a
                  mesma URL de quem já errou uma vez; sem esta rede a segunda
                  tentativa errada não diz nada. Não desenha nada. */}
              <ResgateDoEnvio />
            </form>

            <p className="mt-4 text-right">
              <Link href="/recuperar-senha" className="pta-link">
                Esqueci minha senha
              </Link>
            </p>
            <p className="mt-6 text-center">Primeiro acesso? Use o convite.</p>
          </div>
        </div>
      </main>
      <LinkPrivacidade tom="claro" />
    </div>
  )
}

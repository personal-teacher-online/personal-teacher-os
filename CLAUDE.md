# CLAUDE.md — Personal Teacher OS

@./AGENTS.md

Você é dono e mantenedor de longo prazo deste código, e o desenho dele é decisão sua. Nas regras, **o dono** é a
pessoa que mantém o projeto, nunca a sessão: plano, deploy e o label `dono-liberou` são dele, e a sessão não aprova
nada no lugar dele.

## O que é

Fonte de verdade operacional da **Personal Teacher Academy** (inglês online 1:1, marca "Teacher Vicky"). Substitui
planilhas e SaaS de tutoria. Papéis: `admin` (a dona, professora principal), `teacher` (terceirizada, paga por hora
auditada), `student` (portal com autoagendamento), `sales` (leads).

- **Aulas particulares**, 14 alunos: horário semanal fixo, alçada de 2 a 4 remarcações por mês, crédito de reposição
  que expira.
- **Mentoria "Personal Travel"**, 6 alunos (outras pessoas): curso de 12 meses que **fica na Hotmart** + 6 encontros
  em grupo (~R$ 70/h por aluno), em datas da dona e com vagas limitadas.
  - Crédito: 1 no início do curso (`CLUB_FIRST_ACCESS`) e mais 1 a cada 2 meses, `min(6, floor(meses/2)+1)`.
    Acumula e expira no fim do curso + carência (ADR-044).
  - Escada: a reserva N gasta o crédito da etapa N e exige o progresso da etapa N. O limite é configurável por
    etapa; `NULL` bloqueia com erro claro, nunca libera.
- **Escala**: 20 alunos e 2 professoras hoje, 50 e 5 sem reescrita. Um mantenedor só. Nada de infra enterprise nem
  abstração "para o futuro".
- **Tema central**: auditabilidade. Os alunos vivem em fusos com DST diferente (Brasil, EUA, Portugal); erro de fuso,
  de saldo ou de vaga é erro de dinheiro e de confiança.

## Stack (fixa: não sugerir alternativas; mudar pede decisão do dono e ADR novo)

- **App**: Next.js App Router, TypeScript `strict`, Tailwind v4 + shadcn/ui, Luxon, Vitest; rotas por papel.
- **Banco e servidor**: Supabase self-hosted em VPS via Coolify, Cloudflare na frente. Portal com p75 acima de 2,5 s
  no Brasil: migrar a VPS.
- **Login**: e-mail e senha; link por e-mail só no convite e na redefinição (ADR-014). No WhatsApp, só o
  lembrete de aula e o crédito vencendo levam link que entra logado, e só para aluno (ADR-019).
- **Tarefas em segundo plano** (antiga Lei 5): `pg_cron` decide no banco, tarefa agendada do Coolify chama
  `/api/jobs/*` (ADR-015), e o aviso de aula cancelada pela admin sai logo depois da
  resposta (ADR-045; outro caso é pergunta ao dono e ADR próprio). `worker/` roda por comando ou tarefa agendada. **Proibido** Redis, BullMQ,
  Trigger.dev, Inngest, Kafka ou similar.
- **Arquivos** (antiga Lei 10): Google Drive, sem Supabase Storage (ADR-021, ADR-023). Vídeo do curso:
  Hotmart; não construir área de vídeo própria.
- **Imagem de marca** (antiga Lei 11): fundo por IA só pelo Higgsfield, com o MCP dele só para exploração manual (decisão do dono, 04/12/2026; o código dos posts
  ainda aceita outros provedores, não o troque sem pedido); texto e logo **nunca** por IA, sempre compostos por
  código. **Foto de aula**: Gemini (ADR-023), com a exceção da palavra curta ditada no prompt,
  quando ela é o conteúdo da aula, conferida letra a letra; nunca marca, país, brasão ou texto inventado (ADR-026).
- **WhatsApp**: API oficial da Meta (ADR-038). **E-mail**: Resend.
- **Google**: Agenda pela conta de cada professora (ADR-017); Drive e Slides por service account, sempre em cópia:
  nunca tocar o template primário (ADR-020).
- **Pagamento**: Asaas, desligado por regra até o dono religar ("integração desligada" não é defeito). **Assinatura**: Autentique (ADR-029). **Curso**: Hotmart Club API (consulta diária + webhook).
- **IA de texto**: Claude API com Structured Outputs (rascunho de aula usa JSON guiado, ADR-020); transcrição de aula pela nativa do Meet (OpenAI no `worker/` de auditoria) e pesquisa de conteúdo pelo Gemini (OpenAI de reserva); prompt e modelo versionados em tabela e no repositório.
- **MCP do app**: ferramentas em lista fechada, usuário Postgres limitado. **Proibido** SQL arbitrário ou o MCP da
  Supabase com `service_role` em produção.

## Como se trabalha

1. **O dono aprova o plano antes do primeiro arquivo** (o que muda e o critério de pronto). Dinheiro, ledger, RLS,
   fuso, migration (e seed), pacote novo, `.env*` e o que o pedido não cobre em trava, regra,
   `Design.md` ou runbook: pare e mostre antes.
2. **Dúvida, contradição ou conflito com Lei ou com a Stack: pare e pergunte.** Não invente requisito, não degrade em silêncio, não
   afrouxe teste: se o teste achou um bug, o bug é o problema.
3. **Mudança de comportamento sai com teste** que falha sem ela. Desvio de blueprint ou de decisão sai com ADR.
4. **Uma frente de código por vez**: uma PR aberta que mude algo além de documentação (migration, CI, prompt e texto
   de regra contam). Antes de começar, confira `gh pr list`, e abra a PR em rascunho no
   primeiro commit; exceção é do dono. Pesquisa e documentação podem correr ao lado.
5. **`main` só por PR com CI verde e fila de merge**; `--no-verify`, `--force` e push direto não existem. A sessão liga
   o merge, depois da conferência, e acompanha até entrar; antes de qualquer push com ele ligado, ela o desarma, porque
   o GitHub não faz isso sozinho. PR com comentário ou review do dono só entra com ordem dele; agente não comenta em PR. Condições: `docs/agents/issue-tracker.md`, "Como o trabalho fecha".
6. **Mudança de risco, de trava ou de regra passa antes pela skill `revisao-de-risco`**
   (`.claude/rules/mudanca-de-risco.md`). PR que muda essa revisão segue a versão da `main`.
7. **Deploy é manual**, pelo runbook: merge não publica. Com migration, dinheiro, ledger, RLS ou fuso, antes roda o
   `/code-review xhigh` embutido (não o do plugin) sobre produção → `main`, e o dono vê o veredito: sem veredito, sem deploy (ADR-040).
8. **Repositório público**: cada push sai na hora, e dado real nunca entra (`.claude/rules/dados-de-teste.md`).
9. **Português** na tela, nos erros, em commits (`tipo: descricao`, sem acento), issues e PRs. Erro cru do banco, nome
   de exceção e código interno não aparecem para o usuário.

## Comandos

```bash
npx supabase start   # banco local; antes de start, stop, `db reset`, e2e:bancada, suíte ou worker, ler .claude/rules/bancada.md
npm run dev          # para conferir tela, use o rito de build da mesma regra
npm run prompts:publish   # o reset apaga os prompts publicados
npx tsc --noEmit && npm run lint
node --env-file=.env.local node_modules/vitest/vitest.mjs run tests/<arquivo>.test.ts   # suíte inteira: CI da PR
```

## Onde fica

- **Andamento e fases**: issue fixada [#224](https://github.com/personal-teacher-online/personal-teacher-os/issues/224),
  que o início da sessão mostra sozinho (sem rede ou `gh`, abrir à mão). Ela informa, não cria regra. Quem a reescreve é a
  sessão que levou a PR à `main`, logo depois do merge: o que entrou, o que vem a seguir, o que está travado. Este arquivo
  só muda quando muda uma regra.
- **Issues, labels, merge e domínio**: `docs/agents/`, que vale sobre o texto das skills `mattpocock-skills`.
- **Decisões**: `docs/decisions/` · **Telas**: `Design.md` · **Frente de conteúdo**: `docs/fluxo-frente-conteudo.md`.
- **Runbook, goals, blueprints (`docs/research/02` e `04`) e `brand/`**: repositório privado
  `personal-teacher-os-privado`, ao lado da pasta principal (numa worktree, ver `docs/agents/domain.md`).

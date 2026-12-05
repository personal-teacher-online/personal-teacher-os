# ADR-048 — Arquivos de regra menores, uma frente de código por vez e revisão de risco como skill

**Data:** 04/12/2026 · **Status:** aceita com o merge desta PR, feito pelo dono na tela do GitHub (plano aprovado por ele em chat em 04/12/2026)

## Contexto

O `CLAUDE.md` tinha 199 linhas longas, carregadas em toda sessão, com andamento já vencido, armadilhas de banco e
decisões de stack que contradiziam os ADRs. O `AGENTS.md` guardava uma cópia antiga das Leis. A documentação do Claude
Code pede arquivo curto, porque o longo custa contexto e é menos obedecido. Duas regras existiam só por causa de
trabalho em paralelo que quase não acontece mais (espera por "bancada livre" e uma migration por vez), sem trava
automática. O Codex não volta.

## Decisão

1. **`CLAUDE.md`** (menos de 100 linhas) fica com o produto, a stack, como se trabalha e os ponteiros, e importa o
   `AGENTS.md`. O andamento e as fases passam para a issue fixada #224, reescrita ao fim de cada etapa. As armadilhas da
   bancada viram `.claude/rules/bancada.md`, que só carrega ao mexer em `supabase/`, `tests/` ou `worker/`.
2. **Leis: de 11 para 8**, só no `AGENTS.md`, cada uma dizendo quem a trava ou que ainda não há trava. Os números não
   mudam, porque o código os cita. As antigas 5 (tarefas em segundo plano), 10 (arquivos no Drive) e 11 (texto fora da
   imagem de marca) continuam valendo como decisões de stack. A 5 passa a descrever o que roda (ADR-015 e ADR-045) e
   mantém a proibição de Redis e similares: nenhuma migration instala `pgmq` ou `pg_net`, e o código não os usa. A 2 passa a exigir trava nomeada
   na conferência de saldo e a citar o estorno, que o banco já fazia. Decisão nova do dono (04/12/2026): fundo de imagem de marca por IA só pelo Higgsfield; o
   código dos posts ainda aceita outros provedores.
3. **Uma frente de código por vez**: uma PR aberta que mude algo além de documentação; pesquisa e documentação podem correr ao lado. Saem a
   espera por "bancada livre" e a regra de uma migration por vez. A fila de merge fica, e todo push depois de ligar o
   merge continua desarmando.
4. **Revisão de risco** vira a skill `revisao-de-risco`, feita sempre por agente novo, que
   também é o adversário dos slides e da frente de conteúdo no lugar do Codex. Substitui o item 5 do ADR-043 e,
   no ADR-047, a volta do Codex como revisor padrão, a releitura, o fechamento de achado e a linha da prova.
5. **Merge de mudança de regra** é ligado pela sessão, como nas outras PRs (ADR-046), depois da revisão sem achado em
   aberto. Substitui o trecho do ADR-047 que o reservava ao dono. Vale a partir da PR seguinte a esta.

## O que foi afrouxado de propósito, e o que segura no lugar

- **Mudar uma regra não espera mais o clique do dono no GitHub.** O clique não funcionava como conferência (ADR-041).
  No lugar: o plano aprovado por ele antes, a revisão por agente novo, que trata regra afrouxada como Crítico, e a linha
  em linguagem de negócio na PR. Afrouxamento que ele não decidiu em chat não fecha o achado, e a sessão não liga o merge.
  Afrouxar o que não é texto de regra (banco, permissão, CI, hook, scanner, teste, container, cabeçalho) fica com o merge do dono.
- **Achado de texto de regra afrouxado pode fechar com a decisão do dono em chat sobre aquele item**, escrita na PR com data
  e o que segura no lugar. Antes, só corrigido ou refutado. Fora da PR, nada comprova a decisão.
- **As antigas Leis 5, 10 e 11 saem da lista das invioláveis.** Mudá-las pede decisão do dono e ADR
  novo, que passa pela revisão de risco.
- **Documento que não é regra (`Design.md`, runbook) muda sem revisão de risco.** O runbook mora no
  repositório privado, fora também do portão de deploy: erro nele só aparece quando o dono ou a sessão o segue.
- **A revisão por outro fornecedor acaba de vez**, não só "enquanto não houver Codex". Fica a independência de contexto.
- **Deixa de ser proibido ter duas PRs com migration abertas**, se o dono abrir exceção à frente única. No lugar: antes de
  ligar o merge, a sessão confere que o timestamp é maior que o último da `main`.
- **Depois de uma correção, o revisor relê só o que mudou**, não a PR inteira. Merge da `main` na branch ou rebase refaz a
  revisão completa.
- **A sessão usa a bancada local sem esperar o dono dizer "bancada livre".** No lugar: uma frente de código por vez, a
  conferência de que nada está rodando nela (`.claude/rules/bancada.md`) e a suíte oficial, que roda na CI. Ela não vê
  dado que outra sessão deixou montado.

## Consequência

- Depois do plano aprovado, a revisão é o único portão do texto de regra (o `dono-liberou` segue nos arquivos dele), e é feita pelo mesmo modelo de quem escreve. Nada no GitHub a obriga: a
  trava é escrita, como já era.
- O label `dono-liberou`, o check "scanner protegido", a lista de comandos negados e os hooks não mudam.
- O `AGENTS.md` passa a mostrar o que ainda não tem trava automática. A PR 2 (checks na CI) e a PR 3 (correções de
  código) fecham: migration editada, tabela sem RLS, fuso no servidor e no container, e lançamento direto de crédito de reposição.
- Ficam para quem mexe na configuração: o plugin do Codex e a permissão `codex exec` no `.claude/settings.json`.
- O texto do início da sessão (`.claude/hooks/session-start.mjs`) ainda fala em confirmar a bancada com o dono; fica
  para a PR 2, que já mexe nesse hook.
- Feito na PR 2 (#231): a trava de migration editada e a de tabela sem RLS (Leis 7 e 4 do `AGENTS.md`), o plugin do
  Codex, a permissão `codex exec` e o texto do início da sessão.

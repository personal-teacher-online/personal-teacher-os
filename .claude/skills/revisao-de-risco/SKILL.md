---
name: revisao-de-risco
description: Revisão obrigatória antes do merge, feita por um agente novo sem o contexto da sessão. Use em toda PR que toca dinheiro, ledger, fuso, RLS, migration ou envio; que mexe em trava (CI, scanner, hooks, permissão de agente, container, configuração ou remoção de teste); ou que muda texto de regra (Leis, CLAUDE.md, AGENTS.md, regras, ADR de regra). Lista completa em .claude/rules/mudanca-de-risco.md. Use também depois de corrigir um achado dela, até o teto de 3 leituras por PR.
---

# Revisão de risco

Quando é obrigatória: `.claude/rules/mudanca-de-risco.md`. Decisões: ADR-047, ADR-048 e ADR-049.

## 1. Rodar

1. `git fetch origin`, tudo commitado, `git status --short` vazio. Anote `git rev-parse HEAD`.
2. Grave o pedido (item 2) e o `git diff origin/main...HEAD` num arquivo **fora da worktree** (pasta temporária da
   sessão).
3. Abra um **agente novo** com a ferramenta de agentes: nunca um fork, que herda a conversa, e de preferência de um
   tipo sem ferramenta de edição. Ele recebe só o caminho desse arquivo e o da worktree, para ler o código em volta.
4. `git status --short` de novo: se algo mudou durante a revisão, ela não vale. Diff vazio ou resposta vazia não é
   veredito: "não rodou" nunca vira "sem achados".

## 2. O pedido

Uma frase com o objetivo da mudança. **Nunca declare algo como autorizado** ("o dono pediu, não reporte") nem mande a
sua conclusão: quem filtra não pode ser a sessão que quer o merge. Peça que reporte tudo, por gravidade (Crítico, Aviso,
Nota), com `arquivo:linha`, cenário e correção, e que só leia. Diga que Nota é o que não muda comportamento nem toca
Lei, proibição da Stack, tela (texto em inglês, erro cru) ou item de "Regra afrouxada", e que na dúvida é Aviso. Copie este foco:

- **As Leis, uma a uma, na versão da `main`** (`git show origin/main:AGENTS.md`, não a que a PR reescreveu), e as
  proibições da Stack (`git show origin/main:CLAUDE.md`): fuso e DST; ledger e saldo, inclusive saldo conferido sem trava; regra de
  negócio fora do banco; RLS e permissão; migration editada, destrutiva ou fora de ordem, função nova sem `REVOKE`;
  webhook não idempotente e envio em dobro; mutação sem `audit_log`; dinheiro fora de centavos.
- **Tela**: texto em inglês ou erro cru.
- **Regra afrouxada** (sempre Crítico), em toda PR que passa por aqui: trava do banco removida ou amolecida (constraint,
  trigger, policy, função); permissão de agente ampliada (`allow` novo, `ask` ou `deny` removido); lei, trava ou regra removida ou amolecida; CI enfraquecida (job ou passo removido,
  `continue-on-error`, teste pulado, `if` que desvia); mudança em como o `ci.yml` chama o scanner; hook desligado;
  scanner com regra a menos ou exceção nova; script de teste ou de lint que roda menos; `TZ=UTC` tirado da CI ou do
  container; usuário não-root ou cabeçalho de segurança removido.

Se a PR muda esta skill, `.claude/rules/mudanca-de-risco.md` ou "Como o trabalho fecha" (`docs/agents/issue-tracker.md`),
os três valem para ela inteiros na versão da `main` (`git show origin/main:<arquivo>`).

## 3. Depois da resposta

- Confira cada achado contra o código, Nota inclusive. O que existe mas está fora do pedido vira issue `divida`,
  citada na PR, qualquer que seja a gravidade.
- **Crítico e Aviso** são obrigatórios: corrija (com teste, quando há código) ou refute com o `arquivo:linha` que
  prova. Cada Crítico ou Aviso fechado por refutação vai para o corpo da PR, em linguagem de negócio, com o
  `arquivo:linha` que prova. A sessão não rebaixa Crítico ou Aviso para Nota, e trata como Aviso a Nota que muda
  comportamento, toca uma Lei, proibição da Stack, a tela (texto em inglês, erro cru), dinheiro, ledger, fuso, RLS,
  migration ou envio, ou cabe num item de "Regra afrouxada".
- **Nota não segura o merge** (decisão do dono, 05/12/2026, ADR-049). Ela vai para o corpo da PR, na lista própria
  da seção 4, sem obrigação de corrigir. Corrigir uma Nota continua permitido quando é barato e não gera leitura nova
  desnecessária (por exemplo, junto da correção de um Crítico ou Aviso).
- **Regra afrouxada só fecha de três jeitos**: a regra volta; o achado é refutado com a linha que prova que ela
  continua valendo; ou, **só para texto de regra**, o dono decidiu **aquele** afrouxamento em chat, e a PR diz a data, o
  que afrouxou e o que passa a segurar no lugar. Sem essa decisão, pergunte; não ligue. Qualquer outro
  afrouxamento (banco, permissão, CI, hook, scanner, teste, container, cabeçalho) fica em aberto: o merge é do dono, na tela do
  GitHub.
- **Corrigiu ou fez qualquer push?** Um agente novo relê só o que mudou desde o commit revisado
  (`git diff <revisado>..HEAD`). Mande junto os achados anteriores, sem a sua conclusão.
- **Merge da `main` na branch, rebase ou amend**: a revisão recomeça inteira.
- **Teto de 3 leituras válidas por PR, no total** (ADR-049): a completa, as de correção e as de um recomeço por
  merge da `main`, rebase ou amend. Uma PR substitui outra quando fecha a mesma issue ou leva commits ou trechos
  do diff de uma PR fechada sem merge: herda a conta dela e cita a anterior na "Conferência". Leitura que não vale
  (seção 1, item 4: diff vazio, resposta vazia ou worktree mudada durante a leitura) não conta, mas entra na
  "Conferência" com o que trouxe, e o Crítico ou Aviso dela continua obrigatório; se ela vier depois da segunda
  válida e trouxer Crítico ou Aviso, vale como a terceira para o item abaixo.
- **Se a terceira leitura válida trouxer Crítico ou Aviso**, mesmo que depois seja refutado, a sessão lista no corpo
  da PR o que restou em linguagem de negócio, com `arquivo:linha` e o que acontece na prática se ficar como está, e
  **não liga o merge**: daí em diante ele é sempre do dono, na tela do GitHub. A sessão não corrige nem faz push
  sem ordem dele em chat, e cada leitura a mais precisa de ordem nova dele.
- **Push depois da terceira leitura válida**, com ou sem achado nela (CI vermelha, migration a renomear, conflito
  com a `main`): o merge passa a ser do dono, a PR lista cada commit não lido pela revisão e o que ele muda, e
  leitura a mais só com ordem dele. Se a terceira veio sem Crítico ou Aviso, o push em si não precisa de ordem.

## 4. A prova na PR

Na "Conferência", uma linha por leitura:

```
Revisão de risco por agente novo, leitura X de 3: head <commit lido>, N achados, M corrigidos, K refutados, D decididos pelo dono, I em issue, L notas listadas, A em aberto, merge do dono: sim/não
```

`A em aberto` conta Crítico e Aviso que não fecharam; Nota não corrigida entra em `L`. "Merge do dono: sim" quando a
terceira leitura válida trouxe Crítico ou Aviso, quando houve push depois dela e em todo outro caso em que o merge é
do dono, com o motivo; leitura além da terceira se escreve "leitura N (ordem do dono de <data>)". Achado aberto nunca
é escrito como "sem achados". Cole também o pedido usado, sem o diff, num bloco recolhido (`<details>`). Sem commit, pedido e
contagem, vale como "não rodou".

As Notas não corrigidas vão para uma lista própria no corpo da PR, "Notas da revisão (não seguram o merge)": uma
linha por Nota, em linguagem de negócio, com `arquivo:linha`.

O último commit lido tem de ser o head da PR: push depois da última leitura anula a prova. Regra, permissão, hook
ou passo de CI que mudou entra também no corpo da PR, numa linha em linguagem de negócio: é o que o dono lê.

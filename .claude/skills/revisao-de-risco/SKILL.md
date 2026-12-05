---
name: revisao-de-risco
description: Revisão obrigatória antes do merge, feita por um agente novo sem o contexto da sessão. Use em toda PR que toca dinheiro, ledger, fuso, RLS, migration ou envio; que mexe em trava (CI, scanner, hooks, permissão de agente, configuração ou remoção de teste); ou que muda texto de regra, como definido em .claude/rules/mudanca-de-risco.md (Leis, CLAUDE.md, AGENTS.md, regras, ADR de regra). Use também depois de corrigir um achado dela.
---

# Revisão de risco

Quando é obrigatória: `.claude/rules/mudanca-de-risco.md`. Decisões: ADR-047 e ADR-048.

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
Nota), com `arquivo:linha`, cenário e correção, e que só leia. Copie este foco:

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

- Confira cada achado contra o código. Crítico ou Aviso: corrija (com teste, quando há código) ou refute com o
  `arquivo:linha` que prova. O que existe mas está fora do pedido vira issue `divida`, citada na PR. Só Crítico e Aviso
  contam como achado em aberto; Nota não segura o merge.
- **Regra afrouxada só fecha de três jeitos**: a regra volta; o achado é refutado com a linha que prova que ela
  continua valendo; ou, **só para texto de regra**, o dono decidiu **aquele** afrouxamento em chat, e a PR diz a data, o
  que afrouxou e o que passa a segurar no lugar. Sem essa decisão, pergunte; não ligue. Qualquer outro
  afrouxamento (banco, permissão, CI, hook, scanner, teste, container, cabeçalho) fica em aberto: o merge é do dono, na tela do
  GitHub.
- **Corrigiu ou fez qualquer push?** Um agente novo relê só o que mudou desde o commit revisado
  (`git diff <revisado>..HEAD`). Mande junto os achados anteriores, sem a sua conclusão.
- **Merge da `main` na branch, rebase ou amend**: a revisão recomeça inteira.

## 4. A prova na PR

Na "Conferência", uma linha por leitura:

```
Revisão de risco por agente novo: head <commit lido>, N Críticos e Avisos (corrigidos, refutados, decididos pelo dono, em issue, em aberto), T Notas
```

Cole também o pedido usado, sem o diff, num bloco recolhido (`<details>`). Sem commit, pedido e contagem, vale como "não
rodou". O último commit lido tem de ser o head da PR: push depois da última leitura anula a prova. Regra, permissão, hook
ou passo de CI que mudou entra também no corpo da PR, numa linha em linguagem de negócio: é o que o dono lê.

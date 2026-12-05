# ADR-049 — Nota da revisão de risco não segura o merge, e a revisão tem teto de 3 leituras

**Data:** 05/12/2026 · **Status:** aceita com o merge desta PR (decisão do dono em chat, em 05/12/2026: "Aprovar os dois")

## Contexto

A skill `revisao-de-risco` (ADR-048) mandava corrigir ou refutar todo achado, Nota inclusive, e reler depois de cada
correção, sem limite de rodadas. Cada agente novo acha mais um detalhe, quase sempre uma Nota. Nas duas primeiras PRs
da reconstrução das regras a revisão não terminou sozinha: 14 leituras na #227 e 11 na #231. Nas duas o dono mandou
parar à mão.

## Decisão

1. **Nota não segura o merge.** Crítico e Aviso continuam obrigatórios: corrigidos (com teste, quando há código) ou
   refutados com `arquivo:linha`. A Nota vai para o corpo da PR, numa lista própria em linguagem de negócio, sem
   obrigação de corrigir. Corrigir uma Nota continua permitido quando é barato e não gera leitura nova desnecessária.
   A gravidade é a do revisor: a sessão não rebaixa Crítico ou Aviso para Nota.
2. **Teto de 3 leituras por PR**: uma completa e até duas de correção. Leitura que não vale (diff vazio, resposta
   vazia, worktree mudada durante a leitura) não conta. Contam todas as leituras válidas da PR, inclusive as de um
   recomeço por merge da `main`, rebase ou amend. Se a terceira ainda trouxer Crítico ou Aviso, a sessão para de
   corrigir, lista o que restou em linguagem de negócio (com `arquivo:linha` e o que acontece na prática se ficar
   como está) e não liga o merge: ele fica com o dono, na tela do GitHub.

Não muda: regra afrouxada é sempre Crítico e só fecha dos três jeitos da skill; a sessão não liga merge com Crítico
ou Aviso em aberto; a "Conferência" tem uma linha por leitura e nunca registra achado aberto como "sem achados"; a CI,
o check "scanner protegido", o label `dono-liberou`, os hooks e a lista de comandos negados não são tocados.

## O que foi afrouxado de propósito, e o que segura no lugar

- **Um detalhe menor apontado pela revisão pode entrar na `main` sem conserto.** No lugar: ele fica escrito na PR, em
  linguagem de negócio, onde o dono lê; problema de verdade (Crítico ou Aviso) continua travando o merge, e a sessão
  não pode chamar um problema de verdade de detalhe.
- **A revisão deixa de buscar "zero achados" para sempre.** Depois de 3 leituras ela para. No lugar: se ainda houver
  problema de verdade na terceira, a sessão não liga o merge e entrega ao dono a lista do que ficou e do que acontece
  na prática se entrar assim. O risco é um problema que só a quarta leitura acharia: ele passa, como passaria se o dono
  mandasse parar à mão, que é o que acontecia.

## Consequência

- Uma PR de regra ou de risco custa no máximo 3 leituras de agente novo, em vez de 11 ou 14.
- Mais PRs podem terminar com o merge na mão do dono (as que chegam ao teto com problema aberto), com a lista do que
  restou na própria PR.
- Substitui, no ADR-048, a exigência de fechar toda Nota antes do merge e a releitura sem limite.

# ADR-049 — Nota da revisão de risco não segura o merge, e a revisão tem teto de 3 leituras

**Data:** 05/12/2026 · **Status:** aceita com o merge desta PR (decisão do dono em chat, em 05/12/2026: "Aprovar os
dois"). Vale a partir da PR seguinte a esta: esta segue a skill na versão da `main`.

## Contexto

A skill `revisao-de-risco` (ADR-048) mandava corrigir ou refutar todo achado, Nota inclusive, e reler depois de cada
correção, sem limite de rodadas. Cada agente novo acha mais um detalhe, quase sempre uma Nota. Nas duas primeiras PRs
da reconstrução das regras a revisão não terminou sozinha: 14 leituras na #227 e 11 na #231. Nas duas o dono mandou
parar à mão.

A #227 chegou a escrever "Nota não segura o merge" e voltou atrás no meio da revisão ("achado de qualquer gravidade
precisa fechar", commit `d4c98fe`), sem decisão do dono sobre o ponto. Agora a decisão é dele, e a classificação da
gravidade ganhou trava escrita (item 1 da Decisão).

## Decisão

1. **Nota não segura o merge.** Crítico e Aviso continuam obrigatórios: corrigidos (com teste, quando há código) ou
   refutados com `arquivo:linha`. A Nota vai para o corpo da PR, numa lista própria em linguagem de negócio, sem
   obrigação de corrigir. Corrigir uma Nota continua permitido quando é barato e não gera leitura nova desnecessária.
   O que segura a classificação: o pedido define Nota (não muda comportamento nem toca Lei ou item de "Regra
   afrouxada"; na dúvida, Aviso); a sessão não rebaixa Crítico ou Aviso e trata como Aviso a Nota que toca esses
   pontos; e o que já existia fora do pedido vira issue `divida`, qualquer que seja a gravidade.
2. **Teto de 3 leituras válidas por PR, no total**: a completa, as de correção e as de um recomeço por merge da
   `main`, rebase ou amend. A PR que substitui outra herda a conta dela. Leitura que não vale (diff vazio, resposta
   vazia, worktree mudada durante a leitura) não conta, mas fica registrada, e o Crítico ou Aviso dela continua
   obrigatório. Se a terceira trouxer Crítico ou Aviso, mesmo corrigido ou refutado, a sessão para de corrigir,
   lista o que restou em linguagem de negócio (com `arquivo:linha` e o que acontece na prática se ficar como está) e
   não liga o merge: ele fica com o dono, na tela do GitHub. Quarta leitura, só com ordem dele em chat.

Não muda: regra afrouxada é sempre Crítico e só fecha dos três jeitos da skill; a sessão não liga merge com Crítico
ou Aviso em aberto; a "Conferência" tem uma linha por leitura e nunca registra achado aberto como "sem achados"; a CI,
o check "scanner protegido", o label `dono-liberou`, os hooks e a lista de comandos negados não são tocados.

## O que foi afrouxado de propósito, e o que segura no lugar

- **Um detalhe menor apontado pela revisão pode entrar na `main` sem conserto.** No lugar: ele fica escrito na PR, em
  linguagem de negócio, onde o dono lê; problema de verdade (Crítico ou Aviso) continua travando o merge; o que toca
  regra de negócio, Lei ou trava não pode ser tratado como detalhe; e defeito antigo achado de passagem vira issue.
- **A revisão deixa de buscar "zero achados" para sempre.** Depois de 3 leituras ela para. No lugar: se a terceira
  ainda trouxer problema de verdade, a sessão não liga o merge e entrega ao dono a lista do que ficou e do que
  acontece na prática se entrar assim; ele decide se faz o merge ou manda corrigir. O risco é um problema que só a
  quarta leitura acharia: ele passa, como passaria se o dono mandasse parar à mão, que é o que acontecia.

## Consequência

- Uma PR de regra ou de risco custa no máximo 3 leituras de agente novo, em vez de 11 ou 14.
- Mais PRs podem terminar com o merge na mão do dono: as que chegam à terceira leitura com problema de verdade, e as
  que precisam de push depois dela (CI vermelha, migration a renomear porque outra entrou na `main`), porque o push
  anula a prova.
- O modelo de PR (`.github/`) não ganhou seção para a lista de Notas: ela vai no corpo, com o título que a skill dá.
- Substitui, no ADR-048, a exigência de fechar toda Nota antes do merge e a releitura sem limite.

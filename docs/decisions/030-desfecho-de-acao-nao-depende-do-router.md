# ADR-030 — Desfecho de ação no portal não depende do commit do Router do Next

**Data:** 28/07/2026 · **Status:** aceito · **Origem:** achado K2 do harness e2e
da Onda do Portal (P7a), investigado na bancada em ~120 rodadas instrumentadas.
**Versões medidas:** Next **16.2.10** · React **19.2.4** · Chromium do Playwright
(com e sem janela) · `next start` na porta 3100.

## Contexto

Desde o P4 (ADR-025) toda ação do portal termina em `redirect`: a frase do
desfecho vai para um cookie `httpOnly` de 15s (`src/lib/portal/flash.ts`) e a
MOLDURA (`RecadoDoPortal`, montado pelo layout) a repinta na tela de destino.
O desenho é bom — funciona com e sem JavaScript — mas ele depende de UMA coisa
acontecer no cliente quando há JavaScript: **o React comitar a árvore nova que
veio no payload da Server Action**.

O harness e2e do P7a mediu que o toast da recusa chegava ora em ~150 ms, ora em
~29 000 ms, sem meio-termo, e registrou a suspeita certa: o recado ficava
represado até um `setState` alheio forçar o render. A investigação do K2 foi
atrás da raiz e achou coisa pior do que "demora 30 s".

### O que foi medido

Sondas de `render`, `useLayoutEffect` (commit) e `useEffect` dentro do
`AvisoLegado`, mais a linha do tempo de rede:

- Nas rodadas lentas, a árvore nova **renderiza uma vez** (às vezes nem isso) e
  **nunca é comitada**. Não é o toast que atrasa — o `useLayoutEffect` do próprio
  componente também fica esperando. Por isso nada que mexa em QUANDO o toast
  dispara (microtask, `useLayoutEffect`, `requestAnimationFrame`) resolve.
- **O contador do D1 (`BotaoEntrar`) é o SOCORRO, não a causa.** O `setState` do
  tique de 30 s (`INTERVALO_DA_CONTAGEM_MS`) força o React a terminar o trabalho
  parado — daí o recado pintar cravado em ~29 000 ms. Com o intervalo posto em
  999 s na bancada, **5 de 6 rodadas ficaram SEM RECADO até o teto de 45 s**; sem
  o `BotaoEntrar` na página, 6 de 6 pintaram em ~130 ms.
- Nas telas **sem** contador (o briefing) não existe quem force: quando a corrida
  é perdida, o recado não chega nunca. Foi assim que o teste
  `e o recado SOBREVIVE ao redirect do gate` ficou vermelho (timeout de 20 s, com
  retry — duas falhas seguidas) numa passada do rito e verde na seguinte.
- A corrida acontece **também com janela** (1 em 8), então não é artefato do
  headless.

### Tabela da bancada (aula do aluno, 8 rodadas por variante, código real)

| variante | <1 s | 1–10 s | >10 s | perdido |
|---|---|---|---|---|
| como estava | 4 (~150 ms) | 0 | 4 (~29 000 ms) | 0 |
| resposta da action entregue **num pedaço só** (sem streaming) | 8 (~150 ms) | 0 | 0 | 0 |
| **mesma perturbação de tempo (+120 ms), mantendo o streaming** | 4 | 0 | 4 (~29 500 ms) | 0 |
| intervalo do D1 em 999 s (6 rodadas, sem o socorro) | 1 | 0 | 0 | **5** |

A terceira linha existe para matar o confundimento: **não é latência, é a entrega
em pedaços**. A corrida mora entre o parse do payload de Flight da action e o
agendamento do React.

### A corrida só aparece quando o redirect volta para a MESMA url

> Corrigido em 26/12/2026: ela aparece também quando o endereço muda, no `redirect` de uma ação do painel da professora e
> no clique de um link, em qualquer papel. Medição no segundo adendo. O que segue vale para as ações do portal medidas aqui.

Medição decisiva, 10 rodadas: a etapa 1 → 2 do briefing (caminho de SUCESSO, em
que `redirect` leva para `?etapa=2`, endereço DIFERENTE do atual) avançou
**10 de 10 em ~130 ms**, sem uma única perda. Os dois casos que travam —
confirmar presença numa aula e a RECUSA da etapa 1 — têm em comum devolver a
pessoa exatamente ao endereço em que ela já está.

Isso fecha três coisas que antes não se explicavam: por que o teste do fluxo do
briefing nunca piscou enquanto o teste da recusa piscava; por que o defeito é
invisível nas telas de sucesso; e por que recarregar `location.href` é o
conserto CERTO e não um paliativo — quando a corrida acontece, o endereço atual
já É o destino que o `redirect` queria.

### Hipóteses derrubadas por medição

Todas continuaram travando: tempestade de prefetch `?_rsc=` (bloqueá-la
**piorou**), `content-encoding: gzip`, `RedirectType.replace` no lugar do push,
as marcas `data-submitting`/`data-pending` do `ClickFeedback`, `<Suspense>` em
volta do `children` no layout do portal, e o relógio impuro (`Date.now()`) na
prop do D1.

### Por que o conserto na origem não entrou

Entregar a resposta da Server Action sem streaming foi a única intervenção que
zerou o defeito (8/8), mas **não existe botão para isso no app**: em
`next.config`, `experimental.serverActions` expõe apenas `bodySizeLimit` e
`allowedOrigins`; o proxy (`src/proxy.ts`) roda ANTES do handler e não alcança o
corpo da resposta; e a única forma real — um servidor Node próprio embrulhando o
handler do Next — vive FORA do `next start` que o rito e2e sobe, ou seja, seria
um conserto que a nossa própria bancada não exercita. Ficou registrado, não
aplicado.

## Decisão

1. **O desfecho deixa de ser refém do commit do Router.** Nasce
   `src/components/kit/ResgateDoEnvio.tsx`: dentro de um `<form action={…}>`, ele
   observa `useFormStatus().pending` e, se em `RESGATE_DO_ENVIO_MS` (3 s) a
   árvore nova não tiver sido comitada, faz `window.location.assign(location.href)`
   — recarga simples. O cookie de flash ainda está vivo (15 s) e o servidor
   entrega o desfecho no HTML novo, pelo mesmo caminho que já funciona sem
   JavaScript nenhum.
2. **Montado onde há ação de portal:** `BotaoDeAcao` (todas as ações do aluno) e
   os quatro formulários de briefing / re-briefing — estes últimos porque são
   telas SEM contador, onde o commit perdido não tem quem o force, e são
   exatamente as que derrubaram o e2e.
3. **O cookie de flash continua morrendo por expiração**, sem ninguém apagá-lo na
   leitura (regra do P4 mantida): é ela que faz a recarga funcionar.
4. **Rejeitado: reduzir o intervalo do `BotaoEntrar`.** Seria mascaramento — o
   commit continuaria perdido, o socorro continuaria acidental e as telas sem
   contador continuariam mudas. O que se entrega aqui é o desfecho, não a
   aparência dele.

### Resultado medido depois

| tela | <1 s | 1–10 s | >10 s | perdido |
|---|---|---|---|---|
| aula do aluno (16 rodadas) | 11 (~150 ms) | **5 (~3 350–3 850 ms)** | 0 | 0 |
| briefing, etapa 1 (10 rodadas) | 6 (~205 ms) | **4 (~3 840 ms)** | 0 | 0 |

Nenhum recado perdido, nenhum acima de 10 s.

## Consequência

- **Revisar quando subir Next ou React.** Se a corrida sumir upstream, o resgate
  vira código morto barato (um `setTimeout` que nunca dispara) e pode sair; se
  mudar de forma, a medição desta ADR é o roteiro para refazer o diagnóstico. O
  script de bancada usado aqui não foi versionado de propósito — o que fica é a
  receita: sondas de render/commit/effect no `AvisoLegado` e contagem de rodadas.
- **O e2e cobre.** O teste do recado no `onda-portal.spec.ts` passa a ter
  ORÇAMENTO DE TEMPO (antes só media e imprimia): o desfecho tem de chegar dentro
  da janela do resgate. Sem o `ResgateDoEnvio`, esse teto fica vermelho nas
  rodadas em que a corrida é perdida.
- **Dois preços aceitos e declarados** (também no cabeçalho do componente):
  1. ação que legitimamente demore mais de 3 s leva recarga no meio — o POST é
     abortado no cliente e a pessoa pode ficar sem a frase daquele ato (o que o
     banco já fez continua feito). Na bancada a action inteira mede ~90 ms, então
     a folga é de mais de uma ordem de grandeza;
  2. se a corrida algum dia pegar uma ação cujo destino é OUTRA tela (remarcar
     bem sucedido devolve ao `/portal`), a recarga deixa a pessoa na tela atual —
     com o recado certo e os dados novos, mas sem a mudança de endereço. Hoje
     isso é teórico: 10 de 10 rodadas com destino diferente passaram em ~130 ms,
     e a corrida só foi observada quando o destino é o endereço atual.
  A alternativa mais precisa (só recarregar depois que o `PerformanceObserver`
  confirmar que o POST da action terminou) foi considerada e adiada: mais código
  e mais modos de falha para cobrir um caso que a folga de 3 s já cobre.
- **Fora do portal:** admin e teacher usam o mesmo padrão de action + redirect e
  não foram instrumentados nesta rodada. Se o mesmo sintoma aparecer lá, o
  `ResgateDoEnvio` é reusável como está — é peça de kit.

## Adendo (26/12/2026) — a ficha do aluno no painel da professora

As ações da ficha (gerar plano, sugerir temas, usar sugestão e módulo recusado) terminam em `refresh()`, na mesma tela.
A corrida desta ADR também acontece ali. Medido na bancada, build de produção, Chromium sem janela, sem recado anterior
na tela:

| ficha, "Sugerir temas com IA" | até 1 s | sem recado, botão preso até 12 s |
|---|---|---|
| só `refresh()` (12 rodadas) | 8 | 4 |
| com `SoltarEnvio` (24 rodadas) | 24 (a mais lenta em 825 ms) | 0 |

- **Peça nova:** `src/components/kit/SoltarEnvio.tsx`. Enquanto o envio está em curso, ela pede um render a cada 400 ms, o
  que faz o React desenhar a tela que já chegou. No fim, solta o formulário que o `ClickFeedback` travou. O render é
  atendido pelo `ClickFeedback`, fora do formulário: no React 19.2.4 dos testes, um `setState` dentro dele zera o
  `pending` com a ação ainda correndo.
- **Por que não o `ResgateDoEnvio`:** a sugestão da IA passa de 3 s, e a recarga cortaria a ação no meio (preço 1 acima).
- **A decisão 4 continua:** o intervalo do `BotaoEntrar` não muda. Aqui o render é pedido só durante o envio, por
  quem enviou, e não depende de haver um contador na tela.
- As telas que usam o `ResgateDoEnvio` ficam como estão.

## Segundo adendo (26/12/2026) — a troca de endereço também perde a tela

Confirmar uma remarcação leva a professora de `/teacher/remarcar/…` para `/teacher?aba=aulas`: outro endereço. A corrida
acontece ali do mesmo jeito, e acontece no clique de um link, sem ação nenhuma. Medido na bancada, build de produção, um
clique por rodada, sem intermediário na rede:

| o que se clica | rodadas paradas antes | rodadas paradas depois |
|---|---|---|
| "Confirmar remarcação" (computador, celular e Chrome) | 24 de 40 | 0 de 64 |
| "remarcar", na aba Aulas | 17 de 91 | 0 de 70 |
| "Escolher outro horário" | 10 de 66 | 0 de 70 |
| "fechar", no painel de disponibilidade | 53 de 64 | 0 de 64 |
| semana anterior e próxima | 10 de 92 | 0 de 92 |
| abas do painel | 10 de 92 | 0 de 92 |
| "Abrir", em Seus alunos (computador e celular) | 0 de 77 | 0 de 77 |
| "Personalizar", na ficha (computador e celular) | 0 de 77 | 0 de 77 |
| voltar da ficha para Seus alunos | 0 de 32 | 0 de 32 |

Parada quer dizer: a resposta chegou inteira, e a tela não mudou até o fim da espera, que foi de 6 a 45 s.

- **O `SoltarEnvio` serve também à ação que termina em `redirect`.** O formulário de confirmar a remarcação o monta.
- **Peça nova:** `src/components/kit/SoltarNavegacao.tsx`, o mesmo pedido de render para um link, por `useLinkStatus`.
  As telas do painel da professora importam de lá o `Link`, já com ela dentro. O horário da lista, "Abrir",
  "Personalizar" e voltar não pararam nas medições, mas são o mesmo tipo de link.
- **O cinto de 12 s sai de cena enquanto o `SoltarEnvio` está no envio.** Com ele, a ação de 15 s soltava o botão aos 12 s
  e aceitava um segundo envio. Conexão que cai ou servidor que responde erro não prende ninguém: a tela de erro, com
  "Tentar de novo", aparece em até 1,4 s.
- **O painel do módulo espera a gravação.** Enquanto uma ação corre, o roteador não troca de tela: com a resposta segurada,
  quem fechava o painel ficava na ficha, e nenhum link dela respondia até a gravação terminar. O painel que pergunta antes
  de descartar (`confirmarDescarte`, só o do módulo) agora fica aberto: aceita, ele fecha sozinho; recusada, o texto está
  no campo. Passados 12 s sem resposta, ele deixa sair e carrega a página, como o `ResgateDoEnvio`. O voltar do navegador
  fecha o painel a qualquer momento, mas os links da ficha continuam esperando a gravação.
- **Fechar um painel e abrir o mesmo em seguida** parava por outro motivo. O clique que chega antes de a volta terminar pede
  o endereço em que a tela ainda está. O painel nem chega a sair, e continuava fechado, porque é ele que guarda isso
  (`PainelDeUrl`). Com a resposta em 600 ms e o clique 400 ms depois de fechar, "Personalizar" parou em 22 de 22 rodadas, no
  computador e no celular. Agora o "aberto" volta na mesma transição que troca a tela: o painel que sai não reaparece, e o
  que foi pedido de novo abre. Depois da mudança, 0 de 32. Vale também para os painéis da administração.
- **Seguem com a corrida** os formulários da professora que não montam a peça: cancelar aula parou em 4 de 6 rodadas, e
  criar janela semanal, em 7 de 10.
- **Fora do painel dela, os links não mudaram.** "Remarcar", no início do aluno, parou em 23 de 65 cliques, e o "fechar" de
  "Marcar encontro", na administração, em 6 de 30.

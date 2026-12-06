<!-- BEGIN:nextjs-agent-rules -->
# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` before writing any code. Heed deprecation notices.
<!-- END:nextjs-agent-rules -->

<!-- BEGIN:regras-da-casa -->
# Personal Teacher OS: Leis e regras da casa

Sistema de gestão de escola de inglês 1:1 (Next.js App Router + Supabase self-hosted). O produto, a stack e os
comandos estão no `CLAUDE.md`, que importa este arquivo; as decisões, em `docs/decisions/`.

## Leis (invioláveis)

Se a tarefa parecer exigir violar uma Lei: **pare e pergunte**. Nunca em silêncio, nem "só desta vez". Cada Lei diz
quem a trava. Os números são os originais (o código os cita): 5, 10 e 11 viraram decisões de Stack, no
`CLAUDE.md`.

- **Lei 1. Fuso.** Recorrência é hora local + zona IANA (`weekday + local_time + iana_tz`); instância é `timestamptz` em UTC, com o offset calculado para aquele dia (`(date + local_time) AT TIME ZONE iana_tz`; no TS, Luxon) e `local_time_snapshot`. Proibido: offset fixo, `rrule.js` atravessando DST, `timestamp without time zone` para instante, conta manual de horas entre fusos, servidor, container ou CI sem `TZ=UTC`. *Trava:* triggers `*_valid_tz`, lint `ptos/no-client-timezone` (só código de navegador) e `ptos/no-fixed-offset` (os padrões conhecidos de fuso fixo, no app, no worker, nos scripts e no MCP; o resto, o SQL das migrations e os testes, só a revisão), `TZ=UTC` na CI e no `Dockerfile` (`tests/dockerfile-tz.test.ts`); sem trava automática ainda: uma `TZ` própria na hospedagem, que ganha do `Dockerfile`, e o worker e os scripts rodados fora do container.
- **Lei 2. Ledgers de crédito (reposição e mentoria).** Append-only, dupla entrada (`delta` ±N, nunca 0); saldo sempre derivado por função, que ignora crédito expirado, e conferido no banco **sob trava nomeada do contrato** (`pg_advisory_xact_lock`, ADR-009): estar "dentro da transação" não basta. Crédito de mentoria se acumula por cálculo a partir de `course_start_date`, nunca por job; o ledger dela só registra gasto, estorno e ajuste manual. Proibido: `UPDATE`/`DELETE`, coluna de saldo, saldo conferido no app. *Trava:* triggers `*_append_only`, `CHECK (delta <> 0)`, as funções de gasto e `INSERT` revogado nos dois ledgers, que só as funções oficiais escrevem (`tests/reposicao-sem-insert-direto.test.ts` e o caso 23 de `tests/nucleo45-refund.test.ts`).
- **Lei 3. Regra de negócio vive no Postgres** (constraint, função, trigger): saldo nunca negativo, aviso mínimo do contrato para remarcar aula e de 24 h para a aluna cancelar reserva de mentoria; cancelar aula exige aviso antes do início e não gera crédito quando parte do aluno (ADR-018); conflito de agenda por índice único parcial e constraint de exclusão, alçada mensal, capacidade da mentoria por `CHECK` + lock na reserva. Mutação crítica (remarcar, gastar crédito, reservar mentoria, gerar extrato) só por RPC; o app antecipa o erro na tela, nunca reimplementa a regra em TS. *Trava:* as próprias constraints e funções, com teste no banco; regra repetida em TS, só a revisão.
- **Lei 4. RLS em toda tabela, negar por padrão.** Papel lido de `auth.jwt() -> 'app_metadata' ->> 'role'`, nunca de `user_metadata`; `service_role` só no servidor, jamais em código de navegador ou `NEXT_PUBLIC_*`. *Trava:* `tests/rls-toda-tabela.test.ts` (toda tabela da API com RLS ligado), `tests/rls.test.ts`, `tests/acl-higiene.test.ts` e `server-only` no cliente da chave; a policy de tabela nova, só a revisão.
- **Lei 6. Webhook idempotente** (Asaas, Autentique, Hotmart, Meta e Resend; a rota da Evolution, até a retirada): payload cru em `jsonb` na `webhook_inbox` (recibo da Meta reduzido, ADR-038), uma linha por evento, resposta 200 rápida. *Trava:* `UNIQUE (source, event_id)`; a rapidez, sem trava automática.
- **Lei 7. Migration aplicada em ambiente compartilhado não se edita**: mudança é migration nova, com timestamp posterior ao último, e função nova revoga `EXECUTE` nominalmente (`tests/acl-higiene.test.ts`). *Trava da edição:* a CI barra a PR que altera, renomeia ou apaga migration que já está na `main`, ou traz uma fora do formato `AAAAMMDDHHMMSS_nome.sql`, com timestamp igual ou anterior ao último, ou mais de 7 dias à frente (`.github/scripts/migrations-imutaveis.mjs`); a PR que mexe nessa checagem, só a revisão.
- **Lei 8. Mutação crítica registra em `audit_log`** (ator, ação, entidade, diff, instante). *Trava:* trigger `audit_row_change` nas tabelas críticas; tabela nova, sem trava automática.
- **Lei 9. Dinheiro em centavos**: `int`, sufixo `_cents`, nunca float. *Trava:* o tipo das colunas; a conversão nos formulários é feita à mão em cada um, sem trava automática.

## Régua de legibilidade (do dono, 26/07 — "informação importante estava apagada")

Classifique todo texto por PAPEL antes de estilizar:
- **DADO** (responde à pergunta da tela: número, valor, saldo, vagas, estado,
  horário, nome): NUNCA `text-xs`, `text-ink-400`, `font-light/extralight`.
  Piso `text-sm font-medium text-ink-900` (ou cor semântica); número-destaque
  de cartão ≥ `font-semibold` + `tabular-nums`. "X de Y" (ocupação, saldo,
  capacidade) é DADO — inclusive quando X=0; zero é informação urgente.
- **RÓTULO** (nomeia o dado): piso `text-sm text-ink-600`; caixa alta
  espaçada de 11px não pode ser o único nome de um dado crítico.
- **APOIO** (hint, legenda, timestamp): aí sim `text-xs`/`ink-400` — mas se
  apagar a linha tira decisão do usuário, não era apoio.
- **AÇÃO parece ação**: botão do kit, alvo ≥ 24px, texto ≥ `text-sm`. Link de
  texto puro como ação é proibido em tela nova.
- Exceção: número decorativo (página de erro, login) pode ser display fino.
Contraste AA passar NÃO basta — o defeito aqui é de hierarquia, não de cor.

## Normas de revisão
- Quem revisa reporta tudo o que encontrar e ataca a ABORDAGEM além dos defeitos; caso concreto > opinião.
- Telas novas (Onda 1+): proibido `<details data-popup>`, `?msg=`+nonce,
  cor fora dos tokens `--ac*`/neutros, query inline em página (usar
  `src/data/`), formatação de data crua em componente cliente.
<!-- END:regras-da-casa -->

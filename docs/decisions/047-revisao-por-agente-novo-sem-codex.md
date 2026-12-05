# ADR-047 — Sem a assinatura do Codex, a revisão de risco passa a ser de um agente novo

**Data:** 04/12/2026 · **Status:** aceita com o merge desta PR, feito pelo dono (decisão dele em chat, em 04/12/2026, num cartão de escolha da thread do login novo); a volta do Codex como revisor padrão, o merge de regra reservado ao dono, a releitura do diff inteiro a cada push, as formas de fechar achado e a linha da prova foram substituídos pelo ADR-048 (04/12/2026)

## Contexto

A regra `.claude/rules/mudanca-de-risco.md` (ADR-043) pede uma revisão do Codex
antes do merge de toda mudança em dinheiro, ledger, fuso, RLS, migration, envio,
caminho protegido ou no que decide o veredito da CI. O motivo é ter outro
fornecedor, com pontos cegos diferentes de quem escreveu. Para caminho protegido
e para o que decide a CI, a regra dizia que não havia substituto, nem a pedido em
chat.

Em 04/12/2026 o dono cancelou a assinatura do Codex. A PR do login novo da PTA
(#220) tira casos de teste do login antigo e por isso caía no "sem substituto":
ficaria parada para sempre, como toda PR futura do mesmo tipo.

## Decisão

Enquanto não houver Codex, a revisão é de um **agente novo**: aberto pela sessão,
sem o contexto de quem escreveu, só lendo. Ele recebe o mesmo pedido e o mesmo
foco da casa que o Codex receberia, e o diff inteiro, nunca a conclusão da
sessão. Todo o resto da regra continua: conferir cada achado, corrigir ou refutar
com `arquivo:linha`, não ligar merge com achado em aberto, nova leitura depois de
cada push, e a prova na seção "Conferência", agora com a linha "Codex indisponível
(ADR-047); revisão por agente novo".

Mudança na própria regra, nas Leis ou em outro arquivo de `.claude/rules/` não é
ligada pela sessão, mesmo com a revisão limpa: o merge é do dono.

## Consequência

- Perde-se o "outro fornecedor": o agente novo é do mesmo modelo de quem escreve.
  O que sobra é a independência de contexto. É um afrouxamento consciente da
  régua, aceito pelo dono para o fluxo não parar.
- O label `dono-liberou` e o check "scanner protegido" não mudam.
- Se o Codex voltar, ele volta a ser o revisor padrão e a linha do ADR-047 na
  regra deixa de valer (uma PR que a tire).

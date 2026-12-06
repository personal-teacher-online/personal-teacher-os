# ADR-052 — Nenhuma decisão do dono espera advogado

**Data:** 06/12/2026 · **Status:** aceita com o merge desta PR (decisão do dono em chat, em 06/12/2026: nenhuma
decisão dele espera advogado, e o que fala disso sai das regras e das leis).

## Contexto

Em 16/11/2026 o dono informou que não existe advogado no projeto, e que isso vale para qualquer situação em que um
agente pense em recomendar um. O ADR-044 registrou isso só para a expiração dos
créditos de mentoria e deixou de pé, por escrito, as outras exigências: o "insumo jurídico" do ADR-018 (cláusulas do
contrato de aula particular redigidas por advogado) e as que moram em planos e blueprints.

Na revisão do ADR-051, a exigência do ADR-018 voltou como pendência da cláusula de prazo de reposição. O dono
respondeu com a regra geral.

`CLAUDE.md`, `AGENTS.md`, `.claude/rules/`, `docs/agents/` e as skills do repositório já não citavam advogado
(conferido nesta PR). Sobravam os dois ADRs.

## Decisão

1. **Nenhuma decisão do dono espera advogado.** Cláusula de contrato, prazo, política de crédito e qualquer outro
   ponto com peso jurídico são decisão dele.
2. **Texto de regra não manda validar com advogado.** Sai o "insumo jurídico" do ADR-018. No ADR-044, deixam de
   valer o item 2 da Decisão e o último ponto da Consequência, que mantinham as outras exigências.
3. **Agente não recomenda nem adia decisão para consulta jurídica.** Ponto com peso jurídico vai ao dono com o
   efeito prático de cada opção e uma recomendação.

## O que foi afrouxado de propósito, e o que segura no lugar

- **Deixa de existir a exigência escrita de validação jurídica** das cláusulas do contrato de aula particular.
  Decisão do dono em chat, em 06/12/2026. No lugar: a decisão é dele, registrada em ADR, com o efeito prático dito
  antes de ele decidir.

## Consequência

- O risco jurídico de cada cláusula continua existindo. O que muda é quem o avalia: o dono, sem parecer de fora.
- Comentários de migrations já aplicadas que citam advogado (`20260711000400_mentorship.sql`,
  `20260726000100_fundacoes_de_dados.sql`, `20260726000300_correcoes_retroativa_2.sql`) ficam como estão: migration
  aplicada não se edita (Lei 7). Onde disserem isso, vale este ADR.
- Plano, blueprint ou issue que ainda trouxer a exigência: vale este ADR, e quem reescrever o documento tira a
  linha. O mapa do convite (#169) já diz que as cláusulas são decisão do dono.
- A consulta contábil citada no ADR-044 não é assunto deste ADR.

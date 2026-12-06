# ADR-052 — Nenhuma decisão do dono espera advogado, contador ou outro profissional de fora

**Data:** 06/12/2026 · **Status:** aceita com o merge desta PR. Decisões do dono em chat, em 06/12/2026, com as
frases dele no item 7 das respostas em chat da seção 6 de `docs/goals/respostas-dona-2026-12-05.md` (repositório
privado, commit `abbc050`): primeiro o advogado, depois o contador, e por fim, perguntado sobre o especialista em
LGPD, a regra geral para qualquer profissional de fora.

## Contexto

Em 16/11/2026 o dono informou que não existe advogado no projeto e que isso serve para qualquer outra situação em
que um agente pense em recomendar um (frase dele no mesmo item 7). O mapa do convite (issue #169) já registra as
cláusulas do contrato como "decisão do dono, sem advogado". O ADR-044, porém, aplicou isso só à expiração dos
créditos de mentoria e deixou de pé, por escrito, as outras exigências.

Na revisão do ADR-051, a exigência do ADR-018 (cláusulas do contrato de aula particular redigidas por advogado)
voltou como pendência. O dono respondeu com a regra geral.

`CLAUDE.md`, `AGENTS.md`, `.claude/rules/`, `docs/agents/` e as skills do repositório não citam advogado, contador nem
outro profissional de fora (conferido nesta PR). Sobravam os dois ADRs públicos e documentos do repositório privado.

## Decisão

1. **Nenhuma decisão do dono espera advogado, contador ou outro profissional de fora** (especialista em LGPD,
   consultor e afins). Cláusula de contrato, prazo, política de crédito, relação com a professora, a estrutura da
   empresa que define o enquadramento fiscal (o anexo do Simples segue a conta da lei), tratamento de dados e
   qualquer outro ponto com peso jurídico, trabalhista, fiscal ou de privacidade são decisão dele.
2. **Deixam de valer estas exigências**, e só nova decisão do dono, em ADR, as traz de volta:
   - **cláusulas do contrato de aula particular redigidas ou revisadas por advogado** antes do convite dos alunos
     (ADR-018; no privado, o plano integrado e o plano de clonagem de UX);
   - **expiração dos créditos de mentoria validada por advogado** (já dispensada pelo ADR-044; no privado, o doc 04
     e o goal da fase 1);
   - **consulta com advogado trabalhista e contador antes de ligar a auditoria de horas da professora** (no privado,
     o doc 01);
   - **enquadramento fiscal decidido com contador** (no privado, o doc 04);
   - **consulta a DPO ou advogado para dados de menores ou escala grande** (no privado, o doc 02);
   - **redação de guarda e de anonimização de dados feita por advogado** (no privado, o plano integrado e o
     documento de decisões dos motores).
3. **No ADR-044, deixam de valer o item 2 da Decisão e o último ponto da Consequência**, que mantinham as outras
   consultas, a contábil inclusive.
4. **Agente não recomenda nem adia decisão para consulta a profissional de fora.** Ponto com peso jurídico, fiscal,
   trabalhista ou de privacidade vai ao dono com o efeito prático de cada opção e uma recomendação. Se o dono pedir
   para ver essa opção, o agente a apresenta.
5. **Gatilho para dados de criança.** O cadastro já aceita aluna criança. Antes da primeira ficha de criança real, a
   sessão que estiver preparando o convite ou o cadastro leva ao dono o efeito prático do que a LGPD pede para dados
   de criança (consentimento do responsável) e a recomendação dela. É regra de trabalho, sem trava automática.

## O que foi afrouxado de propósito, e o que segura no lugar

Decisões do dono em chat, em 06/12/2026 (ver Status). Deixam de existir as seis exigências do item 2 da Decisão. No
lugar de todas: a decisão é do dono, registrada em ADR ou no documento da área, e o agente mostra a ele o efeito
prático de cada opção antes. Para dados de criança, há também o gatilho do item 5. A descrição de cada risco fica no
documento privado de origem e no item 7 do registro, não aqui.

## Consequência

- Os riscos que os documentos de pesquisa descrevem continuam existindo. O que muda é quem os avalia: o dono, sem
  parecer de fora.
- Comentários de migrations já aplicadas que citam advogado (`20260711000400_mentorship.sql`,
  `20260726000100_fundacoes_de_dados.sql`, `20260726000300_correcoes_retroativa_2.sql`) ficam como estão: migration
  aplicada não se edita (Lei 7). Onde disserem isso, vale este ADR.
- Os documentos do repositório privado não foram editados nesta PR. Onde disserem o contrário, vale este ADR, e quem
  reescrever um deles tira a linha. Relatórios, diários e planos antigos que só registram a pendência como fato de
  época (os dois relatórios de QA do e2e de julho, o diário de sessões, o relatório das fases F0 a F11, o plano de
  22/07) ficam como estão.

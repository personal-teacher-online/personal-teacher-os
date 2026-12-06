# ADR-052 — Nenhuma decisão do dono espera advogado, contador ou outro profissional de fora

**Data:** 06/12/2026 · **Status:** aceita com o merge desta PR. Decisões do dono em chat, em 06/12/2026, registradas
no item 7 das respostas em chat da seção 6 de `docs/goals/respostas-dona-2026-12-05.md` (repositório privado):
"Nenhuma decisao minha espsera advogado. Remova tudo das regras e leis que falam sobre advogado"; depois, que a
consulta a contador também sai; e, perguntado sobre a consulta a especialista em LGPD, que a regra vale para
qualquer profissional de fora.

## Contexto

Em 16/11/2026 o dono informou que não existe advogado no projeto, e que isso vale para qualquer situação em que um
agente pense em recomendar um. O mapa do convite (issue #169) já registra as cláusulas do contrato como "decisão do
dono, sem advogado". O ADR-044, porém, aplicou isso só à expiração dos créditos de mentoria e deixou de pé, por
escrito, as outras exigências.

Na revisão do ADR-051, a exigência do ADR-018 (cláusulas do contrato de aula particular redigidas por advogado)
voltou como pendência. O dono respondeu com a regra geral.

`CLAUDE.md`, `AGENTS.md`, `.claude/rules/`, `docs/agents/` e as skills do repositório não citam advogado, contador nem
outro profissional de fora (conferido nesta PR). Sobravam os dois ADRs públicos e os documentos do repositório
privado listados abaixo.

## Decisão

1. **Nenhuma decisão do dono espera advogado, contador ou outro profissional de fora** (especialista em LGPD,
   consultor e afins). Cláusula de contrato, prazo, política de crédito, relação com a professora, enquadramento
   fiscal, tratamento de dados e qualquer outro ponto com peso jurídico, trabalhista, fiscal ou de privacidade são
   decisão dele.
2. **Deixam de valer estas exigências**, que nenhum documento pode reabrir:
   - **cláusulas do contrato de aula particular redigidas por advogado** (ADR-018, "insumo jurídico"; o portão
     "cláusulas com advogado" antes do convite dos alunos, no plano integrado; o aceite da política de cancelamento
     como "insumo do advogado", no plano de clonagem de UX);
   - **expiração dos créditos de mentoria validada por advogado** (já dispensada pelo ADR-044; sai também a frase
     "validar a política de expiração com advogado" do blueprint da mentoria);
   - **consulta com advogado trabalhista e contador antes de ligar a auditoria de horas da professora** (doc 01 do
     repositório privado, o modelo operacional);
   - **enquadramento fiscal decidido por contador** (doc 04, mentoria e Hotmart);
   - **consulta a especialista em LGPD ou advogado para dados de menores ou escala grande** (doc 02, o blueprint
     de engenharia);
   - **redação de retenção de dados e de anonimização "pelo advogado"** (plano integrado e decisões dos motores).
3. **No ADR-044, deixam de valer o item 2 da Decisão e o último ponto da Consequência**, que mantinham as outras
   consultas, a contábil inclusive.
4. **Agente não recomenda nem adia decisão para consulta a profissional de fora.** Ponto com peso jurídico, fiscal,
   trabalhista ou de privacidade vai ao dono com o efeito prático de cada opção e uma recomendação.

## O que foi afrouxado de propósito, e o que segura no lugar

Decisões do dono em chat, em 06/12/2026 (ver Status). Cada exigência abaixo deixa de existir; no lugar de todas, a
decisão é do dono, registrada em ADR ou no documento da área, com o efeito prático dito antes de ele decidir.

- **Cláusulas do contrato sem revisão de advogado antes do convite dos alunos reais.** O risco de uma cláusula ser
  considerada abusiva continua; quem o avalia é o dono.
- **Auditoria de horas da professora sem consulta trabalhista e contábil antes de ser ligada.** O doc 01 aponta o
  risco: controlar horário e obrigações da professora pode reforçar vínculo de emprego. Continua sendo um risco; a
  decisão de ligar a auditoria é do dono.
- **Enquadramento fiscal sem contador.** A diferença de alíquota que o doc 04 aponta (cerca de 6% contra 15,5% a
  30,5%) continua existindo; quem decide é o dono.
- **Dados de menores e escala grande sem especialista em LGPD.** Hoje não há aluna menor no app; se houver, a decisão
  é do dono.
- **Texto de retenção e de anonimização sem redação de advogado.** A regra de guarda já decidida (dados fiscais por 5
  anos da última cobrança) continua; o texto é do dono.

## Consequência

- Os riscos que os documentos de pesquisa descrevem continuam existindo. O que muda é quem os avalia: o dono, sem
  parecer de fora, e o agente que esbarrar num deles mostra o efeito prático antes da decisão.
- Comentários de migrations já aplicadas que citam advogado (`20260711000400_mentorship.sql`,
  `20260726000100_fundacoes_de_dados.sql`, `20260726000300_correcoes_retroativa_2.sql`) ficam como estão: migration
  aplicada não se edita (Lei 7). Onde disserem isso, vale este ADR.
- Os documentos do repositório privado citados no item 2 não foram editados nesta PR. Onde disserem o contrário,
  vale este ADR, e quem reescrever um deles tira a linha. Planos e diários antigos que só registram a pendência como
  fato de época (diário de sessões, relatório das fases F0 a F11, plano de 22/07) ficam como estão.

# ADR-053 — O motivo de um lançamento de crédito de reposição fica só com a equipe

**Data:** 26/12/2026 · **Status:** aceita com o merge desta PR (decisão do dono em conversa, em 26/12/2026).
Substitui a M3-6 do plano integrado v2 (18/07/2026) na parte do motivo do lançamento; o extrato de créditos no
portal, que é o resto dela, continua. Migration `20261218000200_reposicao_extrato_privado.sql`.

## Contexto

Cada linha do ledger de reposição pode ter uma observação interna (`makeup_ledger.note`): o motivo que a equipe
escreve num ajuste ou numa extensão de validade, ou a frase que o próprio sistema grava numa pausa, renovação ou
encerramento de contrato. É texto de trabalho, para a equipe saber meses depois por que o saldo mudou.

## Decisão

1. **O motivo é lido só pela equipe.** A administração o vê no extrato da ficha do aluno, pela função
   `admin_makeup_statement`. A leitura direta da tabela pela API não traz a coluna.
2. **A aluna vê a data e a aula de origem de cada crédito**, com a duração e a validade, sem o motivo.
3. **A exportação dos dados da aluna** leva todos os movimentos de crédito, sem o motivo, e diz no próprio arquivo
   quantos têm observação interna e que o texto não faz parte dele.

Leitura desta PR, que o dono não decidiu em separado: a regra vale também para a frase gravada pelo sistema; equipe,
aqui, é a administração (a professora não tem tela de créditos); e o aviso no arquivo da exportação.

## Consequência

- O que a aluna precisa saber sobre um crédito vai na tela dela ou numa mensagem da escola. Escrever no motivo não a
  avisa de nada.
- O comentário da coluna no banco aponta para este ADR. O da migration `20260718000300`, já aplicada, cita a M3-6 e
  não se edita (Lei 7): vale o que está aqui.
- `student_credit_statement` mantém a coluna `note` na assinatura, sempre nula.

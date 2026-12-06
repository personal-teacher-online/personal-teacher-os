# Personal Teacher OS

Vocabulário da escola de inglês 1:1 que este sistema opera. Vale para texto novo de tela, erro, teste, issue e PR:
um conceito, um nome. Os termos de reposição seguem o ADR-051, que o app ainda não implementa.

## Linguagem

### Aulas particulares: desmarcar e repor

**Aula desmarcada**:
Aula particular que a aluna tira da agenda com o aviso mínimo do contrato e dentro da alçada do mês.
_Evitar_: falta, aula perdida

**Cancelamento**:
Aula que sai da agenda fora da regra de remarcação. Pedido pela aluna, não é reposta; feito pela escola, abre uma
reposição.
_Evitar_: aula desmarcada, falta

**Falta**:
Aula a que a aluna não veio sem ter desmarcado nem cancelado a tempo. Conta como dada e não é reposta.
_Evitar_: aula perdida, ausência

**Remarcação**:
A troca de uma aula desmarcada por outra em novo horário, escolhido na hora ou depois. Cada remarcação gasta uma
unidade da alçada mensal.
_Evitar_: reagendamento, troca de horário

**Alçada mensal**:
Quantas remarcações o contrato permite por mês, contadas pelo mês da aula desmarcada.
_Evitar_: franquia, limite de remarcações

**Reposição**:
Aula que substitui uma aula desmarcada pela aluna ou cancelada pela escola.
_Evitar_: aula extra, compensação

**Reposição em aberto**:
Reposição devida que ainda não aconteceu, tenha ou não data marcada.
_Evitar_: reposição pendente, crédito parado

**Crédito de reposição**:
O registro, no ledger do contrato, de uma reposição em aberto que ainda não tem data marcada.
_Evitar_: saldo de aulas, bônus

**Prazo de reposição**:
O último dia em que a reposição pode acontecer: o fim do mês seguinte ao da aula original, nunca depois do fim
previsto do contrato.
_Evitar_: validade do crédito, vencimento em dias

**Cortesia**:
Exceção que só a dona concede, com motivo, fora da alçada ou do prazo.
_Evitar_: abono, exceção manual

### Contrato

**Fim previsto**:
O último dia do contrato de aula particular, informado pela dona ao criar o contrato e ao renovar.
_Evitar_: data de encerramento, vencimento do contrato

**Encerramento**:
O dia em que o contrato de fato acabou, registrado quando a dona o encerra ou renova.
_Evitar_: fim previsto, cancelamento do contrato

# Personal Teacher OS

Vocabulário da escola de inglês 1:1 que este sistema opera. Vale para texto novo de tela, erro, teste, issue e PR:
um conceito, um nome.

Os termos marcados com **(ADR-051, ainda não vale no app)** nomeiam a regra de reposição já decidida e ainda não
implementada: servem para planejar e para escrever a implementação, e não entram em tela nem em mensagem antes dela.

## Linguagem

### Aulas particulares: remarcar, cancelar e repor

**Remarcação**:
A mudança de uma aula para outro horário. Pedida pela aluna com o aviso mínimo do contrato, gasta uma unidade da
alçada mensal ou, com a alçada esgotada, um crédito de reposição; pedida pela escola ou dada como cortesia, não
gasta nada.
_Evitar_: reagendamento, troca de horário

**Alçada mensal**:
Quantas remarcações o contrato permite por mês, contadas pelo mês da aula remarcada.
_Evitar_: franquia, limite de remarcações

**Cancelamento**:
Aula que sai da agenda sem ser remarcada. Pedido pela aluna, não é reposta; feito pela escola, gera um crédito de
reposição.
_Evitar_: desmarcação, falta

**Falta**:
Aula a que a aluna não veio sem ter remarcado nem cancelado a tempo. Conta como dada e não é reposta.
_Evitar_: aula perdida, ausência

**Reposição**:
Aula no lugar de outra cancelada pela escola, marcada depois pelo crédito de reposição. Com o ADR-051 (ainda não
vale no app), também a aula no lugar de uma aula desmarcada, marcada no mesmo ato ou depois.
_Evitar_: aula extra, compensação

**Crédito de reposição**:
O registro, no ledger do contrato, de uma reposição que a aluna ainda pode marcar.
_Evitar_: saldo de aulas, bônus

**Cortesia**:
Exceção que só a dona concede, com motivo, sem gastar alçada nem crédito de reposição. Com o ADR-051 (ainda não
vale no app), também a exceção ao prazo de reposição.
_Evitar_: abono, exceção manual

**Aula desmarcada** (ADR-051, ainda não vale no app):
Aula particular que a aluna tira da agenda com o aviso mínimo do contrato e dentro da alçada do mês, para repor na
hora ou depois.
_Evitar_: falta, aula perdida

**Reposição em aberto** (ADR-051, ainda não vale no app):
Reposição devida que ainda não aconteceu, tenha ou não data marcada.
_Evitar_: reposição pendente, crédito parado

**Prazo de reposição** (ADR-051, ainda não vale no app):
O último dia em que a reposição pode acontecer: o fim do mês seguinte ao da aula original, nunca depois do fim
previsto do contrato.
_Evitar_: validade do crédito, vencimento em dias

### Contrato

**Encerramento**:
O dia em que o contrato de fato acabou, registrado quando a dona o encerra ou renova.
_Evitar_: fim previsto, cancelamento do contrato

**Fim previsto** (ADR-051, ainda não vale no app):
O último dia do contrato de aula particular, informado pela dona ao criar o contrato e ao renovar.
_Evitar_: data de encerramento, vencimento do contrato

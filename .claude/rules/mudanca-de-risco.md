# Mudança de risco e caminho protegido

Esta regra carrega em toda sessão, de propósito: risco de dinheiro, ledger, fuso, RLS e envio não se enumera
por pasta.

**Quando vale.** Antes do merge de qualquer mudança que: (a) mexa em dinheiro, ledger, fuso, RLS, migration ou
envio, tenha ou não o label `risco:*`, em qualquer pasta; (b) toque caminho protegido (lista no `CLAUDE.md`,
que inclui `docs/ops/runbook-vps.md` no repositório privado); ou (c) toque o que decide o veredito da CI:
scripts de teste e de lint no `package.json`, `package-lock.json`, `vitest*.config.ts`, `eslint.config.mjs`,
`tools/eslint/**`, `tsconfig*.json`, o apoio da suíte (`tests/helpers/**`, `tests/fixtures/**` e todo `.ts` de
`tests/` que não é `*.test.ts`), e também teste removido, pulado (`skip`, `only`, `todo`) ou tirado do padrão
`tests/**/*.test.ts`. Outro arquivo que passe a decidir a CI entra nesta lista.

**O que se faz.** O diff inteiro da branch (`origin/main...HEAD`) passa por uma revisão do Codex (sem ele, por
agente novo: ver "Sem o Codex" abaixo): outro
fornecedor, pontos cegos diferentes de quem escreveu.

- **Como rodar.** Quando é a sessão a pedir: `git fetch origin`, árvore limpa, e o `codex` CLI lendo do stdin
  um arquivo com o pedido seguido do `git diff origin/main...HEAD`
  (`codex exec -s read-only -o <saída> - < <entrada>`, em segundo plano se o diff for grande): com o
  `-s read-only` o Codex só lê. `<entrada>` e `<saída>` ficam fora da worktree (pasta temporária da sessão). Conferir a árvore limpa de novo depois (`git status --short` vazio): se algo
  mudou durante a revisão, ela não vale. Quando é o dono a pedir pelo plugin
  (`/codex:adversarial-review --base origin/main --wait <foco>`), a sessão entrega a ele o texto do foco
  abaixo para colar no comando; o pedido, a prova e o resto desta regra valem igual. O agente
  `codex:codex-rescue` não serve de revisor: escreve na árvore por padrão e devolve vazio quando falha.
- **O pedido** diz o objetivo da mudança em uma frase e **nunca declara algo como autorizado** ("o dono pediu,
  não reporte"): quem filtra não pode ser a sessão que quer o merge. Leva o foco da casa: as Leis do
  `CLAUDE.md` uma a uma (fuso e DST; ledger e saldo; regra de negócio fora do banco; RLS e permissão; migration
  editada, destrutiva ou fora de ordem; webhook não idempotente e envio em dobro; mutação sem `audit_log`;
  dinheiro fora de centavos), texto em inglês ou erro cru na tela e, em caminho protegido ou no que decide o
  veredito da CI, **regra afrouxada**: permissão de agente ampliada (`allow` novo, `ask` ou `deny` removido),
  lei, trava ou regra removida ou amolecida, CI enfraquecida (job ou passo removido, `continue-on-error`, teste
  pulado, `if` que desvia), mudança em como o `ci.yml` chama o scanner, hook desligado, scanner com regra a
  menos ou exceção nova, script de teste ou de lint que roda menos, `TZ=UTC` tirado da CI ou do container,
  usuário não-root ou cabeçalho de segurança removido. Achado de regra afrouxada é sempre Crítico. Pedir que
  reporte tudo, por gravidade, com `arquivo:linha`, cenário e correção.
- **Depois da resposta.** Conferir cada achado contra o código. Crítico ou Aviso: corrigido (com teste, quando
  há código) ou refutado com o `arquivo:linha` que prova; o que existe mas está fora do pedido vira issue
  `divida`, citada na PR. Não se liga merge com achado em aberto. Correção feita: o Codex relê o diff novo.
- **A prova, na seção "Conferência" da PR:** o motor que rodou, o arquivo da sessão (`~/.codex/sessions/...`;
  pelo plugin, que não grava esse arquivo, o ID do job, que o `/codex:status` lista, e o log dele, que o `/codex:status <id>` mostra),
  o head revisado (`git rev-parse HEAD`) e a contagem (N achados, M corrigidos, K refutados). Linha sem isso
  vale como "não rodou". Diff vazio ou saída vazia não é veredito. Push depois da revisão: a linha deixa de
  valer até o Codex ler o diff novo.
- **Sem o Codex (ADR-047).** O dono cancelou a assinatura do Codex em 04/12/2026. Enquanto ele não voltar, a
  revisão de toda mudança desta regra, inclusive em caminho protegido e no que decide o veredito da CI, é de
  um **agente novo**: aberto pela sessão com a ferramenta de agentes, sem o contexto de quem escreveu, só
  lendo (não edita a árvore). Ele recebe o mesmo pedido descrito acima, com o mesmo foco da casa, e o diff
  inteiro; nunca a conclusão da sessão nem um "o dono já aprovou". O resto da regra vale igual: conferir cada
  achado, corrigir ou refutar com `arquivo:linha`, não ligar merge com achado em aberto, e um agente novo relê
  o diff depois de cada push. A linha da "Conferência" diz "Codex indisponível (ADR-047); revisão por agente
  novo", com o head revisado, o pedido usado e a contagem (N achados, M corrigidos, K refutados), nunca
  "Revisão do Codex". "Não rodou" nunca se registra como "sem achados". **Mudança desta regra, das Leis ou de
  outro arquivo de `.claude/rules/`** não é ligada pela sessão mesmo com a revisão limpa: o merge é do dono,
  na interface do GitHub. Se o Codex voltar, volta a ser o revisor padrão e esta linha deixa de valer.

**Mudou regra ou estrutura.** Mudança em regra, permissão, hook ou passo da CI entra no corpo da PR numa linha
em linguagem de negócio, que é o que o dono lê. Desde o ADR-046 quem liga o merge é a sessão, depois da
conferência; o dono não o autoriza mais em chat, salvo em PR com comentário ou review dele.

**Só com o dono.** Scanner (`scripts/vazamento*`), `.githooks/`, `.claude/rules/dados-de-teste.md` e a
configuração do gitleaks só mudam com o label `dono-liberou`, posto pelo dono na interface do GitHub; a sessão
nunca põe o label. O check "scanner protegido" barra a PR sem ele, mas só olha esses arquivos: a PR que muda
como o `ci.yml` chama o scanner passa por ele, e quem a segura é a revisão do Codex acima.

**Migration.** Aplicada em ambiente compartilhado não se edita (Lei 7): mudança é migration nova, com timestamp
posterior ao último. Função nova revoga `EXECUTE` nominalmente (`tests/acl-higiene.test.ts`).

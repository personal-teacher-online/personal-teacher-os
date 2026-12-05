# Mudança de risco, de trava ou de regra

Antes de ligar o merge, **rode a skill `revisao-de-risco`** (agente novo, só leitura) quando a PR toca, em qualquer pasta
e com ou sem label `risco:*`:

- **Risco**: dinheiro, ledger, fuso, RLS, migration (e `supabase/seed.sql`) ou envio.
- **Trava**: `.github/`, `.claude/` (menos o texto de regra abaixo), `.githooks/`, `scripts/vazamento*`, `.gitleaks*`, `.gitattributes`, `Dockerfile`, `next.config.ts` e o que decide o
  veredito da CI: scripts de teste e lint do `package.json`, `package-lock.json`, `supabase/config.toml`, `vitest*.config.ts`,
  `eslint.config.mjs`, `tools/eslint/**`, `tsconfig*.json`, `tests/helpers/**`, `tests/fixtures/**`, todo `.ts` de
  `tests/` que não é `*.test.ts`, e teste removido, pulado ou tirado do padrão `tests/**/*.test.ts`. Outro arquivo que
  passe a decidir a CI entra nesta lista.
- **Texto de regra**: Leis, `CLAUDE.md`, `AGENTS.md`, `.claude/rules/`, `docs/agents/`, `docs/fluxo-frente-conteudo.md`, a própria skill e ADR que muda
  Lei, Stack, trava ou forma de trabalhar.

Fica fora a mudança só de texto em documento que não é regra (`Design.md`, runbook). Sem a prova da revisão na
"Conferência", com Crítico ou Aviso em aberto, ou com "merge do dono: sim" na linha da prova (terceira leitura
válida com Crítico ou Aviso, ou push depois dela), a sessão não liga o merge. Nota não segura o merge, e a revisão
tem teto de 3 leituras por PR (skill, seção 3; ADR-049).

**Só com o dono**: scanner, `.githooks/`, `.claude/rules/dados-de-teste.md`, `scanner-protegido.yml` e a configuração do
gitleaks mudam só com o label `dono-liberou`, posto por ele na tela do GitHub, nunca pela sessão. O check
"scanner protegido" barra a PR sem ele (ADR-041), mas não vê a PR que muda como o `ci.yml` chama o scanner: essa fica
com a revisão.

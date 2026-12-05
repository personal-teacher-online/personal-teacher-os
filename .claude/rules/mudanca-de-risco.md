# Mudança de risco, de trava ou de regra

Antes de ligar o merge, **rode a skill `revisao-de-risco`** (agente novo, só leitura) quando a PR toca, em qualquer pasta
e com ou sem label `risco:*`:

- **Risco**: dinheiro, ledger, fuso, RLS, migration (e `supabase/seed.sql`) ou envio.
- **Trava**: `.github/`, `.claude/`, `.githooks/`, `scripts/vazamento*`, `Dockerfile`, `next.config.ts` e o que decide o
  veredito da CI: scripts de teste e lint do `package.json`, `package-lock.json`, `vitest*.config.ts`,
  `eslint.config.mjs`, `tools/eslint/**`, `tsconfig*.json`, todo `.ts` de `tests/` que não é `*.test.ts`, e teste
  removido, pulado ou tirado do padrão `tests/**/*.test.ts`.
- **Texto de regra**: Leis, `CLAUDE.md`, `AGENTS.md`, `.claude/rules/`, `docs/agents/` e a própria skill.

Fica fora a mudança só de texto em documento que não é regra (`Design.md`, runbook, ADR). Sem a prova da revisão na
"Conferência", ou com achado em aberto, a sessão não liga o merge.

**Só com o dono**: scanner, `.githooks/`, `.claude/rules/dados-de-teste.md` e a configuração do gitleaks mudam só com o
label `dono-liberou`, posto por ele na tela do GitHub, nunca pela sessão. O check "scanner protegido" barra a PR sem ele
(ADR-041), mas não vê a PR que muda como o `ci.yml` chama o scanner: essa fica com a revisão.

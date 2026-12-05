---
paths:
  - "supabase/**"
  - "tests/**"
  - "worker/**"
---

# Bancada local: armadilhas medidas

A bancada (Supabase em 54321/54322) é uma só para todas as worktrees: `db reset` apaga o que outra sessão estiver
usando nela, e duas suítes ao mesmo tempo se derrubam. `supabase stop` derruba o banco
de todas. Antes de `supabase start`, `stop` ou `db reset`, de `npm run e2e:bancada` (que reseta por dentro), da bancada visual e da suíte,
veja se há processo deste projeto rodando:

- Mac: `pgrep -fl 'supabase|vitest|worker/|scripts/preview|standalone|next-server|next (dev|build|start)'`; em caso de dúvida,
  `lsof -a -p <pid> -d cwd` diz de que pasta é
- Windows: `Get-CimInstance Win32_Process -Filter "name='node.exe'" | Select-Object -ExpandProperty CommandLine`

Havendo, de outra sessão ou sem como saber de quem é: não rode, fique no teste focado e deixe a suíte para a CI. Sendo
seu, espere terminar ou encerre antes. Dado que
outra sessão deixou montado não aparece aqui: se souber de uma usando a bancada, trate como ocupada.

**Reset e suíte**
- Depois de `npx supabase db reset`, espere uns 60 s: os containers ainda reiniciam e a suíte chove falha falsa.
- Uma rodada da suíte por reset: rodadas seguidas acumulam resíduo e dão flake.
- 502 ou `AuthRetryableFetchError` depois do reset: `docker restart supabase_kong_personal-teacher-os` (o Kong guardou
  o IP velho do GoTrue).
- O reset apaga os prompts publicados: `npm run prompts:publish` antes de qualquer corrida, senão o Gemini transcreve
  e toda análise falha.
- O vitest não carrega env no Windows: `node --env-file=.env.local node_modules/vitest/vitest.mjs run`.

**Worker e prints**
- Worker contra produção é `worker:pesquisa:prod`; sem `:prod` ele enche o banco local sem dar erro. Corrida local vai
  com `--criador=` e `--rede=`.
- Print de gate nunca depois da suíte, que grava fixtures `pauta:` no mesmo banco. Ordem: reset, seed, corrida real,
  prints e só então a suíte.
- **Bancada visual** (`output: standalone`: `next start` não serve os estáticos e `next dev` estoura o heap): matar o
  servidor velho da sua worktree na porta 3000 (o de outra pasta é de outra sessão), `next build`, copiar `.next/static` e `public/` para `.next/standalone/` e rodar
  `node --env-file=.env.local .next/standalone/server.js`.

**Migration**
- Migration nova leva timestamp posterior ao último. O que está aplicado se confere em
  `supabase_migrations.schema_migrations`, nunca por conta em documento; selo de imutabilidade não vai no arquivo.
- Função nova nasce executável por `PUBLIC`. Todo `create function` revoga `EXECUTE` nominalmente, na mesma migration;
  quem vigia é `tests/acl-higiene.test.ts`. O padrão do Postgres até se muda sem superusuário
  (`ALTER DEFAULT PRIVILEGES FOR ROLE ... REVOKE`, só na forma global, sem `IN SCHEMA`), mas a casa não usa: pegaria
  também as funções futuras de extensão (`20260804000200_higiene_acl_anon.sql`, item 4).
- O teste local pega a abertura para `PUBLIC`, mas não o grant nominal (a `authenticated`, por exemplo) que o privilégio padrão dá
  só em produção: esse se sonda lá.
- Migrations com nome anonimizado (ADR-039) diferem, por decisão, do que produção aplicou, e nenhuma ferramenta acusa.
  No `db reset` o backfill de uma delas não acha linha, e o fuso da professora vem do seed. Lista no ADR.

**Fim de linha**: o `.gitattributes` fixa LF. Checkout antigo do Windows que ainda está em CRLF: commitar o que for seu
(se o `git status` só mostra arquivos que você não mexeu, é o fim de linha) e rodar, um por vez e na raiz do repositório, `git rm -r --cached -q .`
e `git reset --hard`, que descarta toda alteração não commitada em arquivo rastreado; ou clonar de novo.

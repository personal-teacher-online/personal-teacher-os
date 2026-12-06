// PR 3 do ADR-048 (Lei 1): horário com fuso FIXO escrito em texto é proibido em
// todo o código do app, de cliente ou de servidor. O offset sai da zona IANA
// daquele dia (Luxon no TS, AT TIME ZONE no banco), nunca de "-03:00" cravado.
import { ESLint, Linter } from 'eslint'
import { describe, expect, it } from 'vitest'
import { ptosPlugin } from '../tools/eslint/no-client-timezone.mjs'

describe('ptos/no-fixed-offset', () => {
  const linter = new Linter()
  const rodar = (codigo: string) =>
    linter.verify(codigo, {
      plugins: { ptos: ptosPlugin },
      rules: { 'ptos/no-fixed-offset': 'error' },
      languageOptions: { ecmaVersion: 2023, sourceType: 'module' },
    })

  const DEVE_ACUSAR: [string, string][] = [
    // o defeito real que a regra nasceu para barrar (webhook do Asaas)
    ['template com data + hora + offset', 'export const f = (d) => `${d}T12:00:00-03:00`\n'],
    ['ISO completo com offset', `export const x = '2026-09-04T12:00:00-03:00'\n`],
    ['offset sem minutos, à moda do Postgres', `export const x = '2026-09-04 12:00-03'\n`],
    ['offset positivo', `export const x = '2026-09-04T12:00:00+05:30'\n`],
    ['offset solto, para colar depois', `export const OFFSET = '-03:00'\n`],
    ['zona fixa UTC-3', `export const z = { zone: 'UTC-3' }\n`],
    ['zona fixa GMT-03:00', `export const z = 'GMT-03:00'\n`],
    ['zona fixa Etc/GMT+3', `export const z = 'Etc/GMT+3'\n`],
    // revisão de risco, leitura 1 (Aviso 4): os furos que o revisor provou
    ['zona fixa em minúsculas', `export const z = { zone: 'utc-3' }\n`],
    ['zona numérica (minutos)', `export const z = { zone: -180 }\n`],
    ["zona numérica com a chave entre aspas", `export const z = { 'zone': 180 }\n`],
    ['FixedOffsetZone importada', `import { FixedOffsetZone } from 'luxon'\nexport const z = FixedOffsetZone\n`],
    ['FixedOffsetZone por namespace', `export const z = luxon.FixedOffsetZone.instance(-180)\n`],
    ['SQL com AT TIME ZONE numérico', "export const q = `select now() at time zone '-03'`\n"],
    ['SQL com AT TIME ZONE INTERVAL', `export const q = "select now() AT TIME ZONE INTERVAL '-03:00'"\n`],
    // revisão de risco, leitura 2 (Aviso 3): a mesma família, por outros caminhos
    ['offset colado por variável depois da hora', "const BRT = '-03'\nexport const f = (d) => `${d}T12:00:00${BRT}`\n"],
    ['offset colado depois de hora sem segundos', 'export const f = (d, o) => `${d}T12:00${o}`\n'],
    ['SQL com zona POSIX (sinal invertido no Postgres)', `export const q = "select now() at time zone 'UTC-3'"\n`],
    ['SQL com Etc/GMT', `export const q = "select now() at time zone 'Etc/GMT+3'"\n`],
    ['setZone com número', `export const x = DateTime.now().setZone(-180)\n`],
    ['Settings.defaultZone com número', `Settings.defaultZone = -180\n`],
    ['FixedOffsetZone desestruturada', `const { FixedOffsetZone } = luxon\nexport const z = FixedOffsetZone\n`],
    ["FixedOffsetZone por colchete", `export const z = luxon['FixedOffsetZone']\n`],
  ]

  it.each(DEVE_ACUSAR)('acusa em arquivo de servidor: %s', (_nome, codigo) => {
    expect(rodar(codigo).length).toBeGreaterThanOrEqual(1)
  })

  it('acusa também em arquivo "use client"', () => {
    expect(rodar(`'use client'\nexport const x = '2026-09-04T12:00:00-03:00'\n`).length).toBeGreaterThanOrEqual(1)
  })

  const NAO_DEVE_ACUSAR: [string, string][] = [
    ['instante em UTC com Z', `export const x = '2026-09-04T15:00:00Z'\n`],
    ['instante em UTC com +00:00', `export const x = '2026-09-04T15:00:00+00:00'\n`],
    ['offset zero solto', `export const x = '+00:00'\n`],
    ['zona IANA', `export const z = 'America/Sao_Paulo'\n`],
    ['faixa de horário', `export const faixa = '08:00-09:00'\n`],
    // achado na primeira rodada do lint: o dia 1 colado no mês não é fuso
    ['dia 1 colado no mês', 'export const inicio = (ym) => `${ym}-01`\n'],
    ['dia 1 solto', `export const dia = '-01'\n`],
    ['SQL com AT TIME ZONE de zona IANA', `export const q = "select now() at time zone 'America/Cuiaba'"\n`],
    ['SQL com AT TIME ZONE de coluna', `export const q = 'select x at time zone iana_tz'\n`],
    ['zona por nome', `export const z = { zone: 'America/Sao_Paulo' }\n`],
    ['outra chave numérica', `export const z = { zoom: -180 }\n`],
    // revisão de risco, leitura 2 (Nota 1): UTC escrito em número não é fuso fixo
    ['SQL com AT TIME ZONE +00', `export const q = "select now() at time zone '+00'"\n`],
    ['SQL com AT TIME ZONE UTC', `export const q = "select now() at time zone 'UTC'"\n`],
    ['data e hora coladas por variável', 'export const f = (d, h) => `${d}T${h}:00`\n'],
    ['setZone com nome', `export const x = DateTime.now().setZone('America/Sao_Paulo')\n`],
    ['outra configuração numérica', `Settings.twoDigitCutoffYear = 60\n`],
    ['hora local sem offset', `export const h = '12:00:00'\n`],
    ['telefone fictício', `export const t = '(65) 90000-0000'\n`],
    ['comentário que cita o offset', `// o Asaas escreve em -03:00\nexport const x = 1\n`],
    ['exceção assinada', `// fuso-ok: fixture do payload real do parceiro\nexport const x = '2026-09-04T12:00:00-03:00'\n`],
  ]

  it.each(NAO_DEVE_ACUSAR)('cala: %s', (_nome, codigo) => {
    expect(rodar(codigo)).toHaveLength(0)
  })

  it('exceção sem motivo escrito não vale', () => {
    expect(rodar(`// fuso-ok:\nexport const x = '2026-09-04T12:00:00-03:00'\n`).length).toBeGreaterThanOrEqual(1)
  })
})

describe('ptos/no-fixed-offset está ligada no app, no worker, nos scripts e no MCP', () => {
  const eslint = new ESLint({ cwd: process.cwd() })

  it.each(['src/lib/webhooks/asaas.ts', 'src/app/page.tsx', 'worker/audit-pipeline.ts', 'scripts/preview-seed.ts', 'mcp/server.ts'])(
    '%s',
    async (arquivo) => {
      const config = await eslint.calculateConfigForFile(arquivo)
      const nivel = config.rules?.['ptos/no-fixed-offset']
      expect(Array.isArray(nivel) ? nivel[0] : nivel).toBe(2)
    },
  )
})

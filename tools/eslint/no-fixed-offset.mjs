// Regra de lint: HORÁRIO COM FUSO FIXO É PROIBIDO (PR 3 do ADR-048 — Lei 1).
//
// O offset de um instante sai da zona IANA para AQUELE dia (Luxon no TS,
// `AT TIME ZONE` no banco). Um "-03:00" cravado em texto acerta hoje e erra nas
// datas do antigo horário de verão, e erraria de novo se ele voltar. Diferente
// de `no-client-timezone`, esta vale em QUALQUER arquivo, de cliente ou de
// servidor: no servidor o Luxon é a ferramenta certa, o offset cravado não.
//
// Acusa, em string ou template:
//   · data/hora com offset diferente de zero  →  `${d}T12:00:00-03:00`,
//     '2026-09-04 12:00-03', '…T12:00:00+05:30';
//   · offset solto, para colar depois         →  '-03:00';
//   · zona de offset fixo                     →  'UTC-3', 'utc-3', 'GMT-03:00', 'Etc/GMT+3';
//   · SQL com zona numérica                   →  "at time zone '-03'", "AT TIME ZONE INTERVAL '-03:00'".
// E, fora do texto: `zone:` com número (`{ zone: -180 }`, minutos do Luxon) e
// `FixedOffsetZone` (importada ou por namespace).
// Cala: UTC ('Z', '+00:00'), zona IANA, faixa de horário ('08:00-09:00', sem o
// "T" ou a data na frente), telefone e comentário.
// Alcance: app, worker, scripts e MCP (`eslint.config.mjs`). SQL das migrations e
// testes ficam com a revisão.
//
// EXCEÇÃO com justificativa OBRIGATÓRIA, na linha de cima: `// fuso-ok: <motivo>`
// (fixture do payload real de um parceiro, por exemplo).

const HORA = String.raw`\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?`
// offset de -14:00 a +14:00, com ou sem minutos; o zero é UTC e não conta
const OFFSET = String.raw`[+-](?!00(?::?00)?(?![\d:]))(?:0\d|1[0-4])(?::?[0-5]\d)?(?![\d:])`

/** Data e hora (ou o "T" de um template que cola a data) seguidas de offset. */
const DATA_HORA_COM_OFFSET = new RegExp(String.raw`(?:T|\d{4}-\d{2}-\d{2}[ T])${HORA}${OFFSET}`)
/** O offset sozinho no texto todo, sempre com os minutos: '-01' sozinho é o
 *  dia 1 colado num mês (`${ym}-01`), não fuso. */
const OFFSET_SOLTO = /^[+-](?!00:?00$)(?:0\d|1[0-4]):?[0-5]\d$/
/** Zona de offset fixo: o Luxon e o Postgres aceitam, a Lei 1 não. */
const ZONA_FIXA = /^(?:(?:UTC|GMT)[+-](?!0+(?::?0+)?$)\d{1,2}(?::?\d{2})?|Etc\/GMT[+-](?!0+$)\d{1,2})$/i
/** SQL dentro do TS: `AT TIME ZONE` com número no lugar da zona IANA. */
const SQL_ZONA_NUMERICA = /\bat\s+time\s+zone\s+(?:interval\s+)?'?\s*[+-]?\d/i

const JUSTIFICATIVA = /fuso-ok:\s*\S/

function temOffsetFixo(texto) {
  if (typeof texto !== 'string') return false
  const t = texto.trim()
  return (
    DATA_HORA_COM_OFFSET.test(texto) ||
    OFFSET_SOLTO.test(t) ||
    ZONA_FIXA.test(t) ||
    SQL_ZONA_NUMERICA.test(texto)
  )
}

/** `-180`, `180`, `+180`: número, com ou sem sinal. */
function ehNumero(node) {
  if (node.type === 'Literal') return typeof node.value === 'number'
  return node.type === 'UnaryExpression' && ['-', '+'].includes(node.operator) && ehNumero(node.argument)
}

/** Nome da chave de uma propriedade (`zone` e `'zone'`). */
function nomeDaChave(node) {
  if (node.computed) return null
  if (node.key.type === 'Identifier') return node.key.name
  return node.key.type === 'Literal' && typeof node.key.value === 'string' ? node.key.value : null
}

/** @type {import('eslint').Rule.RuleModule} */
const noFixedOffset = {
  meta: {
    type: 'problem',
    docs: {
      description: 'Proíbe horário com fuso fixo em texto (Lei 1): o offset sai da zona IANA daquele dia.',
    },
    schema: [],
    messages: {
      fixo:
        '"{{texto}}" crava um fuso fixo (Lei 1). Use a zona IANA daquele dia: Luxon `DateTime.fromISO(…, { zone })` no TS, `AT TIME ZONE` no banco. Exceção: comentário `// fuso-ok: <motivo>` na linha acima.',
    },
  },

  create(context) {
    const source = context.sourceCode ?? context.getSourceCode()
    const comentarios = source.getAllComments()
    const justificado = (node) => {
      const linha = node.loc.start.line
      return comentarios.some(
        (c) => JUSTIFICATIVA.test(c.value) && c.loc.end.line >= linha - 1 && c.loc.start.line <= linha,
      )
    }
    const conferir = (node, texto) => {
      if (!temOffsetFixo(texto) || justificado(node)) return
      context.report({ node, messageId: 'fixo', data: { texto: texto.trim().slice(0, 40) } })
    }
    const acusar = (node, texto) => {
      if (!justificado(node)) context.report({ node, messageId: 'fixo', data: { texto } })
    }

    return {
      Literal(node) {
        conferir(node, node.value)
      },
      TemplateElement(node) {
        conferir(node, node.value.cooked)
      },
      // `{ zone: -180 }`: o Luxon lê número como offset fixo em minutos
      Property(node) {
        if (nomeDaChave(node) === 'zone' && ehNumero(node.value)) acusar(node, 'zone: <número>')
      },
      ImportSpecifier(node) {
        const nome = node.imported.type === 'Identifier' ? node.imported.name : node.imported.value
        if (nome === 'FixedOffsetZone') acusar(node, 'FixedOffsetZone')
      },
      MemberExpression(node) {
        if (!node.computed && node.property.type === 'Identifier' && node.property.name === 'FixedOffsetZone') {
          acusar(node, 'FixedOffsetZone')
        }
      },
    }
  },
}

export default noFixedOffset

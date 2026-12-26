// O SALDO DE REPOSIÇÃO CONTRA UMA CONTA DE REFERÊNCIA.
//
// Sorteia históricos com semente fixa, grava cada um num contrato e compara o que
// `_makeup_remaining_credits` diz que sobrou com a conta escrita aqui. A referência segue a
// ordem em que as linhas foram GRAVADAS, que o gerador conhece e o banco só tem pelo `id`;
// `created_at` é o início da transação e pode ser anterior ao de linhas gravadas antes.
//
// Tudo acontece numa transação desfeita no fim: nenhum contrato sorteado fica na bancada.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { Sql } from 'postgres'
import { connect, createStudent, createTeacher, daysFromToday, instanteEm } from './helpers/db'

const HISTORICOS = 400
const SEMENTE = 20261218
const DIA = 86_400_000

/** Uma linha do ledger. `gravada` é a posição dentro do contrato; o id de verdade vem depois. */
interface Linha {
  gravada: number
  /** lançada antes de a baixa guardar a própria origem, ou carregada de um saldo antigo */
  antiga: boolean
  delta: number
  reason: string
  inicio: number
  vence: string | null
  minutos: number | null
  origem: Linha | null
  devolve: Linha | null
  /** no crédito de um relançamento, a baixa gravada junto com ele */
  move: Linha | null
}

interface Unidade {
  de: Linha
  /** aaaa-mm-dd, ou `infinity` para o crédito sem prazo */
  vence: string
}

/** O dia civil do negócio, o mesmo que o banco usa para dizer se um crédito valia. */
const formato = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Cuiaba', year: 'numeric', month: '2-digit', day: '2-digit',
})
const diaCivil = (instante: number) => formato.format(instante)

const porEntrada = (a: Linha, b: Linha) => a.inicio - b.inicio || a.gravada - b.gravada

/**
 * A conta de referência: as linhas antigas pela data, as outras na ordem de gravação. Cada baixa
 * tira a própria origem; se ela já saiu, ou não há origem, tira o que vence primeiro entre os
 * créditos que valiam no dia da baixa; sem nenhum, nada sai. O relançamento MOVE um crédito: se a
 * baixa dele não tirou nada, o crédito novo não nasce.
 */
function contaDeReferencia(linhas: Linha[]) {
  const emOrdem = [...linhas.filter((l) => l.antiga).sort(porEntrada), ...linhas.filter((l) => !l.antiga)]
  const fila: Unidade[] = []
  const noVazio = new Set<Linha>()
  for (const l of emOrdem) {
    if (l.move && noVazio.has(l.move)) continue
    for (let n = 0; n < Math.abs(l.delta); n++) {
      if (l.delta > 0) {
        fila.push({ de: l, vence: l.vence ?? 'infinity' })
        continue
      }
      const validas = fila
        .filter((u) => u.vence >= diaCivil(l.inicio))
        .sort((a, b) => a.vence.localeCompare(b.vence) || porEntrada(a.de, b.de))
      const sai = fila.find((u) => u.de === l.origem) ?? validas[0]
      if (sai) fila.splice(fila.indexOf(sai), 1)
      else noVazio.add(l)
    }
  }
  return { fila: fila.sort((a, b) => porEntrada(a.de, b.de)), noVazio }
}

/** Gerador pequeno e repetível (mulberry32): a mesma semente dá sempre os mesmos históricos. */
function sorteio(semente: number) {
  let s = semente
  const numero = () => {
    s = (s + 0x6d2b79f5) | 0
    let t = Math.imul(s ^ (s >>> 15), 1 | s)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296
  }
  return {
    chance: (p: number) => numero() < p,
    entre: (de: number, ate: number) => de + Math.floor(numero() * (ate - de + 1)),
    um: <T>(lista: readonly T[]) => lista[Math.floor(numero() * lista.length)],
  }
}

function sortearHistorico(s: ReturnType<typeof sorteio>, agora: number): Linha[] {
  const linhas: Linha[] = []
  const gravar = (l: Partial<Linha> & Pick<Linha, 'delta' | 'reason' | 'inicio'>) => {
    linhas.push({
      antiga: false, vence: null, minutos: null, origem: null, devolve: null, move: null, ...l, gravada: linhas.length,
    })
    return linhas[linhas.length - 1]
  }
  const vence = (inicio: number) => diaCivil(inicio + s.um([1, 4, 15, 40, 90, 250]) * DIA)
  const minutos = () => s.um([45, 60, null])

  // As linhas antigas, às vezes gravadas fora da ordem das datas.
  if (s.chance(0.5)) {
    const datas = Array.from({ length: s.entre(2, 5) }, () => agora - s.entre(220, 400) * DIA)
    if (s.chance(0.5)) datas.sort((a, b) => a - b)
    for (const inicio of datas) {
      if (s.chance(0.6)) {
        gravar({
          antiga: true, delta: s.um([1, 1, 2]), reason: 'initial_backlog',
          inicio, vence: vence(inicio), minutos: minutos(),
        })
      } else gravar({ antiga: true, delta: -1, reason: 'spend_reschedule', inicio })
    }
  }

  // As outras: o relógio anda na ordem de gravação, e às vezes a transação começou antes de uma
  // das últimas linhas já gravadas.
  let relogio = agora - 200 * DIA
  for (let n = s.entre(3, 14); n > 0; n--) {
    relogio += s.entre(0, 20) * DIA + s.entre(1, 900) * 60_000
    if (relogio > agora) break
    const recentes = linhas.filter((l) => !l.antiga).slice(-3)
    const inicio =
      recentes.length > 0 && s.chance(0.35) ? s.um(recentes).inicio - s.entre(1, 900) * 60_000 : relogio
    const creditos = linhas.filter((l) => l.delta > 0)
    const vivas = contaDeReferencia(linhas).fila.filter((u) => u.vence >= diaCivil(inicio))
    const passo =
      creditos.length === 0
        ? 'credito'
        : s.um(['credito', 'credito', 'baixa', 'baixa', 'baixa', 'ajuste', 'prorroga', 'retoma', 'devolve'])
    if (passo === 'credito') {
      const semPrazo = s.chance(0.1)
      gravar({
        delta: s.um([1, 1, 1, 3]),
        reason: semPrazo ? 'manual_adjust' : s.um(['earn_cancellation', 'manual_adjust']),
        inicio, vence: semPrazo ? null : vence(inicio), minutos: minutos(),
      })
      continue
    }
    if (passo === 'devolve') {
      const devolvidas = new Set(linhas.map((l) => l.devolve))
      const baixa = linhas.find((l) => l.reason === 'spend_reschedule' && l.origem && !devolvidas.has(l))
      if (baixa) gravar({ delta: 1, reason: 'refund', inicio, vence: vence(inicio), minutos: minutos(), devolve: baixa })
      continue
    }
    // O vínculo é o crédito que vence primeiro, como o app grava, ou qualquer um que já exista:
    // a conta tem de fechar também quando a origem apontada já saiu.
    const primeira = [...vivas].sort((a, b) => a.vence.localeCompare(b.vence))[0]
    const escolher = () => (primeira && s.chance(0.6) ? primeira.de : s.um(creditos))
    if (passo === 'baixa' || passo === 'ajuste') {
      gravar({ delta: -1, reason: passo === 'baixa' ? 'spend_reschedule' : 'manual_adjust', inicio, origem: escolher() })
      continue
    }
    // Relançamento: a baixa e o crédito novo, juntos. A retomada de uma pausa grava vários em
    // seguida, e às vezes um crédito sozinho, o que venceu durante a pausa e renasce.
    for (let pares = passo === 'retoma' ? s.entre(1, 3) : 1; pares > 0; pares--) {
      const origem = escolher()
      const move = gravar({ delta: -1, reason: 'manual_adjust', inicio, origem })
      gravar({ delta: 1, reason: 'manual_adjust', inicio, vence: vence(inicio), minutos: origem.minutos, move })
    }
    if (passo === 'retoma' && s.chance(0.5)) {
      gravar({ delta: 1, reason: 'manual_adjust', inicio, vence: vence(inicio), minutos: minutos() })
    }
  }
  return linhas
}

let sql: Sql
beforeAll(() => {
  sql = connect()
})
afterAll(() => sql.end())

describe('o saldo do banco contra a conta de referência', () => {
  it(`${HISTORICOS} históricos sorteados sobram com as mesmas unidades, prazos e minutos`, async () => {
    const s = sorteio(SEMENTE)
    // Hora fixa: com a mesma semente, os históricos saem iguais em qualquer hora do dia.
    const agora = Date.parse(instanteEm(daysFromToday(-1), '12:00'))
    const historicos = Array.from({ length: HISTORICOS }, () => sortearHistorico(s, agora))

    const desfazer = new Error('desfaz a transação do teste')
    let doBanco: { contrato: string; fila: string[]; saldo: number; hoje: string }[] = []
    let contratos: string[] = []
    const idDe = new Map<Linha, number>()
    await sql
      .begin(async (tx) => {
        const aluna = await createStudent(tx as unknown as Sql)
        const professora = await createTeacher(tx as unknown as Sql)
        contratos = (
          await tx`
            insert into contracts
              (contract_type, student_id, teacher_id, plan_name, hourly_rate_cents,
               monthly_reschedule_allowance, min_notice_hours, makeup_credit_expiry_days, started_on)
            select 'private_1on1', ${aluna}, ${professora}, 'histórico sorteado', 15000, 4, 24, 90,
                   public.business_today() - 400
              from generate_series(1, ${HISTORICOS})
            returning id`
        ).map((c) => c.id as string)

        const total = historicos.reduce((n, h) => n + h.length, 0)
        const ids = await tx`
          select nextval(pg_get_serial_sequence('public.makeup_ledger', 'id'))::int as id
            from generate_series(1, ${total}) order by 1`
        let proximo = 0
        for (const h of historicos) for (const l of h) idDe.set(l, ids[proximo++].id as number)
        const linhas = historicos.flatMap((h, i) =>
          h.map((l) => ({
            id: idDe.get(l)!, contract_id: contratos[i], delta: l.delta, reason: l.reason,
            expires_on: l.vence, duration_min: l.minutos,
            consumes_ledger_id: l.origem ? idDe.get(l.origem)! : null,
            refund_of: l.devolve ? idDe.get(l.devolve)! : null,
            created_at: new Date(l.inicio).toISOString(),
          })),
        )
        await tx`
          insert into makeup_ledger
            (id, contract_id, delta, reason, expires_on, duration_min, consumes_ledger_id, refund_of, created_at)
          overriding system value
          select id, contract_id, delta, reason, expires_on, duration_min, consumes_ledger_id, refund_of, created_at
            from jsonb_populate_recordset(null::makeup_ledger, ${tx.json(linhas)})`

        doBanco = await tx`
          select c.id as contrato, public.makeup_balance(c.id) as saldo, public.business_today()::text as hoje,
                 coalesce((
                   select array_agg(concat_ws(' ', rc.ledger_id, rc.expires_on, coalesce(rc.duration_min, 0)) order by rc.ord)
                     from public._makeup_remaining_credits(c.id) rc
                 ), '{}') as fila
            from unnest(${contratos}::uuid[]) c(id)`
        throw desfazer
      })
      .catch((e) => {
        if (e !== desfazer) throw e
      })

    const porContrato = new Map(doBanco.map((l) => [l.contrato, l]))
    const divergencias = historicos.flatMap((h, i) => {
      const esperada = contaDeReferencia(h).fila
      const banco = porContrato.get(contratos[i])!
      const fila = esperada.map((u) => `${idDe.get(u.de)} ${u.vence} ${u.de.minutos ?? 0}`)
      const saldo = esperada.filter((u) => u.vence >= banco.hoje).length
      return fila.join('|') === banco.fila.join('|') && saldo === banco.saldo
        ? []
        : [{ historico: i, esperada: fila, banco: banco.fila, saldo: [saldo, banco.saldo] }]
    })
    expect(doBanco).toHaveLength(HISTORICOS)
    expect(divergencias).toEqual([])

    // O sorteio só prova alguma coisa se cada situação aparecer muitas vezes.
    const invertida = (l: Linha) => Boolean(l.origem && l.inicio < l.origem.inicio)
    const repetida = (h: Linha[]) => {
      const origens = h.flatMap((l) => (l.origem?.delta === 1 ? [l.origem] : []))
      return new Set(origens).size < origens.length
    }
    const quantos = (p: (h: Linha[]) => boolean) => historicos.filter(p).length
    const cobertura = {
      'baixa sem vínculo': quantos((h) => h.some((l) => l.delta < 0 && !l.origem)),
      'baixa gravada depois e datada antes da origem': quantos((h) => h.some(invertida)),
      'mais de uma assim no mesmo contrato': quantos((h) => h.filter(invertida).length > 1),
      'duas baixas na mesma origem': quantos(repetida),
      relançamento: quantos((h) => h.some((l) => l.move)),
      'relançamento sem crédito para mover': quantos((h) => {
        const { noVazio } = contaDeReferencia(h)
        return h.some((l) => l.move && noVazio.has(l.move))
      }),
      devolução: quantos((h) => h.some((l) => l.devolve)),
      'ajuste negativo': quantos((h) => h.some((l) => l.delta < 0 && l.reason === 'manual_adjust')),
      'vencido sem uso': quantos((h) => contaDeReferencia(h).fila.some((u) => u.vence < diaCivil(agora))),
      'sem prazo': quantos((h) => contaDeReferencia(h).fila.some((u) => u.vence === 'infinity')),
    }
    for (const [situacao, n] of Object.entries(cobertura)) {
      expect(n, `${situacao}: ${n} de ${HISTORICOS}`).toBeGreaterThan(HISTORICOS / 20)
    }
  })
})

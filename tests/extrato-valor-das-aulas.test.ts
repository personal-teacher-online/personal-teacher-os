// A linha do extrato na ficha e no painel da professora: o valor das aulas
// somado aos ajustes fecha com o total, mesmo quando o valor/hora mudou no
// meio do período (horas × valor do início não fecha).
import { describe, expect, it } from 'vitest'
import { valorDasAulasCents } from '@/lib/extrato/valor-das-aulas'

describe('valor das aulas do extrato', () => {
  it('é o total sem os ajustes', () => {
    const st = { total_cents: 24999, adjustments_cents: -1000, manual_adjustments_cents: 500 }
    expect(valorDasAulasCents(st)).toBe(25499)
    expect(valorDasAulasCents(st) + st.adjustments_cents + st.manual_adjustments_cents).toBe(st.total_cents)
  })
})

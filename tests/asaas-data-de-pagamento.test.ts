// PR 3 do ADR-048 (Lei 1): a data de pagamento do Asaas vira instante pela ZONA
// IANA de Brasília, nunca por offset fixo. Conta pura, sem banco: o calendário
// fixo é permitido aqui (.claude/rules/testes.md).
import { describe, expect, it } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { espelharCobrancaDaApi } from '../src/lib/asaas/espelho'
import type { AsaasCobranca } from '../src/lib/asaas/client'
import { avisoResolvido, dataDePagamentoInvalida, paidAtDoAsaas } from '../src/lib/webhooks/asaas'

describe('paidAtDoAsaas: meio-dia de Brasília pela zona, nunca por offset fixo', () => {
  it('data do antigo horário de verão usa o offset daquele dia (-02:00)', () => {
    // Com o "-03:00" cravado, o instante saía uma hora depois (15:00Z).
    expect(paidAtDoAsaas({ paymentDate: '2018-12-15' })).toBe('2018-12-15T14:00:00.000Z')
  })

  it('data de hoje continua no meio-dia de Brasília (-03:00)', () => {
    expect(paidAtDoAsaas({ paymentDate: '2026-09-04' })).toBe('2026-09-04T15:00:00.000Z')
  })

  it('clientPaymentDate vale quando paymentDate falta', () => {
    expect(paidAtDoAsaas({ clientPaymentDate: '2026-09-04' })).toBe('2026-09-04T15:00:00.000Z')
  })

  it('data impossível não vira instante (o banco recusaria e o aviso ficaria preso)', () => {
    expect(paidAtDoAsaas({ paymentDate: '2026-02-31' })).toBeNull()
  })
})

describe('dataDePagamentoInvalida: o que veio e não serve fica dito, nunca vira vazio calado', () => {
  it('data impossível e texto ilegível são devolvidos como vieram', () => {
    expect(dataDePagamentoInvalida({ paymentDate: '2026-02-31' })).toBe('2026-02-31')
    expect(dataDePagamentoInvalida({ paymentDate: 'lixo' })).toBe('lixo')
  })

  it('data boa ou ausente não é erro', () => {
    expect(dataDePagamentoInvalida({ paymentDate: '2026-09-04' })).toBeNull()
    expect(dataDePagamentoInvalida({ paymentDate: null })).toBeNull()
    expect(dataDePagamentoInvalida({ paymentDate: '' })).toBeNull()
    expect(dataDePagamentoInvalida({})).toBeNull()
  })
})

// Revisão de risco, leitura 1 (Aviso 1): o Financeiro conta o aviso como
// pendente enquanto a cobrança não tiver a data, mesmo depois de espelhada.
describe('avisoResolvido: o erro de data só sai da conta quando a cobrança tem data', () => {
  const erroDeData = 'data de pagamento inválida no aviso (2026-02-31): pagamento pay_x espelhado sem a data'

  it('sem espelho, nenhum erro está resolvido', () => {
    expect(avisoResolvido('externalReference desconhecido (x)', undefined)).toBe(false)
    expect(avisoResolvido(erroDeData, undefined)).toBe(false)
  })

  it('erro de data com a cobrança ainda sem data continua pendente', () => {
    expect(avisoResolvido(erroDeData, { paid_at: null })).toBe(false)
  })

  it('erro de data resolve quando um evento bom traz a data', () => {
    expect(avisoResolvido(erroDeData, { paid_at: '2026-09-04T15:00:00.000Z' })).toBe(true)
  })

  it('outro erro terminal resolve com o espelho, como antes', () => {
    expect(avisoResolvido('externalReference desconhecido (x)', { paid_at: null })).toBe(true)
  })
})

// Revisão de risco, leitura 1 (Aviso 3): na emissão da avulsa a data inválida
// volta a ser erro dito a quem emitiu, em vez de virar vazio calado.
describe('espelharCobrancaDaApi com data de pagamento inválida', () => {
  it('devolve o erro em português e não grava o espelho', async () => {
    const chamadas: string[] = []
    const admin = {
      rpc: async (nome: string) => {
        chamadas.push(nome)
        return { error: null }
      },
    } as unknown as SupabaseClient
    const cobranca = {
      id: 'pay_x',
      status: 'RECEIVED',
      value: 150,
      dueDate: '2026-09-05',
      paymentDate: '2026-02-31',
    } as unknown as AsaasCobranca

    const erro = await espelharCobrancaDaApi(admin, 'aula-x', cobranca)
    expect(erro).toBe('data de pagamento inválida na cobrança (2026-02-31)')
    expect(chamadas).toEqual([])
  })
})

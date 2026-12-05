/**
 * O que o extrato paga pelas aulas do próprio período: total menos as duas
 * parcelas de ajuste (retroativo e manual). Desde a F9 cada aula vale pela
 * vigência da data dela, então "horas × valor/hora" (o valor gravado no
 * extrato é só o do início do período) não reconstrói o total. É a mesma conta
 * que o banco usa como "base paga" na correção retroativa (20261205000100).
 */
export function valorDasAulasCents(st: {
  total_cents: number
  adjustments_cents: number
  manual_adjustments_cents: number
}): number {
  return st.total_cents - st.adjustments_cents - st.manual_adjustments_cents
}

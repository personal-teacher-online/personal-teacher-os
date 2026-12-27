// A janela que abre ao clicar numa aula (ou numa meia-hora livre) da grade da professora.
//
// A grade recorta o que passa da borda dela. Por isso a janela abre para dentro: do meio da
// semana em diante, alinhada pela direita; perto do fim do dia, para cima. Aqui se cobra o lado
// escolhido; o recorte, que depende de medida de tela, se confere no navegador.
import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'

import { CalendarGrid, type CalEvent } from '@/components/CalendarGrid'
import { instanteEm } from './helpers/db'

const TZ = 'America/Cuiaba'
/** Segunda, 11/01/2027. Calendário fixo: nada aqui toca o banco nem o relógio. */
const dia = (n: number) => `2027-01-${11 + n}`
const aula = (id: string, n: number, hora: string, extra: Partial<CalEvent> = {}): CalEvent => {
  const inicio = instanteEm(dia(n), hora, TZ)
  return {
    id, title: id, color: 0, popup: `janela de ${id}`,
    startsAtUtc: inicio, endsAtUtc: new Date(Date.parse(inicio) + 45 * 60_000).toISOString(), ...extra,
  }
}

/** Onde cada janela abre, na semana (computador) e no dia (celular). */
function lados(events: CalEvent[], anchor = dia(0)) {
  const html = renderToStaticMarkup(h(CalendarGrid, {
    events, view: 'semana', anchor, tz: TZ, dayHref: (iso: string) => `/teacher?d=${iso}`, todayISO: dia(0),
    slotPopup: (iso: string, hhmm: string) => `publicar ${iso} ${hhmm}`,
  }))
  const [celular, computador] = html.split('<div class="hidden sm:block')
  const lado = (tela: string, texto: string) => {
    const classe = new RegExp(`<div class="([^"]*)">${texto}</div>`).exec(tela)?.[1].split(' ')
    if (!classe) return null
    return [classe.some((c) => c.startsWith('right-')) ? 'direita' : 'esquerda', classe.includes('bottom-full') ? 'cima' : 'baixo']
  }
  return { computador: (t: string) => lado(computador, t), celular: (t: string) => lado(celular, t) }
}

describe('a janela da aula abre para dentro da grade', () => {
  it('na semana, de segunda a quarta alinha pela esquerda, e de quinta a domingo, pela direita', () => {
    const { computador } = lados([0, 1, 2, 3, 4, 5, 6].map((n) => aula(`dia ${n}`, n, '10:00')))
    expect([0, 1, 2, 3, 4, 5, 6].map((n) => computador(`janela de dia ${n}`)![0])).toEqual([
      'esquerda', 'esquerda', 'esquerda', 'direita', 'direita', 'direita', 'direita',
    ])
  })

  it('no celular, que mostra um dia só, alinha pela direita: a sobra fica sobre a coluna das horas', () => {
    expect(lados([aula('domingo', 6, '10:00')], dia(6)).celular('janela de domingo')).toEqual(['direita', 'baixo'])
  })

  it('duas aulas no mesmo horário: cada uma abre para o lado que tem espaço', () => {
    const juntas = [aula('cancelada', 0, '17:00', { strike: true }), aula('nova', 0, '17:00')]
    const { celular } = lados(juntas)
    expect(celular('janela de cancelada')![0]).toBe('esquerda')
    expect(celular('janela de nova')![0]).toBe('direita')
  })

  it('perto do fim da grade, a janela abre para cima, no computador e no celular', () => {
    const { computador, celular } = lados(['08:00', '17:00', '18:45', '22:15'].map((hora) => aula(hora, 0, hora)))
    for (const tela of [computador, celular]) {
      expect(tela('janela de 08:00')![1]).toBe('baixo')
      expect(tela('janela de 17:00')![1]).toBe('baixo')
      // Sobram 226 px até o fim da grade: a do casal caberia, com nomes compridos não.
      expect(tela('janela de 18:45')![1]).toBe('cima')
      expect(tela('janela de 22:15')![1]).toBe('cima')
    }
  })

  it('o horário de reposição publicado segue a mesma regra', () => {
    const { computador } = lados([aula('horário aberto', 6, '20:00', { dashed: true, endsAtUtc: null })])
    expect(computador('janela de horário aberto')).toEqual(['direita', 'cima'])
  })

  it('a meia-hora livre também: o botão de publicar não fica fora da grade', () => {
    // A aula das 22:15 leva a grade até as 23:00: às 20:30 ainda há meia-hora livre abaixo, e pouco espaço.
    const { computador, celular } = lados([aula('última', 0, '22:15')])
    expect(computador(`publicar ${dia(0)} 10:00`)).toEqual(['esquerda', 'baixo'])
    expect(computador(`publicar ${dia(6)} 10:00`)).toEqual(['direita', 'baixo'])
    expect(computador(`publicar ${dia(6)} 20:30`)).toEqual(['direita', 'cima'])
    expect(celular(`publicar ${dia(0)} 20:30`)).toEqual(['direita', 'cima'])
  })
})

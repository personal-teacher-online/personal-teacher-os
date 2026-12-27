// TELAS DA PROFESSORA SEM ERRO CRU E SEM RECADO FORJÁVEL (issue #32 · A4 e A6
// do gate Sol do M2). Sem banco: o mapeamento de recusas é puro e o carregador
// recebe o cliente por parâmetro.
//
// · A4: recusa que ninguém mapeou NUNCA mostra o texto do banco (SQL, nome
//   interno, inglês) — vira frase genérica em português, de tom "erro".
// · A4: as ações de cancelar/remarcar não confirmam mais por `?msg=` (link
//   forjado mostrava "Aula remarcada ✅" sem nada ter acontecido).
// · A6: falha de LEITURA na tela de remarcar é "erro", distinto de "conta não
//   vinculada" e de 404.

import { readFileSync } from 'node:fs'
import path from 'node:path'
import type { SupabaseClient } from '@supabase/supabase-js'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'

import ForaDaLista from '@/app/teacher/not-found'
import {
  carregarRemarcacao, horaDosAlunos, impedimentoDaTroca, lerDetalhesDasAulas, lerJanelasEMedida, semEncostoEmJanela,
} from '@/data/teacher/remarcar'
import { fraseDaRecusa, recusaParaTela, RECUSA_DESCONHECIDA } from '@/data/teacher/recusas'
import { tomDoAviso } from '@/lib/kit/tom-do-aviso'

describe('fraseDaRecusa — texto cru nunca aparece', () => {
  const CRUS = [
    'duplicate key value violates unique constraint "class_instances_pkey"',
    'permission denied for table class_instances',
    'deadlock detected',
    'null value in column "reason" of relation "audit_log" violates not-null constraint',
    'FetchError: fetch failed (ECONNRESET)',
    '',
  ]

  it('erro não mapeado vira a frase genérica, sem uma palavra do original', () => {
    for (const cru of CRUS) {
      const frase = fraseDaRecusa(cru)
      expect(frase, cru).toBe(RECUSA_DESCONHECIDA)
      if (cru) expect(frase).not.toContain(cru)
    }
  })

  it('a frase genérica é português e pinta de erro no toast', () => {
    expect(RECUSA_DESCONHECIDA).not.toMatch(/constraint|violates|permission|denied|error|null/i)
    expect(tomDoAviso(RECUSA_DESCONHECIDA)).toBe('erro')
  })

  it('as recusas que a regra conhece continuam saindo com a frase da dona', () => {
    expect(fraseDaRecusa('aula 5f0e… não é sua')).toBe('Essa aula não é sua.')
    expect(fraseDaRecusa('teacher_reschedule_own_class exige motivo')).toBe(
      'Escreva o motivo — ele vai para a administração.',
    )
    expect(fraseDaRecusa('conflicting key value violates exclusion constraint "teacher_no_overlap"')).toBe(
      'Você já tem aula nesse horário.',
    )
    expect(fraseDaRecusa('a aula já começou')).toBe('Essa aula já começou — registre o desfecho com a administração.')
  })
})

describe('recusas determinísticas dizem o motivo (raise EXATOS das migrations)', () => {
  const casos: ReadonlyArray<readonly [string, string]> = [
    [
      'a professora tem este horário reservado por um contrato EM PAUSA (5f0e…) — primeiro dia de choque: 2026-11-03. Retome ou encerre aquele contrato antes de usar o horário',
      'Esse horário é de um contrato em pausa — escolha outro.',
    ],
    ['instância 5f0e7a3c-9b1d-4c2e-8a6f-1d2e3f4a5b6c não existe', 'Essa aula não existe mais.'],
    ['cancel_class só se aplica a contratos private_1on1', 'Essa ação só vale para aulas particulares.'],
    ['janela 5f0e… não existe', 'Essa janela já não existe — recarregue a página.'],
    ['período invertido (2026-11-05 → 2026-11-01)', 'O período está invertido: a data final vem antes da inicial.'],
    [
      'a professora já tem aula marcada nesse horário (2026-11-03 20:00) — nenhum aluno conseguiria reservar essa janela',
      'Você já tem aula marcada nesse horário — nenhum aluno conseguiria reservar essa janela.',
    ],
    [
      // issue #85 (migration 20261029000200): a janela medida nomeia a aula que encostaria
      'esse horário encosta na aula marcada da professora de 2026-11-03 10:30 America/Sao_Paulo — nenhum aluno conseguiria reservar essa janela; escolha outro horário',
      'Esse horário encosta na sua aula de 03/11 às 10:30 — nenhum aluno conseguiria reservar essa janela. Escolha outro horário.',
    ],
    [
      'duplicate key value violates unique constraint "reschedule_windows_teacher_slot_uniq"',
      'Você já publicou uma janela nesse horário.',
    ],
    [
      'new row for relation "teacher_weekly_availability" violates check constraint "tw_avail_order"',
      'O fim precisa vir depois do início. Janela que passa da meia-noite: divida em duas.',
    ],
    ['janela semanal 5f0e… não existe', 'Essa janela semanal já não existe — recarregue a página.'],
    ['defina o nível do aluno na ficha antes de gerar o plano', 'Defina o nível do aluno na ficha antes de gerar o plano.'],
    [
      // migration 20261029000100: a janela vem no relógio de quem publicou
      'esse horário encosta no horário publicado para reposição de 2026-11-03 19:00 America/Sao_Paulo — despublique antes ou escolha outro',
      'Esse horário encosta no seu horário de reposição publicado de 03/11 às 19:00 — despublique antes ou escolha outro.',
    ],
  ]
  it('cada uma sai com a frase que explica, nunca a genérica', () => {
    for (const [cru, frase] of casos) {
      expect(fraseDaRecusa(cru), cru).toBe(frase)
      expect(fraseDaRecusa(cru)).not.toBe(RECUSA_DESCONHECIDA)
    }
  })
})

describe('recusaParaTela — o que vai para a tela e o que vai para o log', () => {
  it('não mapeada: genérica na tela, texto cru só no log, tom de erro', () => {
    const log = vi.fn()
    const cru = 'duplicate key value violates unique constraint "x_pkey"'
    const tela = recusaParaTela({ message: cru }, 'Falha ao apontar', log)
    expect(tela).toBe(RECUSA_DESCONHECIDA)
    expect(tela.startsWith('Falha')).toBe(true)
    expect(tela).not.toContain('constraint')
    expect(log).toHaveBeenCalledTimes(1)
    expect(log.mock.calls[0]).toContain(cru)
    expect(tomDoAviso(tela)).toBe('erro')
  })

  it('mapeada: usa o contexto no lugar de "Falha" e não loga', () => {
    const log = vi.fn()
    expect(recusaParaTela({ message: 'aula não encontrada' }, 'Falha ao apontar', log)).toBe(
      'Falha ao apontar: Essa aula não existe mais.',
    )
    expect(recusaParaTela({ message: 'aula não encontrada' }, undefined, log)).toBe('Falha: Essa aula não existe mais.')
    expect(log).not.toHaveBeenCalled()
  })
})

describe('nada da professora confirma por ?msg= nem mostra erro cru', () => {
  const ler = (rel: string) => readFileSync(path.resolve(__dirname, '..', rel), 'utf8')
  const ARQUIVOS = [
    'src/app/teacher/actions.ts',
    'src/app/teacher/page.tsx',
    'src/app/teacher/alunos/[contract]/page.tsx',
    'src/app/teacher/remarcar/[instance]/page.tsx',
    'src/app/teacher/google/conectar/route.ts',
    'src/app/teacher/google/callback/route.ts',
  ]

  it('nenhum arquivo produz ou lê `msg` da URL', () => {
    for (const rel of ARQUIVOS) {
      const fonte = ler(rel)
      expect(fonte, rel).not.toMatch(/\bmsg=/)
      expect(fonte, rel).not.toMatch(/\bmsg\?:/)
      expect(fonte, rel).not.toContain('FlashMsg')
    }
  })

  it('o texto cru do erro só aparece em console.*, nunca numa frase para a tela', () => {
    for (const rel of ARQUIVOS) {
      const linhas = ler(rel)
        .split('\n')
        .filter((l) => !l.trim().startsWith('//') && !l.trim().startsWith('*'))
      for (const linha of linhas) {
        if (linha.includes('console.')) continue
        expect(linha, `${rel}: ${linha.trim()}`).not.toMatch(/\.message\b/)
        expect(linha, `${rel}: ${linha.trim()}`).not.toMatch(/\$\{\s*(?:error|err|e)\s*\}|String\((?:error|err|e)\)/)
      }
    }
  })

  it('as ações gravam o desfecho no cookie de flash', () => {
    expect(ler('src/app/teacher/actions.ts')).toContain('gravarFlash(')
    expect(ler('src/app/teacher/google/callback/route.ts')).toContain('cookieDoFlash(')
  })
})

describe('o toast pinta cada desfecho do M2 com o tom certo', () => {
  it('sucesso é verde; e-mail que não saiu e recusa são vermelhos', () => {
    expect(tomDoAviso('Aula cancelada. Os avisos ao aluno e à administração estão a caminho. ✅')).toBe('sucesso')
    expect(tomDoAviso('Aula remarcada. O e-mail ao aluno saiu; os demais avisos estão a caminho. ✅')).toBe('sucesso')
    expect(
      tomDoAviso('Aula remarcada. ⚠️ O e-mail ao aluno não saiu — avise-o por outro canal. A administração recebe o seu motivo.'),
    ).toBe('erro')
    expect(tomDoAviso(`Falha: ${fraseDaRecusa('Essa aula não é sua')}`)).toBe('erro')
  })
})

describe('a tela de remarcar não oferece o que a RPC recusa: horário que encosta em reposição publicada', () => {
  const slot = (iso: string, windowId: string | null = null) => ({ key: iso, startsAtUtc: iso, windowId })
  const H = (hhmm: string) => `2027-03-10T${hhmm}:00.000Z`
  const grade = [slot(H('09:00')), slot(H('09:30')), slot(H('10:00'), 'w1'), slot(H('10:30')), slot(H('10:45')), slot(H('11:00'))]

  it('mede a janela com o banco (60 min) e nunca menos que a aula movida (45)', () => {
    const fica = semEncostoEmJanela(grade, { janelas: [H('10:00')], medidaMin: 60 }, 45 * 60_000)
    expect(fica.map((s) => s.startsAtUtc)).toEqual([H('09:00'), H('11:00')])
  })

  it('sem medida do banco, a aula movida é a régua; bordas meia-abertas', () => {
    const fica = semEncostoEmJanela(grade, { janelas: [H('10:00')], medidaMin: null }, 45 * 60_000)
    expect(fica.map((s) => s.startsAtUtc)).toEqual([H('09:00'), H('10:45'), H('11:00')])
  })

  it('sem janela publicada, só o próprio horário publicado sai (nenhum aqui)', () => {
    expect(semEncostoEmJanela(grade, { janelas: [], medidaMin: 90 }, 45 * 60_000)).toHaveLength(5)
  })

  it('lerJanelasEMedida: lê as janelas futuras e a medida pela função do banco; falha de leitura é erro', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    // O cliente falso GRAVA cada elo com os argumentos: tirar o filtro da
    // professora, do estado ou do futuro — ou mandar outra professora à RPC —
    // esconderia horário válido na tela, e o teste tem de ver isso.
    const falso = (janelas: { data: unknown; error: { message: string } | null }, medida: { data: unknown; error: { message: string } | null }) => {
      const chamadas: unknown[][] = []
      const chain = {
        select: (...a: unknown[]) => (chamadas.push(['select', ...a]), chain),
        eq: (...a: unknown[]) => (chamadas.push(['eq', ...a]), chain),
        gt: async (...a: unknown[]) => (chamadas.push(['gt', ...a]), janelas),
      }
      const client = {
        from: (...a: unknown[]) => (chamadas.push(['from', ...a]), chain),
        rpc: async (...a: unknown[]) => (chamadas.push(['rpc', ...a]), medida),
      } as unknown as SupabaseClient
      return { client, chamadas }
    }
    const antes = Date.now()
    const ok = falso({ data: [{ starts_at_utc: H('10:00') }], error: null }, { data: 60, error: null })
    expect(await lerJanelasEMedida(ok.client, 't1')).toEqual({ ok: true, dado: { janelas: [H('10:00')], medidaMin: 60 } })
    expect(ok.chamadas.slice(0, 4)).toEqual([
      ['from', 'reschedule_windows'],
      ['select', 'starts_at_utc'],
      ['eq', 'teacher_id', 't1'],
      ['eq', 'state', 'publicada'],
    ])
    expect(ok.chamadas[4].slice(0, 2)).toEqual(['gt', 'starts_at_utc'])
    // o corte é "agora" (janela já passada não conta)
    expect(Math.abs(Date.parse(String(ok.chamadas[4][2])) - antes)).toBeLessThan(5_000)
    expect(ok.chamadas[5]).toEqual(['rpc', 'teacher_window_span_min', { p_teacher: 't1' }])

    const semMedida = falso({ data: [], error: null }, { data: null, error: null })
    expect(await lerJanelasEMedida(semMedida.client, 't1')).toEqual({ ok: true, dado: { janelas: [], medidaMin: null } })

    const falhou = falso({ data: null, error: { message: 'connection reset' } }, { data: 60, error: null })
    expect(await lerJanelasEMedida(falhou.client, 't1')).toEqual({ ok: false })
    const falhouMedida = falso({ data: [], error: null }, { data: null, error: { message: 'permission denied' } })
    expect(await lerJanelasEMedida(falhouMedida.client, 't1')).toEqual({ ok: false })
    expect(spy).toHaveBeenCalledTimes(2)
    spy.mockRestore()
  })
})

describe('aluno ou aula que não está mais com ela (404 da ficha e da remarcação)', () => {
  it('a tela diz o que pode ter havido e leva de volta às duas listas', () => {
    const html = renderToStaticMarkup(createElement(ForaDaLista))
    expect(html).toContain('Este aluno ou esta aula não está na sua lista.')
    expect(html).toContain('pausado ou encerrado')
    expect(html).toMatch(/<a [^>]*href="\/teacher\?aba=alunos"[^>]*>Seus alunos/)
    expect(html).toMatch(/<a [^>]*href="\/teacher\?aba=aulas"[^>]*>Suas aulas/)
  })
})

describe('a hora do aluno ao lado da dela', () => {
  // Sem o dia da semana, cuja abreviação muda com a versão do ICU.
  const dizer = (iso: string, dela: string, ...tz: string[]) =>
    horaDosAlunos(iso, dela, tz.map((iana_tz, i) => ({ display_name: ['Ana', 'Beto'][i], iana_tz })))
      .map((linha) => linha.replace(/: \S+, /, ': '))

  it('acompanha o horário de verão da cidade dele, com o dia', () => {
    // 21:00 em Cuiabá nos dois casos. Lisboa adianta o relógio em 28/03/2027.
    expect(dizer('2027-03-27T01:00:00Z', 'America/Cuiaba', 'Europe/Lisbon')).toEqual([
      'Aluno: 27/03 às 01:00 (horário de Lisboa)',
    ])
    expect(dizer('2027-03-31T01:00:00Z', 'America/Cuiaba', 'Europe/Lisbon')).toEqual([
      'Aluno: 31/03 às 02:00 (horário de Lisboa)',
    ])
  })

  it('cala quando o relógio dele marca o mesmo que o dela, e só nesse dia', () => {
    expect(dizer('2027-01-12T14:00:00Z', 'America/Cuiaba', 'America/Cuiaba')).toEqual([])
    // Outra cidade com a mesma hora: Nova York, no verão de lá, marca o mesmo que Cuiabá.
    expect(dizer('2027-07-13T14:00:00Z', 'America/Cuiaba', 'America/New_York')).toEqual([])
    expect(dizer('2027-01-12T14:00:00Z', 'America/Cuiaba', 'America/New_York')).toEqual([
      'Aluno: 12/01 às 09:00 (horário de Nova York)',
    ])
  })

  it('casal: uma linha para os dois no mesmo fuso, uma por pessoa em fusos diferentes', () => {
    expect(dizer('2027-01-12T14:00:00Z', 'America/Cuiaba', 'Europe/Lisbon', 'Europe/Lisbon')).toEqual([
      'Alunos: 12/01 às 14:00 (horário de Lisboa)',
    ])
    expect(dizer('2027-01-12T14:00:00Z', 'America/Cuiaba', 'Europe/Lisbon', 'America/Cuiaba')).toEqual([
      'Ana: 12/01 às 14:00 (horário de Lisboa)',
      'Beto: 12/01 às 10:00 (horário de Cuiabá)',
    ])
  })
})

describe('o efeito do banco vira frase, e a tela não decide', () => {
  const pessoa = { display_name: 'Ana', iana_tz: 'America/Cuiaba' }
  const frase = (efeito: string, students = [pessoa]) => impedimentoDaTroca({ efeito, min_notice_hours: 48, students })

  it('cada recusa do banco tem a sua frase, sem o código interno', () => {
    const recusas = ['contrato_inativo', 'ja_comecou', 'fora_do_aviso', 'nao_agendada', 'nao_remarcavel']
    const frases = recusas.map((r) => frase(r))
    expect(new Set(frases).size).toBe(recusas.length)
    for (const f of frases) expect(f).toMatch(/^[A-ZÀ-Ú][^_]+\.$/)
    expect(frase('fora_do_aviso')).toContain('menos de 48 h')
  })

  it('contrato renovado: em casal, a aula nova só é marcada depois que o contrato novo começa, e a frase diz', () => {
    expect(frase('contrato_inativo')).toContain('marca outra no contrato novo')
    const casal = frase('contrato_inativo', [pessoa, { ...pessoa, display_name: 'Beto' }])
    expect(casal).toContain('peça à administração para cancelar')
    expect(casal).toContain('só pode ser marcada depois que o contrato novo começar')
    expect(casal).not.toContain('marca outra')
  })

  it('efeito que libera, ou que a tela ainda não conhece, não fecha a lista: quem recusa é a troca', () => {
    expect(frase('remarcavel')).toBeNull()
    expect(frase('efeito_novo')).toBeNull()
  })

  it('sem aula não há o que ler; resposta que não é lista, ou que não traz todas, é falha de leitura', async () => {
    const rpc = vi.fn(async (): Promise<unknown> => ({ data: 45, error: null }))
    const client = { rpc } as unknown as SupabaseClient
    expect(await lerDetalhesDasAulas(client, [])).toEqual(new Map())
    expect(rpc).not.toHaveBeenCalled()
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(await lerDetalhesDasAulas(client, ['a1'])).toBeNull()
    expect(spy).toHaveBeenCalledTimes(1)
    // Aula pedida que não voltou ficaria na tela sem a hora do aluno e sem aviso.
    rpc.mockResolvedValue({ data: [{ instance_id: 'a1', efeito: 'remarcavel', min_notice_hours: 24, students: [pessoa] }], error: null })
    expect(await lerDetalhesDasAulas(client, ['a1', 'a2'])).toBeNull()
    expect((await lerDetalhesDasAulas(client, ['a1']))?.get('a1')?.students).toEqual([pessoa])
    spy.mockRestore()
  })
})

describe('carregarRemarcacao — a falha de leitura não vira "não vinculada" nem 404', () => {
  const ID = '5f0e7a3c-9b1d-4c2e-8a6f-1d2e3f4a5b6c'
  const PROF = { id: 't1', iana_tz: 'America/Cuiaba', display_name: 'Prof' }
  const AULA = {
    id: ID,
    starts_at_utc: '2099-01-01T12:00:00Z',
    ends_at_utc: '2099-01-01T13:00:00Z',
    state: 'scheduled',
    student_label: 'Aluno',
  }
  type Resp = { data: unknown; error: { message: string } | null }

  /** Cliente falso: cada tabela devolve a resposta combinada. */
  function falso(porTabela: Record<string, Resp>) {
    const lidas: string[] = []
    const client = {
      auth: { getUser: async () => ({ data: { user: { id: 'u1' } } }) },
      from: (tabela: string) => {
        lidas.push(tabela)
        const chain = {
          select: () => chain,
          eq: () => chain,
          maybeSingle: async () => porTabela[tabela],
        }
        return chain
      },
    } as unknown as SupabaseClient
    return { client, lidas }
  }

  it('lê as duas e devolve ok', async () => {
    const { client } = falso({
      teachers: { data: PROF, error: null },
      teacher_agenda: { data: AULA, error: null },
    })
    expect(await carregarRemarcacao(client, ID)).toEqual({ tipo: 'ok', professora: PROF, aula: AULA })
  })

  it('leu e não há professora: sem_vinculo', async () => {
    const { client } = falso({ teachers: { data: null, error: null }, teacher_agenda: { data: null, error: null } })
    expect(await carregarRemarcacao(client, ID)).toEqual({ tipo: 'sem_vinculo' })
  })

  it('leu e a aula não é visível (outra professora): nao_encontrada', async () => {
    const { client } = falso({ teachers: { data: PROF, error: null }, teacher_agenda: { data: null, error: null } })
    expect(await carregarRemarcacao(client, ID)).toEqual({ tipo: 'nao_encontrada' })
  })

  it('falha ao ler a professora: erro (e não sem_vinculo)', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { client } = falso({
      teachers: { data: null, error: { message: 'connection reset' } },
      teacher_agenda: { data: null, error: null },
    })
    expect(await carregarRemarcacao(client, ID)).toEqual({ tipo: 'erro' })
    // o texto cru vai para o log do servidor
    expect(spy).toHaveBeenCalled()
    spy.mockRestore()
  })

  it('falha ao ler a aula: erro (e não nao_encontrada)', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { client } = falso({
      teachers: { data: PROF, error: null },
      teacher_agenda: { data: null, error: { message: 'timeout' } },
    })
    expect(await carregarRemarcacao(client, ID)).toEqual({ tipo: 'erro' })
    spy.mockRestore()
  })

  it('sem usuário na sessão: sem_sessao, sem ler nada', async () => {
    const { lidas } = falso({})
    const semUsuario = {
      auth: { getUser: async () => ({ data: { user: null } }) },
      from: () => {
        lidas.push('lida')
        throw new Error('não deveria ler')
      },
    } as unknown as SupabaseClient
    expect(await carregarRemarcacao(semUsuario, ID)).toEqual({ tipo: 'sem_sessao' })
    expect(lidas).toEqual([])
  })

  it('GoTrue fora do ar (user null + erro de rede): erro, não sem_sessao', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const client = {
      auth: { getUser: async () => ({ data: { user: null }, error: { message: 'fetch failed', status: 502 } }) },
    } as unknown as SupabaseClient
    expect(await carregarRemarcacao(client, ID)).toEqual({ tipo: 'erro' })
    spy.mockRestore()
  })

  it('sessão ausente de verdade (AuthSessionMissingError): sem_sessao', async () => {
    const client = {
      auth: {
        getUser: async () => ({
          data: { user: null },
          error: { name: 'AuthSessionMissingError', message: 'Auth session missing!', status: 400 },
        }),
      },
    } as unknown as SupabaseClient
    expect(await carregarRemarcacao(client, ID)).toEqual({ tipo: 'sem_sessao' })
  })

  it('endereço que não é um id: nao_encontrada, sem ler nada', async () => {
    const { client, lidas } = falso({})
    expect(await carregarRemarcacao(client, 'nao-e-uuid')).toEqual({ tipo: 'nao_encontrada' })
    expect(lidas).toEqual([])
  })
})

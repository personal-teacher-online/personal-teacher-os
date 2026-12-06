// Issue #127 — `enqueue_student_stop_request`, a função SQL que o webhook da
// Meta chama quando um aluno manda palavra de parada ao número de envio
// (ADR-038, item 4: o "PARAR" não é ignorado; e-mail interno à admin, e quem
// decide é ela, pela ficha). Banco real, chamada direta: a função recebe o
// `event_id` da linha da inbox que o webhook gravou com a marca `parada`.
//
// O que se prova:
//   1. aluno achado pelo número (só dígitos, como o despachante manda; e o
//      celular do Brasil também sem o 9 da frente, que é como o WhatsApp
//      identifica número antigo): UM e-mail por admin, com a ficha; nada no
//      perfil nem no aluno muda; audit_log gravado;
//   2. dedupe por (wamid, admin) (Lei 6): a segunda chamada não repete quem
//      já tem o seu; admin com o perfil travado no envio fica de fora, a linha
//      fica pendente e a chamada seguinte completa só ela; linha da inbox já
//      apagada pelo expurgo ou sem a marca não vira aviso;
//   3. número de ninguém: avisa assim mesmo, sem aluno, com o número;
//   4. número em mais de uma ficha: avisa sem escolher aluno por palpite;
//   5. ACL: só service_role executa (e o texto da migration revoga
//      nominalmente, porque ACL no banco local é falso-verde);
//   6. a rede: a mensagem de parada que ficou pendente na inbox (a função
//      falhou e a Meta, com o 200, não reenvia) é avisada de novo pelo pg_cron;
//   7. o e-mail: no despachante só por e-mail, no catálogo de Ajustes e com
//      nome em português na tela de Mensagens; número sem ficha diz
//      "número não cadastrado: <número>", de professora ou da equipe diz de
//      quem é, de mais de uma ficha lista os nomes; o que fazer segue o
//      ADR-038 4(c);
//   8. o prazo: o texto e o número saem da linha do outbox no expurgo de 90
//      dias (contados do nascimento, enviada ou presa) e no expurgo por
//      telefone (apagar aluno), em que só celular perde ou ganha o 9.
//
// Régua da casa: arquivos rodam em PARALELO no mesmo banco. Todo wamid daqui
// leva o sufixo da rodada; a limpeza é só do que este arquivo criou.
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import type { Sql } from 'postgres'
import { DateTime } from 'luxon'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { createAuthUser, serviceClient } from './helpers/auth'
import { connect } from './helpers/db'
import { CHAVES_DO_CATALOGO, catalogoDeMensagens } from '@/data/admin/ajustes-mensagens'
import { NOME_DO_TEMPLATE } from '@/data/admin/mensagens-gramatica'
import { studentStopRequestEmail } from '@/lib/email/student-stop-request'
import { TEMPLATES } from '@/lib/outbox/dispatch'

vi.mock('server-only', () => ({}))

const RODADA = crypto.randomUUID().slice(0, 8)
const TEMPLATE = 'student-stop-request'

let sql: Sql
let adminId: string
const wamids: string[] = []
/** logins de ALUNO criados aqui (apagados no fim) */
const usuarios: string[] = []
const alunos: string[] = []
const professoras: string[] = []

beforeAll(async () => {
  sql = connect(2)
  adminId = await createAuthUser(sql, 'admin', 'Admin do aviso de parada')
})
afterAll(async () => {
  for (const w of wamids) {
    await sql`delete from notification_outbox where dedupe_key like ${`${TEMPLATE}:${w}:%`}`
    await sql`delete from webhook_inbox where source = 'meta' and event_id = ${`${w}:message`}`
  }
  if (alunos.length) await sql`delete from students where id = any(${alunos})`
  if (professoras.length) {
    // a professora nasce com vigência inicial (20261205000100), e a FK não tem cascade
    await sql`delete from teacher_rate_periods where teacher_id = any(${professoras})`
    await sql`delete from teachers where id = any(${professoras})`
  }
  // só os logins de aluno: admin criada aqui pode ter recebido aviso enfileirado
  // por outro arquivo em paralelo (o outbox a referencia), como nos vizinhos
  if (usuarios.length) await sql`delete from auth.users where id = any(${usuarios})`
  await sql.end()
})

function wamid(): string {
  const w = `wamid.PARADA${RODADA}${crypto.randomUUID().replace(/-/g, '')}`
  wamids.push(w)
  return w
}

/** Celular fictício do Brasil (+55 65 9000X-XXXX), só dígitos, com o 9. */
function numero(): string {
  return `55659000${String(Math.floor(Math.random() * 100_000)).padStart(5, '0')}`
}

/** Um aluno com login cujo perfil tem o número dado (E.164 com +). */
async function alunoCom(e164: string, nome: string): Promise<{ perfil: string; aluno: string }> {
  const perfil = await createAuthUser(sql, 'student', nome, { whatsapp: e164 })
  usuarios.push(perfil)
  const [a] = await sql`
    insert into students (display_name, iana_tz, tz_confirmed, profile_id)
    values (${nome}, 'America/Cuiaba', true, ${perfil})
    returning id`
  alunos.push(a.id as string)
  return { perfil, aluno: a.id as string }
}

/** A linha da inbox como o webhook a grava para um pedido de parada (com a marca). */
async function naInbox(w: string, message: Record<string, unknown>, marca: Record<string, unknown> | null): Promise<void> {
  const payload = marca ? { message, parada: marca } : { message }
  await sql`
    insert into webhook_inbox (source, event_id, payload)
    values ('meta', ${`${w}:message`}, ${sql.json(payload as never)})
    on conflict (source, event_id) do nothing`
}

/** O webhook gravou o pedido de parada de `de` com `texto` e chamou a função pelo event_id. */
async function chamar(w: string, de: string, texto: string): Promise<number> {
  await naInbox(w, { id: w, from: de, type: 'text', text: { body: texto } }, { texto })
  return rpc(w)
}
async function rpc(w: string): Promise<number> {
  const [r] = await sql`select public.enqueue_student_stop_request(${`${w}:message`}) as n`
  return r.n as number
}
async function inboxDe(w: string): Promise<{ processed_at: Date | null; error: string | null } | undefined> {
  const [r] = await sql`
    select processed_at, error from webhook_inbox where source = 'meta' and event_id = ${`${w}:message`}`
  return r as { processed_at: Date | null; error: string | null } | undefined
}

interface Aviso {
  channel: string
  template: string
  recipient_profile_id: string
  payload: Record<string, unknown>
  sent_at: Date | null
}
async function avisos(w: string): Promise<Aviso[]> {
  return (await sql`
    select channel, template, recipient_profile_id, payload, sent_at
      from notification_outbox
     where dedupe_key like ${`${TEMPLATE}:${w}:%`}
     order by recipient_profile_id`) as unknown as Aviso[]
}

async function auditoriaDe(w: string): Promise<Array<{ actor: string | null; entity: string; diff: Record<string, unknown> }>> {
  return (await sql`
    select actor, entity, diff from audit_log
     where action = 'enqueue_student_stop_request' and entity_id = ${w}`) as unknown as Array<{
    actor: string | null
    entity: string
    diff: Record<string, unknown>
  }>
}

describe('#127 · enqueue_student_stop_request', () => {
  it('aluno do número: um e-mail por admin, com a ficha e o texto; perfil e aluno intactos; audit_log', async () => {
    const de = numero()
    const { perfil, aluno } = await alunoCom(`+${de}`, 'Aluna que pediu para parar')
    const [perfilAntes] = await sql`select * from profiles where id = ${perfil}`
    const [alunoAntes] = await sql`select * from students where id = ${aluno}`

    const w = wamid()
    const n = await chamar(w, de, 'PARAR')

    // a contagem de admins não se crava: outros arquivos criam admins em paralelo
    const linhas = await avisos(w)
    expect(n).toBe(linhas.length)
    const meu = linhas.filter((l) => l.recipient_profile_id === adminId)
    expect(meu).toHaveLength(1)
    expect(meu[0]).toMatchObject({ channel: 'email', template: TEMPLATE, sent_at: null })
    expect(meu[0].payload).toMatchObject({
      student_id: aluno,
      student_name: 'Aluna que pediu para parar',
      alunos_com_o_numero: 1,
      whatsapp_e164: `+${de}`,
      texto: 'PARAR',
      wamid: w,
    })
    // só admins recebem
    const papeis = await sql`
      select distinct role::text as role from profiles
       where id = any(${linhas.map((l) => l.recipient_profile_id)})`
    expect(papeis.map((p) => p.role)).toEqual(['admin'])

    expect((await sql`select * from profiles where id = ${perfil}`)[0]).toEqual(perfilAntes)
    expect((await sql`select * from students where id = ${aluno}`)[0]).toEqual(alunoAntes)

    const trilha = await auditoriaDe(w)
    expect(trilha).toHaveLength(1)
    expect(trilha[0].entity).toBe('notification_outbox')
    expect(trilha[0].diff).toMatchObject({ student_id: aluno, alunos_com_o_numero: 1, avisos: linhas.length })

    // toda admin tem o seu: a própria função fecha a linha da inbox
    expect(await inboxDe(w)).toMatchObject({ error: null })
    expect((await inboxDe(w))?.processed_at).not.toBeNull()
  })

  it('dedupe por (wamid, admin): a segunda chamada não repete o aviso de quem já tem o seu', async () => {
    const w = wamid()
    const de = numero()
    const n1 = await chamar(w, de, 'PARAR')
    expect(n1).toBeGreaterThan(0)
    const antes = await avisos(w)
    // a contagem de admins não se crava: outro arquivo pode criar admin entre as
    // duas chamadas, e ela ganha o seu (a chave é por admin); quem já tinha, não
    const n2 = await rpc(w)
    const depois = await avisos(w)
    expect(depois).toHaveLength(antes.length + n2)
    for (const a of antes) {
      expect(depois.filter((d) => d.recipient_profile_id === a.recipient_profile_id), a.recipient_profile_id).toHaveLength(1)
    }
    expect(await auditoriaDe(w)).toHaveLength(n2 > 0 ? 2 : 1)
  })

  it('admin com o perfil travado no instante do envio fica de fora; a linha fica pendente e a chamada seguinte completa só ela', async () => {
    const adminB = await createAuthUser(sql, 'admin', 'Admin com a ficha travada')
    const w = wamid()
    const de = numero()
    const trava = connect(1)
    try {
      await trava.begin(async (tx) => {
        await tx`select id from profiles where id = ${adminB} for update`
        await chamar(w, de, 'PARAR')
      })
    } finally {
      await trava.end()
    }
    const primeira = await avisos(w)
    expect(primeira.filter((a) => a.recipient_profile_id === adminId)).toHaveLength(1)
    expect(primeira.filter((a) => a.recipient_profile_id === adminB)).toHaveLength(0)
    const pendente = await inboxDe(w)
    expect(pendente?.processed_at).toBeNull()
    expect(pendente?.error).toContain('incompleto')

    await rpc(w)
    const segunda = await avisos(w)
    expect(segunda.filter((a) => a.recipient_profile_id === adminB)).toHaveLength(1)
    expect(segunda.filter((a) => a.recipient_profile_id === adminId), 'sem duplicar a primeira').toHaveLength(1)
    expect((await inboxDe(w))?.processed_at).not.toBeNull()
  })

  it('linha da inbox já apagada (expurgo) antes da função: nenhum aviso, devolve 0', async () => {
    const w = wamid()
    await naInbox(w, { id: w, from: numero(), type: 'text', text: { body: 'PARAR' } }, { texto: 'PARAR' })
    await sql`delete from webhook_inbox where source = 'meta' and event_id = ${`${w}:message`}`
    expect(await rpc(w)).toBe(0)
    expect(await avisos(w)).toHaveLength(0)
  })

  it('linha sem a marca de parada do webhook: nenhum aviso, devolve 0, a linha fica como estava', async () => {
    const w = wamid()
    await naInbox(w, { id: w, from: numero(), type: 'text', text: { body: 'Cancelar' } }, null)
    const antes = await inboxDe(w)
    expect(await rpc(w)).toBe(0)
    expect(await avisos(w)).toHaveLength(0)
    expect(await inboxDe(w)).toEqual(antes)
  })

  it('o texto do aviso é o da marca gravada (o de um toque em botão também)', async () => {
    const w = wamid()
    await naInbox(w, { id: w, from: numero(), type: 'button', button: { text: 'Parar', payload: 'x' } }, { texto: 'Parar' })
    await rpc(w)
    const [meu] = (await avisos(w)).filter((l) => l.recipient_profile_id === adminId)
    expect(meu.payload).toMatchObject({ texto: 'Parar' })
  })

  it('número que não é de nenhum aluno: avisa a admin mesmo assim, sem aluno e com o número', async () => {
    const w = wamid()
    const de = numero()
    await chamar(w, de, 'não quero mais receber')
    const meu = (await avisos(w)).filter((l) => l.recipient_profile_id === adminId)
    expect(meu).toHaveLength(1)
    expect(meu[0].payload).toMatchObject({
      student_id: null,
      student_name: null,
      alunos_com_o_numero: 0,
      whatsapp_e164: `+${de}`,
      texto: 'não quero mais receber',
    })
  })

  it('celular do Brasil sem o 9 da frente (como o WhatsApp manda número antigo) acha o aluno', async () => {
    // o 9 só volta em celular (8 dígitos começando com 6 a 9): a faixa fictícia
    // 9000X não serve aqui, a 99999-XXXX sim (livre no banco, conferido)
    let de = ''
    for (;;) {
      de = `556599999${String(Math.floor(Math.random() * 10_000)).padStart(4, '0')}`
      const [{ n }] = await sql`
        select count(*)::int as n from profiles
         where regexp_replace(coalesce(whatsapp_e164, ''), '[^0-9]', '', 'g') in (${de}, ${de.slice(0, 4) + de.slice(5)})`
      if (n === 0) break
    }
    const { aluno } = await alunoCom(`+${de}`, 'Aluna de número antigo')
    const semONove = de.slice(0, 4) + de.slice(5)
    const w = wamid()
    await chamar(w, semONove, 'stop')
    const meu = (await avisos(w)).filter((l) => l.recipient_profile_id === adminId)
    expect(meu[0].payload).toMatchObject({ student_id: aluno, alunos_com_o_numero: 1 })
  })

  it('fixo do Brasil (8 dígitos começando com 2 a 5) não ganha o 9: não casa com o celular de outra pessoa', async () => {
    const assinante = `3${String(Math.floor(Math.random() * 10_000_000)).padStart(7, '0')}`
    await alunoCom(`+55659${assinante}`, 'Aluna do celular parecido')
    const w = wamid()
    await chamar(w, `5565${assinante}`, 'PARAR')
    const meu = (await avisos(w)).filter((l) => l.recipient_profile_id === adminId)
    expect(meu[0].payload).toMatchObject({ student_id: null, alunos_com_o_numero: 0 })
  })

  it('celular de outra pessoa não perde o 9 para casar com o FIXO de uma ficha', async () => {
    let assinante = ''
    for (;;) {
      assinante = `3${String(Math.floor(Math.random() * 10_000_000)).padStart(7, '0')}`
      const [{ n }] = await sql`
        select count(*)::int as n from profiles
         where regexp_replace(coalesce(whatsapp_e164, ''), '[^0-9]', '', 'g')
               in (${`5565${assinante}`}, ${`55659${assinante}`})`
      if (n === 0) break
    }
    await alunoCom(`+5565${assinante}`, 'Aluna do telefone fixo')
    const w = wamid()
    await chamar(w, `55659${assinante}`, 'PARAR')
    const meu = (await avisos(w)).filter((l) => l.recipient_profile_id === adminId)
    expect(meu[0].payload).toMatchObject({ student_id: null, alunos_com_o_numero: 0 })
  })

  it('número em mais de uma ficha: avisa sem escolher aluno por palpite, com os nomes das fichas', async () => {
    const de = numero()
    await alunoCom(`+${de}`, 'Irmã mais velha')
    await alunoCom(`+${de}`, 'Irmã mais nova')
    const w = wamid()
    await chamar(w, de, 'sair')
    const meu = (await avisos(w)).filter((l) => l.recipient_profile_id === adminId)
    expect(meu[0].payload).toMatchObject({
      student_id: null,
      student_name: null,
      alunos_com_o_numero: 2,
      alunos_nomes: ['Irmã mais nova', 'Irmã mais velha'],
    })
  })

  it('número de professora: diz que é dela, com o nome; de admin: equipe; de ninguém: nenhum dos dois', async () => {
    const daProfa = numero()
    const perfilProfa = await createAuthUser(sql, 'teacher', 'Profa. Inventada', { whatsapp: `+${daProfa}` })
    usuarios.push(perfilProfa)
    const [t] = await sql`
      insert into teachers (hourly_rate_cents, profile_id, display_name)
      values (10000, ${perfilProfa}, 'Profa. Inventada')
      returning id`
    professoras.push(t.id as string)
    const w1 = wamid()
    await chamar(w1, daProfa, 'PARAR')
    const [p1] = (await avisos(w1)).filter((l) => l.recipient_profile_id === adminId)
    expect(p1.payload).toMatchObject({ alunos_com_o_numero: 0, equipe: 'professora', equipe_nome: 'Profa. Inventada' })

    const daEquipe = numero()
    await createAuthUser(sql, 'admin', 'Admin com WhatsApp', { whatsapp: `+${daEquipe}` })
    const w2 = wamid()
    await chamar(w2, daEquipe, 'PARAR')
    const [p2] = (await avisos(w2)).filter((l) => l.recipient_profile_id === adminId)
    expect(p2.payload).toMatchObject({ alunos_com_o_numero: 0, equipe: 'equipe', equipe_nome: null })

    const w3 = wamid()
    await chamar(w3, numero(), 'PARAR')
    const [p3] = (await avisos(w3)).filter((l) => l.recipient_profile_id === adminId)
    expect(p3.payload).toMatchObject({ alunos_com_o_numero: 0, equipe: null, equipe_nome: null })
  })

  it('sem wamid ou sem número: recusa (o webhook anota o erro na linha da inbox)', async () => {
    const semId = wamid()
    await naInbox(semId, { from: numero(), type: 'text', text: { body: 'PARAR' } }, { texto: 'PARAR' })
    await expect(rpc(semId)).rejects.toThrow(/wamid/)
    await expect(chamar(wamid(), '+', 'PARAR')).rejects.toThrow(/número/)
  })
})

describe('#127 · a rede: meta_retry_pending_stop_requests (pg_cron, 5 min)', () => {
  /** Uma mensagem de parada pendente na inbox, como o webhook a deixa quando a função falha. */
  async function pendente(
    w: string,
    message: Record<string, unknown>,
    haMinutos: number,
    parada = true,
  ): Promise<void> {
    // `parada: { texto }` é a marca que o webhook grava ao detectar o pedido
    const corpo = (message.text as { body?: string } | undefined)?.body ?? ''
    const payload = parada ? { message, parada: { texto: corpo } } : { message }
    await sql`
      insert into webhook_inbox (source, event_id, payload, error, received_at)
      values ('meta', ${`${w}:message`}, ${sql.json(payload as never)},
              'aviso de parada não enfileirado: banco fora do ar',
              now() - make_interval(mins => ${haMinutos}))`
  }
  async function linha(w: string) {
    const [r] = await sql`
      select processed_at, error from webhook_inbox where source = 'meta' and event_id = ${`${w}:message`}`
    return r as { processed_at: Date | null; error: string | null }
  }

  afterAll(async () => {
    for (const w of wamids) await sql`delete from webhook_inbox where source = 'meta' and event_id = ${`${w}:message`}`
  })

  it('a pendente enfileira o aviso e fecha; a que não pode reescreve o erro e espera; a recém-chegada fica com o webhook', async () => {
    const boa = wamid()
    const de = numero()
    await pendente(boa, { id: boa, from: de, type: 'text', text: { body: 'PARAR' } }, 10)
    const semNumero = wamid()
    await pendente(semNumero, { id: semNumero, type: 'text', text: { body: 'PARAR' } }, 10)
    const nova = wamid()
    await pendente(nova, { id: nova, from: numero(), type: 'text', text: { body: 'PARAR' } }, 0)

    await sql`select public.meta_retry_pending_stop_requests()`

    expect(await linha(boa)).toMatchObject({ error: null })
    expect((await linha(boa)).processed_at).not.toBeNull()
    const meu = (await avisos(boa)).filter((l) => l.recipient_profile_id === adminId)
    expect(meu).toHaveLength(1)
    expect(meu[0].payload).toMatchObject({ whatsapp_e164: `+${de}`, texto: 'PARAR' })

    const falha = await linha(semNumero)
    expect(falha.processed_at).toBeNull()
    expect(falha.error).toContain('sem o número')
    expect(await avisos(semNumero)).toHaveLength(0)

    expect((await linha(nova)).processed_at).toBeNull()
    expect(await avisos(nova)).toHaveLength(0)

    // a segunda rodada não repete o aviso de quem já foi avisado
    await sql`select public.meta_retry_pending_stop_requests()`
    expect((await avisos(boa)).filter((l) => l.recipient_profile_id === adminId)).toHaveLength(1)
  })

  it('mensagem pendente SEM a marca de parada do webhook não vira aviso, e a linha fica como estava', async () => {
    const w = wamid()
    const recado = { id: w, from: numero(), type: 'text', text: { body: 'Oi! Posso trocar a aula de quinta?' } }
    await pendente(w, recado, 10, false)
    const antes = await linha(w)
    await sql`select public.meta_retry_pending_stop_requests()`
    expect(await avisos(w)).toHaveLength(0)
    expect(await linha(w)).toEqual(antes)
  })

  it('está no pg_cron a cada 5 minutos e ninguém de fora executa', async () => {
    const [job] = await sql`
      select schedule, command from cron.job where jobname = 'meta-retry-pending-stop-requests'`
    expect(job.schedule).toBe('*/5 * * * *')
    expect(job.command).toContain('meta_retry_pending_stop_requests')
    const [acl] = await sql`
      select has_function_privilege('anon', 'public.meta_retry_pending_stop_requests()', 'execute') as anon,
             has_function_privilege('authenticated', 'public.meta_retry_pending_stop_requests()', 'execute') as authenticated,
             has_function_privilege('service_role', 'public.meta_retry_pending_stop_requests()', 'execute') as service_role`
    expect(acl).toEqual({ anon: false, authenticated: false, service_role: false })
  })
})

describe('#127 · o texto e o número do pedido têm prazo (ADR-038, item 3)', () => {
  /** Uma linha do aviso, como a função enfileira, nascida há `dias`; enviada logo depois ou presa. */
  async function aviso(w: string, de: string, dias: number, enviada: boolean): Promise<string> {
    const payload = { student_id: null, alunos_com_o_numero: 0, whatsapp_e164: `+${de}`, texto: 'PARAR', wamid: w }
    const [r] = await sql`
      insert into notification_outbox (channel, template, recipient_profile_id, payload, dedupe_key, created_at)
      values ('email', ${TEMPLATE}, ${adminId}, ${sql.json(payload)}, ${`${TEMPLATE}:${w}:${adminId}`},
              now() - make_interval(days => ${dias}))
      returning id`
    if (enviada) {
      await sql`update notification_outbox set sent_at = now() - make_interval(days => ${dias}) where id = ${r.id}`
    }
    return r.id as string
  }
  async function payloadDe(id: string): Promise<Record<string, unknown>> {
    const [r] = await sql`select payload from notification_outbox where id = ${id}`
    return r.payload as Record<string, unknown>
  }

  it('purge_evolution_inbox tira texto e número de quem nasceu há mais de 90 dias, enviada ou PRESA; a recente fica', async () => {
    const velha = await aviso(wamid(), numero(), 120, true)
    const presaVelha = await aviso(wamid(), numero(), 120, false)
    const recente = await aviso(wamid(), numero(), 5, true)

    const [r] = await sql`select public.purge_evolution_inbox(90) as n`
    expect(Number(r.n)).toBeGreaterThanOrEqual(2)

    for (const id of [velha, presaVelha]) {
      const p = await payloadDe(id)
      expect(p, id).not.toHaveProperty('texto')
      expect(p, id).not.toHaveProperty('whatsapp_e164')
      expect(p, id).toMatchObject({ alunos_com_o_numero: 0 })
    }
    expect(await payloadDe(recente)).toMatchObject({ texto: 'PARAR' })
  })

  it('admin_purge_evolution_by_phone tira texto e número das linhas daquele telefone (com e sem o 9); as dos outros ficam', async () => {
    const de = `556599999${String(Math.floor(Math.random() * 10_000)).padStart(4, '0')}`
    const semNove = de.slice(0, 4) + de.slice(5)
    const doNumero = await aviso(wamid(), de, 3, true)
    const doNumeroSemNove = await aviso(wamid(), semNove, 3, false)
    const deOutro = await aviso(wamid(), numero(), 3, true)

    const { data: n, error } = await serviceClient().rpc('admin_purge_evolution_by_phone', { p_phone: `+${de}` })
    expect(error).toBeNull()
    expect(Number(n)).toBeGreaterThanOrEqual(2)

    for (const id of [doNumero, doNumeroSemNove]) {
      const p = await payloadDe(id)
      expect(p).not.toHaveProperty('texto')
      expect(p).not.toHaveProperty('whatsapp_e164')
    }
    expect(await payloadDe(deOutro)).toMatchObject({ texto: 'PARAR' })
  })

  it('por telefone, só celular perde ou ganha o 9: o "celular" de fixo não limpa o fixo de outra pessoa, e o número antigo limpa o novo', async () => {
    // assinante de fixo (começa com 3): 5565 3XXXXXXX é de uma pessoa; 5565 9 3XXXXXXX não é celular dela
    const assinante = `3${String(Math.floor(Math.random() * 10_000_000)).padStart(7, '0')}`
    const doFixo = await aviso(wamid(), `5565${assinante}`, 3, true)
    const { error: e1 } = await serviceClient().rpc('admin_purge_evolution_by_phone', { p_phone: `+55659${assinante}` })
    expect(e1).toBeNull()
    expect(await payloadDe(doFixo), 'o fixo de outra pessoa ficou').toMatchObject({ texto: 'PARAR' })

    // celular antigo (8 dígitos começando com 9, sem o 9 da frente): limpa a linha do número com o 9
    const antigo = `55659999${String(Math.floor(Math.random() * 10_000)).padStart(4, '0')}`
    const comONove = antigo.slice(0, 4) + '9' + antigo.slice(4)
    const doCelular = await aviso(wamid(), comONove, 3, true)
    const { error: e2 } = await serviceClient().rpc('admin_purge_evolution_by_phone', { p_phone: `+${antigo}` })
    expect(e2).toBeNull()
    expect(await payloadDe(doCelular)).not.toHaveProperty('texto')
  })

  it('as duas portas de expurgo seguem com a ACL de antes, reemitida no texto da migration', () => {
    const dir = join(process.cwd(), 'supabase/migrations')
    const arquivo = readdirSync(dir).find((f) => f.endsWith('_student_stop_request.sql'))!
    const texto = readFileSync(join(dir, arquivo), 'utf8').replace(/\s+/g, ' ')
    expect(texto).toContain('revoke execute on function public.purge_evolution_inbox(int) from public, anon, authenticated;')
    expect(texto).toContain('grant execute on function public.purge_evolution_inbox(int) to service_role;')
    expect(texto).toContain('revoke execute on function public.admin_purge_evolution_by_phone(text) from public, anon;')
    expect(texto).toContain(
      'grant execute on function public.admin_purge_evolution_by_phone(text) to authenticated, service_role;',
    )
  })
})

describe('#127 · ACL de enqueue_student_stop_request', () => {
  it('só service_role executa', async () => {
    const [acl] = await sql`
      select has_function_privilege('anon', p.oid, 'execute') as anon,
             has_function_privilege('authenticated', p.oid, 'execute') as authenticated,
             has_function_privilege('service_role', p.oid, 'execute') as service_role
        from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'public' and p.oid = 'public.enqueue_student_stop_request(text)'::regprocedure`
    expect(acl).toEqual({ anon: false, authenticated: false, service_role: true })
  })

  it('o texto da migration revoga de public, anon e authenticated nominalmente (ACL local é falso-verde)', () => {
    const dir = join(process.cwd(), 'supabase/migrations')
    const arquivo = readdirSync(dir).find((f) => f.endsWith('_student_stop_request.sql'))
    expect(arquivo, 'migration da #127').toBeTruthy()
    const texto = readFileSync(join(dir, arquivo!), 'utf8').replace(/\s+/g, ' ')
    expect(texto).toContain(
      'revoke execute on function public.enqueue_student_stop_request(text) from public, anon, authenticated;',
    )
    expect(texto).toContain('grant execute on function public.enqueue_student_stop_request(text) to service_role;')
  })
})

describe('#127 · o e-mail student-stop-request', () => {
  it('o despachante sabe mandar, SÓ por e-mail', () => {
    expect(TEMPLATES[TEMPLATE]?.email).toBeTypeOf('function')
    expect(TEMPLATES[TEMPLATE]?.text).toBeUndefined()
  })

  it('está no catálogo de Ajustes (só e-mail) e tem nome em português na tela de Mensagens', () => {
    expect(CHAVES_DO_CATALOGO).toContain(TEMPLATE)
    const nome = 'Aluno pediu para parar (aviso interno)'
    expect(NOME_DO_TEMPLATE[TEMPLATE]).toBe(nome)
    const m = catalogoDeMensagens(DateTime.now())
      .flatMap((b) => b.mensagens)
      .find((x) => x.nome === nome)
    expect(m?.canais).toEqual(['E-mail'])
    expect(m?.assunto).toBe('Marina pediu para parar de receber mensagens')
  })

  const base = {
    firstName: 'Dona',
    studentId: null,
    studentName: null,
    alunosComONumero: 0,
    alunosNomes: [] as string[],
    equipe: null,
    equipeNome: null,
    whatsappE164: '+5565900090009',
    texto: 'PARAR',
    appUrl: 'https://app.exemplo.com',
  }

  it('aluno identificado: nome no assunto e botão para a ficha', () => {
    const e = studentStopRequestEmail({
      ...base,
      studentId: '00000000-0000-0000-0000-0000000000cc',
      studentName: 'Aluna Inventada',
      alunosComONumero: 1,
    })
    expect(e.subject).toBe('Aluna Inventada pediu para parar de receber mensagens')
    expect(e.html).toContain('https://app.exemplo.com/admin/alunos/00000000-0000-0000-0000-0000000000cc')
    expect(e.html).toContain('PARAR')
  })

  it('o que fazer segue o ADR-038 4(c): ainda hoje, falar pelo atendimento ou apagar o número; manter não é opção', () => {
    const e = studentStopRequestEmail(base)
    expect(e.html).toContain('Ainda hoje')
    expect(e.html).toContain('pelo atendimento')
    expect(e.html).toContain('apague o número na ficha')
    expect(e.html).toContain('não é permitido pelo WhatsApp')
    expect(e.html).not.toContain('decisão sua')
  })

  it('número sem ficha: "número não cadastrado: <número>" e botão para a lista', () => {
    const e = studentStopRequestEmail({ ...base, texto: '<b>stop</b>' })
    expect(e.subject).toContain('+5565900090009')
    expect(e.html).toContain('Número não cadastrado: <strong>+5565900090009</strong>')
    expect(e.html).toContain('href="https://app.exemplo.com/admin/alunos"')
    expect(e.html, 'o texto do aluno é escapado').toContain('&lt;b&gt;stop&lt;/b&gt;')
  })

  it('número em mais de uma ficha: lista os nomes das fichas, sem escolher aluno', () => {
    const e = studentStopRequestEmail({
      ...base,
      alunosComONumero: 2,
      alunosNomes: ['Irmã mais nova', 'Irmã mais velha'],
    })
    expect(e.html).toContain('está em mais de uma ficha')
    expect(e.html).toContain('<strong>Irmã mais nova</strong>, <strong>Irmã mais velha</strong>')
    expect(e.html).not.toContain('não cadastrado')
  })

  it('número de professora: diz de quem é, com o nome', () => {
    const e = studentStopRequestEmail({ ...base, equipe: 'professora', equipeNome: 'Profa. Inventada' })
    expect(e.html).toContain('Número de professora: <strong>Profa. Inventada</strong>')
    expect(e.html).toContain('href="https://app.exemplo.com/admin/professoras"')
    expect(e.html).not.toContain('não cadastrado')
  })

  it('número da equipe: diz que é da equipe', () => {
    const e = studentStopRequestEmail({ ...base, equipe: 'equipe' })
    expect(e.html).toContain('Número da equipe: <strong>+5565900090009</strong>')
    expect(e.html).not.toContain('não cadastrado')
  })

  it('depois do expurgo (sem texto e sem número) o e-mail não sai com buraco', () => {
    const e = studentStopRequestEmail({ ...base, whatsappE164: '', texto: '' })
    expect(e.html).toContain('(número apagado)')
    expect(e.html).toContain('(mensagem apagada)')
    expect(e.subject).toContain('número apagado')
  })
})

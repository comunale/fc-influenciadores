import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach } from 'vitest'
import type { Client } from 'pg'
import {
  temBanco, conectar, idDoPapel, virar, virarDono, criarCupom,
  vendedorDaLojaDo, vendedorDeOutraLoja, deveFalhar,
} from './db'

/**
 * Regras de permissão como o banco as aplica de verdade (RLS, gatilhos e
 * constraints). É a camada que vale mesmo quando alguém ignora a tela e a API.
 *
 * Cada teste roda em transação com ROLLBACK: nada sobrevive.
 */

const d = temBanco ? describe : describe.skip

d('permissoes no banco', () => {
  let client: Client
  let admin: string
  let finance: string
  let lojista: string

  beforeAll(async () => {
    client = await conectar()
    admin = await idDoPapel(client, 'admin')
    finance = await idDoPapel(client, 'finance')
    lojista = await idDoPapel(client, 'moderator')
  })

  afterAll(async () => { await client?.end() })

  beforeEach(async () => { await client.query('begin') })
  afterEach(async () => { await client.query('rollback') })

  // ── LOJISTA ────────────────────────────────────────────────────────────────

  describe('lojista', () => {
    it('valida cupom no balcao com vendedor da propria loja', async () => {
      const vendedor = await vendedorDaLojaDo(client, lojista)
      const cupom = await criarCupom(client)
      await virar(client, lojista)

      const { rowCount } = await client.query(
        `update public.coupons set status='used', used_at=now(),
                used_by_admin='Loja', seller_id=$2 where id=$1`,
        [cupom, vendedor]
      )
      expect(rowCount).toBe(1)
    })

    it('nao valida sem escolher vendedor', async () => {
      const cupom = await criarCupom(client)
      await virar(client, lojista)

      await deveFalhar(
        () => client.query(`update public.coupons set status='used', used_at=now() where id=$1`, [cupom]),
        /Escolha o vendedor/i
      )
    })

    it('nao usa vendedor de outra loja', async () => {
      const intruso = await vendedorDeOutraLoja(client, lojista)
      const cupom = await criarCupom(client)
      await virar(client, lojista)

      await deveFalhar(
        () => client.query(
          `update public.coupons set status='used', used_at=now(), seller_id=$2 where id=$1`,
          [cupom, intruso]
        ),
        /Vendedor invalido/i
      )
    })

    it('nao marca conferido', async () => {
      const cupom = await criarCupom(client, { status: 'used' })
      await virar(client, lojista)

      await deveFalhar(
        () => client.query(`update public.coupons set verified=true, invoice_number='NF-1' where id=$1`, [cupom]),
        /Apenas administradores/i
      )
    })

    it('nao marca pago', async () => {
      const cupom = await criarCupom(client, { status: 'used', verified: true, invoiceNumber: 'NF-1' })
      await virar(client, lojista)

      await deveFalhar(
        () => client.query(`update public.coupons set paid=true where id=$1`, [cupom]),
        /Apenas administradores/i
      )
    })

    it('nao altera dados do cliente', async () => {
      const cupom = await criarCupom(client)
      await virar(client, lojista)

      await deveFalhar(
        () => client.query(`update public.coupons set customer_name='Outro Nome' where id=$1`, [cupom]),
        /Apenas administradores/i
      )
    })

    it('nao exclui cupom', async () => {
      const cupom = await criarCupom(client)
      await virar(client, lojista)

      const { rowCount } = await client.query('delete from public.coupons where id=$1', [cupom])
      expect(rowCount).toBe(0) // a RLS simplesmente nao enxerga a linha para apagar
    })
  })

  // ── FINANCEIRO ─────────────────────────────────────────────────────────────

  describe('financeiro', () => {
    it('preenche NF e confere; marcar pago cupom a cupom fica por conta da tela do Financeiro, nao do banco', async () => {
      // O banco AINDA aceita o financeiro marcar "Pago" num cupom fora de
      // lancamento (so o admin tem o campo na API; ver CAMPOS_POR_PAPEL). O que o
      // banco recusa e DESFAZER o pagamento de cupom de lancamento fechado (migration 035).
      const cupom = await criarCupom(client, { status: 'used' })
      await virar(client, finance)

      const { rowCount } = await client.query(
        `update public.coupons
            set invoice_number='NF-12345', verified=true, verified_at=now(), verified_by='Financeiro',
                paid=true, paid_at=now(), paid_by='Financeiro'
          where id=$1`,
        [cupom]
      )
      expect(rowCount).toBe(1)
    })

    it('nao desmarca pago de cupom que esta em lancamento pago (035)', async () => {
      const cupom = await criarCupom(client, { status: 'used', verified: true, invoiceNumber: 'NF-1' })
      // Setup em chamadas SEQUENCIAIS: o trigger de itens le settlements e
      // coupons, e CTEs com escrita de uma mesma instrucao nao se enxergam.
      const { rows: parc } = await client.query('select id from public.partnerships limit 1')
      const parceria = parc[0].id
      await client.query('update public.coupons set partnership_id=$2 where id=$1', [cupom, parceria])
      const { rows: lanc } = await client.query(
        `insert into public.settlements(partnership_id, tipo, status, periodo_de, periodo_ate, valor)
         values ($1, 'comissao', 'aberto', date '2026-10-01', date '2026-10-31', 10) returning id`,
        [parceria]
      )
      await client.query(
        'insert into public.settlement_items(settlement_id, coupon_id, valor) values ($1, $2, 10)',
        [lanc[0].id, cupom]
      )
      await client.query(`update public.coupons set paid=true, paid_at=now(), paid_by='x' where id=$1`, [cupom])
      await client.query(
        `update public.settlements set status='pago', paid_at=now(), forma='PIX'
          where id = (select settlement_id from public.settlement_items where coupon_id=$1)`,
        [cupom]
      )
      await virar(client, finance)

      await deveFalhar(
        () => client.query(`update public.coupons set paid=false, paid_at=null, paid_by=null where id=$1`, [cupom]),
        /nao pode ter o pagamento desfeito/i
      )

      // Apagar so a prova do pagamento (paid_at/paid_by) tambem e barrado.
      await deveFalhar(
        () => client.query('update public.coupons set paid_at=null, paid_by=null where id=$1', [cupom]),
        /nao pode ter o pagamento desfeito/i
      )

      // O admin mantem o poder (decisao do dono).
      await virarDono(client)
      await virar(client, admin)
      const { rowCount } = await client.query(
        `update public.coupons set paid=false, paid_at=null, paid_by=null where id=$1`, [cupom]
      )
      expect(rowCount).toBe(1)
    })

    it('nao altera dados do cliente', async () => {
      const cupom = await criarCupom(client, { status: 'used' })
      await virar(client, finance)

      await deveFalhar(
        () => client.query(
          `update public.coupons set verified=true, invoice_number='NF-1', customer_name='Trocado' where id=$1`,
          [cupom]
        ),
        /Financeiro so pode/i
      )
    })

    it('nao muda o status do cupom', async () => {
      const cupom = await criarCupom(client, { status: 'used' })
      await virar(client, finance)

      await deveFalhar(
        () => client.query(`update public.coupons set status='pending' where id=$1`, [cupom]),
        /Financeiro so pode/i
      )
    })

    it('nao troca o vendedor', async () => {
      const outro = await vendedorDeOutraLoja(client, lojista)
      const cupom = await criarCupom(client, { status: 'used' })
      await virar(client, finance)

      await deveFalhar(
        () => client.query(`update public.coupons set seller_id=$2 where id=$1`, [cupom, outro]),
        /Financeiro so pode/i
      )
    })

    it('nao exclui cupom', async () => {
      const cupom = await criarCupom(client, { status: 'used' })
      await virar(client, finance)

      const { rowCount } = await client.query('delete from public.coupons where id=$1', [cupom])
      expect(rowCount).toBe(0)
    })
  })

  // ── ADMIN ──────────────────────────────────────────────────────────────────

  describe('admin', () => {
    it('altera dados do cliente, confere e paga na mesma tacada', async () => {
      const cupom = await criarCupom(client, { status: 'used' })
      await virar(client, admin)

      const { rowCount } = await client.query(
        `update public.coupons
            set customer_name='Nome Editado', invoice_number='NF-777',
                verified=true, paid=true
          where id=$1`,
        [cupom]
      )
      expect(rowCount).toBe(1)
    })

    it('exclui cupom', async () => {
      const cupom = await criarCupom(client)
      await virar(client, admin)

      const { rowCount } = await client.query('delete from public.coupons where id=$1', [cupom])
      expect(rowCount).toBe(1)
    })
  })

  // ── A CORRENTE: NF -> CONFERIDO -> PAGO ────────────────────────────────────

  describe('corrente NF -> conferido -> pago', () => {
    it('nao confere sem NF, nem sendo admin', async () => {
      // Nota fiscal e a trava mais forte do sistema: documento fiscal nao se
      // inventa. Sem NF nao ha prova da venda.
      const cupom = await criarCupom(client, { status: 'used' })
      await virar(client, admin)

      await deveFalhar(
        () => client.query(`update public.coupons set verified=true where id=$1`, [cupom]),
        /coupons_verified_requires_invoice/i
      )
    })

    it('confere quando a NF esta preenchida', async () => {
      const cupom = await criarCupom(client, { status: 'used' })
      await virar(client, admin)

      const { rowCount } = await client.query(
        `update public.coupons set invoice_number='NF-999', verified=true where id=$1`,
        [cupom]
      )
      expect(rowCount).toBe(1)
    })

    it('NF em branco nao vale como NF', async () => {
      const cupom = await criarCupom(client, { status: 'used' })
      await virar(client, admin)

      await deveFalhar(
        () => client.query(`update public.coupons set invoice_number='   ', verified=true where id=$1`, [cupom]),
        /coupons_verified_requires_invoice/i
      )
    })

    it('nao marca pago sem ter conferido', async () => {
      // Dinheiro so sai depois da conferencia.
      const cupom = await criarCupom(client, { status: 'used' })
      await virar(client, admin)

      await deveFalhar(
        () => client.query(`update public.coupons set paid=true where id=$1`, [cupom]),
        /coupons_paid_requires_verified/i
      )
    })
  })

  // ── O CUPOM PUBLICO CONTINUA FUNCIONANDO ───────────────────────────────────

  describe('nao quebramos o fluxo publico', () => {
    it('cupom nasce nao conferido e nao pago', async () => {
      await virarDono(client)
      const cupom = await criarCupom(client)
      const { rows } = await client.query(
        'select verified, paid, invoice_number from public.coupons where id=$1',
        [cupom]
      )
      expect(rows[0]).toMatchObject({ verified: false, paid: false, invoice_number: null })
    })
  })

  // ── O PAPEL DENTRO DO TOKEN (migração 042) ─────────────────────────────────

  // Esta função roda DENTRO da emissão de token: se ela levantar erro, ninguém
  // entra no sistema -- nem o admin que precisaria entrar para desligá-la. Não
  // há como revisar isso lendo o SQL, só executando.
  //
  // Pula enquanto a migração não foi aplicada: o repositório ter o arquivo não
  // significa que o banco tem a função.
  describe('custom_access_token_hook', () => {
    let existe = false

    beforeAll(async () => {
      const { rows } = await client.query(
        `select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
          where n.nspname = 'public' and p.proname = 'custom_access_token_hook'`
      )
      existe = rows.length > 0
      if (!existe) console.warn('[042] hook ainda não aplicado no banco; testes pulados')
    })

    const chamar = async (userId: string) => {
      const evento = { user_id: userId, claims: { sub: userId, role: 'authenticated' } }
      const { rows } = await client.query(
        'select public.custom_access_token_hook($1::jsonb) as r',
        [JSON.stringify(evento)]
      )
      return rows[0].r
    }

    it('poe papel, nome e active dentro das claims', async () => {
      if (!existe) return
      const r = await chamar(admin)
      expect(r.claims.user_role).toBe('admin')
      expect(r.claims.user_active).toBe(true)
      expect(typeof r.claims.user_name).toBe('string')
      // A claim `role` é o papel do POSTGRES. Sobrescrever ela quebraria a RLS
      // de todas as tabelas de uma vez.
      expect(r.claims.role).toBe('authenticated')
    })

    it('sem perfil, devolve o evento intacto (token sem perfil, nao token quebrado)', async () => {
      if (!existe) return
      const orfao = '00000000-0000-0000-0000-0000000000ff'
      const r = await chamar(orfao)
      expect(r.claims.user_role).toBeUndefined()
      expect(r.claims.sub).toBe(orfao)
    })

    // O modo de falhar que importa: devolver NULL derruba a emissão de token.
    it('nunca devolve null', async () => {
      if (!existe) return
      for (const evento of ['{}', '{"user_id": null}', '{"claims": {}}']) {
        const { rows } = await client.query(
          'select public.custom_access_token_hook($1::jsonb) as r',
          [evento]
        )
        expect(rows[0].r, evento).not.toBeNull()
      }
    })
  })
})

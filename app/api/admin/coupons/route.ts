import { requireRole, createClient } from '@/lib/supabase/server'
import { NextResponse } from 'next/server'
import { CAMPOS_POR_PAPEL } from '@/lib/auth/campos-do-cupom'
import type { Database } from '@/lib/supabase/types'

type CouponUpdate = Database['public']['Tables']['coupons']['Update']

// O Postgres devolve o nome da constraint, que nao diz nada para quem usa o
// sistema. Aqui vira portugues. Se aparecer uma constraint nova sem traducao,
// cai no texto generico em vez de vazar SQL na tela.
function traduzErroDoBanco(msg: string): string {
  if (msg.includes('coupons_verified_requires_invoice')) {
    return 'Cupom conferido não pode ficar sem NF. Desmarque Conferido antes de apagar o número.'
  }
  if (msg.includes('coupons_paid_requires_verified')) {
    return 'Confira o cupom antes de marcar como pago.'
  }
  if (msg.includes('coupons_customer_cpf_campaign_id_key')) {
    return 'Este CPF já possui um cupom nesta campanha.'
  }
  if (msg.includes('coupons_coupon_number_key')) {
    return 'Já existe um cupom com este código.'
  }
  if (msg.includes('nao pode ter o pagamento desfeito')) {
    return 'Este cupom está num lançamento fechado: o pagamento dele não pode ser desfeito nem alterado.'
  }
  return 'Não foi possível salvar a alteração.'
}

// DELETE — exclui um ou mais cupons
export async function DELETE(request: Request) {
  const auth = await requireRole(['admin'])
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status })

  const { ids } = await request.json().catch(() => ({ ids: [] }))
  if (!Array.isArray(ids) || ids.length === 0) {
    return NextResponse.json({ error: 'ids[] obrigatório' }, { status: 400 })
  }

  const supabase = await createClient()
  const { data: apagados, error: dbErr } = await supabase
    .from('coupons').delete().in('id', ids).select('id')
  if (dbErr) return NextResponse.json({ error: traduzErroDoBanco(dbErr.message) }, { status: 400 })
  // Contar os que saíram, e não os que foram pedidos: a RLS pode recusar parte
  // da lista em silêncio, e dizer "4 excluídos" quando saíram 2 é pior que o erro.
  if (!apagados || apagados.length === 0) {
    return NextResponse.json(
      { error: 'Nenhum cupom foi excluído. Atualize a página e confira.' },
      { status: 400 }
    )
  }

  return NextResponse.json({ deleted: apagados.length })
}

// PATCH — edita dados de um cupom, respeitando o que o papel pode escrever
export async function PATCH(request: Request) {
  const auth = await requireRole(['admin', 'finance'])
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status })

  const body = await request.json().catch(() => ({}))
  const { id, ...data } = body
  if (!id) return NextResponse.json({ error: 'id obrigatório' }, { status: 400 })

  const allowed = CAMPOS_POR_PAPEL[auth.role]
  const update: Record<string, unknown> = {}

  for (const [key, value] of Object.entries(data)) {
    if (!allowed.includes(key)) continue
    if (key === 'verified' || key === 'paid') {
      update[key] = Boolean(value)
    } else if (key === 'customer_cpf') {
      // Só dígitos. As duas travas que dependem deste campo comparam TEXTO:
      // `coupons_sem_autoindicacao` (o CPF do indicador contra o do comprador) e
      // `coupons_customer_cpf_campaign_id_key` (um cupom por CPF por campanha).
      // Gravar `999.003.600-01` onde o indicador tem `99900360001` passava pelas
      // duas, e dois cupons do mesmo CPF caberiam na mesma campanha.
      update[key] = String(value).replace(/\D/g, '')
    } else {
      update[key] = String(value).trim()
    }
  }

  if (Object.keys(update).length === 0) {
    return NextResponse.json({ error: 'Nenhum campo permitido para o seu perfil.' }, { status: 400 })
  }

  const supabase = await createClient()

  // NF obrigatória para conferir. O banco tem a mesma constraint; esta checagem
  // existe para devolver uma mensagem legível em vez do erro cru do Postgres.
  if (update.verified === true) {
    const nf = typeof update.invoice_number === 'string' ? update.invoice_number.trim() : ''
    if (!nf) {
      const { data: atual } = await supabase
        .from('coupons').select('invoice_number').eq('id', id).single()
      if (!atual?.invoice_number?.trim()) {
        return NextResponse.json(
          { error: 'Informe o número da NF antes de marcar como conferido.' },
          { status: 400 }
        )
      }
    }
  }

  // Pago exige conferencia. O banco tem a mesma constraint; aqui a mensagem
  // sai legivel em vez do erro cru do Postgres.
  if (update.paid === true) {
    const { data: atual } = await supabase
      .from('coupons').select('verified').eq('id', id).single()
    const vaiFicarConferido = update.verified === true || atual?.verified === true
    if (!vaiFicarConferido) {
      return NextResponse.json(
        { error: 'Confira o cupom antes de marcar como pago.' },
        { status: 400 }
      )
    }
  }

  // Carimbo de quem e quando — nunca vem do cliente.
  const now = new Date().toISOString()
  if ('verified' in update) {
    update.verified_at = update.verified ? now : null
    update.verified_by = update.verified ? auth.name : null
  }
  if ('paid' in update) {
    update.paid_at = update.paid ? now : null
    update.paid_by = update.paid ? auth.name : null
  }

  const { error: dbErr } = await supabase
    .from('coupons')
    .update(update as CouponUpdate)
    .eq('id', id)
  if (dbErr) return NextResponse.json({ error: traduzErroDoBanco(dbErr.message) }, { status: 400 })

  return NextResponse.json({ ok: true })
}

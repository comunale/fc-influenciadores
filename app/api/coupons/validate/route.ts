import { requireRole, createClient } from '@/lib/supabase/server'
import { NextResponse } from 'next/server'

export async function POST(request: Request) {
  try {
    const body = await request.json()
    // `admin_name` já veio do corpo aqui e era gravado como validador — qualquer
    // nome, inclusive inventado por curl. Agora o validador sai sempre da sessão.
    const { coupon_number, seller_id } = body

    // Autenticar antes de validar o corpo: quem não tem sessão recebe 401,
    // não uma pista sobre quais campos a rota espera.
    const auth = await requireRole(['admin', 'moderator'])
    if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status })

    if (!coupon_number) {
      return NextResponse.json({ error: 'Código do cupom é obrigatório.' }, { status: 400 })
    }
    if (!seller_id) {
      return NextResponse.json({ error: 'Escolha o vendedor antes de validar.' }, { status: 400 })
    }

    const supabase = await createClient()

    // Vendedor precisa existir, estar ativo e — se quem chama é lojista —
    // ser da loja dele. Sem esta checagem bastava chamar a API na mão com
    // qualquer id para furar o vínculo. O trigger no Postgres repete a regra.
    const { data: seller } = await supabase
      .from('sellers')
      .select('id, store_name, active')
      .eq('id', seller_id)
      .single()

    if (!seller?.active) {
      return NextResponse.json({ error: 'Vendedor inválido ou inativo.' }, { status: 400 })
    }

    if (auth.role === 'moderator') {
      const { data: profile } = await supabase
        .from('admin_profiles')
        .select('store_name')
        .eq('id', auth.userId)
        .single()

      if (!profile?.store_name || profile.store_name !== seller.store_name) {
        return NextResponse.json({ error: 'Vendedor não pertence à sua loja.' }, { status: 403 })
      }
    }

    // Buscar cupom com dados relacionados
    const { data: coupon, error } = await supabase
      .from('coupons')
      .select('*, influencers(name, instagram_handle), indicadores(nome), campaigns(name)')
      .eq('coupon_number', coupon_number.toUpperCase().trim())
      .single()

    if (error || !coupon) {
      return NextResponse.json({ error: 'Cupom não encontrado.' }, { status: 404 })
    }

    // Verificar status atual
    if (coupon.status === 'used') {
      return NextResponse.json({ error: 'Cupom já foi utilizado.', coupon }, { status: 400 })
    }

    if (coupon.status === 'cancelled') {
      return NextResponse.json({ error: 'Cupom cancelado.', coupon }, { status: 400 })
    }

    if (coupon.status === 'expired' || (coupon.expires_at !== null && new Date(coupon.expires_at) < new Date())) {
      await supabase.from('coupons').update({ status: 'expired' }).eq('id', coupon.id)
      return NextResponse.json({ error: 'Cupom expirado.', coupon }, { status: 400 })
    }

    // Marcar como usado -- SÓ se ainda estiver pendente.
    //
    // O `status` conferido lá em cima foi lido numa consulta anterior, e entre
    // uma e outra o cupom pode ter sido validado em outro caixa. Sem o
    // `.eq('status', 'pending')` as duas validações liam 'pending', as duas
    // gravavam, e as duas respondiam "success": o desconto saía duas vezes
    // para uma venda registrada. Com ele, quem perder a corrida recebe zero
    // linha de volta -- é o banco que arbitra, não a leitura anterior.
    //
    // `maybeSingle`, não `single`: zero linha aqui é resposta esperada, não erro.
    const { data: updated, error: updateError } = await supabase
      .from('coupons')
      .update({
        status: 'used',
        used_at: new Date().toISOString(),
        used_by_admin: auth.name,
        seller_id,
      })
      .eq('id', coupon.id)
      .eq('status', 'pending')
      .select('*, influencers(name, instagram_handle), indicadores(nome), campaigns(name)')
      .maybeSingle()

    if (updateError) {
      console.error('validate: erro ao marcar como usado', updateError)
      return NextResponse.json({ error: 'Erro ao validar cupom.' }, { status: 500 })
    }
    if (!updated) {
      // Nada mudou. Ou outro caixa validou neste instante, ou a RLS recusou.
      // Nos dois casos NÃO houve validação, e dizer "pronto" seria o pior erro
      // possível no balcão.
      return NextResponse.json(
        {
          error:
            'Este cupom acabou de ser validado em outro caixa, ou seu usuário não tem permissão. Atualize a tela e confira antes de dar o desconto.',
        },
        { status: 409 }
      )
    }

    return NextResponse.json({ success: true, coupon: updated })
  } catch (err) {
    console.error('Validate error:', err)
    return NextResponse.json({ error: 'Erro interno do servidor.' }, { status: 500 })
  }
}

// GET para buscar cupom sem validar (para preview antes de confirmar)
export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url)
    const coupon_number = searchParams.get('code')

    if (!coupon_number) {
      return NextResponse.json({ error: 'Código obrigatório.' }, { status: 400 })
    }

    // O MESMO papel que o POST exige. Aqui era só "tem sessão?", e as duas
    // metades do mesmo endereço discordavam: a RLS de `coupons` (eh_interno())
    // é que barrava influenciador e indicador, devolvendo 404. Funcionava, mas
    // com uma camada só -- e em 03/11/2026 uma RLS frouxa já expôs CPF de
    // cliente neste projeto. O GET devolve `*`: CPF, telefone e e-mail.
    const auth = await requireRole(['admin', 'moderator'])
    if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status })

    const supabase = await createClient()

    const { data: coupon, error } = await supabase
      .from('coupons')
      .select('*, influencers(name, instagram_handle), indicadores(nome), campaigns(name)')
      .eq('coupon_number', coupon_number.toUpperCase().trim())
      .single()

    if (error || !coupon) {
      return NextResponse.json({ error: 'Cupom não encontrado.' }, { status: 404 })
    }

    // Verificar expiração dinamicamente
    if (coupon.status === 'pending' && coupon.expires_at !== null && new Date(coupon.expires_at) < new Date()) {
      await supabase.from('coupons').update({ status: 'expired' }).eq('id', coupon.id)
      coupon.status = 'expired'
    }

    return NextResponse.json({ coupon })
  } catch (err) {
    console.error('Get coupon error:', err)
    return NextResponse.json({ error: 'Erro interno.' }, { status: 500 })
  }
}

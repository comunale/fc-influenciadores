import { NextResponse } from 'next/server'
import { requireAdmin, createClient } from '@/lib/supabase/server'
import { sincronizarContrato } from '@/lib/contracts/gerar'
import { statusAoDispensar, type StatusDoContrato } from '@/lib/contracts/dispensa'

/**
 * Dispensa -- ou volta a exigir -- o contrato de uma parceria.
 *
 * Para quando o contrato foi assinado FORA do sistema: papel, e-mail, acordo
 * anterior. O admin autoriza e o link liga na hora, sem aceite no portal.
 *
 * O mecanismo ja existia: `partnerships.contract_required`, criado em
 * 19/08/2026 para manter @caiiuxo e @mariananavi no ar. Ate 03/12/2026 so a
 * propria migracao tinha escrito nele -- nao havia caminho pela tela.
 *
 * Mexe no contrato pendente tambem, e nao so na parceria: um contrato
 * 'aguardando' de uma parceria que nao exige contrato fica para sempre na tela
 * de Contratos esperando um aceite que nunca vem. Contrato ACEITO ou
 * DESCUMPRIDO nunca e tocado -- aquele texto e a prova, e e o que o aceite
 * serve para provar.
 */
export async function POST(request: Request) {
  try {
    const auth = await requireAdmin()
    if (auth.error) return NextResponse.json({ error: auth.error }, { status: auth.status })

    let corpo: unknown
    try {
      corpo = await request.json()
    } catch {
      return NextResponse.json({ error: 'Corpo inválido.' }, { status: 400 })
    }

    const { partnership_id, dispensar } = (corpo ?? {}) as {
      partnership_id?: unknown
      dispensar?: unknown
    }

    if (typeof partnership_id !== 'string' || partnership_id.length === 0) {
      return NextResponse.json({ error: 'Parceria é obrigatória.' }, { status: 400 })
    }
    if (typeof dispensar !== 'boolean') {
      return NextResponse.json({ error: 'Informe se dispensa ou exige.' }, { status: 400 })
    }

    // Sessão do admin, não service role: quem autoriza é a RLS
    // (partnerships_write_admin e contracts_admin), como no resto da ficha.
    const supabase = await createClient()

    const { error } = await supabase
      .from('partnerships')
      .update({ contract_required: !dispensar })
      .eq('id', partnership_id)
    if (error) return NextResponse.json({ error: error.message }, { status: 400 })

    const { data: contrato } = await supabase
      .from('contracts')
      .select('id, status')
      .eq('partnership_id', partnership_id)
      .maybeSingle()

    if (!contrato && !dispensar) {
      // Voltou a exigir de uma parceria que nasceu dispensada: não existe
      // contrato nenhum ainda, e sem ele o link não liga mais e ninguém
      // entenderia por quê.
      await sincronizarContrato(partnership_id)
    } else if (contrato) {
      const novo = statusAoDispensar(contrato.status as StatusDoContrato, dispensar)
      if (novo) {
        await supabase.from('contracts').update({ status: novo }).eq('id', contrato.id)
      }
    }

    return NextResponse.json({ success: true })
  } catch (err) {
    console.error('parceria-contrato POST error:', err)
    return NextResponse.json({ error: 'Erro interno.' }, { status: 500 })
  }
}

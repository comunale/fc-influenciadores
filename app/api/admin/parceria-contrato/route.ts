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
 *
 * NAO HA TRANSACAO aqui: sao duas tabelas por dois clientes diferentes. Entao a
 * ORDEM e escolhida para que falhar no meio deixe o estado menos ruim dos dois:
 *
 * Nos DOIS sentidos o contrato e escrito primeiro, e o link depois:
 *
 *  - Dispensar: o compare-and-set de moverContrato e a trava do contrato
 *    aceito, e trava que roda depois do efeito nao e trava. Falhar entre os
 *    dois deixa o contrato cancelado com o link ainda desligado -- clicar em
 *    Dispensar de novo termina o servico, e a mensagem de erro diz isso.
 *  - Voltar a exigir: garante o contrato ANTES de desligar o link. A ordem
 *    inversa deixaria o influenciador com link morto e NADA para aceitar --
 *    sem saida pela tela, que e o pior estado possivel aqui.
 */
const MSG_ACEITOU_AGORA =
  'Ele acabou de aceitar o contrato no portal. O link já está no ar — não há o que dispensar.'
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
    // O estreitamento de `partnership_id` não atravessa as closures abaixo.
    const parceriaId: string = partnership_id
    const vaiDispensar: boolean = dispensar

    // Sessão do admin, não service role: quem autoriza é a RLS
    // (partnerships_write_admin e contracts_admin), como no resto da ficha.
    const supabase = await createClient()

    const { data: contrato, error: erroLer } = await supabase
      .from('contracts')
      .select('id, status')
      .eq('partnership_id', parceriaId)
      .maybeSingle()
    if (erroLer) {
      console.error('parceria-contrato: falha ao ler o contrato', erroLer)
      return NextResponse.json({ error: 'Não foi possível ler o contrato.' }, { status: 500 })
    }

    // Corrida real: o influenciador aceita no portal enquanto o admin olha a
    // tela "Aguardando aceite" e clica em dispensar. Sem esta recusa a parceria
    // virava isenta COM aceite válido -- um estado que a tela não sabe contar e
    // do qual o botão de voltar some. Não há o que dispensar: ele já assinou.
    if (dispensar && contrato?.status === 'aceito') {
      return NextResponse.json({ error: MSG_ACEITOU_AGORA }, { status: 409 })
    }

    const novoStatus = contrato
      ? statusAoDispensar(contrato.status as StatusDoContrato, dispensar)
      : null

    /** `ACEITE_NO_MEIO` = o status mudou debaixo de nós. Nada foi escrito. */
    async function moverContrato(): Promise<string | null> {
      if (!contrato || !novoStatus) return null
      const { data, error } = await supabase
        .from('contracts')
        .update({ status: novoStatus })
        .eq('id', contrato.id)
        // O status tem de ser AINDA o que lemos. Sem este segundo eq, um aceite
        // no portal entre a leitura e esta escrita era sobrescrito por
        // 'cancelado': accepted_at, IP e user-agent ficavam na linha sem
        // ninguém ler, a tela mostrava "Cancelado" para um contrato assinado, e
        // registrar_descumprimento recusava para sempre ('contrato nao esta
        // aceito') -- a multa daquele contrato nunca mais seria cobrada.
        .eq('status', contrato.status)
        .select('id')
      if (error) return error.message
      if (!data || data.length === 0) return 'ACEITE_NO_MEIO'
      return null
    }

    async function ligarDesligar(): Promise<string | null> {
      const { data, error } = await supabase
        .from('partnerships')
        .update({ contract_required: !vaiDispensar })
        .eq('id', parceriaId)
        .select('id')
      if (error) return error.message
      // Zero linhas = id que não existe, ou que a RLS não deixa ver. Sem isto a
      // rota respondia "link está no ar" sem ter escrito nada.
      if (!data || data.length === 0) return 'Parceria não encontrada.'
      return null
    }

    if (dispensar) {
      // Cancelar ANTES de ligar o link: o compare-and-set de moverContrato é a
      // trava do contrato aceito, e trava que roda depois do efeito não é trava.
      const erroContrato = await moverContrato()
      if (erroContrato === 'ACEITE_NO_MEIO') {
        return NextResponse.json({ error: MSG_ACEITOU_AGORA }, { status: 409 })
      }
      if (erroContrato) {
        console.error('parceria-contrato: contrato não cancelado', erroContrato)
        return NextResponse.json(
          { error: 'Não foi possível cancelar o contrato pendente. Nada foi alterado.' },
          { status: 500 }
        )
      }
      const falhou = await ligarDesligar()
      if (falhou) {
        console.error('parceria-contrato: contrato cancelado, link não ligou', falhou)
        return NextResponse.json(
          {
            error: falhou.includes('não encontrada')
              ? falhou
              : 'O contrato foi cancelado, mas o link não ligou. Clique em Dispensar de novo para terminar.',
          },
          { status: falhou.includes('não encontrada') ? 404 : 500 }
        )
      }
      return NextResponse.json({ success: true })
    }

    // Voltar a exigir: o contrato tem de existir ANTES de o link desligar.
    if (!contrato) {
      await sincronizarContrato(parceriaId)
      const { data: criado } = await supabase
        .from('contracts')
        .select('id')
        .eq('partnership_id', parceriaId)
        .maybeSingle()
      if (!criado) {
        return NextResponse.json(
          { error: 'Não foi possível gerar o contrato. Confira se há um modelo ativo em Contratos → Modelo. Nada foi alterado.' },
          { status: 500 }
        )
      }
    } else {
      // Regerar o texto ANTES de reabrir. Enquanto a parceria estava isenta os
      // termos podiam ter mudado -- comissão, fee, vigência são editáveis na
      // tela de Influenciadores sem passar por aqui. Reabrir o texto congelado
      // mandaria para aceite um contrato com valores que ninguém combinou, e o
      // aceite congela aquele texto como prova. sincronizarContrato recusa
      // 'aceito' e 'descumprido' sozinha, então só o cancelado é reescrito.
      await sincronizarContrato(parceriaId)
      const erroContrato = await moverContrato()
      if (erroContrato) {
        console.error('parceria-contrato: contrato não voltou para aguardando', erroContrato)
        return NextResponse.json(
          { error: 'Não foi possível reabrir o contrato. Nada foi alterado.' },
          { status: 500 }
        )
      }
    }

    const falhou = await ligarDesligar()
    if (falhou) {
      if (falhou.includes('não encontrada')) {
        return NextResponse.json({ error: falhou }, { status: 404 })
      }
      // Mensagem fixa: o resto é texto cru do Postgres, como no outro ramo.
      console.error('parceria-contrato: contrato reaberto, link não desligou', falhou)
      return NextResponse.json(
        { error: 'O contrato voltou a ser exigido, mas o link não desligou. Tente de novo.' },
        { status: 500 }
      )
    }
    return NextResponse.json({ success: true })
  } catch (err) {
    console.error('parceria-contrato POST error:', err)
    return NextResponse.json({ error: 'Erro interno.' }, { status: 500 })
  }
}

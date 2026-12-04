import { requireRole, createAdminClient } from '@/lib/supabase/server'
import { NextResponse } from 'next/server'
import { randomBytes } from 'crypto'

/**
 * A senha inicial é gerada aqui, não escolhida pelo César.
 *
 * Gente escolhe senha fácil e repete entre contas. E, principalmente: esta
 * senha serve para UMA coisa -- o primeiro acesso. No primeiro login o
 * influenciador é obrigado a criar a dele, e a partir daí nem o César sabe qual
 * é. É o que sustenta o aceite do contrato.
 */
function senhaInicial(): string {
  // 16 caracteres de um alfabeto sem 0/O e 1/l, que confundem quem digita.
  const alfabeto = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789'
  const bytes = randomBytes(16)
  let s = ''
  for (const b of bytes) s += alfabeto[b % alfabeto.length]
  // Um símbolo e um dígito garantidos, para passar em qualquer política.
  return s + '#' + (bytes[0] % 10)
}

/**
 * Cria o acesso de um influenciador ao portal dele.
 *
 * Rota separada de /api/admin/create-user de propósito: uma conta de portal só
 * existe amarrada a um registro de influenciador (constraint
 * admin_profiles_vinculo_coerente, migration 014). Deixar o papel entrar no
 * fluxo de usuários internos produziria uma conta sem dono, que o banco recusa.
 *
 * Só admin. O Financeiro não cria acesso de terceiro.
 */
export async function POST(request: Request) {
  try {
    const auth = await requireRole(['admin', 'marketing'])
    if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status })

    const { influencer_id, email } = await request.json()

    if (!influencer_id || !email?.trim()) {
      return NextResponse.json(
        { error: 'Influenciador e e-mail são obrigatórios.' },
        { status: 400 }
      )
    }

    const password = senhaInicial()

    const admin = createAdminClient()

    const { data: influencer } = await admin
      .from('influencers')
      .select('id, name')
      .eq('id', influencer_id)
      .single()

    if (!influencer) {
      return NextResponse.json({ error: 'Influenciador não encontrado.' }, { status: 404 })
    }

    // Um influenciador tem um acesso só (índice único admin_profiles_influencer_unico).
    const { data: jaTem } = await admin
      .from('admin_profiles')
      .select('email')
      .eq('influencer_id', influencer_id)
      .maybeSingle()

    if (jaTem) {
      return NextResponse.json(
        { error: `Este influenciador já tem acesso (${jaTem.email}).` },
        { status: 409 }
      )
    }

    const { data: novo, error: erroAuth } = await admin.auth.admin.createUser({
      email: email.toLowerCase().trim(),
      password,
      email_confirm: true,
    })
    if (erroAuth || !novo.user) {
      return NextResponse.json(
        { error: erroAuth?.message || 'Erro ao criar o acesso.' },
        { status: 400 }
      )
    }

    const { error: erroPerfil } = await admin.from('admin_profiles').insert({
      id: novo.user.id,
      name: influencer.name,
      email: email.toLowerCase().trim(),
      role: 'influencer',
      influencer_id,
      active: true,
    })

    if (erroPerfil) {
      // Sem perfil o usuário fica órfão no auth, ocupando o e-mail sem servir
      // para nada. Mesmo cuidado que /api/admin/create-user já toma.
      await admin.auth.admin.deleteUser(novo.user.id)
      return NextResponse.json(
        { error: 'Erro ao criar o perfil: ' + erroPerfil.message },
        { status: 500 }
      )
    }

    // A senha volta UMA vez, para a tela montar a mensagem. Não fica guardada
    // em lugar nenhum legível: o Auth só tem o hash.
    return NextResponse.json({ success: true, email, senha: password }, { status: 201 })
  } catch (err) {
    console.error('portal-access error:', err)
    return NextResponse.json({ error: 'Erro interno.' }, { status: 500 })
  }
}

/**
 * Redefine a senha, gerando uma nova.
 *
 * O admin não escolhe -- mesma razão da criação: esta senha serve para UM
 * acesso, e logo depois o influenciador é obrigado a criar a dele.
 *
 * Zera `senha_definida_at`: a senha voltou a ser conhecida por outra pessoa,
 * então o portal fecha de novo até ele definir a sua. É o que mantém o aceite
 * do contrato defensável.
 */
export async function PATCH(request: Request) {
  try {
    // SÓ ADMIN, e por um motivo específico: esta rota DEVOLVE a senha nova em
    // texto puro. Quem reseta pode entrar como o influenciador, definir uma
    // senha e aceitar o contrato por ele -- fabricando data, hora e IP de um
    // aceite que ninguém deu. Isso é mais forte do que dispensar contrato, que
    // o dono reservou para si, e passar ao Marketing em 04/12 foi um erro meu:
    // o onboarding precisa do POST, não disto.
    const auth = await requireRole(['admin'])
    if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status })

    const { influencer_id } = await request.json()
    if (!influencer_id) {
      return NextResponse.json({ error: 'Influenciador é obrigatório.' }, { status: 400 })
    }

    const admin = createAdminClient()

    const { data: perfil } = await admin
      .from('admin_profiles')
      .select('id, email')
      .eq('influencer_id', influencer_id)
      .maybeSingle()

    if (!perfil) {
      return NextResponse.json({ error: 'Este influenciador não tem acesso.' }, { status: 404 })
    }

    const password = senhaInicial()
    const { error } = await admin.auth.admin.updateUserById(perfil.id, { password })
    if (error) return NextResponse.json({ error: error.message }, { status: 400 })

    await admin
      .from('admin_profiles')
      .update({ senha_definida_at: null })
      .eq('id', perfil.id)

    return NextResponse.json({ success: true, email: perfil.email, senha: password })
  } catch (err) {
    console.error('portal-access reset error:', err)
    return NextResponse.json({ error: 'Erro interno.' }, { status: 500 })
  }
}

/**
 * Remove o acesso ao portal. O influenciador continua existindo.
 *
 * Só admin: apaga a conta de autenticação da pessoa (cascata). Criar acesso é
 * onboarding e é do Marketing; destruir não.
 */
export async function DELETE(request: Request) {
  try {
    const auth = await requireRole(['admin'])
    if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status })

    const { influencer_id } = await request.json()
    if (!influencer_id) {
      return NextResponse.json({ error: 'Influenciador é obrigatório.' }, { status: 400 })
    }

    const admin = createAdminClient()

    const { data: perfil } = await admin
      .from('admin_profiles')
      .select('id')
      .eq('influencer_id', influencer_id)
      .maybeSingle()

    if (!perfil) {
      return NextResponse.json({ error: 'Este influenciador não tem acesso.' }, { status: 404 })
    }

    // Apagar o usuário do auth leva o perfil junto (FK admin_profiles.id →
    // auth.users.id ON DELETE CASCADE). Fazer o contrário deixaria o e-mail
    // preso no auth, impedindo recriar o acesso depois.
    const { error } = await admin.auth.admin.deleteUser(perfil.id)
    if (error) {
      return NextResponse.json({ error: error.message }, { status: 400 })
    }
    // Garantia: se a cascade não pegou, o perfil não pode ficar apontando para
    // um usuário que não existe mais.
    await admin.from('admin_profiles').delete().eq('id', perfil.id)

    return NextResponse.json({ success: true })
  } catch (err) {
    console.error('portal-access delete error:', err)
    return NextResponse.json({ error: 'Erro interno.' }, { status: 500 })
  }
}

import { createAdminClient, requireAdmin } from '@/lib/supabase/server'
import { NextResponse } from 'next/server'
import { MINIMO_INTERNO } from '@/lib/auth/senha'

export async function POST(request: Request) {
  try {
    // Era `getUser()` + a consulta de perfil escritos à mão aqui: a mesma regra
    // que `requireAdmin()` já aplica, com uma ida extra ao Supabase (~220 ms) e
    // sem a checagem de conta inativa que ele faz. Mesma forma do resto das
    // rotas de admin.
    const auth = await requireAdmin()
    if (auth.error) return NextResponse.json({ error: auth.error }, { status: auth.status })

    const { userId, password } = await request.json()

    if (!userId || !password) {
      return NextResponse.json({ error: 'userId e password são obrigatórios.' }, { status: 400 })
    }
    if (password.length < MINIMO_INTERNO) {
      return NextResponse.json(
        { error: `Senha deve ter ao menos ${MINIMO_INTERNO} caracteres.` },
        { status: 400 }
      )
    }

    const adminClient = createAdminClient()
    const { error } = await adminClient.auth.admin.updateUserById(userId, { password })
    if (error) return NextResponse.json({ error: error.message }, { status: 400 })

    // Senha redefinida pelo admin volta a ser "senha que outra pessoa conhece".
    // Zerar o carimbo obriga o influenciador a criar a dele de novo antes de
    // voltar ao portal -- senão o aceite seguinte nasceria contestável.
    await adminClient
      .from('admin_profiles')
      .update({ senha_definida_at: null })
      .eq('id', userId)

    return NextResponse.json({ success: true })
  } catch (err) {
    console.error('change-password error:', err)
    return NextResponse.json({ error: 'Erro interno.' }, { status: 500 })
  }
}

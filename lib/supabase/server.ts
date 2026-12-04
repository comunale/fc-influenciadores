import { cache } from 'react'
import { createServerClient } from '@supabase/ssr'
import { createClient as createSupabaseClient } from '@supabase/supabase-js'
import { cookies } from 'next/headers'
import type { Database } from './types'
import type { Role } from '@/lib/auth/roles'
import { lerToken, type IdentidadeDoToken } from '@/lib/auth/claims'

/**
 * Usuário logado e o perfil dele, buscados UMA VEZ por requisição.
 *
 * Sem o cache, cada carregamento de página consultava o Supabase seis vezes
 * antes de buscar qualquer dado: o proxy, o layout e a página faziam cada um o
 * seu `getUser()` mais a consulta ao perfil. E `getUser()` valida o token pela
 * rede a cada chamada — era a maior parte da lentidão que o César sentia na
 * tela de Cupons, não a consulta de cupons, que roda em 0,355 ms.
 *
 * O `cache` do React dedupe dentro da mesma renderização, então layout e página
 * passam a dividir o mesmo resultado. O proxy roda fora dela e continua com a
 * sua própria checagem — é ele que protege a rota antes de qualquer render.
 *
 * Em 04/12/2026 caiu o resto: `getClaims()` confere a assinatura do token DENTRO
 * da função, sem rede, e o perfil vem de dentro do próprio token quando o hook
 * está ligado. Uma ida à API do Supabase custa ~220 ms, medido; a navegação
 * fazia quatro. Ver lib/auth/claims.ts para o preço disso (15 min de atraso ao
 * trocar papel) e para o que NÃO usa o token (escrita).
 */
/**
 * Quem está logado, conferido sem rede, com o erro REGISTRADO.
 *
 * `getClaims()` devolve `{ data: null, error }` quando a chave pública não
 * pode ser buscada (JWKS fora do ar) -- indistinguível de "não está logado". Sem
 * este log, um incidente desses aparece como todo mundo caindo no login e
 * nenhuma pista do motivo. E ela JOGA, em vez de devolver, para o que não é erro
 * de autenticação: algoritmo desconhecido numa rotação de chave, `exp` ausente,
 * WebCrypto indisponível.
 */
export async function identidade(
  supabase: Awaited<ReturnType<typeof createClient>>
): Promise<IdentidadeDoToken | null> {
  try {
    const { data, error } = await supabase.auth.getClaims()
    if (error) {
      console.error('auth: falha ao conferir o token:', error)
      return null
    }
    return lerToken(data?.claims)
  } catch (err) {
    console.error('auth: erro ao conferir o token:', err)
    return null
  }
}

export const getUsuarioAtual = cache(async (): Promise<{
  userId: string
  email: string
  role: string
  name: string
  storeName: string | null
} | null> => {
  try {
    const supabase = await createClient()
    const token = await identidade(supabase)
    if (!token) return null

    if (token.perfil) {
      if (!token.perfil.active) return null
      return {
        userId: token.userId,
        email: token.email,
        role: token.perfil.role,
        name: token.perfil.name,
        storeName: token.perfil.storeName,
      }
    }

    // Token sem os campos do hook (ainda não ligado no painel): o perfil vem do
    // banco, como antes. Mais lento e correto, nunca adivinhado.
    const { data: profile } = await supabase
      .from('admin_profiles')
      .select('role, active, name, store_name')
      .eq('id', token.userId)
      .single()

    if (!profile?.active) return null
    return {
      userId: token.userId,
      email: token.email,
      role: profile.role,
      name: profile.name,
      storeName: profile.store_name,
    }
  } catch {
    return null
  }
})

// Retorna o role do usuário logado ou null se não autenticado/sem perfil
export async function getUserRole(): Promise<string | null> {
  return (await getUsuarioAtual())?.role ?? null
}

// Garante que quem chamou a rota é um admin ativo.
// Retorna { userId } em caso de sucesso ou { error, status } para devolver na resposta.
//
// O papel vem do BANCO, de propósito, e não do token: o token pode estar até 15
// minutos atrasado (ver lib/auth/claims.ts) e isto aqui autoriza escrita. Quem
// foi rebaixado ou desativado para de escrever na hora; o que ele ainda
// consegue por alguns minutos é ver tela.
export async function requireAdmin(): Promise<
  { userId: string; error?: never } | { userId?: never; error: string; status: number }
> {
  const supabase = await createClient()
  const token = await identidade(supabase)
  if (!token) return { error: 'Não autorizado.', status: 401 }

  const { data: profile } = await supabase
    .from('admin_profiles')
    .select('role, active')
    .eq('id', token.userId)
    .single()

  if (!profile?.active) return { error: 'Conta inativa.', status: 403 }
  if (profile.role !== 'admin') return { error: 'Apenas admins podem executar esta ação.', status: 403 }

  return { userId: token.userId }
}

// Igual ao requireAdmin, mas aceita uma lista de papéis e devolve qual deles é.
// O campo `ok` existe para o TypeScript conseguir estreitar a união: `error: string`
// não serve como discriminante, e sem ele `auth.role` fica possivelmente undefined.
export type RoleAuth =
  | { ok: true; userId: string; role: Role; name: string }
  | { ok: false; error: string; status: number }

// Mesma regra do requireAdmin: papel do banco, porque isto autoriza escrita.
export async function requireRole(allowed: Role[]): Promise<RoleAuth> {
  const supabase = await createClient()
  const token = await identidade(supabase)
  if (!token) return { ok: false, error: 'Não autorizado.', status: 401 }

  const { data: profile } = await supabase
    .from('admin_profiles')
    .select('role, active, name')
    .eq('id', token.userId)
    .single()

  if (!profile?.active) return { ok: false, error: 'Conta inativa.', status: 403 }
  if (!allowed.includes(profile.role as Role)) {
    return { ok: false, error: 'Sem permissão para esta ação.', status: 403 }
  }

  return { ok: true, userId: token.userId, role: profile.role as Role, name: profile.name }
}

// Cliente admin com service role — bypassa RLS completamente.
// Requer SUPABASE_SERVICE_ROLE_KEY nas env vars.
export function createAdminClient() {
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!serviceKey) throw new Error('SUPABASE_SERVICE_ROLE_KEY não configurada')
  return createSupabaseClient<Database>(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    serviceKey,
    { auth: { autoRefreshToken: false, persistSession: false } }
  )
}

export async function createClient() {
  const cookieStore = await cookies()

  return createServerClient<Database>(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return cookieStore.getAll()
        },
        setAll(cookiesToSet) {
          try {
            cookiesToSet.forEach(({ name, value, options }) =>
              cookieStore.set(name, value, options)
            )
          } catch {
            // ignorado em Server Components
          }
        },
      },
    }
  )
}

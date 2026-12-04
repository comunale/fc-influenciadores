import { cache } from 'react'
import { createClient, identidade } from '@/lib/supabase/server'

/**
 * O influenciador dono da sessão atual, do lado do servidor.
 *
 * Devolve null para qualquer outro papel -- é a checagem que impede um usuário
 * interno de cair no portal por um link direto. O `proxy.ts` já barra antes;
 * isto é a segunda camada, e a RLS é a terceira.
 *
 * Usa `createClient` (sessão do usuário), nunca o cliente de service role: é
 * justamente a RLS que garante que ele só alcança o que é dele. Ler pelo
 * service role aqui apagaria a camada que mais importa.
 *
 * Eram três idas ao Supabase em sequência (~220 ms cada, medido em 04/12/2026):
 * `getUser()`, o perfil, e o influencer. Agora é uma: a identidade sai do
 * próprio token, e o influencer vem embutido na consulta do perfil pela chave
 * estrangeira `admin_profiles.influencer_id` (migração 014).
 */
export const getInfluencerDaSessao = cache(async (): Promise<{
  userId: string
  influencerId: string
  nome: string
  handle: string
  couponCode: string
  ativo: boolean
  /** Nulo = ainda esta com a senha inicial que o admin gerou. */
  senhaDefinidaAt: string | null
} | null> => {
  const supabase = await createClient()

  // `identidade` e não `getClaims()` cru: ela registra a falha de conferência
  // (JWKS fora do ar) em vez de confundi-la com "não logado", e segura o erro
  // que `getClaims()` JOGA para algoritmo desconhecido -- que aqui, fora do
  // matcher do proxy, viraria 500 na página.
  const token = await identidade(supabase)
  if (!token) return null

  // Papel errado no token já descarta sem ida ao banco. O papel do token pode
  // estar atrasado (ver lib/auth/claims.ts), mas para RECUSAR isso não importa:
  // quem não é influenciador aqui também não era quando o token foi emitido, e
  // o único jeito de virar influenciador é o admin criar o acesso, que emite
  // token novo. Quem passa daqui ainda tem `active` e papel conferidos no banco.
  if (token.perfil && token.perfil.role !== 'influencer') return null

  const { data: perfil } = await supabase
    .from('admin_profiles')
    .select('role, active, senha_definida_at, influencers!inner(id, name, instagram_handle, coupon_code, active)')
    .eq('id', token.userId)
    .single()

  if (!perfil?.active || perfil.role !== 'influencer') return null

  const inf = perfil.influencers
  if (!inf) return null

  return {
    userId: token.userId,
    influencerId: inf.id,
    nome: inf.name,
    handle: inf.instagram_handle,
    couponCode: inf.coupon_code,
    ativo: inf.active,
    senhaDefinidaAt: perfil.senha_definida_at,
  }
})

import { cache } from 'react'
import { createClient, identidade } from '@/lib/supabase/server'

/**
 * O indicador dono da sessão atual, do lado do servidor.
 *
 * Espelho de `lib/portal/sessao.ts`, e pelos mesmos motivos: devolve null para
 * qualquer outro papel, o que impede um usuário interno de cair na área da
 * pessoa por link direto. O `proxy.ts` barra antes; isto é a segunda camada, e
 * a RLS é a terceira.
 *
 * Usa `createClient` (sessão do usuário), nunca o cliente de service role — é a
 * RLS que garante que ela só alcança o que é dela. Ler pelo service role aqui
 * apagaria a camada que mais importa.
 *
 * Eram três idas ao Supabase em sequência (~220 ms cada); agora é uma, pelos
 * mesmos motivos descritos em lib/portal/sessao.ts.
 */
export const getIndicadorDaSessao = cache(async (): Promise<{
  userId: string
  indicadorId: string
  nome: string
  codigo: string
  ativo: boolean
  tetoUsos: number | null
} | null> => {
  const supabase = await createClient()

  // Mesmo leitor do portal, e pelos mesmos motivos -- ver lib/portal/sessao.ts.
  const token = await identidade(supabase)
  if (!token) return null

  if (token.perfil && token.perfil.role !== 'indicador') return null

  const { data: perfil } = await supabase
    .from('admin_profiles')
    .select('role, active, indicadores!inner(id, nome, codigo, ativo, teto_usos)')
    .eq('id', token.userId)
    .single()

  if (!perfil?.active || perfil.role !== 'indicador') return null

  const ind = perfil.indicadores
  if (!ind) return null

  return {
    userId: token.userId,
    indicadorId: ind.id,
    nome: ind.nome,
    codigo: ind.codigo,
    ativo: ind.ativo,
    tetoUsos: ind.teto_usos,
  }
})

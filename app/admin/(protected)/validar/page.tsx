import { createClient, getUsuarioAtual } from '@/lib/supabase/server'
import { redirect } from 'next/navigation'
import { ValidarClient } from './ValidarClient'
import { type Role } from '@/lib/auth/roles'

interface SearchParams {
  codigo?: string
  [key: string]: string | undefined
}

export default async function ValidarPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>
}) {
  const params = await searchParams
  const initialCode = params.codigo?.toUpperCase() ?? ''

  const supabase = await createClient()

  // Esta é a tela do balcão, a mais usada do sistema, e era a mais lenta: fazia
  // `getUser()` + a própria consulta de perfil EM CIMA da que o layout já fez.
  // Duas idas ao Supabase, ~220 ms cada, antes de buscar um vendedor sequer.
  // `getUsuarioAtual()` já está em voo nesta renderização (o layout o chamou, e
  // ele é `cache` do React), então aqui sai de graça.
  const usuario = await getUsuarioAtual()
  if (!usuario) redirect('/admin/login')

  // O admin não tem loja no perfil: vê todos os vendedores, com a loja ao lado do nome.
  let query = supabase
    .from('sellers')
    .select('id, name, store_name, active, created_at')
    .eq('active', true)
    .order('name')

  if (usuario.role !== 'admin') {
    query = query.eq('store_name', usuario.storeName ?? '')
  }

  const { data: sellers } = await query

  return (
    <ValidarClient
      initialCode={initialCode}
      sellers={sellers ?? []}
      showStore={usuario.role === 'admin'}
      role={usuario.role as Role}
    />
  )
}

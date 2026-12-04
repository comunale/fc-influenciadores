import { createClient, getUsuarioAtual } from '@/lib/supabase/server'
import { casaDoPapel } from '@/lib/auth/roles'
import { redirect } from 'next/navigation'
import { ConfigTabs } from '@/components/admin/ConfigTabs'

export default async function ConfiguracoesPage() {
  const supabase = await createClient()

  // `getUser()` + consulta de perfil aqui eram duas idas ao Supabase (~220 ms
  // cada) repetindo o que o layout já tinha perguntado. `getUsuarioAtual()` é
  // `cache` do React: nesta renderização o resultado já existe.
  const usuario = await getUsuarioAtual()
  if (!usuario) redirect('/admin/login')
  if (usuario.role !== 'admin') redirect(casaDoPapel(usuario.role))

  const [usersRes, settingsRes, sellersRes] = await Promise.all([
    supabase
      .from('admin_profiles')
      .select('id, name, email, role, store_name, active, created_at')
      .order('created_at'),
    supabase
      .from('app_settings')
      .select('company_name, sender_email, whatsapp_text, email_subject, email_body, contact_phone')
      .eq('id', 1)
      .single(),
    supabase
      .from('sellers')
      .select('id, name, store_name, active, created_at')
      .order('store_name')
      .order('name'),
  ])

  const defaultSettings = {
    company_name: 'FoxCycles',
    sender_email: 'noreply@foxcycles.com.br',
    contact_phone: '',
    whatsapp_text: 'Olá! Acabei de gerar meu cupom de desconto FoxCycles! 🏍️',
    email_subject: 'Seu cupom de desconto FoxCycles chegou!',
    email_body: 'Olá {{nome}}!\n\nSeu cupom está pronto:\nCódigo: {{codigo}}\nDesconto: {{valor}}\nVálido até: {{validade}}\n\nInfluencer: {{influencer}}\n\nFoxCycles Campinas 🏍️',
  }

  const settings = settingsRes.data
    ? { ...settingsRes.data, contact_phone: settingsRes.data.contact_phone || '' }
    : defaultSettings

  // As lojas vêm dos próprios logins de lojista. Digitar o nome à mão abriria
  // espaço para "Campinas 2" ≠ "Fox Cycles Campinas 2", e a lista do balcão
  // apareceria vazia sem erro nenhum na tela.
  const storeNames = Array.from(
    new Set(
      (usersRes.data ?? [])
        .filter((u) => u.role === 'moderator' && u.store_name)
        .map((u) => u.store_name as string)
    )
  ).sort()

  return (
    <div className="max-w-3xl mx-auto px-4 py-8">
      <h1 className="text-2xl font-bold text-white mb-8">Configurações</h1>
      <ConfigTabs
        users={usersRes.data || []}
        currentUserId={usuario.userId}
        settings={settings}
        sellers={sellersRes.data || []}
        storeNames={storeNames}
      />
    </div>
  )
}

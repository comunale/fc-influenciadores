import type { Role } from './roles'

/**
 * Quais rotas do /admin cada papel alcanca. FONTE UNICA.
 *
 * Isto morava em DOIS lugares: `ALLOWED_BY_ROLE` no proxy.ts (a trava de
 * verdade, no middleware) e `ALL_NAV` no AdminNav.tsx (o menu). Em 04/12/2026 o
 * papel 'marketing' foi criado e entrou so no menu e nos guards de pagina --
 * ninguem olhou o proxy. Resultado: `isAllowed('marketing', ...)` caia na lista
 * vazia e devolvia false para TUDO, e a casa calculada tambem era '/admin',
 * entao o proxy redirecionava /admin para /admin. ERR_TOO_MANY_REDIRECTS no
 * login, papel 100% inutilizavel, e nenhum guard de pagina nem policy de RLS
 * chegava a ser consultado.
 *
 * Uma tabela, tres consumidores: o proxy, o menu e os guards. Papel novo entra
 * aqui e os tres acompanham.
 *
 * `exact` existe para o dashboard: '/admin' como prefixo casaria com
 * '/admin/qualquer-coisa' e liberaria o sistema inteiro para quem so deveria
 * ver o dashboard.
 */
export type RotaAdmin = {
  href: string
  label: string
  exact?: boolean
  roles: Role[]
}

export const ROTAS_ADMIN: RotaAdmin[] = [
  { href: '/admin',               label: 'Dashboard',     exact: true,  roles: ['admin', 'finance', 'marketing'] },
  { href: '/admin/validar',       label: 'Validar',                     roles: ['admin', 'moderator'] },
  { href: '/admin/cupons',        label: 'Cupons',                      roles: ['admin', 'finance', 'marketing', 'moderator'] },
  { href: '/admin/influencers',   label: 'Influencers',                 roles: ['admin', 'finance', 'marketing'] },
  { href: '/admin/contratos',     label: 'Contratos',                   roles: ['admin', 'finance', 'marketing'] },
  { href: '/admin/financeiro',    label: 'Financeiro',                  roles: ['admin', 'finance'] },
  { href: '/admin/indicadores',   label: 'Indicações',                  roles: ['admin', 'finance'] },
  { href: '/admin/campanhas',     label: 'Campanhas',                   roles: ['admin', 'marketing'] },
  { href: '/admin/configuracoes', label: 'Configurações',               roles: ['admin'] },
]

/** O menu daquele papel, na ordem da tabela. */
export function rotasDoPapel(role: string | null | undefined): RotaAdmin[] {
  if (!role) return []
  return ROTAS_ADMIN.filter((r) => (r.roles as string[]).includes(role))
}

/**
 * Aquele papel alcanca aquele caminho?
 *
 * Admin passa em tudo sem consultar a tabela -- inclusive em rota nova que
 * ninguem lembrou de cadastrar aqui, que e o comportamento que o dono quer.
 */
export function alcancaRota(role: string | null | undefined, pathname: string): boolean {
  if (role === 'admin') return true
  return rotasDoPapel(role).some((r) =>
    r.exact ? pathname === r.href : pathname === r.href || pathname.startsWith(r.href + '/')
  )
}

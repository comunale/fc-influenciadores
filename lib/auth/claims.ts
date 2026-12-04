import { ehPapelValido, type Role } from '@/lib/auth/roles'

/**
 * O que dá para saber sobre quem está logado SEM ir ao Supabase.
 *
 * Por que existe: cada ida à API do Supabase custa ~220 ms, medido em 04/12/2026
 * com a conexão já aberta — enquanto o banco executa a consulta em 0,098 ms. O
 * tempo não está no banco nem na rede, está na chamada. Então o que importa é
 * quantas chamadas uma tela faz em sequência, e a navegação do admin fazia
 * quatro antes de buscar qualquer dado: `getUser()` e o perfil, no proxy, e os
 * mesmos dois de novo na página.
 *
 * `getClaims()` confere a assinatura do token DENTRO da função (o projeto assina
 * com ES256 desde sempre, chave pública em /auth/v1/.well-known/jwks.json), e o
 * Custom Access Token Hook põe papel, nome e loja dentro do próprio token.
 *
 * Quase sem rede, não sem rede: `getClaims()` busca a chave pública no primeiro
 * uso e a cada 10 minutos depois (JWKS_TTL do auth-js), e esse cache é por
 * instância — o proxy e o render da página são bundles diferentes, com caches
 * diferentes. Na prática a navegação deixa de fazer de duas a quatro chamadas
 * por clique, e de vez em quando paga uma.
 *
 * O PREÇO, e a trava: o perfil só sai do token se o token durar no máximo 15
 * minutos (JANELA_SEGUNDOS). Trocar o papel de alguém ou desativar alguém leva
 * até esse tempo para refletir na NAVEGAÇÃO, e não existe como derrubar a
 * sessão de outra pessoa pelo cliente atual (`auth.admin.signOut` exige o token
 * dela), então a validade do token é o teto real. Enquanto o projeto estiver no
 * padrão de 1 hora, esta função IGNORA o perfil do token e manda quem chamou
 * consultar o banco: lento e certo. As escritas nunca usam isto —
 * `requireAdmin` e `requireRole` conferem no banco, sempre atuais.
 */

/**
 * Validade máxima do token para o perfil dele valer: 15 minutos.
 *
 * É o atraso máximo aceito entre desativar alguém e ele parar de ver tela. A
 * conferência mora aqui, no código, e não só no painel do Supabase: sem ela, o
 * ganho de velocidade entraria no ar com o token de 1 hora do padrão e ninguém
 * veria a diferença — exceto quem fosse desativado.
 */
export const JANELA_SEGUNDOS = 900

/** Os campos que o hook acrescenta. Nomes com prefixo: `role` já existe no token do Supabase e é o papel do Postgres (`authenticated`), não o nosso. */
type ClaimsDoHook = {
  sub?: unknown
  email?: unknown
  exp?: unknown
  iat?: unknown
  user_role?: unknown
  user_active?: unknown
  user_name?: unknown
  user_store_name?: unknown
}

export type PerfilDoToken = {
  role: Role
  active: boolean
  name: string
  storeName: string | null
}

export type IdentidadeDoToken = {
  userId: string
  email: string
  /**
   * `null` quando o token não traz o papel — o hook ainda não foi ligado no
   * painel, falhou, ou o token dura mais que a janela. Quem chamou consulta o
   * banco nesse caso.
   *
   * Ausência cai no banco; valor errado não chega aqui, porque `getClaims()`
   * confere a assinatura antes. É o contrário do `|| padrão`, que cobre a
   * variável ausente e nunca a errada (ver lib/site.ts).
   */
  perfil: PerfilDoToken | null
}

/**
 * Lê identidade e perfil de um token JÁ VALIDADO por `getClaims()`.
 *
 * Nunca receba aqui um token que não passou por `getClaims()`: esta função não
 * confere assinatura nenhuma, ela só lê campos.
 */
export function lerToken(claims: unknown): IdentidadeDoToken | null {
  if (!claims || typeof claims !== 'object') return null
  const c = claims as ClaimsDoHook

  if (typeof c.sub !== 'string' || c.sub.length === 0) return null
  const userId = c.sub
  const email = typeof c.email === 'string' ? c.email : ''
  const semPerfil = { userId, email, perfil: null }

  // A janela, antes de qualquer campo: um token longo com o perfil dentro é
  // exatamente o estado que não queremos — rápido e desatualizado. Sem os dois
  // carimbos não há como medir a validade, e o que não se mede não passa.
  if (typeof c.exp !== 'number' || typeof c.iat !== 'number') return semPerfil
  if (c.exp - c.iat > JANELA_SEGUNDOS) return semPerfil

  // Papel, nome e `active` são o trio mínimo: as travas usam o papel, o menu
  // mostra o nome, e `active` decide se a pessoa entra. Vindo incompleto, o
  // token está pela metade e não serve -- consultar o banco custa 220 ms e
  // acerta, e NADA aqui vira palpite. Em especial `active`: tratar o ausente
  // como `true` deixaria entrar quem foi desativado se um dia o hook mudasse.
  //
  // O papel ainda passa por `ehPapelValido`: um valor fora da lista não vira
  // palpite nem erro de tela, cai no banco. Já o nome aceita string vazia de
  // propósito -- é só exibição, e o banco devolveria o mesmo vazio.
  if (
    typeof c.user_role !== 'string' || !ehPapelValido(c.user_role) ||
    typeof c.user_name !== 'string' ||
    typeof c.user_active !== 'boolean'
  ) {
    return semPerfil
  }

  return {
    userId,
    email,
    perfil: {
      role: c.user_role,
      active: c.user_active,
      name: c.user_name,
      // `null` é o valor legítimo de quem não é lojista, e o hook manda null.
      storeName: typeof c.user_store_name === 'string' ? c.user_store_name : null,
    },
  }
}

/**
 * O token responde sozinho, ou quem chamou precisa consultar o banco?
 *
 * Função à parte porque é a decisão que resolve a lentidão, e é a única parte
 * do caminho que dá para testar sem subir banco nem sessão.
 *
 * A REGRA, e ela não é sobre velocidade: **o proxy tem que ler da mesma fonte
 * que o guard da página daquela área**. Quando as duas discordam, a pessoa não
 * recebe um 403 -- ela entra num laço entre as duas camadas, porque o proxy
 * deixa passar e a página manda para o login, que o proxy manda de volta.
 *
 * - `influencer`: o guard do portal (`lib/portal/sessao.ts`) lê o banco, e
 *   `senha_definida_at` nem vai para o token (é a trava do primeiro acesso
 *   dele; com token curto a tela de senha reapareceria depois de definida).
 * - `indicador`: o guard da área dele (`lib/indicacao/sessao.ts`) também lê o
 *   banco. Sem esta linha, excluir um indicador o prendia em
 *   ERR_TOO_MANY_REDIRECTS entre /indicador e /indicador/login -- exatamente o
 *   bug que o `if (!profile)` do proxy existe para matar, de volta pela porta
 *   que o token abriu.
 * - papéis internos: o guard deles é `getUsuarioAtual()`, que lê o MESMO token.
 *   As duas camadas concordam, então não há laço -- e é onde está o ganho, que
 *   era o ponto da mudança.
 */
export function precisaDoBanco(perfil: PerfilDoToken | null): boolean {
  return !perfil || perfil.role === 'influencer' || perfil.role === 'indicador'
}

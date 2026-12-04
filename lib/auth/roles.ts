export type Role = 'admin' | 'finance' | 'marketing' | 'moderator' | 'influencer' | 'indicador'

/**
 * Os papeis INTERNOS -- os que aparecem no seletor de Configuracoes e os unicos
 * que /api/admin/create-user aceita.
 *
 * 'influencer' fica de fora de proposito. Ele so existe amarrado a um registro
 * de influenciador (constraint admin_profiles_vinculo_coerente, migration 014),
 * entao nasce apenas pela rota dedicada. Criar um pela tela de usuarios
 * produziria uma conta sem dono, que o banco recusa -- melhor nem oferecer.
 */
export const ROLES: Role[] = ['admin', 'finance', 'marketing', 'moderator']

// Rótulo de tela. "moderator" é o lojista — o valor de banco ficou por
// compatibilidade, mas a interface nunca deve dizer "moderador".
export const ROLE_LABELS: Record<Role, string> = {
  admin: 'Administrador',
  finance: 'Financeiro',
  // Criado em 04/12/2026: o time que poe influenciador no ar e cuida da oferta,
  // sem alcancar dinheiro. Nao e "admin de menos" -- ver MATRIX abaixo.
  marketing: 'Marketing',
  moderator: 'Lojista',
  influencer: 'Influenciador',
  // Programa de Indicacao (036). Nao e papel interno: nao entra em ROLES, e
  // can() responde false para ele em tudo -- a area dele e separada.
  indicador: 'Participante do Programa de Indicação',
}

export type Action =
  | 'coupons.read'
  | 'coupons.edit'
  | 'coupons.delete'
  | 'coupons.verify'
  | 'coupons.pay'
  | 'coupons.invoice'
  | 'validate'
  | 'coupons.express'
  | 'dashboard'
  | 'influencers.read'
  | 'influencers.edit'
  | 'influencers.ficha'
  | 'influencers.payment'
  | 'contracts.read'
  | 'contracts.dispense'
  | 'campaigns.edit'
  | 'settings'
  | 'indicadores.edit'

/**
 * O que cada papel pode no sistema interno.
 *
 * 'influencer' nao aparece em linha nenhuma, e isso e a regra: can() responde
 * false para tudo. O portal dele nao passa por esta matriz -- e uma area
 * separada, so de leitura, e o que ele ve la e decidido pela RLS.
 */
const MATRIX: Record<Action, Role[]> = {
  'coupons.read':     ['admin', 'finance', 'marketing', 'moderator'],
  'coupons.edit':     ['admin'],
  'coupons.delete':   ['admin'],
  'coupons.verify':   ['admin', 'finance'],
  // So admin marca "Pago" cupom a cupom. O Financeiro paga pela tela do
  // Financeiro (lancamento), que e atomica e respeita o livro.
  'coupons.pay':      ['admin'],
  'coupons.invoice':  ['admin', 'finance'],
  'validate':         ['admin', 'moderator'],
  // Cadastro express no balcao: so admin, como saida de emergencia. O Lojista
  // perdeu em 18/08 -- era o caminho que permitia inventar uma indicacao.
  'coupons.express':  ['admin'],
  'dashboard':        ['admin', 'finance', 'marketing'],
  'influencers.read': ['admin', 'finance', 'marketing'],
  'influencers.edit': ['admin', 'marketing'],
  // Qualificacao do contrato: CPF, endereco, estado civil. O Marketing entrou
  // em 04/12 porque e quem poe a pessoa no ar, e sem esses dados o contrato sai
  // com espaco em branco e nao da para aceitar. O FINANCEIRO continua fora --
  // ele nunca teve, e pagar nao depende de CPF.
  'influencers.ficha': ['admin', 'marketing'],
  // Dado bancario: so quem paga. O Lojista nao le nem pela API (RLS na tabela).
  'influencers.payment': ['admin', 'finance'],
  'contracts.read':   ['admin', 'finance', 'marketing'],
  // Autorizar parceria sem aceite no portal fica so com o dono. O Marketing
  // cadastra e negocia; quem dispensa a prova da parceria e o admin.
  'contracts.dispense': ['admin'],
  'campaigns.edit':   ['admin', 'marketing'],
  'settings':         ['admin'],
  // Teto de usos e encerramento do beneficio: o Financeiro e o gestor desse
  // programa, junto com o admin (decisao 9 da spec de 17/11).
  'indicadores.edit': ['admin', 'finance'],
}

export function can(role: string | null | undefined, action: Action): boolean {
  if (!role) return false
  return MATRIX[action].includes(role as Role)
}

/**
 * Para onde mandar quem bateu numa tela que nao e dele.
 *
 * Existia um `redirect('/admin/validar')` repetido em quatro paginas, de quando
 * o Lojista era o unico papel restrito -- para ele, Validar E a casa. Com o
 * Marketing (04/12) isso passou a jogar gente numa tela de balcao que ela nao
 * pode usar: a lista de vendedores vem vazia e a validacao responde 403.
 *
 * Nunca devolve uma tela que o proprio papel nao alcanca, senao vira loop com o
 * guard da tela de destino.
 */
export function casaDoPapel(role: string | null | undefined): string {
  if (can(role, 'dashboard')) return '/admin'
  if (can(role, 'validate')) return '/admin/validar'
  if (role === 'influencer') return '/portal'
  if (role === 'indicador') return '/indicador'
  return '/admin/login'
}

export function isRole(value: string): value is Role {
  return (ROLES as string[]).includes(value)
}

/**
 * Qualquer papel que o banco aceita, e não só os internos.
 *
 * `isRole` existe para o seletor de Configurações, então deixa 'influencer' e
 * 'indicador' de fora de propósito. Para conferir um papel que VEIO de fora
 * (de um token, por exemplo) é este aqui que serve: lá o que importa é "este
 * valor é um papel que existe?", e os seis existem.
 */
export function ehPapelValido(value: string): value is Role {
  return Object.prototype.hasOwnProperty.call(ROLE_LABELS, value)
}

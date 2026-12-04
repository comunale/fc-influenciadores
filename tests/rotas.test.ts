import { describe, it, expect } from 'vitest'
import { ROTAS_ADMIN, alcancaRota, rotasDoPapel } from '@/lib/auth/rotas'
import { ROLES, casaDoPapel } from '@/lib/auth/roles'

/**
 * O que esta suíte existe para impedir.
 *
 * Em 04/12/2026 o papel 'marketing' foi criado e entrou no menu, na matriz de
 * permissões e nos guards de página -- mas NÃO na tabela do proxy.ts, que era
 * uma segunda lista com a mesma informação. O proxy não achava rota nenhuma
 * para ele e a casa calculada também era '/admin', então redirecionava /admin
 * para /admin: ERR_TOO_MANY_REDIRECTS no login e papel inutilizável.
 *
 * Nenhum teste pegou, porque nenhum teste perguntava a coisa mais básica:
 * "este papel alcança as telas dele?". Agora pergunta.
 */
describe('rotas por papel', () => {
  it('todo papel interno alcança pelo menos uma tela', () => {
    for (const papel of ROLES) {
      expect(rotasDoPapel(papel).length, `${papel} não alcança tela nenhuma`).toBeGreaterThan(0)
    }
  })

  it('a casa de cada papel é uma rota que ele alcança', () => {
    // A condição que faltava: casa inalcançável = redirect para si mesmo.
    for (const papel of ROLES) {
      const casa = casaDoPapel(papel)
      expect(alcancaRota(papel, casa), `${papel}: casa ${casa} é inalcançável`).toBe(true)
    }
  })

  it('marketing entra nas telas dele e em nenhuma outra', () => {
    for (const rota of ['/admin', '/admin/cupons', '/admin/influencers',
                        '/admin/contratos', '/admin/campanhas']) {
      expect(alcancaRota('marketing', rota), `marketing deveria entrar em ${rota}`).toBe(true)
    }
    for (const rota of ['/admin/financeiro', '/admin/indicadores',
                        '/admin/configuracoes', '/admin/validar']) {
      expect(alcancaRota('marketing', rota), `marketing NÃO deveria entrar em ${rota}`).toBe(false)
    }
  })

  it('abre a ficha e o contrato, que são subrotas', () => {
    expect(alcancaRota('marketing', '/admin/influencers/abc-123')).toBe(true)
    expect(alcancaRota('marketing', '/admin/contratos/abc-123')).toBe(true)
  })

  it('o Dashboard é exato: nao serve de passe para o resto', () => {
    // Sem `exact`, '/admin' como prefixo casaria com '/admin/configuracoes'.
    expect(alcancaRota('marketing', '/admin/configuracoes')).toBe(false)
    expect(alcancaRota('finance', '/admin/configuracoes')).toBe(false)
    expect(alcancaRota('moderator', '/admin')).toBe(false)
  })

  it('admin passa em tudo, inclusive em rota que ninguem cadastrou', () => {
    expect(alcancaRota('admin', '/admin/qualquer-coisa-nova')).toBe(true)
  })

  it('papel desconhecido ou ausente nao alcanca nada', () => {
    for (const valor of [null, undefined, '', 'superadmin', 'influencer']) {
      expect(alcancaRota(valor, '/admin')).toBe(false)
      expect(alcancaRota(valor, '/admin/cupons')).toBe(false)
    }
  })

  it('o lojista continua só no balcão e nos cupons', () => {
    expect(rotasDoPapel('moderator').map((r) => r.href))
      .toEqual(['/admin/validar', '/admin/cupons'])
  })

  it('ninguem alcanca Configuracoes alem do admin', () => {
    const quemVe = ROTAS_ADMIN.find((r) => r.href === '/admin/configuracoes')!.roles
    expect(quemVe).toEqual(['admin'])
  })
})

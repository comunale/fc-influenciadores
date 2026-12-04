import { describe, it, expect } from 'vitest'
import { can, casaDoPapel, isRole, ROLES, ROLE_LABELS, type Role } from '@/lib/auth/roles'

// Testes puros da matriz de permissoes. Nao tocam banco nem rede.
// Se alguem mexer na matriz sem querer, quebra aqui em milissegundos.

describe('papeis do sistema', () => {
  it('tem exatamente quatro papeis internos', () => {
    expect(ROLES).toEqual(['admin', 'finance', 'marketing', 'moderator'])
  })

  it('nunca chama o lojista de "moderador" na interface', () => {
    // O valor de banco e 'moderator' por compatibilidade, mas a tela diz Lojista.
    // Ja enganou gente antes.
    expect(ROLE_LABELS.moderator).toBe('Lojista')
    expect(Object.values(ROLE_LABELS).join(' ')).not.toMatch(/moderador/i)
  })

  it('reconhece papel valido e recusa invalido', () => {
    expect(isRole('finance')).toBe(true)
    expect(isRole('store')).toBe(false)
    expect(isRole('superadmin')).toBe(false)
  })
})

describe('admin e superusuario', () => {
  it('pode todas as acoes, sem excecao', () => {
    const acoes = [
      'coupons.read', 'coupons.edit', 'coupons.delete', 'coupons.verify',
      'coupons.pay', 'coupons.invoice', 'validate', 'dashboard',
      'influencers.edit', 'campaigns.edit', 'settings',
    ] as const

    for (const acao of acoes) {
      expect(can('admin', acao), `admin deveria poder ${acao}`).toBe(true)
    }
  })
})

describe('financeiro', () => {
  it('confere e preenche NF, mas nao paga cupom a cupom (paga por lancamento)', () => {
    expect(can('finance', 'coupons.verify')).toBe(true)
    expect(can('finance', 'coupons.pay')).toBe(false)
    expect(can('finance', 'coupons.invoice')).toBe(true)
  })

  it('le cupons e ve o dashboard', () => {
    expect(can('finance', 'coupons.read')).toBe(true)
    expect(can('finance', 'dashboard')).toBe(true)
  })

  it('nao edita nem exclui cupom', () => {
    expect(can('finance', 'coupons.edit')).toBe(false)
    expect(can('finance', 'coupons.delete')).toBe(false)
  })

  it('nao valida no balcao nem mexe em configuracao', () => {
    expect(can('finance', 'validate')).toBe(false)
    expect(can('finance', 'settings')).toBe(false)
    expect(can('finance', 'campaigns.edit')).toBe(false)
    expect(can('finance', 'influencers.edit')).toBe(false)
  })
})

describe('marketing', () => {
  // Criado em 04/12/2026. O pedido era "liberar o sistema para o time de
  // marketing sem passar o Admin". O risco do papel novo nao e o que ele faz --
  // e o que ele passa a alcancar sem ninguem perceber.

  it('cadastra influenciador, parceria e campanha', () => {
    expect(can('marketing', 'influencers.read')).toBe(true)
    expect(can('marketing', 'influencers.edit')).toBe(true)
    expect(can('marketing', 'campaigns.edit')).toBe(true)
  })

  it('preenche a ficha, porque sem CPF o contrato sai com espaco em branco', () => {
    expect(can('marketing', 'influencers.ficha')).toBe(true)
    // E o Financeiro continua fora: nunca teve, e pagar nao depende de CPF.
    expect(can('finance', 'influencers.ficha')).toBe(false)
  })

  it('NUNCA alcanca dinheiro', () => {
    // A razao de o papel existir em vez de reusar 'finance'.
    expect(can('marketing', 'influencers.payment')).toBe(false) // dado bancario
    expect(can('marketing', 'coupons.verify')).toBe(false)      // conferir NF
    expect(can('marketing', 'coupons.invoice')).toBe(false)
    expect(can('marketing', 'coupons.pay')).toBe(false)
    expect(can('marketing', 'indicadores.edit')).toBe(false)
  })

  it('nao dispensa contrato -- autorizar parceria sem aceite e do dono', () => {
    expect(can('marketing', 'contracts.dispense')).toBe(false)
    expect(can('admin', 'contracts.dispense')).toBe(true)
    expect(can('finance', 'contracts.dispense')).toBe(false)
  })

  it('nao valida no balcao nem mexe em configuracao', () => {
    expect(can('marketing', 'validate')).toBe(false)
    expect(can('marketing', 'coupons.express')).toBe(false)
    expect(can('marketing', 'settings')).toBe(false)
    expect(can('marketing', 'coupons.delete')).toBe(false)
    expect(can('marketing', 'coupons.edit')).toBe(false)
  })

  it('le cupom e contrato para acompanhar, sem escrever', () => {
    expect(can('marketing', 'coupons.read')).toBe(true)
    expect(can('marketing', 'contracts.read')).toBe(true)
    expect(can('marketing', 'dashboard')).toBe(true)
  })
})

describe('casa do papel', () => {
  // Existia um redirect('/admin/validar') repetido em quatro paginas, de quando
  // o Lojista era o unico papel restrito. Com o Marketing isso jogava gente
  // numa tela de balcao que ela nao pode usar.
  it('manda cada papel para uma tela que ele alcanca', () => {
    expect(casaDoPapel('admin')).toBe('/admin')
    expect(casaDoPapel('finance')).toBe('/admin')
    expect(casaDoPapel('marketing')).toBe('/admin')
    expect(casaDoPapel('moderator')).toBe('/admin/validar')
    expect(casaDoPapel('influencer')).toBe('/portal')
    expect(casaDoPapel('indicador')).toBe('/indicador')
  })

  it('nunca devolve uma tela que o papel nao alcanca', () => {
    // Senao vira loop: a tela de destino redireciona de volta.
    for (const papel of ROLES) {
      const casa = casaDoPapel(papel)
      if (casa === '/admin') expect(can(papel, 'dashboard')).toBe(true)
      if (casa === '/admin/validar') expect(can(papel, 'validate')).toBe(true)
    }
  })

  it('sem papel vai para o login, nao para uma tela interna', () => {
    expect(casaDoPapel(null)).toBe('/admin/login')
    expect(casaDoPapel('superadmin')).toBe('/admin/login')
  })
})

describe('lojista', () => {
  it('valida cupom no balcao e le a lista', () => {
    expect(can('moderator', 'validate')).toBe(true)
    expect(can('moderator', 'coupons.read')).toBe(true)
  })

  it('nao encosta em nada financeiro', () => {
    // O motivo de existir do sistema: o balcao nao pode se auto-certificar.
    expect(can('moderator', 'coupons.verify')).toBe(false)
    expect(can('moderator', 'coupons.pay')).toBe(false)
    expect(can('moderator', 'coupons.invoice')).toBe(false)
  })

  it('nao edita, nao exclui e nao ve o dashboard', () => {
    expect(can('moderator', 'coupons.edit')).toBe(false)
    expect(can('moderator', 'coupons.delete')).toBe(false)
    expect(can('moderator', 'dashboard')).toBe(false)
    expect(can('moderator', 'settings')).toBe(false)
  })
})

describe('papel ausente ou desconhecido', () => {
  it('nao pode nada', () => {
    for (const valor of [null, undefined, '', 'store', 'superadmin']) {
      expect(can(valor as unknown as Role, 'coupons.read')).toBe(false)
      expect(can(valor as unknown as Role, 'coupons.pay')).toBe(false)
    }
  })
})

describe('papel influencer', () => {
  it('nao pode nada na matriz interna', () => {
    // Ele nao aparece em nenhuma linha do MATRIX. O padrao e negar.
    expect(can('influencer', 'coupons.read')).toBe(false)
    expect(can('influencer', 'validate')).toBe(false)
    expect(can('influencer', 'influencers.payment')).toBe(false)
    expect(can('influencer', 'dashboard')).toBe(false)
    expect(can('influencer', 'settings')).toBe(false)
  })

  it('fica fora do seletor de usuarios internos', () => {
    // Conta de influenciador so nasce pela rota que amarra o vinculo.
    expect(ROLES).not.toContain('influencer')
    expect(isRole('influencer')).toBe(false)
  })

  it('tem rotulo proprio de tela', () => {
    expect(ROLE_LABELS.influencer).toBe('Influenciador')
  })
})

import { describe, it, expect } from 'vitest'
import { SELECT_DO_CARTAO } from '@/lib/coupons/campos-do-cartao'

/**
 * O que esta suite existe para impedir: um `select('*')` de volta na pagina
 * publica do cupom.
 *
 * Ate 04/12/2026 era isso que estava la. `/cupom/FOX-XXXXXX` nao pede login, e
 * a pagina entrega o cupom para um componente de CLIENTE -- entao o React
 * serializava a linha inteira no HTML, e o codigo-fonte da pagina mostrava o
 * CPF, o telefone e o e-mail do cliente, mais a comissao da influenciadora.
 *
 * A pagina nao mostrava nada disso. So carregava.
 */
describe('campos da pagina publica do cupom', () => {
  /** As colunas simples do select, sem as relacoes. */
  const colunas = SELECT_DO_CARTAO.split(',')
    .map((p) => p.trim())
    .filter((p) => !p.includes('(') && !p.includes(')'))

  it('nao existe curinga: coluna nenhuma entra sem ser nomeada', () => {
    expect(SELECT_DO_CARTAO).not.toContain('*')
  })

  it.each([
    'customer_cpf',
    'customer_phone',
    'customer_email',
    'indicador_cpf',
    'commission_per_sale',
    'invoice_number',
    'paid',
    'verified',
    'used_by_admin',
    'seller_id',
  ])('nao carrega %s', (campo) => {
    expect(SELECT_DO_CARTAO).not.toContain(campo)
  })

  it('carrega o que o cartao desenha, e nada mais', () => {
    // Se o cartao passar a mostrar um campo novo, este teste falha e obriga a
    // decisao a ser consciente -- que e o ponto.
    expect(colunas).toEqual([
      'coupon_number',
      'status',
      'customer_name',
      'discount_type',
      'discount_value',
      'expires_at',
    ])
  })

  it('do influenciador vai o @, nunca o nome', () => {
    expect(SELECT_DO_CARTAO).toContain('influencers(instagram_handle)')
    expect(SELECT_DO_CARTAO).not.toMatch(/influencers\([^)]*\bname\b/)
  })

  it('cupom de indicacao tambem tem titulo: a campanha entra junto da parceria', () => {
    // Sem `campaigns(...)` o cupom IMPRESSO do Programa de Indicacao saia com o
    // titulo em branco, e e o papel que o comprador leva para a loja.
    expect(SELECT_DO_CARTAO).toContain('campaigns(coupon_title, coupon_description)')
    expect(SELECT_DO_CARTAO).toContain('partnerships(coupon_title, coupon_description)')
  })
})

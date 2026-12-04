/**
 * As colunas que a pagina publica do cupom pode ler. Mora aqui, e nao na
 * pagina, para um teste poder fixa-la.
 *
 * `/cupom/FOX-XXXXXX` nao pede login: quem tem o link entra. E a pagina entrega
 * o cupom para `CouponCard`, que e componente de CLIENTE -- entao o React
 * serializa a prop inteira no HTML, inclusive o campo que o cartao nao desenha.
 * Com `select('*')`, que era o que estava la ate 04/12/2026, o codigo-fonte da
 * pagina trazia:
 *
 *   customer_cpf, customer_phone, customer_email, invoice_number,
 *   commission_per_sale, paid, verified, indicador_cpf
 *
 * ou seja: o CPF e o telefone do cliente, e quanto a influenciadora ganha
 * naquela venda, num endereco que se encaminha por WhatsApp. A pagina nao
 * mostrava nada disso -- so carregava.
 *
 * REGRA: nada entra nesta lista que o cartao nao mostre. Campo novo entra aqui
 * E no tipo de `CouponCard` -- os dois, de proposito, para a decisao ser
 * consciente.
 *
 * E UMA string literal, nao um array montado com `join`: o supabase-js le o
 * texto do `select` em tempo de compilacao para tipar a resposta, e com um
 * `string` qualquer ele devolve `GenericStringError` e a pagina perde o tipo.
 *
 * As relacoes: so o @ do influenciador (o nome dele nao tem o que fazer no
 * papel do cliente) e os textos do cupom. Cupom de indicacao nao tem parceria,
 * entao `campaigns` entra junto -- sem ela o cupom IMPRESSO do Programa de
 * Indicacao saia com o titulo em branco, e e o papel que o comprador leva para
 * a loja.
 */
export const SELECT_DO_CARTAO =
  'coupon_number, status, customer_name, discount_type, discount_value, expires_at, influencers(instagram_handle), indicadores(nome), campaigns(coupon_title, coupon_description), partnerships(coupon_title, coupon_description)'

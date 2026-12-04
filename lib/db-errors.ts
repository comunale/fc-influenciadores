/**
 * Traduz erro do Postgres para portugues.
 *
 * O admin pode apagar tudo, mas o banco protege o historico: as chaves
 * estrangeiras de `coupons` sao RESTRICT, entao quem ja gerou cupom nao some.
 * Sem isso, apagar um influenciador destruiria o historico financeiro dele.
 */
export function mensagemDeErro(msg: string, entidade = 'registro'): string {
  // 23503 = foreign_key_violation
  if (/violates foreign key constraint|23503/i.test(msg)) {
    if (msg.includes('coupons_influencer_id_fkey')) {
      return 'Este influencer já tem cupons gerados e não pode ser excluído. Desative-o para tirá-lo de circulação sem perder o histórico.'
    }
    if (msg.includes('coupons_campaign_id_fkey')) {
      return 'Esta campanha já tem cupons gerados e não pode ser excluída. Desative-a para encerrá-la sem perder o histórico.'
    }
    if (msg.includes('coupons_seller_id_fkey')) {
      return 'Este vendedor já validou cupons e não pode ser excluído. Desative-o para tirá-lo da lista do balcão.'
    }
    return `Existem registros vinculados a este ${entidade}. Desative em vez de excluir.`
  }

  if (msg.includes('influencers_coupon_code_key')) {
    return 'Já existe um influencer com este código de cupom.'
  }

  return msg
}

/**
 * Confere se a exclusão realmente aconteceu. Devolve o recado de erro, ou
 * `null` quando apagou mesmo.
 *
 * O PostgREST responde 204 em DOIS casos diferentes: apagou, e não apagou
 * nada -- porque a RLS recusou, ou porque a linha já não existia. Sem
 * `.select()` no `.delete()`, os dois chegam aqui como `error: null`, e a tela
 * canta "excluído" sem ter apagado coisa alguma.
 *
 * Em 04/12/2026 o César excluiu um influenciador de teste, viu "excluído", e
 * descobriu depois -- ao tentar cadastrar de novo e ouvir "já existe" -- que
 * ele nunca tinha saído do banco. Era o quinto lugar do sistema com o mesmo
 * `.delete()` cego.
 *
 * A regra: `.delete()` sem `.select()` não é exclusão confirmada, é esperança.
 */
export function conferirExclusao(
  resultado: { data: unknown[] | null; error: { message: string } | null },
  entidade = 'registro'
): string | null {
  if (resultado.error) return mensagemDeErro(resultado.error.message, entidade)
  if (!resultado.data || resultado.data.length === 0) {
    return `Nada foi excluído. Ou este ${entidade} já não existia, ou seu usuário não tem permissão para apagá-lo. Atualize a página e confira antes de tentar de novo.`
  }
  return null
}

/**
 * As regras da senha, em um lugar só -- e em forma de lista para a tela
 * mostrar ENQUANTO a pessoa digita.
 *
 * Campo de senha é o único lugar do sistema onde a pessoa não vê o que
 * escreveu. O placeholder, que era onde a regra morava, some no primeiro
 * caractere; o erro só aparece depois de enviar, com o campo já limpo. Quem
 * não sabe a regra tenta de novo adivinhando -- e a primeira entrada no portal
 * é justamente o momento em que o influenciador está sozinho, sem ninguém da
 * FOX ao lado para explicar.
 */

/** Portal do influenciador. Era 8; subiu em 02/10/2026 junto com a decisão
 *  sobre a assinatura -- é essa senha que sustenta o aceite do contrato. */
export const MINIMO_PORTAL = 12

/**
 * Usuários internos, criados em Configurações.
 *
 * Era 8 até 04/12/2026, quando o papel Marketing entrou e a conta deixou de
 * ser "só o César e o balcão". Estava invertido: quem lê CPF e telefone de
 * cliente e cadastra parceria com valor usava a senha mais curta do sistema.
 * Vale só para senha NOVA -- ninguém foi deslogado e nenhuma senha em uso
 * parou de funcionar.
 */
export const MINIMO_INTERNO = 12

export type RegraDaSenha = {
  texto: string
  /** `true` = cumprida. */
  ok: boolean
}

export function regrasDaSenha(opcoes: {
  senha: string
  minimo: number
  /** A confirmação, quando a tela pede para repetir. */
  repetir?: string
  /** A senha que esta não pode repetir (a atual), quando a rota recusa. */
  diferenteDe?: string
  /** Como chamar essa outra senha na frase. */
  rotuloDiferente?: string
}): RegraDaSenha[] {
  const { senha, minimo, repetir, diferenteDe, rotuloDiferente } = opcoes
  const regras: RegraDaSenha[] = [
    { texto: `Ao menos ${minimo} caracteres`, ok: senha.length >= minimo },
  ]

  // Campo vazio não é regra cumprida: nasceria toda verde e não instruiria
  // nada. Só o comprimento pode ser julgado com a senha em branco (e dá falso).
  if (diferenteDe !== undefined) {
    regras.push({
      texto: `Diferente d${rotuloDiferente ?? 'a senha atual'}`,
      ok: senha.length > 0 && senha !== diferenteDe,
    })
  }
  if (repetir !== undefined) {
    regras.push({
      texto: 'As duas iguais',
      ok: senha.length > 0 && senha === repetir,
    })
  }

  return regras
}

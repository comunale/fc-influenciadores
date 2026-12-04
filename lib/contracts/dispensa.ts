/**
 * O que acontece com o contrato quando o admin dispensa -- ou volta a exigir.
 *
 * Mora fora da rota porque é a única parte do lote que pode destruir alguma
 * coisa: cancelar um contrato ACEITO apagaria exatamente a prova que o aceite
 * serve para produzir (data, hora e IP de quem assinou). Função pura, para que
 * essa recusa tenha teste próprio em vez de depender de ler a rota com atenção.
 *
 * `null` = não encoste neste contrato.
 */
export type StatusDoContrato = 'rascunho' | 'aguardando' | 'aceito' | 'descumprido' | 'cancelado'

export function statusAoDispensar(
  atual: StatusDoContrato | null,
  dispensar: boolean
): StatusDoContrato | null {
  if (dispensar) {
    // Só o que ainda espera um aceite que nunca virá. Aceito e descumprido são
    // história, e história não se reescreve.
    return atual === 'aguardando' || atual === 'rascunho' ? 'cancelado' : null
  }
  // Voltando a exigir: reabre QUALQUER contrato cancelado, sem distinguir quem
  // cancelou. Hoje isso é exato, porque esta rota é a única coisa no sistema
  // que escreve 'cancelado' em contracts (a de settlements escreve na tabela
  // settlements, que é outra). Se algum dia aparecer um cancelamento manual,
  // isto passa a reabrir o cancelamento dele também.
  return atual === 'cancelado' ? 'aguardando' : null
}

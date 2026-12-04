/**
 * O endereco do site. UMA fonte, com conferencia.
 *
 * Era `process.env.NEXT_PUBLIC_SITE_URL || 'https://...'` repetido em seis
 * lugares -- o link do influenciador na lista, na ficha e no portal, o QR do
 * cupom, o QR do express e o texto do contrato.
 *
 * Em 04/12/2026 a variavel foi para a Vercel com a URL do SUPABASE colada no
 * campo errado, e os seis lugares passaram a montar
 * `https://<projeto>.supabase.co/c/VALENTIMOANJO`. O link na bio do
 * influenciador, o QR que o balcao le e o contrato gravado no banco: todos
 * apontando para o banco de dados, que responde
 * `{"error":"requested path is invalid"}`. Ninguem percebeu porque `|| padrao`
 * so cobre a variavel AUSENTE, nunca a variavel ERRADA.
 *
 * Entao aqui o valor e conferido antes de valer. Host de Supabase nunca e o
 * site deste app -- e o banco -- e URL que nem e URL tambem nao serve. Nos dois
 * casos cai no dominio oficial, que e o que estava no `||` o tempo todo.
 *
 * `NEXT_PUBLIC_*` entra no codigo no BUILD, nao na hora de rodar: trocar a
 * variavel na Vercel sem refazer o deploy nao muda nada do que ja esta no ar.
 */
export const SITE_PADRAO = 'https://influenciadores.foxcycles.com.br'

export function siteUrl(valor = process.env.NEXT_PUBLIC_SITE_URL): string {
  if (!valor) return SITE_PADRAO

  let host: string
  try {
    host = new URL(valor).hostname
  } catch {
    // Nem URL e. Melhor o dominio oficial do que `undefined/c/CODIGO`.
    return SITE_PADRAO
  }

  if (host === 'supabase.co' || host.endsWith('.supabase.co')) return SITE_PADRAO

  // Sem a barra do fim: quem usa isto sempre concatena `/c/...` logo em seguida.
  return valor.replace(/\/+$/, '')
}

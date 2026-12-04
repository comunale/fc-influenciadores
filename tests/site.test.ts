import { describe, it, expect } from 'vitest'
import { siteUrl, SITE_PADRAO } from '@/lib/site'

/**
 * O que esta suite existe para impedir: o link do influenciador apontando para
 * lugar nenhum porque a variavel veio errada.
 *
 * Em 04/12/2026 `NEXT_PUBLIC_SITE_URL` foi para a Vercel com a URL do SUPABASE
 * colada no campo errado. Os seis lugares que montavam o link passaram a
 * produzir `https://<projeto>.supabase.co/c/CODIGO`: o link na bio do
 * influenciador, o QR que o balcao le, e o texto do contrato gravado no banco.
 * O Supabase respondia `{"error":"requested path is invalid"}`.
 *
 * O `|| padrao` que existia nos seis lugares nao pegou nada: ele cobre a
 * variavel AUSENTE, nunca a variavel ERRADA.
 */
describe('endereco do site', () => {
  it('sem variavel, usa o dominio oficial', () => {
    expect(siteUrl(undefined)).toBe(SITE_PADRAO)
    expect(siteUrl('')).toBe(SITE_PADRAO)
  })

  it('host do Supabase NUNCA e o site: e o banco', () => {
    expect(siteUrl('https://uufrrhqrafxybdhkhvln.supabase.co')).toBe(SITE_PADRAO)
    expect(siteUrl('https://supabase.co')).toBe(SITE_PADRAO)
  })

  it('valor que nem e URL tambem cai no padrao', () => {
    // Senao o link sai como `undefined/c/CODIGO`, que e pior: parece link.
    expect(siteUrl('influenciadores.foxcycles.com.br')).toBe(SITE_PADRAO)
    expect(siteUrl('cole aqui a url')).toBe(SITE_PADRAO)
  })

  it('endereco de verdade passa inteiro', () => {
    expect(siteUrl('https://influenciadores.foxcycles.com.br')).toBe(
      'https://influenciadores.foxcycles.com.br'
    )
    // Dominio novo legitimo nao pode ser barrado: a regra recusa o Supabase e o
    // que nem e URL, nunca "o que eu nao conheco".
    expect(siteUrl('https://parcerias.foxcycles.com.br')).toBe('https://parcerias.foxcycles.com.br')
  })

  it('tira a barra do fim: quem usa concatena /c/ logo depois', () => {
    // `https://site.com.br//c/CODIGO` funciona em alguns servidores e em outros
    // nao. Melhor nao descobrir qual e o nosso pelo link que esta na bio.
    expect(siteUrl('https://influenciadores.foxcycles.com.br/')).toBe(
      'https://influenciadores.foxcycles.com.br'
    )
  })

  it('o resultado sempre serve para `new URL()` -- o proxy depende disso', () => {
    // O proxy faz `new URL(siteUrl()).hostname` para o 301 do dominio legado.
    for (const v of [undefined, '', 'nao e url', 'https://x.supabase.co', 'https://a.com.br/']) {
      expect(() => new URL(siteUrl(v))).not.toThrow()
    }
  })
})

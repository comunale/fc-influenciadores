import { describe, it, expect } from 'vitest'
import { regrasDaSenha, MINIMO_PORTAL, MINIMO_INTERNO } from '@/lib/auth/senha'

/**
 * O que esta suíte existe para impedir: uma lista de regras que nasce toda
 * VERDE com o campo vazio. Ela é mostrada enquanto a pessoa digita, então
 * "cumprida" antes de digitar qualquer coisa não instrui nada -- ensina que as
 * regras não valem.
 */
describe('regras da senha', () => {
  it('com o campo vazio, nenhuma regra está cumprida', () => {
    const regras = regrasDaSenha({
      senha: '', minimo: MINIMO_PORTAL, repetir: '', diferenteDe: '',
    })
    expect(regras).toHaveLength(3)
    expect(regras.every((r) => !r.ok)).toBe(true)
  })

  it('o comprimento é o mínimo que a rota exige, não um a mais', () => {
    const doze = 'a'.repeat(MINIMO_PORTAL)
    expect(regrasDaSenha({ senha: doze, minimo: MINIMO_PORTAL })[0].ok).toBe(true)
    expect(regrasDaSenha({ senha: doze.slice(1), minimo: MINIMO_PORTAL })[0].ok).toBe(false)
  })

  it('repetir a senha enviada pela FOX não passa', () => {
    // A rota recusa (senha_atual === senha_nova); a tela tem que dizer antes.
    const enviada = 'SenhaQueAFoxMandou1#'
    const regras = regrasDaSenha({
      senha: enviada, minimo: MINIMO_PORTAL, diferenteDe: enviada,
    })
    expect(regras[1].ok).toBe(false)
    expect(regrasDaSenha({
      senha: enviada + 'x', minimo: MINIMO_PORTAL, diferenteDe: enviada,
    })[1].ok).toBe(true)
  })

  it('a confirmação só conta quando as duas foram digitadas', () => {
    const r = (senha: string, repetir: string) =>
      regrasDaSenha({ senha, minimo: MINIMO_PORTAL, repetir })[1].ok
    expect(r('', '')).toBe(false)
    expect(r('umaSenhaLonga123', 'outraCoisa')).toBe(false)
    expect(r('umaSenhaLonga123', 'umaSenhaLonga123')).toBe(true)
  })

  it('a tela só mostra a regra que aquele formulário tem', () => {
    // Configurações não pede confirmação nem senha atual: uma regra só.
    expect(regrasDaSenha({ senha: 'abc', minimo: MINIMO_INTERNO })).toHaveLength(1)
  })

  it('o rótulo da senha a evitar é escolhido por quem chama', () => {
    const [, diferente] = regrasDaSenha({
      senha: 'x', minimo: MINIMO_PORTAL, diferenteDe: 'y',
      rotuloDiferente: 'a senha que a FoxCycles enviou',
    })
    expect(diferente.texto).toBe('Diferente da senha que a FoxCycles enviou')
  })

  it('o portal exige mais que o interno, e os dois são os números das rotas', () => {
    expect(MINIMO_PORTAL).toBe(12)
    expect(MINIMO_INTERNO).toBe(8)
  })
})

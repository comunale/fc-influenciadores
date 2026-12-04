import { describe, it, expect } from 'vitest'
import { regrasDaSenha, MINIMO_PORTAL, MINIMO_INTERNO } from '@/lib/auth/senha'
import { SENHA_MINIMA } from '@/lib/indicacao/cadastro'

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

  it('senha interna em uso não para de funcionar, só a nova é cobrada', () => {
    // O mínimo subiu de 8 para 12 em 04/12/2026. Ele é checado na hora de
    // DEFINIR, nunca na hora de entrar -- o login não consulta estas regras.
    expect(regrasDaSenha({ senha: 'oitochar', minimo: MINIMO_INTERNO })[0].ok).toBe(false)
  })

  it('o rótulo da senha a evitar é escolhido por quem chama', () => {
    const [, diferente] = regrasDaSenha({
      senha: 'x', minimo: MINIMO_PORTAL, diferenteDe: 'y',
      rotuloDiferente: 'a senha que a FoxCycles enviou',
    })
    expect(diferente.texto).toBe('Diferente da senha que a FoxCycles enviou')
  })

  it('o interno nunca é mais frouxo que o portal', () => {
    // Quem tem conta interna lê CPF e telefone de cliente e cadastra parceria
    // com valor. Exigir dele menos do que do influenciador é o avesso.
    expect(MINIMO_PORTAL).toBe(12)
    expect(MINIMO_INTERNO).toBeGreaterThanOrEqual(MINIMO_PORTAL)
  })

  it('o autocadastro do Programa de Indicação usa o MESMO mínimo', () => {
    // Em 04/12/2026 o portal e o interno subiram para 12 e este ficou em 8 --
    // justamente na única conta que um estranho cria sozinho, sem admin no
    // caminho, e cuja recuperação de senha é manual. Três números para a mesma
    // regra, e o mais frouxo na porta da rua.
    expect(SENHA_MINIMA).toBe(MINIMO_PORTAL)
  })
})

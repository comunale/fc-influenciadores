import { describe, it, expect } from 'vitest'
import { statusAoDispensar, type StatusDoContrato } from '@/lib/contracts/dispensa'

describe('dispensar contrato', () => {
  it('cancela o que ainda espera aceite', () => {
    expect(statusAoDispensar('aguardando', true)).toBe('cancelado')
    expect(statusAoDispensar('rascunho', true)).toBe('cancelado')
  })

  // O que esta suíte existe para impedir: um contrato aceito guarda data, hora
  // e IP de quem assinou. Cancelá-lo apagaria a única prova da parceria.
  //
  // E o que ela NÃO alcança: o aceite que chega entre a leitura do status e a
  // escrita. Essa corrida não cabe numa função pura -- quem a barra é o
  // compare-and-set da rota (.eq('status', <o que lemos>)). Se alguém tirar
  // aquele eq, estes testes continuam verdes e a prova volta a poder ser
  // sobrescrita.
  it('NUNCA encosta em contrato aceito ou descumprido', () => {
    for (const s of ['aceito', 'descumprido'] as StatusDoContrato[]) {
      expect(statusAoDispensar(s, true)).toBeNull()
      expect(statusAoDispensar(s, false)).toBeNull()
    }
  })

  it('parceria sem contrato nenhum não tem o que cancelar', () => {
    expect(statusAoDispensar(null, true)).toBeNull()
  })

  it('voltar a exigir reabre o cancelado, e só ele', () => {
    expect(statusAoDispensar('cancelado', false)).toBe('aguardando')
    expect(statusAoDispensar('aguardando', false)).toBeNull()
  })

  // Limite conhecido e aceito: a função recebe só o status, então não sabe
  // QUEM cancelou. Hoje não há cancelamento manual de contrato no sistema.
  // Se passar a haver, "voltar a exigir" vai reabrir aquele também.
  it('um rascunho dispensado volta como aguardando, não como rascunho', () => {
    expect(statusAoDispensar('rascunho', true)).toBe('cancelado')
    expect(statusAoDispensar('cancelado', false)).toBe('aguardando')
  })

  it('dispensar duas vezes não faz nada na segunda', () => {
    expect(statusAoDispensar('cancelado', true)).toBeNull()
  })
})

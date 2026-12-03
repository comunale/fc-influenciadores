import { describe, it, expect } from 'vitest'
import { statusAoDispensar, type StatusDoContrato } from '@/lib/contracts/dispensa'

describe('dispensar contrato', () => {
  it('cancela o que ainda espera aceite', () => {
    expect(statusAoDispensar('aguardando', true)).toBe('cancelado')
    expect(statusAoDispensar('rascunho', true)).toBe('cancelado')
  })

  // O que esta suíte existe para impedir: um contrato aceito guarda data, hora
  // e IP de quem assinou. Cancelá-lo apagaria a única prova da parceria.
  it('NUNCA encosta em contrato aceito ou descumprido', () => {
    for (const s of ['aceito', 'descumprido'] as StatusDoContrato[]) {
      expect(statusAoDispensar(s, true)).toBeNull()
      expect(statusAoDispensar(s, false)).toBeNull()
    }
  })

  it('parceria sem contrato nenhum não tem o que cancelar', () => {
    expect(statusAoDispensar(null, true)).toBeNull()
  })

  it('voltar a exigir desfaz só o cancelamento', () => {
    expect(statusAoDispensar('cancelado', false)).toBe('aguardando')
    expect(statusAoDispensar('aguardando', false)).toBeNull()
  })

  it('dispensar duas vezes não faz nada na segunda', () => {
    expect(statusAoDispensar('cancelado', true)).toBeNull()
  })
})

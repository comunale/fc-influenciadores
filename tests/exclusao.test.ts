import { describe, it, expect } from 'vitest'
import { conferirExclusao } from '@/lib/db-errors'

/**
 * O que esta suíte existe para impedir.
 *
 * Em 04/12/2026 o César excluiu um influenciador de teste, leu "Influencer
 * excluído", e só descobriu que nada tinha saído do banco ao tentar cadastrar
 * de novo e ouvir "Código de cupom já existe". O `.delete()` do PostgREST
 * responde igual quando apaga e quando não apaga nada -- RLS recusou, ou a
 * linha já não estava lá. Sem `.select()`, `error` vem `null` nos dois casos.
 *
 * A assimetria é que torna o defeito caro: quem exclui vai embora acreditando,
 * e a verdade só aparece muito depois, por outro caminho.
 */
describe('conferir exclusão', () => {
  it('lista vazia NÃO é exclusão bem-sucedida', () => {
    expect(conferirExclusao({ data: [], error: null }, 'influencer'))
      .toMatch(/Nada foi excluído/)
  })

  it('data nula também não é', () => {
    // O cliente devolve `null` em vez de `[]` em algumas respostas; os dois
    // querem dizer a mesma coisa e nenhum quer dizer "apagou".
    expect(conferirExclusao({ data: null, error: null })).toMatch(/Nada foi excluído/)
  })

  it('uma linha de volta é exclusão de verdade: nenhum recado', () => {
    expect(conferirExclusao({ data: [{ id: 'abc' }], error: null }, 'influencer')).toBeNull()
  })

  it('erro do banco continua traduzido, não vira o recado genérico', () => {
    const r = conferirExclusao(
      { data: null, error: { message: 'violates foreign key constraint "coupons_influencer_id_fkey"' } },
      'influencer'
    )
    expect(r).toMatch(/já tem cupons gerados/)
    expect(r).not.toMatch(/Nada foi excluído/)
  })

  it('o recado diz o que a pessoa precisa saber: pode ser permissão', () => {
    // Zero linhas tem duas causas e a tela não sabe qual foi. Dizer as duas é
    // melhor do que escolher a errada com confiança.
    const r = conferirExclusao({ data: [], error: null }, 'vendedor')!
    expect(r).toContain('vendedor')
    expect(r).toMatch(/permissão/)
  })
})

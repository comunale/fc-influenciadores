import { describe, it, expect } from 'vitest'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { lerToken, precisaDoBanco, JANELA_SEGUNDOS } from '@/lib/auth/claims'

const AGORA = 1_765_000_000

// O token completo que o hook produz, com a validade de 15 minutos que o painel
// precisa estar configurado para emitir.
const completo = {
  sub: '11111111-1111-1111-1111-111111111111',
  email: 'cesar@c2ma.com.br',
  role: 'authenticated', // papel do Postgres -- NÃO é o do sistema
  iat: AGORA,
  exp: AGORA + JANELA_SEGUNDOS,
  user_role: 'admin',
  user_active: true,
  user_name: 'César',
  user_store_name: null,
}

describe('lerToken', () => {
  it('lê identidade e perfil de um token completo', () => {
    expect(lerToken(completo)).toEqual({
      userId: '11111111-1111-1111-1111-111111111111',
      email: 'cesar@c2ma.com.br',
      perfil: { role: 'admin', active: true, name: 'César', storeName: null },
    })
  })

  // A armadilha: `role` no token do Supabase é o papel do Postgres. Se algum dia
  // alguém ler `claims.role` achando que é o papel do sistema, todo usuário
  // logado passa a ser 'authenticated' -- que não é papel nenhum, e `casaDoPapel`
  // manda para o login. Este teste existe para o nome não ser trocado de volta.
  it('nao confunde o papel do sistema com o papel do Postgres', () => {
    const r = lerToken({ ...completo, user_role: 'finance' })
    expect(r?.perfil?.role).toBe('finance')
  })

  it('sem token, sem identidade', () => {
    expect(lerToken(null)).toBeNull()
    expect(lerToken(undefined)).toBeNull()
    expect(lerToken({})).toBeNull()
    expect(lerToken('eyJhbGci')).toBeNull()
    expect(lerToken({ sub: '' })).toBeNull()
  })

  // Hook ainda não ligado no painel: a identidade vale (a assinatura foi
  // conferida), o perfil não vem, e quem chamou consulta o banco.
  it('token sem os campos do hook devolve identidade e perfil null', () => {
    const r = lerToken({ sub: 'abc', email: 'a@b.c', role: 'authenticated', iat: AGORA, exp: AGORA + 60 })
    expect(r).toEqual({ userId: 'abc', email: 'a@b.c', perfil: null })
  })

  // O ponto que mais importa: nenhum campo de permissão é adivinhado.
  it('token pela metade NUNCA vira perfil adivinhado', () => {
    const meias = [
      { ...completo, user_role: undefined },
      { ...completo, user_role: '' },
      // Papel que não existe no sistema: não vira palpite nem tela quebrada,
      // cai no banco.
      { ...completo, user_role: 'superadmin' },
      { ...completo, user_role: 'authenticated' },
      { ...completo, user_name: undefined },
      { ...completo, user_active: undefined },
      // 'false' texto e 0 não são `false` booleano: viriam de um hook alterado
      // e não podem passar por "ativo".
      { ...completo, user_active: 'true' },
      { ...completo, user_active: 1 },
    ]
    for (const claims of meias) {
      expect(lerToken(claims)?.perfil, JSON.stringify(claims)).toBeNull()
    }
  })

  // A trava que faz o passo 3 do BACKLOG (encurtar a sessão para 15 min) se
  // conferir sozinho: com o token de 1 hora do padrão, o perfil do token é
  // ignorado e tudo volta a consultar o banco -- lento, e nunca uma hora de
  // tela para quem foi desativado.
  it('token mais longo que a janela nao entrega perfil', () => {
    const umaHora = { ...completo, exp: AGORA + 3600 }
    expect(lerToken(umaHora)?.perfil).toBeNull()
    expect(lerToken(umaHora)?.userId).toBe(completo.sub)

    const noLimite = { ...completo, exp: AGORA + JANELA_SEGUNDOS }
    expect(lerToken(noLimite)?.perfil).not.toBeNull()

    const umSegundoDemais = { ...completo, exp: AGORA + JANELA_SEGUNDOS + 1 }
    expect(lerToken(umSegundoDemais)?.perfil).toBeNull()
  })

  it('sem os carimbos de validade, o perfil nao vale', () => {
    const { exp: _e, ...semExp } = completo
    const { iat: _i, ...semIat } = completo
    expect(lerToken(semExp)?.perfil).toBeNull()
    expect(lerToken(semIat)?.perfil).toBeNull()
    expect(lerToken({ ...completo, exp: '1765000900' })?.perfil).toBeNull()
  })

  it('usuario desativado no token é lido como desativado', () => {
    expect(lerToken({ ...completo, user_active: false })?.perfil?.active).toBe(false)
  })

  it('lojista traz o nome da loja', () => {
    const r = lerToken({ ...completo, user_role: 'moderator', user_store_name: 'FOX Jundiaí' })
    expect(r?.perfil).toEqual({
      role: 'moderator', active: true, name: 'César', storeName: 'FOX Jundiaí',
    })
  })

  // Nome vazio passa de propósito: é só exibição, e o banco devolveria o mesmo
  // vazio. Papel vazio não passa -- ele decide permissão.
  it('nome vazio passa, papel vazio nao', () => {
    expect(lerToken({ ...completo, user_name: '' })?.perfil?.name).toBe('')
    expect(lerToken({ ...completo, user_role: '' })?.perfil).toBeNull()
  })

  it('email ausente nao derruba a identidade', () => {
    const { email: _, ...semEmail } = completo
    expect(lerToken(semEmail)?.email).toBe('')
    expect(lerToken(semEmail)?.userId).toBe(completo.sub)
  })
})

// É esta função que decide se a navegação paga os ~220 ms. Testada à parte
// porque é a única parte da decisão que não precisa de sessão nem de banco.
describe('precisaDoBanco', () => {
  it('sem perfil no token, consulta o banco', () => {
    expect(precisaDoBanco(null)).toBe(true)
    expect(precisaDoBanco(lerToken({ ...completo, exp: AGORA + 3600 })!.perfil)).toBe(true)
  })

  // Só os papéis internos ganham a volta rápida, e é onde está o ganho: o
  // guard de página deles (`getUsuarioAtual`) lê o MESMO token, então as duas
  // camadas nunca discordam.
  it('papel interno no token dispensa o banco', () => {
    for (const role of ['admin', 'finance', 'marketing', 'moderator'] as const) {
      const perfil = lerToken({ ...completo, user_role: role })!.perfil
      expect(precisaDoBanco(perfil), role).toBe(false)
    }
  })

  // As duas áreas cujo guard de página SEMPRE lê o banco. Se o proxy confiasse
  // no token aqui, excluir uma dessas pessoas a prendia num laço entre o proxy
  // (que deixa passar) e o guard (que manda para o login): o proxy manda de
  // volta, e dá ERR_TOO_MANY_REDIRECTS por uma validade de token inteira.
  //
  // Este teste já existiu afirmando o contrário para 'indicador' -- ele
  // registrava o bug como se fosse a regra. O laço só aparece com o hook
  // ligado, que é justamente o estado para o qual a mudança existe.
  it('quem tem guard de pagina lendo o banco faz o proxy ler tambem', () => {
    for (const role of ['influencer', 'indicador'] as const) {
      const perfil = lerToken({ ...completo, user_role: role })!.perfil
      expect(precisaDoBanco(perfil), role).toBe(true)
    }
  })
})

// A varredura que faltou na primeira tentativa: sete arquivos continuaram
// chamando `auth.getUser()` depois de a troca ser declarada feita -- entre eles
// a tela do balcão, a mais usada do sistema. Cada chamada é uma ida ao Supabase
// de ~220 ms que `getClaims()` resolve sem rede. Este teste é o que impede a
// próxima de voltar sem ninguém notar.
describe('nenhum código do servidor volta a chamar auth.getUser()', () => {
  const arquivos = (dir: string): string[] =>
    readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
      if (e.name === 'node_modules' || e.name === '.next' || e.name === '.git') return []
      const caminho = join(dir, e.name)
      if (e.isDirectory()) return arquivos(caminho)
      return /\.(ts|tsx)$/.test(e.name) ? [caminho] : []
    })

  it('nem em app/, nem em lib/, nem no proxy', () => {
    const fontes = [...arquivos('app'), ...arquivos('lib'), 'proxy.ts']
    const culpados = fontes.filter((f) => readFileSync(f, 'utf8').includes('auth.getUser('))
    expect(culpados, 'use getClaims() + lerToken(), ou getUsuarioAtual()').toEqual([])
  })
})

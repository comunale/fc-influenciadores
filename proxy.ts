import { createServerClient } from '@supabase/ssr'
import { NextResponse, type NextRequest } from 'next/server'

// A tabela de rotas por papel mora em lib/auth/rotas.ts, junto com a do menu.
// Eram duas listas separadas até 04/12/2026, e o papel 'marketing' entrou só na
// do menu: aqui ele caía na lista vazia, não alcançava rota nenhuma, e a casa
// calculada também era '/admin' -- então o proxy mandava /admin para /admin.
// ERR_TOO_MANY_REDIRECTS no login, e nenhum guard de página chegava a rodar.
import { alcancaRota } from '@/lib/auth/rotas'
import { casaDoPapel } from '@/lib/auth/roles'
import { siteUrl } from '@/lib/site'
import { lerToken, precisaDoBanco, type IdentidadeDoToken } from '@/lib/auth/claims'

export async function proxy(request: NextRequest) {
  // Redireciona domínio legado Vercel → domínio customizado (301 permanente)
  //
  // SÓ em produção. Deployment de preview mora num `*.vercel.app` por desenho:
  // sem este `if`, abrir qualquer rota do matcher num preview manda a pessoa
  // para o domínio oficial, que está rodando OUTRA versão do código — e a
  // página que ela queria testar aparece como 404. Descoberto em 23/11/2026,
  // ao subir o preview do Programa de Indicação.
  //
  // O destino sai de `siteUrl()`, que confere o valor da variável -- e não da
  // variável crua. Em 04/12/2026 `NEXT_PUBLIC_SITE_URL` foi para a Vercel com a
  // URL do Supabase, e este 301 passou a mandar quem abrisse pelo `vercel.app`
  // para o banco de dados. Redirecionamento permanente o navegador guarda: um
  // valor errado por meia hora prende a pessoa no endereço errado muito depois
  // de a variável ser arrumada.
  const emProducao = process.env.VERCEL_ENV === 'production' || !process.env.VERCEL_ENV
  const customDomain = new URL(siteUrl()).hostname
  const currentHost = request.headers.get('host') || ''
  if (emProducao && customDomain && currentHost !== customDomain && currentHost.includes('vercel.app')) {
    const target = new URL(request.url)
    target.hostname = customDomain
    target.protocol = 'https:'
    return NextResponse.redirect(target.toString(), { status: 301 })
  }

  let supabaseResponse = NextResponse.next({ request })

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() { return request.cookies.getAll() },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value))
          supabaseResponse = NextResponse.next({ request })
          cookiesToSet.forEach(({ name, value, options }) =>
            supabaseResponse.cookies.set(name, value, options)
          )
        },
      },
    }
  )

  const { pathname } = request.nextUrl

  // Todo redirecionamento daqui para baixo sai por esta função, por dois motivos
  // que já quebraram o sistema:
  //
  // 1. COOKIE. `getClaims()` renova o token quando ele está perto de expirar, e
  //    os cookies novos são escritos em `supabaseResponse`. Um
  //    `NextResponse.redirect` novo não leva nenhum deles: o navegador fica com
  //    o refresh token antigo, que o Supabase já invalidou, e a sessão morre
  //    sozinha ("fui deslogado do nada"). Era o caso dos dez redirects deste
  //    arquivo, inclusive o que vem logo depois de `signOut()` -- que por isso
  //    não deslogava ninguém.
  // 2. LOOP. Mandar uma rota para si mesma é ERR_TOO_MANY_REDIRECTS, e já
  //    aconteceu duas vezes aqui: com o papel 'marketing' (04/12/2026) e com
  //    perfil excluído. A trava fica no caminho, não na lembrança de cada caso.
  const redirecionar = (destino: string) => {
    const url = new URL(destino, request.url)
    if (url.pathname === pathname) return supabaseResponse
    const res = NextResponse.redirect(url)
    supabaseResponse.cookies.getAll().forEach((cookie) => res.cookies.set(cookie))
    return res
  }

  // `getClaims()` e não `getUser()`: o projeto assina o token com ES256, então a
  // assinatura é conferida aqui dentro, sem ida ao Supabase. `getUser()` custava
  // ~220 ms em TODA navegação -- ver lib/auth/claims.ts.
  let token: IdentidadeDoToken | null = null
  try {
    const { data: claimsData, error } = await supabase.auth.getClaims()
    // Erro aqui NÃO é "não logado": JWKS fora do ar devolve a mesma coisa que
    // sessão ausente. Sem o log, um incidente desses aparece como todo mundo
    // caindo no login e nenhuma pista de por quê.
    if (error) console.error('proxy: falha ao conferir o token:', error)
    else token = lerToken(claimsData?.claims)
  } catch (err) {
    // `getClaims()` JOGA, em vez de devolver, para o que não é AuthError: `exp`
    // ausente, algoritmo desconhecido numa rotação de chave, WebCrypto
    // indisponível. Sem este catch o proxy devolveria 500 em TODA rota do
    // matcher -- inclusive os links públicos /c, /i e /indique, que não têm
    // nada a ver com login.
    console.error('proxy: erro ao conferir o token:', err)
  }

  const isAdminRoute = pathname.startsWith('/admin') && pathname !== '/admin/login'
  // O portal do influenciador é uma área separada, não uma versão reduzida do
  // admin. Quem é de dentro não tem o que fazer lá, e quem é de fora não sai de lá.
  const isPortalRoute = pathname.startsWith('/portal') && pathname !== '/portal/login'
  // A área de quem indica (Programa de Indicação) é uma TERCEIRA área, nem
  // admin nem portal: os termos são do programa, não de uma parceria.
  const isIndicadorRoute =
    pathname.startsWith('/indicador') && pathname !== '/indicador/login'
  const isLoginPage =
    pathname === '/admin/login' ||
    pathname === '/portal/login' ||
    pathname === '/indicador/login'

  // A porta da área em que a pessoa está. Serve para quem não entrou e para
  // quem entrou e perdeu o perfil: nos dois casos o papel é desconhecido, e o
  // que se sabe é onde ela estava.
  const loginDaArea = isPortalRoute
    ? '/portal/login'
    : isIndicadorRoute
      ? '/indicador/login'
      : '/admin/login'

  // Não autenticado → login da área correspondente (preserva destino via ?next=)
  if ((isAdminRoute || isPortalRoute || isIndicadorRoute) && !token) {
    const next = encodeURIComponent(request.nextUrl.pathname + request.nextUrl.search)
    return redirecionar(`${loginDaArea}?next=${next}`)
  }

  if ((isAdminRoute || isPortalRoute || isIndicadorRoute || isLoginPage) && token) {
    // O perfil vem de dentro do token quando o hook está ligado e o token é
    // curto -- quem decide é `precisaDoBanco`, em lib/auth/claims.ts.
    const doToken = token.perfil

    // Quem perguntou ao banco obedece ao banco, inclusive quando a resposta é
    // "não existe perfil" -- cair no token aqui seria deixar passar alguém cujo
    // perfil foi apagado. O token só vale quando o banco não foi consultado.
    //
    // `senha_definida_at` fica de fora no caminho do token, e é literal: não
    // perguntamos. Só o influenciador tem essa trava, e ele está sempre no
    // caminho do banco -- inventar `null` aqui seria dizer "não definiu".
    // `maybeSingle` e não `single`: com `single`, "nenhuma linha" também vem
    // como erro, e aí não há como separar "esta pessoa foi excluída" de "não
    // consegui falar com o banco". São respostas diferentes -- ver abaixo.
    const consulta: {
      data: { role: string; active: boolean; senha_definida_at?: string | null } | null
      error: unknown
    } = doToken && !precisaDoBanco(doToken)
      ? { data: { role: doToken.role, active: doToken.active }, error: null }
      : await supabase
          .from('admin_profiles')
          .select('role, active, senha_definida_at')
          .eq('id', token.userId)
          .maybeSingle()

    // Não consegui LER o perfil (PostgREST fora do ar, timeout, pool cheio):
    // barra o acesso, mas NÃO desloga. `signOut()` sem argumento é
    // `scope: 'global'` -- revoga todas as sessões da pessoa em TODOS os
    // aparelhos. Tratar falha de leitura como exclusão transformaria dez
    // segundos de instabilidade do Supabase em "a equipe toda foi deslogada do
    // celular e do computador e precisa digitar senha de novo".
    if (consulta.error) {
      console.error('proxy: falha ao ler o perfil:', consulta.error)
      return isLoginPage ? supabaseResponse : redirecionar(loginDaArea)
    }

    const profile = consulta.data

    // Agora sim: token válido e perfil que REALMENTE não existe -- a pessoa foi
    // excluída. `getClaims()` não pergunta nada ao servidor, então o token dela
    // segue válido até expirar; antes desta trava ela passava o proxy, o layout
    // mandava para /admin/login, e aqui /admin/login redirecionava para si
    // mesmo: ERR_TOO_MANY_REDIRECTS por até uma hora, sem conseguir nem abrir a
    // tela de login para entrar com outra conta.
    //
    // `scope: 'local'` limpa o cookie deste navegador e nada além. Para quem foi
    // de fato excluído dá no mesmo (não há sessão para revogar), e se um dia
    // esta classificação errar de novo, o estrago para aqui.
    if (!profile) {
      await supabase.auth.signOut({ scope: 'local' })
      return isLoginPage ? supabaseResponse : redirecionar(loginDaArea)
    }

    const ehInfluencer = profile.role === 'influencer'
    const ehIndicador = profile.role === 'indicador'
    // Falha fechando: papel desconhecido vai para o login, e não para '/admin',
    // que era o valor antigo e redirecionava para si mesmo.
    const casa = casaDoPapel(profile.role)
    const portaDeEntrada = ehInfluencer
      ? '/portal/login'
      : ehIndicador
        ? '/indicador/login'
        : '/admin/login'

    // Perfil inativo → desloga na porta por onde entrou. O `signOut()` limpa os
    // cookies em `supabaseResponse`, e é `redirecionar` que os leva adiante --
    // sem isso a pessoa seguia com o cookie e voltava a bater aqui a cada
    // clique, repetindo a chamada sem nunca ser deslogada.
    if (!profile.active) {
      await supabase.auth.signOut()
      return redirecionar(portaDeEntrada)
    }

    // Já logado numa tela de login.
    //
    // O influenciador vai direto para o portal, de qualquer uma das duas portas.
    // O usuário interno também, quando erra a porta do próprio admin.
    //
    // Mas um interno que abre /portal/login NÃO é expulso: normalmente é o
    // próprio César querendo entrar como influenciador para conferir o portal, e
    // devolvê-lo ao admin sem explicação parece um bug do sistema. A página
    // conta o que está acontecendo e oferece sair.
    if (isLoginPage) {
      if (ehInfluencer || ehIndicador) return redirecionar(casa)
      if (pathname === '/admin/login') return redirecionar(casa)
    }

    // A trava cruzada: cada um na sua área.
    if ((ehInfluencer || ehIndicador) && isAdminRoute) {
      return redirecionar(casa)
    }
    if (ehIndicador && isPortalRoute) {
      return redirecionar('/indicador')
    }
    // Quem não é indicador não tem o que fazer na área de quem indica -- nem o
    // influenciador, que tem a dele.
    if (!ehIndicador && isIndicadorRoute) {
      return redirecionar(casa)
    }

    // Senha ainda é a que o admin gerou e mandou por WhatsApp: o portal fica
    // fechado até ele definir a dele — contrato incluído. Não é sobre a força
    // da senha, é sobre a assinatura: um aceite dado com uma senha que o
    // contratante também conhece é um aceite que se contesta sozinho.
    //
    // Mora aqui, e não no layout, porque o layout não recebe o caminho e
    // redirecionaria a própria tela de senha para si mesma.
    if (
      ehInfluencer && isPortalRoute &&
      !profile.senha_definida_at &&
      !pathname.startsWith('/portal/senha')
    ) {
      return redirecionar('/portal/senha')
    }
    if (!ehInfluencer && !ehIndicador && isPortalRoute) {
      return redirecionar(casa)
    }

    // Papéis internos não-admin só entram nas rotas da sua lista
    if (isAdminRoute && profile.role !== 'admin') {
      if (!alcancaRota(profile.role, pathname)) {
        // Se `casa` fosse a própria rota recusada, `redirecionar` renderiza em
        // vez de redirecionar -- um laço vira acesso silencioso. O que impede
        // isso é `tests/rotas.test.ts`, que exige que a casa de cada papel seja
        // uma rota que ele alcança. Esse teste é parte desta trava.
        return redirecionar(casa)
      }
    }
  }

  return supabaseResponse
}

export const config = {
  // /c, /i e /indique entram pelo redirect de dominio legado (vercel.app -> dominio
  // customizado): sao links compartilhados por WhatsApp, e o 301 precisa valer
  // neles, nao so nas areas logadas.
  matcher: [
    '/admin/:path*',
    '/portal/:path*',
    '/indicador/:path*',
    '/c/:path*',
    '/i/:path*',
    '/indique',
  ],
}

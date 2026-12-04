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

  const { data: { user } } = await supabase.auth.getUser()
  const { pathname } = request.nextUrl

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

  // Não autenticado → login da área correspondente (preserva destino via ?next=)
  if ((isAdminRoute || isPortalRoute || isIndicadorRoute) && !user) {
    const next = encodeURIComponent(request.nextUrl.pathname + request.nextUrl.search)
    const login = isPortalRoute
      ? '/portal/login'
      : isIndicadorRoute
        ? '/indicador/login'
        : '/admin/login'
    return NextResponse.redirect(new URL(`${login}?next=${next}`, request.url))
  }

  if ((isAdminRoute || isPortalRoute || isIndicadorRoute || isLoginPage) && user) {
    const { data: profile } = await supabase
      .from('admin_profiles')
      .select('role, active, senha_definida_at')
      .eq('id', user.id)
      .single()

    const ehInfluencer = profile?.role === 'influencer'
    const ehIndicador = profile?.role === 'indicador'
    // Falha fechando: papel desconhecido vai para o login, e não para '/admin',
    // que era o valor antigo e redirecionava para si mesmo.
    const casa = casaDoPapel(profile?.role)
    const portaDeEntrada = ehInfluencer
      ? '/portal/login'
      : ehIndicador
        ? '/indicador/login'
        : '/admin/login'

    // Perfil inativo ou ausente → desloga na porta por onde entrou
    if (profile && !profile.active) {
      await supabase.auth.signOut()
      return NextResponse.redirect(new URL(portaDeEntrada, request.url))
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
      if (ehInfluencer || ehIndicador) return NextResponse.redirect(new URL(casa, request.url))
      if (pathname === '/admin/login') return NextResponse.redirect(new URL(casa, request.url))
    }

    // A trava cruzada: cada um na sua área.
    if ((ehInfluencer || ehIndicador) && isAdminRoute) {
      return NextResponse.redirect(new URL(casa, request.url))
    }
    if (ehIndicador && isPortalRoute) {
      return NextResponse.redirect(new URL('/indicador', request.url))
    }
    // Quem não é indicador não tem o que fazer na área de quem indica -- nem o
    // influenciador, que tem a dele.
    if (!ehIndicador && isIndicadorRoute) {
      return NextResponse.redirect(new URL(casa, request.url))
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
      !profile?.senha_definida_at &&
      !pathname.startsWith('/portal/senha')
    ) {
      return NextResponse.redirect(new URL('/portal/senha', request.url))
    }
    if (!ehInfluencer && !ehIndicador && isPortalRoute) {
      return NextResponse.redirect(new URL(casa, request.url))
    }

    // Papéis internos não-admin só entram nas rotas da sua lista
    if (isAdminRoute && profile?.role && profile.role !== 'admin') {
      if (!alcancaRota(profile.role, pathname)) {
        return NextResponse.redirect(new URL(casa, request.url))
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

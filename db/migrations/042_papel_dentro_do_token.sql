-- O papel dentro do token: a navegação do admin para de consultar o Supabase.
--
-- POR QUE. Medido em 04/12/2026: cada ida à API do Supabase custa ~220 ms com a
-- conexão TLS já aberta, medida igual do Brasil e de dentro da função -- enquanto
-- o banco executa a consulta da página em 0,098 ms (EXPLAIN ANALYZE, index scan).
-- O tempo nunca esteve no banco, nem na rede, nem na região: está no NÚMERO de
-- chamadas em sequência. A navegação do admin fazia quatro antes de buscar
-- qualquer dado -- `getUser()` e o perfil no proxy, e os mesmos dois de novo na
-- página -- ou seja ~880 ms por clique, metade disso perguntando duas vezes a
-- mesma coisa.
--
-- `getClaims()` matou as duas de `getUser()` do lado do código: o projeto assina
-- o token com ES256 e a assinatura é conferida dentro da própria função, sem
-- rede. Esta migração mata as outras duas, pondo papel, nome, loja e `active`
-- dentro do próprio token.
--
-- ATENÇÃO: esta função só passa a rodar quando o hook for LIGADO no painel --
-- Authentication -> Hooks -> "Customize Access Token (JWT) Claims" -> escolher
-- esta função. Sem o clique nada muda nem quebra: lib/auth/claims.ts vê o token
-- sem os campos e consulta o banco, exatamente como antes.
--
-- O PREÇO, escrito também em lib/auth/claims.ts: o perfil dentro do token fica
-- parado até o token expirar, então trocar o papel de alguém ou desativar
-- alguém leva até uma validade de token para refletir na NAVEGAÇÃO. A ESCRITA
-- não usa isto: `requireAdmin` e `requireRole` seguem conferindo no banco,
-- sempre atuais -- quem foi rebaixado para de alterar na hora, só continua
-- vendo tela por alguns minutos. E não existe como derrubar a sessão de outra
-- pessoa pelo cliente atual (`auth.admin.signOut` exige o token dela, que não
-- temos), então a validade do token é o teto real, não uma escolha.
--
-- POR ISSO A ORDEM IMPORTA, e está em docs/BACKLOG.md: encurtar o token para 15
-- minutos (Authentication -> Sessions) ANTES de ligar o hook. Ligar o hook com
-- o token de 1 hora do padrão seria dar uma hora de tela a quem foi desativado.
-- Quem garante isso não é a lembrança: `lerToken` confere `exp - iat` e IGNORA o
-- perfil do token enquanto ele durar mais de 900 s. Ligar o hook antes de
-- encurtar não é inseguro -- é só inútil, porque o código continua consultando
-- o banco e nada fica mais rápido. É o jeito de o passo 3 se conferir sozinho.
--
-- PARA DESLIGAR, nesta ordem: primeiro DESMARCAR o hook em Authentication ->
-- Hooks, depois derrubar a policy e a função. Na ordem inversa, o servidor de
-- Auth chama uma função que não existe mais e a emissão de token falha -- ou
-- seja, NINGUÉM consegue entrar nem renovar sessão, inclusive quem iria
-- desmarcar o hook.

create or replace function public.custom_access_token_hook(event jsonb)
returns jsonb
language plpgsql
stable
set search_path to 'public'
as $$
declare
  perfil record;
  claims jsonb := event -> 'claims';
begin
  -- Se `claims` não vier (contrato do hook mudar), `jsonb_set` devolveria NULL e
  -- o servidor de Auth pararia de emitir token -- ninguém entra. Devolver o
  -- evento intacto é o mesmo que o hook desligado.
  if claims is null then
    return event;
  end if;

  select p.role, p.active, p.name, p.store_name
    into perfil
    from public.admin_profiles p
   where p.id = (event ->> 'user_id')::uuid;

  -- Sem perfil, não acrescenta campo nenhum. O leitor do token vê o token
  -- incompleto e consulta o banco: lento e certo, em vez de rápido e adivinhado.
  if not found then
    return event;
  end if;

  -- Nomes com prefixo `user_`: a claim `role` JÁ EXISTE no token do Supabase e
  -- é o papel do Postgres ('authenticated'). Sobrescrever ela quebraria a RLS
  -- de todas as tabelas de uma vez.
  --
  -- Os `coalesce` não são decoração: `jsonb_set` é estrito, então um único
  -- campo NULL faria a função devolver NULL -- e um hook que devolve NULL
  -- derruba a emissão de token, ou seja, ninguém entra no sistema. Hoje `role`,
  -- `active` e `name` são NOT NULL; os coalesce são o que impede que uma
  -- migração futura que afrouxe uma coluna vire queda de login.
  claims := jsonb_set(claims, '{user_role}', coalesce(to_jsonb(perfil.role), '""'::jsonb));
  claims := jsonb_set(claims, '{user_active}', coalesce(to_jsonb(perfil.active), 'false'::jsonb));
  claims := jsonb_set(claims, '{user_name}', coalesce(to_jsonb(perfil.name), '""'::jsonb));
  claims := jsonb_set(claims, '{user_store_name}',
                      coalesce(to_jsonb(perfil.store_name), 'null'::jsonb));

  return jsonb_set(event, '{claims}', claims);
exception
  -- `others` NÃO pega cancelamento de consulta (nem assert): um lock
  -- ACCESS EXCLUSIVE em admin_profiles -- que este projeto pega ao rodar
  -- migração à mão em produção -- ou um statement_timeout escapariam deste
  -- bloco e derrubariam a emissão de token. Precisa estar escrito à parte.
  when query_canceled then
    return event;
  -- Qualquer outro erro aqui dentro bloquearia a EMISSÃO do token: nem login,
  -- nem renovação, nem para o admin que precisaria entrar para desmarcar o
  -- hook. Uma coluna renomeada numa migração futura basta. Devolver o evento
  -- intacto degrada para "hook desligado": o código consulta o banco e segue
  -- certo.
  when others then
    raise warning 'custom_access_token_hook falhou, token sai sem perfil: %', sqlerrm;
    return event;
end;
$$;

-- Quem executa o hook é o servidor de Auth, e só ele. `create function` dá
-- EXECUTE a PUBLIC por padrão -- daí o revoke, que é a parte que importa.
grant usage on schema public to supabase_auth_admin;
grant execute on function public.custom_access_token_hook(jsonb) to supabase_auth_admin;
revoke execute on function public.custom_access_token_hook(jsonb) from public;
revoke execute on function public.custom_access_token_hook(jsonb) from anon, authenticated;

-- De propósito SEM `security definer`: assim a função não lê nada que quem a
-- chama já não pudesse ler, e um grant errado no futuro não vira leitura de
-- perfil alheio. Quem autoriza a leitura é o grant + a policy abaixo.
grant select on table public.admin_profiles to supabase_auth_admin;

-- Este `using (true)` NÃO é o padrão que já expôs CPF neste projeto: ele é
-- `to supabase_auth_admin`, papel interno do Supabase que nenhuma sessão de
-- navegador assume. Não copiar para policy `to authenticated` ou `to anon`.
drop policy if exists "auth_admin_le_perfis_para_o_token" on public.admin_profiles;
create policy "auth_admin_le_perfis_para_o_token"
  on public.admin_profiles for select to supabase_auth_admin using (true);

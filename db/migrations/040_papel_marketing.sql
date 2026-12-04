-- Papel 'marketing': o time que põe influenciador no ar e cuida da oferta,
-- sem alcançar dinheiro.
--
-- Decidido pelo César em 04/12/2026. Ele perguntou se dava para criar um
-- "moderador" para o time -- não dá: no banco 'moderator' é o LOJISTA, e dar
-- isso ao marketing entregaria a validação de cupom no balcão e negaria
-- justamente Influencers, Contratos e Dashboard, que é o trabalho deles.
-- 'finance' também não serve: fecha período, paga e lê dado bancário.
--
-- O que o marketing PODE: ver Dashboard, Cupons e Contratos; criar e editar
-- influenciador, parceria e campanha; preencher a ficha (CPF, endereço,
-- estado civil) para o contrato sair completo; negociar fee e comissão.
--
-- O que ele NÃO pode, e está trancado aqui no banco, não só na tela:
--   settlements           -> is_admin() OR is_finance()   (fechar e pagar)
--   influencer_payment_info -> is_admin() OR is_finance() (dado bancário)
--   contract_templates    -> is_admin()                   (o modelo do contrato)
--   sellers, app_settings -> is_admin()                   (configuração)
--   DELETE em influencers, partnerships e campaigns -> is_admin()
-- Dispensar contrato não tem policy: a rota exige requireAdmin().

-- 1. O CHECK do papel. Um valor novo não entra sem recriar a constraint.
alter table public.admin_profiles drop constraint admin_profiles_role_check;
alter table public.admin_profiles add constraint admin_profiles_role_check
  check (role = any (array['admin','finance','marketing','moderator','influencer','indicador']));

-- 2. Marketing é papel interno: não tem influenciador nem indicador amarrado.
alter table public.admin_profiles drop constraint admin_profiles_vinculo_coerente;
alter table public.admin_profiles add constraint admin_profiles_vinculo_coerente
  check (
    (role = 'influencer' and influencer_id is not null and indicador_id is null)
    or (role = 'indicador' and indicador_id is not null and influencer_id is null)
    or (role = any (array['admin','finance','marketing','moderator'])
        and influencer_id is null and indicador_id is null)
  );

-- 3. eh_interno() é o que abre LEITURA de influencers, partnerships, coupons e
--    da lista de usuários. Marketing precisa dos quatro.
create or replace function public.eh_interno()
returns boolean language sql stable security definer set search_path to 'public'
as $$
  select exists (
    select 1 from public.admin_profiles
    where id = auth.uid()
      and role in ('admin','finance','marketing','moderator')
      and active = true
  );
$$;

-- 4. Quem gerencia a carteira de influenciadores. Admin e marketing, e só.
--    Separada de eh_interno() porque o Lojista e o Financeiro NÃO escrevem aqui.
create or replace function public.pode_gerir_influenciador()
returns boolean language sql stable security definer set search_path to 'public'
as $$
  select exists (
    select 1 from public.admin_profiles
    where id = auth.uid() and role in ('admin','marketing') and active = true
  );
$$;

revoke all on function public.pode_gerir_influenciador() from public;
grant execute on function public.pode_gerir_influenciador() to authenticated;

-- 5. As escritas. Policies se somam, então as de admin continuam valendo e
--    DELETE segue sendo só do admin em todas as três tabelas.

-- A tela de Influenciadores escreve em partnerships DIRETO do navegador, com a
-- chave anônima: sem estas duas policies o marketing não cadastra ninguém.
create policy partnerships_insert_gestor on public.partnerships
  for insert to authenticated with check (public.pode_gerir_influenciador());
create policy partnerships_update_gestor on public.partnerships
  for update to authenticated
  using (public.pode_gerir_influenciador())
  with check (public.pode_gerir_influenciador());

create policy influencers_insert_gestor on public.influencers
  for insert to authenticated with check (public.pode_gerir_influenciador());
create policy influencers_update_gestor on public.influencers
  for update to authenticated
  using (public.pode_gerir_influenciador())
  with check (public.pode_gerir_influenciador());

create policy campaigns_insert_gestor on public.campaigns
  for insert to authenticated with check (public.pode_gerir_influenciador());
create policy campaigns_update_gestor on public.campaigns
  for update to authenticated
  using (public.pode_gerir_influenciador())
  with check (public.pode_gerir_influenciador());

-- 6. A ficha: CPF, endereço, estado civil. Era is_admin() ALL -- nem o
--    Financeiro lia. O marketing entra porque é quem põe a pessoa no ar, e sem
--    esses dados o contrato sai com espaço em branco e não dá para aceitar
--    (ver `falta_dados` em portal_meu_contrato). O Financeiro continua fora:
--    ele nunca teve, e pagar não depende de CPF.
create policy ficha_gestor on public.influencer_ficha
  for all to authenticated
  using (public.pode_gerir_influenciador())
  with check (public.pode_gerir_influenciador());

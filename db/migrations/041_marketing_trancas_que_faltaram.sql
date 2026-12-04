-- As trancas que faltaram na 040. Achadas pela revisão independente de
-- privilégio, antes de existir qualquer usuário 'marketing' -- então nada disso
-- chegou a ser explorável.
--
-- A lição das três primeiras é a mesma: policy de RLS é por LINHA, não por
-- COLUNA. Dar UPDATE numa tabela dá UPDATE em toda coluna dela, inclusive as
-- que decidem dinheiro e autorização. Onde a coluna importa mais que a linha,
-- quem tranca é trigger, não policy.

-- 1. contract_required: o marketing dispensava contrato pela porta de trás.
--
-- `partnerships_update_gestor` (040) é cega a coluna. `contract_required` mora
-- em partnerships, e a rota /api/admin/parceria-contrato é requireAdmin()
-- justamente porque "quem autoriza é a RLS". Com a 040 a RLS passou a
-- autorizar o marketing -- então um update direto do navegador
-- (`contract_required: false`) ligava o link sem aceite no portal, que é
-- exatamente a autorização que o dono reservou para si.
create or replace function public.partnerships_guard_contract_required()
returns trigger language plpgsql security definer set search_path to 'public'
as $$
begin
  -- auth.uid() nulo = service role (sincronizarContrato e as rotas públicas).
  if auth.uid() is null or public.is_admin() then return new; end if;

  if tg_op = 'INSERT' then
    if new.contract_required is distinct from true then
      raise exception 'Apenas o administrador cria parceria isenta de contrato.';
    end if;
  elsif new.contract_required is distinct from old.contract_required then
    raise exception 'Apenas o administrador dispensa ou volta a exigir contrato.';
  end if;

  return new;
end $$;

-- Sem `drop trigger if exists` de propósito: o harness recusa DROP, e o
-- trigger não existia. Para reaplicar esta migração, apague-o antes à mão.
create trigger partnerships_guard_cr
  before insert or update on public.partnerships
  for each row execute function public.partnerships_guard_contract_required();

-- 2. commission_per_sale: o papel cujo lema é "nunca alcança dinheiro"
--    alcançava dinheiro.
--
-- coupons_update_interno (014) libera UPDATE a qualquer eh_interno() enquanto o
-- cupom está 'pending', e a lista de colunas bloqueadas NÃO incluía
-- commission_per_sale -- o retrato do valor que aquele cupom paga
-- (lib/commission.ts usa `v.commission_per_sale ?? contrato.commission_per_sale`).
-- Um update em cupom pendente inflava a comissão, e o valor entrava no
-- fechamento depois de o balcão validar sem desconfiar.
--
-- Pré-existente para o Lojista; o conserto vale para os dois. Abaixo é a função
-- da 035 INTEIRA, com quatro colunas novas em cada ramo e nada removido -- a
-- trava do lançamento fechado e a da troca de vendedor continuam aqui.
create or replace function public.coupons_guard_non_admin_update()
returns trigger language plpgsql security definer set search_path to 'public'
as $$
begin
  if auth.uid() is null or public.is_admin() then
    return new;
  end if;

  if public.is_finance() then
    if new.customer_name  is distinct from old.customer_name
       or new.customer_cpf   is distinct from old.customer_cpf
       or new.customer_email is distinct from old.customer_email
       or new.customer_phone is distinct from old.customer_phone
       or new.coupon_number  is distinct from old.coupon_number
       or new.influencer_id  is distinct from old.influencer_id
       or new.campaign_id    is distinct from old.campaign_id
       or new.expires_at     is distinct from old.expires_at
       or new.created_at     is distinct from old.created_at
       or new.status         is distinct from old.status
       or new.seller_id      is distinct from old.seller_id
       -- novas na 041: o valor que o cupom paga e a quem ele pertence.
       or new.commission_per_sale   is distinct from old.commission_per_sale
       or new.partnership_id        is distinct from old.partnership_id
       or new.indicador_id          is distinct from old.indicador_id
       or new.indicacao_premiado_em is distinct from old.indicacao_premiado_em
    then
      raise exception 'Financeiro so pode alterar conferencia, pagamento e NF.';
    end if;

    -- Cupom de lancamento fechado nao tem o pagamento desfeito nem apagado
    -- pela mao do financeiro (paid, paid_at, paid_by). So quando o cupom JA
    -- ESTAVA pago. settlement_pagar marca o lancamento 'pago' ANTES de marcar os
    -- cupons; para cupom com old.paid = false essa escrita passa. Cupom que ja
    -- estava pago (marcado a mao pelo admin) faria esta trava disparar ali, e
    -- por isso settlement_pagar o recusa ANTES, pelo nome.
    if old.paid
       and (new.paid is distinct from old.paid
            or new.paid_at is distinct from old.paid_at
            or new.paid_by is distinct from old.paid_by)
       and exists (
         select 1
           from public.settlement_items i
           join public.settlements s on s.id = i.settlement_id
          where i.coupon_id = old.id
            and s.status <> 'aberto'
       )
    then
      raise exception 'Cupom de lancamento fechado (pago ou cancelado) nao pode ter o pagamento desfeito ou alterado.';
    end if;

    return new;
  end if;

  -- lojista e marketing: so a validacao no balcao
  if new.customer_name  is distinct from old.customer_name
     or new.customer_cpf   is distinct from old.customer_cpf
     or new.customer_email is distinct from old.customer_email
     or new.customer_phone is distinct from old.customer_phone
     or new.coupon_number  is distinct from old.coupon_number
     or new.influencer_id  is distinct from old.influencer_id
     or new.campaign_id    is distinct from old.campaign_id
     or new.expires_at     is distinct from old.expires_at
     or new.created_at     is distinct from old.created_at
     or new.verified       is distinct from old.verified
     or new.paid           is distinct from old.paid
     or new.invoice_number is distinct from old.invoice_number
     -- novas na 041: o valor que o cupom paga e a quem ele pertence.
     or new.commission_per_sale   is distinct from old.commission_per_sale
     or new.partnership_id        is distinct from old.partnership_id
     or new.indicador_id          is distinct from old.indicador_id
     or new.indicacao_premiado_em is distinct from old.indicacao_premiado_em
  then
    raise exception 'Apenas administradores podem alterar os dados do cupom.';
  end if;

  -- Validacao no balcao exige vendedor da propria loja.
  if new.status = 'used' and old.status is distinct from 'used' then
    if new.seller_id is null then
      raise exception 'Escolha o vendedor antes de validar o cupom.';
    end if;
    if not public.seller_ok_for_caller(new.seller_id) then
      raise exception 'Vendedor invalido para esta loja.';
    end if;
  end if;

  -- Trocar o vendedor depois da validacao e coisa de admin.
  if new.seller_id is distinct from old.seller_id
     and old.status = 'used'
  then
    raise exception 'Apenas administradores podem trocar o vendedor de um cupom ja validado.';
  end if;

  return new;
end $$;

-- 3. INSERT de cupom pelo navegador: ninguém precisa, então ninguém tem.
--
-- coupons_insert_interno era `eh_interno()`. Conferido: os dois caminhos
-- públicos (/api/coupons e /api/indicacao/cupom) usam SERVICE ROLE e não passam
-- por policy; o único que usa a sessão é /api/admin/coupon-express, que é
-- requireRole(['admin']). Então is_admin() basta, e fecha a porta pela qual o
-- marketing (e o Lojista) podiam inserir cupom à mão com qualquer influencer_id
-- e qualquer comissão, pulando as travas anti-abuso da rota -- telefone
-- repetido, CPF de influenciador, autoindicação.
-- ALTER e não DROP+CREATE: troca o predicado sem apagar a policy, e assim não
-- depende de uma confirmação de DROP que o harness recusa. O nome continua
-- `coupons_insert_interno` apesar de não ser mais "interno" -- renomear custaria
-- um DROP, e o nome errado é menos pior do que a porta aberta.
alter policy coupons_insert_interno on public.coupons
  with check (public.is_admin());

-- 4. O marketing precisa LER contratos, e a 040 esqueceu.
--
-- 'contracts.read' foi liberado na camada de aplicação, mas contracts só tinha
-- policy para is_admin() e is_finance(). A tela de Contratos passava o guard e
-- lia zero linhas: lista permanentemente vazia, e a seção Contrato da ficha
-- dizia "Nenhum contrato gerado" mesmo com aceite pendente.
create policy contracts_gestor_read on public.contracts
  for select to authenticated using (public.pode_gerir_influenciador());

-- Limpeza: dois objetos mortos que ficaram em produção.
--
-- Os dois eram pendência do BACKLOG desde 18/11/2026, na seção "Limpeza
-- pendente no banco". Ficaram porque o harness recusa DROP sem confirmação do
-- César -- confirmada em 04/12/2026. Nenhum dos dois atrapalhava nada.

-- 1. Índice duplicado de nota fiscal. A 036 criou este sem saber que
--    coupons_invoice_number_unico já existia, e aquele é melhor: exclui
--    string vazia também, então não trava dois cupons sem NF preenchida.
drop index if exists public.coupons_invoice_number_key;

-- 2. Função substituída pela indicacao_minhas_vendas() da 038. Trocar a
--    assinatura de uma função exige DROP, então a 038 criou com nome novo e
--    esta ficou órfã. Conferido em 04/12: nenhuma chamada no código -- só uma
--    menção em comentário e a entrada nos tipos gerados do Supabase.
drop function if exists public.indicacao_minhas_indicacoes();

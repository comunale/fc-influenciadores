# Backlog — o que falta

Lista única do que está pendente neste projeto. **Este arquivo existe porque as
pendências vinham sendo registradas no rodapé de planos antigos, na seção "fora
de escopo" — e é exatamente lá que as coisas morrem.** Em 18/08/2026 dois
pedidos do César quase se perderam assim.

Regra: ao terminar qualquer entrega, atualizar este arquivo. Ao começar
qualquer conversa, ler este arquivo.

Atualizado em 2026-11-03.

**Plano de execução dos itens 1, 3 e 4:** `docs/superpowers/plans/2026-08-18-pendencias-balcao-financeiro-parceria.md`. O item 2 (portal) segue bloqueado pela decisão sobre os dados migrados da planilha.

---

## Retomando o trabalho — leia isto primeiro

**Última sessão: 03/11/2026.**

### ✅ Migration 030 aplicada e verificada em 03/11

A brecha está **fechada**. O César aplicou a 030 no SQL Editor — a escrita pelo
MCP foi recusada pelo gate de permissão três vezes nesta sessão (`execute_sql`
com DDL e `apply_migration`), e não foi contornada por `psql`.

Verificado de duas formas independentes: `scripts/verifica-030.sql` devolveu os
três `OK` (escalada bloqueada com SQLSTATE **42501**, ramo do setup em `false`
apesar de a conta ver 0 linhas, admin ativo ainda criando perfil), e o catálogo
confirma `with_check = (sem_nenhum_perfil() OR is_admin())` com a função como
`security definer`. Os 10 perfis seguem iguais aos de antes — o `rollback` dos
testes não deixou resíduo.

**Como reconferir, a qualquer momento:**

```sql
select with_check from pg_policies
where tablename='admin_profiles' and policyname='admin_profiles_insert';
```

Tem de dizer `(sem_nenhum_perfil() OR is_admin())`. Se algum dia voltar a
mencionar `auth.role()` ou três ramos, **a brecha reabriu**.

E `scripts/verifica-030.sql` no SQL Editor continua valendo como prova viva: não
altera nada (tudo em `begin/rollback`) e devolve três veredictos — escalada
bloqueada **com SQLSTATE 42501**, ramo do setup em `false`, admin ativo ainda
criando perfil. Três `OK` fecha; qualquer outra coisa tem o que fazer escrito ao
lado. O editor avisa "creates tables without enabling RLS": é falso positivo
(são tabelas temporárias), escolher **"Run without RLS"** — "Run and enable RLS"
liga RLS na tabela de resultados, que o teste escreve como `authenticated`, e o
teste passa a medir a si mesmo.

### Ainda aberto de 03/11 (não urgente, a escalada já está fechada)

- **Cadastro aberto no Supabase** (`disable_signup: false`,
  `mailer_autoconfirm: true`): qualquer um cria conta confirmada sozinho. Já não
  é escalada, mas é porta para conta-lixo. Só o César desliga, no painel.
  **Checado: não quebra o GC Estúdio** — ele cria usuário pela Edge Function
  `gc-estudio-usuarios` com chave de serviço, não usa `signUp`.
- **Funções do `gc_estudio`** (`mesclar_config`, `mesclar_sistema`, `tem_acesso`)
  executáveis por `authenticated`. Não é da Fox, mas **um influenciador da Fox é
  `authenticated` naquele schema também** — vale o César levar ao outro agente.
- **`update_updated_at_column`** com `search_path` mutável: endurecimento menor.

### A brecha de 03/11 — escalada de privilégio no cadastro de perfil

Chegou por um relatório de outro agente, trabalhando no projeto do GC Estúdio,
que divide o mesmo Supabase. Conferido no banco e **provado** com identidade
simulada em `begin/rollback`: uma conta criada do zero virava `admin` da Fox e
alcançava 248 cupons (CPF, telefone, e-mail) e a ficha bancária do influenciador.

**O alcance era maior do que vazamento de leitura, e isso só ficou claro depois,
na varredura de advisors.** Virando admin, o invasor também escrevia:
`admin_can_update_profiles` é um UPDATE sem `with_check`, então ele podia
**desativar o perfil do admin de verdade e trancar o César fora do sistema**; e
`registrar_descumprimento()` — protegida por dentro com `is_admin()`, o que não
serve de nada contra quem acabou de virar admin — encerra parceria, desliga link
e marca fee a restituir. Ou seja: era tomada de conta, não só cópia de dados.

**De onde veio.** Commit `a0daab7`, de 22/05/2026, consertou "criar usuário admin
sem erro de RLS" de duas formas no mesmo commit: a certa (`auth.admin.createUser`
com a chave de serviço, que não troca a sessão) e um contorno (relaxar a RLS para
quando a chave não estivesse configurada). A certa venceu em produção e está lá
desde então. **O contorno ficou atrás, sem uso, e era a brecha.** Lição: contorno
que nasce junto da solução certa não tem prazo de validade — alguém tem que
apagá-lo no mesmo dia, ou ele vira dívida de segurança silenciosa.

**O que o relatório não viu, e importa mais que o resto.** Ele mandava remover só
o 3º ramo da política. Isso **não fecharia a brecha**: o 1º ramo (`not exists
(select 1 from admin_profiles)`, para o setup inicial) faz um select que *também*
passa pela RLS — e para quem não tem perfil a tabela parece vazia, então o ramo
dá `true` sozinho, sem nenhuma restrição de cargo. Medido: conta nova vê 0 linhas.
**Regra que fica: checagem de existência dentro de política de RLS precisa rodar
em `security definer`, senão ela mede a visão filtrada e não a realidade.**

**Armadilha no teste.** Com UID falso, os três casos dão "bloqueado" — mas pela
chave estrangeira para `auth.users`, não pela RLS. Dá falso negativo e parece que
não há brecha. É preciso criar a conta em `auth.users` dentro da transação para
alcançar a política.

**O que foi feito:** migration 030 (as duas checagens via `security definer`) e a
remoção do caminho reserva do `signUp` em `app/api/admin/create-user/route.ts` —
sem a chave de serviço a rota agora devolve 503 em vez de criar conta por fora.

**O que não foi feito, e por quê:**

- **Cadastro aberto no Supabase** (`disable_signup: false`, `mailer_autoconfirm:
  true`): qualquer um cria conta confirmada sozinho. Só o César desliga, no painel
  (Authentication › Sign In / Providers). **Checado: não quebra o GC Estúdio** —
  ele cria usuário pela Edge Function `gc-estudio-usuarios` com
  `auth.admin.createUser` e chave de serviço, não usa `signUp`. Quebra apenas
  `/setup`, que não tem mais uso (o admin existe desde 20/05).
- **`/setup`**: decisão dele, ainda aberta. Com a 030 aplicada ele é inofensivo
  (só funciona com a tabela realmente vazia).
- **View `card_metrics`**: o relatório disse "RLS desligada"; é **view**, e view
  não tem RLS. Testado: `anon` recebe `permission denied`. Sobra que qualquer
  usuário logado lê contagens de evento de cartão, sem PII. Real, menor, do
  fc-digitalcard. Não mexi: trocar para `security_invoker` pode quebrar a tela
  daquele projeto, e a decisão é de lá.
- **`/setup`**: mantido de propósito. Com a 030 aplicada ele é provadamente
  inerte (só funciona com `admin_profiles` realmente vazia), então apagá-lo não
  acrescenta segurança nenhuma — e mudança a mais num dia de segurança é risco a
  mais. Se o cadastro aberto for desligado, ele vira código morto; aí sai.

### Varredura de advisors de 03/11 — o que é ruído e por quê

Rodei a varredura de segurança da plataforma enquanto o contexto estava fresco.
Fica registrado para a próxima pessoa não reinvestigar:

| Aviso | Veredito |
|---|---|
| `card_*` e `rate_limits` com RLS sem política | **Correto assim** — sem política = nega tudo pela API; só o service role entra |
| `anon` executa `coupons_guard_insert`, `coupons_guard_non_admin_update`, `sync_store_rename` | **Ruído, testado** — são funções de trigger, nem aparecem no schema cache do PostgREST (`PGRST202`) |
| `anon` executa `is_admin`, `eh_interno`, `is_finance`, `meu_influencer_id`, `caller_store_name`, `seller_ok_for_caller` | **Ruído** — são predicados sobre quem chama; para o anônimo devolvem falso/nulo |
| `authenticated` executa `registrar_descumprimento` | **Protegida por dentro** (`if not is_admin() then raise`) — mas ver acima: a guarda não vale contra quem virou admin pela brecha |
| `mesclar_config` / `mesclar_sistema` / `tem_acesso` do `gc_estudio` abertas a `authenticated` | **Não é da Fox** — mas vale ele checar se guardam por `eh_membro()`, porque hoje um influenciador da Fox é `authenticated` ali também |
| `update_updated_at_column` com `search_path` mutável | Endurecimento menor, pendente |
| Proteção de senha vazada desligada | **Exige plano Pro**, a org é Free. Já sabido desde 02/10 |

As funções `portal_*` aparecem só na lista de `authenticated`, não na de `anon` —
a migration 026 fez o que prometeu.

### O que entrou em 02/10

Um dia de segurança e de arrumação. Nada de funcionalidade nova no fluxo de
cupom — e muita coisa que estava torta ficou de pé.

**1. Alerta crítico do Supabase, resolvido.** `card_marcas` (do fc-digitalcard,
que divide o mesmo projeto) estava com RLS desligada: qualquer um com a chave
pública lia **e escrevia**. O risco não era o vazamento — é material de marca —
era a escrita: a linha guarda o WhatsApp e o domínio de `cartao.foxcycles.com.br`,
e trocar o número desvia os contatos sem deixar rastro. O César ligou a RLS.

**2. Dois buracos que a varredura seguinte achou**, e que a primeira não acharia:
a view `card_metrics` é SECURITY DEFINER e **andava por fora** da trava da
tabela (a tabela negava o anônimo, a view devolvia 17 linhas); e as funções do
portal eram executáveis sem login — não exploráveis, porque as guardas internas
seguraram, mas sem razão de existir. Migration 026.

**3. A ficha do influenciador.** A pessoa vivia espalhada em cinco lugares que
não se olhavam, e um deles — os dados que ela mesma preenche no portal — não
aparecia em tela nenhuma. Agora há `/admin/influencers/[id]`.

**4. A reorganização que o César pediu:** *"isso tá parecendo uma coberta cheia
de remendos. Editar é editar. Edita tudo."* A lista virou lista, com **um** botão
por linha. A ficha ganhou **um** Editar que abre tudo e um Salvar que grava as
quatro tabelas. O cadastro parou de pedir os termos do cupom, que vêm da
campanha — acabou a duplicação.

**5. A senha do influenciador.** O risco real não eram os dados bancários (o
portal não os mostra, decisão dele de 19/08, reconfirmada por teste). Era a
**assinatura**: o César definia a senha e mandava por WhatsApp, então um aceite
contestado teria como resposta à pergunta "quem mais sabia a senha?" o próprio
contratante. Agora a senha inicial é gerada pelo sistema, o portal fica fechado
até o influenciador criar a dele, e a troca acontece no servidor — é ele que
carimba, e o carimbo é o que sustenta o aceite. Migration 028.

**6. A mensagem de convite.** O endereço do portal não aparecia em lugar nenhum
do admin. Agora a ficha mostra os dois links com nome — divulgação e portal — e
gera a mensagem pronta para colar no WhatsApp, com a senha no único instante em
que ela existe.

### Feito pelo César no painel do Supabase, e verificado

Senha mínima de **12** com exigência de letras, números e símbolos. Testado com
contas descartáveis: 6, 10 e 12-só-letras são recusadas pelo próprio Supabase,
não só pela nossa tela.

**Proteção de senha vazada continua desligada** — é exclusiva do plano Pro, e a
organização está no Free. Recomendei sem checar o plano; fica anotado para o dia
em que houver Pro. Não vale assinar só por isso: o que protege a assinatura hoje
é a troca obrigatória no primeiro acesso, que já está no ar.

### O estado real do sistema

| | |
|---|---|
| Parcerias ativas | **3** — @caiiuxo, @mariananavi e @mariannegimenes |
| Contratos | 1, da @mariannegimenes, **aguardando aceite** |
| Acessos ao portal | 3 |
| Testes | 119 passando |

**A @mariannegimenes é a primeira parceria nascida com contrato obrigatório.** O
link dela está desligado e volta no instante em que ela aceitar. Falta ela entrar
no portal, criar a senha dela, preencher os dados e aceitar.

### O que continua em aberto

1. **Fechamentos e pagamentos** (subsistema 2) — **entregue em 12/11 nas tarefas
   1 a 6. As tarefas 7 e 8 foram adiadas por decisão do César**, que considerou
   a etapa desproporcional: *"isso é só um checklist, não estou montando uma
   plataforma de pagamentos"*. Ele tem razão — o inchaço foi do executor, não do
   plano: cada revisão achava defeito real num caminho de dinheiro e eu tratava
   todo defeito real como defeito a consertar, até virar cinco rodadas numa tela.

   **O que ficou no ar:** migrations 031 a 035, as rotas de fechar/pagar/cancelar
   e a tela `/admin/financeiro`. Fechamento funciona de ponta a ponta.

   **O que ficou de fora, e é o que resta se um dia valer a pena:**
   - **Task 7 — portal do influenciador** (migration 036): a influenciadora não
     vê os fechamentos dela. Hoje o portal mostra "já pago" derivado de
     `coupons.paid`, que concorda com o livro, então não há número errado — só
     falta a visão por lançamento.
   - **Task 8 — aviso no painel**: nada lembra que existe fixo vencido ou
     restituição a cobrar. O `fee_timing` da parceria existe justamente para
     isso e continua sem consumidor.

   Plano com as 8 tarefas: `docs/superpowers/plans/2026-11-11-fechamentos-e-pagamentos.md`.
   Diário de execução, com 39 decisões registradas e o porquê de cada uma:
   `.superpowers/sdd/2026-11-11-fechamentos-e-pagamentos/progress.md`.

   **Os scripts de verificação são a prova, não a documentação.** `verifica-031`
   (44 casos), `034` (23) e `035` (26) rodam em `begin/rollback` e não alteram
   nada. Rode-os antes e depois de mexer nessas tabelas.

   Três coisas decididas em 11/11 que não estão na spec de agosto: o período
   recorta por **`used_at`** e nunca por `verified_at` (as 5 vendas de junho do
   @caiiuxo foram conferidas todas em 18/08, num lote — fechar junho por data de
   conferência devolveria junho vazio); o critério de aceitação da spec **venceu**,
   porque os R$ 3.000 do @caiiuxo foram pagos em 01/10; e esse pagamento vira
   **lançamento retroativo** (forma `PIX`), para a promessa "nenhum cupom pago
   fora de um fechamento" valer desde a origem em vez de nascer com exceção.
2. **Parceria de conteúdo, sem cupom** (pedido do César em 11/11) — a loja de Rio
   Preto fechou com uma influenciadora num modelo que o sistema **não sabe
   representar**: ela comprou a moto com 20% de desconto e paga com entrega
   mensal (2 reels no feed com collab + 2 combos de stories, intercalando).
   Decisões dele em 11/11, a serem obedecidas pela spec:

   - **Sem cupom.** É contrato de conteúdo, não de venda. Comissão, validação no
     balcão e fechamento não entram.
   - **Exclusividade da loja fica só no texto do contrato**, sem trava no banco.
     Ele sabe que qualquer loja consegue validar cupom; aceitou o risco porque
     esta parceria não gera cupom nenhum.
   - **Vários modelos de contrato**, escolhidos na hora de gerar — não um modelo
     único com blocos condicionais.
   - Fazer **depois** de Fechamentos.

   Três fatos medidos no banco em 11/11 que a spec tem que encarar:

   - `partnerships.discount_type`, `discount_value` e `validity_days` são
     `not null` **sem default**. Toda parceria é obrigada a declarar um cupom;
     parceria de conteúdo puro não entra sem mentir nesses campos.
   - **Só existe um modelo ativo.** `lib/contracts/gerar.ts` pega
     `ativo = true limit 1`, e `app/api/admin/contract-template/route.ts` desliga
     o anterior ao salvar um novo. Hoje, "modelo diferente" = trocar o modelo de
     todo mundo. Contratos já aceitos não mudam (o `corpo` é retrato), só os
     próximos.
   - Não há campo de entregas nem de contrapartida em lugar nenhum. O modelo só
     cita `influenciador.{nome,cpf,estado_civil,endereco,cep,link}`,
     `parceria.{vigencia,duracao,comissao,fee}` e
     `contrato.{data,imagem_meses}`. A tela do contrato só exibe o `corpo`, não
     deixa editar.

   Pergunta em aberto para a spec: com vários modelos, as entregas podem ser
   texto literal dentro do modelo dela — mais simples, com o risco de virar um
   modelo por influenciadora. Decidir isso antes de escrever o plano.

   Jurídico: o contrato atual diz que a comissão é o pagamento. No caso dela o
   pagamento é a moto com desconto, que **já aconteceu**. Sem cláusula explícita,
   ela recebeu antes de entregar e não há o que sustente a cobrança da entrega
   mensal. Isso é para o advogado, não para o código.
3. **Indique um Amigo** — spec e plano prontos, pausado por decisão dele.
4. **Funil de prospecção** (subsistema 3) — sem spec.
5. **O Financeiro pode reescrever o retrato de comissão** do cupom que ele paga.
   Segunda camada furada; a rota já barra. Conserto: quatro campos no trigger.
6. **Reorganizar o resto do admin** — Cupons, Contratos, Configurações. O César
   quer, e pediu para fazer depois dos influenciadores. Merece spec antes.

### Do César, não técnico

- Revisar o texto do contrato com um advogado.
- Nota fiscal e forma de pagamento do influenciador, com o contador.
- A venda da @carolvilex (cupom `FOX-ZE679B`, de 22/05) nunca conferida.


---

### Sessão anterior — 19/08/2026

Tudo commitado, no ar e sincronizado. Nada pela metade. 110 testes passando, build limpo.

### O que entrou em 19/08

Foi um dia grande. Três entregas e um inventário:

1. **Portal do influenciador** (subsistema 4) — login próprio, números da
   parceria, link, vendas com só o primeiro nome do cliente, e troca de senha.
2. **Contrato com aceite eletrônico** (subsistema 6) — modelo versionado,
   texto congelado no aceite com data e IP, e o link só liga depois da assinatura.
3. **Inventário das parcerias** — o César achava ter 2 ativas; havia 18, todas
   sem data de fim e com o link no ar. 16 foram encerradas.

### O que o César precisa fazer

- **Testar o portal de ponta a ponta.** Os acessos existem: @caiiuxo
  (contato@caiuxo.com) e @mariananavi (mariananavi12@gmail.com). Entram em
  `/portal/login`. Eu testei a camada de dados no banco, não o login de verdade
  — não tenho, nem devo ter, a senha de ninguém.
- **Ler e ajustar o texto do contrato**, em Contratos → Editar modelo. As sete
  correções que fiz estão descritas na migration 023. **O texto merece revisão
  jurídica** — o sistema garante o processo, não o mérito das cláusulas.
- **A venda da @carolvilex** (cupom `FOX-ZE679B`, de 22/05, usada e nunca
  conferida) — ele vai ver com o Financeiro. Não mexer sem ele.
- **Forma de pagamento e nota fiscal** no contrato: PF e PJ têm tratamento
  tributário diferente, e o texto não diz nada. É conversa com o contador.

### O estado real do sistema agora

| | |
|---|---|
| Parcerias ativas | **2** — @caiiuxo e @mariananavi, as duas isentas de contrato |
| Parcerias encerradas | 16 |
| Contratos gerados | 0 — a trava vale para a **próxima** parceria criada |
| Modelo de contrato | versão 1, gravada |
| Acessos ao portal | 2, funcionando |

**A trava do link ainda não afeta ninguém.** As duas parcerias vigentes têm
`contract_required = false`, porque os links já estavam em bio e story. A
primeira parceria nova que o César criar vai nascer com contrato, e o link dela
só liga depois do aceite.

### Duas regras deste projeto que se pagam

**Escrita de quem é de fora nunca ganha política de tabela.** Passa por função
`security definer` que descobre o dono pela sessão. Aprendido do jeito difícil
em 19/08: RLS filtra **linha, não coluna**, e uma política "estreita" sobre os
cupons do influenciador teria entregado CPF e telefone dos clientes pela API.

**"O sistema começa agora"** — decidido pelo César. O que é anterior ao sistema
não aparece para o influenciador, nem como linha vazia. Simplificou o código:
sumiu uma função inteira do banco.


---

## Reestruturação como gerenciador de parcerias (decidida em 18/08)

O sistema virou uma plataforma de gestão de parcerias. Quebrado em 5 subsistemas,
cada um uma entrega que funciona sozinha:

| | Subsistema | Estado |
|---|---|---|
| 1 | **Parceria como entidade** | ✅ **concluído em 18/08** |
| 2 | Fechamentos e pagamentos | depende do 1 |
| 3 | Funil de prospecção | independente |
| 4 | Portal do influenciador | ✅ **concluído em 19/08** |
| 6 | Contrato e aceite | ✅ **concluído em 19/08** — 8 tasks, migrations 022 a 024 |

**Visibilidade no portal, decidida em 18/08:** a visibilidade é **por parceria**, não
por cupom. A parceria antiga aparece como uma linha fechada — *"Parceria Reinauguração
· encerrada"* — sem detalhe de vendas nem valores. A parceria nova mostra tudo.

Motivo: os dados antigos vieram de planilha e os R$ 3.000 do @caiiuxo **já foram pagos
por fora**. Mostrar em detalhe criaria cobrança sobre o que já foi acertado; esconder
por completo faria o influenciador achar que o histórico sumiu. A linha fechada resolve
os dois.
| 5 | Menus, páginas e papéis | cada entrega arruma a sua parte |

### Subsistema 1 — concluído em 18/08

Plano: `docs/superpowers/plans/2026-08-18-parceria-como-entidade.md` — as 8 tasks feitas.

18 parcerias ativas, uma por influenciador, índice único garantindo. Nenhum cupom sem
parceria. Os termos saíram do influenciador (migration 011) — não existe mais cópia
para alguém editar por engano.

Verificado ponta a ponta: landing HTTP 200 com R$ 300, cupom criado nasce vinculado à
parceria, página do cupom abre. E a comissão do @caiiuxo continua **R$ 3.000** depois de
tudo — o invariante que prova que nada foi reescrito.

---

## Pedidos do César ainda não construídos

### 1. ~~Dados bancários dos influenciadores~~ — ✅ FEITO em 18/08

**Estado:** entregue. Tabela própria `influencer_payment_info` com RLS só de admin e Financeiro, rota `/api/admin/influencer-payment` e painel na tela de Influencers.

Onde o Financeiro cadastra chave PIX / dados bancários de cada influenciador,
para conseguir pagar sem sair do sistema.

Cuidados já conhecidos:
- Dado sensível. Visível só para `admin` e `finance` — nunca para o Lojista.
- Precisa das três camadas de sempre: tela, allowlist na API e RLS no banco.

### 2. ~~Portal do influenciador~~ — ✅ FEITO em 19/08

**Pedido em:** 2026-08-18. Era o item 5, o maior de todos.
**Estado:** entregue. Papel `influencer`, `/portal` com resumo, vendas, contrato e
troca de senha, e acesso criado pelo botão **Portal** na tela de Influencers. Detalhe
na seção "Subsistema 4" mais abaixo.

O influenciador acessa e acompanha: quantos cupons foram gerados pelo link dele,
quem usou, quais foram validados na loja, quais o Financeiro aprovou, e quanto
de comissão isso soma.

Já decidido:
- **Login por e-mail e senha** (escolhido pelo César em 18/08, sobre link
  secreto e link mágico por e-mail).
- Se apoia em `calcularComissao` (`lib/commission.ts`), que já existe e já lê o
  retrato gravado em cada cupom.

**O pré-requisito da planilha foi resolvido** pela regra "o sistema começa agora"
(19/08): parceria anterior ao sistema não aparece no portal, nem como linha vazia. A
parceria do @caiiuxo foi encerrada em 18/08 e uma nova nasceu em 19/08 com os mesmos
termos, então o portal dele parte do zero e o histórico fica no controle interno.

### 3. ~~Aviso de parceria perto do fim~~ — ✅ FEITO em 18/08

**Estado:** o `partnership_ends_at` já existe e já derruba o link na data. Falta
o **aviso antes**, para o César fechar as vendas e pagar a comissão a tempo.

O `pg_cron` já está instalado (migration 007) e serve exatamente para isso.
Não há canal externo (e-mail foi descartado), então o aviso vive dentro do
sistema — um bloco no Dashboard.

### 4. ~~Fluxo do QR code no balcão~~ — ✅ FEITO em 18/08

**Entregue em 18/08:** o Lojista perdeu o cadastro express (trava na rota, não só na
tela) e passou a ver o QR do link do influenciador — quem preenche é o cliente, no
próprio celular. Cupons com o mesmo telefone em CPFs diferentes aparecem marcados na
lista, olhando a base inteira e não só a página.

A *leitura* do QR já funcionava e ninguém sabia: o QR do cupom aponta para
`/admin/validar?codigo=FOX-XXXXXX` e a tela lê o parâmetro sozinha. Virou uma dica
na tela.

**Spec aprovada em 2026-07-28**, nunca implementada.
`docs/superpowers/specs/2026-07-28-cupom-express-anti-abuso-design.md`

Tira a geração do cupom das mãos do vendedor: ele digita o @ do influenciador, a
tela mostra um QR, e o **cliente** preenche no próprio celular.

Ataca o problema pela prevenção, no balcão. O que já foi construído (NF,
Conferido, Pago, vendedor nomeado) ataca pela auditoria, depois da venda. Os
dois se complementam — hoje o vendedor ainda cria e valida um cupom sozinho.

---

## Subsistema 4 — portal do influenciador, concluído em 19/08

Plano: `plans/2026-08-19-portal-do-influenciador.md`. Migrations 014, 016 e 017.

Decidido pelo César em 19/08:
- ele vê o **primeiro nome** do cliente, mais nada. O corte acontece no SQL.
- **dado bancário não aparece no portal**, nem para ler. É controle interno.

**Dois erros meus que o teste no banco pegou** — ficam registrados porque a
mesma armadilha vai reaparecer:

1. Dei ao influenciador uma política de leitura sobre os próprios cupons. RLS
   filtra **linha, não coluna**: com o token dele, `/rest/v1/coupons?select=*`
   devolveria CPF, telefone e e-mail dos clientes. A tela estava certa e a trava
   não. Corrigido tirando o acesso à tabela e pondo `portal_vendas()` no lugar.
2. A política escondia a parceria encerrada por completo, e a spec pedia que ela
   aparecesse como linha fechada. Resolvido com `portal_parcerias_encerradas()`,
   que devolve só as datas.

Regra que sai daqui: **toda vez que um papel novo entra no sistema, as políticas
existentes precisam ser relidas.** Elas foram escritas assumindo quem existia na
época.

## 15 parcerias encerradas em 19/08

O César acreditava ter 2 parcerias ativas. O sistema tinha **18**, todas sem
`ends_at` — e parceria sem prazo não vence, então eram 18 links no ar.

Vieram da planilha da reinauguração, que não tinha campo de data de fim. Das 18,
**15 nunca geraram um cupom**. O risco era real: um story antigo salvo ou um
print repassado geraria cupom válido, custando o desconto mais R$ 500 de comissão
de um acordo encerrado em maio.

Migration 018 encerrou as 15 (critério: ativa e sem nenhum cupom), com `ends_at`
retroativo a 23/05. Sobraram 3 ativas: @caiiuxo, @carolvilex e @mariananavi.

Em 19/08 o César confirmou que só @caiiuxo e @mariananavi seguem ativos, e a
@carolvilex foi encerrada também (migration 019). **Restam 2 parcerias ativas**,
as duas isentas de contrato.

### Pendências abertas que o encerramento não resolve

- **@carolvilex tem uma venda não conferida.** Cupom `FOX-ZE679B`, de 22/05,
  status *usado* — a moto saiu — mas o Financeiro nunca conferiu. Não conta para
  comissão e ninguém pagou. Parada há três meses. A parceria dela também tem
  R$ 500 de fee registrado, sem registro de pagamento.
- ~~O influenciador não consegue trocar a própria senha.~~ **Resolvido em 19/08.**
  O César liberou a escrita no portal com a condição de ficar separada do resto.
  A troca de senha vive em `/portal/senha` e não toca em tabela nenhuma nossa —
  a senha é do Auth do Supabase. O admin também redefine, pelo botão Portal na
  tela de Influencers, para o caso de esquecimento (não há e-mail de recuperação).
- **A @carolvilex tem venda e fee em aberto** — o César vai validar com o
  Financeiro. Não mexer sem ele.

## Pendências que o contrato cria em outras áreas

- **Restituição de fee** — dinheiro que ENTRA, o oposto do que o Financeiro faz
  hoje. Pertence ao subsistema 2; o 6 só registra a pendência.
- ~~**Renovação desliga o link** até o novo contrato ser aceito.~~ ✅ O aviso entrou
  junto com a Task 4 do contrato, em 19/08: o painel de renovar diz "o link fica
  desligado até ele assinar" **antes** de confirmar.
- **Forma de pagamento e nota fiscal** — o contrato não diz se o influenciador
  emite nota. PF e PJ têm tratamento tributário diferente. É conversa do César
  com o contador, não decisão técnica.

## "O sistema começa agora" — regra dada em 19/08

> *"A partir de agora a gente contabiliza. O que é passado é passado. O sistema
> começou agora com o Caio e com a Mariana."*

Encerra a discussão sobre o que o portal mostra do histórico: **nada**. Parceria
anterior não aparece nem como linha vazia. Migration 021 encerrou a parceria
antiga do @caiiuxo em 18/08 e abriu uma nova em 19/08 com os mesmos termos; as 6
vendas antigas ficam presas à parceria antiga e seguem no controle interno.

Vale para tudo daqui pra frente: número que o influenciador vê nasceu no sistema.

## Correção de segurança feita em 18/08

**As tabelas eram legíveis por qualquer um.** `coupons`, `influencers`,
`partnerships` e `campaigns` tinham SELECT liberado para `public` — para quem
tivesse a chave anon, que vai no código do navegador e é pública por natureza.

Testado antes de corrigir: um anônimo lia a tabela de cupons inteira, com **nome,
CPF, telefone e e-mail de todo cliente**. E `coupons` tinha INSERT liberado —
dava para criar cupom direto, driblando o rate limit.

Corrigido na migration 013: as páginas públicas passaram a ler pelo servidor e as
tabelas só respondem a quem está autenticado. Verificado com `role anon`: zero
linhas em todas, e o insert não passa.

**A ordem foi de propósito: código primeiro, política depois.** Apertar a regra
antes derrubaria o site — foi assim que o balcão ficou 12 dias fora do ar.

## Dívidas técnicas conhecidas

| O quê | Por quê importa |
|---|---|
| ~~**Pagamento do fixo (`fee_amount`) não é controlado**~~ — **em conserto na Task 4 de Fechamentos (migration 033)** | Era: existe o valor no contrato, mas nenhum campo diz se saiu. A solução não foi o `fee_paid_at` que esta linha propunha: o fixo vira um lançamento `tipo='fixo'` no livro, que nasce `aberto` e é quitado como qualquer outro. Um campo a menos e um lugar só para olhar. Apagar esta linha quando a 033 for aplicada. |
| **19 testes de banco dormindo** | `tests/permissions.db.test.ts` só roda com `SUPABASE_DB_URL`. O César preferiu não usar a senha do Postgres de produção — decisão certa. Para ligar, o caminho é um projeto Supabase separado para testes. |
| **`campaigns.active` perdeu a função** | Desde 18/08 não derruba mais link. Vale avaliar se o campo ainda faz sentido ou se confunde. |
| **Marcar comissão como paga é cupom a cupom** | Com volume maior vai pedir um "pagar tudo deste influenciador". |
| **`coupons` tem policies de UPDATE/DELETE amplas** | Já restritas a admin/finance, mas vale reauditar quando o portal do influenciador entrar. |

---

## Dois buracos achados em 02/09, na validação do Indique um Amigo

Não são daquela campanha — são do que já está no ar. Ficam aqui, e não na spec, porque
a spec fecha e o backlog não. Ambos com dono do César.

### 1. ~~`invoice_number` não tem unicidade~~ — ✅ FECHADO em 08/09 (migration 025)

O César autorizou a consulta antes de criar o índice, e ela era necessária: criar com
duplicata viva teria falhado. **A base estava limpa** — nenhuma NF repetida, 6 cupons
com NF de 8 no total. Provado depois em transação com rollback: relançar uma NF
existente em outro cupom é recusado pelo banco.

O texto original do achado fica abaixo, porque explica por que a trava importa.

#### O achado, como foi registrado em 02/09

Verificado no banco de produção: nenhum índice, nenhuma constraint, nenhum EXCLUDE.
`invoice_number` é `text` nullable, e a única regra é o CHECK da 002 (`verified` exige
NF preenchida).

Hoje isso significa que **uma venda pode gerar comissão duas vezes**. Com o Indique um
Amigo, a mesma moto poderia carregar R$300 de desconto do indicador, R$300 do amigo e
R$300 de PIX, tudo amarrado à mesma nota.

O conserto é um `unique index (invoice_number) where invoice_number is not null`. Antes
precisa de uma consulta de leitura: **criar o índice com duplicata viva falha**, e não
se sabe se já existe NF repetida na base.

### 2. O Financeiro pode reescrever o retrato de comissão do cupom que ele paga

`coupons_guard_non_admin_update` (`003:70-86`) lista campo a campo o que o Financeiro
não pode alterar: `customer_*`, `coupon_number`, `influencer_id`, `campaign_id`,
`expires_at`, `created_at`, `status`, `seller_id`.

**Ficaram de fora:** `partnership_id`, `discount_type`, `discount_value` e
`commission_per_sale` — justamente o retrato que a migration 008 criou para impedir que
renovar parceria reescrevesse comissão já paga. A policy de UPDATE deixa o Financeiro
passar, então o trigger é a única camada, e ela tem o buraco.

Sem indício de uso. É lacuna, não incidente. O conserto é somar os quatro campos à lista.

### 3. O Financeiro consegue "despagar" um cupom que já está num lançamento pago

Achado pela revisão da Task 5 em 12/11. A migration 034 garante que pagar marque o
lançamento e os cupons **juntos ou nada**. Mas a tela antiga de cupons entra por trás:
`app/api/admin/coupons/route.ts` libera `paid` para admin **e Financeiro**, e grava
`paid_at`/`paid_by` sem checar se o cupom pertence a algum lançamento.

O cenário: o Financeiro paga o lançamento S; uma semana depois desmarca "Pago" num
cupom de S pela tela de cupons. Nada barra — o trigger `coupons_guard_non_admin_update`
permite `paid` para o Financeiro, a constraint `coupons_paid_requires_verified` não
morde no sentido `paid = false`, e nenhum trigger da 031 dispara porque `settlements` não
foi tocada. Resultado: lançamento `pago` e cupom dizendo que ainda deve — **a divergência
que a 034 existe para impedir, alcançada pelo outro lado** — e o Financeiro não consegue
desfazer, porque lançamento pago é imutável para ele.

**Fecha na Task 6**, que aposenta essa tela. Até lá, a regra prática é não mexer em
"Pago" na tela de cupons. Conserto definitivo: tirar `paid` do que o Financeiro edita
ali, e avaliar um trigger que recuse mudar `paid` de cupom que esteja em lançamento
não-`aberto` — o padrão de três camadas do projeto.

Detecção, se houver suspeita:

```sql
select s.id, c.coupon_number from settlements s
  join settlement_items i on i.settlement_id = s.id
  join coupons c on c.id = i.coupon_id
 where s.status = 'pago' and c.paid = false;
```

### 4. Duas coisas que a tela de fechamento não explica ao operador

Também da revisão da Task 5. Nenhuma das duas corrompe nada; as duas fazem o total
aparecer menor do que o operador espera, sem dizer por quê.

- ~~**Cupom pago no regime antigo**~~ — **em conserto na rodada 1 da Task 6**: passa a
  ser contado nos `excluidos`, com motivo próprio. Era: `paid = true` sem
  `settlement_item` é pulado por `cuponsElegiveis` e some da prestação de contas.
- **A explicação de quem ficou de fora é efêmera.** A tela mostra os `excluidos` logo
  depois do fechamento; atualizou a página, some, e fica só o valor. **Decisão do César
  em 12/11: deixar assim.** As duas alternativas que recusou foram recalcular ao abrir a
  tela (sem mudar o banco, mas mostrando a situação de hoje e não a do dia do fechamento)
  e gravar no lançamento (mais honesto, custa uma migration). Se um dia um fechamento
  antigo precisar ser explicado, a resposta está nos cupons daquele período — não no
  lançamento.
- **Cupom cujo `partnership_id` mudou depois de entrar no lançamento** continua pagável:
  a 034 só reconfere `verified`. É defensável (o item já congelou o valor), e o
  `partnership_id` editável pelo Financeiro é o buraco 2 desta mesma lista.

### E uma coisa que não é buraco, mas todo mundo vai supor errado

**Os dois triggers de `coupons` não valem no caminho real de criação.** Os dois começam
com `if auth.uid() is null or public.is_admin() then return new; end if;` (`003:141-143`
e `003:66-68`), e `auth.uid()` é NULL para `service_role` — que é o que
`createAdminClient()` usa, nas duas rotas que criam cupom.

Eles existem para barrar um lojista batendo direto na API REST com o token dele, e
nisso funcionam. Mas **regra nova escrita como trigger nesse padrão nasce sem efeito.**
O que sobrevive ao `service_role` é `unique index`, `check constraint` e FK.

---

## Programa de Indicação — entregue em 18/11/2026, ainda não deployado

Spec `docs/superpowers/specs/2026-11-17-programa-de-indicacao-design.md`,
plano `docs/superpowers/plans/2026-11-18-programa-de-indicacao.md`, 7 tarefas,
branch `programa-de-indicacao`.

**No ar desde 23/11/2026.** O branch `programa-de-indicacao` virou `master`
(37 commits, `4eaad29`) e levou junto o que estava pendente da entrega de
fechamentos — correção do descumprimento, rotas de lançamento,
`/admin/financeiro`. As migrações 036, 037 e 038 já estavam aplicadas; o
código alcançou o banco.

**O preview nunca chegou a ser testado.** As variáveis do Supabase na Vercel
estão marcadas só para *Production*, então todo deployment de preview sobe e
morre no primeiro acesso ao banco: `Your project's URL and Key are required to
create a Supabase client`. O conector da Vercel desta máquina recusa a área de
variáveis (403) e a CLI não está instalada, então não dá para consertar daqui.
Foi por isso que esta entrega foi direto para a produção.

### Papel Marketing (04/12/2026)

O César pediu para liberar o sistema ao time de marketing sem dar Admin, e
perguntou se era criar um "moderador". **Não era:** no banco `moderator` é o
Lojista — daria a validação de cupom no balcão e negaria Influencers, Contratos
e Dashboard, que é justamente o trabalho deles. `finance` também não serve:
fecha período, paga e lê dado bancário.

Papel novo `marketing`, rótulo "Marketing". Migração 040. **Pode** ver
Dashboard, Cupons e Contratos; criar e editar influenciador, parceria e
campanha; preencher a ficha (CPF, endereço, estado civil); e **definir fee e
comissão** — decisão dele, com o risco aceito de um erro de digitação só
aparecer no fechamento.

Trancado no banco, não só na tela: `settlements` e `influencer_payment_info`
seguem `is_admin() OR is_finance()`; `contract_templates`, `sellers` e
`app_settings` seguem `is_admin()`; `DELETE` nas três tabelas de gestão segue
só admin; dispensar contrato segue `requireAdmin()` na rota.

**A consequência de `eh_interno()` que vale saber.** Essa função é o que abre
LEITURA de `influencers`, `partnerships`, `coupons` e da lista de usuários.
Marketing precisava das quatro, então entrou nela — e com isso herdou o que a
função já dava ao Lojista: `coupons_insert_interno` (INSERT) e
`coupons_update_interno` (UPDATE **só** em cupom `pending`). A camada de
aplicação barra (`CAMPOS_POR_PAPEL.marketing` é lista vazia, e a rota de cupons
exige `admin`/`finance`), mas quem abrir o devtools escreve direto pelo
navegador. **Não era defeito novo desta entrega — era propriedade de
`eh_interno()` desde a 014**, e a revisão desta entrega mandou consertar: a
migração 041 passou `coupons_insert_interno` para `is_admin()` (ninguém insere
cupom pela sessão: as duas rotas públicas usam service role e a
`/api/admin/coupon-express` é só admin) e pôs as quatro colunas que faltavam na
lista bloqueada do trigger de UPDATE. Ver as oito falhas abaixo.

**Três coisas que apareceram e não eram o pedido:**

1. **O Dashboard não tinha guard nenhum**, e a tela de Influencers também não.
   O menu escondia do Lojista, mas digitar a URL carregava tudo — a RLS
   limitava o que a tela *lia*, não o que ela *mostrava*. Os dois ganharam
   guard. A fresta existia desde antes; ficou óbvia com mais gente dentro.
2. **`/admin/validar` era um beco sem saída.** Quatro páginas mandavam para lá
   quem não tinha permissão, de quando o Lojista era o único papel restrito —
   para ele Validar *é* a casa. Virou `casaDoPapel()`, que nunca devolve uma
   tela que o próprio papel não alcança: senão vira loop com o guard do destino.
   Tem teste para a ausência de loop.
3. **`podeEditar` da ficha também controlava o botão de dispensar contrato.**
   Juntos, o Marketing veria um botão que a rota responde 403. Separado em
   `podeDispensar`.

O `tsc` achou dois `Record<Role, _>` que eu não sabia que existiam:
`CAMPOS_POR_PAPEL` e `ROLE_HINT`. **Vale como regra:** papel novo quebra todo
`Record<Role, _>` do projeto, e isso é bom — o compilador obriga a decidir.

#### As oito falhas que a revisão de privilégio achou (04/12/2026)

Nenhuma era explorável ainda: **não existe nenhum usuário `marketing` no banco**
(conferido na produção), e é por isso que valeu revisar antes de publicar em vez
de depois. Mas sete das oito estavam na produção, porque a migração 040 subiu
antes do código.

As duas lições que se repetem, e que valem para o próximo papel:

- **Policy de RLS é por LINHA, não por COLUNA.** Dar UPDATE numa tabela dá
  UPDATE em *toda* coluna dela, inclusive as que decidem dinheiro e autorização.
  Onde a coluna importa mais que a linha, quem tranca é **trigger**. Três das
  oito falhas são a mesma frase dita de três jeitos.
- **Autorização mora em mais lugares do que a gente lembra.** Eram três camadas
  (`proxy.ts`, guard de página + `lib/auth/roles.ts`, `AdminNav`) com a mesma
  informação escrita três vezes. Eu atualizei duas.

1. **`proxy.ts` não conhecia o papel, e isso tornava ele 100% inútil.** Era uma
   terceira tabela papel→rota que eu nunca tinha aberto. Sem rota nenhuma para
   `marketing`, o proxy mandava para `/admin`, que o próprio proxy recusava:
   `ERR_TOO_MANY_REDIRECTS` no login. Conserto estrutural: `lib/auth/rotas.ts`
   passou a ser a **única** tabela, lida pelo proxy e pelo menu. Tem teste
   (`tests/rotas.test.ts`) que pergunta a coisa mais básica que ninguém
   perguntava: "este papel alcança as telas dele?".
2. **O Marketing dispensava contrato pela porta de trás.** `contract_required`
   mora em `partnerships`, e a policy de UPDATE da 040 é cega a coluna — um
   `update` pelo devtools ligava o link sem aceite no portal, que é exatamente a
   autorização que o César reservou para si. Trancado com trigger
   (`partnerships_guard_cr`, migração 041).
3. **`commission_per_sale` não estava na lista bloqueada do trigger de cupom.**
   O papel cujo lema é "nunca alcança dinheiro" podia inflar a comissão de um
   cupom `pending`; o balcão validava sem desconfiar e o valor entrava no
   fechamento. Pré-existente para o Lojista. Mais três colunas entraram junto:
   `partnership_id`, `indicador_id`, `indicacao_premiado_em`.
4. **INSERT de cupom pela sessão virou só admin** (item do `eh_interno()`
   acima): inserir à mão pulava as travas anti-abuso da rota — telefone
   repetido, CPF de influenciador, autoindicação.
5. **`portal-access` PATCH devolve a senha em texto puro.** Eu havia passado os
   três verbos ao Marketing; com o PATCH ele entrava como o influenciador,
   definia uma senha e **aceitava o contrato por ele** — fabricando data, hora e
   IP de um aceite que ninguém deu. Isso é mais forte do que dispensar contrato.
   PATCH e DELETE voltaram a `admin`; o onboarding só precisa do POST.
6. **Toda gravação de ficha pelo Marketing dava 400 depois de gravar metade.**
   A tela manda sempre as sete chaves bancárias, mesmo para quem não as vê, e a
   seção 3 da rota batia na RLS de `influencer_payment_info`. Pessoa e ficha
   ficavam salvas, o toast dizia que falhou, e ele tentava de novo. A rota agora
   descarta o bancário de quem não tem `influencers.payment`, e a tela nem manda.
7. **A tela de Contratos ficaria permanentemente vazia.** `contracts.read`
   liberado na aplicação, mas `contracts` só tinha policy para admin e
   financeiro. Policy nova `contracts_gestor_read` (041).
8. **O Marketing vê a lista de usuários internos** (nome, e-mail, papel), por
   causa do `profiles_select` que já era de `eh_interno()`. Aceito como risco
   baixo — é o time dele, e separar exigiria reescrever a leitura de perfis.


### Dispensar contrato (03/12/2026)

O admin pode pôr um influenciador no ar sem aceite no portal, para o caso do
contrato assinado por fora. Não houve migração: `partnerships.contract_required`
existe desde a 022 e até aqui só a própria migração tinha escrito nele.

Dois caminhos, ambos só admin: a caixa "Contrato assinado fora do sistema" ao
criar (não gera contrato nenhum), e "Dispensar contrato" na ficha, dentro da
seção Contrato (cancela o contrato pendente). Os dois passam por
`/api/admin/parceria-contrato`, e os dois voltam atrás.

Por decisão do César, **nada é registrado sobre quem autorizou nem por quê** —
a opção de gravar autor, data e onde está o assinado foi oferecida e recusada.
A ficha mostra só "Dispensado: assinado fora do sistema". Se um dia alguém
questionar uma parceria isenta, o sistema não tem resposta.

`lib/contracts/dispensa.ts` guarda a única regra destrutiva do lote: contrato
`aceito` ou `descumprido` nunca é tocado. Tem teste próprio por isso.

**O que a revisão achou depois (04/12/2026).** Seis defeitos, cinco deles
capazes de custar dinheiro ou apagar prova. Vale registrar o padrão, porque os
dois primeiros se repetem:

1. **Função pura com teste próprio não protege nada se a escrita não reafirma a
   condição.** `dispensa.ts` recusava mexer em contrato aceito, e o teste
   provava — mas a rota lia o status e escrevia com `where id`. Um aceite no
   portal nesse intervalo era sobrescrito por `'cancelado'`: `accepted_at`, IP
   e user-agent ficavam na linha sem ninguém ler, e
   `registrar_descumprimento` passava a recusar para sempre, então a multa
   daquele contrato nunca mais seria cobrável. Hoje a escrita reafirma o status
   (`.eq('status', <o que leu>)`) e zero linhas vira 409. **Se alguém tirar
   aquele `eq`, os testes continuam verdes.**
2. **Coluna nova tem de entrar em todo lugar que copia a linha.**
   `influencer-renew` copia quinze colunas para a parceria nova e não copiava
   esta. Como ela é `default true`, renovar apagava a dispensa e derrubava o
   link — que não muda ao renovar, é o que está na bio da pessoa.
3. Voltar a exigir reabria o texto congelado, que podia dizer a comissão
   antiga; agora regera antes de reabrir.
4. O portal do influenciador não conhecia `'cancelado'` — prometia que o link
   ligaria ao aceitar (já estava no ar) e oferecia um botão que o banco recusa
   para sempre. Agora tem estado só-leitura.
5. A ficha trazia o contrato aceito de parceria **encerrada**, e isso escondia
   o próprio botão de dispensar.
6. Texto cru do Postgres indo para o navegador num dos ramos.

Autorização conferida no banco ao vivo, não por comentário de migração:
`is_admin()` é `role = 'admin' and active = true`, e
`partnerships_write_admin` é `FOR ALL` com `using`/`with check`. A escrita de
`contract_required` que o formulário de criação faz direto do navegador está
barrada pelo Postgres para lojista e influenciador.

### O link de todos apontou para o Supabase por meia hora (04/12/2026)

**De quem foi:** meu. Em 03/12 eu pedi ao César que **apagasse e recriasse**
quatro variáveis na Vercel na mão — a Vercel não converte `Secret` em `Config`,
então não havia como editar. Duas das quatro eram URL
(`NEXT_PUBLIC_SUPABASE_URL` e `NEXT_PUBLIC_SITE_URL`), e saiu a URL do Supabase
no campo da `SITE_URL`. É o resultado previsível de um pedido de digitação
manual de quatro valores parecidos.

Depois eu conferi **uma só**: testei a do Supabase pelo preview (500 → 200) e
parei. A `SITE_URL` eu nem li de volta, porque tinha concluído antes que ela
"não precisava de Preview, já que todos os usos caem no mesmo endereço fixo".
Esse mesmo raciocínio — *se der errado, o fallback cobre* — apareceu duas vezes:
dispensou a conferência na hora, e dispensou a suspeita depois.

**O que quebrou:** o link que a tela mostra e copia, o da ficha, o do portal, o
QR do cupom (mandava o balcão para o banco), o QR do express, e o **texto do
contrato gravado no banco** — que fica congelado quando o influenciador aceita.
E o proxy, que é o pior: `new URL(NEXT_PUBLIC_SITE_URL).hostname` era o destino
de um 301 **permanente** para quem abrisse pelo domínio `vercel.app`. O
navegador guarda 301.

**Por que ninguém viu:** os seis lugares tinham
`process.env.NEXT_PUBLIC_SITE_URL || 'https://influenciadores.foxcycles.com.br'`.
Esse `||` cobre a variável **ausente** e nunca a **errada**. A auditoria do mesmo
dia leu esses seis lugares e passou por eles sem parar, porque o código lê certo
— o defeito morava no valor, e auditoria de código não vê valor de configuração.

**Como apareceu e como foi datado:** o César abriu o link de um influenciador e
recebeu `{"error":"requested path is invalid"}` do Supabase. O minuto do estrago
saiu de dado gravado: `contracts.corpo` do contrato gerado às 14:58 UTC tinha o
endereço errado, e os de 23/11 tinham o certo.

**Conserto:** `lib/site.ts`, fonte única que **confere antes de deixar valer** —
host de `supabase.co` nunca é o site (é o banco), e valor que nem é URL também
não serve; nos dois casos cai no domínio oficial. Os seis lugares e o proxy
passaram a usá-la. O link voltou a funcionar com o deploy `cbb088d`, **antes** de
a variável ser arrumada. Arrumar continua necessário: a guarda é rede, não cura,
e sem a variável certa o preview não tem endereço próprio.

**A regra que fica:** pedido meu de mudança manual de configuração não termina na
mudança — termina na **leitura de volta de cada valor**, inclusive o que eu acho
que não importa. O "não importa" é o sinal de que vou pular a conferência.

### Auditoria do repositório inteiro (04/12/2026)

Varredura do repositório atrás de defeito, risco, escala, teste faltando e código
que não precisa existir. Sete achados; cinco consertados no mesmo dia.

**O que já está consertado:**

1. **A página pública do cupom mandava a linha inteira do banco para o
   navegador.** `/cupom/FOX-XXXXXX` não pede login, e entregava o cupom para
   `CouponCard`, que é componente de cliente — o React serializa a prop inteira
   no HTML. Com `select('*')`, o código-fonte da página trazia `customer_cpf`,
   `customer_phone`, `customer_email`, `invoice_number` e `commission_per_sale`:
   o CPF e o telefone do cliente, e quanto a influenciadora ganha na venda, num
   endereço que se encaminha por WhatsApp. A página não mostrava nada disso — só
   carregava. Agora a lista de colunas é nominal
   (`lib/coupons/campos-do-cartao.ts`) e o tipo de `CouponCard` deixou de ser a
   linha inteira: é `Pick<Coupon, ...>` dos seis campos que ele desenha, então o
   TypeScript cobra. `tests/campos-do-cartao.test.ts` recusa o curinga de volta.
2. **Três mínimos de senha, e o mais frouxo na porta da rua.** Portal e interno
   subiram para 12 em 04/12; o autocadastro do Programa de Indicação ficou em 8
   — a única conta que um estranho cria sozinho, sem admin no caminho, e cuja
   recuperação de senha é manual. `SENHA_MINIMA` agora **é** `MINIMO_PORTAL`, e
   a tela dele mostra a mesma lista de regras das outras três. Não mexe em quem
   já tem conta: o mínimo é cobrado ao definir, nunca ao entrar.
3. **Validar cupom não conferia se ele ainda estava pendente.** A rota lia o
   status, e depois gravava `'used'` filtrando só por `id`. Duas validações no
   mesmo instante liam `pending` as duas, gravavam as duas, e as duas respondiam
   "success": o desconto saía duas vezes para uma venda registrada. O trigger só
   barra se o vendedor for diferente — com o mesmo vendedor, ou com admin,
   passava. Agora o update leva `.eq('status', 'pending')` e zero linhas vira
   409 com recado de balcão. **Mesma lição da exclusão: escrita que não confere
   o que aconteceu mente com confiança.**
4. **O GET de `/api/coupons/validate` aceitava qualquer pessoa logada.** O POST
   exigia `requireRole(['admin','moderator'])` e o GET só checava se havia
   sessão — as duas metades do mesmo endereço discordando. Não vazava nada
   porque a RLS de `coupons` é `eh_interno()` e devolvia 404, mas o GET responde
   `select('*')` e a segurança estava inteira numa camada só. Em 03/11/2026 uma
   RLS frouxa já expôs CPF de cliente aqui. Agora o GET exige o mesmo papel.
5. **Três dependências que ninguém usava:** `html2canvas` (substituído por
   `html-to-image` em maio e esquecido), `resend` (o envio de e-mail que você
   descartou) e `lucide-react` (nunca entrou). Removidas. Três comentários no
   `CouponCard` ainda citavam `html2canvas` — quem lesse hoje procuraria o
   pacote errado.

**O que ficou de fora, de propósito:**

- **A tela de Cupons carrega todos os cupons do banco em cada visita**
  (`app/admin/(protected)/cupons/page.tsx`), além dos 200 da página, só para
  marcar telefone repetido entre CPFs diferentes. É intencional e o comentário
  explica, mas não tem limite nenhum. Hoje são 408 linhas, uns 30 KB:
  irrelevante. Quando incomodar, uma view no Postgres que já devolva os ids
  suspeitos. **Não vale mexer agora.**
- Umas cinco observações menores: comentário desatualizado, nome de policy que
  não diz mais o que ela faz, e o lint `search_path` em três funções que **não**
  são `security definer` e por isso não têm como ser exploradas.

O que a auditoria **não** leu: as 41 migrações de ponta a ponta (li a 031 e a
041 e consultei as policies e funções vivas no banco, que é a verdade); o layout
das telas grandes; o parser de preenchimento do contrato (tem suíte própria); o
schema `gc_estudio` e as tabelas `card_*`, que são de outros projetos no mesmo
banco.

### A lentidão da navegação: onde o tempo estava de verdade (04/12/2026)

O César disse "sinto a ferramenta lenta para usar". Eu medi três páginas em
produção, vi 447 ms na página com banco contra 97 ms na estática, e entreguei a
**geografia** como causa: Supabase em `us-west-1`, funções da Vercel em `iad1`.
Previ que mudar a região devolveria ~350 ms. Ele aprovou, eu mudei (a Vercel
agora roda em `sfo1`, vizinha do banco) e o ganho real foi **~100 ms**, parte
disso possivelmente ruído.

Então eu medi o que devia ter medido antes:

| O quê | Tempo |
|---|---|
| Banco executando a consulta da página (`EXPLAIN ANALYZE`, index scan) | **0,098 ms** |
| Uma chamada à API do Supabase, conexão TLS já aberta | **216–637 ms** |
| Página dinâmica sem nenhuma chamada ao Supabase | ~50 ms |
| Brasil → borda da Vercel (TLS concluído) | 27 ms |

O custo é **por chamada**, igual do Brasil e de dentro da função. Geografia
nunca ia resolver isso. A conta que vale é:

```
tempo da tela ≈ 50 ms + 220 ms × (nº de consultas EM SEQUÊNCIA)
```

E a navegação do admin fazia **quatro** antes de buscar qualquer dado:
`getUser()` e o perfil no `proxy.ts`, e os mesmos dois de novo na página, via
`getUsuarioAtual()`. ~880 ms por clique, **metade perguntando duas vezes a
mesma coisa** — o proxy acabava de validar quem era e a página jogava fora.
(As consultas de dados de cada tela já estavam em `Promise.all`, em todas.)

O conserto, escolhido pelo César entre três opções:

- **`getClaims()` no lugar de `getUser()`** (`proxy.ts`, `lib/supabase/server.ts`).
  O projeto assina o token com ES256 — chave pública em
  `/auth/v1/.well-known/jwks.json` — então a assinatura é conferida dentro da
  própria função, sem rede. Mata 2 das 4. **Já está no ar, não depende de nada.**
- **Papel, nome, loja e `active` dentro do token** (migração 042 + hook). Mata as
  outras 2. **Aplicado e conferido em 04/12/2026** — ver abaixo.

**Dizer "não consulta o Supabase nenhuma vez" seria mentira**, e eu escrevi isso
em três lugares antes de conferir. `getClaims()` busca a chave pública no
primeiro uso e a cada 10 minutos depois (`JWKS_TTL` do auth-js), e esse cache é
por instância — o proxy e o render da página são bundles separados, com caches
separados. O certo: a navegação deixa de fazer de 2 a 4 chamadas por clique, e
de vez em quando paga uma. Na Vercel, onde a instância vive pouco, isso acontece
mais do que num servidor fixo.

E a varredura não estava completa quando eu disse que estava: **sete arquivos
continuaram chamando `getUser()`**, entre eles `/admin/validar`, a tela do
balcão — a mais usada do sistema e a que eu tinha acabado de chamar de
consertada. Todos convertidos em 04/12/2026, e agora um teste varre `app/`,
`lib/` e `proxy.ts` procurando `auth.getUser(`: a próxima que voltar quebra a
suíte. O portal e a área de indicação, que faziam três chamadas em sequência,
passaram a fazer uma (a identidade sai do token e o influencer vem embutido na
consulta do perfil).

`lib/auth/claims.ts` é o único lugar que lê o token, e tem teste próprio (15
casos). A regra que ele carrega: **nada de permissão é adivinhado**. Token sem
papel, sem nome, sem `active` booleano, com papel que não existe, ou com
validade maior que 15 minutos não vira perfil — cai no banco, que custa 220 ms e
acerta. É o oposto do `|| padrão`, que cobre o ausente e nunca o errado (ver a
seção do link quebrado, no mesmo dia).

#### O que a troca criou, e o que ela desenterrou

Trocar `getUser()` por `getClaims()` parece troca de nome. Não é: `getUser()`
perguntava ao servidor, e a resposta dele também respondia "esta sessão ainda
existe?". `getClaims()` só responde "este token foi assinado por nós".

1. **Excluir um usuário prendia ele numa tela de login que redirecionava para si
   mesma.** O token continuava passando a assinatura, o perfil não existia mais,
   e o proxy mandava `/admin/login` para `/admin/login`:
   ERR_TOO_MANY_REDIRECTS por até uma hora, sem conseguir nem entrar com outra
   conta. Agora, token válido sem perfil no banco = desloga e deixa a tela de
   login abrir. E a trava contra mandar uma rota para si mesma passou a morar no
   **caminho** por onde todo redirecionamento do proxy sai — é a terceira vez que
   esse laço aparece neste arquivo, e lembrar de cada caso não funcionou.
2. **Todo redirecionamento do proxy jogava fora os cookies renovados.**
   `getClaims()` renova o token quando ele está perto de expirar e escreve os
   cookies novos na resposta — mas um `NextResponse.redirect` novo não levava
   nenhum deles, nos dez redirects do arquivo. O navegador ficava com o refresh
   token que o Supabase já invalidou, e a sessão morria sozinha: o "fui
   deslogado do nada". Era bug antigo; encurtar o token para 15 minutos faria um
   refresh cair dentro do proxy quatro vezes mais vezes. Pelo mesmo motivo, o
   `signOut()` de usuário inativo **não deslogava ninguém** — os cookies limpos
   também iam embora com a resposta descartada.
3. **O proxy podia devolver 500 em todas as rotas do matcher.** `getClaims()`
   *levanta* erro (em vez de devolver) para o que não é erro de autenticação:
   algoritmo desconhecido numa rotação de chave, `exp` ausente, WebCrypto
   indisponível. Isso derrubaria também os links públicos de WhatsApp `/c`, `/i`
   e `/indique`, que não têm nada a ver com login. Agora tem `try/catch`, e o
   erro vai para o log em vez de virar "não logado" silencioso. As quatro
   leituras de token do projeto passaram a sair pela MESMA função
   (`identidade`, em `lib/supabase/server.ts`) — as rotas de `/api` não passam
   pelo proxy, então lá o `try/catch` dela é a única rede.
4. **O conserto do item 1 virou "a equipe toda deslogada" na primeira
   instabilidade do Supabase.** Achado por uma segunda revisão, depois de eu
   dar o item 1 por resolvido. `.single()` devolve `data: null` tanto para
   "esta pessoa não existe" quanto para "não consegui falar com o banco" —
   timeout, pool cheio, 5xx. Eu li os dois como exclusão e chamei `signOut()`.
   E `signOut()` sem argumento é **`scope: 'global'`**: revoga TODAS as sessões
   da pessoa, em todos os aparelhos (conferido em
   `node_modules/@supabase/auth-js/.../GoTrueClient.js:3176`). Dez segundos de
   PostgREST instável = todo mundo que clicasse perdia a sessão no celular e no
   computador. Agora é `maybeSingle()` com o erro conferido à parte: falha de
   leitura barra o acesso e não desloga ninguém, e a exclusão de verdade usa
   `scope: 'local'` — para quem foi excluído dá no mesmo, e se a classificação
   errar de novo o estrago para no navegador.
5. **E o laço do item 1 voltava pelo `indicador`** no dia em que o hook fosse
   ligado. O conserto do item 1 mora no caminho que consulta o banco, e o token
   desviava o indicador desse caminho. Mas o guard da página dele
   (`lib/indicacao/sessao.ts`) **sempre** lê o banco: proxy deixa passar, guard
   manda para o login, proxy manda de volta. A regra que ficou escrita em
   `lib/auth/claims.ts`: **o proxy tem que ler da mesma fonte que o guard da
   página daquela área** — quando discordam, não sai 403, sai laço. Pior: havia
   um teste afirmando o comportamento errado ("indicador dispensa o banco"), ou
   seja o bug estava registrado como se fosse a regra.

**O preço, e ele é real:** o token dura 15 minutos, então trocar o papel de
alguém ou desativar alguém leva até 15 min para refletir na **navegação**. A
**escrita** não usa o token: `requireAdmin` e `requireRole` seguem conferindo no
banco, sempre atuais — quem é rebaixado para de *alterar* na hora, só continua
*vendo* tela por alguns minutos. Eu cheguei a prometer ao César que derrubaria a
sessão na hora; **não dá**: `auth.admin.signOut` exige o token da pessoa, que não
temos, e não há revogação por `user_id` no cliente desta versão. Só `ban_duration`,
que bloqueia renovação e login mas não o token que já está na mão. Então 15
minutos é o teto real, não uma escolha de conforto.

**E a janela é conferida no código, não na lembrança de ter clicado.**
`lerToken` compara `exp - iat` e ignora o perfil do token enquanto ele durar
mais de 900 s. Ou seja: ligar o hook sem encurtar a sessão não é inseguro, é
só inútil — nada fica mais rápido, porque o código continua consultando o banco.
É o passo 3 se conferindo sozinho.

O influenciador é a exceção: ele segue consultando o banco no proxy, porque
`senha_definida_at` não vai para o token — com 15 min de atraso, a tela de
"defina sua senha" reapareceria depois de ele já ter definido.

### O que precisa de você

- ~~**Ligar a checagem de senha vazada no Supabase.**~~ **FEITO em 04/12/2026.**
  Authentication → **Sign In / Providers** → **Email** → **Prevent use of leaked
  passwords**, no mesmo bloco do comprimento mínimo de senha. Link direto:
  `/dashboard/project/uufrrhqrafxybdhkhvln/auth/providers?provider=Email`.
  (Este rodapé dizia "Authentication → Policies" até 04/12/2026 — caminho que eu
  inventei, e que levou o César para Database → Policies, que é RLS de tabela e
  não tem nada a ver.) O Supabase passa a conferir toda senha nova
  contra o HaveIBeenPwned e recusar as que já apareceram em vazamento. Um
  clique, sem deploy, e não quebra senha existente. Está desligado, e o lint de
  segurança do projeto aponta. Comprimento é a regra mais fraca que existe:
  `senha12345678` tem 12 caracteres, passa na regra nova, e está em todas as
  listas de senha vazada do mundo. Quem tem conta interna lê CPF e telefone de
  cliente.
- ~~**Aplicar a migração 042 e ligar o hook do token.**~~ **FEITO em
  04/12/2026**, nesta ordem, com conferência a cada passo:
  1. Authentication → **Sessions** → tempo do access token para **15 minutos**
     (hoje é 1 hora, o padrão). **Este vem primeiro de propósito**: é ele que
     limita o atraso entre desativar alguém e ele parar de ver tela, e é a
     condição para o resto funcionar (o código ignora o perfil de um token mais
     longo que isso);
  2. rodar `db/migrations/042_papel_dentro_do_token.sql` no SQL Editor do
     Supabase (o harness recusou o `apply_migration` daqui — nada foi aplicado,
     conferido: a função `custom_access_token_hook` não existe no banco);
  3. Authentication → **Hooks** → "Customize Access Token (JWT) Claims" →
     escolher `public.custom_access_token_hook`.

  Sem isso o sistema funciona igual, só mais lento: o código vê o token sem os
  campos e consulta o banco. Com isso, a navegação do admin passa de 4 chamadas
  por clique (~880 ms) para nenhuma na maior parte dos cliques, e uma de vez em
  quando, quando a chave pública precisa ser rebuscada.

  **O que foi conferido, e não só clicado** (importa porque o hook roda DENTRO
  da emissão de token: se ele falha, ninguém entra — nem quem iria desligá-lo):

  1. a função devolve `user_role`, `user_active` e `user_name`, e **não**
     sobrescreve a claim `role` do Postgres (`authenticated`) — sobrescrever
     quebraria a RLS de todas as tabelas de uma vez;
  2. ela nunca devolve NULL nos casos degenerados (`{}`, `user_id` nulo);
  3. o papel `supabase_auth_admin` tem as três permissões de que precisa
     (usar o schema, executar a função, ler `admin_profiles` pela policy), e
     `rolbypassrls = false` confirma que a policy é mesmo necessária;
  4. `authenticated` e `anon` **não** executam a função;
  5. no ar, um token real já chega com `user_role` dentro e
     `exp - iat = 900` — ou seja o caminho rápido está ativo de verdade, e não
     só configurado.

  **Para desligar, na ordem inversa:** primeiro DESMARCAR o hook em
  Authentication → Hooks, e só depois derrubar a função. Ao contrário, o
  servidor de Auth chama uma função que não existe e a emissão de token falha —
  ninguém entra, nem renova sessão, inclusive quem iria desmarcar o hook.
- **Variáveis de ambiente do preview.** Settings → Environment Variables, e
  marcar também a caixa **Preview** em `NEXT_PUBLIC_SUPABASE_URL`,
  `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY` e
  `NEXT_PUBLIC_SITE_URL`. Sem isso não existe ambiente de teste separado da
  produção, e toda entrega futura estreia direto no ar.
- **Apagar um índice duplicado.** A 036 criou `coupons_invoice_number_key`
  sem saber que `coupons_invoice_number_unico` já existia e é melhor (exclui
  string vazia também). O harness recusou o `DROP INDEX` sem confirmação, então
  ele ficou no banco. É inofensivo — índice redundante numa tabela pequena —
  mas o certo é rodar:

  ```sql
  drop index if exists public.coupons_invoice_number_key;
  ```

- **Decidir o teto.** Ele nasce desligado por decisão sua (decisão 15 da spec).
  Enquanto estiver desligado, não existe limite de indicações por pessoa, e a
  única conferência antes de premiar é o relatório.

### O que o programa deliberadamente NÃO faz

- Não paga. Não escreve em `coupons.paid`, não cria `settlements`. A
  exportação é o produto final.
- Não manda e-mail. Senha esquecida se resolve por `marketing@foxcycles.com.br`.
- A rota de cupom express (`/api/admin/coupon-express`) **não participa** do
  programa. Se um dia participar, a defesa principal contra o
  vendedor-cúmplice deixa de existir: o cupom precisa nascer pelo link, antes
  de a pessoa chegar na loja.

### Buracos conhecidos

- **A trava "CPF de influenciador não entra no programa" só alcança quem
  preencheu o CPF na ficha.** Em 18/11/2026 isso era 1 influenciador de 19.
  Ela fecha o caminho honesto, não todos. Quem não tem CPF na ficha consegue se
  cadastrar e acumular prêmio de indicação além da comissão de parceria.
- **Cupom de indicação aparece em `previa.excluidos`** com motivo "cupom sem
  parceria", se a lista chegar lá por outro caminho. Hoje não chega: a rota de
  fechar filtra por `influencer_id`, e cupom de indicação tem esse campo nulo.
- **Cliques contam robô que o regex não conhece.** O filtro cobre os
  previewers conhecidos (WhatsApp, Telegram, Facebook, Slack, Discord e
  crawlers genéricos). Um novo infla a métrica de cliques — não o cupom, nem o
  uso, que são o que paga.

### Limpeza do banco — FEITA em 04/12/2026

`coupons_invoice_number_key` (índice duplicado) e
`indicacao_minhas_indicacoes()` (função órfã) foram apagados. Conferido no
banco depois: os dois sumiram, e `coupons_invoice_number_unico` e
`indicacao_minhas_vendas()` continuam no lugar.

Está na migração `039_limpeza_indice_e_funcao_mortos.sql`. O César rodou pelo
SQL Editor porque o harness recusa `DROP` — inclusive via `apply_migration`.
**Para a próxima:** `DROP` em produção não sai daqui, sempre vai precisar dele.
Escreva a migração, mande o SQL pronto e o link do SQL Editor.

### Achados da revisão que ficaram para depois

Revisão independente do branch em 18/11. Os três críticos e os oito importantes
foram corrigidos no mesmo dia; estes sobraram, em ordem de quanto incomodam:

- **O 409 de "CPF já cadastrado" é um toast**, e o link para entrar fica no pé
  da landing. Contra a regra "ação mora junto da informação": a frase e o
  caminho deveriam estar no mesmo lugar.
- **"Cupons recentes" do dashboard não mostra a origem.** Não quebra — só não
  distingue um cupom de indicação de um de parceria.
- **`/admin/indicadores` não tem paginação.** Carrega todos os indicadores e
  todos os cupons de indicação de uma vez.
- **`WIDTHS` do `exportCupons.ts` tem 19 entradas para 21 colunas** desde que
  a origem entrou; as duas últimas saem com largura padrão.
- **O ramo `role !== 'indicador'` de `getIndicadorDaSessao` não tem teste
  próprio.** É a segunda camada que impede um usuário interno de cair na área
  da pessoa; hoje está coberto pelo proxy e pelo layout.
- **`sellers` e `campaigns` são legíveis pelo papel `indicador`** (políticas
  antigas, da era `using(true)`, que a migration 014 não apertou). Sem PII, mas
  um participante do programa consegue enumerar nomes de loja e de vendedor.
- **Não existe caminho de exclusão/portabilidade LGPD para `indicadores`**, que
  agora guarda CPF, telefone, sexo, data de nascimento e IP do aceite. Nem a
  spec nem o plano levantaram isso — é decisão sua, não defeito da entrega.

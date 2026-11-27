-- =====================================================================
-- Pelada Brilhos F.C. — Fase 1 (fundação)
-- Tabelas, regras de segurança (RLS), funções da diretoria e views
-- públicas só com totais. Rodar UMA vez, inteiro, no SQL Editor.
-- Depois rodar supabase/privado/seed_privado.sql (fora do repositório).
-- =====================================================================
begin;

create extension if not exists btree_gist with schema extensions;

-- ---------------------------------------------------------------------
-- Tipos
-- ---------------------------------------------------------------------
create type public.papel            as enum ('pendente', 'peladeiro', 'diretoria');
create type public.status_membro    as enum ('mensalista', 'manutencao', 'goleiro', 'saiu');
create type public.tipo_rodada      as enum ('regular', 'avulsa');
create type public.estado_rodada    as enum ('agendada', 'em_andamento', 'confirmada', 'cancelada');
create type public.lado             as enum ('A', 'B');
create type public.funcao           as enum ('linha', 'goleiro');
create type public.tipo_cobranca    as enum ('mensalidade', 'manutencao', 'avulsa', 'convidado', 'multa', 'outro');
create type public.situacao_cobranca as enum ('aberta', 'paga', 'cancelada');
create type public.julgamento_multa as enum ('em_analise', 'confirmada', 'perdoada');
create type public.situacao_pagamento as enum ('em_analise', 'aprovado', 'recusado');
create type public.origem_pagamento as enum ('site', 'diretoria', 'importacao');
create type public.categoria_despesa as enum ('campo', 'arbitro', 'bola', 'gelo_agua', 'cerveja', 'uniforme', 'reparo');
create type public.categoria_entrada as enum ('patrocinio', 'venda_uniforme', 'outro');
create type public.situacao_suspensao as enum ('em_julgamento', 'decidida');

-- ---------------------------------------------------------------------
-- Pessoas e acesso
-- ---------------------------------------------------------------------
create table public.jogadores (
  id             bigint generated always as identity primary key,
  nome_exibicao  text not null check (length(trim(nome_exibicao)) > 0),  -- nome da camisa
  numero_camisa  smallint check (numero_camisa between 0 and 999),
  apelido        text,                                                  -- apelido da pelada
  observacao     text,
  criado_em      timestamptz not null default now()
);
create unique index jogadores_nome_un on public.jogadores (lower(nome_exibicao));

-- Nomes alternativos usados nas planilhas (para casar na importação)
create table public.jogador_apelidos (
  id          bigint generated always as identity primary key,
  jogador_id  bigint not null references public.jogadores on delete cascade,
  apelido     text not null
);
create unique index jogador_apelidos_un on public.jogador_apelidos (lower(apelido));
create index on public.jogador_apelidos (jogador_id);

-- Histórico de status. Sem período = convidado naquela data.
create table public.jogador_status (
  id          bigint generated always as identity primary key,
  jogador_id  bigint not null references public.jogadores on delete cascade,
  status      public.status_membro not null,
  inicio      date not null,
  fim         date,
  observacao  text,
  criado_em   timestamptz not null default now(),
  constraint jogador_status_datas check (fim is null or fim >= inicio),
  constraint jogador_status_sem_sobreposicao
    exclude using gist (jogador_id with =, daterange(inicio, fim, '[]') with &&)
);

create table public.perfis (
  user_id      uuid primary key references auth.users on delete cascade,
  email        text not null,
  nome         text,
  papel        public.papel not null default 'pendente',
  jogador_id   bigint unique references public.jogadores on delete set null,
  criado_em    timestamptz not null default now(),
  aprovado_por uuid references auth.users on delete set null,
  aprovado_em  timestamptz
);

-- Preenchida pelo seed privado; quem se cadastrar com esses e-mails já nasce diretoria.
create table public.emails_diretoria_inicial (
  email text primary key check (email = lower(email))
);

-- ---------------------------------------------------------------------
-- Temporada, uniformes, rodadas e súmulas
-- ---------------------------------------------------------------------
create table public.temporadas (
  ano              smallint primary key,
  primeira_rodada  date not null,
  intervalo_dias   smallint not null default 14,   -- só para o calendário; a data real fica na rodada
  total_rodadas    smallint,
  pontos_presenca  smallint not null default 1,
  pontos_vitoria   smallint not null default 3,    -- bônus além da presença
  pontos_empate    smallint not null default 1,    -- bônus além da presença
  pontos_derrota   smallint not null default 0,
  eh_teste         boolean not null default false
);

create table public.uniformes (
  codigo       text primary key,
  nome         text not null,
  cor_real     text not null check (cor_real ~ '^#[0-9A-Fa-f]{6}$'),
  cor_grafico  text check (cor_grafico ~ '^#[0-9A-Fa-f]{6}$'),  -- validada para gráficos (dataviz)
  cor_texto    text not null default '#FFFFFF'
);

create table public.rodadas (
  id             bigint generated always as identity primary key,
  temporada      smallint not null references public.temporadas,
  numero         smallint not null check (numero > 0),
  tipo           public.tipo_rodada not null default 'regular',
  data           date not null,
  estado         public.estado_rodada not null default 'agendada',
  uniforme_a     text references public.uniformes,
  uniforme_b     text references public.uniformes,
  placar_a       smallint check (placar_a >= 0),
  placar_b       smallint check (placar_b >= 0),
  gols_contra_a  smallint not null default 0 check (gols_contra_a >= 0),  -- gols contra que contaram PARA o lado A
  gols_contra_b  smallint not null default 0 check (gols_contra_b >= 0),
  observacao     text,
  confirmada_por uuid references auth.users on delete set null,
  confirmada_em  timestamptz,
  unique (temporada, tipo, numero)
);
create index on public.rodadas (data);

create table public.participacoes (
  id            bigint generated always as identity primary key,
  rodada_id     bigint not null references public.rodadas on delete cascade,
  jogador_id    bigint not null references public.jogadores,
  lado          public.lado,                       -- vazio = bloco PRESENÇA (ganha só o ponto de presença)
  so_presenca   boolean generated always as (lado is null) stored,
  funcao        public.funcao not null default 'linha',
  capitao       boolean not null default false,
  gols          smallint not null default 0 check (gols >= 0),
  amarelos      smallint not null default 0 check (amarelos >= 0),
  vermelhos     smallint not null default 0 check (vermelhos >= 0),
  convidado_de  bigint references public.jogadores,   -- convidado: quem trouxe
  constraint participacoes_un unique nulls not distinct (rodada_id, jogador_id, lado),
  constraint participacoes_presenca_simples check (
    lado is not null or (funcao = 'linha' and not capitao and gols = 0 and amarelos = 0 and vermelhos = 0))
);
create index on public.participacoes (jogador_id);

create table public.suspensoes (
  id               bigint generated always as identity primary key,
  jogador_id       bigint not null references public.jogadores,
  rodada_origem_id bigint references public.rodadas on delete set null,
  jogos            smallint not null default 1 check (jogos >= 0),
  situacao         public.situacao_suspensao not null default 'em_julgamento',
  observacao       text,
  criado_em        timestamptz not null default now(),
  decidido_por     uuid references auth.users on delete set null,
  decidido_em      timestamptz
);
create index on public.suspensoes (jogador_id);

-- ---------------------------------------------------------------------
-- Financeiro
-- ---------------------------------------------------------------------
create table public.cobrancas (
  id            bigint generated always as identity primary key,
  jogador_id    bigint not null references public.jogadores,  -- quem deve (convidado: quem convidou)
  tipo          public.tipo_cobranca not null,
  competencia   date check (extract(day from competencia) = 1),  -- mês de referência (dia 1)
  rodada_id     bigint references public.rodadas on delete set null,
  convidado_id  bigint references public.jogadores,
  descricao     text,
  valor         numeric(10,2) not null check (valor > 0),
  vencimento    timestamptz,
  situacao      public.situacao_cobranca not null default 'aberta',
  julgamento    public.julgamento_multa,
  criado_em     timestamptz not null default now(),
  constraint cobrancas_julgamento_so_multa check (julgamento is null or tipo = 'multa')
);
create unique index cobrancas_mensal_un on public.cobrancas (jogador_id, competencia)
  where tipo in ('mensalidade', 'manutencao') and situacao <> 'cancelada';
create index on public.cobrancas (jogador_id);

create table public.pagamentos (
  id             bigint generated always as identity primary key,
  jogador_id     bigint not null references public.jogadores,   -- conta de quem pagou
  enviado_por    uuid references auth.users on delete set null,
  arquivo        text,                                          -- caminho no bucket "comprovantes"
  valor_total    numeric(10,2) not null check (valor_total > 0),
  data_pagamento date not null,
  situacao       public.situacao_pagamento not null default 'em_analise',
  motivo_recusa  text,
  analisado_por  uuid references auth.users on delete set null,
  analisado_em   timestamptz,
  origem         public.origem_pagamento not null default 'site',
  observacao     text,
  criado_em      timestamptz not null default now(),
  constraint pagamentos_recusa_com_motivo check (situacao <> 'recusado' or length(trim(coalesce(motivo_recusa, ''))) > 0)
);
create index on public.pagamentos (jogador_id);

-- Um pagamento cobre várias pessoas e vários meses
create table public.pagamento_itens (
  id            bigint generated always as identity primary key,
  pagamento_id  bigint not null references public.pagamentos on delete cascade,
  cobranca_id   bigint not null references public.cobrancas,
  valor         numeric(10,2) not null check (valor > 0)
);
create index on public.pagamento_itens (pagamento_id);
create index on public.pagamento_itens (cobranca_id);

-- Extrato de créditos: positivo = sobra de pagamento; negativo = crédito usado numa cobrança
create table public.creditos (
  id            bigint generated always as identity primary key,
  jogador_id    bigint not null references public.jogadores,
  valor         numeric(10,2) not null check (valor <> 0),
  pagamento_id  bigint references public.pagamentos on delete cascade,
  cobranca_id   bigint references public.cobrancas,
  observacao    text,
  criado_em     timestamptz not null default now()
);
create index on public.creditos (jogador_id);

create table public.despesas (
  id           bigint generated always as identity primary key,
  data         date not null,
  categoria    public.categoria_despesa not null,
  descricao    text,
  valor        numeric(10,2) not null check (valor > 0),
  comprovante  text,
  lancado_por  uuid references auth.users on delete set null,
  criado_em    timestamptz not null default now()
);

create table public.entradas_avulsas (
  id           bigint generated always as identity primary key,
  data         date not null,
  categoria    public.categoria_entrada not null,
  descricao    text,
  valor        numeric(10,2) not null check (valor > 0),
  lancado_por  uuid references auth.users on delete set null,
  criado_em    timestamptz not null default now()
);

create table public.config (
  chave         text primary key,
  valor         jsonb not null,
  descricao     text,
  atualizado_em timestamptz not null default now()
);

-- ---------------------------------------------------------------------
-- Histórico de alterações (quem alterou e quando)
-- ---------------------------------------------------------------------
create table public.historico_alteracoes (
  id          bigint generated always as identity primary key,
  tabela      text not null,
  registro_id text,
  operacao    text not null,
  antes       jsonb,
  depois      jsonb,
  por         uuid,
  em          timestamptz not null default now()
);
create index on public.historico_alteracoes (tabela, registro_id);

create function public.registrar_alteracao() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.historico_alteracoes (tabela, registro_id, operacao, antes, depois, por)
  values (
    tg_table_name,
    coalesce(to_jsonb(new) ->> 'id', to_jsonb(old) ->> 'id', to_jsonb(new) ->> 'user_id', to_jsonb(old) ->> 'user_id'),
    tg_op,
    case when tg_op <> 'INSERT' then to_jsonb(old) end,
    case when tg_op <> 'DELETE' then to_jsonb(new) end,
    auth.uid()
  );
  return null;
end $$;

do $$
declare t text;
begin
  foreach t in array array['rodadas','participacoes','suspensoes','jogador_status','perfis',
                           'cobrancas','pagamentos','pagamento_itens','creditos',
                           'despesas','entradas_avulsas','config']
  loop
    execute format('create trigger historico after insert or update or delete on public.%I
                    for each row execute function public.registrar_alteracao()', t);
  end loop;
end $$;

-- ---------------------------------------------------------------------
-- Funções de apoio às regras de segurança
-- ---------------------------------------------------------------------
create function public.eh_diretoria() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.perfis where user_id = auth.uid() and papel = 'diretoria')
$$;

-- Jogador vinculado à conta logada (só se a conta já foi aprovada)
create function public.meu_jogador_id() returns bigint
language sql stable security definer set search_path = '' as $$
  select jogador_id from public.perfis where user_id = auth.uid() and papel in ('peladeiro', 'diretoria')
$$;

-- Categoria pública numa data: manutenção aparece como mensalista (não expõe quem está machucado)
create function public.categoria_em(p_jogador bigint, p_data date) returns text
language sql stable security definer set search_path = '' as $$
  select coalesce(
    (select case s.status when 'manutencao' then 'mensalista' else s.status::text end
       from public.jogador_status s
      where s.jogador_id = p_jogador and s.inicio <= p_data and (s.fim is null or s.fim >= p_data)
      limit 1),
    'convidado')
$$;

-- ---------------------------------------------------------------------
-- Conferência da súmula (o que a planilha não pegava)
-- ---------------------------------------------------------------------
create function public.validar_participacao() returns trigger
language plpgsql set search_path = '' as $$
declare
  v_nome text;
begin
  select nome_exibicao into v_nome from public.jogadores where id = new.jogador_id;

  -- Só goleiro pode aparecer nos dois lados (troca de gol). Jogador de linha aparece uma vez.
  if exists (
    select 1 from public.participacoes p
     where p.rodada_id = new.rodada_id and p.jogador_id = new.jogador_id and p.id <> coalesce(new.id, -1)
       and not (p.funcao = 'goleiro' and new.funcao = 'goleiro')
  ) then
    raise exception '% já está nesta súmula.', v_nome;
  end if;

  if new.lado is not null then
    if new.funcao = 'linha' and (
      select count(*) from public.participacoes p
       where p.rodada_id = new.rodada_id and p.lado = new.lado and p.funcao = 'linha' and p.id <> coalesce(new.id, -1)
    ) >= 15 then
      raise exception 'O time % já tem 15 jogadores de linha.', new.lado;
    end if;

    if new.funcao = 'goleiro' and exists (
      select 1 from public.participacoes p
       where p.rodada_id = new.rodada_id and p.lado = new.lado and p.funcao = 'goleiro' and p.id <> coalesce(new.id, -1)
    ) then
      raise exception 'O time % já tem goleiro.', new.lado;
    end if;

    if new.capitao and exists (
      select 1 from public.participacoes p
       where p.rodada_id = new.rodada_id and p.lado = new.lado and p.capitao and p.id <> coalesce(new.id, -1)
    ) then
      raise exception 'O time % já tem capitão.', new.lado;
    end if;
  end if;

  return new;
end $$;

create trigger validar before insert or update on public.participacoes
  for each row execute function public.validar_participacao();

-- Confirma a rodada: confere gols × placar e abre suspensão para cartão vermelho
create function public.confirmar_rodada(p_rodada bigint) returns void
language plpgsql security definer set search_path = '' as $$
declare
  r public.rodadas%rowtype;
  v_gols_a int;
  v_gols_b int;
begin
  if not public.eh_diretoria() then
    raise exception 'Só a diretoria confirma rodadas.' using errcode = '42501';
  end if;

  select * into r from public.rodadas where id = p_rodada for update;
  if not found then raise exception 'Rodada não encontrada.'; end if;
  if r.placar_a is null or r.placar_b is null then raise exception 'Falta o placar.'; end if;

  select coalesce(sum(gols) filter (where lado = 'A'), 0), coalesce(sum(gols) filter (where lado = 'B'), 0)
    into v_gols_a, v_gols_b
    from public.participacoes where rodada_id = p_rodada;

  if v_gols_a + r.gols_contra_a <> r.placar_a or v_gols_b + r.gols_contra_b <> r.placar_b then
    raise exception 'Gols não batem com o placar: time A % (placar %), time B % (placar %).',
      v_gols_a + r.gols_contra_a, r.placar_a, v_gols_b + r.gols_contra_b, r.placar_b;
  end if;

  update public.rodadas
     set estado = 'confirmada', confirmada_por = auth.uid(), confirmada_em = now()
   where id = p_rodada;

  insert into public.suspensoes (jogador_id, rodada_origem_id, jogos, situacao)
  select p.jogador_id, p_rodada, 1, 'em_julgamento'
    from public.participacoes p
   where p.rodada_id = p_rodada and p.vermelhos > 0
     and not exists (select 1 from public.suspensoes s where s.rodada_origem_id = p_rodada and s.jogador_id = p.jogador_id);
end $$;

-- ---------------------------------------------------------------------
-- Contas: criação automática do perfil e ações da diretoria
-- ---------------------------------------------------------------------
create function public.criar_perfil() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_diretoria boolean;
begin
  v_diretoria := exists (select 1 from public.emails_diretoria_inicial d where d.email = lower(new.email));
  insert into public.perfis (user_id, email, nome, papel, aprovado_em)
  values (
    new.id,
    lower(coalesce(new.email, '')),
    coalesce(new.raw_user_meta_data ->> 'full_name', new.raw_user_meta_data ->> 'name'),
    case when v_diretoria then 'diretoria'::public.papel else 'pendente'::public.papel end,
    case when v_diretoria then now() end
  )
  on conflict (user_id) do nothing;
  return new;
end $$;

create trigger ao_criar_usuario after insert on auth.users
  for each row execute function public.criar_perfil();

create function public.aprovar_conta(p_user uuid, p_jogador bigint default null) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.eh_diretoria() then
    raise exception 'Só a diretoria aprova contas.' using errcode = '42501';
  end if;
  update public.perfis
     set papel       = case when papel = 'pendente' then 'peladeiro'::public.papel else papel end,
         jogador_id  = coalesce(p_jogador, jogador_id),
         aprovado_por = auth.uid(),
         aprovado_em  = now()
   where user_id = p_user;
  if not found then raise exception 'Conta não encontrada.'; end if;
end $$;

create function public.vincular_jogador(p_user uuid, p_jogador bigint) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.eh_diretoria() then
    raise exception 'Só a diretoria vincula contas.' using errcode = '42501';
  end if;
  update public.perfis set jogador_id = p_jogador where user_id = p_user;  -- p_jogador vazio desvincula
  if not found then raise exception 'Conta não encontrada.'; end if;
end $$;

create function public.definir_papel(p_user uuid, p_papel public.papel) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_atual public.papel;
begin
  if not public.eh_diretoria() then
    raise exception 'Só a diretoria muda papéis.' using errcode = '42501';
  end if;
  select papel into v_atual from public.perfis where user_id = p_user for update;
  if not found then raise exception 'Conta não encontrada.'; end if;

  if v_atual = 'diretoria' and p_papel <> 'diretoria'
     and (select count(*) from public.perfis where papel = 'diretoria') <= 1 then
    raise exception 'Precisa sobrar pelo menos uma pessoa na diretoria.';
  end if;

  update public.perfis
     set papel = p_papel,
         aprovado_por = case when v_atual = 'pendente' then auth.uid() else aprovado_por end,
         aprovado_em  = case when v_atual = 'pendente' then now() else aprovado_em end
   where user_id = p_user;
end $$;

revoke execute on function public.confirmar_rodada(bigint), public.aprovar_conta(uuid, bigint),
  public.vincular_jogador(uuid, bigint), public.definir_papel(uuid, public.papel)
  from public, anon;
grant execute on function public.confirmar_rodada(bigint), public.aprovar_conta(uuid, bigint),
  public.vincular_jogador(uuid, bigint), public.definir_papel(uuid, public.papel)
  to authenticated;
revoke execute on function public.criar_perfil(), public.registrar_alteracao() from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- Regras de segurança (RLS)
-- ---------------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array['jogadores','jogador_apelidos','jogador_status','perfis','emails_diretoria_inicial',
                           'temporadas','uniformes','rodadas','participacoes','suspensoes',
                           'cobrancas','pagamentos','pagamento_itens','creditos','despesas',
                           'entradas_avulsas','config','historico_alteracoes']
  loop
    execute format('alter table public.%I enable row level security', t);
  end loop;

  -- Leitura pública (sem login)
  foreach t in array array['jogadores','temporadas','uniformes','rodadas','participacoes','suspensoes','config']
  loop
    execute format('create policy leitura_publica on public.%I for select to anon, authenticated using (true)', t);
  end loop;

  -- Diretoria grava (e lê) tudo nas tabelas de dados. Perfis só mudam pelas funções acima.
  foreach t in array array['jogadores','jogador_apelidos','jogador_status','temporadas','uniformes',
                           'rodadas','participacoes','suspensoes','cobrancas','pagamentos',
                           'pagamento_itens','creditos','despesas','entradas_avulsas','config']
  loop
    execute format('create policy diretoria_tudo on public.%I for all to authenticated
                    using (public.eh_diretoria()) with check (public.eh_diretoria())', t);
  end loop;
end $$;

create policy diretoria_le on public.perfis for select to authenticated using (public.eh_diretoria());
create policy diretoria_le on public.historico_alteracoes for select to authenticated using (public.eh_diretoria());
-- emails_diretoria_inicial: nenhuma política = ninguém lê pelo site.

-- Cada um vê só o que é seu
create policy proprio on public.perfis for select to authenticated
  using (user_id = (select auth.uid()));
create policy proprio on public.jogador_status for select to authenticated
  using (jogador_id = public.meu_jogador_id());
create policy proprio on public.cobrancas for select to authenticated
  using (jogador_id = public.meu_jogador_id());
create policy proprio on public.pagamentos for select to authenticated
  using (jogador_id = public.meu_jogador_id() or enviado_por = (select auth.uid()));
create policy proprio on public.pagamento_itens for select to authenticated
  using (exists (select 1 from public.pagamentos p
                  where p.id = pagamento_id
                    and (p.jogador_id = public.meu_jogador_id() or p.enviado_por = (select auth.uid()))));
create policy proprio on public.creditos for select to authenticated
  using (jogador_id = public.meu_jogador_id());

-- ---------------------------------------------------------------------
-- Views
-- ---------------------------------------------------------------------
-- Pontos por jogador por rodada confirmada (respeita RLS de quem consulta; súmulas são públicas)
create view public.v_pontos_rodada with (security_invoker = true) as
with p as (
  select r.temporada, r.id as rodada_id, r.numero, r.tipo, r.data, pa.jogador_id, pa.funcao, pa.lado,
         pa.gols, pa.amarelos, pa.vermelhos,
         case
           when pa.lado is null then null
           when r.placar_a = r.placar_b then 'E'
           when (pa.lado = 'A') = (r.placar_a > r.placar_b) then 'V'
           else 'D'
         end as resultado
    from public.rodadas r
    join public.participacoes pa on pa.rodada_id = r.id
   where r.estado = 'confirmada'
)
select p.temporada, p.rodada_id, p.numero, p.tipo, p.data, p.jogador_id,
       bool_or(p.funcao = 'goleiro') as goleiro,
       bool_and(p.lado is null)      as so_presenca,
       sum(p.gols)::int              as gols,
       sum(p.amarelos)::int          as amarelos,
       sum(p.vermelhos)::int         as vermelhos,
       max(p.resultado)              as resultado,
       (t.pontos_presenca + coalesce(max(case p.resultado
           when 'V' then t.pontos_vitoria
           when 'E' then t.pontos_empate
           when 'D' then t.pontos_derrota end), 0))::int as pontos,
       public.categoria_em(p.jogador_id, p.data) as categoria
  from p
  join public.temporadas t on t.ano = p.temporada
 group by p.temporada, p.rodada_id, p.numero, p.tipo, p.data, p.jogador_id,
          t.pontos_presenca, t.pontos_vitoria, t.pontos_empate, t.pontos_derrota;

-- As views abaixo rodam com os direitos do dono (sem RLS) de propósito:
-- expõem só nomes/categorias públicas e totais, nunca a situação individual.
create view public.v_jogadores_publico as
select j.id, j.nome_exibicao, j.numero_camisa, j.apelido,
       public.categoria_em(j.id, current_date) as categoria_atual
  from public.jogadores j;

create view public.v_cobrancas_saldo with (security_invoker = true) as
select c.*,
       coalesce((select sum(i.valor) from public.pagamento_itens i
                   join public.pagamentos pg on pg.id = i.pagamento_id
                  where i.cobranca_id = c.id and pg.situacao = 'aprovado'), 0)
     + coalesce((select -sum(cr.valor) from public.creditos cr
                  where cr.cobranca_id = c.id and cr.valor < 0), 0) as pago
  from public.cobrancas c;

create view public.v_caixa_publico as
with e as (
  select coalesce((select sum(valor_total) from public.pagamentos where situacao = 'aprovado'), 0)
       + coalesce((select sum(valor) from public.entradas_avulsas), 0) as entradas,
         coalesce((select sum(valor) from public.despesas), 0) as saidas
)
select entradas, saidas, entradas - saidas as saldo from e;

create view public.v_a_receber_publico as
select c.tipo,
       sum(c.valor - coalesce(i.pago, 0) - coalesce(cr.usado, 0))::numeric(10,2) as valor,
       count(distinct c.jogador_id) as pessoas
  from public.cobrancas c
  left join lateral (select sum(pi.valor) as pago from public.pagamento_itens pi
                       join public.pagamentos pg on pg.id = pi.pagamento_id
                      where pi.cobranca_id = c.id and pg.situacao = 'aprovado') i on true
  left join lateral (select -sum(x.valor) as usado from public.creditos x
                      where x.cobranca_id = c.id and x.valor < 0) cr on true
 where c.situacao = 'aberta'
   and (c.vencimento is null or c.vencimento < now())
   and (c.tipo <> 'multa' or c.julgamento = 'confirmada')
   and c.valor - coalesce(i.pago, 0) - coalesce(cr.usado, 0) > 0
 group by c.tipo;

create view public.v_movimento_mensal_publico as
select mes, tipo, categoria, sum(valor)::numeric(10,2) as valor from (
  select date_trunc('month', data_pagamento)::date as mes, 'entrada' as tipo, 'pagamentos' as categoria, valor_total as valor
    from public.pagamentos where situacao = 'aprovado'
  union all
  select date_trunc('month', data)::date, 'entrada', categoria::text, valor from public.entradas_avulsas
  union all
  select date_trunc('month', data)::date, 'saida', categoria::text, valor from public.despesas
) m
group by mes, tipo, categoria;

grant select on public.v_pontos_rodada, public.v_jogadores_publico, public.v_caixa_publico,
  public.v_a_receber_publico, public.v_movimento_mensal_publico to anon, authenticated;
grant select on public.v_cobrancas_saldo to authenticated;
revoke select on public.v_cobrancas_saldo from anon;

-- ---------------------------------------------------------------------
-- Comprovantes (armazenamento privado)
-- ---------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('comprovantes', 'comprovantes', false, 5242880,
        array['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'application/pdf'])
on conflict (id) do nothing;

-- Quem tem conta aprovada envia para a própria pasta: comprovantes/<user_id>/arquivo
create policy comprovantes_envio on storage.objects for insert to authenticated
  with check (bucket_id = 'comprovantes'
              and (storage.foldername(name))[1] = (select auth.uid())::text
              and public.meu_jogador_id() is not null);
-- Só a diretoria abre e apaga
create policy comprovantes_diretoria_le on storage.objects for select to authenticated
  using (bucket_id = 'comprovantes' and public.eh_diretoria());
create policy comprovantes_diretoria_apaga on storage.objects for delete to authenticated
  using (bucket_id = 'comprovantes' and public.eh_diretoria());

-- ---------------------------------------------------------------------
-- Dados iniciais (sem dados pessoais)
-- ---------------------------------------------------------------------
insert into public.temporadas (ano, primeira_rodada, intervalo_dias, total_rodadas,
                               pontos_presenca, pontos_vitoria, pontos_empate, pontos_derrota, eh_teste)
values (2026, '2026-01-17', 14, 26, 1, 3, 1, 0, true);

-- cor_grafico do amarelo/preto será validada na fase 3 (validador dataviz)
insert into public.uniformes (codigo, nome, cor_real, cor_grafico, cor_texto) values
  ('bordo',   'Bordô',   '#7A1F2B', '#B3263A', '#FFFFFF'),
  ('marinho', 'Marinho', '#1B2A5A', '#2B4C9A', '#FFFFFF'),
  ('amarelo', 'Amarelo', '#F2C200', null,      '#000000'),
  ('preto',   'Preto',   '#000000', null,      '#FFFFFF');

insert into public.config (chave, valor, descricao) values
  ('valor_mensalidade',     '50',  'R$ por mês'),
  ('valor_manutencao',      '25',  'R$ por mês (machucado)'),
  ('valor_avulsa',          '15',  'R$ por jogo avulso'),
  ('valor_convidado',       '15',  'R$ por convidado por jogo'),
  ('valor_multa_ausencia',  '15',  'R$ por ausência após pôr o nome'),
  ('dia_vencimento',        '10',  'dia do mês'),
  ('vagas_linha',           '20',  'vagas de linha na lista'),
  ('vagas_reserva',         '5',   'vagas de reserva'),
  ('vagas_goleiro',         '2',   'vagas de goleiro'),
  ('limite_linha_por_time', '15',  'jogadores de linha por time na súmula');

commit;

-- =====================================================================
-- Fase 5 — lista de presença: calendário, vagas e reserva (mensalista na
-- frente do convidado), goleiros, convidados, desistência, presença,
-- multas em análise, cobrança de convidado/avulsa e suspensões.
-- Horários sempre no fuso de Brasília.
-- =====================================================================
begin;

-- Janelas da lista em cada rodada
alter table public.rodadas
  add column lista_abre       timestamptz,
  add column convidados_abre  timestamptz,
  add column desistencia_ate  timestamptz,
  add column lista_fecha      timestamptz,
  add column cobrar_em        timestamptz,
  add column cobranca_feita   boolean not null default false;

create function public.hora_sp(p_dia date, p_hora time) returns timestamptz
language sql stable set search_path = '' as $$
  select (p_dia + p_hora) at time zone 'America/Sao_Paulo'
$$;

-- Segunda abre; sexta entram convidados; sexta 18:30 é o limite para sair sem multa;
-- sábado 8h fecha; sábado 12h vira cobrança. Avulsa: a lista abre na hora.
create function public.definir_janelas() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.lista_abre is null then
    new.lista_abre := case when new.tipo = 'avulsa' then now()
                           else public.hora_sp(new.data - 5, time '00:00') end;
  end if;
  new.convidados_abre := coalesce(new.convidados_abre, greatest(new.lista_abre, public.hora_sp(new.data - 1, time '00:00')));
  new.desistencia_ate := coalesce(new.desistencia_ate, public.hora_sp(new.data - 1, time '18:30'));
  new.lista_fecha     := coalesce(new.lista_fecha,     public.hora_sp(new.data, time '08:00'));
  new.cobrar_em       := coalesce(new.cobrar_em,       public.hora_sp(new.data, time '12:00'));
  return new;
end $$;
create trigger janelas before insert on public.rodadas for each row execute function public.definir_janelas();

-- ---------------------------------------------------------------------
-- Inscrições e avisos
-- ---------------------------------------------------------------------
create type public.papel_lista        as enum ('linha', 'goleiro');
create type public.situacao_inscricao as enum ('ativa', 'desistiu', 'removida');
create type public.posicao_lista      as enum ('vaga', 'reserva', 'fora');
create type public.presenca           as enum ('ok', 'ausente');

create table public.inscricoes (
  id            bigint generated always as identity primary key,
  rodada_id     bigint not null references public.rodadas on delete cascade,
  jogador_id    bigint not null references public.jogadores,
  papel         public.papel_lista not null default 'linha',
  convidado_de  bigint references public.jogadores,
  situacao      public.situacao_inscricao not null default 'ativa',
  posicao       public.posicao_lista,
  ordem         int,
  presenca      public.presenca,
  criado_em     timestamptz not null default now(),
  criado_por    uuid default auth.uid(),
  saiu_em       timestamptz
);
create unique index inscricoes_ativa_un on public.inscricoes (rodada_id, jogador_id) where situacao = 'ativa';
create index on public.inscricoes (rodada_id);

create table public.avisos (
  id          bigint generated always as identity primary key,
  jogador_id  bigint not null references public.jogadores on delete cascade,
  texto       text not null,
  criado_em   timestamptz not null default now(),
  lido        boolean not null default false
);
create index on public.avisos (jogador_id, lido);

alter table public.inscricoes enable row level security;
alter table public.avisos enable row level security;
create policy diretoria_tudo on public.inscricoes for all to authenticated using (public.eh_diretoria()) with check (public.eh_diretoria());
create policy diretoria_tudo on public.avisos for all to authenticated using (public.eh_diretoria()) with check (public.eh_diretoria());
create policy proprio on public.inscricoes for select to authenticated
  using (jogador_id = public.meu_jogador_id() or convidado_de = public.meu_jogador_id());
create policy proprio on public.avisos for select to authenticated using (jogador_id = public.meu_jogador_id());

create trigger historico after insert or update or delete on public.inscricoes
  for each row execute function public.registrar_alteracao();

-- Lista pública: só nomes e posição (sem presença, multa ou dívida)
create view public.v_lista_publica as
select i.id, i.rodada_id, i.papel, i.posicao, i.ordem, (i.convidado_de is not null) as convidado,
       case when i.convidado_de is not null and position('(' in j.nome_exibicao) = 0
            then j.nome_exibicao || ' (' || coalesce(h.apelido, h.nome_exibicao) || ')'
            else j.nome_exibicao end as nome
  from public.inscricoes i
  join public.jogadores j on j.id = i.jogador_id
  left join public.jogadores h on h.id = i.convidado_de
 where i.situacao = 'ativa';
grant select on public.v_lista_publica to anon, authenticated;

-- ---------------------------------------------------------------------
-- Regras
-- ---------------------------------------------------------------------
-- Suspenso: a suspensão cobre as próximas N rodadas depois da rodada do cartão
create function public.suspenso_em(p_jogador bigint, p_data date) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.suspensoes s join public.rodadas o on o.id = s.rodada_origem_id
     where s.jogador_id = p_jogador and o.data < p_data
       and s.jogos > (select count(*) from public.rodadas x
                       where x.data > o.data and x.data < p_data and x.estado <> 'cancelada'))
$$;

create function public.nome_lista(p_inscricao bigint) returns text
language sql stable security definer set search_path = '' as $$
  select nome from public.v_lista_publica where id = p_inscricao
$$;

-- Recalcula vagas/reserva; mensalista sempre na frente do convidado
create function public.recalcular_lista(p_rodada bigint) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_vagas int := public.config_num('vagas_linha');
  v_res   int := public.config_num('vagas_reserva');
  v_data  text := (select to_char(data, 'DD/MM') from public.rodadas where id = p_rodada);
  i int := 0; r record; nova public.posicao_lista; v_nome text;
begin
  for r in select * from public.inscricoes
            where rodada_id = p_rodada and situacao = 'ativa' and papel = 'linha'
            order by (convidado_de is not null), criado_em, id
  loop
    i := i + 1;
    nova := case when i <= v_vagas then 'vaga' when i <= v_vagas + v_res then 'reserva' else 'fora' end;
    v_nome := public.nome_lista(r.id);
    if nova = 'fora' then
      update public.inscricoes set situacao = 'removida', posicao = 'fora', ordem = null, saiu_em = now() where id = r.id;
      insert into public.avisos (jogador_id, texto)
      values (coalesce(r.convidado_de, r.jogador_id), v_nome || ' saiu da lista de ' || v_data || ': lista e reserva cheias de mensalistas.');
      i := i - 1;
      continue;
    end if;
    if r.posicao is not null and r.posicao <> nova then
      insert into public.avisos (jogador_id, texto)
      values (coalesce(r.convidado_de, r.jogador_id),
              case when nova = 'vaga' then v_nome || ' entrou na lista de ' || v_data || '.'
                   else v_nome || ' foi para a reserva de ' || v_data || '.' end);
    end if;
    update public.inscricoes set posicao = nova, ordem = i where id = r.id;
  end loop;
  update public.inscricoes set posicao = 'vaga', ordem = null
   where rodada_id = p_rodada and situacao = 'ativa' and papel = 'goleiro';
end $$;

-- Inscrição com todas as conferências (usada pelas funções públicas abaixo)
create function public._inscrever(p_rodada bigint, p_jogador bigint, p_papel public.papel_lista,
                                  p_convidado_de bigint, p_pela_diretoria boolean) returns bigint
language plpgsql security definer set search_path = '' as $$
declare
  ro public.rodadas%rowtype; v_id bigint; v_total int; v_conv int;
  v_lim int := public.config_num('vagas_linha') + public.config_num('vagas_reserva');
begin
  select * into ro from public.rodadas where id = p_rodada;
  if not found or ro.estado <> 'agendada' then raise exception 'Essa lista não está aberta.'; end if;
  if not p_pela_diretoria then
    if now() < ro.lista_abre then raise exception 'A lista abre em %.', to_char(ro.lista_abre at time zone 'America/Sao_Paulo', 'DD/MM "às" HH24:MI'); end if;
    if now() >= ro.lista_fecha then raise exception 'A lista já fechou.'; end if;
    if p_convidado_de is not null and p_papel = 'linha' and now() < ro.convidados_abre then
      raise exception 'Convidados entram a partir de %.', to_char(ro.convidados_abre at time zone 'America/Sao_Paulo', 'DD/MM "às" HH24:MI');
    end if;
  end if;
  if public.suspenso_em(p_jogador, ro.data) then
    raise exception 'Jogador suspenso nesta rodada.';
  end if;
  if exists (select 1 from public.inscricoes where rodada_id = p_rodada and jogador_id = p_jogador and situacao = 'ativa') then
    raise exception 'Esse nome já está na lista.';
  end if;

  if p_papel = 'goleiro' then
    if (select count(*) from public.inscricoes where rodada_id = p_rodada and situacao = 'ativa' and papel = 'goleiro')
       >= public.config_num('vagas_goleiro') then
      raise exception 'Os goleiros já estão completos.';
    end if;
  else
    select count(*), count(*) filter (where convidado_de is not null) into v_total, v_conv
      from public.inscricoes where rodada_id = p_rodada and situacao = 'ativa' and papel = 'linha';
    if v_total >= v_lim and (p_convidado_de is not null or v_conv = 0) then
      raise exception 'Lista e reserva cheias.';
    end if;
  end if;

  insert into public.inscricoes (rodada_id, jogador_id, papel, convidado_de)
  values (p_rodada, p_jogador, p_papel, p_convidado_de) returning id into v_id;
  perform public.recalcular_lista(p_rodada);
  return v_id;
end $$;

-- Mensalista ou goleiro coloca o próprio nome
create function public.entrar_lista(p_rodada bigint) returns bigint
language plpgsql security definer set search_path = '' as $$
declare v_jog bigint := public.meu_jogador_id(); v_cat text;
begin
  if v_jog is null then raise exception 'Sua conta ainda não está ligada a um jogador.'; end if;
  v_cat := public.categoria_em(v_jog, (select data from public.rodadas where id = p_rodada));
  if v_cat not in ('mensalista', 'goleiro') then raise exception 'Só mensalistas e goleiros da pelada colocam o nome.'; end if;
  return public._inscrever(p_rodada, v_jog, case when v_cat = 'goleiro' then 'goleiro' else 'linha' end::public.papel_lista, null, false);
end $$;

-- Mensalista coloca um convidado (linha ou goleiro); fica vinculado a quem colocou
create function public.colocar_convidado(p_rodada bigint, p_nome text, p_goleiro boolean default false) returns bigint
language plpgsql security definer set search_path = '' as $$
declare v_jog bigint := public.meu_jogador_id(); v_conv bigint; v_nome text := initcap(trim(p_nome));
begin
  if v_jog is null or public.categoria_em(v_jog, current_date) <> 'mensalista' then
    raise exception 'Só mensalistas colocam convidados.';
  end if;
  if v_nome is null or v_nome = '' then raise exception 'Escreva o nome do convidado.'; end if;
  select id into v_conv from public.jogadores j
   where lower(j.nome_exibicao) = lower(v_nome) and public.categoria_em(j.id, current_date) in ('convidado', 'saiu');
  if v_conv is null then
    if exists (select 1 from public.jogadores where lower(nome_exibicao) = lower(v_nome)) then
      raise exception 'Esse nome é de um membro da pelada. Use outro (ex.: sobrenome).';
    end if;
    insert into public.jogadores (nome_exibicao, apelido) values (v_nome, v_nome) returning id into v_conv;
  end if;
  return public._inscrever(p_rodada, v_conv, case when p_goleiro then 'goleiro' else 'linha' end::public.papel_lista, v_jog, false);
end $$;

-- Diretoria coloca qualquer nome, a qualquer hora antes do jogo
create function public.diretoria_inscrever(p_rodada bigint, p_jogador bigint, p_goleiro boolean default false,
                                           p_convidado_de bigint default null) returns bigint
language plpgsql security definer set search_path = '' as $$
begin
  if not public.eh_diretoria() then raise exception 'Só a diretoria.' using errcode = '42501'; end if;
  return public._inscrever(p_rodada, p_jogador, case when p_goleiro then 'goleiro' else 'linha' end::public.papel_lista, p_convidado_de, true);
end $$;

-- Tirar nome (o próprio, um convidado seu, ou qualquer um pela diretoria)
create function public.sair_lista(p_inscricao bigint) returns void
language plpgsql security definer set search_path = '' as $$
declare
  i public.inscricoes%rowtype; ro public.rodadas%rowtype;
  v_dir boolean := public.eh_diretoria(); v_jog bigint := public.meu_jogador_id();
begin
  select * into i from public.inscricoes where id = p_inscricao and situacao = 'ativa' for update;
  if not found then raise exception 'Inscrição não encontrada.'; end if;
  if not v_dir and i.jogador_id is distinct from v_jog and i.convidado_de is distinct from v_jog then
    raise exception 'Você só tira o seu nome ou o dos seus convidados.' using errcode = '42501';
  end if;
  select * into ro from public.rodadas where id = i.rodada_id;
  if not v_dir and now() >= ro.lista_fecha then raise exception 'A lista já fechou. Fale com a diretoria.'; end if;

  update public.inscricoes set situacao = 'desistiu', saiu_em = now(), posicao = null, ordem = null where id = i.id;

  -- Mensalista que sai da vaga depois de sexta 18:30: multa em análise
  if now() > ro.desistencia_ate and i.convidado_de is null and i.papel = 'linha' and i.posicao = 'vaga'
     and public.categoria_em(i.jogador_id, ro.data) = 'mensalista' then
    insert into public.cobrancas (jogador_id, tipo, rodada_id, descricao, valor, vencimento, julgamento)
    values (i.jogador_id, 'multa', ro.id, 'desistência depois de sexta 18:30 (' || to_char(ro.data, 'DD/MM') || ')',
            public.config_num('valor_multa_ausencia'), ro.cobrar_em, 'em_analise');
  end if;
  perform public.recalcular_lista(i.rodada_id);
end $$;

-- No dia: diretoria marca presença; gera cobrança de convidado/avulsa e multa de ausência
create function public.marcar_presenca(p_inscricao bigint, p_presenca public.presenca) returns void
language plpgsql security definer set search_path = '' as $$
declare
  i public.inscricoes%rowtype; ro public.rodadas%rowtype; v_nome text; v_cat text;
begin
  if not public.eh_diretoria() then raise exception 'Só a diretoria marca presença.' using errcode = '42501'; end if;
  select * into i from public.inscricoes where id = p_inscricao and situacao = 'ativa' for update;
  if not found then raise exception 'Inscrição não encontrada.'; end if;
  select * into ro from public.rodadas where id = i.rodada_id;
  v_nome := public.nome_lista(i.id);
  v_cat := public.categoria_em(i.jogador_id, ro.data);
  update public.inscricoes set presenca = p_presenca where id = i.id;

  -- desfaz o que a marcação anterior gerou para esta pessoa nesta rodada
  update public.cobrancas set situacao = 'cancelada'
   where rodada_id = ro.id and situacao = 'aberta'
     and ((tipo = 'convidado' and convidado_id = i.jogador_id)
       or (tipo in ('avulsa', 'multa') and jogador_id = i.jogador_id and descricao like 'ausência%')
       or (tipo = 'avulsa' and jogador_id = i.jogador_id));

  if p_presenca = 'ok' then
    if i.convidado_de is not null and i.papel = 'linha' then
      insert into public.cobrancas (jogador_id, tipo, rodada_id, convidado_id, descricao, valor, vencimento)
      values (i.convidado_de, 'convidado', ro.id, i.jogador_id, v_nome || ' em ' || to_char(ro.data, 'DD/MM'),
              public.config_num('valor_convidado'), ro.cobrar_em);
    elsif ro.tipo = 'avulsa' and i.convidado_de is null and v_cat = 'mensalista' then
      insert into public.cobrancas (jogador_id, tipo, rodada_id, descricao, valor, vencimento)
      values (i.jogador_id, 'avulsa', ro.id, 'jogo avulso ' || to_char(ro.data, 'DD/MM'),
              public.config_num('valor_avulsa'), ro.cobrar_em);
    end if;
  elsif i.convidado_de is null and i.papel = 'linha' and v_cat = 'mensalista' then
    insert into public.cobrancas (jogador_id, tipo, rodada_id, descricao, valor, vencimento, julgamento)
    values (i.jogador_id, 'multa', ro.id, 'ausência em ' || to_char(ro.data, 'DD/MM'),
            public.config_num('valor_multa_ausencia'), ro.cobrar_em, 'em_analise');
  end if;
end $$;

-- Diretoria julga a multa: confirma (vira cobrança) ou perdoa (cancela)
create function public.julgar_multa(p_cobranca bigint, p_confirmar boolean) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.eh_diretoria() then raise exception 'Só a diretoria julga multas.' using errcode = '42501'; end if;
  update public.cobrancas
     set julgamento = case when p_confirmar then 'confirmada' else 'perdoada' end::public.julgamento_multa,
         situacao   = case when p_confirmar then situacao else 'cancelada' end::public.situacao_cobranca
   where id = p_cobranca and tipo = 'multa';
  if not found then raise exception 'Multa não encontrada.'; end if;
end $$;

-- Sábado 12h: multa em análise não julgada vira cobrança
create function public.processar_cobrancas_rodadas() returns int
language plpgsql security definer set search_path = '' as $$
declare n int := 0; r record;
begin
  for r in select id from public.rodadas where not cobranca_feita and cobrar_em <= now() loop
    update public.cobrancas set julgamento = 'confirmada'
     where rodada_id = r.id and tipo = 'multa' and julgamento = 'em_analise';
    update public.rodadas set cobranca_feita = true where id = r.id;
    n := n + 1;
  end loop;
  return n;
end $$;

-- Calendário: rodadas regulares da temporada (a cada intervalo) e avulsas
create function public.gerar_calendario(p_ano smallint) returns int
language plpgsql security definer set search_path = '' as $$
declare t public.temporadas%rowtype; d date; n int := 0; v_num int;
begin
  if not public.eh_diretoria() then raise exception 'Só a diretoria.' using errcode = '42501'; end if;
  select * into t from public.temporadas where ano = p_ano;
  if not found then raise exception 'Temporada % não cadastrada.', p_ano; end if;
  d := t.primeira_rodada;
  while extract(year from d) = p_ano loop
    if not exists (select 1 from public.rodadas where temporada = p_ano and data = d) then
      select coalesce(max(numero), 0) + 1 into v_num from public.rodadas where temporada = p_ano and tipo = 'regular';
      insert into public.rodadas (temporada, numero, tipo, data, estado) values (p_ano, v_num, 'regular', d, 'agendada');
      n := n + 1;
    end if;
    d := d + t.intervalo_dias;
  end loop;
  return n;
end $$;

create function public.criar_avulsa(p_data date) returns bigint
language plpgsql security definer set search_path = '' as $$
declare v_ano smallint := extract(year from p_data); v_num int; v_id bigint;
begin
  if not public.eh_diretoria() then raise exception 'Só a diretoria.' using errcode = '42501'; end if;
  if not exists (select 1 from public.temporadas where ano = v_ano) then raise exception 'Temporada % não cadastrada.', v_ano; end if;
  select coalesce(max(numero), 0) + 1 into v_num from public.rodadas where temporada = v_ano and tipo = 'avulsa';
  insert into public.rodadas (temporada, numero, tipo, data, estado) values (v_ano, v_num, 'avulsa', p_data, 'agendada')
  returning id into v_id;
  return v_id;
end $$;

create function public.marcar_avisos_lidos() returns void
language sql security definer set search_path = '' as $$
  update public.avisos set lido = true where jogador_id = public.meu_jogador_id() and not lido
$$;

-- Permissões
revoke execute on function public._inscrever(bigint, bigint, public.papel_lista, bigint, boolean),
  public.recalcular_lista(bigint), public.processar_cobrancas_rodadas(), public.nome_lista(bigint)
  from public, anon, authenticated;
revoke execute on function public.entrar_lista(bigint), public.colocar_convidado(bigint, text, boolean),
  public.diretoria_inscrever(bigint, bigint, boolean, bigint), public.sair_lista(bigint),
  public.marcar_presenca(bigint, public.presenca), public.julgar_multa(bigint, boolean),
  public.gerar_calendario(smallint), public.criar_avulsa(date), public.marcar_avisos_lidos()
  from public, anon;
grant execute on function public.entrar_lista(bigint), public.colocar_convidado(bigint, text, boolean),
  public.diretoria_inscrever(bigint, bigint, boolean, bigint), public.sair_lista(bigint),
  public.marcar_presenca(bigint, public.presenca), public.julgar_multa(bigint, boolean),
  public.gerar_calendario(smallint), public.criar_avulsa(date), public.marcar_avisos_lidos()
  to authenticated;
grant execute on function public.suspenso_em(bigint, date) to anon, authenticated;

commit;

-- A cada 10 minutos: multa não julgada vira cobrança depois de sábado 12h
select cron.schedule('processar-rodadas', '*/10 * * * *', $$select public.processar_cobrancas_rodadas()$$);

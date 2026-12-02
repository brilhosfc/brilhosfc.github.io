-- =====================================================================
-- Torneio de fim de ano: novo tipo de pelada, que não entra na
-- classificação da temporada; pode ter 2 ou 3 times (lado C) e vagas
-- próprias na lista (ex.: 35 de linha, 3 goleiros). O campeão é marcado
-- na súmula.
-- Os valores novos dos enums só podem ser usados depois deste script
-- terminar; a conversão da pelada de 05/12 vai num segundo passo.
-- =====================================================================
alter type public.tipo_rodada add value if not exists 'torneio';
alter type public.lado        add value if not exists 'C';

alter table public.rodadas
  add column if not exists times          smallint not null default 2 check (times in (2, 3)),
  add column if not exists vagas_linha    smallint check (vagas_linha > 0),
  add column if not exists vagas_goleiro  smallint check (vagas_goleiro > 0),
  add column if not exists uniforme_c     text references public.uniformes,
  add column if not exists placar_c       smallint check (placar_c >= 0),
  add column if not exists gols_contra_c  smallint not null default 0 check (gols_contra_c >= 0),
  add column if not exists campeao        public.lado;

-- Vagas da pelada: a da própria rodada ou a padrão da configuração
create or replace function public.vagas_de(p_rodada bigint, p_chave text) returns int
language sql stable security definer set search_path = '' as $$
  select coalesce(case p_chave when 'vagas_linha' then r.vagas_linha when 'vagas_goleiro' then r.vagas_goleiro end,
                  public.config_num(p_chave))::int
    from public.rodadas r where r.id = p_rodada
$$;
revoke execute on function public.vagas_de(bigint, text) from public, anon;
grant execute on function public.vagas_de(bigint, text) to authenticated;

-- Igual à da 0005, com as vagas da própria rodada
create or replace function public.recalcular_lista(p_rodada bigint) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_vagas int := public.vagas_de(p_rodada, 'vagas_linha');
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
  perform public.cobrar_convidados(p_rodada);
end $$;

-- Igual à da 0004, com as vagas da própria rodada
create or replace function public._inscrever(p_rodada bigint, p_jogador bigint, p_papel public.papel_lista,
                                  p_convidado_de bigint, p_pela_diretoria boolean) returns bigint
language plpgsql security definer set search_path = '' as $$
declare
  ro public.rodadas%rowtype; v_id bigint; v_total int; v_conv int;
  v_lim int := public.vagas_de(p_rodada, 'vagas_linha') + public.config_num('vagas_reserva');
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
       >= public.vagas_de(p_rodada, 'vagas_goleiro') then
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

-- Súmula: igual à da 0007, mais o time C, a escolha de 2 ou 3 times e o campeão (torneio)
create or replace function public.salvar_sumula(p_rodada bigint, p_dados jsonb, p_confirmar boolean default false) returns void
language plpgsql security definer set search_path = '' as $$
declare
  ro public.rodadas%rowtype;
  v_ja_confirmada boolean;
  v_contra_a smallint := coalesce((p_dados ->> 'gols_contra_a')::smallint, 0);
  v_contra_b smallint := coalesce((p_dados ->> 'gols_contra_b')::smallint, 0);
  v_contra_c smallint := coalesce((p_dados ->> 'gols_contra_c')::smallint, 0);
  v_times smallint;
begin
  if not public.eh_diretoria() then raise exception 'Só a diretoria lança súmula.' using errcode = '42501'; end if;
  select * into ro from public.rodadas where id = p_rodada for update;
  if not found then raise exception 'Rodada não encontrada.'; end if;
  if ro.estado = 'cancelada' then raise exception 'Esta pelada foi cancelada.'; end if;
  v_ja_confirmada := ro.estado = 'confirmada';
  v_times := case when ro.tipo::text = 'torneio' then coalesce((p_dados ->> 'times')::smallint, ro.times) else 2 end;
  if v_times not in (2, 3) then raise exception 'Escolha 2 ou 3 times.'; end if;

  if exists (select 1 from public._sumula_itens(p_dados) n
              where n.lado is null and (n.capitao or n.gols > 0 or n.amarelos > 0 or n.vermelhos > 0 or n.funcao = 'goleiro')) then
    raise exception 'Quem está só na presença não tem gols, cartões, capitania nem gol.';
  end if;
  if v_times = 2 and exists (select 1 from public._sumula_itens(p_dados) n where n.lado::text = 'C') then
    raise exception 'Com 2 times ninguém fica no time 3.';
  end if;

  delete from public.participacoes p
   where p.rodada_id = p_rodada
     and not exists (select 1 from public._sumula_itens(p_dados) n
                      where n.jogador_id = p.jogador_id and n.lado is not distinct from p.lado);

  update public.participacoes p set capitao = false
   where p.rodada_id = p_rodada and p.capitao
     and not exists (select 1 from public._sumula_itens(p_dados) n
                      where n.jogador_id = p.jogador_id and n.lado is not distinct from p.lado and n.capitao);
  update public.participacoes p set funcao = 'linha'
   where p.rodada_id = p_rodada and p.funcao = 'goleiro'
     and not exists (select 1 from public._sumula_itens(p_dados) n
                      where n.jogador_id = p.jogador_id and n.lado is not distinct from p.lado and n.funcao = 'goleiro');

  update public.participacoes p
     set funcao = n.funcao, capitao = n.capitao, gols = n.gols, amarelos = n.amarelos,
         vermelhos = n.vermelhos, convidado_de = n.convidado_de
    from public._sumula_itens(p_dados) n
   where p.rodada_id = p_rodada and n.jogador_id = p.jogador_id and n.lado is not distinct from p.lado
     and (p.funcao, p.capitao, p.gols, p.amarelos, p.vermelhos, p.convidado_de)
         is distinct from (n.funcao, n.capitao, n.gols, n.amarelos, n.vermelhos, n.convidado_de);

  insert into public.participacoes (rodada_id, jogador_id, lado, funcao, capitao, gols, amarelos, vermelhos, convidado_de)
  select p_rodada, n.jogador_id, n.lado, n.funcao, n.capitao, n.gols, n.amarelos, n.vermelhos, n.convidado_de
    from public._sumula_itens(p_dados) n
   where not exists (select 1 from public.participacoes p
                      where p.rodada_id = p_rodada and p.jogador_id = n.jogador_id and p.lado is not distinct from n.lado);

  update public.rodadas
     set uniforme_a    = coalesce(nullif(p_dados ->> 'uniforme_a', ''), uniforme_a),
         uniforme_b    = coalesce(nullif(p_dados ->> 'uniforme_b', ''), uniforme_b),
         uniforme_c    = case when v_times = 3 then coalesce(nullif(p_dados ->> 'uniforme_c', ''), uniforme_c) end,
         times         = v_times,
         campeao       = case when ro.tipo::text = 'torneio' then nullif(p_dados ->> 'campeao', '')::public.lado end,
         gols_contra_a = v_contra_a,
         gols_contra_b = v_contra_b,
         gols_contra_c = case when v_times = 3 then v_contra_c else 0 end,
         placar_a = v_contra_a + coalesce((select sum(gols) from public.participacoes where rodada_id = p_rodada and lado = 'A'), 0),
         placar_b = v_contra_b + coalesce((select sum(gols) from public.participacoes where rodada_id = p_rodada and lado = 'B'), 0),
         placar_c = case when v_times = 3 then v_contra_c + coalesce((select sum(gols) from public.participacoes where rodada_id = p_rodada and lado::text = 'C'), 0) end,
         estado = case when estado in ('agendada') then 'em_andamento'::public.estado_rodada else estado end
   where id = p_rodada;

  if p_confirmar and not v_ja_confirmada then
    if (select count(*) from public.participacoes where rodada_id = p_rodada and lado is not null) = 0 then
      raise exception 'A súmula está vazia.';
    end if;
    perform public.confirmar_rodada(p_rodada);
  elsif v_ja_confirmada then
    perform public.ajustar_manutencao_rodada(p_rodada);
    insert into public.suspensoes (jogador_id, rodada_origem_id, jogos, situacao)
    select p.jogador_id, p_rodada, 1, 'em_julgamento' from public.participacoes p
     where p.rodada_id = p_rodada and p.vermelhos > 0
       and not exists (select 1 from public.suspensoes s where s.rodada_origem_id = p_rodada and s.jogador_id = p.jogador_id);
    delete from public.suspensoes s
     where s.rodada_origem_id = p_rodada and s.situacao = 'em_julgamento'
       and not exists (select 1 from public.participacoes p where p.rodada_id = p_rodada and p.jogador_id = s.jogador_id and p.vermelhos > 0);
  end if;
end $$;

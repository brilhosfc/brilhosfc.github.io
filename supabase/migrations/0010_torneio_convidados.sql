-- =====================================================================
-- Torneio: convidados entram a qualquer hora (desde que a lista esteja
-- aberta) e sem limite de vagas. Diretoria coloca convidado em nome de
-- qualquer membro (o convidado fica vinculado a esse membro).
-- =====================================================================
-- Igual à da 0009; no torneio a linha não tem limite
create or replace function public.recalcular_lista(p_rodada bigint) returns void
language plpgsql security definer set search_path = '' as $$
declare
  -- torneio: sem limite (todo mundo tem vaga)
  v_vagas int := case when (select tipo::text from public.rodadas where id = p_rodada) = 'torneio' then 100000
                      else public.vagas_de(p_rodada, 'vagas_linha') end;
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

-- Igual à da 0009; no torneio convidado entra a qualquer hora e sem limite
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
    if p_convidado_de is not null and p_papel = 'linha' and now() < ro.convidados_abre and ro.tipo::text <> 'torneio' then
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
  elsif ro.tipo::text <> 'torneio' then   -- torneio: linha sem limite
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


-- Diretoria coloca um convidado de qualquer membro (a qualquer hora antes do jogo)
create or replace function public.diretoria_colocar_convidado(p_rodada bigint, p_nome text, p_anfitriao bigint,
                                                              p_goleiro boolean default false) returns bigint
language plpgsql security definer set search_path = '' as $$
declare v_conv bigint; v_nome text := initcap(trim(p_nome));
begin
  if not public.eh_diretoria() then raise exception 'Só a diretoria.' using errcode = '42501'; end if;
  if v_nome is null or v_nome = '' then raise exception 'Escreva o nome do convidado.'; end if;
  if p_anfitriao is null or public.categoria_em(p_anfitriao, current_date) not in ('mensalista', 'manutencao', 'goleiro') then
    raise exception 'Escolha de quem é o convidado (um membro da pelada).';
  end if;
  select id into v_conv from public.jogadores j
   where lower(j.nome_exibicao) = lower(v_nome) and public.categoria_em(j.id, current_date) in ('convidado', 'saiu');
  if v_conv is null then
    if exists (select 1 from public.jogadores where lower(nome_exibicao) = lower(v_nome)) then
      raise exception 'Esse nome é de um membro da pelada. Use outro (ex.: sobrenome).';
    end if;
    insert into public.jogadores (nome_exibicao, apelido) values (v_nome, v_nome) returning id into v_conv;
  end if;
  return public._inscrever(p_rodada, v_conv, case when p_goleiro then 'goleiro' else 'linha' end::public.papel_lista, p_anfitriao, true);
end $$;
revoke execute on function public.diretoria_colocar_convidado(bigint, text, bigint, boolean) from public, anon;
grant execute on function public.diretoria_colocar_convidado(bigint, text, bigint, boolean) to authenticated;

-- Torneio já marcado: convidados liberados desde a abertura da lista
update public.rodadas set convidados_abre = lista_abre where tipo::text = 'torneio' and estado = 'agendada';

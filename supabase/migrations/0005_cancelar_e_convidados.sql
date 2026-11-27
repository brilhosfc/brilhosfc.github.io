-- =====================================================================
-- Ajustes da fase 5 (27/11/2026):
-- 1) Diretoria cancela a pelada: cobranças da rodada são canceladas e
--    quem estava na lista recebe aviso.
-- 2) A partir de sexta 18:30, convidado de linha com vaga é cobrado de
--    quem convidou, vá ou não (antes era só ao marcar presença).
-- =====================================================================
begin;

-- Cobra os convidados de linha que estão com vaga (uma vez por convidado e rodada)
create function public.cobrar_convidados(p_rodada bigint) returns int
language plpgsql security definer set search_path = '' as $$
declare ro public.rodadas%rowtype; n int;
begin
  select * into ro from public.rodadas where id = p_rodada;
  if not found or ro.estado = 'cancelada' or now() < ro.desistencia_ate then return 0; end if;
  insert into public.cobrancas (jogador_id, tipo, rodada_id, convidado_id, descricao, valor, vencimento)
  select i.convidado_de, 'convidado', ro.id, i.jogador_id,
         public.nome_lista(i.id) || ' em ' || to_char(ro.data, 'DD/MM'),
         public.config_num('valor_convidado'), ro.cobrar_em
    from public.inscricoes i
   where i.rodada_id = ro.id and i.situacao = 'ativa' and i.papel = 'linha'
     and i.convidado_de is not null and i.posicao = 'vaga'
     and not exists (select 1 from public.cobrancas c
                      where c.rodada_id = ro.id and c.tipo = 'convidado'
                        and c.convidado_id = i.jogador_id and c.situacao <> 'cancelada');
  get diagnostics n = row_count;
  return n;
end $$;

-- Igual à da migração 0004, mais: depois de sexta 18:30 cobra quem ganhou vaga
create or replace function public.recalcular_lista(p_rodada bigint) returns void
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
  perform public.cobrar_convidados(p_rodada);
end $$;

-- Presença: não mexe mais na cobrança de convidado (ela vem da regra de sexta 18:30)
create or replace function public.marcar_presenca(p_inscricao bigint, p_presenca public.presenca) returns void
language plpgsql security definer set search_path = '' as $$
declare
  i public.inscricoes%rowtype; ro public.rodadas%rowtype; v_cat text;
begin
  if not public.eh_diretoria() then raise exception 'Só a diretoria marca presença.' using errcode = '42501'; end if;
  select * into i from public.inscricoes where id = p_inscricao and situacao = 'ativa' for update;
  if not found then raise exception 'Inscrição não encontrada.'; end if;
  select * into ro from public.rodadas where id = i.rodada_id;
  v_cat := public.categoria_em(i.jogador_id, ro.data);
  update public.inscricoes set presenca = p_presenca where id = i.id;

  -- desfaz o que uma marcação anterior gerou (avulsa e multa de ausência)
  update public.cobrancas set situacao = 'cancelada'
   where rodada_id = ro.id and situacao = 'aberta' and jogador_id = i.jogador_id
     and (tipo = 'avulsa' or (tipo = 'multa' and descricao like 'ausência%'));

  if p_presenca = 'ok' then
    if ro.tipo = 'avulsa' and i.convidado_de is null and v_cat = 'mensalista' then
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

-- A cada 10 min: cobra convidados depois de sexta 18:30 e, depois de sábado 12h,
-- transforma multa não julgada em cobrança
create or replace function public.processar_cobrancas_rodadas() returns int
language plpgsql security definer set search_path = '' as $$
declare n int := 0; r record;
begin
  for r in select id from public.rodadas
            where estado = 'agendada' and desistencia_ate <= now() and not cobranca_feita loop
    perform public.cobrar_convidados(r.id);
  end loop;
  for r in select id from public.rodadas where not cobranca_feita and cobrar_em <= now() and estado <> 'cancelada' loop
    update public.cobrancas set julgamento = 'confirmada'
     where rodada_id = r.id and tipo = 'multa' and julgamento = 'em_analise';
    update public.rodadas set cobranca_feita = true where id = r.id;
    n := n + 1;
  end loop;
  return n;
end $$;

-- Diretoria cancela a pelada (ex.: não vai acontecer)
create function public.cancelar_rodada(p_rodada bigint, p_motivo text default null) returns void
language plpgsql security definer set search_path = '' as $$
declare ro public.rodadas%rowtype; v_txt text;
begin
  if not public.eh_diretoria() then raise exception 'Só a diretoria cancela peladas.' using errcode = '42501'; end if;
  select * into ro from public.rodadas where id = p_rodada for update;
  if not found then raise exception 'Pelada não encontrada.'; end if;
  if ro.estado = 'confirmada' then raise exception 'Esta rodada já foi confirmada na súmula.'; end if;
  if ro.estado = 'cancelada' then return; end if;

  update public.rodadas set estado = 'cancelada',
         observacao = concat_ws(' · ', observacao, 'cancelada' || coalesce(': ' || nullif(trim(p_motivo), ''), ''))
   where id = ro.id;
  update public.cobrancas set situacao = 'cancelada' where rodada_id = ro.id and situacao <> 'cancelada';

  v_txt := 'A pelada de ' || to_char(ro.data, 'DD/MM') || ' foi cancelada'
           || coalesce(': ' || nullif(trim(p_motivo), ''), '') || '.';
  insert into public.avisos (jogador_id, texto)
  select distinct coalesce(i.convidado_de, i.jogador_id), v_txt
    from public.inscricoes i where i.rodada_id = ro.id and i.situacao = 'ativa';
end $$;

revoke execute on function public.cobrar_convidados(bigint) from public, anon, authenticated;
revoke execute on function public.cancelar_rodada(bigint, text) from public, anon;
grant execute on function public.cancelar_rodada(bigint, text) to authenticated;

commit;

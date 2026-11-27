-- =====================================================================
-- Fase 6 — súmula pelo site.
-- salvar_sumula grava times, gols, cartões, capitães e goleiros de uma vez,
-- calcula o placar, e pode confirmar a rodada. Em rodada já confirmada,
-- grava a correção (o histórico registra quem alterou e quando).
-- =====================================================================
begin;

-- Itens da súmula a partir do JSON enviado pelo site
create function public._sumula_itens(p_dados jsonb)
returns table (jogador_id bigint, lado public.lado, funcao public.funcao, capitao boolean,
               gols smallint, amarelos smallint, vermelhos smallint, convidado_de bigint)
language sql immutable set search_path = '' as $$
  select (x ->> 'jogador_id')::bigint,
         nullif(x ->> 'lado', '')::public.lado,
         coalesce(nullif(x ->> 'funcao', ''), 'linha')::public.funcao,
         coalesce((x ->> 'capitao')::boolean, false),
         coalesce((x ->> 'gols')::smallint, 0),
         coalesce((x ->> 'amarelos')::smallint, 0),
         coalesce((x ->> 'vermelhos')::smallint, 0),
         (x ->> 'convidado_de')::bigint
    from jsonb_array_elements(coalesce(p_dados -> 'jogadores', '[]'::jsonb)) x
$$;

create function public.salvar_sumula(p_rodada bigint, p_dados jsonb, p_confirmar boolean default false) returns void
language plpgsql security definer set search_path = '' as $$
declare
  ro public.rodadas%rowtype;
  v_ja_confirmada boolean;
  v_contra_a smallint := coalesce((p_dados ->> 'gols_contra_a')::smallint, 0);
  v_contra_b smallint := coalesce((p_dados ->> 'gols_contra_b')::smallint, 0);
begin
  if not public.eh_diretoria() then raise exception 'Só a diretoria lança súmula.' using errcode = '42501'; end if;
  select * into ro from public.rodadas where id = p_rodada for update;
  if not found then raise exception 'Rodada não encontrada.'; end if;
  if ro.estado = 'cancelada' then raise exception 'Esta pelada foi cancelada.'; end if;
  v_ja_confirmada := ro.estado = 'confirmada';

  if exists (select 1 from public._sumula_itens(p_dados) n
              where n.lado is null and (n.capitao or n.gols > 0 or n.amarelos > 0 or n.vermelhos > 0 or n.funcao = 'goleiro')) then
    raise exception 'Quem está só na presença não tem gols, cartões, capitania nem gol.';
  end if;

  -- 1) tira quem saiu da súmula
  delete from public.participacoes p
   where p.rodada_id = p_rodada
     and not exists (select 1 from public._sumula_itens(p_dados) n
                      where n.jogador_id = p.jogador_id and n.lado is not distinct from p.lado);

  -- 2) solta capitania e gol de quem perdeu (evita choque na troca)
  update public.participacoes p set capitao = false
   where p.rodada_id = p_rodada and p.capitao
     and not exists (select 1 from public._sumula_itens(p_dados) n
                      where n.jogador_id = p.jogador_id and n.lado is not distinct from p.lado and n.capitao);
  update public.participacoes p set funcao = 'linha'
   where p.rodada_id = p_rodada and p.funcao = 'goleiro'
     and not exists (select 1 from public._sumula_itens(p_dados) n
                      where n.jogador_id = p.jogador_id and n.lado is not distinct from p.lado and n.funcao = 'goleiro');

  -- 3) atualiza quem continua (só se mudou algo)
  update public.participacoes p
     set funcao = n.funcao, capitao = n.capitao, gols = n.gols, amarelos = n.amarelos,
         vermelhos = n.vermelhos, convidado_de = n.convidado_de
    from public._sumula_itens(p_dados) n
   where p.rodada_id = p_rodada and n.jogador_id = p.jogador_id and n.lado is not distinct from p.lado
     and (p.funcao, p.capitao, p.gols, p.amarelos, p.vermelhos, p.convidado_de)
         is distinct from (n.funcao, n.capitao, n.gols, n.amarelos, n.vermelhos, n.convidado_de);

  -- 4) inclui quem entrou
  insert into public.participacoes (rodada_id, jogador_id, lado, funcao, capitao, gols, amarelos, vermelhos, convidado_de)
  select p_rodada, n.jogador_id, n.lado, n.funcao, n.capitao, n.gols, n.amarelos, n.vermelhos, n.convidado_de
    from public._sumula_itens(p_dados) n
   where not exists (select 1 from public.participacoes p
                      where p.rodada_id = p_rodada and p.jogador_id = n.jogador_id and p.lado is not distinct from n.lado);

  -- 5) times, gols contra e placar (sempre a soma dos gols)
  update public.rodadas
     set uniforme_a    = coalesce(nullif(p_dados ->> 'uniforme_a', ''), uniforme_a),
         uniforme_b    = coalesce(nullif(p_dados ->> 'uniforme_b', ''), uniforme_b),
         gols_contra_a = v_contra_a,
         gols_contra_b = v_contra_b,
         placar_a = v_contra_a + coalesce((select sum(gols) from public.participacoes where rodada_id = p_rodada and lado = 'A'), 0),
         placar_b = v_contra_b + coalesce((select sum(gols) from public.participacoes where rodada_id = p_rodada and lado = 'B'), 0),
         estado = case when estado in ('agendada') then 'em_andamento'::public.estado_rodada else estado end
   where id = p_rodada;

  -- 6) confirma (pontos, suspensão por vermelho, manutenção) ou acerta a correção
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

revoke execute on function public._sumula_itens(jsonb) from public, anon, authenticated;
revoke execute on function public.salvar_sumula(bigint, jsonb, boolean) from public, anon;
grant execute on function public.salvar_sumula(bigint, jsonb, boolean) to authenticated;

commit;

-- =====================================================================
-- Fase 4 — financeiro: cobranças do mês, comprovantes, aprovação/recusa,
-- crédito de pagamento a mais e geração automática no dia 1.
-- =====================================================================
begin;

insert into public.config (chave, valor, descricao) values
  ('financeiro_inicio', '"2027-01-01"', 'primeiro mês com cobrança automática'),
  ('pix_cidade',        '"BRASIL"',     'cidade do recebedor no QR Pix')
on conflict (chave) do nothing;

-- Descrição gravada no envio (o peladeiro não enxerga cobranças de outras pessoas)
alter table public.pagamento_itens add column descricao text;

create function public.config_num(p_chave text) returns numeric
language sql stable security definer set search_path = '' as $$
  select (valor #>> '{}')::numeric from public.config where chave = p_chave
$$;

-- Dia de vencimento do mês, 23:59:59 no horário de Brasília
create function public.vencimento_do_mes(p_comp date) returns timestamptz
language sql stable security definer set search_path = '' as $$
  select ((date_trunc('month', p_comp)::date + (public.config_num('dia_vencimento')::int - 1)) + time '23:59:59')
         at time zone 'America/Sao_Paulo'
$$;

create function public.nome_mes(p_comp date) returns text
language sql immutable set search_path = '' as $$
  select (array['jan','fev','mar','abr','mai','jun','jul','ago','set','out','nov','dez'])[extract(month from p_comp)::int]
         || '/' || extract(year from p_comp)::int
$$;

-- Quanto já foi pago de uma cobrança (pagamentos aprovados + crédito usado)
create function public.pago_da_cobranca(p_cobranca bigint) returns numeric
language sql stable security definer set search_path = '' as $$
  select coalesce((select sum(i.valor) from public.pagamento_itens i
                     join public.pagamentos p on p.id = i.pagamento_id
                    where i.cobranca_id = p_cobranca and p.situacao = 'aprovado'), 0)
       + coalesce((select -sum(c.valor) from public.creditos c
                    where c.cobranca_id = p_cobranca and c.valor < 0), 0)
$$;

create function public.atualizar_situacao_cobranca(p_cobranca bigint) returns void
language plpgsql security definer set search_path = '' as $$
begin
  update public.cobrancas
     set situacao = case when public.pago_da_cobranca(id) >= valor then 'paga'::public.situacao_cobranca
                         else 'aberta'::public.situacao_cobranca end
   where id = p_cobranca and situacao <> 'cancelada';
end $$;

-- Usa o crédito disponível da pessoa numa cobrança em aberto
create function public.aplicar_credito(p_cobranca bigint) returns void
language plpgsql security definer set search_path = '' as $$
declare
  c public.cobrancas%rowtype;
  v_saldo numeric; v_falta numeric; v_usar numeric;
begin
  select * into c from public.cobrancas where id = p_cobranca;
  if not found or c.situacao <> 'aberta' then return; end if;
  select coalesce(sum(valor), 0) into v_saldo from public.creditos where jogador_id = c.jogador_id;
  v_falta := c.valor - public.pago_da_cobranca(c.id);
  v_usar := least(v_saldo, v_falta);
  if v_usar > 0 then
    insert into public.creditos (jogador_id, valor, cobranca_id, observacao)
    values (c.jogador_id, -v_usar, c.id, 'crédito usado em ' || c.tipo || ' ' || coalesce(public.nome_mes(c.competencia), ''));
    perform public.atualizar_situacao_cobranca(c.id);
  end if;
end $$;

-- Mensalidade/manutenção de um mês para todos os membros ativos (sem conferir permissão)
create function public._gerar_cobrancas_mes(p_comp date) returns int
language plpgsql security definer set search_path = '' as $$
declare
  v_ini date := date_trunc('month', p_comp)::date;
  v_fim date := (date_trunc('month', p_comp) + interval '1 month - 1 day')::date;
  v_tipo public.tipo_cobranca; v_id bigint; n int := 0; r record;
begin
  for r in
    select s.jogador_id, bool_or(s.status = 'mensalista') as mens
      from public.jogador_status s
     where s.status in ('mensalista', 'manutencao') and s.inicio <= v_fim and (s.fim is null or s.fim >= v_ini)
     group by s.jogador_id
  loop
    if exists (select 1 from public.cobrancas
                where jogador_id = r.jogador_id and competencia = v_ini
                  and tipo in ('mensalidade', 'manutencao') and situacao <> 'cancelada') then
      continue;
    end if;
    v_tipo := case when r.mens then 'mensalidade' else 'manutencao' end;
    -- em manutenção mas jogou no mês: paga a mensalidade cheia
    if v_tipo = 'manutencao' and exists (
         select 1 from public.participacoes p join public.rodadas ro on ro.id = p.rodada_id
          where p.jogador_id = r.jogador_id and ro.estado = 'confirmada' and ro.data between v_ini and v_fim) then
      v_tipo := 'mensalidade';
    end if;
    insert into public.cobrancas (jogador_id, tipo, competencia, valor, vencimento)
    values (r.jogador_id, v_tipo, v_ini,
            public.config_num(case when v_tipo = 'mensalidade' then 'valor_mensalidade' else 'valor_manutencao' end),
            public.vencimento_do_mes(v_ini))
    returning id into v_id;
    perform public.aplicar_credito(v_id);
    n := n + 1;
  end loop;
  return n;
end $$;

create function public.gerar_cobrancas_mes(p_comp date) returns int
language plpgsql security definer set search_path = '' as $$
begin
  if not public.eh_diretoria() then
    raise exception 'Só a diretoria gera cobranças.' using errcode = '42501';
  end if;
  return public._gerar_cobrancas_mes(p_comp);
end $$;

-- Quem estava em manutenção e jogou: a cobrança do mês vira mensalidade cheia
create function public.ajustar_manutencao_rodada(p_rodada bigint) returns void
language plpgsql security definer set search_path = '' as $$
declare r record;
begin
  for r in
    select c.id from public.cobrancas c
      join public.rodadas ro on ro.id = p_rodada
      join public.participacoes p on p.rodada_id = ro.id and p.jogador_id = c.jogador_id
     where c.tipo = 'manutencao' and c.situacao <> 'cancelada'
       and c.competencia = date_trunc('month', ro.data)::date
  loop
    update public.cobrancas set tipo = 'mensalidade', valor = public.config_num('valor_mensalidade') where id = r.id;
    perform public.atualizar_situacao_cobranca(r.id);
  end loop;
end $$;

-- confirmar_rodada passa a ajustar a manutenção de quem jogou
create or replace function public.confirmar_rodada(p_rodada bigint) returns void
language plpgsql security definer set search_path = '' as $$
declare
  r public.rodadas%rowtype;
  v_gols_a int; v_gols_b int;
begin
  if not public.eh_diretoria() then
    raise exception 'Só a diretoria confirma rodadas.' using errcode = '42501';
  end if;
  select * into r from public.rodadas where id = p_rodada for update;
  if not found then raise exception 'Rodada não encontrada.'; end if;
  if r.placar_a is null or r.placar_b is null then raise exception 'Falta o placar.'; end if;
  select coalesce(sum(gols) filter (where lado = 'A'), 0), coalesce(sum(gols) filter (where lado = 'B'), 0)
    into v_gols_a, v_gols_b from public.participacoes where rodada_id = p_rodada;
  if v_gols_a + r.gols_contra_a <> r.placar_a or v_gols_b + r.gols_contra_b <> r.placar_b then
    raise exception 'Gols não batem com o placar: time A % (placar %), time B % (placar %).',
      v_gols_a + r.gols_contra_a, r.placar_a, v_gols_b + r.gols_contra_b, r.placar_b;
  end if;
  update public.rodadas set estado = 'confirmada', confirmada_por = auth.uid(), confirmada_em = now() where id = p_rodada;
  insert into public.suspensoes (jogador_id, rodada_origem_id, jogos, situacao)
  select p.jogador_id, p_rodada, 1, 'em_julgamento' from public.participacoes p
   where p.rodada_id = p_rodada and p.vermelhos > 0
     and not exists (select 1 from public.suspensoes s where s.rodada_origem_id = p_rodada and s.jogador_id = p.jogador_id);
  perform public.ajustar_manutencao_rodada(p_rodada);
end $$;

-- ---------------------------------------------------------------------
-- Comprovante: o peladeiro (ou a diretoria em nome de alguém) envia
-- p_itens: [{"cobranca_id": 1}, {"jogador_id": 5, "competencia": "2027-02-01"}, ...]
-- ---------------------------------------------------------------------
create function public.enviar_comprovante(
  p_arquivo text, p_valor numeric, p_data date, p_itens jsonb,
  p_observacao text default null, p_pagador bigint default null
) returns bigint
language plpgsql security definer set search_path = '' as $$
declare
  v_dir boolean := public.eh_diretoria();
  v_pagador bigint;
  v_pag bigint;
  v_resto numeric := p_valor;
  it jsonb; c public.cobrancas%rowtype; v_cob bigint; v_comp date; v_falta numeric; v_usar numeric;
begin
  v_pagador := case when v_dir and p_pagador is not null then p_pagador else public.meu_jogador_id() end;
  if v_pagador is null then
    raise exception 'Sua conta ainda não está ligada a um jogador. Fale com a diretoria.' using errcode = '42501';
  end if;
  if p_valor is null or p_valor <= 0 then raise exception 'Informe o valor pago.'; end if;
  if p_arquivo is null and not v_dir then raise exception 'Anexe o comprovante.'; end if;
  if p_arquivo is not null and not v_dir and split_part(p_arquivo, '/', 1) <> auth.uid()::text then
    raise exception 'Arquivo de comprovante inválido.';
  end if;
  if jsonb_typeof(p_itens) <> 'array' or jsonb_array_length(p_itens) = 0 then
    raise exception 'Escolha o que está pagando.';
  end if;

  insert into public.pagamentos (jogador_id, enviado_por, arquivo, valor_total, data_pagamento, origem, observacao)
  values (v_pagador, auth.uid(), p_arquivo, p_valor, coalesce(p_data, current_date),
          (case when v_dir and p_pagador is not null then 'diretoria' else 'site' end)::public.origem_pagamento, p_observacao)
  returning id into v_pag;

  for it in select * from jsonb_array_elements(p_itens) loop
    v_cob := (it ->> 'cobranca_id')::bigint;
    if v_cob is null then
      -- mensalidade de alguém num mês (pode ser adiantada)
      v_comp := date_trunc('month', (it ->> 'competencia')::date)::date;
      select id into v_cob from public.cobrancas
       where jogador_id = (it ->> 'jogador_id')::bigint and competencia = v_comp
         and tipo in ('mensalidade', 'manutencao') and situacao <> 'cancelada';
      if v_cob is null then
        if not v_dir and v_comp < (select (valor #>> '{}')::date from public.config where chave = 'financeiro_inicio') then
          raise exception 'O financeiro pelo site começa em %.', public.nome_mes((select (valor #>> '{}')::date from public.config where chave = 'financeiro_inicio'));
        end if;
        perform public._gerar_cobrancas_mes(v_comp);
        select id into v_cob from public.cobrancas
         where jogador_id = (it ->> 'jogador_id')::bigint and competencia = v_comp
           and tipo in ('mensalidade', 'manutencao') and situacao <> 'cancelada';
      end if;
      if v_cob is null then
        raise exception 'Não há mensalidade de % para esse jogador (não era membro no mês).', public.nome_mes(v_comp);
      end if;
    elsif not v_dir and not exists (select 1 from public.cobrancas where id = v_cob and jogador_id = v_pagador) then
      raise exception 'Cobrança não encontrada.';
    end if;

    select * into c from public.cobrancas where id = v_cob;
    v_falta := c.valor - public.pago_da_cobranca(c.id)
               - coalesce((select sum(i.valor) from public.pagamento_itens i join public.pagamentos p on p.id = i.pagamento_id
                            where i.cobranca_id = c.id and p.situacao = 'em_analise' and p.id <> v_pag), 0);
    v_usar := least(greatest(v_falta, 0), v_resto);
    if v_usar <= 0 then continue; end if;
    insert into public.pagamento_itens (pagamento_id, cobranca_id, valor, descricao)
    values (v_pag, c.id, v_usar,
            initcap(c.tipo::text) || coalesce(' ' || public.nome_mes(c.competencia), '')
            || coalesce(' · ' || c.descricao, '')
            || ' · ' || (select nome_exibicao from public.jogadores where id = c.jogador_id));
    v_resto := v_resto - v_usar;
  end loop;

  return v_pag;
end $$;

create function public.aprovar_pagamento(p_pagamento bigint) returns void
language plpgsql security definer set search_path = '' as $$
declare
  p public.pagamentos%rowtype; v_sobra numeric; r record;
begin
  if not public.eh_diretoria() then raise exception 'Só a diretoria aprova pagamentos.' using errcode = '42501'; end if;
  select * into p from public.pagamentos where id = p_pagamento for update;
  if not found then raise exception 'Pagamento não encontrado.'; end if;
  if p.situacao <> 'em_analise' then raise exception 'Este pagamento já foi analisado.'; end if;

  update public.pagamentos set situacao = 'aprovado', analisado_por = auth.uid(), analisado_em = now(), motivo_recusa = null
   where id = p.id;
  for r in select distinct cobranca_id from public.pagamento_itens where pagamento_id = p.id loop
    perform public.atualizar_situacao_cobranca(r.cobranca_id);
  end loop;

  v_sobra := p.valor_total - coalesce((select sum(valor) from public.pagamento_itens where pagamento_id = p.id), 0);
  if v_sobra > 0 then
    insert into public.creditos (jogador_id, valor, pagamento_id, observacao)
    values (p.jogador_id, v_sobra, p.id, 'pagamento a mais');
    for r in select id from public.cobrancas where jogador_id = p.jogador_id and situacao = 'aberta' order by competencia nulls last, id loop
      perform public.aplicar_credito(r.id);
    end loop;
  end if;
end $$;

create function public.recusar_pagamento(p_pagamento bigint, p_motivo text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.eh_diretoria() then raise exception 'Só a diretoria recusa pagamentos.' using errcode = '42501'; end if;
  if length(trim(coalesce(p_motivo, ''))) = 0 then raise exception 'Escreva o motivo da recusa.'; end if;
  update public.pagamentos
     set situacao = 'recusado', motivo_recusa = trim(p_motivo), analisado_por = auth.uid(), analisado_em = now()
   where id = p_pagamento and situacao = 'em_analise';
  if not found then raise exception 'Pagamento não encontrado ou já analisado.'; end if;
end $$;

-- Permissões
revoke execute on function
  public.config_num(text), public.pago_da_cobranca(bigint), public.atualizar_situacao_cobranca(bigint),
  public.aplicar_credito(bigint), public._gerar_cobrancas_mes(date), public.ajustar_manutencao_rodada(bigint)
  from public, anon, authenticated;
revoke execute on function
  public.gerar_cobrancas_mes(date), public.enviar_comprovante(text, numeric, date, jsonb, text, bigint),
  public.aprovar_pagamento(bigint), public.recusar_pagamento(bigint, text)
  from public, anon;
grant execute on function
  public.gerar_cobrancas_mes(date), public.enviar_comprovante(text, numeric, date, jsonb, text, bigint),
  public.aprovar_pagamento(bigint), public.recusar_pagamento(bigint, text)
  to authenticated;
grant execute on function public.vencimento_do_mes(date), public.nome_mes(date) to anon, authenticated;

-- Membros ativos que a pessoa pode escolher ao pagar por outro (só nomes)
create view public.v_membros_ativos as
select j.id, j.nome_exibicao
  from public.jogadores j
 where public.categoria_em(j.id, current_date) = 'mensalista';
grant select on public.v_membros_ativos to authenticated;
revoke select on public.v_membros_ativos from anon;

commit;

-- Geração automática no dia 1 de cada mês (06:05 em Brasília), a partir do mês configurado
create extension if not exists pg_cron;
select cron.schedule(
  'gerar-mensalidades',
  '5 9 1 * *',
  $$select public._gerar_cobrancas_mes((now() at time zone 'America/Sao_Paulo')::date)
    where (now() at time zone 'America/Sao_Paulo')::date >= (select (valor #>> '{}')::date from public.config where chave = 'financeiro_inicio')$$
);

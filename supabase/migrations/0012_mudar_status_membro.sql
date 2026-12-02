-- =====================================================================
-- Diretoria troca o status de um membro (mensalista, manutenção,
-- goleiro ou saiu) a partir de uma data. O período anterior é fechado
-- no dia anterior; o histórico continua valendo para os meses passados.
-- =====================================================================
create or replace function public.mudar_status_membro(p_jogador bigint, p_status text, p_inicio date,
                                                      p_observacao text default null) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.eh_diretoria() then raise exception 'Só a diretoria.' using errcode = '42501'; end if;
  if p_status not in ('mensalista', 'manutencao', 'goleiro', 'saiu') then raise exception 'Status inválido.'; end if;
  if p_inicio is null then raise exception 'Escolha a data de início.'; end if;
  if not exists (select 1 from public.jogadores where id = p_jogador) then raise exception 'Jogador não encontrado.'; end if;
  if exists (select 1 from public.jogador_status where jogador_id = p_jogador and inicio > p_inicio) then
    raise exception 'Já existe uma mudança marcada depois de %. Desfaça essa antes.', to_char(p_inicio, 'DD/MM/YYYY');
  end if;
  if (select status::text from public.jogador_status
       where jogador_id = p_jogador and inicio <= p_inicio and (fim is null or fim >= p_inicio)) = p_status then
    raise exception 'O jogador já está com esse status nessa data.';
  end if;

  -- mudança no mesmo dia de outra: substitui
  delete from public.jogador_status where jogador_id = p_jogador and inicio = p_inicio;
  -- fecha o período que estava valendo
  update public.jogador_status set fim = p_inicio - 1
   where jogador_id = p_jogador and inicio < p_inicio and (fim is null or fim >= p_inicio);
  insert into public.jogador_status (jogador_id, status, inicio, observacao)
  values (p_jogador, p_status::public.status_membro, p_inicio, nullif(trim(p_observacao), ''));
end $$;

-- Desfaz a última mudança (reabre o período anterior)
create or replace function public.desfazer_ultimo_status(p_jogador bigint) returns void
language plpgsql security definer set search_path = '' as $$
declare v_ult public.jogador_status%rowtype;
begin
  if not public.eh_diretoria() then raise exception 'Só a diretoria.' using errcode = '42501'; end if;
  select * into v_ult from public.jogador_status where jogador_id = p_jogador order by inicio desc limit 1;
  if not found then raise exception 'Esse jogador não tem histórico de status.'; end if;
  delete from public.jogador_status where id = v_ult.id;
  update public.jogador_status set fim = null
   where id = (select id from public.jogador_status where jogador_id = p_jogador order by inicio desc limit 1)
     and fim = v_ult.inicio - 1;
end $$;

revoke execute on function public.mudar_status_membro(bigint, text, date, text), public.desfazer_ultimo_status(bigint) from public, anon;
grant execute on function public.mudar_status_membro(bigint, text, date, text), public.desfazer_ultimo_status(bigint) to authenticated;

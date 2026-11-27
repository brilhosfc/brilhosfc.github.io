-- Fase 1 (ajuste): a diretoria cria um jogador novo (que nunca jogou) e já vincula à conta.
begin;

create function public.criar_jogador_e_vincular(p_user uuid, p_nome text, p_status public.status_membro default 'mensalista')
returns bigint
language plpgsql security definer set search_path = '' as $$
declare
  v_nome text := upper(trim(p_nome));
  v_id   bigint;
begin
  if not public.eh_diretoria() then
    raise exception 'Só a diretoria cria jogadores.' using errcode = '42501';
  end if;
  if v_nome is null or v_nome = '' then
    raise exception 'Escreva o nome do jogador.';
  end if;
  if p_status not in ('mensalista', 'goleiro') then
    raise exception 'Jogador novo entra como mensalista ou goleiro.';
  end if;
  if not exists (select 1 from public.perfis where user_id = p_user) then
    raise exception 'Conta não encontrada.';
  end if;
  if exists (select 1 from public.jogadores where lower(nome_exibicao) = lower(v_nome)) then
    raise exception 'Já existe um jogador chamado %. Escolha ele na lista ou use outro nome.', v_nome;
  end if;

  insert into public.jogadores (nome_exibicao, apelido) values (v_nome, trim(p_nome)) returning id into v_id;
  insert into public.jogador_status (jogador_id, status, inicio) values (v_id, p_status, current_date);
  update public.perfis
     set jogador_id   = v_id,
         papel        = case when papel = 'pendente' then 'peladeiro'::public.papel else papel end,
         aprovado_por = coalesce(aprovado_por, auth.uid()),
         aprovado_em  = coalesce(aprovado_em, now())
   where user_id = p_user;
  return v_id;
end $$;

revoke execute on function public.criar_jogador_e_vincular(uuid, text, public.status_membro) from public, anon;
grant execute on function public.criar_jogador_e_vincular(uuid, text, public.status_membro) to authenticated;

commit;

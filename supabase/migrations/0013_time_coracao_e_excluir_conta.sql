-- =====================================================================
-- 1) Time do coração: o próprio jogador escolhe (lista de clubes no site)
-- 2) Diretoria exclui o acesso (login + e-mail) de uma conta.
--    O histórico do jogador (súmulas, estatísticas, financeiro) fica.
-- =====================================================================
begin;

alter table public.jogadores add column if not exists time_coracao text
  check (time_coracao is null or time_coracao ~ '^[a-z0-9-]{2,30}$');

create or replace view public.v_jogadores_publico as
select j.id, j.nome_exibicao, j.numero_camisa, j.apelido,
       public.categoria_em(j.id, current_date) as categoria_atual,
       j.foto, j.time_coracao
  from public.jogadores j;

create or replace function public.definir_meu_time(p_time text) returns void
language plpgsql security definer set search_path = '' as $$
declare v_jog bigint := public.meu_jogador_id();
begin
  if v_jog is null then raise exception 'Sua conta ainda não está ligada a um jogador.'; end if;
  update public.jogadores set time_coracao = nullif(trim(p_time), '') where id = v_jog;
end $$;

create or replace function public.excluir_conta(p_user uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.eh_diretoria() then raise exception 'Só a diretoria.' using errcode = '42501'; end if;
  if p_user = auth.uid() then raise exception 'Você não pode excluir a sua própria conta.'; end if;
  if not exists (select 1 from public.perfis where user_id = p_user) then raise exception 'Conta não encontrada.'; end if;
  -- o perfil sai junto (on delete cascade); o jogador e o histórico continuam
  delete from auth.users where id = p_user;
end $$;

revoke execute on function public.definir_meu_time(text), public.excluir_conta(uuid) from public, anon;
grant execute on function public.definir_meu_time(text), public.excluir_conta(uuid) to authenticated;

commit;

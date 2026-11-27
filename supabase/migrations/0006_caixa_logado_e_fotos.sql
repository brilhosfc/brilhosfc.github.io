-- =====================================================================
-- Ajustes (27/11/2026):
-- 1) Caixa só para quem está logado (visitante não vê valores).
-- 2) Foto de perfil do jogador e foto do time vencedor da rodada.
-- =====================================================================
begin;

-- 1) Caixa: tira o acesso de visitantes (anon)
revoke select on public.v_caixa_publico, public.v_a_receber_publico, public.v_movimento_mensal_publico from anon;
grant select on public.v_caixa_publico, public.v_a_receber_publico, public.v_movimento_mensal_publico to authenticated;

-- 2) Fotos (caminho dentro do bucket "fotos")
alter table public.jogadores add column foto text;
alter table public.rodadas   add column foto text;

create or replace view public.v_jogadores_publico as
select j.id, j.nome_exibicao, j.numero_camisa, j.apelido,
       public.categoria_em(j.id, current_date) as categoria_atual,
       j.foto
  from public.jogadores j;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('fotos', 'fotos', true, 5242880, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do nothing;

-- O jogador envia só na pasta dele: fotos/jogadores/<jogador_id>/...
create policy fotos_jogador_envia on storage.objects for insert to authenticated
  with check (bucket_id = 'fotos'
              and (storage.foldername(name))[1] = 'jogadores'
              and (storage.foldername(name))[2] = public.meu_jogador_id()::text);
-- A diretoria envia, troca e apaga qualquer foto (perfil e time vencedor)
create policy fotos_diretoria on storage.objects for all to authenticated
  using (bucket_id = 'fotos' and public.eh_diretoria())
  with check (bucket_id = 'fotos' and public.eh_diretoria());

create function public.definir_minha_foto(p_caminho text) returns void
language plpgsql security definer set search_path = '' as $$
declare v_jog bigint := public.meu_jogador_id();
begin
  if v_jog is null then raise exception 'Sua conta ainda não está ligada a um jogador.'; end if;
  if p_caminho is not null and p_caminho not like 'jogadores/' || v_jog || '/%' then
    raise exception 'Caminho de foto inválido.';
  end if;
  update public.jogadores set foto = p_caminho where id = v_jog;
end $$;
revoke execute on function public.definir_minha_foto(text) from public, anon;
grant execute on function public.definir_minha_foto(text) to authenticated;

commit;

-- =====================================================================
-- Torneio não gera multa nem cobrança para ninguém: nem convidado,
-- nem desistência, nem ausência, nem a troca de manutenção para
-- mensalidade de quem jogou. Uma trava no banco descarta qualquer
-- cobrança ligada a uma pelada do tipo torneio.
-- =====================================================================
create or replace function public.eh_torneio(p_rodada bigint) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((select tipo::text = 'torneio' from public.rodadas where id = p_rodada), false)
$$;
revoke execute on function public.eh_torneio(bigint) from public, anon;

create or replace function public.sem_cobranca_no_torneio() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.rodada_id is not null and public.eh_torneio(new.rodada_id) then
    return null;   -- descarta a cobrança/multa
  end if;
  return new;
end $$;

drop trigger if exists sem_cobranca_no_torneio on public.cobrancas;
create trigger sem_cobranca_no_torneio before insert on public.cobrancas
  for each row execute function public.sem_cobranca_no_torneio();

-- Igual à da 0003, mas não mexe na manutenção de quem jogou o torneio
create or replace function public.ajustar_manutencao_rodada(p_rodada bigint) returns void
language plpgsql security definer set search_path = '' as $$
declare r record;
begin
  if public.eh_torneio(p_rodada) then return; end if;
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

-- Cancela o que já tiver sido gerado para torneios
update public.cobrancas set situacao = 'cancelada'
 where situacao <> 'cancelada' and rodada_id in (select id from public.rodadas where tipo::text = 'torneio');

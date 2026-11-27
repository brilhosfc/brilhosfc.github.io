-- Fase 7: total a receber por mês (só totais, sem nomes; só para quem está logado)
begin;

create view public.v_a_receber_mensal as
select date_trunc('month', coalesce(c.competencia, (c.vencimento at time zone 'America/Sao_Paulo')::date))::date as mes,
       sum(c.valor - coalesce(i.pago, 0) - coalesce(cr.usado, 0))::numeric(10,2) as valor,
       count(distinct c.jogador_id)::int as pessoas
  from public.cobrancas c
  left join lateral (select sum(pi.valor) as pago from public.pagamento_itens pi
                       join public.pagamentos pg on pg.id = pi.pagamento_id
                      where pi.cobranca_id = c.id and pg.situacao = 'aprovado') i on true
  left join lateral (select -sum(x.valor) as usado from public.creditos x
                      where x.cobranca_id = c.id and x.valor < 0) cr on true
 where c.situacao = 'aberta'
   and (c.vencimento is null or c.vencimento < now())
   and (c.tipo <> 'multa' or c.julgamento = 'confirmada')
   and c.valor - coalesce(i.pago, 0) - coalesce(cr.usado, 0) > 0
 group by 1;

revoke select on public.v_a_receber_mensal from anon, public;
grant select on public.v_a_receber_mensal to authenticated;

commit;

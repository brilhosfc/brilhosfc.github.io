// Fase 5 — lista de presença: tela pública/peladeiro, cartão do Início e telas da diretoria.
import { formatarData, dinheiro } from './dados.js';
import { abasAdmin } from './financeiro.js';

function esc(v) {
  return String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
const aviso = (tipo, t) => `<div class="aviso aviso-${tipo}" role="${tipo === 'erro' ? 'alert' : 'status'}">${esc(t)}</div>`;
const msgErro = (e) => e?.message || String(e || 'Algo deu errado.');
const quando = (ts) => new Date(ts).toLocaleString('pt-BR', { weekday: 'short', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', timeZone: 'America/Sao_Paulo' });
const hojeISO = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);

async function proximas(sb, limite = 6) {
  const { data, error } = await sb.from('rodadas')
    .select('id, numero, tipo, data, estado, lista_abre, convidados_abre, desistencia_ate, lista_fecha, cobrar_em')
    .eq('estado', 'agendada').gte('data', hojeISO()).order('data').limit(limite);
  if (error) throw error;
  return data;
}

async function listaDe(sb, rodadaId) {
  const { data, error } = await sb.from('v_lista_publica').select('id, papel, posicao, ordem, convidado, nome').eq('rodada_id', rodadaId);
  if (error) throw error;
  const linha = data.filter((x) => x.papel === 'linha').sort((a, b) => a.ordem - b.ordem);
  return {
    vagas: linha.filter((x) => x.posicao === 'vaga'),
    reserva: linha.filter((x) => x.posicao === 'reserva'),
    goleiros: data.filter((x) => x.papel === 'goleiro'),
  };
}

const titulo = (r) => `${r.tipo === 'avulsa' ? 'Avulsa' : `Rodada ${r.numero}`} · ${formatarData(r.data, { weekday: 'long', day: '2-digit', month: '2-digit' })}, 8h`;

// ---------- Cartão do Início ----------
export async function cartaoProxima(sb) {
  const [r] = await proximas(sb, 1);
  if (!r) return '';
  const l = await listaDe(sb, r.id);
  const aberta = new Date() >= new Date(r.lista_abre) && new Date() < new Date(r.lista_fecha);
  return `<section class="cartao-proxima" aria-label="Próxima pelada">
      <h2>Próxima pelada: ${esc(formatarData(r.data, { weekday: 'long', day: '2-digit', month: '2-digit' }))}, 8h</h2>
      <p>${l.vagas.length} de 20 na lista, ${l.goleiros.length} de 2 goleiros, reserva ${l.reserva.length} de 5</p>
      <p>${aberta ? '<a class="botao" href="#/lista">Colocar meu nome na lista</a>' : `<span class="ajuda">A lista abre ${esc(quando(r.lista_abre))}.</span> <a href="#/lista">Ver a lista</a>`}</p>
    </section>`;
}

async function blocoAvisos(ctx) {
  if (!ctx.perfil?.jogador_id) return '';
  const { data } = await ctx.sb.from('avisos').select('id, texto, criado_em').eq('jogador_id', ctx.perfil.jogador_id).eq('lido', false).order('criado_em', { ascending: false }).limit(10);
  if (!data?.length) return '';
  ctx.sb.rpc('marcar_avisos_lidos');
  return `<div class="aviso aviso-info" role="status"><strong>Avisos</strong><ul>${data.map((a) => `<li>${esc(a.texto)}</li>`).join('')}</ul></div>`;
}

// ---------- Lista de presença ----------
export async function telaLista(ctx, param, mensagem = '') {
  const rodadas = await proximas(ctx.sb);
  if (!rodadas.length) {
    ctx.el.innerHTML = `<h1>Lista de presença</h1>${mensagem}
      ${ctx.perfil?.papel === 'diretoria' ? '<p class="acoes-linha barra-diretoria"><a class="botao" href="#/lista/sumula">⚽ Lançar súmula</a></p>' : ''}
      <p>Nenhuma pelada marcada ainda.</p>`;
    return;
  }
  const r = rodadas.find((x) => String(x.id) === String(param)) || rodadas[0];
  const l = await listaDe(ctx.sb, r.id);
  const agora = new Date();
  const aberta = agora >= new Date(r.lista_abre) && agora < new Date(r.lista_fecha);
  const convAberto = agora >= new Date(r.convidados_abre) && agora < new Date(r.lista_fecha);
  const avisos = await blocoAvisos(ctx);

  // o que é meu nesta lista (RLS: só o próprio e os convidados dele)
  let minhas = [];
  if (ctx.perfil?.jogador_id) {
    const { data } = await ctx.sb.from('inscricoes').select('id, jogador_id, papel, convidado_de, posicao')
      .eq('rodada_id', r.id).eq('situacao', 'ativa');
    minhas = data || [];
  }
  const eu = minhas.find((i) => i.jogador_id === ctx.perfil?.jogador_id);
  const meusConv = new Set(minhas.filter((i) => i.convidado_de === ctx.perfil?.jogador_id).map((i) => i.id));

  const item = (x, n) => `<li>${n ? `<span class="pos">${n}</span>` : ''}<span>${esc(x.nome)}</span>
      ${meusConv.has(x.id) || (eu && eu.id === x.id) ? `<button class="botao botao-secundario botao-pequeno" data-sair="${x.id}">Tirar</button>` : ''}</li>`;
  const multaAgora = agora > new Date(r.desistencia_ate);

  let acoes = '';
  if (!ctx.sessao) acoes = '<p><a class="botao" href="#/entrar">Entrar para colocar o nome</a></p>';
  else if (!ctx.perfil?.jogador_id) acoes = aviso('info', 'Sua conta ainda não está ligada a um jogador. A diretoria faz isso.');
  else if (eu) acoes = `<p>Você está na lista ${eu.posicao === 'reserva' ? '(reserva)' : ''}. <button class="botao botao-secundario botao-pequeno" data-sair="${eu.id}">Tirar meu nome</button></p>`;
  else if (aberta) acoes = '<p><button class="botao" data-entrar>Colocar meu nome na lista</button></p>';

  const diretoria = ctx.perfil?.papel === 'diretoria';
  ctx.el.innerHTML = `
    <h1>Lista de presença</h1>
    ${avisos}${mensagem}
    ${diretoria ? `<p class="acoes-linha barra-diretoria"><a class="botao" href="#/lista/sumula">⚽ Lançar súmula</a>
      <a class="botao botao-secundario" href="#/lista/gerenciar/${r.id}">Presença, multas e cancelar</a></p>` : ''}
    ${rodadas.length > 1 ? `<form class="filtros"><label>Pelada<select data-rodada>${rodadas.map((x) => `<option value="${x.id}" ${x.id === r.id ? 'selected' : ''}>${esc(titulo(x))}</option>`).join('')}</select></label></form>` : ''}
    <div class="faixa">${esc(titulo(r))}</div>
    <p class="ajuda">${aberta ? `Lista aberta até ${esc(quando(r.lista_fecha))}.` : agora < new Date(r.lista_abre) ? `A lista abre ${esc(quando(r.lista_abre))}.` : 'Lista fechada.'}
      Convidados a partir de ${esc(quando(r.convidados_abre))}. Tirar o nome sem multa até ${esc(quando(r.desistencia_ate))}.</p>
    ${acoes}
    <div class="duas-colunas">
      <section><h2>Lista (${l.vagas.length} de 20)</h2><ol class="lista-nomes">${l.vagas.map((x, i) => item(x, i + 1)).join('') || '<li class="ajuda">Ninguém ainda.</li>'}</ol></section>
      <section>
        <h2>Goleiros (${l.goleiros.length} de 2)</h2><ul class="lista-nomes">${l.goleiros.map((x) => item(x)).join('') || '<li class="ajuda">Nenhum ainda.</li>'}</ul>
        <h2>Reserva (${l.reserva.length} de 5)</h2><ol class="lista-nomes" start="21">${l.reserva.map((x, i) => item(x, 21 + i)).join('') || '<li class="ajuda">Vazia.</li>'}</ol>
      </section>
    </div>
    ${ctx.perfil?.jogador_id ? `<h2>Colocar convidado</h2>
      ${convAberto ? '' : `<p class="ajuda">Convidado de linha entra a partir de ${esc(quando(r.convidados_abre))}. Goleiro convidado pode entrar antes.</p>`}
      <form class="formulario-largo" data-convidado novalidate>
        <div class="campo"><label for="conv-nome">Nome do convidado</label><input id="conv-nome" name="nome" maxlength="40" autocomplete="off"></div>
        <label class="opcao"><input type="checkbox" name="goleiro"> É goleiro</label>
        <p class="ajuda">Ele aparece como "Nome (você)". Convidado de linha custa ${dinheiro(15)} por jogo, cobrado de quem convidou.
          A partir de ${esc(quando(r.desistencia_ate))} a cobrança é feita mesmo que ele não vá. Goleiro não paga.</p>
        <button class="botao botao-secundario" type="submit">Colocar convidado</button>
      </form>` : ''}`;

  const recarregar = (m) => telaLista(ctx, r.id, m);
  ctx.el.querySelector('[data-rodada]')?.addEventListener('change', (ev) => { location.hash = `#/lista/${ev.target.value}`; });
  ctx.el.querySelector('[data-entrar]')?.addEventListener('click', async (ev) => {
    ev.target.disabled = true;
    const res = await ctx.sb.rpc('entrar_lista', { p_rodada: r.id });
    recarregar(res.error ? aviso('erro', msgErro(res.error)) : aviso('ok', 'Seu nome está na lista.'));
  });
  ctx.el.querySelectorAll('[data-sair]').forEach((b) => b.addEventListener('click', async () => {
    const proprio = eu && String(eu.id) === b.dataset.sair;
    const alerta = proprio && multaAgora ? 'Já passou de sexta 18:30: tirar o nome agora gera multa em análise. Tirar mesmo assim?' : 'Tirar este nome da lista?';
    if (!confirm(alerta)) return;
    b.disabled = true;
    const res = await ctx.sb.rpc('sair_lista', { p_inscricao: Number(b.dataset.sair) });
    recarregar(res.error ? aviso('erro', msgErro(res.error)) : aviso('ok', 'Nome retirado.'));
  }));
  ctx.el.querySelector('[data-convidado]')?.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const f = ev.target;
    if (!f.nome.value.trim()) { recarregar(aviso('erro', 'Escreva o nome do convidado.')); return; }
    const res = await ctx.sb.rpc('colocar_convidado', { p_rodada: r.id, p_nome: f.nome.value, p_goleiro: f.goleiro.checked });
    recarregar(res.error ? aviso('erro', msgErro(res.error)) : aviso('ok', 'Convidado na lista.'));
  });
}

// ---------- Diretoria: lista do dia, presença e multas ----------
async function adminLista(ctx, mensagem = '') {
  const { data: rods, error } = await ctx.sb.from('rodadas')
    .select('id, numero, tipo, data, estado, desistencia_ate, cobrar_em')
    .in('estado', ['agendada', 'em_andamento']).order('data').limit(20);
  if (error) throw error;
  if (!rods.length) { ctx.el.innerHTML = `<h1>Lista do dia</h1>${abasAdmin('lista')}${mensagem}<p>Nenhuma pelada marcada. Crie em <a href="#/lista/calendario">Calendário</a>.</p>`; return; }
  const r = rods.find((x) => String(x.id) === String(ctx.param2)) || rods[0];
  const [ins, jog, multas] = await Promise.all([
    ctx.sb.from('inscricoes').select('id, jogador_id, papel, convidado_de, posicao, ordem, presenca, criado_em').eq('rodada_id', r.id).eq('situacao', 'ativa'),
    ctx.sb.from('v_jogadores_publico').select('id, nome_exibicao, apelido, categoria_atual').order('nome_exibicao').limit(5000),
    ctx.sb.from('cobrancas').select('id, jogador_id, descricao, valor, julgamento, situacao').eq('rodada_id', r.id).eq('tipo', 'multa'),
  ]);
  const erro = ins.error || jog.error || multas.error;
  if (erro) throw erro;
  const nome = new Map(jog.data.map((j) => [j.id, j]));
  const exib = (i) => {
    const j = nome.get(i.jogador_id); const h = i.convidado_de && nome.get(i.convidado_de);
    return `${j?.nome_exibicao}${h && !j?.nome_exibicao.includes('(') ? ` (${h.apelido || h.nome_exibicao})` : ''}`;
  };
  const ordem = (a, b) => (a.papel === b.papel ? 0 : a.papel === 'goleiro' ? -1 : 1) || (a.ordem ?? 0) - (b.ordem ?? 0);
  const lista = ins.data.slice().sort(ordem);
  const linhaIns = (i) => `<li>
      <span class="nome">${i.posicao === 'reserva' ? '<span class="tag">reserva</span> ' : ''}${i.papel === 'goleiro' ? '<span class="tag">goleiro</span> ' : ''}${esc(exib(i))}</span>
      <span class="acoes">
        <button class="botao botao-pequeno ${i.presenca === 'ok' ? '' : 'botao-secundario'}" data-pres="${i.id}:ok" aria-pressed="${i.presenca === 'ok'}">✓ OK</button>
        <button class="botao botao-pequeno ${i.presenca === 'ausente' ? '' : 'botao-secundario'}" data-pres="${i.id}:ausente" aria-pressed="${i.presenca === 'ausente'}">✗ Ausente</button>
        <button class="botao botao-secundario botao-pequeno" data-tirar="${i.id}">Tirar</button>
      </span></li>`;
  const membros = jog.data.filter((j) => ['mensalista', 'goleiro'].includes(j.categoria_atual));
  const meuId = ctx.perfil?.jogador_id;
  const euNaLista = meuId && lista.some((i) => i.jogador_id === meuId);
  const euGoleiro = meuId && nome.get(meuId)?.categoria_atual === 'goleiro';
  ctx.el.innerHTML = `<h1>Lista do dia</h1>${abasAdmin('lista')}${mensagem}
    <form class="filtros"><label>Pelada<select data-rod>${rods.map((x) => `<option value="${x.id}" ${x.id === r.id ? 'selected' : ''}>${esc(titulo(x))}</option>`).join('')}</select></label></form>
    <p class="acoes-linha">
      ${meuId && !euNaLista ? '<button class="botao botao-pequeno" data-eu>Colocar meu nome</button>' : ''}
      <a class="botao botao-secundario botao-pequeno" href="#/lista/sumula/${r.id}">Lançar súmula</a>
      <button class="botao botao-secundario botao-pequeno" data-cancelar-pelada>Cancelar esta pelada</button>
    </p>
    <p>${lista.filter((i) => i.papel === 'linha' && i.posicao === 'vaga').length} na lista, ${lista.filter((i) => i.posicao === 'reserva').length} na reserva, ${lista.filter((i) => i.papel === 'goleiro').length} goleiros.
      Marque quem veio: mensalista ausente gera multa em análise. Convidado com vaga já é cobrado de quem convidou a partir de sexta 18:30, vá ou não.</p>
    <ul class="lista-presenca">${lista.map(linhaIns).join('') || '<li class="ajuda">Lista vazia.</li>'}</ul>
    <h2>Colocar nome</h2>
    <form class="acoes-linha" data-colocar>
      <select name="jog" aria-label="Jogador">${membros.map((j) => `<option value="${j.id}" data-gk="${j.categoria_atual === 'goleiro'}">${esc(j.nome_exibicao)}</option>`).join('')}</select>
      <button class="botao botao-pequeno" type="submit">Colocar na lista</button>
    </form>
    <h2>Multas desta pelada</h2>
    ${multas.data.length ? `<ul class="lista-fin">${multas.data.map((m) => `<li><span><strong>${esc(nome.get(m.jogador_id)?.nome_exibicao)}</strong><br><small>${esc(m.descricao)}</small></span>
        <span class="num">${dinheiro(m.valor)}</span>
        ${m.julgamento === 'em_analise' ? `<span class="status status-analise">⏳ Em análise</span>
          <button class="botao botao-pequeno" data-julgar="${m.id}:1">Confirmar multa</button>
          <button class="botao botao-secundario botao-pequeno" data-julgar="${m.id}:0">Perdoar</button>`
        : m.julgamento === 'perdoada' ? '<span class="status status-pendente">– Perdoada</span>' : '<span class="status status-devedor">⚠ Confirmada</span>'}</li>`).join('')}</ul>
      <p class="ajuda">Multa não julgada até ${esc(quando(r.cobrar_em))} vira cobrança sozinha.</p>` : '<p class="ajuda">Nenhuma multa.</p>'}`;
  const recarregar = (m) => adminLista({ ...ctx, param2: r.id }, m);
  ctx.el.querySelector('[data-rod]').addEventListener('change', (ev) => { location.hash = `#/lista/gerenciar/${ev.target.value}`; });
  ctx.el.querySelector('[data-eu]')?.addEventListener('click', async (ev) => {
    ev.target.disabled = true;
    const res = await ctx.sb.rpc('diretoria_inscrever', { p_rodada: r.id, p_jogador: meuId, p_goleiro: Boolean(euGoleiro) });
    recarregar(res.error ? aviso('erro', msgErro(res.error)) : aviso('ok', 'Seu nome está na lista.'));
  });
  ctx.el.querySelector('[data-cancelar-pelada]').addEventListener('click', async () => {
    const motivo = prompt('Cancelar a pelada de ' + formatarData(r.data) + '? As cobranças dela são canceladas e todos da lista recebem aviso.\n\nMotivo (opcional):', '');
    if (motivo === null) return;
    const res = await ctx.sb.rpc('cancelar_rodada', { p_rodada: r.id, p_motivo: motivo || null });
    if (res.error) { recarregar(aviso('erro', msgErro(res.error))); return; }
    adminLista({ ...ctx, param2: undefined }, aviso('ok', `Pelada de ${formatarData(r.data)} cancelada.`));
  });
  ctx.el.querySelectorAll('[data-pres]').forEach((b) => b.addEventListener('click', async () => {
    const [id, p] = b.dataset.pres.split(':');
    b.disabled = true;
    const res = await ctx.sb.rpc('marcar_presenca', { p_inscricao: Number(id), p_presenca: p });
    recarregar(res.error ? aviso('erro', msgErro(res.error)) : '');
  }));
  ctx.el.querySelectorAll('[data-tirar]').forEach((b) => b.addEventListener('click', async () => {
    if (!confirm('Tirar este nome da lista?')) return;
    const res = await ctx.sb.rpc('sair_lista', { p_inscricao: Number(b.dataset.tirar) });
    recarregar(res.error ? aviso('erro', msgErro(res.error)) : aviso('ok', 'Nome retirado.'));
  }));
  ctx.el.querySelector('[data-colocar]').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const opt = ev.target.jog.selectedOptions[0];
    const res = await ctx.sb.rpc('diretoria_inscrever', { p_rodada: r.id, p_jogador: Number(opt.value), p_goleiro: opt.dataset.gk === 'true' });
    recarregar(res.error ? aviso('erro', msgErro(res.error)) : aviso('ok', `${opt.textContent} está na lista.`));
  });
  ctx.el.querySelectorAll('[data-julgar]').forEach((b) => b.addEventListener('click', async () => {
    const [id, conf] = b.dataset.julgar.split(':');
    const res = await ctx.sb.rpc('julgar_multa', { p_cobranca: Number(id), p_confirmar: conf === '1' });
    recarregar(res.error ? aviso('erro', msgErro(res.error)) : aviso('ok', conf === '1' ? 'Multa confirmada.' : 'Multa perdoada.'));
  }));
}

// ---------- Diretoria: calendário ----------
async function adminCalendario(ctx, mensagem = '') {
  const [temps, rods] = await Promise.all([
    ctx.sb.from('temporadas').select('*').order('ano', { ascending: false }),
    ctx.sb.from('rodadas').select('id, numero, tipo, data, estado').eq('estado', 'agendada').gte('data', hojeISO()).order('data').limit(40),
  ]);
  if (temps.error || rods.error) throw temps.error || rods.error;
  const anoQueVem = new Date().getFullYear() + 1;
  ctx.el.innerHTML = `<h1>Calendário</h1>${abasAdmin('calendario')}${mensagem}
    <h2>Temporadas</h2>
    <ul class="lista-fin">${temps.data.map((t) => `<li><span><strong>${t.ano}</strong>${t.eh_teste ? ' (teste)' : ''} · 1ª rodada ${formatarData(t.primeira_rodada)} · a cada ${t.intervalo_dias} dias</span>
      <button class="botao botao-secundario botao-pequeno" data-gerar="${t.ano}">Criar datas das rodadas</button></li>`).join('')}</ul>
    <h3>Nova temporada</h3>
    <form class="acoes-linha" data-temporada novalidate>
      <input name="ano" inputmode="numeric" value="${anoQueVem}" aria-label="Ano">
      <input name="primeira" type="date" aria-label="Data da primeira rodada" value="${anoQueVem}-01-09">
      <input name="intervalo" inputmode="numeric" value="14" aria-label="Intervalo em dias">
      <button class="botao botao-pequeno" type="submit">Criar temporada</button>
    </form>
    <p class="ajuda">Ano, data da 1ª rodada (um sábado) e intervalo em dias. Depois toque em "Criar datas das rodadas".</p>
    <h2>Pelada avulsa</h2>
    <form class="acoes-linha" data-avulsa><input name="data" type="date" aria-label="Data da avulsa" value="${hojeISO()}"><button class="botao botao-pequeno" type="submit">Criar avulsa</button></form>
    <p class="ajuda">A lista da avulsa abre na hora e segue as mesmas regras.</p>
    <h2>Próximas peladas</h2>
    <ul class="lista-fin">${rods.data.map((x) => `<li><span>${esc(titulo(x))}</span><a href="#/lista/gerenciar/${x.id}">Lista</a>
      <button class="botao botao-secundario botao-pequeno" data-cancelar="${x.id}">Cancelar</button></li>`).join('') || '<li class="ajuda">Nenhuma.</li>'}</ul>`;
  ctx.el.querySelectorAll('[data-gerar]').forEach((b) => b.addEventListener('click', async () => {
    b.disabled = true;
    const res = await ctx.sb.rpc('gerar_calendario', { p_ano: Number(b.dataset.gerar) });
    adminCalendario(ctx, res.error ? aviso('erro', msgErro(res.error)) : aviso('ok', `${res.data} data(s) criada(s).`));
  }));
  ctx.el.querySelector('[data-temporada]').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const f = ev.target;
    const ano = Number(f.ano.value); const intervalo = Number(f.intervalo.value);
    if (!ano || !f.primeira.value || !intervalo) { adminCalendario(ctx, aviso('erro', 'Preencha ano, 1ª rodada e intervalo.')); return; }
    if (Number(f.primeira.value.slice(0, 4)) !== ano) { adminCalendario(ctx, aviso('erro', 'A 1ª rodada tem de ser no mesmo ano.')); return; }
    const res = await ctx.sb.from('temporadas').insert({ ano, primeira_rodada: f.primeira.value, intervalo_dias: intervalo, eh_teste: false });
    adminCalendario(ctx, res.error ? aviso('erro', msgErro(res.error)) : aviso('ok', `Temporada ${ano} criada.`));
  });
  ctx.el.querySelector('[data-avulsa]').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const res = await ctx.sb.rpc('criar_avulsa', { p_data: ev.target.data.value });
    adminCalendario(ctx, res.error ? aviso('erro', msgErro(res.error)) : aviso('ok', 'Avulsa criada; a lista já está aberta.'));
  });
  ctx.el.querySelectorAll('[data-cancelar]').forEach((b) => b.addEventListener('click', async () => {
    const motivo = prompt('Cancelar esta pelada? As cobranças dela são canceladas e todos da lista recebem aviso.\n\nMotivo (opcional):', '');
    if (motivo === null) return;
    const res = await ctx.sb.rpc('cancelar_rodada', { p_rodada: Number(b.dataset.cancelar), p_motivo: motivo || null });
    adminCalendario(ctx, res.error ? aviso('erro', msgErro(res.error)) : aviso('ok', 'Pelada cancelada.'));
  }));
}

export const ROTAS_ADMIN_LISTA = { lista: adminLista, calendario: adminCalendario };

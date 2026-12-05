// Telas públicas (fase 3): início, rodadas e súmulas, classificação, artilharia,
// goleiros, cartões, jogadores, ficha individual e caixa.
import {
  carregarTemporadas, carregarTemporada, carregarCaixa, estatisticas, classificar, nomeDe,
  resultadoDoLado, aproveitamento, formatarData, dinheiro, MESES, limparCache,
} from './dados.js';
import { cartaoProxima } from './lista.js';
import { selo } from './times.js';
import { urlFoto, formFotoRodada } from './fotos.js';
import { graficoBarras, graficoLinha, barrasHorizontais, ativarGraficos } from './graficos.js';

const capitao = (d, r, lado) => {
  const p = r.part.find((x) => x.lado === lado && x.capitao);
  return p ? nomeDe(d, p.jogador_id, p.convidado_de) : null;
};

function fotoVencedor(ctx, d, r) {
  const url = urlFoto(ctx.sb, r.foto);
  if (!url) return '';
  const venc = r.placar_a === r.placar_b ? null : (r.placar_a > r.placar_b ? r.uniforme_a : r.uniforme_b);
  const leg = venc ? `Time vencedor: ${d.unif.get(venc)?.nome || ''}` : 'Empate';
  return `<figure class="foto-rodada"><img src="${esc(url)}" alt="${esc(leg)} na rodada ${r.numero}" loading="lazy"><figcaption>${esc(leg)} · rodada ${r.numero}</figcaption></figure>`;
}

let temporadas = null;
const filtro = { ano: null, mes: '', ate: '', jogador: '' };

function esc(v) {
  return String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
const RES = { V: ['res-v', 'Vitória'], E: ['res-e', 'Empate'], D: ['res-d', 'Derrota'] };
const resultadoTag = (r) => (r ? `<span class="res ${RES[r][0]}" title="${RES[r][1]}"><span aria-hidden="true">${r}</span><span class="sr">${RES[r][1]}</span></span>` : '');

async function preparar(ctx) {
  if (!temporadas) temporadas = await carregarTemporadas(ctx.sb);
  if (!filtro.ano) {
    // começa pela temporada mais nova que já tem rodada confirmada
    for (const t of temporadas) {
      const d = await carregarTemporada(ctx.sb, t.ano);
      if (d.confirmadas.length) { filtro.ano = t.ano; return d; }
    }
    filtro.ano = temporadas[0]?.ano;
  }
  const d = await carregarTemporada(ctx.sb, filtro.ano);
  dataLimite = filtro.ate ? (d.rod.get(Number(filtro.ate))?.data || '') : '';
  return d;
}

function barraFiltros(d, { mes = true, ate = true, jogador = false } = {}) {
  const meses = [...new Set(d.confirmadas.map((r) => Number(r.data.slice(5, 7))))];
  const t = temporadas.find((x) => x.ano === filtro.ano);
  const nomeRod = (r) => `${r.tipo === 'avulsa' ? 'Avulsa' : `R${r.numero}`} · ${formatarData(r.data)}`;
  const quem = jogador ? [...new Set(d.confirmadas.flatMap((r) => r.part.map((p) => p.jogador_id)))]
    .map((id) => ({ id, nome: d.jog.get(id)?.nome_exibicao || '?' })).sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR')) : [];
  return `
    <form class="filtros" data-filtros>
      <label>Temporada
        <select name="ano">${temporadas.map((x) => `<option value="${x.ano}" ${x.ano === filtro.ano ? 'selected' : ''}>${x.ano}${x.eh_teste ? ' (teste)' : ''}</option>`).join('')}</select>
      </label>
      ${mes ? `<label>Mês
        <select name="mes"><option value="">Todos</option>${meses.map((m) => `<option value="${m}" ${String(m) === filtro.mes ? 'selected' : ''}>${MESES[m - 1]}</option>`).join('')}</select>
      </label>` : ''}
      ${ate ? `<label>Até a rodada
        <select name="ate"><option value="">Todas</option>${d.confirmadas.slice().reverse().map((r) => `<option value="${r.id}" ${String(r.id) === filtro.ate ? 'selected' : ''}>${esc(nomeRod(r))}</option>`).join('')}</select>
      </label>` : ''}
      ${jogador ? `<label>Jogador
        <select name="jogador"><option value="">Todos</option>${quem.map((j) => `<option value="${j.id}" ${String(j.id) === filtro.jogador ? 'selected' : ''}>${esc(j.nome)}</option>`).join('')}</select>
      </label>` : ''}
    </form>
    ${t?.eh_teste ? '<p class="ajuda">Temporada de teste: dados importados das planilhas para conferência.</p>' : ''}`;
}

function ligarFiltros(ctx) {
  const f = ctx.el.querySelector('[data-filtros]');
  if (!f) return;
  f.addEventListener('change', (ev) => {
    const trocouAno = ev.target.name === 'ano';
    filtro.ano = Number(f.ano.value);
    filtro.mes = f.mes && !trocouAno ? f.mes.value : '';
    filtro.ate = f.ate && !trocouAno ? f.ate.value : '';
    filtro.jogador = f.jogador && !trocouAno ? f.jogador.value : '';
    ctx.redesenhar();
  });
}

let dataLimite = '';   // data da rodada escolhida em "Até a rodada" (preenchida em preparar)
const porMes = () => (r) => (!filtro.mes || Number(r.data.slice(5, 7)) === Number(filtro.mes)) && (!dataLimite || r.data <= dataLimite);

function tabela(legenda, cab, linhas, vazio = 'Nada para mostrar neste período.') {
  if (!linhas.length) return `<p class="ajuda">${vazio}</p>`;
  return `<div class="tabela-rolagem"><table class="tabela">
    <caption class="sr">${esc(legenda)}</caption>
    <thead><tr>${cab.map(([t, num]) => `<th scope="col" class="${num ? 'num' : ''}">${t}</th>`).join('')}</tr></thead>
    <tbody>${linhas.join('')}</tbody></table></div>`;
}
const td = (v, num) => `<td class="${num ? 'num' : ''}">${v}</td>`;
const linkJogador = (id, nome) => `<a href="#/jogador/${id}">${esc(nome)}</a>`;

// ---------- placar (a única parte ousada) ----------
function placar(d, r, { titulo = true } = {}) {
  const ua = d.unif.get(r.uniforme_a) || { nome: 'Time A', cor_real: '#555555', cor_texto: '#FFFFFF' };
  const ub = d.unif.get(r.uniforme_b) || { nome: 'Time B', cor_real: '#555555', cor_texto: '#FFFFFF' };
  const time = (u, gols, lado) => {
    const cap = capitao(d, r, lado);
    return `<div class="time" style="--cor:${u.cor_real};--texto:${u.cor_texto}">
      <span class="time-nome">${esc(u.nome)}</span><span class="gols">${gols ?? '–'}</span>
      ${cap ? `<span class="time-cap">cap. ${esc(cap)}</span>` : ''}</div>`;
  };
  return `<section class="placar" aria-label="Rodada ${r.numero}: ${esc(ua.nome)} ${r.placar_a} a ${r.placar_b} ${esc(ub.nome)}">
    ${titulo ? `<div class="faixa">Rodada ${r.numero} · ${formatarData(r.data, { weekday: 'short', day: '2-digit', month: '2-digit' })}</div>` : ''}
    <div class="placar-times">${time(ua, r.placar_a, 'A')}<span class="x" aria-hidden="true">×</span>${time(ub, r.placar_b, 'B')}</div>
  </section>`;
}

// Destaque do torneio no Início: placar dos times, campeão e foto
function destaqueTorneio(ctx, d, r) {
  const lados = r.times === 3 ? ['A', 'B', 'C'] : ['A', 'B'];
  const uni = { A: r.uniforme_a, B: r.uniforme_b, C: r.uniforme_c };
  const gols = { A: r.placar_a, B: r.placar_b, C: r.placar_c };
  const camp = r.campeao && d.unif.get(uni[r.campeao]);
  const time = (L) => {
    const u = d.unif.get(uni[L]) || { nome: `Time ${L}`, cor_real: '#555555', cor_texto: '#FFFFFF' };
    return `<div class="time" style="--cor:${u.cor_real};--texto:${u.cor_texto}">
      <span class="time-nome">${r.campeao === L ? '🏆 ' : ''}${esc(u.nome)}</span><span class="gols">${gols[L] ?? 0}</span></div>`;
  };
  const url = urlFoto(ctx.sb, r.foto);
  return `<h2 class="sr">Torneio de fim de ano</h2>
    <section class="placar" aria-label="Torneio de fim de ano: ${lados.map((L) => `${esc(d.unif.get(uni[L])?.nome || L)} ${gols[L] ?? 0}`).join(', ')}">
      <div class="faixa">Torneio de fim de ano · ${formatarData(r.data, { weekday: 'short', day: '2-digit', month: '2-digit' })}</div>
      <div class="placar-times${lados.length === 3 ? ' tres' : ''}">${lados.map(time).join('<span class="x" aria-hidden="true">×</span>')}</div>
    </section>
    ${camp ? `<p><strong class="campeao-tag">🏆 Campeão: ${esc(camp.nome)}</strong></p>` : ''}
    ${url ? `<figure class="foto-rodada"><img src="${esc(url)}" alt="Time campeão do torneio" loading="lazy"><figcaption>Campeão do torneio${camp ? ` · ${esc(camp.nome)}` : ''}</figcaption></figure>` : ''}
    <p><a href="#/rodada/${r.id}">Ver a súmula do torneio</a></p>`;
}

// ---------- telas ----------
async function telaInicio(ctx) {
  const d = await preparar(ctx);
  const ultima = d.confirmadas.at(-1);
  const torneio = d.torneios.at(-1);
  const mostraTorneio = torneio && (!ultima || torneio.data >= ultima.data);
  const s = estatisticas(d);
  const mens = [...s.values()].filter((x) => x.categoria === 'mensalista' && x.jogosMens > 0);
  const top = (chave, campo) => classificar(mens, chave).slice(0, 5)
    .map((x) => `<li><span class="pos">${x.pos}º</span> ${linkJogador(x.id, x.nome)} <strong>${x[campo]}</strong></li>`).join('');
  let caixa = '';
  if (ctx.logado) {
    try {
      const c = await carregarCaixa(ctx.sb);
      caixa = `<h2>Caixa</h2><p>Saldo em caixa: <strong>${dinheiro(c.caixa.saldo)}</strong>. <a href="#/caixa">Ver o caixa</a></p>`;
    } catch { caixa = ''; }
  }
  let proxima = '';
  try { proxima = await cartaoProxima(ctx.sb); } catch { proxima = ''; }
  ctx.el.innerHTML = `
    <h1>Pelada Brilhos F.C.</h1>
    ${proxima}
    ${mostraTorneio ? destaqueTorneio(ctx, d, torneio) : ''}
    ${ultima ? `<h2 class="sr">Última rodada</h2>${placar(d, ultima)}${fotoVencedor(ctx, d, ultima)}<p><a href="#/rodada/${ultima.id}">Ver a súmula da rodada ${ultima.numero}</a></p>` : '<p>Nenhuma rodada confirmada ainda.</p>'}
    <div class="duas-colunas">
      <section><h2>Classificação</h2><ol class="top">${top((x) => [x.pontosMens], 'pontosMens')}</ol><a href="#/classificacao">Classificação completa</a></section>
      <section><h2>Artilharia</h2><ol class="top">${top((x) => [x.golsMens], 'golsMens')}</ol><a href="#/artilharia">Artilharia completa</a></section>
    </div>
    ${caixa}
    ${ctx.logado ? '' : '<p><a class="botao" href="#/entrar">Entrar</a></p>'}`;
}

async function telaRodadas(ctx) {
  const d = await preparar(ctx);
  const jogou = (r) => !filtro.jogador || r.part.some((p) => String(p.jogador_id) === filtro.jogador);
  const lista = d.confirmadas.filter(porMes()).filter(jogou).slice().reverse();
  const torneios = d.torneios.slice().reverse().map((r) => {
    const camp = r.campeao && d.unif.get({ A: r.uniforme_a, B: r.uniforme_b, C: r.uniforme_c }[r.campeao]);
    return `<li><a href="#/rodada/${r.id}"><span class="rod-num">🏆</span><span class="rod-data">${formatarData(r.data)}</span>
      <span class="rod-placar"><strong>Torneio de fim de ano</strong>${camp ? ` · campeão: ${esc(camp.nome)}` : ''}</span></a></li>`;
  }).join('');
  ctx.el.innerHTML = `<h1>Rodadas</h1>${barraFiltros(d, { jogador: true })}
    ${filtro.jogador ? `<p class="ajuda">${lista.length} rodada(s) com ${esc(d.jog.get(Number(filtro.jogador))?.nome_exibicao || '')}.</p>` : ''}
    ${torneios ? `<ul class="lista-rodadas">${torneios}</ul>` : ''}
    <ul class="lista-rodadas">${lista.map((r) => {
      const ua = d.unif.get(r.uniforme_a); const ub = d.unif.get(r.uniforme_b);
      return `<li><a href="#/rodada/${r.id}"><span class="rod-num">R${r.numero}</span>
        <span class="rod-data">${formatarData(r.data)}</span>
        <span class="rod-placar">${esc(ua?.nome)} <strong>${r.placar_a} × ${r.placar_b}</strong> ${esc(ub?.nome)}
          ${capitao(d, r, 'A') || capitao(d, r, 'B') ? `<small class="rod-cap">Capitães: ${esc(capitao(d, r, 'A') || '—')} × ${esc(capitao(d, r, 'B') || '—')}</small>` : ''}</span></a></li>`;
    }).join('') || '<li class="ajuda">Nenhuma rodada neste período.</li>'}</ul>`;
  ligarFiltros(ctx);
}

async function telaRodada(ctx, id) {
  const d = await preparar(ctx);
  const r = d.rod.get(Number(id));
  if (!r) { ctx.el.innerHTML = '<h1>Rodada</h1><p>Rodada não encontrada.</p>'; return; }
  if (r.tipo === 'torneio') { telaTorneio(ctx, d, r, id); return; }
  const idx = d.confirmadas.indexOf(r);
  const ant = d.confirmadas[idx - 1]; const prox = d.confirmadas[idx + 1];
  const lado = (L, golsContra) => {
    const u = d.unif.get(L === 'A' ? r.uniforme_a : r.uniforme_b);
    const ps = r.part.filter((p) => p.lado === L).sort((a, b) => (b.funcao === 'goleiro') - (a.funcao === 'goleiro') || b.capitao - a.capitao || b.gols - a.gols);
    const linhas = ps.map((p) => `<li>
        ${linkJogador(p.jogador_id, nomeDe(d, p.jogador_id, p.convidado_de))}
        ${p.funcao === 'goleiro' ? '<span class="tag">goleiro</span>' : ''}${p.capitao ? '<span class="tag">capitão</span>' : ''}
        ${p.gols ? `<span class="gols-j" aria-label="${p.gols} gol${p.gols > 1 ? 's' : ''}">⚽ ${p.gols}</span>` : ''}
        ${p.amarelos ? `<span class="cartao amarelo" aria-label="${p.amarelos} amarelo">${p.amarelos > 1 ? p.amarelos : ''}</span>` : ''}
        ${p.vermelhos ? `<span class="cartao vermelho" aria-label="${p.vermelhos} vermelho">${p.vermelhos > 1 ? p.vermelhos : ''}</span>` : ''}
      </li>`).join('');
    return `<section class="sumula-time" style="--cor:${u?.cor_real || '#555'}">
      <h2>${esc(u?.nome || `Time ${L}`)} <span class="res-txt">${RES[resultadoDoLado(r, L)][1]}</span></h2>
      <ul>${linhas}${golsContra ? `<li class="ajuda">Gol contra a favor: ${golsContra}</li>` : ''}</ul></section>`;
  };
  const presenca = r.part.filter((p) => !p.lado);
  const diretoria = ctx.perfil?.papel === 'diretoria';
  ctx.el.innerHTML = `
    <p><a href="#/rodadas">← Rodadas</a></p>
    ${placar(d, r)}
    ${fotoVencedor(ctx, d, r)}
    ${diretoria ? '<div data-foto-rodada-alvo></div>' : ''}
    <div class="duas-colunas">${lado('A', r.gols_contra_a)}${lado('B', r.gols_contra_b)}</div>
    ${presenca.length ? `<h2>Presença (sem jogar)</h2><p>${presenca.map((p) => linkJogador(p.jogador_id, nomeDe(d, p.jogador_id, p.convidado_de))).join(', ')}</p>` : ''}
    <nav class="paginacao" aria-label="Outras rodadas">
      ${ant ? `<a href="#/rodada/${ant.id}">← Rodada ${ant.numero}</a>` : '<span></span>'}
      ${prox ? `<a href="#/rodada/${prox.id}">Rodada ${prox.numero} →</a>` : ''}
    </nav>`;
  const alvoFoto = ctx.el.querySelector('[data-foto-rodada-alvo]');
  if (alvoFoto) {
    formFotoRodada(ctx, r, alvoFoto, () => { limparCache(); telaRodada(ctx, id); });
  }
}

// Torneio de fim de ano: 2 ou 3 times, gols de cada um e o campeão (não conta na classificação)
function telaTorneio(ctx, d, r, id) {
  const lados = r.times === 3 ? ['A', 'B', 'C'] : ['A', 'B'];
  const uni = { A: r.uniforme_a, B: r.uniforme_b, C: r.uniforme_c };
  const gols = { A: r.placar_a, B: r.placar_b, C: r.placar_c };
  const contra = { A: r.gols_contra_a, B: r.gols_contra_b, C: r.gols_contra_c };
  const time = (L) => {
    const u = d.unif.get(uni[L]);
    const ps = r.part.filter((p) => p.lado === L).sort((a, b) => (b.funcao === 'goleiro') - (a.funcao === 'goleiro') || b.capitao - a.capitao || b.gols - a.gols);
    return `<section class="sumula-time" style="--cor:${u?.cor_real || '#555'}">
      <h2>${r.campeao === L ? '🏆 ' : ''}${esc(u?.nome || `Time ${L}`)} <span class="res-txt">${gols[L] ?? 0} gols${r.campeao === L ? ' · campeão' : ''}</span></h2>
      <ul>${ps.map((p) => `<li>${linkJogador(p.jogador_id, nomeDe(d, p.jogador_id, p.convidado_de))}
        ${p.funcao === 'goleiro' ? '<span class="tag">goleiro</span>' : ''}${p.capitao ? '<span class="tag">capitão</span>' : ''}
        ${p.gols ? `<span class="gols-j" aria-label="${p.gols} gol${p.gols > 1 ? 's' : ''}">⚽ ${p.gols}</span>` : ''}
        ${p.amarelos ? `<span class="cartao amarelo" aria-label="${p.amarelos} amarelo">${p.amarelos > 1 ? p.amarelos : ''}</span>` : ''}
        ${p.vermelhos ? `<span class="cartao vermelho" aria-label="${p.vermelhos} vermelho">${p.vermelhos > 1 ? p.vermelhos : ''}</span>` : ''}</li>`).join('')}
        ${contra[L] ? `<li class="ajuda">Gol contra a favor: ${contra[L]}</li>` : ''}</ul></section>`;
  };
  const camp = r.campeao && d.unif.get(uni[r.campeao]);
  const diretoria = ctx.perfil?.papel === 'diretoria';
  ctx.el.innerHTML = `<p><a href="#/rodadas">← Rodadas</a></p>
    <div class="faixa">Torneio de fim de ano · ${formatarData(r.data, { weekday: 'short', day: '2-digit', month: '2-digit' })}</div>
    <p>${camp ? `<strong class="campeao-tag">🏆 Campeão: ${esc(camp.nome)}</strong>` : 'Campeão ainda não marcado.'} <span class="ajuda">Não conta na classificação da temporada.</span></p>
    ${r.foto ? `<figure class="foto-rodada"><img src="${esc(urlFoto(ctx.sb, r.foto))}" alt="Time campeão do torneio" loading="lazy"><figcaption>Campeão do torneio</figcaption></figure>` : ''}
    ${diretoria ? '<div data-foto-rodada-alvo></div>' : ''}
    <div class="duas-colunas">${lados.map(time).join('')}</div>`;
  const alvoFoto = ctx.el.querySelector('[data-foto-rodada-alvo]');
  if (alvoFoto) formFotoRodada(ctx, r, alvoFoto, () => { limparCache(); telaRodada(ctx, id); });
}

// Resumo da ficha para "Minha conta": números da temporada e link para a ficha completa
export async function resumoFicha(ctx, jogadorId) {
  const d = await preparar(ctx);
  const j = d.jog.get(Number(jogadorId));
  if (!j) return '';
  const s = estatisticas(d);
  const x = s.get(j.id);
  const link = `<p><a class="botao botao-secundario" href="#/jogador/${j.id}">Ver ficha completa</a></p>`;
  if (!x) return `<h2>Minha ficha · ${filtro.ano}</h2><p>Sem jogos em ${filtro.ano}.</p>${link}`;
  const mens = [...s.values()].filter((y) => y.categoria === 'mensalista' && y.jogosMens > 0);
  const pos = classificar(mens, (y) => [y.pontosMens, y.vMens, y.golsMens]).find((y) => y.id === j.id)?.pos;
  const art = classificar(mens.filter((y) => y.golsMens > 0), (y) => [y.golsMens]).find((y) => y.id === j.id)?.pos;
  return `<h2>Minha ficha · ${filtro.ano}</h2>
    <dl class="numeros">
      ${pos ? `<div><dt>Classificação</dt><dd>${pos}º</dd></div>` : ''}
      <div><dt>Pontos</dt><dd>${x.pontos}</dd></div>
      <div><dt>Jogos</dt><dd>${x.jogos}</dd></div>
      <div><dt>Gols</dt><dd>${x.gols}${art ? ` <small>(${art}º)</small>` : ''}</dd></div>
      <div><dt>V / E / D</dt><dd>${x.v} / ${x.e} / ${x.d}</dd></div>
      <div><dt>Aproveitamento</dt><dd>${aproveitamento(x.pontos, x.jogos)}%</dd></div>
    </dl>${link}`;
}

async function telaClassificacao(ctx) {
  const d = await preparar(ctx);
  const s = estatisticas(d, porMes());
  const lista = classificar([...s.values()].filter((x) => x.categoria === 'mensalista' && x.jogosMens > 0),
    (x) => [x.pontosMens, x.vMens, x.golsMens]);
  ctx.el.innerHTML = `<h1>Classificação</h1>${barraFiltros(d)}
    <p class="ajuda">Só mensalistas. Presença 1 ponto, vitória +3, empate +1. Desempate: vitórias, depois gols.</p>
    ${tabela('Classificação dos mensalistas',
      [['Pos.', 1], ['Jogador'], ['Pts', 1], ['J', 1], ['V', 1], ['E', 1], ['D', 1], ['Aprov.', 1], ['Gols', 1]],
      lista.map((x) => `<tr>${td(`${x.pos}º`, 1)}${td(linkJogador(x.id, x.nome))}${td(`<strong>${x.pontosMens}</strong>`, 1)}${td(x.jogosMens, 1)}${td(x.vMens, 1)}${td(x.eMens, 1)}${td(x.dMens, 1)}${td(`${aproveitamento(x.pontosMens, x.jogosMens)}%`, 1)}${td(x.golsMens, 1)}</tr>`))}`;
  ligarFiltros(ctx);
}

async function telaArtilharia(ctx) {
  const d = await preparar(ctx);
  const s = estatisticas(d, porMes());
  const lista = classificar([...s.values()].filter((x) => x.categoria === 'mensalista' && x.golsMens > 0), (x) => [x.golsMens]);
  ctx.el.innerHTML = `<h1>Artilharia</h1>${barraFiltros(d)}<p class="ajuda">Só mensalistas.</p>
    ${tabela('Artilharia dos mensalistas', [['Pos.', 1], ['Jogador'], ['Gols', 1], ['Jogos', 1], ['Média', 1]],
      lista.map((x) => `<tr>${td(`${x.pos}º`, 1)}${td(linkJogador(x.id, x.nome))}${td(`<strong>${x.golsMens}</strong>`, 1)}${td(x.jogosMens, 1)}${td((x.golsMens / (x.jogosMens || 1)).toFixed(2).replace('.', ','), 1)}</tr>`))}`;
  ligarFiltros(ctx);
}

async function telaGoleiros(ctx) {
  const d = await preparar(ctx);
  const s = estatisticas(d, porMes());
  const lista = classificar([...s.values()].filter((x) => x.categoria === 'goleiro' && x.gk.jogos > 0), (x) => [x.pontos, -x.gk.sofridos]);
  ctx.el.innerHTML = `<h1>Goleiros</h1>${barraFiltros(d)}<p class="ajuda">Goleiros da pelada. Gols sofridos contam só os jogos no gol.</p>
    ${tabela('Goleiros', [['Pos.', 1], ['Goleiro'], ['Pts', 1], ['J', 1], ['V', 1], ['E', 1], ['D', 1], ['Gols sofridos', 1], ['Média', 1]],
      lista.map((x) => `<tr>${td(`${x.pos}º`, 1)}${td(linkJogador(x.id, x.nome))}${td(`<strong>${x.pontos}</strong>`, 1)}${td(x.gk.jogos, 1)}${td(x.v, 1)}${td(x.e, 1)}${td(x.d, 1)}${td(x.gk.sofridos, 1)}${td((x.gk.sofridos / x.gk.jogos).toFixed(1).replace('.', ','), 1)}</tr>`))}`;
  ligarFiltros(ctx);
}

async function telaCartoes(ctx) {
  const d = await preparar(ctx);
  const s = estatisticas(d, porMes());
  const lista = classificar([...s.values()].filter((x) => x.amarelos + x.vermelhos > 0), (x) => [x.vermelhos, x.amarelos]);
  const susp = d.suspensoes.filter((x) => d.rod.has(x.rodada_origem_id));
  ctx.el.innerHTML = `<h1>Cartões</h1>${barraFiltros(d)}
    ${tabela('Cartões', [['Jogador'], ['Amarelos', 1], ['Vermelhos', 1]],
      lista.map((x) => `<tr>${td(linkJogador(x.id, x.nome))}${td(x.amarelos, 1)}${td(x.vermelhos, 1)}</tr>`), 'Nenhum cartão neste período.')}
    <h2>Suspensões</h2>
    ${susp.length ? `<ul>${susp.map((x) => `<li>${linkJogador(x.jogador_id, nomeDe(d, x.jogador_id))}: ${x.jogos} jogo(s), rodada ${d.rod.get(x.rodada_origem_id)?.numero} · ${x.situacao === 'em_julgamento' ? 'em julgamento' : 'decidida'}</li>`).join('')}</ul>` : '<p class="ajuda">Nenhuma suspensão registrada.</p>'}`;
  ligarFiltros(ctx);
}

async function telaJogadores(ctx) {
  const d = await preparar(ctx);
  const todos = [...d.jog.values()];
  const membros = todos.filter((j) => ['mensalista', 'goleiro'].includes(j.categoria_atual))
    .sort((a, b) => a.nome_exibicao.localeCompare(b.nome_exibicao, 'pt-BR'));
  const outros = todos.filter((j) => !membros.includes(j)).sort((a, b) => a.nome_exibicao.localeCompare(b.nome_exibicao, 'pt-BR'));
  const item = (j) => `<li data-nome="${esc(j.nome_exibicao.toLowerCase())} ${esc((j.apelido || '').toLowerCase())}">
    <a href="#/jogador/${j.id}">${j.numero_camisa != null ? `<span class="numero">${j.numero_camisa}</span>` : '<span class="numero vazio"></span>'}${esc(j.nome_exibicao)}</a>
    ${j.categoria_atual === 'goleiro' ? '<span class="tag">goleiro</span>' : ''}</li>`;
  ctx.el.innerHTML = `<h1>Jogadores</h1>
    <div class="campo"><label for="busca">Procurar jogador</label><input id="busca" type="search" autocomplete="off"></div>
    <h2>Mensalistas e goleiros (${membros.length})</h2><ul class="lista-jogadores" data-lista>${membros.map(item).join('')}</ul>
    <details><summary>Convidados e ex-membros (${outros.length})</summary><ul class="lista-jogadores" data-lista>${outros.map(item).join('')}</ul></details>`;
  ctx.el.querySelector('#busca').addEventListener('input', (ev) => {
    const t = ev.target.value.trim().toLowerCase();
    ctx.el.querySelectorAll('[data-lista] li').forEach((li) => { li.hidden = t && !li.dataset.nome.includes(t); });
  });
}

async function telaFicha(ctx, id) {
  const d = await preparar(ctx);
  const j = d.jog.get(Number(id));
  if (!j) { ctx.el.innerHTML = '<h1>Jogador</h1><p>Jogador não encontrado.</p>'; return; }
  const x = estatisticas(d).get(j.id);
  const cat = { mensalista: 'Mensalista', goleiro: 'Goleiro', convidado: 'Convidado', saiu: 'Saiu da pelada' }[j.categoria_atual] || '';
  if (!x) {
    ctx.el.innerHTML = `<p><a href="#/jogadores">← Jogadores</a></p><h1>${esc(j.nome_exibicao)}</h1><p>${cat}. Sem jogos em ${filtro.ano}.</p>`;
    return;
  }
  const seq = x.linha.filter((l) => l.resultado).slice(-10);
  ctx.el.innerHTML = `
    <p><a href="#/jogadores">← Jogadores</a></p>
    <div class="ficha-topo">${j.foto ? `<img class="foto-ficha" src="${esc(urlFoto(ctx.sb, j.foto))}" alt="Foto de ${esc(j.nome_exibicao)}" width="96" height="96">` : ''}${j.numero_camisa != null ? `<span class="numero grande">${j.numero_camisa}</span>` : ''}
      <div><h1>${esc(j.nome_exibicao)}</h1><p class="ajuda">${cat}${j.apelido && j.apelido.toUpperCase() !== j.nome_exibicao ? ` · ${esc(j.apelido)}` : ''} · temporada ${filtro.ano}</p>${j.time_coracao ? `<p>${selo(j.time_coracao)}</p>` : ''}</div></div>
    <dl class="numeros">
      <div><dt>Pontos</dt><dd>${x.pontos}</dd></div>
      <div><dt>Jogos</dt><dd>${x.jogos}</dd></div>
      <div><dt>Gols</dt><dd>${x.gols}</dd></div>
      <div><dt>V / E / D</dt><dd>${x.v} / ${x.e} / ${x.d}</dd></div>
      <div><dt>Aproveitamento</dt><dd>${aproveitamento(x.pontos, x.jogos)}%</dd></div>
      <div><dt>Presença</dt><dd>${Math.round((x.jogos / d.confirmadas.length) * 100)}%</dd></div>
      ${x.capitao.jogos ? `<div><dt>Capitão</dt><dd>${x.capitao.v} vitórias em ${x.capitao.jogos}</dd></div>` : ''}
      ${x.gk.jogos ? `<div><dt>Gols sofridos</dt><dd>${x.gk.sofridos} em ${x.gk.jogos}</dd></div>` : ''}
      ${x.amarelos + x.vermelhos ? `<div><dt>Cartões</dt><dd>${x.amarelos} amarelo · ${x.vermelhos} vermelho</dd></div>` : ''}
    </dl>
    ${seq.length ? `<h2>Últimos jogos</h2><p class="sequencia">${seq.map((l) => resultadoTag(l.resultado)).join('')}</p>` : ''}
    <h2>Rodada a rodada</h2>
    ${tabela(`Jogos de ${j.nome_exibicao}`, [['Rodada'], ['Data'], ['Resultado'], ['Gols', 1], ['Pts', 1]],
      x.linha.slice().reverse().map((l) => `<tr>${td(`<a href="#/rodada/${l.rodada.id}">R${l.rodada.numero}</a>`)}${td(formatarData(l.rodada.data))}${td(l.resultado ? `${resultadoTag(l.resultado)} ${l.rodada.placar_a}×${l.rodada.placar_b}` : 'só presença')}${td(l.p.gols, 1)}${td(l.pontos, 1)}</tr>`))}`;
}

async function telaCaixa(ctx) {
  if (!ctx.logado) {
    ctx.el.innerHTML = '<h1>Caixa</h1><p>O caixa da pelada só aparece para quem está logado.</p><p><a class="botao" href="#/entrar">Entrar</a></p>';
    return;
  }
  const c = await carregarCaixa(ctx.sb);
  const nomes = { mensalidade: 'Mensalidades', manutencao: 'Manutenção', avulsa: 'Avulsas', convidado: 'Convidados', multa: 'Multas', outro: 'Outros' };
  ctx.el.innerHTML = `<h1>Caixa</h1>
    <dl class="numeros">
      <div><dt>Entradas</dt><dd>${dinheiro(c.caixa.entradas)}</dd></div>
      <div><dt>Saídas</dt><dd>${dinheiro(c.caixa.saidas)}</dd></div>
      <div><dt>Saldo</dt><dd><strong>${dinheiro(c.caixa.saldo)}</strong></dd></div>
    </dl>
    <h2>A receber</h2>
    ${c.aReceber.length ? tabela('Valores a receber', [['Tipo'], ['Valor', 1], ['Pessoas', 1]],
      c.aReceber.map((r) => `<tr>${td(nomes[r.tipo] || r.tipo)}${td(dinheiro(r.valor), 1)}${td(r.pessoas, 1)}</tr>`)) : '<p>Nada a receber.</p>'}
    <p class="ajuda">Só totais, sem nomes. Cada peladeiro vê a própria situação em "Minha conta".
    O financeiro de 2026 (temporada de teste) não foi importado; o caixa começa a valer em 2027.</p>
    <h2>Gráficos do caixa</h2><div data-graficos-caixa><p class="ajuda">Carregando…</p></div>`;

  const [mov, rec] = await Promise.all([
    ctx.sb.from('v_movimento_mensal_publico').select('mes, tipo, categoria, valor').order('mes'),
    ctx.sb.from('v_a_receber_mensal').select('mes, valor, pessoas').order('mes'),
  ]);
  const alvo = ctx.el.querySelector('[data-graficos-caixa]');
  if (mov.error || rec.error) { alvo.innerHTML = '<p class="ajuda">Não consegui carregar os gráficos.</p>'; return; }
  const mesTxt = (iso) => `${MESES[Number(iso.slice(5, 7)) - 1].slice(0, 3)}/${iso.slice(2, 4)}`;
  const porMesSaldo = new Map();
  for (const m of mov.data) porMesSaldo.set(m.mes, (porMesSaldo.get(m.mes) || 0) + (m.tipo === 'entrada' ? 1 : -1) * Number(m.valor));
  let acumulado = 0;
  const saldo = [...porMesSaldo.keys()].sort().map((k) => { acumulado += porMesSaldo.get(k); return { rotulo: mesTxt(k), valor: acumulado, dica: `${mesTxt(k)}: saldo ${dinheiro(acumulado)}` }; });
  const somaCat = (tipo, nomesCat) => {
    const s = new Map();
    for (const m of mov.data.filter((x) => x.tipo === tipo)) s.set(m.categoria, (s.get(m.categoria) || 0) + Number(m.valor));
    return [...s.entries()].sort((a, b) => b[1] - a[1]).map(([k, v]) => ({ rotulo: nomesCat[k] || k, valor: v }));
  };
  const CAT = { pagamentos: 'Pagamentos', patrocinio: 'Patrocínio', venda_uniforme: 'Venda de uniforme', outro: 'Outro', campo: 'Campo', arbitro: 'Árbitro', bola: 'Bola', gelo_agua: 'Gelo/água', cerveja: 'Cerveja', uniforme: 'Uniforme', reparo: 'Reparo' };
  const receber = rec.data.map((r) => ({ rotulo: mesTxt(r.mes), valor: Number(r.valor), dica: `${mesTxt(r.mes)}: ${dinheiro(r.valor)} de ${r.pessoas} pessoa(s)` }));
  alvo.innerHTML = `
    ${graficoLinha({ titulo: 'Evolução do saldo (fim de cada mês)', dados: saldo, cor: COR_AZUL, formato: (v) => dinheiro(v).replace(',00', '') })}
    <div class="duas-colunas">
      ${barrasHorizontais({ titulo: 'Entradas por categoria', dados: somaCat('entrada', CAT), cor: COR_AZUL, formato: dinheiro })}
      ${barrasHorizontais({ titulo: 'Saídas por categoria', dados: somaCat('saida', CAT), cor: COR_BORDO, formato: dinheiro })}
    </div>
    ${graficoBarras({ titulo: 'Total a receber por mês (vencido)', dados: receber, cor: COR_AZUL, formato: (v) => dinheiro(v).replace(',00', '') })}`;
  ativarGraficos(alvo);
}

// ---------- Estatísticas ----------
const COR_AZUL = '#2B4C9A';
const COR_BORDO = '#B3263A';
const COR_VERDE = '#2E9E4F';

async function telaEstatisticas(ctx) {
  const d = await preparar(ctx);
  const filtroR = porMes();
  const rods = d.confirmadas.filter(filtroR);
  const s = estatisticas(d, filtroR);
  const todos = [...s.values()];
  const mens = todos.filter((x) => x.categoria === 'mensalista' && x.jogosMens > 0);

  const assid = classificar(mens, (x) => [x.jogosMens]);
  const caps = classificar(todos.filter((x) => x.capitao.jogos > 0), (x) => [x.capitao.v, -x.capitao.jogos]);

  const artRodada = rods.slice().reverse().map((r) => {
    const max = Math.max(0, ...r.part.map((p) => p.gols));
    const nomes = max ? r.part.filter((p) => p.gols === max).map((p) => nomeDe(d, p.jogador_id, p.convidado_de)) : [];
    return { r, max, nomes };
  });

  const uni = new Map();
  for (const r of rods) {
    for (const [lado, cod] of [['A', r.uniforme_a], ['B', r.uniforme_b]]) {
      if (!cod) continue;
      const u = uni.get(cod) || { cod, jogos: 0, v: 0, e: 0, d: 0, gp: 0, gc: 0 };
      const res = resultadoDoLado(r, lado);
      u.jogos += 1; u[res.toLowerCase()] += 1;
      u.gp += lado === 'A' ? r.placar_a : r.placar_b; u.gc += lado === 'A' ? r.placar_b : r.placar_a;
      uni.set(cod, u);
    }
  }

  const goleada = rods.reduce((m, r) => (Math.abs(r.placar_a - r.placar_b) > (m ? Math.abs(m.placar_a - m.placar_b) : -1) ? r : m), null);
  const maisGols = rods.reduce((m, r) => (r.placar_a + r.placar_b > (m ? m.placar_a + m.placar_b : -1) ? r : m), null);
  let recordeJog = null;
  for (const r of rods) for (const p of r.part) if (!recordeJog || p.gols > recordeJog.p.gols) recordeJog = { r, p };

  const golsRodada = rods.map((r) => ({ rotulo: `R${r.numero}`, valor: r.placar_a + r.placar_b, dica: `Rodada ${r.numero} (${formatarData(r.data)}): ${r.placar_a} × ${r.placar_b}` }));
  const media = rods.length ? (golsRodada.reduce((a, b) => a + b.valor, 0) / rods.length).toFixed(1).replace('.', ',') : '0';

  ctx.el.innerHTML = `<h1>Estatísticas</h1>${barraFiltros(d)}
    <dl class="numeros">
      <div><dt>Rodadas</dt><dd>${rods.length}</dd></div>
      <div><dt>Gols</dt><dd>${golsRodada.reduce((a, b) => a + b.valor, 0)}</dd></div>
      <div><dt>Média por rodada</dt><dd>${media}</dd></div>
    </dl>
    ${graficoBarras({ titulo: 'Gols por rodada', dados: golsRodada, cor: COR_VERDE })}

    <h2>Recordes</h2>
    <ul class="lista-fin">
      ${goleada ? `<li><span>Maior goleada</span><span><a href="#/rodada/${goleada.id}">R${goleada.numero}: ${goleada.placar_a} × ${goleada.placar_b}</a></span></li>` : ''}
      ${maisGols ? `<li><span>Rodada com mais gols</span><span><a href="#/rodada/${maisGols.id}">R${maisGols.numero}: ${maisGols.placar_a + maisGols.placar_b} gols</a></span></li>` : ''}
      ${recordeJog?.p.gols ? `<li><span>Mais gols numa rodada</span><span>${linkJogador(recordeJog.p.jogador_id, nomeDe(d, recordeJog.p.jogador_id, recordeJog.p.convidado_de))}: ${recordeJog.p.gols} (R${recordeJog.r.numero})</span></li>` : ''}
    </ul>

    <h2>Assiduidade</h2><p class="ajuda">Mensalistas: rodadas com presença no período.</p>
    ${tabela('Assiduidade', [['Pos.', 1], ['Jogador'], ['Presenças', 1], ['%', 1]],
      assid.map((x) => `<tr>${td(`${x.pos}º`, 1)}${td(linkJogador(x.id, x.nome))}${td(x.jogosMens, 1)}${td(`${Math.round((x.jogosMens / (rods.length || 1)) * 100)}%`, 1)}</tr>`))}

    <h2>Capitães</h2>
    ${tabela('Capitães', [['Pos.', 1], ['Capitão'], ['Vitórias', 1], ['Jogos', 1], ['Vit./jogo', 1]],
      caps.map((x) => `<tr>${td(`${x.pos}º`, 1)}${td(linkJogador(x.id, x.nome))}${td(x.capitao.v, 1)}${td(x.capitao.jogos, 1)}${td((x.capitao.v / x.capitao.jogos).toFixed(2).replace('.', ','), 1)}</tr>`))}

    <h2>Desempenho por uniforme</h2>
    ${tabela('Desempenho por uniforme', [['Uniforme'], ['J', 1], ['V', 1], ['E', 1], ['D', 1], ['Gols pró', 1], ['Gols contra', 1]],
      [...uni.values()].filter((u) => !['amarelo', 'preto'].includes(u.cod)).sort((a, b) => b.jogos - a.jogos).map((u) => `<tr>${td(esc(d.unif.get(u.cod)?.nome || u.cod))}${td(u.jogos, 1)}${td(u.v, 1)}${td(u.e, 1)}${td(u.d, 1)}${td(u.gp, 1)}${td(u.gc, 1)}</tr>`))}

    <h2>Artilheiro de cada rodada</h2>
    ${tabela('Artilheiro de cada rodada', [['Rodada'], ['Artilheiro'], ['Gols', 1]],
      artRodada.filter((a) => a.max > 0).map((a) => `<tr>${td(`<a href="#/rodada/${a.r.id}">R${a.r.numero}</a> · ${formatarData(a.r.data)}`)}${td(esc(a.nomes.join(', ')))}${td(a.max, 1)}</tr>`))}`;
  ligarFiltros(ctx);
  ativarGraficos(ctx.el);
}

// ---------- Premiação ----------
async function telaPremiacao(ctx) {
  const d = await preparar(ctx);
  const s = estatisticas(d);
  const todos = [...s.values()];
  const total = d.confirmadas.length;
  const t = temporadas.find((x) => x.ano === filtro.ano);
  const mens = todos.filter((x) => x.categoria === 'mensalista' && x.jogosMens > 0);
  const regulares = mens.filter((x) => x.jogosMens >= total / 2);
  const gks = todos.filter((x) => x.categoria === 'goleiro' && x.gk.jogos > 0);
  const vencedores = (lista, chave) => classificar(lista, chave).filter((x) => x.pos === 1);

  const premio = (titulo, ganhadores, valor, nota = '') => {
    if (!ganhadores.length) return '';
    const g = ganhadores[0]; const j = d.jog.get(g.id);
    const foto = j?.foto ? `<img class="foto-ficha" src="${esc(urlFoto(ctx.sb, j.foto))}" alt="" width="72" height="72">` : '';
    return `<li class="premio"><div class="faixa">${esc(titulo)}</div>
      <div class="premio-corpo">${foto}<div><p class="premio-nome">${ganhadores.map((x) => linkJogador(x.id, x.nome)).join(' e ')}</p>
      <p class="premio-valor">${esc(valor(g))}</p>${nota ? `<p class="ajuda">${esc(nota)}</p>` : ''}</div></div></li>`;
  };
  const goleada = d.confirmadas.reduce((m, r) => (Math.abs(r.placar_a - r.placar_b) > (m ? Math.abs(m.placar_a - m.placar_b) : -1) ? r : m), null);

  ctx.el.innerHTML = `<h1>Premiação</h1>${barraFiltros(d, { mes: false, ate: false })}
    ${t?.total_rodadas && total < t.total_rodadas ? `<p class="aviso aviso-info">Parcial: ${total} de ${t.total_rodadas} rodadas confirmadas.</p>` : ''}
    <ol class="premios">
      ${premio('Campeão de pontos', vencedores(mens, (x) => [x.pontosMens, x.vMens]), (x) => `${x.pontosMens} pontos em ${x.jogosMens} jogos`)}
      ${premio('Artilheiro', vencedores(mens.filter((x) => x.golsMens > 0), (x) => [x.golsMens]), (x) => `${x.golsMens} gols`)}
      ${premio('Melhor goleiro', vencedores(gks, (x) => [x.pontos, -x.gk.sofridos / x.gk.jogos]), (x) => `${x.pontos} pontos · ${(x.gk.sofridos / x.gk.jogos).toFixed(1).replace('.', ',')} gols sofridos por jogo`)}
      ${premio('Mais assíduo', vencedores(mens, (x) => [x.jogosMens]), (x) => `${x.jogosMens} de ${total} rodadas`)}
      ${premio('Melhor aproveitamento', vencedores(regulares, (x) => [aproveitamento(x.pontosMens, x.jogosMens)]), (x) => `${aproveitamento(x.pontosMens, x.jogosMens)}%`, 'Entre quem jogou pelo menos metade das rodadas.')}
      ${premio('Capitão vencedor', vencedores(todos.filter((x) => x.capitao.v > 0), (x) => [x.capitao.v, -x.capitao.jogos]), (x) => `${x.capitao.v} vitórias em ${x.capitao.jogos} jogos como capitão`)}
      ${premio('Disciplina', vencedores(regulares, (x) => [-(x.amarelos + 3 * x.vermelhos), x.jogosMens]), (x) => `${x.amarelos} amarelo(s), ${x.vermelhos} vermelho(s) em ${x.jogosMens} jogos`, 'Menos cartões entre quem jogou pelo menos metade das rodadas.')}
    </ol>
    ${goleada ? `<p>Maior goleada da temporada: <a href="#/rodada/${goleada.id}">rodada ${goleada.numero}, ${goleada.placar_a} × ${goleada.placar_b}</a>.</p>` : ''}`;
  ligarFiltros(ctx);
}

export const ROTAS_PUBLICAS = {
  '/': telaInicio,
  '/estatisticas': telaEstatisticas,
  '/premiacao': telaPremiacao,
  '/rodadas': telaRodadas,
  '/rodada': telaRodada,
  '/classificacao': telaClassificacao,
  '/artilharia': telaArtilharia,
  '/goleiros': telaGoleiros,
  '/cartoes': telaCartoes,
  '/jogadores': telaJogadores,
  '/jogador': telaFicha,
  '/caixa': telaCaixa,
};

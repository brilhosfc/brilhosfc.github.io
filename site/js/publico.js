// Telas públicas (fase 3): início, rodadas e súmulas, classificação, artilharia,
// goleiros, cartões, jogadores, ficha individual e caixa.
import {
  carregarTemporadas, carregarTemporada, carregarCaixa, estatisticas, classificar, nomeDe,
  resultadoDoLado, aproveitamento, formatarData, dinheiro, MESES, limparCache,
} from './dados.js';
import { cartaoProxima } from './lista.js';
import { urlFoto, formFotoRodada } from './fotos.js';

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
const filtro = { ano: null, mes: '' };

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
  return carregarTemporada(ctx.sb, filtro.ano);
}

function barraFiltros(d, { mes = true } = {}) {
  const meses = [...new Set(d.confirmadas.map((r) => Number(r.data.slice(5, 7))))];
  const t = temporadas.find((x) => x.ano === filtro.ano);
  return `
    <form class="filtros" data-filtros>
      <label>Temporada
        <select name="ano">${temporadas.map((x) => `<option value="${x.ano}" ${x.ano === filtro.ano ? 'selected' : ''}>${x.ano}${x.eh_teste ? ' (teste)' : ''}</option>`).join('')}</select>
      </label>
      ${mes ? `<label>Mês
        <select name="mes"><option value="">Todos</option>${meses.map((m) => `<option value="${m}" ${String(m) === filtro.mes ? 'selected' : ''}>${MESES[m - 1]}</option>`).join('')}</select>
      </label>` : ''}
    </form>
    ${t?.eh_teste ? '<p class="ajuda">Temporada de teste: dados importados das planilhas para conferência.</p>' : ''}`;
}

function ligarFiltros(ctx) {
  const f = ctx.el.querySelector('[data-filtros]');
  if (!f) return;
  f.addEventListener('change', () => {
    filtro.ano = Number(f.ano.value);
    filtro.mes = f.mes ? f.mes.value : '';
    ctx.redesenhar();
  });
}

const porMes = () => (r) => !filtro.mes || Number(r.data.slice(5, 7)) === Number(filtro.mes);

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

// ---------- telas ----------
async function telaInicio(ctx) {
  const d = await preparar(ctx);
  const ultima = d.confirmadas.at(-1);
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
  const lista = d.confirmadas.filter(porMes()).slice().reverse();
  ctx.el.innerHTML = `<h1>Rodadas</h1>${barraFiltros(d)}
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
    ${tabela('Goleiros', [['Pos.', 1], ['Goleiro'], ['Pts', 1], ['J', 1], ['Gols sofridos', 1], ['Média', 1], ['Sem sofrer gol', 1]],
      lista.map((x) => `<tr>${td(`${x.pos}º`, 1)}${td(linkJogador(x.id, x.nome))}${td(`<strong>${x.pontos}</strong>`, 1)}${td(x.gk.jogos, 1)}${td(x.gk.sofridos, 1)}${td((x.gk.sofridos / x.gk.jogos).toFixed(1).replace('.', ','), 1)}${td(x.gk.semSofrer, 1)}</tr>`))}`;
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
      <div><h1>${esc(j.nome_exibicao)}</h1><p class="ajuda">${cat}${j.apelido && j.apelido.toUpperCase() !== j.nome_exibicao ? ` · ${esc(j.apelido)}` : ''} · temporada ${filtro.ano}</p></div></div>
    <dl class="numeros">
      <div><dt>Pontos</dt><dd>${x.pontos}</dd></div>
      <div><dt>Jogos</dt><dd>${x.jogos}</dd></div>
      <div><dt>Gols</dt><dd>${x.gols}</dd></div>
      <div><dt>V / E / D</dt><dd>${x.v} / ${x.e} / ${x.d}</dd></div>
      <div><dt>Aproveitamento</dt><dd>${aproveitamento(x.pontos, x.jogos)}%</dd></div>
      <div><dt>Presença</dt><dd>${Math.round((x.jogos / d.confirmadas.length) * 100)}%</dd></div>
      ${x.capitao.jogos ? `<div><dt>Capitão</dt><dd>${x.capitao.v} vitórias em ${x.capitao.jogos}</dd></div>` : ''}
      ${x.gk.jogos ? `<div><dt>Gols sofridos</dt><dd>${x.gk.sofridos} em ${x.gk.jogos} (${x.gk.semSofrer} sem sofrer)</dd></div>` : ''}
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
    O financeiro de 2026 (temporada de teste) não foi importado; o caixa começa a valer em 2027.</p>`;
}

export const ROTAS_PUBLICAS = {
  '/': telaInicio,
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

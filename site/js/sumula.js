// Fase 6 — súmula pelo site (diretoria): times, gols, cartões, capitães, goleiros,
// placar automático, confirmação, correção com histórico, suspensões e foto do vencedor.
import { formatarData, limparCache } from './dados.js';
import { abasAdmin } from './financeiro.js';
import { formFotoRodada } from './fotos.js';

function esc(v) {
  return String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
const aviso = (tipo, t) => `<div class="aviso aviso-${tipo}" role="${tipo === 'erro' ? 'alert' : 'status'}">${esc(t)}</div>`;
const msgErro = (e) => e?.message || String(e || 'Algo deu errado.');
const hojeISO = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
const titulo = (r) => `${r.tipo === 'avulsa' ? 'Avulsa' : `Rodada ${r.numero}`} · ${formatarData(r.data)}${r.estado === 'confirmada' ? ' ✓' : ''}`;
const ORDEM = { A: 0, B: 1, P: 2, F: 3 };

let est = null;   // estado da súmula em edição

async function carregar(ctx) {
  const { data: rods, error } = await ctx.sb.from('rodadas')
    .select('id, numero, tipo, data, estado').in('estado', ['agendada', 'em_andamento', 'confirmada'])
    .lte('data', hojeISO()).order('data', { ascending: false }).limit(40);
  if (error) throw error;
  if (!rods.length) return null;
  const alvo = rods.find((x) => String(x.id) === String(ctx.param2)) || rods.find((x) => x.estado !== 'confirmada') || rods[0];
  const [rod, part, ins, jog, unif, susp] = await Promise.all([
    ctx.sb.from('rodadas').select('*').eq('id', alvo.id).single(),
    ctx.sb.from('participacoes').select('jogador_id, lado, funcao, capitao, gols, amarelos, vermelhos, convidado_de').eq('rodada_id', alvo.id),
    ctx.sb.from('inscricoes').select('jogador_id, papel, convidado_de, presenca, posicao').eq('rodada_id', alvo.id).eq('situacao', 'ativa'),
    ctx.sb.from('v_jogadores_publico').select('id, nome_exibicao, apelido, categoria_atual').order('nome_exibicao').limit(5000),
    ctx.sb.from('uniformes').select('codigo, nome, cor_real, cor_texto'),
    ctx.sb.from('suspensoes').select('id, jogador_id, jogos, situacao, observacao').eq('rodada_origem_id', alvo.id),
  ]);
  const erro = rod.error || part.error || ins.error || jog.error || unif.error || susp.error;
  if (erro) throw erro;
  const jogadores = new Map(jog.data.map((j) => [j.id, j]));
  const pool = new Map();
  for (const p of part.data) {
    pool.set(p.jogador_id, { ...p, lado: p.lado || 'P' });
  }
  for (const i of ins.data) {
    if (pool.has(i.jogador_id)) continue;
    pool.set(i.jogador_id, {
      jogador_id: i.jogador_id, lado: 'F', funcao: i.papel === 'goleiro' ? 'goleiro' : 'linha', capitao: false,
      gols: 0, amarelos: 0, vermelhos: 0, convidado_de: i.convidado_de, ausente: i.presenca === 'ausente', reserva: i.posicao === 'reserva',
    });
  }
  return {
    rods, rodada: rod.data, pool, jogadores, unif: unif.data, susp: susp.data,
    uniA: rod.data.uniforme_a || 'bordo', uniB: rod.data.uniforme_b || 'marinho',
    contraA: rod.data.gols_contra_a || 0, contraB: rod.data.gols_contra_b || 0,
  };
}

const nomeDe = (id, convDe) => {
  const j = est.jogadores.get(id); const h = convDe && est.jogadores.get(convDe);
  const n = j?.nome_exibicao || '?';
  return h && !n.includes('(') ? `${n} (${h.apelido || h.nome_exibicao})` : n;
};
const nomeUni = (c) => est.unif.find((u) => u.codigo === c)?.nome || c;
const placar = (lado) => [...est.pool.values()].filter((p) => p.lado === lado).reduce((s, p) => s + p.gols, 0) + (lado === 'A' ? est.contraA : est.contraB);

function stepper(campo, rotulo, valor) {
  return `<span class="stepper"><span class="rot">${rotulo}</span>
    <button type="button" data-menos="${campo}" aria-label="Menos ${rotulo}">−</button><output>${valor}</output>
    <button type="button" data-mais="${campo}" aria-label="Mais ${rotulo}">+</button></span>`;
}

function linha(p) {
  const nome = nomeDe(p.jogador_id, p.convidado_de);
  const rot = { A: nomeUni(est.uniA), B: nomeUni(est.uniB), P: 'Presença', F: 'Não jogou' };
  const dados = (p.lado === 'A' || p.lado === 'B') ? `<div class="sj-dados">
      ${stepper('gols', 'Gols', p.gols)}${stepper('amarelos', 'Amarelo', p.amarelos)}${stepper('vermelhos', 'Vermelho', p.vermelhos)}
      <label class="chk"><input type="checkbox" data-campo="goleiro" ${p.funcao === 'goleiro' ? 'checked' : ''}> Goleiro</label>
      <label class="chk"><input type="checkbox" data-campo="capitao" ${p.capitao ? 'checked' : ''}> Capitão</label>
    </div>` : '';
  const corLado = p.lado === 'A' || p.lado === 'B' ? est.unif.find((u) => u.codigo === (p.lado === 'A' ? est.uniA : est.uniB))?.cor_real : null;
  return `<li class="sj sj-${p.lado}" data-j="${p.jogador_id}" ${corLado ? `style="--cor-lado:${corLado}"` : ''}>
      <div class="sj-topo"><span class="sj-nome">${esc(nome)}${p.ausente ? ' <span class="tag">ausente</span>' : ''}${p.reserva ? ' <span class="tag">reserva</span>' : ''}</span>
        <span class="seg" role="group" aria-label="Onde ${esc(nome)} jogou">${['A', 'B', 'P', 'F'].map((k) => `<button type="button" data-lado="${k}" aria-pressed="${p.lado === k}">${esc(rot[k])}</button>`).join('')}</span>
      </div>${dados}</li>`;
}

function desenharLista(ctx) {
  const lista = [...est.pool.values()].sort((a, b) => ORDEM[a.lado] - ORDEM[b.lado]
    || (b.funcao === 'goleiro') - (a.funcao === 'goleiro') || nomeDe(a.jogador_id).localeCompare(nomeDe(b.jogador_id), 'pt-BR'));
  const n = (l) => lista.filter((p) => p.lado === l).length;
  ctx.el.querySelector('[data-lista-sumula]').innerHTML = lista.map(linha).join('') || '<li class="ajuda">Ninguém na lista desta pelada. Inclua os jogadores abaixo.</li>';
  ctx.el.querySelector('[data-placar-a]').textContent = placar('A');
  ctx.el.querySelector('[data-placar-b]').textContent = placar('B');
  ctx.el.querySelector('[data-contagem]').textContent = `${nomeUni(est.uniA)}: ${n('A')} · ${nomeUni(est.uniB)}: ${n('B')} · presença: ${n('P')} · não jogou: ${n('F')}`;
  ctx.el.querySelector('[data-contra-a]').textContent = est.contraA;
  ctx.el.querySelector('[data-contra-b]').textContent = est.contraB;
}

function descreverHistorico(h) {
  const a = h.antes || {}; const d = h.depois || {};
  const ladoTxt = (l) => (l ? `time ${l === 'A' ? nomeUni(est.uniA) : nomeUni(est.uniB)}` : 'presença');
  if (h.tabela === 'participacoes') {
    const nome = nomeDe(Number(d.jogador_id || a.jogador_id));
    if (h.operacao === 'INSERT') return `Incluiu ${nome} (${ladoTxt(d.lado)})`;
    if (h.operacao === 'DELETE') return `Tirou ${nome} (${ladoTxt(a.lado)})`;
    const mud = [];
    for (const [k, rot] of [['gols', 'gols'], ['amarelos', 'amarelos'], ['vermelhos', 'vermelhos']]) if (a[k] !== d[k]) mud.push(`${rot} ${a[k]} → ${d[k]}`);
    if (a.capitao !== d.capitao) mud.push(d.capitao ? 'virou capitão' : 'deixou de ser capitão');
    if (a.funcao !== d.funcao) mud.push(d.funcao === 'goleiro' ? 'virou goleiro' : 'saiu do gol');
    return mud.length ? `${nome}: ${mud.join(', ')}` : null;
  }
  const mud = [];
  if (a.estado !== d.estado && d.estado === 'confirmada') mud.push('Confirmou a súmula');
  if (a.placar_a !== d.placar_a || a.placar_b !== d.placar_b) mud.push(`Placar ${a.placar_a ?? '–'}×${a.placar_b ?? '–'} → ${d.placar_a}×${d.placar_b}`);
  if (a.foto !== d.foto) mud.push(d.foto ? 'Enviou foto do time vencedor' : 'Tirou a foto');
  if (a.uniforme_a !== d.uniforme_a || a.uniforme_b !== d.uniforme_b) mud.push(`Uniformes: ${nomeUni(d.uniforme_a)} × ${nomeUni(d.uniforme_b)}`);
  return mud.length ? mud.join(' · ') : null;
}

async function historico(ctx, r) {
  const [h1, h2, perfis] = await Promise.all([
    ctx.sb.from('historico_alteracoes').select('tabela, operacao, antes, depois, por, em').eq('tabela', 'rodadas').eq('registro_id', String(r.id)).not('por', 'is', null).order('em', { ascending: false }).limit(100),
    ctx.sb.from('historico_alteracoes').select('tabela, operacao, antes, depois, por, em').eq('tabela', 'participacoes')
      .or(`depois->>rodada_id.eq.${r.id},antes->>rodada_id.eq.${r.id}`).not('por', 'is', null).order('em', { ascending: false }).limit(300),
    ctx.sb.from('perfis').select('user_id, nome, email'),
  ]);
  if (h1.error || h2.error) return `<p class="ajuda">Não consegui ler o histórico.</p>`;
  const quem = new Map((perfis.data || []).map((p) => [p.user_id, p.nome || p.email]));
  const itens = [...h1.data, ...h2.data].sort((x, y) => y.em.localeCompare(x.em));
  const grupos = new Map();
  for (const h of itens) {
    const txt = descreverHistorico(h);
    if (!txt) continue;
    const chave = `${h.em.slice(0, 16)}|${h.por}`;
    if (!grupos.has(chave)) grupos.set(chave, { em: h.em, por: h.por, linhas: [] });
    grupos.get(chave).linhas.push(txt);
  }
  if (!grupos.size) return '<p class="ajuda">Nenhuma alteração feita pelo site ainda.</p>';
  return `<ul class="historico">${[...grupos.values()].map((g) => `<li><strong>${new Date(g.em).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })} · ${esc(quem.get(g.por) || 'diretoria')}</strong>
    <ul>${g.linhas.map((l) => `<li>${esc(l)}</li>`).join('')}</ul></li>`).join('')}</ul>`;
}

async function adminSumula(ctx, mensagem = '') {
  est = await carregar(ctx);
  if (!est) { ctx.el.innerHTML = `<h1>Súmula</h1>${abasAdmin('sumula')}${mensagem}<p>Nenhuma pelada até hoje para lançar.</p>`; return; }
  const r = est.rodada;
  const confirmada = r.estado === 'confirmada';
  const opcUni = (sel) => est.unif.map((u) => `<option value="${u.codigo}" ${u.codigo === sel ? 'selected' : ''}>${esc(u.nome)}</option>`).join('');
  const naoNaLista = [...est.jogadores.values()].filter((j) => !est.pool.has(j.id) && j.categoria_atual !== 'saiu');
  const membros = [...est.jogadores.values()].filter((j) => j.categoria_atual === 'mensalista');

  ctx.el.innerHTML = `<h1>Súmula</h1>${abasAdmin('sumula')}${mensagem}
    <form class="filtros"><label>Pelada<select data-rod>${est.rods.map((x) => `<option value="${x.id}" ${x.id === r.id ? 'selected' : ''}>${esc(titulo(x))}</option>`).join('')}</select></label></form>
    <p>${confirmada ? '<span class="status status-pago">✓ Confirmada</span> Correções ficam no histórico.' : r.estado === 'em_andamento' ? '<span class="status status-analise">⏳ Rascunho salvo</span>' : '<span class="status status-pendente">○ Ainda não lançada</span>'}</p>
    <section class="sumula-placar">
      <div class="lado"><select data-uni="A" aria-label="Uniforme do time A">${opcUni(est.uniA)}</select><span class="gols-grande" data-placar-a>0</span>
        <span class="stepper"><span class="rot">Gol contra a favor</span><button type="button" data-contra="A:-1" aria-label="Menos gol contra">−</button><output data-contra-a>0</output><button type="button" data-contra="A:1" aria-label="Mais gol contra">+</button></span></div>
      <span class="x" aria-hidden="true">×</span>
      <div class="lado"><select data-uni="B" aria-label="Uniforme do time B">${opcUni(est.uniB)}</select><span class="gols-grande" data-placar-b>0</span>
        <span class="stepper"><span class="rot">Gol contra a favor</span><button type="button" data-contra="B:-1" aria-label="Menos gol contra">−</button><output data-contra-b>0</output><button type="button" data-contra="B:1" aria-label="Mais gol contra">+</button></span></div>
    </section>
    <p class="ajuda" data-contagem></p>
    <p class="ajuda">Para cada um, escolha o time (ou Presença: ganha só o ponto de presença; ou Não jogou). O placar é a soma dos gols.</p>
    <ul class="sumula-edit" data-lista-sumula></ul>
    <h2>Incluir jogador</h2>
    <div class="acoes-linha">
      <select data-add aria-label="Jogador">${naoNaLista.map((j) => `<option value="${j.id}">${esc(j.nome_exibicao)}</option>`).join('')}</select>
      <button class="botao botao-secundario botao-pequeno" type="button" data-incluir>Incluir</button>
    </div>
    <div class="acoes-linha">
      <input data-conv-nome placeholder="Novo convidado" aria-label="Nome do novo convidado" maxlength="40">
      <select data-conv-host aria-label="Convidado de">${membros.map((j) => `<option value="${j.id}">${esc(j.nome_exibicao)}</option>`).join('')}</select>
      <button class="botao botao-secundario botao-pequeno" type="button" data-conv>Incluir convidado</button>
    </div>
    <div class="acoes-linha salvar-sumula">
      ${confirmada ? '<button class="botao" type="button" data-salvar="correcao">Salvar correções</button>'
        : '<button class="botao" type="button" data-salvar="confirmar">Confirmar súmula</button><button class="botao botao-secundario" type="button" data-salvar="rascunho">Salvar rascunho</button>'}
    </div>
    ${r.estado !== 'agendada' ? '<h2>Foto do time vencedor</h2><div data-foto-alvo></div>' : ''}
    ${est.susp.length ? `<h2>Cartão vermelho: suspensão</h2><ul class="lista-fin">${est.susp.map((s) => `<li><span><strong>${esc(nomeDe(s.jogador_id))}</strong><br><small>${s.situacao === 'em_julgamento' ? '⏳ em julgamento' : '✓ decidida'}</small></span>
        <label class="chk">Jogos <input type="number" min="0" max="20" value="${s.jogos}" data-susp-jogos="${s.id}" style="width:4.5rem"></label>
        <button class="botao botao-pequeno" type="button" data-susp="${s.id}">${s.situacao === 'em_julgamento' ? 'Decidir' : 'Atualizar'}</button></li>`).join('')}</ul>` : ''}
    <details><summary>Histórico de alterações</summary><div data-historico><p class="ajuda">Carregando…</p></div></details>`;
  desenharLista(ctx);

  const lista = ctx.el.querySelector('[data-lista-sumula]');
  lista.addEventListener('click', (ev) => {
    const li = ev.target.closest('[data-j]'); if (!li) return;
    const p = est.pool.get(Number(li.dataset.j));
    const b = ev.target.closest('button');
    if (b?.dataset.lado) {
      p.lado = b.dataset.lado;
      if (p.lado === 'P' || p.lado === 'F') { p.gols = 0; p.amarelos = 0; p.vermelhos = 0; p.capitao = false; if (p.lado === 'P') p.funcao = 'linha'; }
    } else if (b?.dataset.mais) p[b.dataset.mais] += 1;
    else if (b?.dataset.menos) p[b.dataset.menos] = Math.max(0, p[b.dataset.menos] - 1);
    else return;
    desenharLista(ctx);
  });
  lista.addEventListener('change', (ev) => {
    const li = ev.target.closest('[data-j]'); const campo = ev.target.dataset.campo; if (!li || !campo) return;
    const p = est.pool.get(Number(li.dataset.j));
    const mesmoLado = [...est.pool.values()].filter((x) => x.lado === p.lado && x !== p);
    if (campo === 'goleiro') { p.funcao = ev.target.checked ? 'goleiro' : 'linha'; if (ev.target.checked) mesmoLado.forEach((x) => { if (x.funcao === 'goleiro') x.funcao = 'linha'; }); }
    if (campo === 'capitao') { p.capitao = ev.target.checked; if (ev.target.checked) mesmoLado.forEach((x) => { x.capitao = false; }); }
    desenharLista(ctx);
  });
  ctx.el.querySelectorAll('[data-contra]').forEach((b) => b.addEventListener('click', () => {
    const [l, d] = b.dataset.contra.split(':');
    if (l === 'A') est.contraA = Math.max(0, est.contraA + Number(d)); else est.contraB = Math.max(0, est.contraB + Number(d));
    desenharLista(ctx);
  }));
  ctx.el.querySelectorAll('[data-uni]').forEach((s) => s.addEventListener('change', () => {
    if (s.dataset.uni === 'A') est.uniA = s.value; else est.uniB = s.value;
    desenharLista(ctx);
  }));
  ctx.el.querySelector('[data-rod]').addEventListener('change', (ev) => { location.hash = `#/admin/sumula/${ev.target.value}`; });
  ctx.el.querySelector('[data-incluir]').addEventListener('click', () => {
    const id = Number(ctx.el.querySelector('[data-add]').value);
    if (!id || est.pool.has(id)) return;
    const j = est.jogadores.get(id);
    est.pool.set(id, { jogador_id: id, lado: 'F', funcao: j.categoria_atual === 'goleiro' ? 'goleiro' : 'linha', capitao: false, gols: 0, amarelos: 0, vermelhos: 0, convidado_de: null });
    ctx.el.querySelector(`[data-add] option[value="${id}"]`)?.remove();
    desenharLista(ctx);
  });
  ctx.el.querySelector('[data-conv]').addEventListener('click', async () => {
    const nome = ctx.el.querySelector('[data-conv-nome]').value.trim();
    const host = Number(ctx.el.querySelector('[data-conv-host]').value);
    if (!nome) return;
    const existente = [...est.jogadores.values()].find((j) => j.nome_exibicao.toLowerCase() === nome.toLowerCase());
    let id = existente?.id;
    if (existente && ['mensalista', 'goleiro'].includes(existente.categoria_atual)) { alert('Esse nome é de um membro. Use "Incluir jogador".'); return; }
    if (!id) {
      const r2 = await ctx.sb.from('jogadores').insert({ nome_exibicao: nome, apelido: nome }).select('id, nome_exibicao, apelido').single();
      if (r2.error) { alert(msgErro(r2.error)); return; }
      id = r2.data.id; est.jogadores.set(id, { ...r2.data, categoria_atual: 'convidado' });
    }
    est.pool.set(id, { jogador_id: id, lado: 'F', funcao: 'linha', capitao: false, gols: 0, amarelos: 0, vermelhos: 0, convidado_de: host });
    ctx.el.querySelector('[data-conv-nome]').value = '';
    desenharLista(ctx);
  });
  ctx.el.querySelectorAll('[data-salvar]').forEach((b) => b.addEventListener('click', async () => {
    const modo = b.dataset.salvar;
    const jogs = [...est.pool.values()].filter((p) => p.lado !== 'F');
    if (modo === 'confirmar' && !confirm(`Confirmar a súmula com placar ${nomeUni(est.uniA)} ${placar('A')} × ${placar('B')} ${nomeUni(est.uniB)}? Os pontos entram na classificação.`)) return;
    b.disabled = true;
    const dados = {
      uniforme_a: est.uniA, uniforme_b: est.uniB, gols_contra_a: est.contraA, gols_contra_b: est.contraB,
      jogadores: jogs.map((p) => ({
        jogador_id: p.jogador_id, lado: p.lado === 'P' ? null : p.lado, funcao: p.lado === 'P' ? 'linha' : p.funcao,
        capitao: p.capitao, gols: p.gols, amarelos: p.amarelos, vermelhos: p.vermelhos, convidado_de: p.convidado_de,
      })),
    };
    const res = await ctx.sb.rpc('salvar_sumula', { p_rodada: r.id, p_dados: dados, p_confirmar: modo === 'confirmar' });
    if (res.error) { b.disabled = false; ctx.el.querySelector('.salvar-sumula').insertAdjacentHTML('afterend', aviso('erro', msgErro(res.error))); return; }
    limparCache();
    adminSumula({ ...ctx, param2: r.id }, aviso('ok', modo === 'confirmar' ? 'Súmula confirmada. Pontos computados.' : modo === 'correcao' ? 'Correções salvas.' : 'Rascunho salvo.'));
  }));
  ctx.el.querySelectorAll('[data-susp]').forEach((b) => b.addEventListener('click', async () => {
    const jogos = Number(ctx.el.querySelector(`[data-susp-jogos="${b.dataset.susp}"]`).value);
    const res = await ctx.sb.from('suspensoes').update({ jogos, situacao: 'decidida', decidido_por: ctx.sessao.user.id, decidido_em: new Date().toISOString() }).eq('id', Number(b.dataset.susp));
    adminSumula({ ...ctx, param2: r.id }, res.error ? aviso('erro', msgErro(res.error)) : aviso('ok', `Suspensão decidida: ${jogos} jogo(s).`));
  }));
  const alvoFoto = ctx.el.querySelector('[data-foto-alvo]');
  if (alvoFoto) formFotoRodada(ctx, r, alvoFoto, () => { limparCache(); adminSumula({ ...ctx, param2: r.id }, aviso('ok', 'Foto salva.')); });
  ctx.el.querySelector('[data-historico]').innerHTML = await historico(ctx, r);
}

export const ROTAS_ADMIN_SUMULA = { sumula: adminSumula };

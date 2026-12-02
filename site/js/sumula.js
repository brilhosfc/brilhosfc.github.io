// Fase 6 — súmula pelo site (diretoria), no formato da planilha do capitão:
// Marinho à esquerda, Bordô à direita e a lista de presença no meio. Arrasta cada
// jogador para o time (ou toca nas setas). Gols e cartões ficam ao lado do nome.
// Placar automático, confirmação, correção com histórico, suspensões e foto do vencedor.
import { formatarData, limparCache } from './dados.js';
import { abasAdmin } from './financeiro.js';
import { formFotoRodada } from './fotos.js';

function esc(v) {
  return String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
const aviso = (tipo, t) => `<div class="aviso aviso-${tipo}" role="${tipo === 'erro' ? 'alert' : 'status'}">${esc(t)}</div>`;
const msgErro = (e) => e?.message || String(e || 'Algo deu errado.');
const hojeISO = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
const titulo = (r) => `${r.tipo === 'avulsa' ? 'Avulsa' : r.tipo === 'torneio' ? 'Torneio' : `Rodada ${r.numero}`} · ${formatarData(r.data)}${r.estado === 'confirmada' ? ' ✓' : ''}`;
const MEMBRO = ['mensalista', 'goleiro', 'manutencao'];
const TIMES = ['A', 'B', 'C'];
const ehTime = (l) => TIMES.includes(l);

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
  for (const p of part.data) pool.set(p.jogador_id, { ...p, lado: p.lado || 'P' });
  for (const i of ins.data) {
    const ja = pool.get(i.jogador_id);
    if (ja) { ja.ausente = i.presenca === 'ausente'; continue; }
    pool.set(i.jogador_id, {
      jogador_id: i.jogador_id, lado: 'F', funcao: i.papel === 'goleiro' ? 'goleiro' : 'linha', capitao: false,
      gols: 0, amarelos: 0, vermelhos: 0, convidado_de: i.convidado_de, ausente: i.presenca === 'ausente', reserva: i.posicao === 'reserva',
    });
  }
  // Sempre Marinho × Bordô. Rodadas antigas guardam o uniforme de cada lado; o Marinho fica à esquerda.
  const uniA = rod.data.uniforme_a || 'marinho';
  const uniB = rod.data.uniforme_b || (uniA === 'bordo' ? 'marinho' : 'bordo');
  const esq = uniB === 'marinho' && uniA !== 'marinho' ? 'B' : 'A';
  // Torneio: 2 ou 3 times (o 3º com uniforme à escolha) e o campeão
  const torneio = rod.data.tipo === 'torneio';
  const uniC = rod.data.uniforme_c || (unif.data.find((u) => ![uniA, uniB].includes(u.codigo))?.codigo ?? 'amarelo');
  return {
    rods, rodada: rod.data, pool, jogadores, unif: unif.data, susp: susp.data,
    uniA, uniB, uniC, esq, dir: esq === 'A' ? 'B' : 'A',
    torneio, times: torneio ? (rod.data.times || 2) : 2, campeao: rod.data.campeao || '',
    contra: { A: rod.data.gols_contra_a || 0, B: rod.data.gols_contra_b || 0, C: rod.data.gols_contra_c || 0 },
  };
}

const nomeDe = (id, convDe) => {
  const j = est.jogadores.get(id); const h = convDe && est.jogadores.get(convDe);
  const n = j?.nome_exibicao || '?';
  return h && !n.includes('(') ? `${n} (${h.apelido || h.nome_exibicao})` : n;
};
const nomeUni = (c) => est.unif.find((u) => u.codigo === c)?.nome || c;
const uniDe = (lado) => ({ A: est.uniA, B: est.uniB, C: est.uniC }[lado]);
const timesAtivos = () => (est.times === 3 ? [est.esq, 'C', est.dir] : [est.esq, est.dir]);
const nomeLado = (lado) => nomeUni(uniDe(lado));
const placar = (lado) => [...est.pool.values()].filter((p) => p.lado === lado).reduce((s, p) => s + p.gols, 0) + (est.contra[lado] || 0);
const porNome = (a, b) => nomeDe(a.jogador_id).localeCompare(nomeDe(b.jogador_id), 'pt-BR');
const doLado = (lado) => [...est.pool.values()].filter((p) => p.lado === lado).sort(porNome);
// Em cada time: 1º o goleiro (pode ficar vago: a linha reveza), 2º o capitão, depois os demais
const goleiroDe = (lado) => [...est.pool.values()].find((p) => p.lado === lado && p.funcao === 'goleiro');
const capitaoDe = (lado) => [...est.pool.values()].find((p) => p.lado === lado && p.capitao);
const demaisDe = (lado) => doLado(lado).filter((p) => p.funcao !== 'goleiro' && !p.capitao);

// Põe o jogador num time (A/B), em "só presença" (P) ou de volta na lista (F).
// papel: 'gol' (vaga do goleiro), 'cap' (vaga do capitão) ou nada (demais jogadores).
function mover(id, lado, papel = '') {
  const p = est.pool.get(id);
  if (!p) return;
  const mudouLado = p.lado !== lado;
  if (!mudouLado && !papel && !ehTime(lado)) return;
  p.lado = lado;
  if (lado === 'P' || lado === 'F') { p.gols = 0; p.amarelos = 0; p.vermelhos = 0; p.capitao = false; }
  if (lado === 'P') p.funcao = 'linha';
  if (!ehTime(lado)) return;
  const outros = [...est.pool.values()].filter((x) => x.lado === lado && x !== p);
  if (papel === 'gol') {
    outros.forEach((x) => { if (x.funcao === 'goleiro') x.funcao = 'linha'; });
    p.funcao = 'goleiro'; p.capitao = false;
  } else if (papel === 'cap') {
    outros.forEach((x) => { x.capitao = false; });
    p.capitao = true; p.funcao = 'linha';
  } else if (!mudouLado) {
    p.funcao = 'linha'; p.capitao = false;          // largou entre os demais do mesmo time
  } else {
    p.capitao = false;                               // chegou de fora: goleiro inscrito vai para o gol se estiver vago
    if (p.funcao === 'goleiro' && outros.some((x) => x.funcao === 'goleiro')) p.funcao = 'linha';
  }
}

const tags = (p) => `${p.ausente ? ' <span class="tag">ausente</span>' : ''}${p.reserva ? ' <span class="tag">reserva</span>' : ''}`;

const LUVA = '<svg class="sm-luva" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 21v-3.2L4.3 13.6a1.6 1.6 0 0 1 2.6-1.9L8 13V5.5a1.5 1.5 0 0 1 3 0V11V3.8a1.5 1.5 0 0 1 3 0V11V4.8a1.5 1.5 0 0 1 3 0V11V7.3a1.5 1.5 0 0 1 3 0v7.2c0 2.1-.8 3.4-2 4.5V21Z"/><rect x="6.5" y="18.6" width="11.5" height="2.6" rx=".6" class="punho"/></svg>';

function linhaTime(p, papel = '') {
  const nome = nomeDe(p.jogador_id, p.convidado_de);
  const marca = papel === 'gol' ? `${LUVA}<span class="sr">Goleiro:</span>`
    : papel === 'cap' ? '<span class="sm-faixa" aria-hidden="true">C</span><span class="sr">Capitão:</span>' : '';
  const sair = papel === 'gol' ? `<button type="button" class="sm-x" data-sair="gol" aria-label="Tirar ${esc(nome)} do gol (continua no time)">×</button>`
    : papel === 'cap' ? `<button type="button" class="sm-x" data-sair="cap" aria-label="Tirar a faixa de capitão de ${esc(nome)} (continua no time)">×</button>`
      : `<button type="button" class="sm-x" data-para="F" aria-label="Tirar ${esc(nome)} do time">×</button>`;
  return `<li class="sm-j${papel ? ` sm-slot sm-slot-${papel}` : ''}" data-j="${p.jogador_id}"${papel ? ` data-zona="${p.lado}" data-papel="${papel}"` : ''}>
    <div class="sm-j-topo"><span class="sm-alca" data-arrastar title="Arraste para mudar de lugar" aria-hidden="true">⠿</span>
      ${marca}<span class="sm-nome">${esc(nome)}${tags(p)}</span>${sair}</div>
    <div class="sm-j-dados">
      <span class="sm-gols"><span aria-hidden="true">⚽</span>
        <button type="button" data-menos="gols" aria-label="Menos um gol de ${esc(nome)}">−</button>
        <output aria-label="Gols de ${esc(nome)}">${p.gols}</output>
        <button type="button" data-mais="gols" aria-label="Mais um gol de ${esc(nome)}">+</button></span>
      <button type="button" class="sm-cartao sm-am${p.amarelos ? ' tem' : ''}" data-cartao="amarelos" aria-label="Amarelos de ${esc(nome)}: ${p.amarelos}. Toque para mudar">${p.amarelos || ''}</button>
      <button type="button" class="sm-cartao sm-vm${p.vermelhos ? ' tem' : ''}" data-cartao="vermelhos" aria-label="Vermelho de ${esc(nome)}: ${p.vermelhos}. Toque para mudar">${p.vermelhos || ''}</button>
    </div></li>`;
}

// Vaga vazia de goleiro ou capitão: aceita arrastar e tem um seletor (para quem não arrasta)
function vagaVazia(lado, papel) {
  const cands = demaisDe(lado);
  const txt = papel === 'gol' ? `${LUVA}<span>Sem goleiro: a linha reveza</span>` : '<span class="sm-faixa" aria-hidden="true">C</span><span>Capitão</span>';
  const rotulo = papel === 'gol' ? `Escolher o goleiro do ${nomeLado(lado)}` : `Escolher o capitão do ${nomeLado(lado)}`;
  return `<li class="sm-slot sm-slot-${papel} sm-slot-vazio" data-zona="${lado}" data-papel="${papel}">
    <div class="sm-j-topo">${txt}</div>
    ${cands.length ? `<select data-escolher="${papel}" data-lado="${lado}" aria-label="${esc(rotulo)}"><option value="">Escolher…</option>
      ${cands.map((p) => `<option value="${p.jogador_id}">${esc(nomeDe(p.jogador_id, p.convidado_de))}</option>`).join('')}</select>` : ''}</li>`;
}

function chip(p, comX) {
  const nome = nomeDe(p.jogador_id, p.convidado_de);
  return `<li class="sm-chip" data-j="${p.jogador_id}" data-arrastar>
    <button type="button" data-para="${est.esq}" aria-label="Pôr ${esc(nome)} no ${esc(nomeLado(est.esq))}">◀</button>
    <span class="sm-nome">${p.funcao === 'goleiro' ? '🧤 ' : ''}${esc(nome)}${tags(p)}</span>
    ${comX ? `<button type="button" data-para="F" aria-label="Voltar ${esc(nome)} para a lista">×</button>` : ''}
    ${est.times === 3 ? `<button type="button" data-para="C" aria-label="Pôr ${esc(nome)} no ${esc(nomeLado('C'))}">▼</button>` : ''}
    <button type="button" data-para="${est.dir}" aria-label="Pôr ${esc(nome)} no ${esc(nomeLado(est.dir))}">▶</button></li>`;
}

function colunaTime(lado, lugar) {
  const u = est.unif.find((x) => x.codigo === uniDe(lado));
  const total = doLado(lado).length;
  const gol = goleiroDe(lado); const cap = capitaoDe(lado); const demais = demaisDe(lado);
  return `<section class="sm-time sm-${lugar}" data-zona="${lado}" style="--cor:${u?.cor_real || '#555'};--cor-txt:${u?.cor_texto || '#FFF'}" aria-label="Time ${esc(nomeLado(lado))}">
    <h2 class="sm-cab"><span>${est.torneio && est.campeao === lado ? '🏆 ' : ''}${esc(nomeLado(lado))}</span><span>${total} jog. · ${placar(lado)} gols</span></h2>
    <ul class="sm-lista">
      ${gol ? linhaTime(gol, 'gol') : vagaVazia(lado, 'gol')}
      ${cap ? linhaTime(cap, 'cap') : vagaVazia(lado, 'cap')}
      ${demais.map((p) => linhaTime(p)).join('') || '<li class="sm-vazio">Arraste os jogadores para cá</li>'}</ul></section>`;
}

function desenhar(ctx) {
  const meio = [...est.pool.values()].filter((p) => p.lado === 'F')
    .sort((a, b) => !!a.ausente - !!b.ausente || !!a.convidado_de - !!b.convidado_de || nomeDe(a.jogador_id).localeCompare(nomeDe(b.jogador_id), 'pt-BR'));
  const pres = doLado('P');
  const campo = ctx.el.querySelector('[data-campo]');
  campo.classList.toggle('sm-tres', est.times === 3);
  campo.innerHTML = `
    ${colunaTime(est.esq, 'esq')}
    <div class="sm-meio">
      <section class="sm-zona" data-zona="F" aria-label="Lista de presença">
        <h2 class="sm-cab sm-cab-meio"><span>Lista</span><span>${meio.length}</span></h2>
        <ul class="sm-chips">${meio.map((p) => chip(p, false)).join('') || '<li class="sm-vazio">Todos já estão nos times.</li>'}</ul>
        <p class="ajuda sm-dica">Quem ficar aqui não jogou: não entra na súmula nem ganha ponto.</p>
      </section>
      <section class="sm-zona sm-pres" data-zona="P" aria-label="Só presença">
        <h2 class="sm-cab sm-cab-meio"><span>Só presença</span><span>${pres.length}</span></h2>
        <ul class="sm-chips">${pres.map((p) => chip(p, true)).join('') || '<li class="sm-vazio">Veio mas não jogou? Arraste para cá: ganha só o ponto de presença.</li>'}</ul>
      </section>
    </div>
    ${colunaTime(est.dir, 'dir')}
    ${est.times === 3 ? colunaTime('C', 'c') : ''}`;
  for (const l of TIMES) {
    const out = ctx.el.querySelector(`[data-placar="${l}"]`);
    if (out) out.textContent = placar(l);
    const c = ctx.el.querySelector(`[data-contra-out="${l}"]`);
    if (c) c.textContent = est.contra[l];
  }
}

// ---------- Salvamento automático (rascunho) ----------
// Enquanto a súmula não está confirmada, cada mudança é salva sozinha depois de um instante.
// Assim dá para montar os times no começo da pelada e só lançar os gols no fim.
const auto = { timer: 0, salvando: false, denovo: false, ctx: null };

function dadosAtuais() {
  return {
    uniforme_a: est.uniA, uniforme_b: est.uniB, gols_contra_a: est.contra.A, gols_contra_b: est.contra.B,
    ...(est.torneio ? { times: est.times, uniforme_c: est.uniC, gols_contra_c: est.contra.C, campeao: est.campeao } : {}),
    jogadores: [...est.pool.values()].filter((p) => p.lado !== 'F').map((p) => ({
      jogador_id: p.jogador_id, lado: p.lado === 'P' ? null : p.lado, funcao: p.lado === 'P' ? 'linha' : p.funcao,
      capitao: p.capitao, gols: p.gols, amarelos: p.amarelos, vermelhos: p.vermelhos, convidado_de: p.convidado_de,
    })),
  };
}

function statusAuto(texto, erro = false) {
  const el = auto.ctx?.el.querySelector('[data-auto]');
  if (!el) return;
  el.textContent = texto;
  el.classList.toggle('status-devedor', erro);
}

async function salvarAuto() {
  const ctx = auto.ctx;
  auto.timer = 0;
  if (!ctx || !est || est.rodada.estado === 'confirmada') return;
  if (auto.salvando) { auto.denovo = true; return; }
  auto.salvando = true;
  statusAuto('Salvando…');
  const id = est.rodada.id;
  const res = await ctx.sb.rpc('salvar_sumula', { p_rodada: id, p_dados: dadosAtuais(), p_confirmar: false });
  auto.salvando = false;
  if (!est || est.rodada.id !== id) return;
  if (res.error) statusAuto(`⚠ Não salvou: ${msgErro(res.error)}`, true);
  else {
    est.rodada.estado = 'em_andamento';
    statusAuto(`✓ Rascunho salvo às ${new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}`);
  }
  if (auto.denovo) { auto.denovo = false; salvarAuto(); }
}

function salvarJa() { if (auto.timer) { clearTimeout(auto.timer); salvarAuto(); } }
window.addEventListener('hashchange', salvarJa);
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') salvarJa(); });

// Toda mudança feita na tela: redesenha e agenda o salvamento
function mudou(ctx) {
  desenhar(ctx);
  if (est.rodada.estado === 'confirmada') return;   // confirmada: correções só no botão
  clearTimeout(auto.timer);
  statusAuto('Alterações ainda não salvas…');
  auto.timer = setTimeout(salvarAuto, 1500);
}

// Arrastar com o dedo ou o mouse (Pointer Events: funciona no celular)
function ligarArrastar(ctx) {
  const campo = ctx.el.querySelector('[data-campo]');
  let d = null;
  const rolar = () => {
    if (!d?.ativo || !d.vy) { if (d) d.raf = 0; return; }
    window.scrollBy(0, d.vy * 12); d.raf = requestAnimationFrame(rolar);
  };
  const limpar = () => {
    if (!d) return;
    d.fantasma?.remove(); d.zona?.classList.remove('sm-sobre'); d.item.classList.remove('sm-arrastando');
    if (d.raf) cancelAnimationFrame(d.raf);
    d = null;
  };
  campo.addEventListener('pointerdown', (ev) => {
    const pega = ev.target.closest('[data-arrastar]');
    if (!pega || ev.target.closest('button') || ev.button > 0) return;
    const item = pega.closest('[data-j]');
    d = { id: Number(item.dataset.j), item, x0: ev.clientX, y0: ev.clientY, ativo: false };
    try { pega.setPointerCapture(ev.pointerId); } catch { /* sem captura, segue igual */ }
  });
  campo.addEventListener('pointermove', (ev) => {
    if (!d) return;
    if (!d.ativo) {
      if (Math.hypot(ev.clientX - d.x0, ev.clientY - d.y0) < 6) return;
      d.ativo = true;
      d.fantasma = document.createElement('div');
      d.fantasma.className = 'sm-fantasma';
      d.fantasma.textContent = nomeDe(d.id, est.pool.get(d.id)?.convidado_de);
      document.body.append(d.fantasma);
      d.item.classList.add('sm-arrastando');
    }
    ev.preventDefault();
    d.fantasma.style.transform = `translate(${ev.clientX}px, ${ev.clientY}px)`;
    const z = document.elementFromPoint(ev.clientX, ev.clientY)?.closest('[data-zona]') || null;
    if (z !== d.zona) { d.zona?.classList.remove('sm-sobre'); z?.classList.add('sm-sobre'); d.zona = z; }
    d.vy = ev.clientY < 70 ? -1 : ev.clientY > window.innerHeight - 70 ? 1 : 0;
    if (d.vy && !d.raf) d.raf = requestAnimationFrame(rolar);
  });
  campo.addEventListener('pointerup', () => {
    if (d?.ativo && d.zona) { mover(d.id, d.zona.dataset.zona, d.zona.dataset.papel || ''); limpar(); mudou(ctx); return; }
    limpar();
  });
  campo.addEventListener('pointercancel', limpar);

  // Toques: setas, ×, gols, cartões, goleiro e capitão
  campo.addEventListener('click', (ev) => {
    const b = ev.target.closest('button'); const li = ev.target.closest('[data-j]');
    if (!b || !li) return;
    const p = est.pool.get(Number(li.dataset.j));
    if (b.dataset.para) mover(p.jogador_id, b.dataset.para);
    else if (b.dataset.mais) p[b.dataset.mais] += 1;
    else if (b.dataset.menos) p[b.dataset.menos] = Math.max(0, p[b.dataset.menos] - 1);
    else if (b.dataset.cartao === 'amarelos') p.amarelos = (p.amarelos + 1) % 3;
    else if (b.dataset.cartao === 'vermelhos') p.vermelhos = (p.vermelhos + 1) % 2;
    else if (b.dataset.sair === 'gol') p.funcao = 'linha';
    else if (b.dataset.sair === 'cap') p.capitao = false;
    else return;
    const foco = b.getAttribute('aria-label')?.split(':')[0];
    mudou(ctx);
    // devolve o foco ao mesmo botão (quem usa teclado não se perde)
    const novo = [...ctx.el.querySelectorAll(`[data-j="${p.jogador_id}"] button`)].find((x) => x.getAttribute('aria-label')?.split(':')[0] === foco);
    novo?.focus();
  });
  // Vaga vazia de goleiro/capitão: escolher pelo seletor
  campo.addEventListener('change', (ev) => {
    const s = ev.target.closest('[data-escolher]');
    if (!s || !s.value) return;
    const id = Number(s.value); const lado = s.dataset.lado; const papel = s.dataset.escolher;
    mover(id, lado, papel);
    mudou(ctx);
    ctx.el.querySelector(`[data-zona="${lado}"][data-papel="${papel}"] button`)?.focus();
  });
}

function descreverHistorico(h) {
  const a = h.antes || {}; const d = h.depois || {};
  const ladoTxt = (l) => (l ? `time ${nomeLado(l)}` : 'presença');
  if (h.tabela === 'participacoes') {
    const nome = nomeDe(Number(d.jogador_id || a.jogador_id));
    if (h.operacao === 'INSERT') return `Incluiu ${nome} (${ladoTxt(d.lado)})`;
    if (h.operacao === 'DELETE') return `Tirou ${nome} (${ladoTxt(a.lado)})`;
    const mud = [];
    if (a.lado !== d.lado) mud.push(`${ladoTxt(a.lado)} → ${ladoTxt(d.lado)}`);
    for (const [k, rot] of [['gols', 'gols'], ['amarelos', 'amarelos'], ['vermelhos', 'vermelhos']]) if (a[k] !== d[k]) mud.push(`${rot} ${a[k]} → ${d[k]}`);
    if (a.capitao !== d.capitao) mud.push(d.capitao ? 'virou capitão' : 'deixou de ser capitão');
    if (a.funcao !== d.funcao) mud.push(d.funcao === 'goleiro' ? 'virou goleiro' : 'saiu do gol');
    return mud.length ? `${nome}: ${mud.join(', ')}` : null;
  }
  const mud = [];
  if (a.estado !== d.estado && d.estado === 'confirmada') mud.push('Confirmou a súmula');
  if (a.placar_a !== d.placar_a || a.placar_b !== d.placar_b) mud.push(`Placar ${a.placar_a ?? '–'}×${a.placar_b ?? '–'} → ${d.placar_a}×${d.placar_b}`);
  if (a.foto !== d.foto) mud.push(d.foto ? 'Enviou foto do time vencedor' : 'Tirou a foto');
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

function opcoesIncluir() {
  const fora = [...est.jogadores.values()].filter((j) => !est.pool.has(j.id));
  const op = (l) => l.map((j) => `<option value="${j.id}">${esc(j.nome_exibicao)}</option>`).join('');
  return {
    membros: op(fora.filter((j) => MEMBRO.includes(j.categoria_atual))),
    convidados: op(fora.filter((j) => j.categoria_atual === 'convidado')),
  };
}

async function adminSumula(ctx, mensagem = '', manter = false) {
  if (!manter) { clearTimeout(auto.timer); auto.timer = 0; }
  auto.ctx = ctx;
  if (!manter || !est) est = await carregar(ctx);
  if (!est) { ctx.el.innerHTML = `<h1>Súmula</h1>${abasAdmin('sumula')}${mensagem}<p>Nenhuma pelada até hoje para lançar.</p>`; return; }
  const r = est.rodada;
  const confirmada = r.estado === 'confirmada';
  const anfitrioes = [...est.jogadores.values()].filter((j) => MEMBRO.includes(j.categoria_atual));
  const opc = opcoesIncluir();
  const ladoPlacar = (l) => {
    const u = est.unif.find((x) => x.codigo === uniDe(l));
    return `<div class="lado" style="--cor:${u?.cor_real || '#555'};--cor-txt:${u?.cor_texto || '#FFF'}">
      <span class="sm-placar-nome">${esc(nomeLado(l))}</span><span class="gols-grande" data-placar="${l}">0</span>
      <span class="stepper"><span class="rot">Gol contra a favor</span><button type="button" data-contra="${l}:-1" aria-label="Menos um gol contra a favor do ${esc(nomeLado(l))}">−</button><output data-contra-out="${l}">0</output><button type="button" data-contra="${l}:1" aria-label="Mais um gol contra a favor do ${esc(nomeLado(l))}">+</button></span></div>`;
  };

  ctx.el.innerHTML = `<h1>Súmula</h1>${abasAdmin('sumula')}${mensagem}
    <form class="filtros"><label>Pelada<select data-rod>${est.rods.map((x) => `<option value="${x.id}" ${x.id === r.id ? 'selected' : ''}>${esc(titulo(x))}</option>`).join('')}</select></label></form>
    <p>${confirmada ? '<span class="status status-pago">✓ Confirmada</span> Correções ficam no histórico.' : r.estado === 'em_andamento' ? '<span class="status status-analise">⏳ Rascunho salvo</span>' : '<span class="status status-pendente">○ Ainda não lançada</span>'}
      <span class="salvo-auto" data-auto role="status"></span></p>
    ${confirmada ? '' : '<p class="ajuda">Tudo que você mexe aqui é salvo sozinho como rascunho. Monte os times no começo da pelada e, no fim, lance os gols e cartões e toque em Confirmar súmula.</p>'}
    <div class="sm-largo">
      ${est.torneio ? `<div class="acoes-linha sm-torneio">
        <label class="chk">Times <select data-times aria-label="Quantos times"><option value="2" ${est.times === 2 ? 'selected' : ''}>2 times</option><option value="3" ${est.times === 3 ? 'selected' : ''}>3 times</option></select></label>
        ${est.times === 3 ? `<label class="chk">3º time <select data-uni-c aria-label="Uniforme do 3º time">${est.unif.filter((u) => ![est.uniA, est.uniB].includes(u.codigo)).map((u) => `<option value="${u.codigo}" ${u.codigo === est.uniC ? 'selected' : ''}>${esc(u.nome)}</option>`).join('')}</select></label>` : ''}
        <label class="chk">🏆 Campeão <select data-campeao aria-label="Time campeão"><option value="">Ainda não</option>${timesAtivos().map((l) => `<option value="${l}" ${est.campeao === l ? 'selected' : ''}>${esc(nomeLado(l))}</option>`).join('')}</select></label>
      </div>
      <p class="ajuda">Torneio: não conta na classificação da temporada. Gols e cartões ficam na súmula do torneio.</p>` : ''}
      <section class="sumula-placar${est.times === 3 ? ' tres' : ''}">${timesAtivos().map(ladoPlacar).join('<span class="x" aria-hidden="true">×</span>')}</section>
      <p class="ajuda">Arraste cada jogador da lista para o time (ou toque em ◀ ▶${est.times === 3 ? ' ▼' : ''}). Em cada time, o 1º lugar é do goleiro (luva) e o 2º do capitão (faixa C). Ao lado de cada um: ⚽ gols e cartões (toque para marcar). O placar é a soma dos gols.</p>
      <div class="sm-campo" data-campo></div>
    </div>
    <h2>Incluir quem não está na lista</h2>
    <div class="acoes-linha">
      <select data-add-membro aria-label="Mensalista">${opc.membros || '<option value="">Todos os mensalistas já estão</option>'}</select>
      <button class="botao botao-secundario botao-pequeno" type="button" data-incluir-membro>Incluir mensalista</button>
    </div>
    <div class="acoes-linha">
      <select data-add-conv aria-label="Convidado"><option value="">Convidado novo (escrever o nome)</option>${opc.convidados}</select>
      <input data-conv-nome placeholder="Nome do convidado novo" aria-label="Nome do convidado novo" maxlength="40">
      <label class="chk">de <select data-conv-host aria-label="Convidado de">${anfitrioes.map((j) => `<option value="${j.id}">${esc(j.nome_exibicao)}</option>`).join('')}</select></label>
      <button class="botao botao-secundario botao-pequeno" type="button" data-conv>Incluir convidado</button>
    </div>
    <div class="acoes-linha salvar-sumula">
      ${confirmada ? '<button class="botao" type="button" data-salvar="correcao">Salvar correções</button>'
        : '<button class="botao" type="button" data-salvar="confirmar">Confirmar súmula</button><button class="botao botao-secundario" type="button" data-salvar="rascunho">Salvar agora</button>'}
    </div>
    ${r.estado !== 'agendada' ? '<h2>Foto do time vencedor</h2><div data-foto-alvo></div>' : ''}
    ${est.susp.length ? `<h2>Cartão vermelho: suspensão</h2><ul class="lista-fin">${est.susp.map((s) => `<li><span><strong>${esc(nomeDe(s.jogador_id))}</strong><br><small>${s.situacao === 'em_julgamento' ? '⏳ em julgamento' : '✓ decidida'}</small></span>
        <label class="chk">Jogos <input type="number" min="0" max="20" value="${s.jogos}" data-susp-jogos="${s.id}" style="width:4.5rem"></label>
        <button class="botao botao-pequeno" type="button" data-susp="${s.id}">${s.situacao === 'em_julgamento' ? 'Decidir' : 'Atualizar'}</button></li>`).join('')}</ul>` : ''}
    <details><summary>Histórico de alterações</summary><div data-historico><p class="ajuda">Carregando…</p></div></details>`;
  desenhar(ctx);
  ligarArrastar(ctx);

  const convSel = ctx.el.querySelector('[data-add-conv]');
  const convNome = ctx.el.querySelector('[data-conv-nome]');
  const atualizarOpcoes = () => {
    const o = opcoesIncluir();
    ctx.el.querySelector('[data-add-membro]').innerHTML = o.membros || '<option value="">Todos os mensalistas já estão</option>';
    convSel.innerHTML = `<option value="">Convidado novo (escrever o nome)</option>${o.convidados}`;
    convNome.hidden = false;
  };
  convSel.addEventListener('change', () => { convNome.hidden = !!convSel.value; });

  ctx.el.querySelectorAll('[data-contra]').forEach((b) => b.addEventListener('click', () => {
    const [l, dd] = b.dataset.contra.split(':');
    est.contra[l] = Math.max(0, est.contra[l] + Number(dd));
    mudou(ctx);
  }));
  // Torneio: trocar 2/3 times e o uniforme do 3º redesenha a tela inteira (o rascunho é salvo antes)
  const refazer = async () => {
    await adminSumula({ ...ctx, param2: r.id }, '', true);   // redesenha sem perder o que está na tela
    mudou(auto.ctx);                                         // e agenda o salvamento do rascunho
  };
  ctx.el.querySelector('[data-times]')?.addEventListener('change', (ev) => {
    const n = Number(ev.target.value);
    if (n === 2 && doLado('C').length && !confirm(`Voltar para 2 times? Os ${doLado('C').length} jogadores do ${nomeLado('C')} voltam para a lista.`)) { ev.target.value = '3'; return; }
    if (n === 2) { doLado('C').forEach((p) => mover(p.jogador_id, 'F')); est.contra.C = 0; if (est.campeao === 'C') est.campeao = ''; }
    est.times = n;
    refazer();
  });
  ctx.el.querySelector('[data-uni-c]')?.addEventListener('change', (ev) => { est.uniC = ev.target.value; refazer(); });
  ctx.el.querySelector('[data-campeao]')?.addEventListener('change', (ev) => { est.campeao = ev.target.value; mudou(ctx); });
  ctx.el.querySelector('[data-rod]').addEventListener('change', (ev) => { location.hash = `#/lista/sumula/${ev.target.value}`; });
  ctx.el.querySelector('[data-incluir-membro]').addEventListener('click', () => {
    const id = Number(ctx.el.querySelector('[data-add-membro]').value);
    if (!id || est.pool.has(id)) return;
    const j = est.jogadores.get(id);
    est.pool.set(id, { jogador_id: id, lado: 'F', funcao: j.categoria_atual === 'goleiro' ? 'goleiro' : 'linha', capitao: false, gols: 0, amarelos: 0, vermelhos: 0, convidado_de: null });
    atualizarOpcoes(); mudou(ctx);
  });
  ctx.el.querySelector('[data-conv]').addEventListener('click', async () => {
    const host = Number(ctx.el.querySelector('[data-conv-host]').value) || null;
    let id = Number(convSel.value) || null;
    if (!id) {
      const nome = convNome.value.trim();
      if (!nome) { convNome.focus(); return; }
      const existente = [...est.jogadores.values()].find((j) => j.nome_exibicao.toLowerCase() === nome.toLowerCase());
      if (existente && MEMBRO.includes(existente.categoria_atual)) { alert('Esse nome é de um mensalista. Use "Incluir mensalista".'); return; }
      if (existente && est.pool.has(existente.id)) { alert('Esse convidado já está na súmula.'); return; }
      id = existente?.id;
      if (!id) {
        const r2 = await ctx.sb.from('jogadores').insert({ nome_exibicao: nome, apelido: nome }).select('id, nome_exibicao, apelido').single();
        if (r2.error) { alert(msgErro(r2.error)); return; }
        id = r2.data.id; est.jogadores.set(id, { ...r2.data, categoria_atual: 'convidado' });
      }
    }
    if (est.pool.has(id)) return;
    est.pool.set(id, { jogador_id: id, lado: 'F', funcao: 'linha', capitao: false, gols: 0, amarelos: 0, vermelhos: 0, convidado_de: host });
    convNome.value = '';
    atualizarOpcoes(); mudou(ctx);
  });
  ctx.el.querySelectorAll('[data-salvar]').forEach((b) => b.addEventListener('click', async () => {
    const modo = b.dataset.salvar;
    if (modo === 'confirmar' && est.torneio && !est.campeao && !confirm('Ainda não escolheu o campeão. Confirmar mesmo assim?')) return;
    if (modo === 'confirmar' && !confirm(est.torneio
      ? `Confirmar o torneio? ${timesAtivos().map((l) => `${nomeLado(l)} ${placar(l)} gols`).join(' · ')}${est.campeao ? ` · Campeão: ${nomeLado(est.campeao)}` : ''}`
      : `Confirmar a súmula com placar ${nomeLado(est.esq)} ${placar(est.esq)} × ${placar(est.dir)} ${nomeLado(est.dir)}? Os pontos entram na classificação.`)) return;
    b.disabled = true;
    clearTimeout(auto.timer); auto.timer = 0;
    const dados = dadosAtuais();
    const res = await ctx.sb.rpc('salvar_sumula', { p_rodada: r.id, p_dados: dados, p_confirmar: modo === 'confirmar' });
    if (res.error) { b.disabled = false; ctx.el.querySelector('.salvar-sumula').insertAdjacentHTML('afterend', aviso('erro', msgErro(res.error))); return; }
    limparCache();
    adminSumula({ ...ctx, param2: r.id }, aviso('ok', modo === 'confirmar' ? (est.torneio ? 'Torneio confirmado.' : 'Súmula confirmada. Pontos computados.') : modo === 'correcao' ? 'Correções salvas.' : 'Rascunho salvo.'));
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

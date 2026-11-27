// Fase 4 — financeiro: Pagar (Pix + comprovante), Minha situação e telas da diretoria.
import qrcode from '../vendor/qrcode.mjs';
import { dinheiro, formatarData, MESES } from './dados.js';

function esc(v) {
  return String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
const aviso = (tipo, t) => `<div class="aviso aviso-${tipo}" role="${tipo === 'erro' ? 'alert' : 'status'}">${esc(t)}</div>`;
const msgErro = (e) => e?.message || String(e || 'Algo deu errado.');
const TIPOS = { mensalidade: 'Mensalidade', manutencao: 'Manutenção', avulsa: 'Avulsa', convidado: 'Convidado', multa: 'Multa', outro: 'Outro' };
const CAT_DESPESA = { campo: 'Campo', arbitro: 'Árbitro', bola: 'Bola', gelo_agua: 'Gelo/água', cerveja: 'Cerveja', uniforme: 'Uniforme', reparo: 'Reparo' };
const CAT_ENTRADA = { patrocinio: 'Patrocínio', venda_uniforme: 'Venda de uniforme', outro: 'Outro' };
const hojeISO = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
const mesNome = (iso) => (iso ? `${MESES[Number(iso.slice(5, 7)) - 1]}/${iso.slice(0, 4)}` : '');

// ---------- Pix (BR Code estático, sem valor) ----------
function campo(id, v) { const s = String(v); return id + String(s.length).padStart(2, '0') + s; }
function crc16(str) {
  let crc = 0xFFFF;
  for (const b of new TextEncoder().encode(str)) {
    crc ^= b << 8;
    for (let i = 0; i < 8; i += 1) crc = (crc & 0x8000) ? ((crc << 1) ^ 0x1021) & 0xFFFF : (crc << 1) & 0xFFFF;
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
}
export function payloadPix(chave, nome, cidade) {
  const limpa = (s, n) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/[^A-Z0-9 ]/g, '').trim().slice(0, n);
  let p = campo('00', '01')
    + campo('26', campo('00', 'br.gov.bcb.pix') + campo('01', chave))
    + campo('52', '0000') + campo('53', '986') + campo('58', 'BR')
    + campo('59', limpa(nome, 25)) + campo('60', limpa(cidade, 15))
    + campo('62', campo('05', '***'));
  p += '6304';
  return p + crc16(p);
}

async function lerConfig(sb) {
  const { data, error } = await sb.from('config').select('chave, valor, descricao');
  if (error) throw error;
  return Object.fromEntries(data.map((c) => [c.chave, c.valor]));
}

// Situação visual de uma cobrança — sempre ícone + texto
function situacao(c, emAnalise) {
  if (c.situacao === 'paga') return '<span class="status status-pago">✓ Pago</span>';
  if (c.situacao === 'cancelada') return '<span class="status status-pendente">– Cancelada</span>';
  if (emAnalise.has(c.id)) return '<span class="status status-analise">⏳ Em análise</span>';
  if (c.vencimento && new Date(c.vencimento) < new Date()) return '<span class="status status-devedor">⚠ Devedor</span>';
  return '<span class="status status-pendente">○ Pendente</span>';
}
const descCobranca = (c) => `${TIPOS[c.tipo] || c.tipo}${c.competencia ? ` ${mesNome(c.competencia)}` : ''}${c.descricao ? ` · ${esc(c.descricao)}` : ''}`;

// ---------- Pagar ----------
export async function telaPagar(ctx) {
  const cfg = await lerConfig(ctx.sb);
  const payload = payloadPix(cfg.pix_chave || '', cfg.pix_recebedor || '', cfg.pix_cidade || 'BRASIL');
  const q = qrcode(0, 'M'); q.addData(payload); q.make();
  const qr = q.createSvgTag({ cellSize: 6, margin: 2, scalable: true, alt: 'QR Code Pix da pelada', title: 'QR Code Pix da pelada' });
  ctx.el.innerHTML = `
    <h1>Pagar</h1>
    <p>Pague pelo Pix e depois envie o comprovante aqui. O valor você digita no app do banco.</p>
    <div class="pix">
      <div class="pix-qr">${qr}</div>
      <div>
        <p><strong>Recebedor:</strong> ${esc(cfg.pix_recebedor || '—')}</p>
        <p><strong>Chave aleatória:</strong><br><code class="chave">${esc(cfg.pix_chave || '—')}</code></p>
        <button class="botao botao-secundario botao-pequeno" type="button" data-copiar="${esc(cfg.pix_chave || '')}">Copiar chave</button>
        <button class="botao botao-secundario botao-pequeno" type="button" data-copiar="${esc(payload)}">Copiar Pix copia-e-cola</button>
        <p class="ajuda" data-copiado role="status"></p>
      </div>
    </div>
    <p class="ajuda">Mensalidade ${dinheiro(cfg.valor_mensalidade)} (vence dia ${esc(cfg.dia_vencimento)}), manutenção ${dinheiro(cfg.valor_manutencao)},
      avulsa ${dinheiro(cfg.valor_avulsa)}, convidado ${dinheiro(cfg.valor_convidado)} por jogo.</p>
    <h2>Enviar comprovante</h2>
    <div data-envio><p class="ajuda">Carregando…</p></div>`;
  ctx.el.querySelectorAll('[data-copiar]').forEach((b) => b.addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(b.dataset.copiar); ctx.el.querySelector('[data-copiado]').textContent = 'Copiado.'; } catch { ctx.el.querySelector('[data-copiado]').textContent = 'Não consegui copiar; selecione o texto.'; }
  }));
  const alvo = ctx.el.querySelector('[data-envio]');
  if (!ctx.sessao) { alvo.innerHTML = '<p><a class="botao" href="#/entrar">Entrar para enviar o comprovante</a></p>'; return; }
  if (!ctx.perfil?.jogador_id) { alvo.innerHTML = aviso('info', 'Sua conta ainda não está ligada a um jogador. Quando a diretoria aprovar, você envia o comprovante aqui.'); return; }
  await formularioComprovante(ctx, alvo);
}

async function formularioComprovante(ctx, alvo, mensagem = '') {
  const [cob, pend, membros] = await Promise.all([
    ctx.sb.from('v_cobrancas_saldo').select('id, tipo, competencia, descricao, valor, pago, vencimento, situacao')
      .eq('jogador_id', ctx.perfil.jogador_id).eq('situacao', 'aberta').order('competencia', { nullsFirst: false }),
    ctx.sb.from('pagamentos').select('id, pagamento_itens(cobranca_id)').eq('situacao', 'em_analise'),
    ctx.sb.from('v_membros_ativos').select('id, nome_exibicao').order('nome_exibicao'),
  ]);
  const erro = cob.error || pend.error || membros.error;
  if (erro) { alvo.innerHTML = aviso('erro', msgErro(erro)); return; }
  const emAnalise = new Set(pend.data.flatMap((p) => p.pagamento_itens.map((i) => i.cobranca_id)));
  const abertas = cob.data.filter((c) => !emAnalise.has(c.id));
  const hoje = new Date();
  const meses = Array.from({ length: 13 }, (_, i) => new Date(hoje.getFullYear(), hoje.getMonth() - 1 + i, 1))
    .map((d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-01`);
  alvo.innerHTML = `${mensagem}
    <form class="formulario-largo" data-form-comp novalidate>
      <fieldset><legend>O que você está pagando</legend>
        ${abertas.length ? abertas.map((c) => `<label class="opcao"><input type="checkbox" name="cob" value="${c.id}" data-valor="${c.valor - c.pago}">
          ${descCobranca(c)} — ${dinheiro(c.valor - c.pago)} ${situacao(c, emAnalise)}</label>`).join('') : '<p class="ajuda">Você não tem nada em aberto.</p>'}
        <div class="extra" data-extras></div>
        <div class="acoes-linha">
          <select name="extra_jog" aria-label="Pessoa">${membros.data.map((m) => `<option value="${m.id}" ${m.id === ctx.perfil.jogador_id ? 'selected' : ''}>${esc(m.nome_exibicao)}</option>`).join('')}</select>
          <select name="extra_mes" aria-label="Mês">${meses.map((m) => `<option value="${m}">${mesNome(m)}</option>`).join('')}</select>
          <button class="botao botao-secundario botao-pequeno" type="button" data-add>Incluir mensalidade</button>
        </div>
        <p class="ajuda">Use "Incluir mensalidade" para adiantar meses ou pagar por outra pessoa.</p>
      </fieldset>
      <div class="campo"><label for="valor">Valor pago (R$)</label><input id="valor" name="valor" inputmode="decimal" required></div>
      <div class="campo"><label for="data">Data do pagamento</label><input id="data" name="data" type="date" value="${hojeISO()}" required></div>
      <div class="campo"><label for="arquivo">Comprovante (foto ou PDF, até 5 MB)</label><input id="arquivo" name="arquivo" type="file" accept="image/*,application/pdf" required></div>
      <div class="campo"><label for="obs">Observação (opcional)</label><input id="obs" name="obs" maxlength="200"></div>
      <p class="ajuda" data-soma></p>
      <button class="botao" type="submit">Enviar comprovante</button>
    </form>`;
  const f = alvo.querySelector('[data-form-comp]');
  const extras = [];
  const atualizarSoma = () => {
    const soma = [...f.querySelectorAll('input[name=cob]:checked')].reduce((s, i) => s + Number(i.dataset.valor), 0) + extras.length * 0;
    f.querySelector('[data-soma]').textContent = soma ? `Itens marcados: ${dinheiro(soma)}${extras.length ? ` + ${extras.length} mensalidade(s) incluída(s)` : ''}. Pagamento a mais vira crédito.` : '';
    if (soma && !f.valor.value) f.valor.placeholder = String(soma).replace('.', ',');
  };
  f.addEventListener('change', atualizarSoma);
  f.querySelector('[data-add]').addEventListener('click', () => {
    const jog = Number(f.extra_jog.value); const mes = f.extra_mes.value;
    if (extras.some((e) => e.jogador_id === jog && e.competencia === mes)) return;
    extras.push({ jogador_id: jog, competencia: mes });
    const nome = f.extra_jog.selectedOptions[0].textContent;
    f.querySelector('[data-extras]').insertAdjacentHTML('beforeend', `<p class="opcao">✓ Mensalidade ${mesNome(mes)} · ${esc(nome)}</p>`);
    atualizarSoma();
  });
  f.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const botao = f.querySelector('[type=submit]');
    const itens = [...f.querySelectorAll('input[name=cob]:checked')].map((i) => ({ cobranca_id: Number(i.value) })).concat(extras);
    const valor = Number(String(f.valor.value).replace(/\./g, '').replace(',', '.'));
    const arq = f.arquivo.files[0];
    const falha = !itens.length ? 'Marque ou inclua o que está pagando.' : !(valor > 0) ? 'Informe o valor pago.' : !arq ? 'Anexe o comprovante.' : arq.size > 5 * 1024 * 1024 ? 'O arquivo passa de 5 MB.' : '';
    if (falha) { formularioComprovante(ctx, alvo, aviso('erro', falha)); return; }
    botao.disabled = true; botao.textContent = 'Enviando…';
    const nomeArq = arq.name.normalize('NFD').replace(/[^\w.-]+/g, '_').slice(-60);
    const caminho = `${ctx.sessao.user.id}/${Date.now()}-${nomeArq}`;
    const up = await ctx.sb.storage.from('comprovantes').upload(caminho, arq, { contentType: arq.type || 'application/octet-stream', upsert: false });
    if (up.error) { formularioComprovante(ctx, alvo, aviso('erro', `Não consegui enviar o arquivo: ${msgErro(up.error)}`)); return; }
    const r = await ctx.sb.rpc('enviar_comprovante', {
      p_arquivo: caminho, p_valor: valor, p_data: f.data.value, p_itens: itens, p_observacao: f.obs.value || null,
    });
    if (r.error) { formularioComprovante(ctx, alvo, aviso('erro', msgErro(r.error))); return; }
    formularioComprovante(ctx, alvo, aviso('ok', 'Comprovante enviado. A diretoria vai conferir; acompanhe em "Minha conta".'));
  });
}

// ---------- Minha situação (dentro de Minha conta) ----------
export async function minhaSituacao(ctx, alvo) {
  const [cob, pags, cred] = await Promise.all([
    ctx.sb.from('v_cobrancas_saldo').select('id, tipo, competencia, descricao, valor, pago, vencimento, situacao')
      .eq('jogador_id', ctx.perfil.jogador_id).neq('situacao', 'cancelada').order('competencia', { ascending: false, nullsFirst: true }).limit(60),
    ctx.sb.from('pagamentos').select('id, valor_total, data_pagamento, situacao, motivo_recusa, criado_em, pagamento_itens(cobranca_id, descricao, valor)')
      .order('criado_em', { ascending: false }).limit(20),
    ctx.sb.from('creditos').select('valor').eq('jogador_id', ctx.perfil.jogador_id),
  ]);
  const erro = cob.error || pags.error || cred.error;
  if (erro) { alvo.innerHTML = aviso('erro', msgErro(erro)); return; }
  const emAnalise = new Set(pags.data.filter((p) => p.situacao === 'em_analise').flatMap((p) => p.pagamento_itens.map((i) => i.cobranca_id)));
  const devendo = cob.data.filter((c) => c.situacao === 'aberta').reduce((s, c) => s + (c.valor - c.pago), 0);
  const credito = cred.data.reduce((s, c) => s + Number(c.valor), 0);
  const ST = { em_analise: '<span class="status status-analise">⏳ Em análise</span>', aprovado: '<span class="status status-pago">✓ Aprovado</span>', recusado: '<span class="status status-devedor">✗ Recusado</span>' };
  alvo.innerHTML = `
    <h2>Minha situação</h2>
    <dl class="numeros">
      <div><dt>Em aberto</dt><dd>${dinheiro(devendo)}</dd></div>
      <div><dt>Crédito</dt><dd>${dinheiro(credito)}</dd></div>
    </dl>
    ${devendo ? '<p><a class="botao" href="#/pagar">Pagar</a></p>' : ''}
    <h3>Cobranças</h3>
    ${cob.data.length ? `<ul class="lista-fin">${cob.data.map((c) => `<li><span>${descCobranca(c)}</span><span class="num">${dinheiro(c.valor)}</span>${situacao(c, emAnalise)}</li>`).join('')}</ul>` : '<p class="ajuda">Nenhuma cobrança ainda. O financeiro pelo site começa em janeiro de 2027.</p>'}
    <h3>Meus comprovantes</h3>
    ${pags.data.length ? `<ul class="lista-fin">${pags.data.map((p) => `<li><span>${formatarData(p.data_pagamento)} · ${dinheiro(p.valor_total)}<br><small>${p.pagamento_itens.map((i) => esc(i.descricao)).join(' · ') || 'crédito'}</small>
      ${p.situacao === 'recusado' ? `<br><small class="status-devedor">Motivo: ${esc(p.motivo_recusa)}</small>` : ''}</span>${ST[p.situacao]}</li>`).join('')}</ul>` : '<p class="ajuda">Nenhum comprovante enviado.</p>'}`;
}

// ---------- Diretoria ----------
const ABAS = [['', 'Contas'], ['lista', 'Lista do dia'], ['sumula', 'Súmula'], ['calendario', 'Calendário'], ['comprovantes', 'Comprovantes'], ['cobrancas', 'Cobranças'], ['lancamentos', 'Despesas e entradas'], ['config', 'Pix e valores']];
export function abasAdmin(atual) {
  return `<nav class="abas" aria-label="Áreas da diretoria">${ABAS.map(([k, t]) => `<a href="#/admin${k ? `/${k}` : ''}" ${k === atual ? 'aria-current="page"' : ''}>${t}</a>`).join('')}</nav>`;
}

async function nomes(sb) {
  const { data, error } = await sb.from('v_jogadores_publico').select('id, nome_exibicao, categoria_atual').order('nome_exibicao').limit(5000);
  if (error) throw error;
  return data;
}

async function adminComprovantes(ctx, mensagem = '') {
  const { data, error } = await ctx.sb.from('pagamentos')
    .select('id, jogador_id, arquivo, valor_total, data_pagamento, situacao, observacao, origem, criado_em, motivo_recusa, pagamento_itens(descricao, valor)')
    .order('criado_em', { ascending: false }).limit(60);
  if (error) throw error;
  const jog = new Map((await nomes(ctx.sb)).map((j) => [j.id, j.nome_exibicao]));
  const emAnalise = data.filter((p) => p.situacao === 'em_analise');
  const analisados = data.filter((p) => p.situacao !== 'em_analise').slice(0, 20);
  const item = (p, acoes) => `<li>
      <div class="nome">${esc(jog.get(p.jogador_id))} · ${dinheiro(p.valor_total)} · ${formatarData(p.data_pagamento)}</div>
      <div class="ajuda">${p.pagamento_itens.map((i) => `${esc(i.descricao)} (${dinheiro(i.valor)})`).join(' · ') || 'sem itens'}
        ${p.valor_total > p.pagamento_itens.reduce((s, i) => s + Number(i.valor), 0) ? ` · sobra vira crédito` : ''}
        ${p.observacao ? `<br>Obs.: ${esc(p.observacao)}` : ''}${p.motivo_recusa ? `<br>Recusa: ${esc(p.motivo_recusa)}` : ''}</div>
      ${acoes ? `<div class="acoes">
        ${p.arquivo ? `<button class="botao botao-secundario botao-pequeno" data-ver="${esc(p.arquivo)}">Ver comprovante</button>` : '<span class="ajuda">sem arquivo</span>'}
        <button class="botao botao-pequeno" data-aprovar="${p.id}">Aprovar pagamento</button>
        <input aria-label="Motivo da recusa" placeholder="Motivo da recusa" data-motivo="${p.id}">
        <button class="botao botao-secundario botao-pequeno" data-recusar="${p.id}">Recusar</button></div>` : `<div class="ajuda">${p.situacao === 'aprovado' ? '✓ Aprovado' : '✗ Recusado'}</div>`}
    </li>`;
  ctx.el.innerHTML = `<h1>Comprovantes</h1>${abasAdmin('comprovantes')}${mensagem}
    <h2>Para conferir (${emAnalise.length})</h2>
    ${emAnalise.length ? `<ul class="contas">${emAnalise.map((p) => item(p, true)).join('')}</ul>` : '<p class="ajuda">Nada para conferir.</p>'}
    <h2>Últimos analisados</h2><ul class="contas">${analisados.map((p) => item(p, false)).join('') || '<li class="ajuda">Nenhum.</li>'}</ul>`;
  ctx.el.querySelectorAll('[data-ver]').forEach((b) => b.addEventListener('click', async () => {
    const r = await ctx.sb.storage.from('comprovantes').createSignedUrl(b.dataset.ver, 300);
    if (r.error) { adminComprovantes(ctx, aviso('erro', msgErro(r.error))); return; }
    window.open(r.data.signedUrl, '_blank', 'noopener');
  }));
  ctx.el.querySelectorAll('[data-aprovar]').forEach((b) => b.addEventListener('click', async () => {
    b.disabled = true;
    const r = await ctx.sb.rpc('aprovar_pagamento', { p_pagamento: Number(b.dataset.aprovar) });
    adminComprovantes(ctx, r.error ? aviso('erro', msgErro(r.error)) : aviso('ok', 'Pagamento aprovado e lançado no caixa.'));
  }));
  ctx.el.querySelectorAll('[data-recusar]').forEach((b) => b.addEventListener('click', async () => {
    const motivo = ctx.el.querySelector(`[data-motivo="${b.dataset.recusar}"]`).value.trim();
    if (!motivo) { adminComprovantes(ctx, aviso('erro', 'Escreva o motivo da recusa.')); return; }
    b.disabled = true;
    const r = await ctx.sb.rpc('recusar_pagamento', { p_pagamento: Number(b.dataset.recusar), p_motivo: motivo });
    adminComprovantes(ctx, r.error ? aviso('erro', msgErro(r.error)) : aviso('ok', 'Pagamento recusado. O peladeiro vê o motivo em "Minha conta".'));
  }));
}

async function adminCobrancas(ctx, mensagem = '') {
  const hoje = new Date();
  const mesAtual = `${hoje.getFullYear()}-${String(hoje.getMonth() + 1).padStart(2, '0')}-01`;
  const mes = ctx.param2 || mesAtual;
  const fim = new Date(Number(mes.slice(0, 4)), Number(mes.slice(5, 7)), 1);
  const fimISO = `${fim.getFullYear()}-${String(fim.getMonth() + 1).padStart(2, '0')}-01`;
  const [cob, js] = await Promise.all([
    ctx.sb.from('v_cobrancas_saldo').select('id, jogador_id, tipo, competencia, descricao, valor, pago, vencimento, situacao')
      .or(`and(competencia.gte.${mes},competencia.lt.${fimISO}),and(competencia.is.null,vencimento.gte.${mes},vencimento.lt.${fimISO})`)
      .order('situacao').limit(500),
    nomes(ctx.sb),
  ]);
  if (cob.error) throw cob.error;
  const jog = new Map(js.map((j) => [j.id, j.nome_exibicao]));
  const lista = cob.data.sort((a, b) => (jog.get(a.jogador_id) || '').localeCompare(jog.get(b.jogador_id) || '', 'pt-BR'));
  const aberto = lista.filter((c) => c.situacao === 'aberta').reduce((s, c) => s + (c.valor - c.pago), 0);
  const meses = Array.from({ length: 16 }, (_, i) => new Date(hoje.getFullYear(), hoje.getMonth() - 12 + i, 1))
    .map((d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-01`);
  ctx.el.innerHTML = `<h1>Cobranças</h1>${abasAdmin('cobrancas')}${mensagem}
    <form class="filtros" data-mes><label>Mês<select name="mes">${meses.map((m) => `<option value="${m}" ${m === mes ? 'selected' : ''}>${mesNome(m)}</option>`).join('')}</select></label></form>
    <p>${lista.length} cobranças · em aberto ${dinheiro(aberto)}</p>
    <p><button class="botao botao-secundario botao-pequeno" data-gerar>Gerar mensalidades de ${mesNome(mes)}</button>
      <span class="ajuda">O site gera sozinho no dia 1. Use se entrou alguém novo no mês.</span></p>
    ${lista.length ? `<ul class="lista-fin">${lista.map((c) => `<li><span><strong>${esc(jog.get(c.jogador_id))}</strong><br><small>${descCobranca(c)}</small></span>
      <span class="num">${dinheiro(c.valor)}</span>${situacao(c, new Set())}
      ${c.situacao === 'aberta' ? `<button class="botao botao-secundario botao-pequeno" data-cancelar="${c.id}">Cancelar</button>` : ''}</li>`).join('')}</ul>` : '<p class="ajuda">Nenhuma cobrança neste mês.</p>'}
    <h2>Lançar cobrança avulsa</h2>
    <form class="formulario-largo" data-nova novalidate>
      <div class="campo"><label for="nc-jog">Quem paga</label><select id="nc-jog" name="jog">${js.filter((j) => j.categoria_atual !== 'convidado').map((j) => `<option value="${j.id}">${esc(j.nome_exibicao)}</option>`).join('')}</select></div>
      <div class="campo"><label for="nc-tipo">Tipo</label><select id="nc-tipo" name="tipo"><option value="convidado">Convidado</option><option value="multa">Multa</option><option value="avulsa">Avulsa</option><option value="outro">Outro</option></select></div>
      <div class="campo"><label for="nc-desc">Descrição</label><input id="nc-desc" name="desc" placeholder="Ex.: convidado Joabe, 05/12" maxlength="120"></div>
      <div class="campo"><label for="nc-valor">Valor (R$)</label><input id="nc-valor" name="valor" inputmode="decimal" value="15"></div>
      <div class="campo"><label for="nc-venc">Vence em</label><input id="nc-venc" name="venc" type="date" value="${hojeISO()}"></div>
      <button class="botao" type="submit">Lançar cobrança</button>
    </form>`;
  ctx.el.querySelector('[data-mes]').addEventListener('change', (ev) => { location.hash = `#/admin/cobrancas/${ev.target.value}`; });
  ctx.el.querySelector('[data-gerar]').addEventListener('click', async (ev) => {
    ev.target.disabled = true;
    const r = await ctx.sb.rpc('gerar_cobrancas_mes', { p_comp: mes });
    adminCobrancas(ctx, r.error ? aviso('erro', msgErro(r.error)) : aviso('ok', `${r.data} cobrança(s) nova(s) em ${mesNome(mes)}.`));
  });
  ctx.el.querySelectorAll('[data-cancelar]').forEach((b) => b.addEventListener('click', async () => {
    if (!confirm('Cancelar esta cobrança?')) return;
    const r = await ctx.sb.from('cobrancas').update({ situacao: 'cancelada' }).eq('id', Number(b.dataset.cancelar));
    adminCobrancas(ctx, r.error ? aviso('erro', msgErro(r.error)) : aviso('ok', 'Cobrança cancelada.'));
  }));
  ctx.el.querySelector('[data-nova]').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const f = ev.target;
    const valor = Number(String(f.valor.value).replace(',', '.'));
    if (!(valor > 0) || !f.venc.value) { adminCobrancas(ctx, aviso('erro', 'Confira valor e vencimento.')); return; }
    const r = await ctx.sb.from('cobrancas').insert({
      jogador_id: Number(f.jog.value), tipo: f.tipo.value, descricao: f.desc.value || null, valor,
      vencimento: `${f.venc.value}T23:59:59-03:00`, competencia: `${f.venc.value.slice(0, 7)}-01`,
      julgamento: f.tipo.value === 'multa' ? 'confirmada' : null,
    });
    adminCobrancas(ctx, r.error ? aviso('erro', msgErro(r.error)) : aviso('ok', 'Cobrança lançada.'));
  });
}

async function adminLancamentos(ctx, mensagem = '') {
  const [desp, ent] = await Promise.all([
    ctx.sb.from('despesas').select('*').order('data', { ascending: false }).limit(30),
    ctx.sb.from('entradas_avulsas').select('*').order('data', { ascending: false }).limit(30),
  ]);
  if (desp.error || ent.error) throw desp.error || ent.error;
  const opc = (o) => Object.entries(o).map(([k, v]) => `<option value="${k}">${v}</option>`).join('');
  const linha = (x, cats, tabelaNome) => `<li><span>${formatarData(x.data)} · <strong>${cats[x.categoria]}</strong>${x.descricao ? ` · ${esc(x.descricao)}` : ''}</span>
    <span class="num">${dinheiro(x.valor)}</span>
    ${x.comprovante ? `<button class="botao botao-secundario botao-pequeno" data-ver="${esc(x.comprovante)}">Comprovante</button>` : ''}
    <button class="botao botao-secundario botao-pequeno" data-apagar="${tabelaNome}:${x.id}">Apagar</button></li>`;
  ctx.el.innerHTML = `<h1>Despesas e entradas</h1>${abasAdmin('lancamentos')}${mensagem}
    <h2>Lançar despesa</h2>
    <form class="formulario-largo" data-despesa novalidate>
      <div class="campo"><label for="d-data">Data</label><input id="d-data" name="data" type="date" value="${hojeISO()}"></div>
      <div class="campo"><label for="d-cat">Categoria</label><select id="d-cat" name="cat">${opc(CAT_DESPESA)}</select></div>
      <div class="campo"><label for="d-desc">Descrição</label><input id="d-desc" name="desc" maxlength="120"></div>
      <div class="campo"><label for="d-valor">Valor (R$)</label><input id="d-valor" name="valor" inputmode="decimal"></div>
      <div class="campo"><label for="d-arq">Comprovante (opcional)</label><input id="d-arq" name="arq" type="file" accept="image/*,application/pdf"></div>
      <button class="botao" type="submit">Lançar despesa</button>
    </form>
    <h2>Lançar entrada avulsa</h2>
    <form class="formulario-largo" data-entrada novalidate>
      <div class="campo"><label for="e-data">Data</label><input id="e-data" name="data" type="date" value="${hojeISO()}"></div>
      <div class="campo"><label for="e-cat">Tipo</label><select id="e-cat" name="cat">${opc(CAT_ENTRADA)}</select></div>
      <div class="campo"><label for="e-desc">Descrição</label><input id="e-desc" name="desc" maxlength="120"></div>
      <div class="campo"><label for="e-valor">Valor (R$)</label><input id="e-valor" name="valor" inputmode="decimal"></div>
      <button class="botao" type="submit">Lançar entrada</button>
    </form>
    <h2>Últimas despesas</h2><ul class="lista-fin">${desp.data.map((x) => linha(x, CAT_DESPESA, 'despesas')).join('') || '<li class="ajuda">Nenhuma.</li>'}</ul>
    <h2>Últimas entradas</h2><ul class="lista-fin">${ent.data.map((x) => linha(x, CAT_ENTRADA, 'entradas_avulsas')).join('') || '<li class="ajuda">Nenhuma.</li>'}</ul>`;
  const valorDe = (f) => Number(String(f.valor.value).replace(/\./g, '').replace(',', '.'));
  ctx.el.querySelector('[data-despesa]').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const f = ev.target; const valor = valorDe(f);
    if (!(valor > 0)) { adminLancamentos(ctx, aviso('erro', 'Informe o valor.')); return; }
    let comprovante = null;
    const arq = f.arq.files[0];
    if (arq) {
      comprovante = `${ctx.sessao.user.id}/despesa-${Date.now()}-${arq.name.normalize('NFD').replace(/[^\w.-]+/g, '_').slice(-60)}`;
      const up = await ctx.sb.storage.from('comprovantes').upload(comprovante, arq, { contentType: arq.type || 'application/octet-stream' });
      if (up.error) { adminLancamentos(ctx, aviso('erro', msgErro(up.error))); return; }
    }
    const r = await ctx.sb.from('despesas').insert({ data: f.data.value, categoria: f.cat.value, descricao: f.desc.value || null, valor, comprovante, lancado_por: ctx.sessao.user.id });
    adminLancamentos(ctx, r.error ? aviso('erro', msgErro(r.error)) : aviso('ok', 'Despesa lançada.'));
  });
  ctx.el.querySelector('[data-entrada]').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const f = ev.target; const valor = valorDe(f);
    if (!(valor > 0)) { adminLancamentos(ctx, aviso('erro', 'Informe o valor.')); return; }
    const r = await ctx.sb.from('entradas_avulsas').insert({ data: f.data.value, categoria: f.cat.value, descricao: f.desc.value || null, valor, lancado_por: ctx.sessao.user.id });
    adminLancamentos(ctx, r.error ? aviso('erro', msgErro(r.error)) : aviso('ok', 'Entrada lançada.'));
  });
  ctx.el.querySelectorAll('[data-ver]').forEach((b) => b.addEventListener('click', async () => {
    const r = await ctx.sb.storage.from('comprovantes').createSignedUrl(b.dataset.ver, 300);
    if (!r.error) window.open(r.data.signedUrl, '_blank', 'noopener');
  }));
  ctx.el.querySelectorAll('[data-apagar]').forEach((b) => b.addEventListener('click', async () => {
    if (!confirm('Apagar este lançamento? Não dá para desfazer.')) return;
    const [tabelaNome, id] = b.dataset.apagar.split(':');
    const r = await ctx.sb.from(tabelaNome).delete().eq('id', Number(id));
    adminLancamentos(ctx, r.error ? aviso('erro', msgErro(r.error)) : aviso('ok', 'Lançamento apagado.'));
  }));
}

async function adminConfig(ctx, mensagem = '') {
  const { data, error } = await ctx.sb.from('config').select('chave, valor, descricao').order('chave');
  if (error) throw error;
  const editaveis = ['pix_chave', 'pix_recebedor', 'pix_cidade', 'valor_mensalidade', 'valor_manutencao', 'valor_avulsa',
    'valor_convidado', 'valor_multa_ausencia', 'dia_vencimento', 'financeiro_inicio'];
  const rotulo = { pix_chave: 'Chave Pix', pix_recebedor: 'Recebedor do Pix', pix_cidade: 'Cidade do recebedor (Pix)', financeiro_inicio: 'Início do financeiro (AAAA-MM-DD)' };
  const itens = data.filter((c) => editaveis.includes(c.chave)).sort((a, b) => editaveis.indexOf(a.chave) - editaveis.indexOf(b.chave));
  ctx.el.innerHTML = `<h1>Pix e valores</h1>${abasAdmin('config')}${mensagem}
    <form class="formulario-largo" data-config novalidate>
      ${itens.map((c) => `<div class="campo"><label for="cfg-${c.chave}">${esc(rotulo[c.chave] || c.descricao || c.chave)}</label>
        <input id="cfg-${c.chave}" name="${c.chave}" value="${esc(typeof c.valor === 'string' ? c.valor : JSON.stringify(c.valor))}" data-numero="${typeof c.valor === 'number'}"></div>`).join('')}
      <button class="botao" type="submit">Salvar</button>
    </form>
    <p class="ajuda">Mudanças nos valores valem para as próximas cobranças; as já lançadas não mudam.</p>`;
  ctx.el.querySelector('[data-config]').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const inputs = [...ev.target.querySelectorAll('input')];
    for (const i of inputs) {
      const valor = i.dataset.numero === 'true' ? Number(i.value.replace(',', '.')) : i.value.trim();
      if (i.dataset.numero === 'true' && !(valor >= 0)) { adminConfig(ctx, aviso('erro', `Valor inválido em ${i.name}.`)); return; }
      const r = await ctx.sb.from('config').update({ valor, atualizado_em: new Date().toISOString() }).eq('chave', i.name);
      if (r.error) { adminConfig(ctx, aviso('erro', msgErro(r.error))); return; }
    }
    adminConfig(ctx, aviso('ok', 'Salvo.'));
  });
}

export const ROTAS_ADMIN_FIN = {
  comprovantes: adminComprovantes,
  cobrancas: adminCobrancas,
  lancamentos: adminLancamentos,
  config: adminConfig,
};

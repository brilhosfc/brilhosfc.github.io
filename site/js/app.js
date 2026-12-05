// Brilhos F.C. — app (fase 1: login, conta e admin de contas)
import { SUPABASE_URL, SUPABASE_ANON_KEY } from './config.js';
import { ROTAS_PUBLICAS, resumoFicha } from './publico.js';
import { telaPagar, minhaSituacao, ROTAS_ADMIN_FIN } from './financeiro.js';
import { telaLista, ROTAS_ADMIN_LISTA } from './lista.js';

import { carregarMinhaFoto } from './fotos.js';
import { telaMembros } from './membros.js';
import { secaoTimeCoracao } from './times.js';

import { ROTAS_ADMIN_SUMULA } from './sumula.js';

// Telas da diretoria dentro de cada aba
const ADMIN_LISTA = { gerenciar: ROTAS_ADMIN_LISTA.lista, calendario: ROTAS_ADMIN_LISTA.calendario, sumula: ROTAS_ADMIN_SUMULA.sumula };

// Abas agrupadas: cada grupo vira uma barra de subabas. 3º item: quem vê ('logado' ou 'dir').
const GRUPOS = [
  { secao: '/lista', abas: [['/lista', 'Lista'], ['/lista/sumula', 'Súmula', 'dir'], ['/lista/calendario', 'Calendário', 'dir']] },
  { secao: '/classificacao', abas: [['/classificacao', 'Pontos'], ['/artilharia', 'Artilharia'], ['/goleiros', 'Goleiros'], ['/cartoes', 'Cartões'], ['/estatisticas', 'Estatísticas'], ['/premiacao', 'Premiação']] },
  { secao: '/admin', abas: [['/admin', 'Contas', 'dir'], ['/admin/membros', 'Membros', 'dir']] },
  { secao: '/financeiro', abas: [['/financeiro', 'Pagar'], ['/caixa', 'Caixa', 'logado'], ['/financeiro/comprovantes', 'Comprovantes', 'dir'], ['/financeiro/cobrancas', 'Cobranças', 'dir'], ['/financeiro/lancamentos', 'Despesas e entradas', 'dir'], ['/financeiro/config', 'Pix e valores', 'dir']] },
];
// Endereços antigos continuam funcionando
const REDIRECIONAR = {
  '/pagar': '/financeiro', '/admin/lista': '/lista', '/admin/sumula': '/lista/sumula', '/admin/calendario': '/lista/calendario',
  '/admin/comprovantes': '/financeiro/comprovantes', '/admin/cobrancas': '/financeiro/cobrancas',
  '/admin/lancamentos': '/financeiro/lancamentos', '/admin/config': '/financeiro/config',
};
const casa = (rota, h) => rota === h || rota.startsWith(h + '/');
function abaDaRota(rota) {
  let achou = null;
  for (const g of GRUPOS) for (const a of g.abas) if (casa(rota, a[0]) && (!achou || a[0].length > achou.aba[0].length)) achou = { grupo: g, aba: a };
  return achou;
}

const conteudo = document.getElementById('conteudo');
const botaoConta = document.getElementById('botao-conta');

const estado = { sb: null, sessao: null, perfil: null, carregando: true };

const NOMES_PAPEL = { pendente: 'Aguardando aprovação', peladeiro: 'Peladeiro', diretoria: 'Diretoria' };

// ---------- utilidades ----------
function esc(valor) {
  return String(valor ?? '').replace(/[&<>"']/g, (c) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
  ));
}

function mensagemErro(erro) {
  const m = (erro?.message || String(erro || '')).toLowerCase();
  if (m.includes('rate limit') || m.includes('security purposes')) return 'Muitas tentativas seguidas. Espere alguns minutos e tente de novo.';
  if (m.includes('link') && (m.includes('expired') || m.includes('invalid'))) return 'O link venceu ou já foi usado. Peça um novo link (só o último enviado vale).';
  if (m.includes('expired') || m.includes('invalid') && m.includes('token')) return 'Código errado ou vencido. Peça um novo código.';
  if (m.includes('failed to fetch') || m.includes('network')) return 'Sem conexão com o servidor. Confira a internet e tente de novo.';
  if (m.includes('not allowed') || m.includes('signups not allowed')) return 'Cadastro por e-mail desligado no Supabase.';
  return erro?.message || 'Algo deu errado. Tente de novo.';
}

function aviso(tipo, texto) {
  return `<div class="aviso aviso-${tipo}" role="${tipo === 'erro' ? 'alert' : 'status'}">${esc(texto)}</div>`;
}

function render(html, focar = true) {
  conteudo.innerHTML = html;
  if (focar) conteudo.focus({ preventScroll: false });
}

function rotaAtual() {
  const h = location.hash.replace(/^#/, '');
  return h.startsWith('/') ? h : '/';
}

function irPara(rota) {
  if (rotaAtual() === rota) mostrar(); else location.hash = rota;
}

// ---------- Supabase ----------
function criarCliente() {
  if (!SUPABASE_ANON_KEY || !window.supabase?.createClient) return null;
  return window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    // 'implicit': o link do e-mail funciona aberto em qualquer navegador/app de e-mail
    // (no 'pkce' só funcionava no mesmo navegador em que o login foi pedido).
    auth: { flowType: 'implicit', persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
  });
}

async function carregarPerfil() {
  estado.perfil = null;
  if (!estado.sb || !estado.sessao) return;
  const { data, error } = await estado.sb
    .from('perfis')
    .select('user_id, email, nome, papel, jogador_id, aprovado_em, jogadores(nome_exibicao, time_coracao)')
    .eq('user_id', estado.sessao.user.id)
    .maybeSingle();
  if (error) console.error(error);
  estado.perfil = data || null;
}

// Retorno do link/Google no modo implicit: tokens ou erro vêm no hash (#access_token=… / #error=…).
const RETORNO_LOGIN = (() => {
  const h = location.hash.replace(/^#/, '');
  if (h.startsWith('/') || !/(^|&)(access_token|error)=/.test(h)) return null;
  const p = new URLSearchParams(h);
  return { erro: p.get('error_description') || (p.get('error') ? p.get('error') : '') };
})();

function limparUrlDoLogin() {
  if (RETORNO_LOGIN) {
    if (RETORNO_LOGIN.erro) sessionStorage.setItem('erro-login', RETORNO_LOGIN.erro.replace(/\+/g, ' '));
    history.replaceState(null, '', location.pathname + location.search + (RETORNO_LOGIN.erro ? '#/entrar' : '#/conta'));
  }
  const u = new URL(location.href);
  if (u.searchParams.has('code') || u.searchParams.has('error')) {
    const erro = u.searchParams.get('error_description');
    u.search = '';
    history.replaceState(null, '', u.pathname + (location.hash || '#/conta'));
    if (erro) sessionStorage.setItem('erro-login', erro);
  }
}

// ---------- cabeçalho e menu ----------
function atualizarNavegacao() {
  const logado = Boolean(estado.sessao);
  const diretoria = estado.perfil?.papel === 'diretoria';
  botaoConta.textContent = logado ? 'Minha conta' : 'Entrar';
  botaoConta.href = logado ? '#/conta' : '#/entrar';
  document.querySelectorAll('[data-logado]').forEach((a) => { a.hidden = !logado; });
  document.querySelectorAll('[data-diretoria]').forEach((a) => { a.hidden = !diretoria; });
  const rota = rotaAtual();
  const [base] = baseDaRota(rota);
  const achou = abaDaRota(rota);
  const secao = achou?.grupo.secao || { '/rodada': '/rodadas', '/jogador': '/jogadores' }[base] || base;
  document.querySelectorAll('.secoes a').forEach((a) => {
    if (a.getAttribute('href') === '#' + secao) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  });
  // subabas do grupo (só as que a pessoa pode ver; com uma só, a barra some)
  const barra = document.getElementById('subabas');
  const visiveis = achou ? achou.grupo.abas.filter(([, , q]) => !q || (q === 'logado' ? logado : diretoria)) : [];
  barra.hidden = visiveis.length < 2;
  barra.innerHTML = barra.hidden ? '' : visiveis.map(([h, t]) => `<a href="#${h}" ${h === achou.aba[0] ? 'aria-current="page"' : ''}>${esc(t)}</a>`).join('');
}

// ---------- telas ----------
function telaInicio() {
  const semConfig = !estado.sb
    ? aviso('info', 'Site em montagem: a conexão com o banco ainda não foi configurada.')
    : '';
  render(`
    <h1>Pelada Brilhos F.C.</h1>
    <div class="faixa">Temporada 2026 · teste</div>
    ${semConfig}
    <div class="bloco">
      <p>Aqui vão ficar a lista de presença, as súmulas, a classificação, a artilharia e o caixa da pelada.</p>
      <p>Por enquanto dá para criar seu acesso. A diretoria aprova e vincula ao seu nome.</p>
    </div>
    ${estado.sessao ? '' : '<a class="botao" href="#/entrar">Criar meu acesso</a>'}
  `, false);
}

function telaEntrar(etapa = 'email', email = '', mensagem = '') {
  if (!estado.sb) {
    render(`<h1>Entrar</h1>${aviso('info', 'O login ainda não está ligado. Falta configurar a conexão com o banco.')}`);
    return;
  }
  if (estado.sessao) { irPara('/conta'); return; }

  const erroLogin = sessionStorage.getItem('erro-login');
  if (erroLogin) { sessionStorage.removeItem('erro-login'); mensagem = aviso('erro', `O login não terminou: ${mensagemErro({ message: erroLogin })}`); }

  if (etapa === 'codigo') {
    render(`
      <h1>Confira seu e-mail</h1>
      <p>Enviamos um e-mail para <strong>${esc(email)}</strong>. Toque no link do e-mail (pode abrir em qualquer navegador) ou digite abaixo o código, se o e-mail trouxer um. Confira também a caixa de spam e use sempre o <strong>último</strong> e-mail que chegou.</p>
      ${mensagem}
      <form id="form-codigo" class="formulario" novalidate>
        <div class="campo">
          <label for="codigo">Código</label>
          <input id="codigo" name="codigo" inputmode="numeric" autocomplete="one-time-code"
                 pattern="[0-9]{6,10}" maxlength="10" required>
        </div>
        <button class="botao" type="submit">Entrar</button>
        <button class="botao botao-secundario" type="button" id="trocar-email">Usar outro e-mail</button>
      </form>
    `);
    document.getElementById('codigo').focus();
    document.getElementById('trocar-email').addEventListener('click', () => telaEntrar('email', email));
    document.getElementById('form-codigo').addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const botao = ev.submitter || ev.target.querySelector('[type=submit]');
      const token = ev.target.codigo.value.replace(/\D/g, '');
      if (token.length < 6) { telaEntrar('codigo', email, aviso('erro', 'O código tem pelo menos 6 números.')); return; }
      botao.disabled = true;
      const { error } = await estado.sb.auth.verifyOtp({ email, token, type: 'email' });
      if (error) { telaEntrar('codigo', email, aviso('erro', mensagemErro(error))); return; }
      irPara('/conta');
    });
    return;
  }

  render(`
    <h1>Entrar</h1>
    <p>Use sua conta Google ou receba um link de acesso no e-mail. Não tem senha.</p>
    ${mensagem}
    <div class="formulario">
      <button class="botao botao-google" type="button" id="entrar-google">
        <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true"><path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z"/><path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"/><path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z"/><path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z"/></svg>
        Entrar com Google
      </button>
      <div class="separador">ou</div>
      <form id="form-email" novalidate>
        <div class="campo">
          <label for="email">E-mail</label>
          <input id="email" name="email" type="email" autocomplete="email" inputmode="email" value="${esc(email)}" required>
        </div>
        <button class="botao" type="submit">Receber link no e-mail</button>
      </form>
    </div>
  `);

  document.getElementById('entrar-google').addEventListener('click', async () => {
    const { error } = await estado.sb.auth.signInWithOAuth({
      provider: 'google',
      options: { redirectTo: location.origin + location.pathname },
    });
    if (error) telaEntrar('email', email, aviso('erro', mensagemErro(error)));
  });

  document.getElementById('form-email').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const botao = ev.submitter || ev.target.querySelector('[type=submit]');
    const valor = ev.target.email.value.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(valor)) {
      telaEntrar('email', valor, aviso('erro', 'Confira o e-mail digitado.'));
      return;
    }
    botao.disabled = true;
    botao.textContent = 'Enviando…';
    const { error } = await estado.sb.auth.signInWithOtp({
      email: valor,
      options: { shouldCreateUser: true, emailRedirectTo: location.origin + location.pathname },
    });
    if (error) { telaEntrar('email', valor, aviso('erro', mensagemErro(error))); return; }
    telaEntrar('codigo', valor);
  });
}

function telaConta() {
  if (!estado.sessao) { irPara('/entrar'); return; }
  const p = estado.perfil;
  if (!p) {
    render(`<h1>Minha conta</h1>${aviso('erro', 'Não achei seu perfil. Saia e entre de novo; se continuar, avise a diretoria.')}
      <button class="botao botao-secundario" id="sair">Sair</button>`);
    document.getElementById('sair').addEventListener('click', sair);
    return;
  }

  const jogador = p.jogadores?.nome_exibicao;
  let situacao;
  if (p.papel === 'pendente') {
    situacao = `<div class="bloco"><p><span class="status status-analise">⏳ Aguardando aprovação</span></p>
      <p>A diretoria vai conferir e ligar seu acesso ao seu nome. Até lá você vê o mesmo que o público.</p></div>`;
  } else {
    situacao = `<div class="bloco"><p><span class="status status-pago">✓ Acesso aprovado</span> · ${esc(NOMES_PAPEL[p.papel])}</p>
      <p>${jogador ? `Vinculado ao jogador <strong>${esc(jogador)}</strong>.` : 'Ainda sem jogador vinculado. A diretoria faz isso.'}</p></div>`;
  }

  render(`
    <h1>Minha conta</h1>
    <p class="ajuda">${esc(p.email)}</p>
    ${situacao}
    <section data-ficha></section>
    <section data-time-coracao></section>
    <div data-situacao></div>
    <button class="botao botao-secundario" id="sair">Sair</button>
  `);
  document.getElementById('sair').addEventListener('click', sair);
  if (p.papel !== 'pendente' && p.jogador_id) {
    const alvoFicha = conteudo.querySelector('[data-ficha]');
    secaoTimeCoracao(contexto(), conteudo.querySelector('[data-time-coracao]'), p.jogadores?.time_coracao || '');
    resumoFicha(contexto(), p.jogador_id).then((h) => { alvoFicha.innerHTML = h; }).catch(() => { alvoFicha.innerHTML = ''; });
    const alvo = conteudo.querySelector('[data-situacao]');
    alvo.innerHTML = '<p class="ajuda">Carregando sua situação…</p>';
    minhaSituacao(contexto(), alvo).catch((e) => { alvo.innerHTML = aviso('erro', mensagemErro(e)); });
    const alvoFoto = document.createElement('section');
    alvo.before(alvoFoto);
    carregarMinhaFoto(contexto(), alvoFoto).catch((e) => { alvoFoto.innerHTML = aviso('erro', mensagemErro(e)); });
  }
}

async function sair() {
  await estado.sb.auth.signOut();
  irPara('/');
}

async function telaAdmin(mensagem = '') {
  if (!estado.sessao) { irPara('/entrar'); return; }
  if (estado.perfil?.papel !== 'diretoria') {
    render(`<h1>Admin</h1>${aviso('erro', 'Esta área é só da diretoria.')}`);
    return;
  }
  render('<h1>Contas</h1><p class="ajuda">Carregando…</p>', false);

  const [perfisR, jogadoresR, apelidosR] = await Promise.all([
    estado.sb.from('perfis').select('user_id, email, nome, papel, jogador_id, criado_em').order('criado_em'),
    estado.sb.from('v_jogadores_publico').select('id, nome_exibicao, apelido, categoria_atual').order('nome_exibicao'),
    estado.sb.from('jogador_apelidos').select('jogador_id, apelido'),
  ]);
  const erro = perfisR.error || jogadoresR.error || apelidosR.error;
  if (erro) {
    render(`<h1>Contas</h1>${aviso('erro', mensagemErro(erro))}`);
    return;
  }
  const usados = new Map(perfisR.data.filter((p) => p.jogador_id).map((p) => [p.jogador_id, p.user_id]));
  const apelidos = new Map();
  apelidosR.data.forEach((a) => apelidos.set(a.jogador_id, [...(apelidos.get(a.jogador_id) || []), a.apelido]));
  // Só membros atuais (mensalista, manutenção ou goleiro); o já vinculado aparece mesmo se mudou de status
  const membros = jogadoresR.data.filter((j) => ['mensalista', 'goleiro'].includes(j.categoria_atual));
  const porId = new Map(jogadoresR.data.map((j) => [j.id, j]));

  const opcoesJogador = (perfil) => {
    const livres = membros.filter((j) => !usados.has(j.id) || usados.get(j.id) === perfil.user_id);
    const atual = perfil.jogador_id && porId.get(perfil.jogador_id);
    if (atual && !livres.includes(atual)) livres.unshift(atual);
    const sugestao = perfil.jogador_id ? null : sugerirJogador(perfil, livres, apelidos);
    const escolhido = perfil.jogador_id ?? sugestao?.id;
    const ops = livres
      .map((j) => `<option value="${j.id}" ${j.id === escolhido ? 'selected' : ''}>${esc(j.nome_exibicao)}${j === sugestao ? ' (sugestão)' : ''}</option>`)
      .join('');
    return `<option value="" ${escolhido ? '' : 'selected'}>— sem jogador —</option>${ops}
            <option value="novo">+ Jogador novo (nunca jogou)</option>`;
  };

  const item = (p) => {
    const eu = p.user_id === estado.sessao.user.id;
    const idSel = `jog-${p.user_id}`;
    const acoesPapel = p.papel === 'pendente'
      ? `<button class="botao botao-pequeno" data-acao="aprovar" data-user="${p.user_id}">Aprovar</button>`
      : p.papel === 'peladeiro'
        ? `<button class="botao botao-secundario botao-pequeno" data-acao="papel" data-papel="diretoria" data-user="${p.user_id}">Promover a diretoria</button>`
        : `<button class="botao botao-secundario botao-pequeno" data-acao="papel" data-papel="peladeiro" data-user="${p.user_id}" ${eu ? 'data-eu' : ''}>Tirar da diretoria</button>`;
    return `
      <li>
        <div class="nome">${esc(p.nome || 'Sem nome')} · <span class="status ${p.papel === 'pendente' ? 'status-analise' : 'status-pago'}">${p.papel === 'pendente' ? '⏳' : '✓'} ${esc(NOMES_PAPEL[p.papel])}</span></div>
        <div class="email">${esc(p.email)}</div>
        <div class="acoes">
          <label class="ajuda" for="${idSel}" style="margin:0;font-weight:500">Jogador</label>
          <select id="${idSel}" data-user="${p.user_id}" data-escolha-jogador>${opcoesJogador(p)}</select>
        </div>
        <div class="acoes novo-jogador" id="novo-${p.user_id}" hidden>
          <label class="ajuda" for="nome-${p.user_id}" style="margin:0;font-weight:500">Nome</label>
          <input id="nome-${p.user_id}" value="${esc(nomeSugerido(p))}" autocomplete="off">
          <select id="tipo-${p.user_id}" aria-label="Tipo do jogador novo">
            <option value="mensalista">Mensalista</option>
            <option value="goleiro">Goleiro</option>
          </select>
        </div>
        <div class="acoes">
          ${p.papel !== 'pendente' ? `<button class="botao botao-secundario botao-pequeno" data-acao="vincular" data-user="${p.user_id}">Salvar vínculo</button>` : ''}
          ${acoesPapel}
          ${eu ? '' : `<button class="botao botao-perigo botao-pequeno" data-acao="excluir" data-user="${p.user_id}" data-email="${esc(p.email)}">Excluir conta</button>`}
        </div>
      </li>`;
  };

  const pendentes = perfisR.data.filter((p) => p.papel === 'pendente');
  const ativos = perfisR.data.filter((p) => p.papel !== 'pendente');
  render(`
    <h1>Contas</h1>
    ${mensagem}
    <p class="ajuda">A lista de jogadores mostra só mensalistas e goleiros. Quem nunca jogou: escolha "Jogador novo" e escreva o nome.</p>
    <h2>Aguardando aprovação (${pendentes.length})</h2>
    ${pendentes.length ? `<ul class="contas">${pendentes.map(item).join('')}</ul>` : '<p class="ajuda">Ninguém esperando.</p>'}
    <h2>Contas ativas (${ativos.length})</h2>
    <ul class="contas">${ativos.map(item).join('')}</ul>
  `, false);

  conteudo.querySelectorAll('[data-acao]').forEach((b) => b.addEventListener('click', () => acaoAdmin(b)));
  conteudo.querySelectorAll('[data-escolha-jogador]').forEach((s) => {
    const mostrar = () => { document.getElementById(`novo-${s.dataset.user}`).hidden = s.value !== 'novo'; };
    s.addEventListener('change', () => { mostrar(); if (s.value === 'novo') document.getElementById(`nome-${s.dataset.user}`).focus(); });
    mostrar();
  });
}

// Sugestão de jogador a partir do nome da conta Google e do e-mail
function normalizar(s) {
  return String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
}
function palavras(s) {
  return normalizar(s).split(/[^a-z0-9]+/).filter((w) => w.length >= 3);
}
function sugerirJogador(perfil, jogadores, apelidos) {
  const fontes = [...palavras(perfil.nome), ...palavras((perfil.email || '').split('@')[0].replace(/\d+/g, ' '))];
  if (!fontes.length) return null;
  let melhor = null; let pontos = 0;
  for (const j of jogadores) {
    const alvo = new Set([j.nome_exibicao, j.apelido, ...(apelidos.get(j.id) || [])].flatMap(palavras));
    let s = 0;
    for (const f of fontes) {
      for (const a of alvo) {
        if (f === a) s += 3;
        else if (a.length >= 4 && (f.startsWith(a) || a.startsWith(f))) s += 1;
      }
    }
    if (s > pontos) { pontos = s; melhor = j; }
  }
  return melhor;
}
function nomeSugerido(perfil) {
  const base = perfil.nome || (perfil.email || '').split('@')[0].replace(/[\d._-]+/g, ' ');
  return base.trim().split(/\s+/)[0]?.toUpperCase() || '';
}

async function acaoAdmin(botao) {
  const user = botao.dataset.user;
  const sel = document.getElementById(`jog-${user}`);
  const novo = sel?.value === 'novo';
  const jogador = sel?.value && !novo ? Number(sel.value) : null;
  let resposta;
  if (botao.dataset.acao === 'papel' && 'eu' in botao.dataset
      && !confirm('Tirar você mesmo da diretoria? Você perde o acesso ao Admin.')) return;
  if (botao.dataset.acao === 'excluir') {
    if (!confirm(`Excluir a conta ${botao.dataset.email}?

Apaga o login e o e-mail. O histórico do jogador (súmulas, estatísticas e pagamentos) continua. Se a pessoa entrar de novo, cai como acesso novo aguardando aprovação.`)) return;
    botao.disabled = true;
    const r = await estado.sb.rpc('excluir_conta', { p_user: user });
    telaAdmin(r.error ? aviso('erro', mensagemErro(r.error)) : aviso('ok', `Conta ${botao.dataset.email} excluída.`));
    return;
  }
  if (novo && botao.dataset.acao !== 'papel' && botao.dataset.acao !== 'excluir') {
    const nome = document.getElementById(`nome-${user}`).value.trim();
    if (!nome) { telaAdmin(aviso('erro', 'Escreva o nome do jogador novo.')); return; }
    botao.disabled = true;
    resposta = await estado.sb.rpc('criar_jogador_e_vincular', {
      p_user: user, p_nome: nome, p_status: document.getElementById(`tipo-${user}`).value,
    });
  } else if (botao.dataset.acao === 'aprovar') {
    botao.disabled = true;
    resposta = await estado.sb.rpc('aprovar_conta', { p_user: user, p_jogador: jogador });
  } else if (botao.dataset.acao === 'vincular') {
    botao.disabled = true;
    resposta = await estado.sb.rpc('vincular_jogador', { p_user: user, p_jogador: jogador });
  } else if (botao.dataset.acao === 'papel') {
    botao.disabled = true;
    resposta = await estado.sb.rpc('definir_papel', { p_user: user, p_papel: botao.dataset.papel });
  }

  if (resposta?.error) { telaAdmin(aviso('erro', mensagemErro(resposta.error))); return; }
  if (user === estado.sessao.user.id) await carregarPerfil();
  atualizarNavegacao();
  telaAdmin(aviso('ok', 'Pronto, salvo.'));
}

// ---------- roteamento ----------
const ROTAS = { '/entrar': () => telaEntrar(), '/conta': telaConta, '/admin': () => telaAdmin() };

function baseDaRota(rota) {
  const m = rota.match(/^(\/[^/]*)(?:\/(.*))?$/);
  return m ? [m[1], m[2]] : ['/', undefined];
}

function contexto(extra = {}) {
  return {
    sb: estado.sb, el: conteudo, logado: Boolean(estado.sessao), sessao: estado.sessao,
    perfil: estado.perfil, redesenhar: mostrar, ...extra,
  };
}

async function telaPublica(tela, param, extra = {}) {
  render('<p class="ajuda">Carregando…</p>', false);
  const ctx = contexto(extra);
  try {
    await tela(ctx, param);
    conteudo.focus({ preventScroll: true });
  } catch (erro) {
    console.error(erro);
    render(aviso('erro', `Não consegui carregar os dados. ${mensagemErro(erro)}`));
  }
}

function mostrar() {
  atualizarNavegacao();
  if (estado.carregando) return;
  const rota = rotaAtual();
  if (ROTAS[rota]) { ROTAS[rota](); return; }
  for (const [velho, novo] of Object.entries(REDIRECIONAR)) {
    if (casa(rota, velho)) { history.replaceState(null, '', '#' + novo + rota.slice(velho.length)); mostrar(); return; }
  }
  const [base, param] = baseDaRota(rota);
  const exigeDiretoria = () => {
    if (!estado.sessao) { irPara('/entrar'); return false; }
    if (estado.perfil?.papel !== 'diretoria') { render(aviso('erro', 'Esta área é só da diretoria.')); return false; }
    return true;
  };
  if (estado.sb && base === '/financeiro') {
    const [sub, param2] = (param || '').split('/');
    if (!sub) { telaPublica(telaPagar); return; }
    if (ROTAS_ADMIN_FIN[sub]) { if (exigeDiretoria()) telaPublica(ROTAS_ADMIN_FIN[sub], undefined, { param2 }); return; }
  }
  if (estado.sb && rota === '/admin/membros') { if (exigeDiretoria()) telaPublica(telaMembros); return; }
  if (estado.sb && base === '/lista') {
    const [sub, param2] = (param || '').split('/');
    if (ADMIN_LISTA[sub]) { if (exigeDiretoria()) telaPublica(ADMIN_LISTA[sub], undefined, { param2 }); return; }
    telaPublica(telaLista, param); return;
  }
  if (estado.sb && ROTAS_PUBLICAS[base]) { telaPublica(ROTAS_PUBLICAS[base], param); return; }
  telaInicio();
}

async function iniciar() {
  estado.sb = criarCliente();
  if (estado.sb) {
    const { data } = await estado.sb.auth.getSession();
    estado.sessao = data.session;
    await carregarPerfil();
    estado.sb.auth.onAuthStateChange((_evento, sessao) => {
      // Não chamar o Supabase direto dentro deste callback (pode travar); adiar.
      setTimeout(async () => {
        const mudou = (sessao?.user?.id || null) !== (estado.sessao?.user?.id || null);
        estado.sessao = sessao;
        if (mudou) { await carregarPerfil(); mostrar(); }
      }, 0);
    });
  }
  limparUrlDoLogin();
  estado.carregando = false;
  mostrar();
}

window.addEventListener('hashchange', mostrar);
iniciar();

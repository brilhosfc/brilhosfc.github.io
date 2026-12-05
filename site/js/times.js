import { limparCache } from './dados.js';

// Time do coração: clubes das Séries A e B do Brasileirão (temporada 2026).
// O escudo é desenhado nas cores do clube, com a sigla.
const CLUBES = [
  // Série A
  ['athletico-pr', 'Athletico-PR', 'CAP', 'A', '#C8102E', '#000000', '#FFFFFF'],
  ['atletico-mg', 'Atlético-MG', 'CAM', 'A', '#000000', '#FFFFFF', '#FFFFFF'],
  ['bahia', 'Bahia', 'BAH', 'A', '#0B57A4', '#E30613', '#FFFFFF'],
  ['botafogo', 'Botafogo', 'BOT', 'A', '#000000', '#FFFFFF', '#FFFFFF'],
  ['bragantino', 'Red Bull Bragantino', 'RBB', 'A', '#FFFFFF', '#D2003C', '#D2003C'],
  ['chapecoense', 'Chapecoense', 'CHA', 'A', '#00843D', '#FFFFFF', '#FFFFFF'],
  ['corinthians', 'Corinthians', 'COR', 'A', '#000000', '#FFFFFF', '#FFFFFF'],
  ['coritiba', 'Coritiba', 'CFC', 'A', '#00543C', '#FFFFFF', '#FFFFFF'],
  ['cruzeiro', 'Cruzeiro', 'CRU', 'A', '#0033A0', '#FFFFFF', '#FFFFFF'],
  ['flamengo', 'Flamengo', 'FLA', 'A', '#C8102E', '#000000', '#FFFFFF'],
  ['fluminense', 'Fluminense', 'FLU', 'A', '#7A1E3A', '#00613C', '#FFFFFF'],
  ['gremio', 'Grêmio', 'GRE', 'A', '#0D80BF', '#000000', '#FFFFFF'],
  ['internacional', 'Internacional', 'INT', 'A', '#E30613', '#FFFFFF', '#FFFFFF'],
  ['mirassol', 'Mirassol', 'MIR', 'A', '#FFD100', '#00873E', '#00543C'],
  ['palmeiras', 'Palmeiras', 'PAL', 'A', '#006437', '#FFFFFF', '#FFFFFF'],
  ['remo', 'Remo', 'REM', 'A', '#0B1F4B', '#FFFFFF', '#FFFFFF'],
  ['santos', 'Santos', 'SAN', 'A', '#FFFFFF', '#000000', '#000000'],
  ['sao-paulo', 'São Paulo', 'SAO', 'A', '#FFFFFF', '#E30613', '#000000'],
  ['vasco', 'Vasco da Gama', 'VAS', 'A', '#000000', '#FFFFFF', '#FFFFFF'],
  ['vitoria', 'Vitória', 'VIT', 'A', '#E30613', '#000000', '#FFFFFF'],
  // Série B
  ['america-mg', 'América-MG', 'AME', 'B', '#00843D', '#000000', '#FFFFFF'],
  ['athletic', 'Athletic Club', 'ATH', 'B', '#000000', '#FFFFFF', '#FFFFFF'],
  ['atletico-go', 'Atlético-GO', 'ACG', 'B', '#E30613', '#000000', '#FFFFFF'],
  ['avai', 'Avaí', 'AVA', 'B', '#0057A8', '#FFFFFF', '#FFFFFF'],
  ['botafogo-sp', 'Botafogo-SP', 'BFC', 'B', '#E30613', '#FFFFFF', '#FFFFFF'],
  ['ceara', 'Ceará', 'CEA', 'B', '#000000', '#FFFFFF', '#FFFFFF'],
  ['crb', 'CRB', 'CRB', 'B', '#E30613', '#FFFFFF', '#FFFFFF'],
  ['criciuma', 'Criciúma', 'CRI', 'B', '#FFD100', '#000000', '#000000'],
  ['cuiaba', 'Cuiabá', 'CUI', 'B', '#00843D', '#FFD100', '#FFD100'],
  ['fortaleza', 'Fortaleza', 'FOR', 'B', '#0B3B8C', '#E30613', '#FFFFFF'],
  ['goias', 'Goiás', 'GOI', 'B', '#00703C', '#FFFFFF', '#FFFFFF'],
  ['juventude', 'Juventude', 'JUV', 'B', '#00843D', '#FFFFFF', '#FFFFFF'],
  ['londrina', 'Londrina', 'LEC', 'B', '#4FA3DC', '#FFFFFF', '#FFFFFF'],
  ['nautico', 'Náutico', 'NAU', 'B', '#E30613', '#FFFFFF', '#FFFFFF'],
  ['novorizontino', 'Novorizontino', 'NOV', 'B', '#FFD100', '#000000', '#000000'],
  ['operario-pr', 'Operário-PR', 'OPE', 'B', '#000000', '#FFFFFF', '#FFFFFF'],
  ['ponte-preta', 'Ponte Preta', 'PON', 'B', '#FFFFFF', '#000000', '#000000'],
  ['sao-bernardo', 'São Bernardo', 'SBE', 'B', '#FFD100', '#000000', '#000000'],
  ['sport', 'Sport', 'SPO', 'B', '#E30613', '#000000', '#FFFFFF'],
  ['vila-nova', 'Vila Nova', 'VIL', 'B', '#E30613', '#FFFFFF', '#FFFFFF'],
].map(([codigo, nome, sigla, serie, fundo, faixa, texto]) => ({ codigo, nome, sigla, serie, fundo, faixa, texto }));

const POR_CODIGO = new Map(CLUBES.map((c) => [c.codigo, c]));
export const clube = (codigo) => POR_CODIGO.get(codigo) || null;

function esc(v) {
  return String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

// Escudo em SVG: formato de escudo na cor do clube, faixa na segunda cor e a sigla
export function escudo(codigo, tamanho = 28) {
  const c = clube(codigo);
  if (!c) return '';
  return `<svg class="escudo" width="${tamanho}" height="${Math.round(tamanho * 1.15)}" viewBox="0 0 40 46" role="img" aria-label="Escudo ${esc(c.nome)}">
    <path d="M3 3h34v18c0 11-8 18-17 22C11 39 3 32 3 21z" fill="${c.fundo}" stroke="#111" stroke-width="2"/>
    <path d="M4 15h32v7H4z" fill="${c.faixa}" opacity=".9"/>
    <text x="20" y="32" text-anchor="middle" font-family="Arial, sans-serif" font-weight="700" font-size="10" fill="${c.texto}" stroke="${c.fundo}" stroke-width=".6" paint-order="stroke">${esc(c.sigla)}</text>
  </svg>`;
}

// Nome + escudo, para a ficha e a conta
export function selo(codigo) {
  const c = clube(codigo);
  return c ? `<span class="time-coracao">${escudo(codigo)}<span>${esc(c.nome)}</span></span>` : '';
}

// Seção de "Minha conta": escolher o time do coração
export function secaoTimeCoracao(ctx, alvo, atual) {
  const opcoes = (serie) => CLUBES.filter((c) => c.serie === serie)
    .sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'))
    .map((c) => `<option value="${c.codigo}" ${c.codigo === atual ? 'selected' : ''}>${esc(c.nome)}</option>`).join('');
  alvo.innerHTML = `<h2>Time do coração</h2>
    <form class="formulario" data-time novalidate>
      <p data-time-selo>${atual ? selo(atual) : '<span class="ajuda">Nenhum escolhido.</span>'}</p>
      <div class="campo"><label for="time-coracao">Escolha o time</label>
        <select id="time-coracao" name="time">
          <option value="" ${atual ? '' : 'selected'} disabled>Escolha…</option>
          <optgroup label="Série A">${opcoes('A')}</optgroup>
          <optgroup label="Série B">${opcoes('B')}</optgroup>
        </select></div>
      <button class="botao botao-secundario" type="submit">Salvar time</button>
      <div data-time-msg></div>
    </form>`;
  const f = alvo.querySelector('[data-time]');
  f.time.addEventListener('change', () => { alvo.querySelector('[data-time-selo]').innerHTML = selo(f.time.value); });
  f.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const msg = alvo.querySelector('[data-time-msg]');
    if (!f.time.value) { msg.innerHTML = '<div class="aviso aviso-erro" role="alert">Escolha um time.</div>'; return; }
    const r = await ctx.sb.rpc('definir_meu_time', { p_time: f.time.value });
    msg.innerHTML = r.error
      ? `<div class="aviso aviso-erro" role="alert">${esc(r.error.message)}</div>`
      : `<div class="aviso aviso-ok" role="status">Salvo: ${esc(clube(f.time.value).nome)}.</div>`;
    limparCache();
  });
}

// Gráficos simples em SVG (sem biblioteca): barras, linha e barras horizontais.
// Regras (guia dataviz): marcas finas, topo arredondado de 4px no valor, 2px de
// espaço entre barras, linha de 2px, marcadores de 8px, dica em todo gráfico,
// texto sempre nas cores de texto, tabela alternativa e uma série = sem legenda.

function esc(v) {
  return String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
const W = 360;

function escalaY(min, max) {
  const lo = Math.min(0, min); const hi = Math.max(0, max);
  const faixa = hi - lo || 1;
  const bruto = faixa / 4;
  const pot = 10 ** Math.floor(Math.log10(bruto));
  const passo = [1, 2, 5, 10].map((m) => m * pot).find((p) => p >= bruto);
  const ini = Math.floor(lo / passo) * passo; const fim = Math.ceil(hi / passo) * passo;
  const marcas = [];
  for (let v = ini; v <= fim + passo / 2; v += passo) marcas.push(+v.toFixed(6));
  return { ini, fim, marcas };
}

function tabela(titulo, dados, formato) {
  return `<details class="grafico-tabela"><summary>Ver como tabela</summary>
    <table class="tabela"><caption class="sr">${esc(titulo)}</caption>
      <thead><tr><th scope="col">Item</th><th scope="col" class="num">Valor</th></tr></thead>
      <tbody>${dados.map((d) => `<tr><td>${esc(d.rotulo)}</td><td class="num">${esc(formato(d.valor))}</td></tr>`).join('')}</tbody></table></details>`;
}

const barraArredondada = (x, y, w, h) => {
  const r = Math.min(4, w / 2, h);
  return `M${x},${y + h}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h}Z`;
};

// Barras verticais (uma série). dados: [{ rotulo, valor, dica }]
export function graficoBarras({ titulo, dados, cor, formato = (v) => String(v), altura = 190 }) {
  if (!dados.length) return '<p class="ajuda">Sem dados ainda.</p>';
  const m = { l: 30, r: 6, t: 10, b: 24 };
  const h = altura - m.t - m.b; const larg = W - m.l - m.r;
  const { ini, fim, marcas } = escalaY(0, Math.max(...dados.map((d) => d.valor)));
  const y = (v) => m.t + h - ((v - ini) / (fim - ini)) * h;
  const banda = larg / dados.length; const bw = Math.max(2, banda - 2);
  const passoRot = Math.ceil(dados.length / 9);
  const grade = marcas.map((v) => `<line class="grade" x1="${m.l}" x2="${W - m.r}" y1="${y(v)}" y2="${y(v)}"/><text class="eixo" x="${m.l - 4}" y="${y(v) + 3.5}" text-anchor="end">${esc(formato(v))}</text>`).join('');
  const barras = dados.map((d, i) => {
    const x = m.l + i * banda + 1; const topo = y(Math.max(d.valor, 0)); const alt = Math.max(0, y(0) - topo);
    return `${alt > 0 ? `<path d="${barraArredondada(x, topo, bw, alt)}" fill="${cor}"/>` : ''}
      <rect class="alvo" x="${m.l + i * banda}" y="${m.t}" width="${banda}" height="${h}" tabindex="0" role="img"
        aria-label="${esc(d.dica || `${d.rotulo}: ${formato(d.valor)}`)}" data-dica="${esc(d.dica || `${d.rotulo}: ${formato(d.valor)}`)}"/>
      ${i % passoRot === 0 ? `<text class="eixo" x="${x + bw / 2}" y="${altura - 8}" text-anchor="middle">${esc(d.rotulo)}</text>` : ''}`;
  }).join('');
  return `<figure class="grafico"><figcaption>${esc(titulo)}</figcaption>
    <svg viewBox="0 0 ${W} ${altura}" aria-hidden="false" role="group" aria-label="${esc(titulo)}">${grade}
      <line class="base" x1="${m.l}" x2="${W - m.r}" y1="${y(0)}" y2="${y(0)}"/>${barras}</svg>
    <div class="dica" hidden></div>${tabela(titulo, dados, formato)}</figure>`;
}

// Linha (uma série, ao longo do tempo). dados: [{ rotulo, valor, dica }]
export function graficoLinha({ titulo, dados, cor, formato = (v) => String(v), altura = 190 }) {
  if (!dados.length) return '<p class="ajuda">Sem dados ainda.</p>';
  const m = { l: 44, r: 10, t: 12, b: 24 };
  const h = altura - m.t - m.b; const larg = W - m.l - m.r;
  const vals = dados.map((d) => d.valor);
  const { ini, fim, marcas } = escalaY(Math.min(...vals), Math.max(...vals));
  const y = (v) => m.t + h - ((v - ini) / (fim - ini)) * h;
  const x = (i) => m.l + (dados.length === 1 ? larg / 2 : (i * larg) / (dados.length - 1));
  const passoRot = Math.ceil(dados.length / 7);
  const grade = marcas.map((v) => `<line class="grade" x1="${m.l}" x2="${W - m.r}" y1="${y(v)}" y2="${y(v)}"/><text class="eixo" x="${m.l - 4}" y="${y(v) + 3.5}" text-anchor="end">${esc(formato(v))}</text>`).join('');
  const caminho = dados.map((d, i) => `${i ? 'L' : 'M'}${x(i)},${y(d.valor)}`).join('');
  const banda = larg / Math.max(1, dados.length - 1);
  const pontos = dados.map((d, i) => `<circle cx="${x(i)}" cy="${y(d.valor)}" r="4" fill="${cor}" class="marca"/>
      <rect class="alvo" x="${x(i) - banda / 2}" y="${m.t}" width="${banda}" height="${h}" tabindex="0" role="img" data-x="${x(i)}"
        aria-label="${esc(d.dica || `${d.rotulo}: ${formato(d.valor)}`)}" data-dica="${esc(d.dica || `${d.rotulo}: ${formato(d.valor)}`)}"/>
      ${i % passoRot === 0 || i === dados.length - 1 ? `<text class="eixo" x="${x(i)}" y="${altura - 8}" text-anchor="middle">${esc(d.rotulo)}</text>` : ''}`).join('');
  return `<figure class="grafico"><figcaption>${esc(titulo)}</figcaption>
    <svg viewBox="0 0 ${W} ${altura}" role="group" aria-label="${esc(titulo)}">${grade}
      <line class="base" x1="${m.l}" x2="${W - m.r}" y1="${y(0)}" y2="${y(0)}"/>
      <line class="mira" x1="0" x2="0" y1="${m.t}" y2="${m.t + h}" visibility="hidden"/>
      <path d="${caminho}" fill="none" stroke="${cor}" stroke-width="2" stroke-linejoin="round"/>${pontos}</svg>
    <div class="dica" hidden></div>${tabela(titulo, dados, formato)}</figure>`;
}

// Barras horizontais com rótulo direto (categorias). dados: [{ rotulo, valor }]
export function barrasHorizontais({ titulo, dados, cor, formato = (v) => String(v) }) {
  if (!dados.length) return `<figure class="grafico"><figcaption>${esc(titulo)}</figcaption><p class="ajuda">Sem lançamentos ainda.</p></figure>`;
  const max = Math.max(...dados.map((d) => d.valor)) || 1;
  return `<figure class="grafico"><figcaption>${esc(titulo)}</figcaption>
    <ul class="barras-h">${dados.map((d) => `<li><span class="rot">${esc(d.rotulo)}</span>
      <span class="trilho"><span class="barra" style="width:${Math.max(1, (d.valor / max) * 100)}%;background:${cor}"></span></span>
      <span class="val">${esc(formato(d.valor))}</span></li>`).join('')}</ul></figure>`;
}

// Dicas: passar o dedo/mouse ou focar com o teclado mostra o valor
export function ativarGraficos(raiz) {
  raiz.querySelectorAll('figure.grafico').forEach((fig) => {
    const dica = fig.querySelector('.dica'); const svg = fig.querySelector('svg'); const mira = fig.querySelector('.mira');
    if (!dica || !svg) return;
    const mostrar = (alvo) => {
      dica.textContent = alvo.dataset.dica; dica.hidden = false;
      const rf = fig.getBoundingClientRect(); const ra = alvo.getBoundingClientRect();
      const esquerda = Math.min(Math.max(ra.left - rf.left + ra.width / 2 - dica.offsetWidth / 2, 0), rf.width - dica.offsetWidth);
      dica.style.left = `${esquerda}px`; dica.style.top = `${Math.max(0, ra.top - rf.top - 4)}px`;
      if (mira && alvo.dataset.x) { mira.setAttribute('x1', alvo.dataset.x); mira.setAttribute('x2', alvo.dataset.x); mira.setAttribute('visibility', 'visible'); }
    };
    const esconder = () => { dica.hidden = true; mira?.setAttribute('visibility', 'hidden'); };
    svg.querySelectorAll('.alvo').forEach((a) => {
      a.addEventListener('pointerenter', () => mostrar(a));
      a.addEventListener('focus', () => mostrar(a));
      a.addEventListener('pointerleave', esconder);
      a.addEventListener('blur', esconder);
    });
  });
}

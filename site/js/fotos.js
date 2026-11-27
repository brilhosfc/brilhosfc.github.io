// Fotos: perfil do jogador (Minha conta) e time vencedor da rodada (diretoria).
// Depois de escolher a imagem abre uma janela de ajuste (arrastar + zoom);
// o recorte sai do próprio navegador já no tamanho certo, em JPEG.

function esc(v) {
  return String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
const aviso = (tipo, t) => `<div class="aviso aviso-${tipo}" role="${tipo === 'erro' ? 'alert' : 'status'}">${esc(t)}</div>`;

export function urlFoto(sb, caminho) {
  return caminho ? sb.storage.from('fotos').getPublicUrl(caminho).data.publicUrl : null;
}

// ---------- Janela de ajuste ----------
// proporcao = largura/altura do recorte; saida = largura final em px; circulo = mostra guia redonda
export async function ajustarFoto(arquivo, { proporcao = 1, saida = 600, circulo = false, titulo = 'Ajustar foto' } = {}) {
  if (!arquivo) return null;
  if (!arquivo.type.startsWith('image/')) throw new Error('O arquivo precisa ser uma imagem.');
  const img = await createImageBitmap(arquivo);

  const W = Math.min(360, Math.round(window.innerWidth * 0.82));
  const H = Math.round(W / proporcao);
  const base = Math.max(W / img.width, H / img.height);   // começa cobrindo o quadro
  let zoom = 1;
  let ox; let oy;
  const escala = () => base * zoom;
  const limitar = () => {
    ox = Math.min(0, Math.max(W - img.width * escala(), ox));
    oy = Math.min(0, Math.max(H - img.height * escala(), oy));
  };
  ox = (W - img.width * escala()) / 2;
  oy = (H - img.height * escala()) / 2;

  const dlg = document.createElement('dialog');
  dlg.className = 'ajuste-foto';
  dlg.setAttribute('aria-labelledby', 'ajuste-titulo');
  dlg.innerHTML = `
    <h2 id="ajuste-titulo">${esc(titulo)}</h2>
    <p class="ajuda">Arraste a foto para enquadrar e use o controle para aproximar. No teclado: setas movem.</p>
    <canvas width="${W}" height="${H}" tabindex="0" aria-label="Pré-visualização do recorte"></canvas>
    <label for="ajuste-zoom">Zoom</label>
    <input id="ajuste-zoom" type="range" min="1" max="4" step="0.01" value="1">
    <div class="acoes-linha">
      <button class="botao" type="button" data-usar>Usar foto</button>
      <button class="botao botao-secundario" type="button" data-cancelar>Cancelar</button>
    </div>`;
  document.body.append(dlg);
  const cv = dlg.querySelector('canvas');
  const c = cv.getContext('2d');

  const desenhar = () => {
    c.clearRect(0, 0, W, H);
    c.drawImage(img, ox, oy, img.width * escala(), img.height * escala());
    if (circulo) {
      c.save();
      c.fillStyle = 'rgba(0,0,0,.45)';
      c.beginPath(); c.rect(0, 0, W, H); c.arc(W / 2, H / 2, Math.min(W, H) / 2 - 2, 0, Math.PI * 2, true); c.fill('evenodd');
      c.restore();
    }
    c.strokeStyle = '#fff'; c.lineWidth = 2;
    if (circulo) { c.beginPath(); c.arc(W / 2, H / 2, Math.min(W, H) / 2 - 2, 0, Math.PI * 2); c.stroke(); } else c.strokeRect(1, 1, W - 2, H - 2);
  };

  const mudarZoom = (novo) => {
    const cx = (W / 2 - ox) / escala(); const cy = (H / 2 - oy) / escala();   // ponto central na imagem
    zoom = Math.min(4, Math.max(1, novo));
    ox = W / 2 - cx * escala(); oy = H / 2 - cy * escala();
    limitar(); desenhar();
  };

  // arrastar (mouse e toque)
  let arrasto = null;
  cv.addEventListener('pointerdown', (e) => { arrasto = { x: e.clientX, y: e.clientY, ox, oy }; cv.setPointerCapture(e.pointerId); });
  cv.addEventListener('pointermove', (e) => {
    if (!arrasto) return;
    ox = arrasto.ox + (e.clientX - arrasto.x); oy = arrasto.oy + (e.clientY - arrasto.y);
    limitar(); desenhar();
  });
  const soltar = () => { arrasto = null; };
  cv.addEventListener('pointerup', soltar); cv.addEventListener('pointercancel', soltar);
  cv.addEventListener('wheel', (e) => { e.preventDefault(); mudarZoom(zoom * (e.deltaY < 0 ? 1.08 : 0.93)); dlg.querySelector('#ajuste-zoom').value = zoom; }, { passive: false });
  cv.addEventListener('keydown', (e) => {
    const passo = 10;
    const mov = { ArrowLeft: [passo, 0], ArrowRight: [-passo, 0], ArrowUp: [0, passo], ArrowDown: [0, -passo] }[e.key];
    if (!mov) return;
    e.preventDefault(); ox += mov[0]; oy += mov[1]; limitar(); desenhar();
  });
  dlg.querySelector('#ajuste-zoom').addEventListener('input', (e) => mudarZoom(Number(e.target.value)));

  desenhar();
  dlg.showModal();
  cv.focus();

  return new Promise((resolve) => {
    const fechar = (valor) => { dlg.close(); dlg.remove(); resolve(valor); };
    dlg.addEventListener('cancel', (e) => { e.preventDefault(); fechar(null); });
    dlg.querySelector('[data-cancelar]').addEventListener('click', () => fechar(null));
    dlg.querySelector('[data-usar]').addEventListener('click', () => {
      const f = saida / W;
      const out = document.createElement('canvas');
      out.width = saida; out.height = Math.round(saida / proporcao);
      out.getContext('2d').drawImage(img, ox * f, oy * f, img.width * escala() * f, img.height * escala() * f);
      out.toBlob((b) => fechar(b), 'image/jpeg', 0.88);
    });
  });
}

async function enviarBlob(sb, caminho, blob) {
  const up = await sb.storage.from('fotos').upload(caminho, blob, { contentType: 'image/jpeg', upsert: false });
  if (up.error) throw up.error;
  return caminho;
}

// ---------- Minha conta ----------
export function secaoMinhaFoto(ctx, alvo, fotoAtual, mensagem = '') {
  const url = urlFoto(ctx.sb, fotoAtual);
  alvo.innerHTML = `<h2>Minha foto</h2>${mensagem}
    <div class="foto-perfil">
      ${url ? `<img src="${esc(url)}" alt="Sua foto" width="120" height="120">` : '<span class="foto-vazia" aria-hidden="true">?</span>'}
      <div>
        <label for="foto-arq">${url ? 'Trocar foto' : 'Escolher foto'}</label>
        <input id="foto-arq" type="file" accept="image/*">
        ${url ? '<div class="acoes-linha"><button class="botao botao-secundario botao-pequeno" type="button" data-remover>Remover foto</button></div>' : ''}
        <p class="ajuda">Depois de escolher, ajuste o enquadramento. Aparece na sua ficha de jogador, que é pública.</p>
        <p class="ajuda" data-msg role="status"></p>
      </div>
    </div>`;
  const entrada = alvo.querySelector('#foto-arq');
  entrada.addEventListener('change', async () => {
    const arq = entrada.files[0];
    try {
      const blob = await ajustarFoto(arq, { proporcao: 1, saida: 600, circulo: true, titulo: 'Ajustar sua foto' });
      if (!blob) { entrada.value = ''; return; }
      alvo.querySelector('[data-msg]').textContent = 'Enviando…';
      const caminho = await enviarBlob(ctx.sb, `jogadores/${ctx.perfil.jogador_id}/${Date.now()}.jpg`, blob);
      const r = await ctx.sb.rpc('definir_minha_foto', { p_caminho: caminho });
      if (r.error) throw r.error;
      secaoMinhaFoto(ctx, alvo, caminho, aviso('ok', 'Foto salva.'));
    } catch (e) {
      secaoMinhaFoto(ctx, alvo, fotoAtual, aviso('erro', e.message || 'Não consegui salvar a foto.'));
    }
  });
  alvo.querySelector('[data-remover]')?.addEventListener('click', async () => {
    if (!confirm('Remover sua foto?')) return;
    const r = await ctx.sb.rpc('definir_minha_foto', { p_caminho: null });
    secaoMinhaFoto(ctx, alvo, r.error ? fotoAtual : null, r.error ? aviso('erro', r.error.message) : aviso('ok', 'Foto removida.'));
  });
}

export async function carregarMinhaFoto(ctx, alvo) {
  const { data } = await ctx.sb.from('v_jogadores_publico').select('foto').eq('id', ctx.perfil.jogador_id).maybeSingle();
  secaoMinhaFoto(ctx, alvo, data?.foto || null);
}

// ---------- Foto do time vencedor (diretoria) ----------
export function formFotoRodada(ctx, rodada, alvo, aoSalvar) {
  alvo.innerHTML = `<div class="formulario-largo">
      <label for="foto-rod">${rodada.foto ? 'Trocar foto do time vencedor' : 'Foto do time vencedor'}</label>
      <input id="foto-rod" type="file" accept="image/*">
      ${rodada.foto ? '<div class="acoes-linha"><button class="botao botao-secundario botao-pequeno" type="button" data-tirar-foto>Tirar foto</button></div>' : ''}
      <p class="ajuda" data-msg role="status">Depois de escolher, ajuste o enquadramento.</p>
    </div>`;
  const msg = (t) => { alvo.querySelector('[data-msg]').textContent = t; };
  const entrada = alvo.querySelector('#foto-rod');
  entrada.addEventListener('change', async () => {
    try {
      const blob = await ajustarFoto(entrada.files[0], { proporcao: 3 / 2, saida: 1500, titulo: 'Ajustar foto do time' });
      if (!blob) { entrada.value = ''; return; }
      msg('Enviando…');
      const caminho = await enviarBlob(ctx.sb, `rodadas/${rodada.id}-${Date.now()}.jpg`, blob);
      const r = await ctx.sb.from('rodadas').update({ foto: caminho }).eq('id', rodada.id);
      if (r.error) throw r.error;
      aoSalvar(caminho);
    } catch (e) { msg(e.message || 'Não consegui enviar a foto.'); }
  });
  alvo.querySelector('[data-tirar-foto]')?.addEventListener('click', async () => {
    if (!confirm('Tirar a foto desta rodada?')) return;
    const r = await ctx.sb.from('rodadas').update({ foto: null }).eq('id', rodada.id);
    if (r.error) msg(r.error.message); else aoSalvar(null);
  });
}

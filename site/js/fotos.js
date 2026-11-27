// Fotos: perfil do jogador (Minha conta) e time vencedor da rodada (diretoria).
// As fotos ficam no bucket público "fotos"; o site reduz a imagem antes de enviar.

function esc(v) {
  return String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
const aviso = (tipo, t) => `<div class="aviso aviso-${tipo}" role="${tipo === 'erro' ? 'alert' : 'status'}">${esc(t)}</div>`;

export function urlFoto(sb, caminho) {
  return caminho ? sb.storage.from('fotos').getPublicUrl(caminho).data.publicUrl : null;
}

// Reduz para no máximo `lado` px no maior lado e converte para JPEG
async function reduzir(arquivo, lado) {
  const img = await createImageBitmap(arquivo);
  const escala = Math.min(1, lado / Math.max(img.width, img.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(img.width * escala);
  canvas.height = Math.round(img.height * escala);
  canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
  return new Promise((ok, falha) => canvas.toBlob((b) => (b ? ok(b) : falha(new Error('Não consegui ler a imagem.'))), 'image/jpeg', 0.85));
}

async function enviar(sb, caminho, arquivo, lado) {
  if (!arquivo) throw new Error('Escolha uma foto.');
  if (!arquivo.type.startsWith('image/')) throw new Error('O arquivo precisa ser uma imagem.');
  const blob = await reduzir(arquivo, lado);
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
      <form data-foto novalidate>
        <label for="foto-arq">Escolher foto</label>
        <input id="foto-arq" name="arq" type="file" accept="image/*">
        <div class="acoes-linha">
          <button class="botao botao-pequeno" type="submit">Salvar foto</button>
          ${url ? '<button class="botao botao-secundario botao-pequeno" type="button" data-remover>Remover foto</button>' : ''}
        </div>
        <p class="ajuda">Aparece na sua ficha de jogador, que é pública.</p>
      </form>
    </div>`;
  const f = alvo.querySelector('[data-foto]');
  f.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const botao = f.querySelector('[type=submit]');
    botao.disabled = true; botao.textContent = 'Enviando…';
    try {
      const caminho = await enviar(ctx.sb, `jogadores/${ctx.perfil.jogador_id}/${Date.now()}.jpg`, f.arq.files[0], 600);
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
  alvo.innerHTML = `<form class="formulario-largo" data-foto-rodada novalidate>
      <label for="foto-rod">Foto do time vencedor</label>
      <input id="foto-rod" name="arq" type="file" accept="image/*">
      <div class="acoes-linha">
        <button class="botao botao-pequeno" type="submit">${rodada.foto ? 'Trocar foto' : 'Enviar foto'}</button>
        ${rodada.foto ? '<button class="botao botao-secundario botao-pequeno" type="button" data-tirar-foto>Tirar foto</button>' : ''}
      </div>
      <p class="ajuda" data-msg role="status"></p>
    </form>`;
  const f = alvo.querySelector('[data-foto-rodada]');
  const msg = (t) => { f.querySelector('[data-msg]').textContent = t; };
  f.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const botao = f.querySelector('[type=submit]');
    botao.disabled = true; msg('Enviando…');
    try {
      const caminho = await enviar(ctx.sb, `rodadas/${rodada.id}-${Date.now()}.jpg`, f.arq.files[0], 1600);
      const r = await ctx.sb.from('rodadas').update({ foto: caminho }).eq('id', rodada.id);
      if (r.error) throw r.error;
      aoSalvar(caminho);
    } catch (e) { botao.disabled = false; msg(e.message || 'Não consegui enviar a foto.'); }
  });
  alvo.querySelector('[data-tirar-foto]')?.addEventListener('click', async () => {
    if (!confirm('Tirar a foto desta rodada?')) return;
    const r = await ctx.sb.from('rodadas').update({ foto: null }).eq('id', rodada.id);
    if (r.error) msg(r.error.message); else aoSalvar(null);
  });
}

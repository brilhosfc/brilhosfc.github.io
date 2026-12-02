// Diretoria: status dos membros (mensalista, manutenção, goleiro, saiu) com data de início.
// A mudança fecha o período anterior no dia anterior; meses passados continuam valendo.
import { formatarData } from './dados.js';

function esc(v) {
  return String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
const aviso = (tipo, t) => `<div class="aviso aviso-${tipo}" role="${tipo === 'erro' ? 'alert' : 'status'}">${esc(t)}</div>`;
const msgErro = (e) => e?.message || String(e || 'Algo deu errado.');
const hojeISO = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
const dataLonga = (iso) => formatarData(iso, { day: '2-digit', month: '2-digit', year: 'numeric' });

const NOMES = { mensalista: 'Mensalista', manutencao: 'Manutenção', goleiro: 'Goleiro', saiu: 'Saiu', convidado: 'Convidado' };
const ORDEM = ['mensalista', 'manutencao', 'goleiro'];

export async function telaMembros(ctx, mensagem = '', escolhido = null) {
  const [jog, st] = await Promise.all([
    ctx.sb.from('jogadores').select('id, nome_exibicao, apelido, numero_camisa').order('nome_exibicao').limit(5000),
    ctx.sb.from('jogador_status').select('jogador_id, status, inicio, fim, observacao').order('inicio').limit(5000),
  ]);
  if (jog.error || st.error) throw jog.error || st.error;
  const hoje = hojeISO();
  const hist = new Map();
  for (const s of st.data) { if (!hist.has(s.jogador_id)) hist.set(s.jogador_id, []); hist.get(s.jogador_id).push(s); }
  const atual = (id) => (hist.get(id) || []).find((s) => s.inicio <= hoje && (!s.fim || s.fim >= hoje))?.status || 'convidado';
  const jogadores = jog.data.map((j) => ({ ...j, status: atual(j.id) }));
  const membros = jogadores.filter((j) => ORDEM.includes(j.status))
    .sort((a, b) => ORDEM.indexOf(a.status) - ORDEM.indexOf(b.status) || a.nome_exibicao.localeCompare(b.nome_exibicao, 'pt-BR'));
  const outros = jogadores.filter((j) => !ORDEM.includes(j.status));
  const sel = escolhido ?? membros[0]?.id;

  const periodo = (s) => `${NOMES[s.status]} desde ${dataLonga(s.inicio)}${s.fim ? ` até ${dataLonga(s.fim)}` : ''}${s.observacao ? ` (${esc(s.observacao)})` : ''}`;
  const linha = (j) => `<li><span><strong>${esc(j.nome_exibicao)}</strong>${j.numero_camisa != null ? ` <small>#${j.numero_camisa}</small>` : ''}<br>
      <small>${(hist.get(j.id) || []).slice().reverse().map(periodo).join('<br>') || 'Sem histórico (convidado)'}</small></span>
      <span class="status ${j.status === 'manutencao' ? 'status-analise' : j.status === 'saiu' || j.status === 'convidado' ? 'status-pendente' : 'status-pago'}">${NOMES[j.status]}</span>
      <button class="botao botao-secundario botao-pequeno" type="button" data-editar="${j.id}">Mudar</button></li>`;
  const opcao = (j) => `<option value="${j.id}" ${j.id === sel ? 'selected' : ''}>${esc(j.nome_exibicao)} (${NOMES[j.status]})</option>`;

  ctx.el.innerHTML = `<h1>Membros</h1>${mensagem}
    <p class="ajuda">O status vale a partir da data escolhida e o anterior termina no dia antes. Quem sai continua com os meses anteriores valendo e, dali em diante, não é cobrado nem aparece nos rankings. Manutenção (machucado) paga a taxa menor; se jogar no mês, paga a mensalidade cheia.</p>
    <form class="formulario-largo barra-diretoria" data-status novalidate>
      <h2>Mudar status</h2>
      <div class="campo"><label for="ms-jog">Jogador</label><select id="ms-jog" name="jog">
        <optgroup label="Membros">${membros.map(opcao).join('')}</optgroup>
        <optgroup label="Convidados e ex-membros">${outros.map(opcao).join('')}</optgroup>
      </select></div>
      <p class="ajuda" data-hist-escolhido></p>
      <div class="campo"><label for="ms-status">Novo status</label><select id="ms-status" name="status">
        ${['mensalista', 'manutencao', 'goleiro', 'saiu'].map((s) => `<option value="${s}">${NOMES[s]}</option>`).join('')}</select></div>
      <div class="campo"><label for="ms-inicio">A partir de</label><input id="ms-inicio" name="inicio" type="date" value="${hoje}"></div>
      <div class="campo"><label for="ms-obs">Observação (opcional)</label><input id="ms-obs" name="obs" maxlength="80" autocomplete="off" placeholder="ex.: machucou o joelho"></div>
      <p class="acoes-linha"><button class="botao" type="submit">Salvar mudança</button>
        <button class="botao botao-secundario botao-pequeno" type="button" data-desfazer>Desfazer a última mudança</button></p>
    </form>
    <h2>Membros atuais (${membros.length})</h2>
    <ul class="lista-fin">${membros.map(linha).join('')}</ul>
    <details><summary>Convidados e ex-membros (${outros.length})</summary><ul class="lista-fin">${outros.map(linha).join('')}</ul></details>`;

  const f = ctx.el.querySelector('[data-status]');
  const nomeEscolhido = () => f.jog.selectedOptions[0].textContent.replace(/ \([^)]*\)$/, '');
  const mostrarHist = () => {
    const id = Number(f.jog.value);
    const h = (hist.get(id) || []).slice().reverse();
    ctx.el.querySelector('[data-hist-escolhido]').innerHTML = h.length ? `Histórico: ${h.map(periodo).join(' · ')}` : 'Sem histórico: hoje é convidado.';
    const j = jogadores.find((x) => x.id === id);
    // já sugere um status diferente do atual
    f.status.value = j?.status === 'mensalista' ? 'manutencao' : 'mensalista';
  };
  mostrarHist();
  f.jog.addEventListener('change', mostrarHist);
  const recarregar = (m) => telaMembros(ctx, m, Number(f.jog.value));
  f.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const nome = nomeEscolhido();
    if (!f.inicio.value) { recarregar(aviso('erro', 'Escolha a data.')); return; }
    if (!confirm(`${nome}: ${NOMES[f.status.value]} a partir de ${dataLonga(f.inicio.value)}?`)) return;
    const res = await ctx.sb.rpc('mudar_status_membro', { p_jogador: Number(f.jog.value), p_status: f.status.value, p_inicio: f.inicio.value, p_observacao: f.obs.value || null });
    recarregar(res.error ? aviso('erro', msgErro(res.error)) : aviso('ok', `${nome}: ${NOMES[f.status.value]} a partir de ${dataLonga(f.inicio.value)}.`));
  });
  ctx.el.querySelector('[data-desfazer]').addEventListener('click', async () => {
    const nome = nomeEscolhido();
    if (!confirm(`Desfazer a última mudança de status de ${nome}? O período anterior volta a valer.`)) return;
    const res = await ctx.sb.rpc('desfazer_ultimo_status', { p_jogador: Number(f.jog.value) });
    recarregar(res.error ? aviso('erro', msgErro(res.error)) : aviso('ok', `Última mudança de ${nome} desfeita.`));
  });
  ctx.el.querySelectorAll('[data-editar]').forEach((b) => b.addEventListener('click', () => {
    f.jog.value = b.dataset.editar; mostrarHist(); f.scrollIntoView({ behavior: 'smooth' }); f.status.focus();
  }));
}

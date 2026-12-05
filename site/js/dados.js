// Dados públicos da pelada: busca no Supabase (só leitura) e cálculos das estatísticas.

const cache = new Map();
export const limparCache = () => cache.clear();

export async function carregarTemporadas(sb) {
  const { data, error } = await sb.from('temporadas').select('ano, eh_teste, total_rodadas').order('ano', { ascending: false });
  if (error) throw error;
  return data;
}

export async function carregarTemporada(sb, ano) {
  if (cache.has(ano)) return cache.get(ano);
  const [rod, part, pts, jog, unif, susp] = await Promise.all([
    sb.from('rodadas').select('id, numero, tipo, data, estado, uniforme_a, uniforme_b, placar_a, placar_b, gols_contra_a, gols_contra_b, foto, times, uniforme_c, placar_c, gols_contra_c, campeao')
      .eq('temporada', ano).order('data'),
    sb.from('participacoes').select('rodada_id, jogador_id, lado, funcao, capitao, gols, amarelos, vermelhos, convidado_de, rodadas!inner(temporada)')
      .eq('rodadas.temporada', ano).limit(5000),
    sb.from('v_pontos_rodada').select('rodada_id, jogador_id, goleiro, so_presenca, resultado, pontos, categoria')
      .eq('temporada', ano).limit(5000),
    sb.from('v_jogadores_publico').select('id, nome_exibicao, numero_camisa, apelido, categoria_atual, foto, time_coracao').limit(5000),
    sb.from('uniformes').select('*'),
    sb.from('suspensoes').select('jogador_id, rodada_origem_id, jogos, situacao, observacao'),
  ]);
  const erro = rod.error || part.error || pts.error || jog.error || unif.error || susp.error;
  if (erro) throw erro;
  const d = montar(rod.data, part.data, pts.data, jog.data, unif.data, susp.data);
  cache.set(ano, d);
  return d;
}

export async function carregarCaixa(sb) {
  const [cx, rec] = await Promise.all([
    sb.from('v_caixa_publico').select('*').maybeSingle(),
    sb.from('v_a_receber_publico').select('*'),
  ]);
  if (cx.error || rec.error) throw cx.error || rec.error;
  return { caixa: cx.data || { entradas: 0, saidas: 0, saldo: 0 }, aReceber: rec.data || [] };
}

function montar(rodadas, participacoes, pontos, jogadores, uniformes, suspensoes) {
  const jog = new Map(jogadores.map((j) => [j.id, j]));
  const unif = new Map(uniformes.map((u) => [u.codigo, u]));
  const rod = new Map(rodadas.map((r) => [r.id, { ...r, part: [] }]));
  for (const p of participacoes) rod.get(p.rodada_id)?.part.push(p);
  // O torneio de fim de ano fica fora da classificação e das estatísticas da temporada
  const feitas = [...rod.values()].filter((r) => r.estado === 'confirmada').sort((a, b) => a.data.localeCompare(b.data));
  const confirmadas = feitas.filter((r) => r.tipo !== 'torneio');
  const torneios = feitas.filter((r) => r.tipo === 'torneio');
  return { jog, unif, rod, confirmadas, torneios, pontos, suspensoes };
}

// Nome para exibir: convidado aparece como "Joabe (Lemos)"
export function nomeDe(d, jogadorId, convidadoDe) {
  const j = d.jog.get(jogadorId);
  const nome = j?.nome_exibicao ?? '?';
  if (convidadoDe && !nome.includes('(')) {
    const h = d.jog.get(convidadoDe);
    return `${nome} (${h?.apelido || h?.nome_exibicao || '?'})`;
  }
  return nome;
}

export function resultadoDoLado(r, lado) {
  if (r.placar_a === r.placar_b) return 'E';
  return (lado === 'A') === (r.placar_a > r.placar_b) ? 'V' : 'D';
}

export const MESES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];

// Estatísticas por jogador. filtroRodada(r) limita o período (mês, por exemplo).
export function estatisticas(d, filtroRodada = () => true) {
  const ids = new Set(d.confirmadas.filter(filtroRodada).map((r) => r.id));
  const s = new Map();
  const de = (id) => {
    if (!s.has(id)) {
      const j = d.jog.get(id) || {};
      s.set(id, {
        id, nome: j.nome_exibicao, numero: j.numero_camisa, categoria: j.categoria_atual,
        jogos: 0, v: 0, e: 0, d: 0, pontos: 0, gols: 0, amarelos: 0, vermelhos: 0,
        jogosMens: 0, pontosMens: 0, golsMens: 0, vMens: 0, eMens: 0, dMens: 0,
        capitao: { jogos: 0, v: 0 }, gk: { jogos: 0, sofridos: 0, semSofrer: 0 },
        linha: [],
      });
    }
    return s.get(id);
  };
  for (const p of d.pontos) {
    if (!ids.has(p.rodada_id)) continue;
    const x = de(p.jogador_id);
    const mens = p.categoria === 'mensalista';
    x.jogos += 1; x.pontos += p.pontos;
    if (mens) { x.jogosMens += 1; x.pontosMens += p.pontos; }
    if (p.resultado) {
      const k = p.resultado.toLowerCase();
      x[k] += 1;
      if (mens) x[`${k}Mens`] += 1;
    }
  }
  for (const r of d.confirmadas) {
    if (!ids.has(r.id)) continue;
    for (const p of r.part) {
      const x = de(p.jogador_id);
      const ponto = d.pontos.find((q) => q.rodada_id === r.id && q.jogador_id === p.jogador_id);
      x.gols += p.gols; x.amarelos += p.amarelos; x.vermelhos += p.vermelhos;
      if (ponto?.categoria === 'mensalista') x.golsMens += p.gols;
      if (p.capitao) { x.capitao.jogos += 1; if (resultadoDoLado(r, p.lado) === 'V') x.capitao.v += 1; }
      if (p.funcao === 'goleiro' && p.lado) {
        const sofridos = p.lado === 'A' ? r.placar_b : r.placar_a;
        x.gk.jogos += 1; x.gk.sofridos += sofridos; if (sofridos === 0) x.gk.semSofrer += 1;
      }
      x.linha.push({ rodada: r, p, resultado: p.lado ? resultadoDoLado(r, p.lado) : null, pontos: ponto?.pontos ?? 0 });
    }
  }
  return s;
}

// Ordena e dá posição com empates (1, 1, 3...). chave(x) devolve array comparável.
export function classificar(lista, chave) {
  const ord = [...lista].sort((a, b) => {
    const ka = chave(a); const kb = chave(b);
    for (let i = 0; i < ka.length; i += 1) if (ka[i] !== kb[i]) return kb[i] - ka[i];
    return (a.nome || '').localeCompare(b.nome || '', 'pt-BR');
  });
  let pos = 0; let anterior = null;
  return ord.map((x, i) => {
    const k = JSON.stringify(chave(x));
    if (k !== anterior) { pos = i + 1; anterior = k; }
    return { ...x, pos };
  });
}

export const aproveitamento = (pontos, jogos, maxPorJogo = 4) => (jogos ? Math.round((pontos / (jogos * maxPorJogo)) * 100) : 0);

export function formatarData(iso, opcoes = { day: '2-digit', month: '2-digit' }) {
  const [a, m, dia] = iso.split('-').map(Number);
  return new Date(a, m - 1, dia).toLocaleDateString('pt-BR', opcoes);
}

export function dinheiro(v) {
  return Number(v || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

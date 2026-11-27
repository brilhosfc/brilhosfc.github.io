"""Importação da temporada 2026 (teste) a partir da planilha controle_capitao.

Uso:  python -I scripts/importar_2026.py <copia_v19.xlsx> <docs/nomes_2026.json> <pasta_saida>

Lê a aba Sumulas (blocos que começam com "Rodada" na coluna A), confere gols x placar,
compara totais com a aba Resumo e gera:
  - importacao_2026.sql          (jogadores, apelidos, status, rodadas e participações)
  - relatorio_importacao_2026.md (diferenças encontradas)
Nenhum dado pessoal fica neste script: nomes vêm da planilha e do arquivo de nomes.
"""
import sys, json, datetime as dt
from collections import defaultdict, Counter
import openpyxl

sys.stdout.reconfigure(encoding="utf-8")
planilha, arq_nomes, saida = sys.argv[1], sys.argv[2], sys.argv[3]
mapa = json.load(open(arq_nomes, encoding="utf-8"))
ROTULOS = {"jogador", "presença", "presenca", "presença (ganha ponto)", ""}
PTS = {"presenca": 1, "V": 3, "E": 1, "D": 0}

def txt(v):
    return "" if v is None else str(v).strip()

def num(v):
    if v in (None, ""): return 0
    if isinstance(v, (int, float)): return int(v)
    s = str(v).strip()
    return int(s) if s.isdigit() else (1 if s else 0)

def q(s):
    return "null" if s is None else "'" + str(s).replace("'", "''") + "'"

# ---------- nomes ----------
membro_por_nome = {}
for m in mapa["membros"]:
    for a in [m["nome"], *m["apelidos"], *m["nomes_sumula"]]:
        k = a.lower()
        if k in membro_por_nome and membro_por_nome[k] != m["nome"]:
            raise SystemExit(f"Apelido '{a}' aponta para duas pessoas: {membro_por_nome[k]} e {m['nome']}")
        membro_por_nome[k] = m["nome"]

convidados = {}   # nome_exibicao -> anfitrião (nome do membro) ou None
def resolve(nome_sumula):
    """Devolve (nome_exibicao, anfitriao_da_participacao)."""
    n = mapa["juntar_convidados"].get(nome_sumula, nome_sumula)
    if n.lower() in membro_por_nome:
        return membro_por_nome[n.lower()], None
    anf = None
    if "(" in n and n.endswith(")"):
        anf = mapa["anfitrioes"].get(n[n.rfind("(") + 1:-1].strip())
    if n == "Convidado":
        n = "Convidado (sem nome)"
    convidados.setdefault(n, anf)
    return n, anf

# ---------- súmulas ----------
wb = openpyxl.load_workbook(planilha, data_only=True)
rows = [tuple(c.value for c in r) for r in wb["Sumulas"].iter_rows(max_col=14)]
inicios = [i for i, r in enumerate(rows) if txt(r[0]).lower() == "rodada"]
rodadas, problemas = [], []

for k, i in enumerate(inicios):
    fim = inicios[k + 1] if k + 1 < len(inicios) else len(rows)
    h, r2, r3 = rows[i], rows[i + 2], rows[i + 3]
    numero = num(h[1])
    confirmada = txt(r2[10]) == "☑" or r2[13] is True
    if not confirmada:
        continue
    data = h[3].date() if isinstance(h[3], dt.datetime) else h[3]
    pa, pb = num(h[6]), num(h[8])
    unif = mapa["uniformes"]
    ua, ub = unif.get(txt(r3[0]).upper()), unif.get(txt(r3[5]).upper())
    if not ua or not ub:
        problemas.append(f"R{numero}: nome de time desconhecido ({txt(r3[0])} / {txt(r3[5])})")
    cap = {"A": txt(r2[1]), "B": txt(r2[6])}
    gk = {"A": txt(r2[3]), "B": txt(r2[8])}
    gk_gols = {"A": num(r2[11]), "B": num(r2[12])}

    part, contra = [], {"A": 0, "B": 0}
    j = i + 5
    while j < fim and not txt(rows[j][0]).upper().startswith("PRESEN"):
        for lado, base in (("A", 0), ("B", 5)):
            nome = txt(rows[j][base])
            if nome.lower() in ROTULOS:
                continue
            g, am, vm = num(rows[j][base + 1]), num(rows[j][base + 2]), num(rows[j][base + 3])
            if nome.lower() == "gol contra":
                contra[lado] += g
                continue
            part.append(dict(nome=nome, lado=lado, funcao="linha", capitao=(nome == cap[lado]), gols=g, am=am, vm=vm))
        j += 1
    for lado in ("A", "B"):
        if gk[lado]:
            part.append(dict(nome=gk[lado], lado=lado, funcao="goleiro", capitao=False, gols=gk_gols[lado], am=0, vm=0))
    # bloco PRESENÇA (pode aparecer duplicado; ignorar rótulos)
    while j < fim:
        nome = txt(rows[j][0])
        if nome and nome.lower() not in ROTULOS and not nome.upper().startswith("PRESEN"):
            part.append(dict(nome=nome, lado=None, funcao="linha", capitao=False, gols=0, am=0, vm=0))
        j += 1

    # conferências
    for lado, placar in (("A", pa), ("B", pb)):
        soma = sum(p["gols"] for p in part if p["lado"] == lado) + contra[lado]
        if soma != placar:
            problemas.append(f"R{numero}: gols do time {lado} somam {soma}, placar {placar}")
        if cap[lado] and not any(p["nome"] == cap[lado] and p["lado"] == lado for p in part):
            problemas.append(f"R{numero}: capitão {cap[lado]} não está na lista do time {lado}")
        n_linha = sum(1 for p in part if p["lado"] == lado and p["funcao"] == "linha")
        if n_linha > 15:
            problemas.append(f"R{numero}: time {lado} com {n_linha} jogadores de linha")
    vistos = Counter(p["nome"] for p in part if p["funcao"] == "linha")
    for nome, c in vistos.items():
        if c > 1:
            problemas.append(f"R{numero}: {nome} aparece {c} vezes")
    for p in part:
        p["exib"], p["anf"] = resolve(p["nome"])
    rodadas.append(dict(numero=numero, data=data, pa=pa, pb=pb, ua=ua, ub=ub, contra=contra, part=part,
                        resultado=txt(h[10])))

# ---------- conferência com a aba Resumo ----------
def resultado(r, lado):
    if r["pa"] == r["pb"]: return "E"
    return "V" if (lado == "A") == (r["pa"] > r["pb"]) else "D"

gols, pontos = Counter(), Counter()
for r in rodadas:
    por_pessoa = defaultdict(list)
    for p in r["part"]:
        por_pessoa[p["nome"]].append(p)
        gols[p["nome"]] += p["gols"]
    for nome, ps in por_pessoa.items():
        bonus = max((PTS[resultado(r, p["lado"])] for p in ps if p["lado"]), default=0)
        pontos[nome] += PTS["presenca"] + bonus

ws = wb["Resumo"]
dif = []
def confere(col_nome, col_val, linhas, calc, rotulo):
    for lin in linhas:
        nome, val = txt(ws[f"{col_nome}{lin}"].value), ws[f"{col_val}{lin}"].value
        if not nome or val in (None, ""): continue
        if calc[nome] != num(val):
            dif.append(f"{rotulo} — {nome}: planilha {num(val)}, recalculado {calc[nome]}")
confere("B", "C", range(6, 36), gols, "Artilharia")
confere("F", "G", range(6, 36), pontos, "Pontuação")
confere("J", "K", range(6, 11), pontos, "Goleiros")

# ---------- SQL ----------
L = ["-- Importação 2026 (teste). Gerado por scripts/importar_2026.py — NÃO versionar.",
     "begin;",
     "do $$ begin if exists (select 1 from public.rodadas where temporada = 2026) then",
     "  raise exception 'A temporada 2026 já foi importada.'; end if; end $$;", ""]
jog = [(m["nome"], m["numero"], m["apelido"]) for m in mapa["membros"]]
jog += [(n, None, None) for n in sorted(convidados)]
L.append("insert into public.jogadores (nome_exibicao, numero_camisa, apelido) values")
L.append(",\n".join(f"  ({q(n)}, {('null' if c is None else c)}, {q(a)})" for n, c, a in jog) + ";")

ap = []
for m in mapa["membros"]:
    vistos = {m["nome"].lower()}
    for a in [*m["apelidos"], *m["nomes_sumula"]]:
        if a.lower() not in vistos:
            vistos.add(a.lower()); ap.append((m["nome"], a))
L.append("\ninsert into public.jogador_apelidos (jogador_id, apelido)\nselect j.id, v.apelido from (values")
L.append(",\n".join(f"  ({q(n)}, {q(a)})" for n, a in ap))
L.append(") v(nome, apelido) join public.jogadores j on lower(j.nome_exibicao) = lower(v.nome);")

st = [(m["nome"], s, i, f) for m in mapa["membros"] for (s, i, f) in m["status"]]
L.append("\ninsert into public.jogador_status (jogador_id, status, inicio, fim)\nselect j.id, v.status::public.status_membro, v.inicio::date, v.fim::date from (values")
L.append(",\n".join(f"  ({q(n)}, {q(s)}, {q(i)}, {q(f)})" for n, s, i, f in st))
L.append(") v(nome, status, inicio, fim) join public.jogadores j on lower(j.nome_exibicao) = lower(v.nome);")

L.append("\ninsert into public.rodadas (temporada, numero, tipo, data, estado, uniforme_a, uniforme_b, placar_a, placar_b, gols_contra_a, gols_contra_b, confirmada_em, observacao) values")
L.append(",\n".join(
    f"  (2026, {r['numero']}, 'regular', {q(str(r['data']))}, 'confirmada', {q(r['ua'])}, {q(r['ub'])}, {r['pa']}, {r['pb']}, "
    f"{r['contra']['A']}, {r['contra']['B']}, now(), 'importada da planilha v19')" for r in rodadas) + ";")

pv = [(r["numero"], p) for r in rodadas for p in r["part"]]
L.append("\ninsert into public.participacoes (rodada_id, jogador_id, lado, funcao, capitao, gols, amarelos, vermelhos, convidado_de)")
L.append("select r.id, j.id, v.lado::public.lado, v.funcao::public.funcao, v.capitao, v.gols, v.am, v.vm, h.id from (values")
L.append(",\n".join(
    f"  ({n}, {q(p['exib'])}, {q(p['lado'])}, {q(p['funcao'])}, {str(p['capitao']).lower()}, {p['gols']}, {p['am']}, {p['vm']}, {q(p['anf'])})"
    for n, p in pv))
L.append(") v(numero, nome, lado, funcao, capitao, gols, am, vm, anfitriao)")
L.append("join public.rodadas r on r.temporada = 2026 and r.tipo = 'regular' and r.numero = v.numero")
L.append("join public.jogadores j on lower(j.nome_exibicao) = lower(v.nome)")
L.append("left join public.jogadores h on lower(h.nome_exibicao) = lower(v.anfitriao);")

L.append(f"""
do $$ declare n int; begin
  select count(*) into n from public.participacoes p join public.rodadas r on r.id = p.rodada_id where r.temporada = 2026;
  if n <> {len(pv)} then raise exception 'Esperava {len(pv)} participações, entraram %', n; end if;
  select count(*) into n from public.jogador_apelidos;
  if n <> {len(ap)} then raise exception 'Esperava {len(ap)} apelidos, entraram %', n; end if;
  select count(*) into n from public.jogador_status;
  if n <> {len(st)} then raise exception 'Esperava {len(st)} períodos de status, entraram %', n; end if;
end $$;
commit;""")
open(f"{saida}/importacao_2026.sql", "w", encoding="utf-8").write("\n".join(L) + "\n")

# ---------- relatório ----------
R = ["# Relatório da importação 2026 (teste)", "",
     f"- Rodadas confirmadas lidas: {len(rodadas)} ({', '.join('R' + str(r['numero']) for r in rodadas)})",
     f"- Participações: {len(pv)}",
     f"- Jogadores: {len(mapa['membros'])} membros e {len(convidados)} convidados",
     f"- Apelidos: {len(ap)}; períodos de status: {len(st)}", "",
     "## Súmulas com problema", ""] + ([f"- {p}" for p in problemas] or ["- Nenhum."]) + \
    ["", "## Totais diferentes da aba Resumo da planilha", ""] + ([f"- {d}" for d in dif] or ["- Nenhum: artilharia, pontuação e goleiros batem."]) + \
    ["", "## Convidados criados", ""] + [f"- {n}" + (f" (convidado de {a})" if a else "") for n, a in sorted(convidados.items())]
open(f"{saida}/relatorio_importacao_2026.md", "w", encoding="utf-8").write("\n".join(R) + "\n")
print("\n".join(R[:7]))
print(f"problemas: {len(problemas)} | diferenças com Resumo: {len(dif)}")
for p in problemas: print("  P", p)
for d in dif: print("  D", d)

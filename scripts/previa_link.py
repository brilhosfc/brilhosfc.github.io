"""Prévia do link (WhatsApp etc.): escreve no index.html o resultado da última rodada.

O WhatsApp não roda o JavaScript do site; ele lê só as meta tags og:* do HTML.
Roda no GitHub Actions antes de publicar. Usa só a URL e a chave pública (anon)
que já estão em site/js/config.js. Uso: python scripts/previa_link.py site/index.html
"""
import datetime, html, io, json, os, re, sys, urllib.parse, urllib.request

SITE = 'https://brilhosfc.github.io/'
DIAS = ['segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado', 'domingo']


def config():
    txt = open('site/js/config.js', encoding='utf-8').read()
    url = re.search(r"SUPABASE_URL = '([^']+)'", txt).group(1)
    chave = re.search(r"SUPABASE_ANON_KEY = '([^']+)'", txt).group(1)
    return url, chave


def consultar(url, chave, tabela, params):
    q = urllib.parse.urlencode(params)
    req = urllib.request.Request(f'{url}/rest/v1/{tabela}?{q}', headers={'apikey': chave, 'Authorization': f'Bearer {chave}'})
    return json.load(urllib.request.urlopen(req, timeout=30))


def textos(r, unif):
    nome = lambda c: unif.get(c, c or '?')
    data = datetime.date.fromisoformat(r['data'])
    quando = f"{DIAS[data.weekday()]}, {data:%d/%m}"
    if r['tipo'] == 'torneio':
        lados = ['a', 'b', 'c'] if r.get('times') == 3 else ['a', 'b']
        placar = ' × '.join(f"{nome(r['uniforme_' + l])} {r['placar_' + l] or 0}" for l in lados)
        camp = r.get('campeao')
        titulo = f'Torneio de fim de ano: {placar}'
        desc = (f"🏆 Campeão: {nome(r['uniforme_' + camp.lower()])}. " if camp else '') + f'Brilhos F.C., {quando}.'
    else:
        a, b = r['placar_a'] or 0, r['placar_b'] or 0
        titulo = f"Rodada {r['numero']}: {nome(r['uniforme_a'])} {a} × {b} {nome(r['uniforme_b'])}"
        venc = 'Empate' if a == b else f"Vitória do {nome(r['uniforme_a'] if a > b else r['uniforme_b'])}"
        desc = f'{venc}, {quando}. Súmula, classificação e artilharia da pelada Brilhos F.C.'
    return titulo, desc


def foto_reduzida(url, foto, destino):
    """O WhatsApp ignora imagens grandes (~300 KB): grava uma cópia menor junto do site."""
    if not foto:
        return SITE + 'assets/icone-512.png'
    try:
        from PIL import Image
        bruto = urllib.request.urlopen(f'{url}/storage/v1/object/public/fotos/{urllib.parse.quote(foto)}', timeout=60).read()
        img = Image.open(io.BytesIO(bruto)).convert('RGB')
        img.thumbnail((1200, 1200))
        img.save(destino, 'JPEG', quality=78, optimize=True, progressive=True)
        return SITE + 'assets/previa.jpg?v=' + urllib.parse.quote(os.path.basename(foto))
    except Exception as erro:  # sem a foto, a prévia sai com o escudo
        print('Foto da prévia não gerada:', erro)
        return SITE + 'assets/icone-512.png'


def main(arquivo):
    url, chave = config()
    rod = consultar(url, chave, 'rodadas', {
        'select': 'numero,tipo,data,uniforme_a,uniforme_b,uniforme_c,placar_a,placar_b,placar_c,times,campeao,foto',
        'estado': 'eq.confirmada', 'order': 'data.desc,id.desc', 'limit': 1})
    if rod:
        unif = {u['codigo']: u['nome'] for u in consultar(url, chave, 'uniformes', {'select': 'codigo,nome'})}
        titulo, desc = textos(rod[0], unif)
        imagem = foto_reduzida(url, rod[0].get('foto'), os.path.join(os.path.dirname(arquivo), 'assets', 'previa.jpg'))
    else:
        titulo, desc, imagem = 'Pelada Brilhos F.C.', 'Súmulas, classificação e artilharia.', SITE + 'assets/icone-512.png'
    e = lambda s: html.escape(s, quote=True)
    tags = (f'<title>Brilhos F.C.</title>\n'
            f'  <meta name="description" content="{e(desc)}">\n'
            f'  <meta property="og:type" content="website">\n'
            f'  <meta property="og:site_name" content="Brilhos F.C.">\n'
            f'  <meta property="og:url" content="{SITE}">\n'
            f'  <meta property="og:title" content="{e(titulo)}">\n'
            f'  <meta property="og:description" content="{e(desc)}">\n'
            f'  <meta property="og:image" content="{e(imagem)}">\n'
            f'  <meta name="twitter:card" content="summary_large_image">')
    pagina = open(arquivo, encoding='utf-8').read()
    if '<title>Brilhos F.C.</title>' not in pagina:
        sys.exit('Não achei o <title> no index.html')
    open(arquivo, 'w', encoding='utf-8', newline='\n').write(pagina.replace('<title>Brilhos F.C.</title>', tags, 1))
    print(titulo, '|', desc, '|', imagem)


if __name__ == '__main__':
    main(sys.argv[1] if len(sys.argv) > 1 else 'site/index.html')

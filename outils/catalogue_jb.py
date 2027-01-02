#!/usr/bin/env python3
"""Catalogue des figurines custom JB Spielwaren -> data/jb.tsv

Lit les pages de catégories « Custom Minifigures » du site (en anglais), autorisées par
leur robots.txt, et garde pour chaque figurine : code (JB-<numéro d'article>), nom,
catégorie, lien de la page, adresse de la photo (la photo n'est pas copiée) et prix de vente
TTC en euros et disponibilité (« oui » : encore vendable, « non » : épuisée, prix = dernier prix JB).
Une page toutes les 2 secondes, pour ne pas surcharger le site.

Le site ne montre plus les figurines épuisées (constat du 02/01/2027) : une figurine de l'ancien data/jb.tsv absente
du site est gardée, avec son dernier prix et la disponibilité « non » ; elle redevient « oui » si le site la remontre.
Si la lecture semble incomplète (page illisible, catégorie vide, listes qui ne concordent pas, figurines disparues
des listes alors que leur page existe toujours…), data/jb.tsv n'est pas modifié et le script s'arrête en erreur (code 1).

Utilisation : python3 outils/catalogue_jb.py
"""
import datetime, html, json, os, re, ssl, sys, time, urllib.error, urllib.request

SITE = "https://www.jb-spielwaren.de"
CATEGORIES = {  # sous-catégorie du site -> nom affiché dans l'appli
    "galactic-heroes": "Galactic Heroes (Star Wars)",
    "super-heroes": "Super Heroes",
    "movies-series": "Films & Séries",
    "gaming": "Jeux vidéo",
    "fantasy": "Fantasy",
    "space": "Space",
    "piraten": "Pirates",
    "seasonal": "Saisonnières",
    "sports": "Sport",
    "other": "Autres",
}
PAUSE = 2
PAR_PAGE = 200  # nombre de figurines par page du site : une page pleine en annonce peut-être une autre
SORTIE = os.path.join(os.path.dirname(__file__), "..", "data", "jb.tsv")
COLONNES = ["nom", "categorie", "lien", "image", "prix", "dispo"]
PART_RETROUVEE = 0.5  # part minimale des figurines en vente la dernière fois qui doit être encore sur le site


class LectureIncomplete(Exception):
    """Le site n'a pas été lu en entier : l'ancien catalogue doit rester tel quel"""


def contexte_ssl():
    for f in (os.environ.get("SSL_CERT_FILE"), "/root/.ccr/ca-bundle.crt"):
        if f and os.path.exists(f):
            return ssl.create_default_context(cafile=f)
    return ssl.create_default_context()


CTX = contexte_ssl()


def lire(url):
    req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0 (catalogue personnel de collectionneur)"})
    for essai in range(3):
        try:
            with urllib.request.urlopen(req, context=CTX, timeout=60) as r:
                return r.read().decode("utf-8", "replace")
        except OSError as e:
            definitif = isinstance(e, urllib.error.HTTPError) and e.code in (404, 410)
            if definitif or essai == 2:
                raise
            print(f"  {url} : {e}, nouvel essai", file=sys.stderr)
            time.sleep(10 * (essai + 1))


def lire_ancien():
    """Catalogue déjà publié : {numéro d'article: {nom, categorie, lien, image, prix, dispo}}"""
    res = {}
    if os.path.exists(SORTIE):
        with open(SORTIE, encoding="utf-8") as fic:
            for ligne in fic:
                if ligne.startswith("JB-"):
                    code, *champs = ligne.rstrip("\n").split("\t")
                    res[int(code[3:])] = dict(zip(COLONNES, champs + [""] * len(COLONNES)))
    return res


def page_disparue(url):
    """Vrai si la page de la figurine n'existe plus (404), faux si elle existe toujours"""
    try:
        lire(url)
        return False
    except urllib.error.HTTPError as e:
        if e.code in (404, 410):
            return True
        raise


def figurines_de_la_page(page):
    """Figurines décrites dans le JSON de la page : {id: {nom, lien, image}}"""
    res = {}
    ids = [(m.start(), int(m.group(1))) for m in re.finditer(r'"item":\{"id":(\d+)', page)]
    images = {}
    for m in re.finditer(r'"urlMiddle":"(https:\\/\\/[^"]+?\\/item\\/images\\/(\d+)\\/middle\\/[^"]+)"', page):
        images.setdefault(int(m.group(2)), m.group(1).replace("\\/", "/"))
    prix = {}  # prix de vente TTC : premier « prices.default.price » après l'identifiant de l'article
    for m in re.finditer(r'"prices":\{"default":\{"price":\{"value":([\d.]+)', page):
        avant = [i for pos, i in ids if pos < m.start()]
        if avant:
            prix.setdefault(avant[-1], m.group(1))
    dispo = {}  # encore vendable (« isSalable ») : premier indicateur après l'identifiant de l'article
    for m in re.finditer(r'"isSalable":(true|false)', page):
        avant = [i for pos, i in ids if pos < m.start()]
        if avant:
            dispo.setdefault(avant[-1], "oui" if m.group(1) == "true" else "non")
    for m in re.finditer(r'"texts":(\{[^{}]*"lang":"en"[^{}]*\})', page):
        avant = [i for pos, i in ids if pos < m.start()]
        if not avant:
            continue
        try:
            t = json.loads(m.group(1))
        except ValueError:
            continue
        ident = avant[-1]
        if ident in res or not t.get("urlPath"):
            continue
        res[ident] = {
            "nom": html.unescape(t.get("name1") or t.get("name2") or "").strip(),
            "lien": f"{SITE}/en/{t['urlPath']}/a-{ident}/",
            "image": images.get(ident, ""),
            "prix": prix.get(ident, ""),
            "dispo": dispo.get(ident, ""),
        }
    return res


def lire_liste(chemin, nom):
    """Toutes les figurines d'une liste du site, page après page"""
    tout = {}
    for n in range(1, 50):
        page = lire(f"{SITE}/en/custom-minifigures/{chemin}" + (f"?page={n}" if n > 1 else ""))
        figs = figurines_de_la_page(page)
        nouvelles = {k: v for k, v in figs.items() if k not in tout}
        print(f"  {nom} page {n} : {len(figs)} figurines ({len(nouvelles)} nouvelles)", file=sys.stderr)
        tout.update(nouvelles)
        time.sleep(PAUSE)
        if not nouvelles or (f"page={n + 1}" not in page and len(figs) < PAR_PAGE):
            break
    return tout


def lire_site():
    """(figurines des catégories {n°: {…, categorie}}, figurines de la liste générale, catégories vides)"""
    catalogue, vides = {}, []
    for slug, nom_cat in CATEGORIES.items():
        figs = lire_liste(f"{slug}/", slug)
        if not figs:
            vides.append(nom_cat)
        for ident, f in figs.items():
            catalogue.setdefault(ident, {**f, "categorie": nom_cat})
    return catalogue, lire_liste("", "(toutes)"), vides


def fusionner(ancien, catalogue, principale, vides, disparue=page_disparue):
    """Ancien catalogue + lecture du site -> (nouveau catalogue, n° épuisés depuis la dernière fois).
    LectureIncomplete si le site ne semble pas avoir été lu en entier."""
    if not catalogue or not principale:
        raise LectureIncomplete("aucune figurine lue")
    # une catégorie vide alors qu'elle avait plusieurs figurines en vente
    for nom_cat in vides:
        avant = sum(f["categorie"] == nom_cat and f["dispo"] == "oui" for f in ancien.values())
        if avant > 3:
            raise LectureIncomplete(f"catégorie « {nom_cat} » vide ({avant} figurines en vente la dernière fois)")
    # la liste générale doit contenir les figurines des catégories
    hors_liste = [i for i in catalogue if i not in principale]
    if len(hors_liste) > max(3, 0.1 * len(catalogue)):
        raise LectureIncomplete(f"{len(hors_liste)} figurines des catégories absentes de la liste générale")
    nouveau = dict(catalogue)
    for ident, f in principale.items():  # rangées seulement dans la catégorie principale
        nouveau.setdefault(ident, {**f, "categorie": ancien.get(ident, {}).get("categorie") or "Autres"})
    sans_info = [i for i, f in nouveau.items() if not f["nom"] or not f["prix"] or not f["dispo"]]
    if len(sans_info) > max(3, 0.1 * len(nouveau)):
        raise LectureIncomplete(f"{len(sans_info)} figurines sans nom, prix ou disponibilité : page du site modifiée ?")
    for ident, f in nouveau.items():  # information manquante sur le site : la dernière connue est gardée
        for c in COLONNES:
            f[c] = f.get(c) or ancien.get(ident, {}).get(c, "")

    en_vente = [i for i, f in ancien.items() if f["dispo"] != "non"]
    epuisees = [i for i in en_vente if i not in nouveau]
    if len(epuisees) > (1 - PART_RETROUVEE) * len(en_vente):
        raise LectureIncomplete(f"{len(epuisees)} figurines disparues sur les {len(en_vente)} en vente la dernière fois")
    # vérification : la page d'une figurine vraiment retirée n'existe plus
    encore_la = []
    for ident in epuisees:
        if not disparue(ancien[ident]["lien"]):
            encore_la.append(ident)
        time.sleep(PAUSE if disparue is page_disparue else 0)
    if len(encore_la) > max(2, 0.1 * len(epuisees)):
        raise LectureIncomplete(f"{len(encore_la)} figurines absentes des listes alors que leur page existe toujours")
    for ident, f in ancien.items():
        if ident not in nouveau:
            nouveau[ident] = {**f, "dispo": f["dispo"] if ident in encore_la else "non"}
    return nouveau, [i for i in epuisees if i not in encore_la]


def main():
    ancien = lire_ancien()
    try:
        catalogue, epuisees = fusionner(ancien, *lire_site())
    except (LectureIncomplete, OSError) as e:
        sys.exit(f"Lecture du site JB incomplète : {e}. {os.path.normpath(SORTIE)} n'est pas modifié.")

    lignes = [f"#date {datetime.date.today().isoformat()}", "\t".join(["code"] + COLONNES)]
    for ident, f in sorted(catalogue.items(), key=lambda x: (x[1]["nom"].lower(), x[0])):
        champs = [f"JB-{ident}"] + [f[c] for c in COLONNES]
        lignes.append("\t".join(c.replace("\t", " ").replace("\n", " ") for c in champs))
    with open(SORTIE, "w", encoding="utf-8") as fic:
        fic.write("\n".join(lignes) + "\n")
    en_vente = sum(f["dispo"] == "oui" for f in catalogue.values())
    print(f"{len(catalogue)} figurines JB ({en_vente} en vente, {len(catalogue) - en_vente} épuisées ; "
          f"+{len([i for i in catalogue if i not in ancien])} nouvelles, {len(epuisees)} épuisées depuis la dernière fois) "
          f"-> {os.path.normpath(SORTIE)}", file=sys.stderr)


if __name__ == "__main__":
    main()

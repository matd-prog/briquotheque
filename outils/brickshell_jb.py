#!/usr/bin/env python3
"""Figurines JB Spielwaren vendues par brickshellcases.com et absentes du site JB -> data/jb_brickshell.tsv

brickshellcases.com (boutique Shopify, robots.txt : tout autorisé sauf panier et commande) revend des
figurines JB, souvent retirées de la vente chez JB. Leurs photos sont celles du site JB, et leur nom de
fichier commence par le numéro d'article JB (« 648665317-LEGO-Wood-Eyed-Buccaneer… ») : ces figurines
gardent donc leur vrai code JB-<numéro>. Sinon (photo maison, ou numéro partagé par plusieurs figurines
d'un lot), code BSC-<n° de produit brickshellcases>.
Même format que data/jb.tsv : code, nom, catégorie, lien (page brickshellcases, la page JB n'existant
plus), photo (adresse seulement). Les figurines déjà dans data/jb.tsv sont ignorées.

Les figurines déjà connues que la boutique ne vend plus sont gardées (même code, même photo).

Lecture de /products.json (liste publique de la boutique), une page toutes les 5 secondes. Si le site répond « 429 »
(trop de demandes), le délai qu'il indique (« retry-after ») est respecté avant chaque nouvel essai ; s'il refuse
toujours, data/jb_brickshell.tsv n'est pas modifié et le script s'arrête en erreur (code 1).
Utilisation : python3 outils/brickshell_jb.py
"""
import collections, datetime, email.utils, json, os, re, sys, time, urllib.error, urllib.request

sys.path.insert(0, os.path.dirname(__file__))
import ebay_jb  # nettoyage des noms et rapprochement avec le catalogue

SITE = "https://brickshellcases.com"
PAUSE = 5
ESSAIS = 4  # par page
ATTENTE_MAX = 600  # au-delà, on n'attend pas : ancienne liste gardée
SORTIE = os.path.join(os.path.dirname(__file__), "..", "data", "jb_brickshell.tsv")
PAS_UNE_FIGURINE = re.compile(r"\bprint\b|diorama|vignette|\bpack\b|bundle|\bset\b|\btile\b|poster|display", re.I)


def delai(erreur, essai):
    """Secondes à attendre avant le prochain essai : « retry-after » du site (secondes ou date), sinon de plus en plus long"""
    attente = PAUSE * (essai + 2)
    demande = (getattr(erreur, "headers", None) or {}).get("Retry-After")
    if demande:
        try:
            demande = float(demande)
        except ValueError:
            try:
                demande = email.utils.parsedate_to_datetime(demande).timestamp() - time.time()
            except ValueError:
                demande = 60
        attente = max(attente, demande + 2)  # 2 s de marge
    elif getattr(erreur, "code", None) == 429:
        attente = max(attente, 60)
    return attente


def produits():
    tout = []
    for n in range(1, 40):
        req = urllib.request.Request(f"{SITE}/products.json?limit=250&page={n}",
                                     headers={"User-Agent": "Mozilla/5.0 (catalogue personnel de collectionneur)"})
        for essai in range(ESSAIS):
            try:
                with urllib.request.urlopen(req, context=ebay_jb.ebay.CTX, timeout=60) as r:
                    page = json.load(r)["products"]
                break
            except (OSError, ValueError, KeyError) as e:
                attente = delai(e, essai)
                if essai == ESSAIS - 1 or attente > ATTENTE_MAX:
                    sys.exit(f"brickshellcases.com : page {n} illisible ({e}), ancienne liste gardée")
                print(f"  page {n} : {e}, nouvel essai dans {attente:.0f} s", file=sys.stderr)
                time.sleep(attente)
        print(f"  page {n} : {len(page)} produits", file=sys.stderr)
        if not page:
            break
        tout += page
        time.sleep(PAUSE)
    return tout


def numero_jb(p):
    for i in p.get("images", []):
        m = re.search(r"/files/(\d{9})-", i["src"])
        if m:
            return m.group(1)
    return None


def lire_ancien():
    """Lignes déjà publiées : [[code, nom, catégorie, lien, photo]]"""
    if not os.path.exists(SORTIE):
        return []
    with open(SORTIE, encoding="utf-8") as f:
        return [l.rstrip("\n").split("\t") for l in f if re.match(r"(JB|BSC)-", l)]


def main():
    codes_catalogue = set()
    with open(ebay_jb.CATALOGUE, encoding="utf-8") as f:
        for ligne in f:
            if ligne.startswith("JB-"):
                codes_catalogue.add(ligne.split("\t")[0])
    catalogue = ebay_jb.lire_catalogue()
    jb = [p for p in produits() if p.get("vendor") == "JB Spielwaren" and p.get("product_type") == "Custom Minifigure"
          and not PAS_UNE_FIGURINE.search(p["title"]) and p.get("images")]
    if not jb:
        sys.exit("brickshellcases.com : aucune figurine JB trouvée, ancienne liste gardée")
    ancien = lire_ancien()
    codes_connus = {a[3]: a[0] for a in ancien}  # lien -> code : une figurine garde le code déjà publié
    partages = collections.Counter(numero_jb(p) for p in jb)
    stats = collections.Counter()
    fiches = {}
    lignes = [f"#date {datetime.date.today().isoformat()}", "code\tnom\tcategorie\tlien\timage"]
    for p in sorted(jb, key=lambda p: p["title"].lower()):
        numero = numero_jb(p)
        if numero and f"JB-{numero}" in codes_catalogue:
            stats["déjà au catalogue JB"] += 1; continue
        if not numero and ebay_jb.dans_catalogue(p["title"], catalogue):
            stats["déjà au catalogue JB"] += 1; continue
        unique = numero and partages[numero] == 1
        code = codes_connus.get(f"{SITE}/products/{p['handle']}") or (f"JB-{numero}" if unique else f"BSC-{p['id']}")
        nom = re.sub(r"\s*\bJB[\s-]?Spielwaren\b", "", p["title"]).strip()
        image = p["images"][0]["src"]
        image += ("&" if "?" in image else "?") + "width=600"
        champs = [code, nom, ebay_jb.categorie(p["title"] + " " + " ".join(p.get("tags", []))),
                  f"{SITE}/products/{p['handle']}", image]
        fiches[code] = [c.replace("\t", " ").replace("\n", " ") for c in champs]
        stats["code JB" if code.startswith("JB-") else "code BSC"] += 1
    for a in ancien:  # plus vendues par la boutique : gardées (sauf si elles sont revenues au catalogue JB)
        if a[0] not in fiches and a[0] not in codes_catalogue:
            fiches[a[0]] = a
            stats["plus en vente, gardée(s)"] += 1
    lignes += ["\t".join(c) for c in sorted(fiches.values(), key=lambda c: c[1].lower())]
    with open(SORTIE, "w", encoding="utf-8") as f:
        f.write("\n".join(lignes) + "\n")
    print(", ".join(f"{n} {k}" for k, n in stats.items()), f"-> {os.path.normpath(SORTIE)}", file=sys.stderr)


if __name__ == "__main__":
    main()

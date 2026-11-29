// Base commune des blisters JB : on photographie ses blisters un par un, le nom est lu (js/blister.js),
// on le vérifie, et la photo réduite + le nom sont gardés dans le téléphone. « Exporter » crée un .zip
// (base.tsv + photos/) à intégrer ensuite à la base de l'appli, pour reconnaître ces blisters (nom et décor),
// en particulier les anciennes éditions introuvables en ligne. Utilisable sans fichier Excel.

// Figurine = nom imprimé + précision éventuelle (ex. « CHROME COLLECTION » + « Harley Quinn, chromée rose ») :
// deux figurines de même nom imprimé mais de précision différente ne sont pas comptées ensemble
const nomComplet = e => [e.nom, e.precision].filter(Boolean).join(" – ");
const cleFigurine = (nom, precision) => normaliser([nom, precision].filter(Boolean).join(" "));

// Date d'achat avec le calendrier du téléphone (<input type="date">, Mathias, 22/10/2026 : pas de date à taper avec
// des barres) : le champ parle en AAAA-MM-JJ, l'appli garde JJ/MM/AAAA comme avant
const aujourdhuiChamp = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
const dateChamp = t => { const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(String(t || "").trim()); return m ? `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}` : /^\d{4}-\d\d-\d\d$/.test(t || "") ? t : ""; };
const dateLue = v => { const m = /^(\d{4})-(\d\d)-(\d\d)$/.exec(String(v || "").trim()); return m ? `${m[3]}/${m[2]}/${m[1]}` : String(v || "").trim(); };

// Prix tapé (« 24,90 », « 24.90 € ») -> nombre ; vide ou illisible -> 0 (prix inconnu, ou blister offert)
const lirePrixSaisi = t => Math.max(0, parseFloat(String(t || "").replace(/\s|€/g, "").replace(",", ".")) || 0);

const Base = {
  photo: null,     // photo en cours (Blob JPEG réduit, remis d'aplomb)
  codeLu: "",      // code de la figurine reconnue, s'il y en a une, et son nom (nomLu)
  nomLu: "",
  verso: null,     // photo du verso (demandée à chaque blister, « Passer » possible)
  source: null,    // photos d'origine { fichier, sens } du recto et du verso, pour recadrer à nouveau
  sourceVerso: null,
  cadre: null,     // cadre du blister sur la photo (fractions { x, y, l, h }), trouvé seul ou ajusté ; null = photo entière
  cadreVerso: null,
  versoPasse: false,
  vue: "photos",   // « photos » (dernières photos) ou « compte » (exemplaires par figurine, comparés aux achats)
  entrees: [],     // [{ id, nom, numero, serie, remarque, code, date, photo, verso, exporte }]

  async ouvrir() {
    this.entrees = (await Memoire.lire("base")) || [];
    // notes en majuscules partout (demande de Mathias, 03/10) : les anciennes aussi
    if (this.entrees.some(e => e.remarque && e.remarque !== e.remarque.toUpperCase())) {
      for (const e of this.entrees) if (e.remarque) e.remarque = e.remarque.toUpperCase();
      await Memoire.ecrire(this.entrees, "base");
    }
    await this._chargerCadresMemo();
    this._nouvelle();
    afficher("base");
    this._afficherListe();
    CatalogueJB.charger().catch(() => {});
    if (typeof BaseCommune !== "undefined") BaseCommune.envoyerEnFond(this); // photos refaites à reporter, envois en attente
  },

  _nouvelle() {
    this.photo = null; this.verso = null; this._versoRepris = false; this.versoPasse = false; this.versoTexte = ""; this._versoApplique = false; this.choixNet = false; this.candidatsRecto = []; this.signaux = null; this.confiance = null; this.codeAuto = "";
    if ($("base-verso-info")) { $("base-verso-info").hidden = true; $("base-verso-info").innerHTML = ""; }
    this.source = this.sourceVerso = this.cadre = this.cadreVerso = this.photoReco = null; this.photosExemplaires = [];
    if ($("base-recadrage")) { $("base-recadrage").hidden = true; $("base-recadrage").classList.remove("plein-ecran"); }
    document.body.classList.remove("recadrage-ouvert");
    if ($("base-recadrer-boutons")) $("base-recadrer-boutons").hidden = true; this.codeLu = ""; this.nomLu = ""; this.decor = []; this.proches = []; this.semblables = [];
    if ($("base-identite")) $("base-identite").innerHTML = "";
    $("base-photo").removeAttribute("src");
    if ($("base-verso")) { $("base-verso").removeAttribute("src"); $("base-verso").hidden = true; }
    for (const id of ["base-etape-verso", "base-verso-refaire", "base-autre"]) if ($(id)) $(id).hidden = true;
    $("base-fiche").hidden = true;
    $("base-etat").textContent = "";
    for (const id of ["base-nom", "base-precision", "base-serie", "base-remarque", "base-numero", "base-prix", "base-prix-total"]) if ($(id)) $(id).value = "";
    if ($("base-date-achat")) $("base-date-achat").value = aujourdhuiChamp(); // calendrier sur le jour même
    if ($("base-nombre")) { $("base-nombre").value = 1; this._grilleNumeros(); }
    if ($("base-non-numerote")) { $("base-non-numerote").checked = false; this._numerote(); }
    if ($("base-deja")) $("base-deja").textContent = "";
    $("base-suggestions").innerHTML = "";
    if ($("base-bloc-excel")) $("base-bloc-excel").hidden = !(typeof etat !== "undefined" && etat.classeur);
  },

  // Photo réduite (1000 px au plus), éventuellement tournée d'un quart de tour et recadrée (cadre en fractions)
  async _reduire(fichier, sens, cadre) {
    let image = await createImageBitmap(fichier);
    if (sens) image = tourner(image, sens);
    if (cadre && cadre.coins && !this._rectangle(cadre.coins)) return this._redresser(image, cadre.coins);
    const c = cadre || { x: 0, y: 0, l: 1, h: 1 };
    const sx = Math.round(c.x * image.width), sy = Math.round(c.y * image.height);
    const sw = Math.max(1, Math.round(c.l * image.width)), sh = Math.max(1, Math.round(c.h * image.height));
    const k = Math.min(1, 1000 / Math.max(sw, sh));
    const cv = document.createElement("canvas");
    cv.width = Math.round(sw * k); cv.height = Math.round(sh * k);
    cv.getContext("2d").drawImage(image, sx, sy, sw, sh, 0, 0, cv.width, cv.height);
    return new Promise(ok => cv.toBlob(ok, "image/jpeg", 0.82));
  },
  // coins (fractions) formant un rectangle droit, à 0,2 % près : simple découpe
  _rectangle(q) {
    const e = 0.002;
    return Math.abs(q[0][1] - q[1][1]) < e && Math.abs(q[3][1] - q[2][1]) < e && Math.abs(q[0][0] - q[3][0]) < e && Math.abs(q[1][0] - q[2][0]) < e;
  },
  // Cadre à 4 coins libres : la zone est redressée en rectangle (comme un scanner de documents). Taille : moyenne des
  // côtés opposés, 1000 px au plus ; chaque pixel est pris dans la photo par la transformation de perspective qui
  // envoie le rectangle sur le quadrilatère (interpolation entre les 4 pixels voisins).
  async _redresser(image, coins) {
    // photo de travail : assez grande pour la zone, pas plus (mémoire du téléphone)
    const larg = (a, b) => Math.hypot((a[0] - b[0]) * image.width, (a[1] - b[1]) * image.height);
    const W0 = (larg(coins[0], coins[1]) + larg(coins[3], coins[2])) / 2, H0 = (larg(coins[0], coins[3]) + larg(coins[1], coins[2])) / 2;
    const k = Math.min(1, 1000 / Math.max(W0, H0)), W = Math.max(1, Math.round(W0 * k)), H = Math.max(1, Math.round(H0 * k));
    const ks = Math.min(1, 1.5 * k), sw = Math.max(1, Math.round(image.width * ks)), sh = Math.max(1, Math.round(image.height * ks));
    const src = document.createElement("canvas");
    src.width = sw; src.height = sh;
    const sctx = src.getContext("2d");
    sctx.drawImage(image, 0, 0, sw, sh);
    const S = sctx.getImageData(0, 0, sw, sh).data;
    // carré unité -> quadrilatère (Heckbert) : x = (a u + b v + c) / (g u + h v + 1), y = (d u + e v + f) / (g u + h v + 1)
    const [[x0, y0], [x1, y1], [x2, y2], [x3, y3]] = coins.map(p => [p[0] * sw, p[1] * sh]);
    const sx = x0 - x1 + x2 - x3, sy = y0 - y1 + y2 - y3;
    let a, b, c, d, e, f, g, h;
    if (Math.abs(sx) < 1e-9 && Math.abs(sy) < 1e-9) { a = x1 - x0; b = x3 - x0; c = x0; d = y1 - y0; e = y3 - y0; f = y0; g = h = 0; }
    else {
      const dx1 = x1 - x2, dx2 = x3 - x2, dy1 = y1 - y2, dy2 = y3 - y2, det = dx1 * dy2 - dx2 * dy1;
      g = (sx * dy2 - dx2 * sy) / det; h = (dx1 * sy - sx * dy1) / det;
      a = x1 - x0 + g * x1; b = x3 - x0 + h * x3; c = x0; d = y1 - y0 + g * y1; e = y3 - y0 + h * y3; f = y0;
    }
    const cv = document.createElement("canvas");
    cv.width = W; cv.height = H;
    const ctx = cv.getContext("2d"), sortie = ctx.createImageData(W, H), O = sortie.data;
    for (let j = 0; j < H; j++) {
      const v = (j + 0.5) / H;
      for (let i = 0; i < W; i++) {
        const u = (i + 0.5) / W, z = g * u + h * v + 1;
        let X = (a * u + b * v + c) / z - 0.5, Y = (d * u + e * v + f) / z - 0.5;
        X = Math.min(sw - 1.001, Math.max(0, X)); Y = Math.min(sh - 1.001, Math.max(0, Y));
        const xi = X | 0, yi = Y | 0, tx = X - xi, ty = Y - yi, p = (yi * sw + xi) * 4, o = (j * W + i) * 4;
        for (let ch = 0; ch < 3; ch++) {
          const haut = S[p + ch] * (1 - tx) + S[p + 4 + ch] * tx, bas = S[p + sw * 4 + ch] * (1 - tx) + S[p + sw * 4 + 4 + ch] * tx;
          O[o + ch] = haut * (1 - ty) + bas * ty;
        }
        O[o + 3] = 255;
      }
    }
    ctx.putImageData(sortie, 0, 0);
    return new Promise(ok => cv.toBlob(ok, "image/jpeg", 0.82));
  },

  // Cadre du blister sur la photo, coque transparente comprise (Mathias, 02/10 : « il faut garder le blister, donc les
  // bords transparents ») ; null si incertain (photo entière gardée ; « ✂️ Recadrer » pour ajuster à la main).
  // _resserrer (cadre au ras du carton imprimé, v98) n'est plus utilisé : il coupait la coque.
  _cadreAuto(image) {
    return this._cadreBlister(image);
  },

  // Dernière étape : resserrer sur le carton imprimé. La coque transparente laisse voir le fond, ce qui faisait comme
  // une bordure autour du carton (photo de Mathias sur carton, 02/10/2026). Dans le cadre trouvé, on cherche de chaque
  // côté un trait droit et net où l'on passe du fond (dehors) au carton imprimé (dedans) : jusqu'à 30 % de la hauteur
  // en haut (attache de la coque), 20 % ailleurs ; retenu seulement si les quatre côtés sont nets entre les coins.
  // Essai : fonds variés 0,78 -> 0,85 ; unis 0,82 -> 0,94 ; carton 0,82 -> 0,89 ; 24 photos réelles sur 41 resserrées
  // sur le carton, aucune coupée (un trait du dessin pris pour le bord : écarté par la limite de 20 %).
  _resserrer(image, c) {
    const L = 400, k = L / Math.max(image.width, image.height);
    const w = Math.max(16, Math.round(image.width * k)), h = Math.max(16, Math.round(image.height * k));
    const cv = document.createElement("canvas"); cv.width = w; cv.height = h;
    const cx = cv.getContext("2d"); cx.drawImage(image, 0, 0, w, h);
    const px = cx.getImageData(0, 0, w, h).data;
    const X0 = Math.round(c.x * w), Y0 = Math.round(c.y * h), X1 = Math.round((c.x + c.l) * w) - 1, Y1 = Math.round((c.y + c.h) * h) - 1;
    const ecart = (i, d) => { let s = 0; for (let k2 = 0; k2 < 3; k2++) s += Math.abs(px[4 * (i + d) + k2] + px[4 * (i + 2 * d) + k2] - px[4 * (i - d) + k2] - px[4 * (i - 2 * d) + k2]); return s; };
    const S = 60;
    // pour une ligne (ou colonne) : part de sa longueur, entre les bornes, qui est un bord net
    const partLigne = (y, xa, xb) => { if (y < 2 || y >= h - 2) return 0; let n = 0; for (let x = xa; x <= xb; x++) { const i = y * w + x; if (ecart(i, w) > S && ecart(i, w) > ecart(i, 1)) n++; } return n / Math.max(1, xb - xa + 1); };
    const partCol = (x, ya, yb) => { if (x < 2 || x >= w - 2) return 0; let n = 0; for (let y = ya; y <= yb; y++) { const i = y * w + x; if (ecart(i, 1) > S && ecart(i, 1) > ecart(i, w)) n++; } return n / Math.max(1, yb - ya + 1); };
    // couleur du fond : médiane du pourtour de la photo
    const bord = [[], [], []], e = Math.max(1, Math.round(Math.min(w, h) * 0.03));
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (x < e || y < e || x >= w - e || y >= h - e) for (let k2 = 0; k2 < 3; k2++) bord[k2].push(px[4 * (y * w + x) + k2]);
    const fond = bord.map(t => t.sort((a, z) => a - z)[t.length >> 1]);
    // écart moyen au fond d'une bande de 4 pixels parallèle au bord cherché
    const bande = (horiz, v, a, b2) => { let s = 0, n = 0; for (let d = 0; d < 4; d++) { const u = v + d; if (u < 0 || u >= (horiz ? h : w)) continue;
      for (let t = a; t <= b2; t += 2) { const i = 4 * (horiz ? u * w + t : t * w + u); s += Math.abs(px[i] - fond[0]) + Math.abs(px[i + 1] - fond[1]) + Math.abs(px[i + 2] - fond[2]); n++; } } return n ? s / n : 0; };
    // de chaque côté, parmi les traits nets et longs : celui où l'on passe du fond (dehors) au carton imprimé (dedans)
    const largeur = X1 - X0, hauteur = Y1 - Y0, marge = Math.round(Math.min(largeur, hauteur) * 0.04);
    const ya = Y0 + marge, yb = Y1 - marge, xa = X0 + marge, xb = X1 - marge;
    const chercher = (debut, fin, pas, part, horiz, a, b2) => {
      let best = null;
      for (let v = debut; pas > 0 ? v <= fin : v >= fin; v += pas) {
        if (part(v) < 0.55) continue;
        const dehors = bande(horiz, pas > 0 ? v - 6 : v + 3, a, b2), dedans = bande(horiz, pas > 0 ? v + 3 : v - 6, a, b2), s = dedans - dehors;
        if (s > 45 && (!best || s > best.s)) best = { v, s };
      }
      return best;
    };
    const haut = chercher(Y0 + 2, Y0 + Math.round(hauteur * 0.3), 1, y => partLigne(y, xa, xb), true, xa, xb);
    const bas = chercher(Y1 - 2, Y1 - Math.round(hauteur * 0.2), -1, y => partLigne(y, xa, xb), true, xa, xb);
    const gauche = chercher(X0 + 2, X0 + Math.round(largeur * 0.2), 1, x => partCol(x, ya, yb), false, ya, yb);
    const droite = chercher(X1 - 2, X1 - Math.round(largeur * 0.2), -1, x => partCol(x, ya, yb), false, ya, yb);
    if (!haut || !bas || !gauche || !droite) return c;
    // vérification : les bords trouvés forment un rectangle dont les côtés sont nets entre les coins
    const ok = [partLigne(haut.v, gauche.v, droite.v), partLigne(bas.v, gauche.v, droite.v), partCol(gauche.v, haut.v, bas.v), partCol(droite.v, haut.v, bas.v)].every(p => p >= 0.6);
    if (!ok) return c;
    const r = { x: gauche.v / w, y: haut.v / h, l: (droite.v - gauche.v) / w, h: (bas.v - haut.v) / h };
    if (r.l * r.h < 0.45 * c.l * c.h) return c; // trop petit : sans doute un cadre intérieur du dessin, pas le carton
    const m = 0.005;
    return { x: Math.max(0, r.x - m), y: Math.max(0, r.y - m), l: Math.min(1 - r.x + m, r.l + 2 * m), h: Math.min(1 - r.y + m, r.h + 2 * m) };
  },

  // Cadre du blister entier (coque comprise), quel que soit le fond ; null si incertain. Fond uni ou peu chargé : _cadreFondUni, juste sur les photos réelles.
  // Il est remplacé par _cadreMotif (fond appris sur le pourtour, couleur ET motif) quand il échoue nettement : pas de
  // cadre, cadre à côté du blister (carreaux, lignes), ou cadre bien plus grand dont la bande en plus est du fond.
  // Essai du 02/10/2026 : 24 photos sur 6 fonds (plaque perforée, bois, carreaux, cyan, sombre, journal) : plus aucun
  // échec (carreaux : 0 -> 0,66-0,85 de recouvrement) ; 41 photos réelles : inchangées, sauf 6 gardées entières
  // jusqu'ici, maintenant cadrées sur les bords du blister.
  _cadreBlister(image) {
    const c = this._cadreFondUni(image), m = this._cadreMotif(image), info = this._dernierMotif;
    if (!m) return c; if (!c) return m;
    const inter = Math.max(0, Math.min(c.x + c.l, m.x + m.l) - Math.max(c.x, m.x)) * Math.max(0, Math.min(c.y + c.h, m.y + m.h) - Math.max(c.y, m.y));
    if (inter < 0.5 * m.l * m.h) return m; // le cadre actuel est à côté du blister (fond à motifs)
    if (c.l * c.h <= 1.8 * m.l * m.h) return c;
    // cadre actuel beaucoup plus grand : la bande ajoutée est-elle du fond (il déborde) ou encore du blister ?
    const { ecartFond, seuil, bw, bh, T, w, h } = info;
    let n = 0, differents = 0;
    for (let by = 0; by < bh; by++) for (let bx = 0; bx < bw; bx++) {
      const x = (bx + 0.5) * T / w, y = (by + 0.5) * T / h;
      const dansC = x >= c.x && x <= c.x + c.l && y >= c.y && y <= c.y + c.h, dansM = x >= m.x && x <= m.x + m.l && y >= m.y && y <= m.y + m.h;
      if (dansC && !dansM) { n++; if (ecartFond[by * bw + bx] >= 0.3 * seuil) differents++; }
    }
    return !n || differents / n >= 0.35 ? c : m;
  },

  // Fond appris sur le pourtour de la photo, par carrés de 8 pixels (couleur, contraste, couleurs des quatre quarts) :
  // le blister = la grande zone de carrés qui ne ressemblent à aucun carré du pourtour (franchement différents, puis
  // ceux un peu différents qui les touchent). Garde l'écart au fond de chaque carré pour _cadreAuto.
  _cadreMotif(image) {
    const L = 256, k = L / Math.max(image.width, image.height);
    const w = Math.max(32, Math.round(image.width * k)), h = Math.max(32, Math.round(image.height * k));
    const cv = document.createElement("canvas"); cv.width = w; cv.height = h;
    const cx = cv.getContext("2d"); cx.drawImage(image, 0, 0, w, h);
    const px = cx.getImageData(0, 0, w, h).data;
    const T = 8, bw = Math.floor(w / T), bh = Math.floor(h / T);
    // empreinte d'un carré : couleur moyenne, contraste (écart type) et couleurs moyennes de ses quatre quarts
    const carre = (bx, by) => {
      const f = [], quarts = [[0, 0], [4, 0], [0, 4], [4, 4]];
      let m = [0, 0, 0], m2 = [0, 0, 0];
      for (const [qx, qy] of quarts) {
        const q = [0, 0, 0];
        for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) {
          const i = ((by * T + qy + y) * w + bx * T + qx + x) * 4;
          for (let c = 0; c < 3; c++) { q[c] += px[i + c]; m[c] += px[i + c]; m2[c] += px[i + c] * px[i + c]; }
        }
        f.push(...q.map(v => v / 16));
      }
      m = m.map(v => v / 64);
      const et = m2.map((v, c) => Math.sqrt(Math.max(0, v / 64 - m[c] * m[c])));
      return [...m, ...et.map(v => v * 1.5), ...f.map(v => v * 0.35)];
    };
    const F = [];
    for (let by = 0; by < bh; by++) for (let bx = 0; bx < bw; bx++) F.push(carre(bx, by));
    const dist = (a, b) => { let s = 0; for (let i = 0; i < a.length; i++) s += Math.abs(a[i] - b[i]); return s; };
    const fond = [];
    for (let by = 0; by < bh; by++) for (let bx = 0; bx < bw; bx++)
      if (bx === 0 || by === 0 || bx === bw - 1 || by === bh - 1) fond.push(F[by * bw + bx]);
    // seuil : variété du fond lui-même (distance de chaque carré du pourtour à son plus proche voisin du pourtour)
    const proches = fond.map((a, i) => { let d = 1e9; fond.forEach((b, j) => { if (i !== j) d = Math.min(d, dist(a, b)); }); return d; }).sort((a, b) => a - b);
    const seuil = Math.max(60, 2.2 * proches[Math.floor(proches.length * 0.9)]);
    // écart de chaque carré au fond : franchement différent (sûr) ou un peu différent (gardé s'il touche une partie sûre)
    const ecartFond = new Float32Array(bw * bh);
    for (let i = 0; i < bw * bh; i++) { let d = 1e9; for (const b of fond) d = Math.min(d, dist(F[i], b)); ecartFond[i] = d; }
    const blister = new Uint8Array(bw * bh), pileH = [];
    for (let i = 0; i < bw * bh; i++) if (ecartFond[i] >= seuil) { blister[i] = 1; pileH.push(i); }
    const bas = 0.65 * seuil;
    while (pileH.length) {
      const i = pileH.pop(), x = i % bw, y = (i - x) / bw;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const X = x + dx, Y = y + dy, j = Y * bw + X;
        if (X >= 0 && Y >= 0 && X < bw && Y < bh && !blister[j] && ecartFond[j] >= bas) { blister[j] = 1; pileH.push(j); }
      }
    }
    // plus grande zone d'un seul tenant (carrés voisins, diagonales comprises)
    const zone = new Int32Array(bw * bh).fill(-1); let meilleure = -1, taille = 0, n = 0;
    for (let d = 0; d < bw * bh; d++) {
      if (!blister[d] || zone[d] >= 0) continue;
      const pile = [d]; zone[d] = n; let t = 0;
      while (pile.length) {
        const i = pile.pop(), x = i % bw, y = (i - x) / bw; t++;
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
          const X = x + dx, Y = y + dy, j = Y * bw + X;
          if (X >= 0 && Y >= 0 && X < bw && Y < bh && blister[j] && zone[j] < 0) { zone[j] = n; pile.push(j); }
        }
      }
      if (t > taille) { taille = t; meilleure = n; }
      n++;
    }
    if (meilleure < 0 || taille < bw * bh * 0.04) return null;
    // cadre de la zone, en ignorant les quelques carrés qui dépassent (ombre, reflet) : 2 % de chaque côté
    const xs = [], ys = [];
    for (let i = 0; i < bw * bh; i++) if (zone[i] === meilleure) { xs.push(i % bw); ys.push(Math.floor(i / bw)); }
    xs.sort((a, b) => a - b); ys.sort((a, b) => a - b);
    const q = (t, p) => t[Math.min(t.length - 1, Math.floor(t.length * p))];
    const x0 = q(xs, 0.01), x1 = q(xs, 0.99) + 1, y0 = q(ys, 0.01), y1 = q(ys, 0.99) + 1;
    const c = { x: Math.max(0, (x0 * T) / w - 0.01), y: Math.max(0, (y0 * T) / h - 0.01) };
    c.l = Math.min(1, (x1 * T) / w + 0.01) - c.x; c.h = Math.min(1, (y1 * T) / h + 0.01) - c.y;
    // proportions d'un blister (plus large que haut, ou presque carré) : un cadre étroit et tout en hauteur est une erreur
    const forme = (c.l * image.width) / (c.h * image.height);
    this._dernierMotif = { ecartFond, seuil, bw, bh, T, w, h };
    return c.l * c.h > 0.95 || c.l * c.h < 0.05 || forme < 0.8 || forme > 2.2 ? null : c;
  },

  // Fond uni ou peu chargé, par deux méthodes : la 2e (zone d'un seul tenant) trouve le blister sur un fond chargé
  // (plaque perforée, nappe, bois) où la 1re renonce ; la 1re garde mieux un carton dont une partie ressemble au fond
  // (ciel clair devant un mur clair) : on la préfère quand elle englobe la 2e sans être beaucoup plus grande.
  // Essai du 02/10/2026 : plaque perforée recadrée (avant : photo entière), 40 photos de l'album identiques ou mieux.
  _cadreFondUni(image) {
    const a = this._cadreContraste(image), z = this._cadreZone(image);
    if (!z) return a;
    if (!a) return z;
    const m = 0.03, contient = a.x <= z.x + m && a.y <= z.y + m && a.x + a.l >= z.x + z.l - m && a.y + a.h >= z.y + z.h - m;
    return contient && a.l * a.h <= 1.6 * z.l * z.h ? a : z;
  },

  // 1re méthode : fond estimé sur le pourtour, pixels qui s'en écartent (couleur, ou contraste du carton imprimé),
  // puis la plus longue bande de lignes et de colonnes « pleines »
  _cadreContraste(image) {
    const L = 160, k = L / Math.max(image.width, image.height);
    const w = Math.max(8, Math.round(image.width * k)), h = Math.max(8, Math.round(image.height * k));
    const cv = document.createElement("canvas"); cv.width = w; cv.height = h;
    const cx = cv.getContext("2d"); cx.drawImage(image, 0, 0, w, h);
    const px = cx.getImageData(0, 0, w, h).data;
    const b = Math.max(1, Math.round(Math.min(w, h) * 0.04)), bord = [[], [], []];
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++)
      if (x < b || y < b || x >= w - b || y >= h - b) { const i = (y * w + x) * 4; for (let c = 0; c < 3; c++) bord[c].push(px[i + c]); }
    const med = bord.map(t => t.sort((a, z) => a - z)[t.length >> 1]);
    const masque = new Uint8Array(w * h);
    const lum = i => px[i] * .3 + px[i + 1] * .59 + px[i + 2] * .11;
    for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
      const i = (y * w + x) * 4;
      const d = Math.abs(px[i] - med[0]) + Math.abs(px[i + 1] - med[1]) + Math.abs(px[i + 2] - med[2]);
      const g = Math.abs(lum(i + 4) - lum(i - 4)) + Math.abs(lum(i + 4 * w) - lum(i - 4 * w));
      masque[y * w + x] = d > 90 || (d > 45 && g > 25) ? 1 : 0;
    }
    const bande = (n, part) => { // plus longue suite d'indices « pleins » (petits trous tolérés)
      let best = [0, -1], debut = -1, trou = 0;
      for (let i = 0; i <= n; i++) {
        if (i < n && part(i) > 0.18) { if (debut < 0) debut = i; trou = 0; }
        else if (debut >= 0 && (++trou > Math.max(2, n * 0.03) || i === n)) {
          const fin = i - trou; if (fin - debut > best[1] - best[0]) best = [debut, fin]; debut = -1; trou = 0;
        }
      }
      return best;
    };
    const [y0, y1] = bande(h, y => { let s = 0; for (let x = 0; x < w; x++) s += masque[y * w + x]; return s / w; });
    if (y1 - y0 < h * 0.15) return null;
    const [x0, x1] = bande(w, x => { let s = 0; for (let y = y0; y <= y1; y++) s += masque[y * w + x]; return s / (y1 - y0 + 1); });
    if (x1 - x0 < w * 0.15) return null;
    const m = 0.03, c = { x: Math.max(0, x0 / w - m), y: Math.max(0, y0 / h - m) };
    c.l = Math.min(1, (x1 + 1) / w + m) - c.x; c.h = Math.min(1, (y1 + 1) / h + m) - c.y;
    return c.l * c.h > 0.9 || c.l * c.h < 0.06 ? null : c;
  },

  // 2e méthode : même masque, débruité (un point ne compte que si la majorité de ses voisins 5×5 comptent : trous
  // d'une plaque perforée, grain d'une table, reflets effacés), puis la plus grande zone d'un seul tenant (le blister)
  _cadreZone(image) {
    const L = 200, k = L / Math.max(image.width, image.height);
    const w = Math.max(8, Math.round(image.width * k)), h = Math.max(8, Math.round(image.height * k));
    const cv = document.createElement("canvas"); cv.width = w; cv.height = h;
    const cx = cv.getContext("2d"); cx.drawImage(image, 0, 0, w, h);
    const px = cx.getImageData(0, 0, w, h).data;
    const b = Math.max(1, Math.round(Math.min(w, h) * 0.04)), bord = [[], [], []];
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++)
      if (x < b || y < b || x >= w - b || y >= h - b) { const i = (y * w + x) * 4; for (let c = 0; c < 3; c++) bord[c].push(px[i + c]); }
    const med = bord.map(t => t.sort((a, z) => a - z)[t.length >> 1]);
    const brut = new Uint8Array(w * h);
    const lum = i => px[i] * .3 + px[i + 1] * .59 + px[i + 2] * .11;
    for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
      const i = (y * w + x) * 4;
      const d = Math.abs(px[i] - med[0]) + Math.abs(px[i + 1] - med[1]) + Math.abs(px[i + 2] - med[2]);
      const g = Math.abs(lum(i + 4) - lum(i - 4)) + Math.abs(lum(i + 4 * w) - lum(i - 4 * w));
      brut[y * w + x] = d > 90 || (d > 45 && g > 25) ? 1 : 0;
    }
    // débruitage : un point ne compte que si la majorité de ses voisins (5×5) comptent aussi (trous d'une plaque
    // perforée, grain d'une table, reflets : effacés ; carton imprimé : gardé)
    const I = new Int32Array((w + 1) * (h + 1));
    for (let y = 0; y < h; y++) for (let x = 0, s = 0; x < w; x++) { s += brut[y * w + x]; I[(y + 1) * (w + 1) + x + 1] = I[y * (w + 1) + x + 1] + s; }
    const somme = (x0, y0, x1, y1) => I[y1 * (w + 1) + x1] - I[y0 * (w + 1) + x1] - I[y1 * (w + 1) + x0] + I[y0 * (w + 1) + x0];
    const r = 2, masque = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const x0 = Math.max(0, x - r), y0 = Math.max(0, y - r), x1 = Math.min(w, x + r + 1), y1 = Math.min(h, y + r + 1);
      masque[y * w + x] = somme(x0, y0, x1, y1) >= 0.55 * (x1 - x0) * (y1 - y0) ? 1 : 0;
    }
    // plus grande zone d'un seul tenant (le blister) : les taches isolées autour sont ignorées
    const zone = new Int32Array(w * h).fill(-1); let meilleure = -1, taille = 0, n = 0;
    for (let d = 0; d < w * h; d++) {
      if (!masque[d] || zone[d] >= 0) continue;
      const pile = [d]; zone[d] = n; let t = 0;
      while (pile.length) {
        const i = pile.pop(), x = i % w; t++;
        for (const j of [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, i - w, i + w])
          if (j >= 0 && j < w * h && masque[j] && zone[j] < 0) { zone[j] = n; pile.push(j); }
      }
      if (t > taille) { taille = t; meilleure = n; }
      n++;
    }
    if (meilleure < 0 || taille < w * h * 0.04) return null;
    const dans = i => zone[i] === meilleure;
    const bande = (nb, part) => {
      let best = [0, -1], debut = -1, trou = 0;
      for (let i = 0; i <= nb; i++) {
        if (i < nb && part(i) > 0.15) { if (debut < 0) debut = i; trou = 0; }
        else if (debut >= 0 && (++trou > Math.max(2, nb * 0.03) || i === nb)) {
          const fin = i - trou; if (fin - debut > best[1] - best[0]) best = [debut, fin]; debut = -1; trou = 0;
        }
      }
      return best;
    };
    const [y0, y1] = bande(h, y => { let s = 0; for (let x = 0; x < w; x++) s += dans(y * w + x); return s / w; });
    if (y1 - y0 < h * 0.15) return null;
    const [x0, x1] = bande(w, x => { let s = 0; for (let y = y0; y <= y1; y++) s += dans(y * w + x); return s / (y1 - y0 + 1); });
    if (x1 - x0 < w * 0.15) return null;
    const m = 0.02, c = { x: Math.max(0, x0 / w - m), y: Math.max(0, y0 / h - m) };
    c.l = Math.min(1, (x1 + 1) / w + m) - c.x; c.h = Math.min(1, (y1 + 1) / h + m) - c.y;
    return c.l * c.h > 0.92 || c.l * c.h < 0.06 ? null : c;
  },

  // Photo (recto ou verso) : remise d'aplomb, recadrée sur le blister si on le trouve ; ou avec le cadre mémorisé
  // (photos en série, même installation : cadre tracé une fois à la main sur les bords extérieurs de la coque)
  async _preparer(fichier, sens, cote = "recto") {
    const memo = this.cadresMemo && this.cadresMemo[cote];
    if (memo) { const r = await this._signalerForme({ blob: await this._reduire(fichier, sens, memo), cadre: { ...memo } }, cote); r.reco = r.blob; return r; }
    // photo gardée entière par défaut (Mathias, 06/11/2026 : « pas forcément besoin de faire du recadrage ») ; le
    // recadrage automatique ne sert plus qu'à la reconnaissance (reco), qui compare des blisters bien cadrés
    const entiere = await this._reduire(fichier, sens);
    let cadre = null;
    try {
      const im = await createImageBitmap(entiere);
      cadre = this._cadreAuto(im);
      // série de scans (scanner de documents) : scan déjà serré sur le blister ; le recadrage automatique y coupait
      // parfois un morceau (forme anormale) : scan gardé entier, rien de perdu (s'il est lui-même mal cadré, l'alerte
      // 📏 le signale et « ✂️ Recadrer » reste possible)
      if (cadre && this.serie && this.formeSuspecte(cadre.l * im.width, cadre.h * im.height)) cadre = null;
    } catch (err) { console.warn(err); }
    return { blob: entiere, cadre: null, reco: cadre ? await this._reduire(fichier, sens, cadre) : entiere };
  },

  // Photo prise de loin ou mal cadrée : un blister bien cadré a la forme de son carton (à peu près 4/3, coque
  // comprise : 1,1 à 1,5) ; une photo bien plus large (ou en hauteur) n'a pas été recadrée sur lui, ou le coupe.
  // Essai sur les 369 rectos de Mathias (07/10/2026) : les 70 prises de loin (1,53 à 2,17, ou 0,46) et 9 coupées sur
  // 17 repérées, 2 fausses alertes sur 282 bonnes photos (1,66 et 1,70) ; versos : bonnes 1,22 à 1,52.
  formeSuspecte(largeur, hauteur) {
    const r = largeur / Math.max(1, hauteur);
    return r > 1.53 || r < 0.85;
  },
  async _signalerForme(res, cote) {
    try {
      const im = await createImageBitmap(res.blob);
      if (this.formeSuspecte(im.width, im.height))
        toast(`📏 ${cote === "verso" ? "Verso" : "Photo"} prise de loin ou mal cadrée ? Recadrez-la (✂️) ou reprenez-la de plus près, le blister bien en face.`, 7000);
    } catch (err) { console.warn(err); }
    return res;
  },

  // Blisters dont une photo (recto ou verso) est à refaire : forme de chaque photo mesurée une fois, gardée avec le
  // blister (et remesurée si la photo change, d'après sa taille)
  aRefaire(e) {
    const f = e.forme;
    return !!f && f.recto === (e.photo && e.photo.size) && (f.suspecteRecto || (!!e.verso && f.verso === e.verso.size && f.suspecteVerso));
  },
  async _mesurerFormes() {
    if (this._mesureEnCours) return;
    this._mesureEnCours = true;
    let n = 0;
    try {
      for (const e of this.entrees) {
        if (!e.photo) continue;
        const f = e.forme || {};
        if (f.recto === e.photo.size && (!e.verso || f.verso === e.verso.size)) continue;
        const mesure = async b => { const im = await createImageBitmap(b); return this.formeSuspecte(im.width, im.height); };
        e.forme = { recto: e.photo.size, suspecteRecto: !e.entiere && await mesure(e.photo),
                    verso: e.verso ? e.verso.size : 0, suspecteVerso: !!e.verso && !e.versoEntier && await mesure(e.verso) };
        n++;
      }
      const remplacees = this._fusionnerPhotos();
      if (remplacees) toast(`📏 ${remplacees} photo${remplacees > 1 ? "s" : ""} prise${remplacees > 1 ? "s" : ""} de loin remplacée${remplacees > 1 ? "s" : ""} par la bonne photo de la même figurine`, 5000);
      if (n || remplacees) {
        await Memoire.ecrire(this.entrees, "base");
        if (remplacees && typeof Collection !== "undefined") Collection._chargerMesBlisters().catch(() => {});
        if (remplacees && typeof BaseCommune !== "undefined") setTimeout(() => BaseCommune.envoyerEnFond(this), 2000);
        // fiche ✏️ ouverte (modification en cours) : on ne réaffiche pas la liste, seulement le bouton
        if ($("base-liste") && $("base-liste").querySelector(".carte[data-fiche]")) this._majBoutonARefaire(); else this._afficherListe();
        // mini-appli : « Ma collection » affichée, ses repères 📏 suivent
        if (typeof MesBlisters !== "undefined" && $("ecran-ami-collection") && !$("ecran-ami-collection").hidden) MesBlisters.rendre();
      }
    } catch (err) { console.warn(err); }
    this._mesureEnCours = false;
  },
  // Même figurine photographiée plusieurs fois, de loin et de près (Mathias, 07/10 : « ne garder que les photos
  // bien prises ») : la photo prise de loin (recto ou verso) d'un exemplaire est remplacée par une bonne photo d'un
  // autre exemplaire de la même figurine. Sans bonne photo, elle reste (repère 📏). Renvoie le nombre de photos remplacées.
  _fusionnerPhotos() {
    const groupes = new Map();
    for (const e of this.entrees) {
      if (!e.photo || !e.nom || !e.forme || e.forme.recto !== e.photo.size) continue; // pas encore mesurée
      const k = cleFigurine(e.nom, e.precision);
      if (!groupes.has(k)) groupes.set(k, []);
      groupes.get(k).push(e);
    }
    let n = 0;
    for (const g of groupes.values()) {
      if (g.length < 2) continue;
      const bonRecto = g.find(e => !e.forme.suspecteRecto);
      const bonVerso = g.find(e => e.verso && e.forme.verso === e.verso.size && !e.forme.suspecteVerso);
      for (const e of g) {
        let change = false;
        if (bonRecto && e.forme.suspecteRecto) {
          e.photo = bonRecto.photo;
          Object.assign(e.forme, { recto: e.photo.size, suspecteRecto: false });
          change = true; n++;
        }
        if (bonVerso && e !== bonVerso && (e.verso ? e.forme.suspecteVerso : change)) { // verso de loin, ou absent quand le recto vient d'être remplacé
          e.verso = bonVerso.verso; e.versoTexte = bonVerso.versoTexte || "";
          Object.assign(e.forme, { verso: e.verso.size, suspecteVerso: false });
          change = true; n++;
        }
        if (change) { e.exporte = false; e.recadre = true; if (e.commune) e.communeMaj = Date.now(); }
      }
    }
    return n;
  },
  _majBoutonARefaire() {
    if (!$("btn-base-a-refaire")) return;
    const n = this.entrees.filter(e => this.aRefaire(e)).length;
    $("btn-base-a-refaire").hidden = !n;
    $("btn-base-a-refaire").textContent = `📏 Photos prises de loin ou mal cadrées (${n} blister${n > 1 ? "s" : ""})`;
  },
  voirARefaire() {
    this.filtrerSur("photos à refaire", e => this.aRefaire(e));
    this.vue = "photos";
    this._afficherListe();
    if ($("base-filtre")) $("base-filtre").scrollIntoView({ block: "start" });
  },

  async _chargerCadresMemo() {
    this.cadresMemo = (await Memoire.lire("cadres_memorises")) || {};
    this._majCadreMemo();
  },
  _majCadreMemo() {
    if ($("base-cadre-memo")) $("base-cadre-memo").hidden = !(this.cadresMemo && (this.cadresMemo.recto || this.cadresMemo.verso));
  },
  async oublierCadreMemo() {
    this.cadresMemo = {};
    await Memoire.ecrire({}, "cadres_memorises");
    this._majCadreMemo();
    toast("Cadre mémorisé oublié : les photos suivantes seront recadrées automatiquement.");
  },

  _boutonsRecadrer() {
    if (!$("base-recadrer-boutons")) return;
    $("base-recadrer-boutons").hidden = !this.source;
    $("btn-recadrer-verso").hidden = !this.sourceVerso;
  },

  // Recadrage à la main : cadre de départ = cadre actuel (ou presque toute la photo)
  // rempl : photo de remplacement d'un blister déjà recensé (fiche « ✏️ Modifier ») ; le cadre s'ouvre dans la fiche
  async recadrer(quoi, rempl = null) {
    const src = rempl || (quoi === "verso" ? this.sourceVerso : this.source);
    if (!src || !$("base-recadrage")) return;
    this._rempl = rempl;
    const panneau = $("base-recadrage");
    if (rempl && rempl.carte) {
      if (!this._placePanneau) this._placePanneau = { parent: panneau.parentNode, suivant: panneau.nextSibling };
      rempl.carte.querySelector(".recto-verso").after(panneau);
    } else this._remettrePanneau();
    const img = $("base-recadrage-image");
    img.src = URL.createObjectURL(await this._reduire(src.fichier, src.sens));
    await img.decode().catch(() => {});
    // départ : les bords de la photo entière, telle qu'elle a été prise (Mathias, 09/10/2026 : on resserre ensuite
    // si besoin ; partir du cadre trouvé tout seul, plus petit, obligeait à l'agrandir quand il était mal placé)
    this._cadreEdite = CadreTactile.depuisCoins(CadreTactile.coins({ x: 0, y: 0, l: 1, h: 1 }));
    this._quoiEdite = quoi;
    $("base-recadrage-titre").textContent = `Placez chaque coin sur un coin extérieur de la coque transparente (${quoi}) : un coin tiré bouge seul, les autres restent en place ; glissez le milieu pour déplacer tout le cadre. La photo est ensuite redressée.`;
    if ($("base-recadrage-memoriser")) $("base-recadrage-memoriser").checked = !!(this.cadresMemo && this.cadresMemo[quoi === "verso" ? "verso" : "recto"]);
    $("base-recadrage").hidden = false;
    // plein écran : la photo la plus grande possible (08/10/2026)
    $("base-recadrage").classList.add("plein-ecran");
    document.body.classList.add("recadrage-ouvert");
    this._dessinerCadre();
  },

  _dessinerCadre() {
    const zone = $("base-recadrage-zone"), q = CadreTactile.coins(this._cadreEdite).map(p => [p[0] * 100, p[1] * 100]);
    $("base-recadrage-cadre").hidden = true; // ancien cadre rectangle
    let svg = zone.querySelector(".cadre-quad");
    if (!svg) {
      zone.insertAdjacentHTML("beforeend", `<svg class="cadre-quad" viewBox="0 0 100 100" preserveAspectRatio="none">
        <path class="masque" fill-rule="evenodd"></path><polygon class="bord"></polygon></svg>` +
        [0, 1, 2, 3].map(i => `<span class="coin coin-quad" data-quad="${i}"></span>`).join(""));
      svg = zone.querySelector(".cadre-quad");
    }
    const pts = q.map(p => p.join(" ")).join(" ");
    svg.querySelector(".masque").setAttribute("d", `M0 0H100V100H0Z M${q.map(p => p.join(" ")).join(" L")} Z`);
    svg.querySelector(".bord").setAttribute("points", pts);
    zone.querySelectorAll("[data-quad]").forEach(el => { const p = q[+el.dataset.quad]; el.style.left = p[0] + "%"; el.style.top = p[1] + "%"; });
  },

  // cadre de recadrage remis à sa place (au-dessus de la fiche de saisie)
  _remettrePanneau() {
    const p = this._placePanneau;
    if (!p) return;
    p.parent.insertBefore($("base-recadrage"), p.suivant);
    this._placePanneau = null;
  },

  async finRecadrage(choix) { // "ok", "entiere" ou "annuler"
    $("base-recadrage").hidden = true;
    $("base-recadrage").classList.remove("plein-ecran");
    document.body.classList.remove("recadrage-ouvert");
    const rempl = this._rempl;
    this._rempl = null;
    this._remettrePanneau();
    if (choix === "annuler") return;
    const cadre = choix === "entiere" ? null : this._cadreEdite;
    // cadre mémorisé pour les photos suivantes de ce côté (recto ou verso), ou oublié si la case est décochée
    if ($("base-recadrage-memoriser")) {
      const cote = this._quoiEdite === "verso" ? "verso" : "recto";
      this.cadresMemo = this.cadresMemo || {};
      if ($("base-recadrage-memoriser").checked && cadre) this.cadresMemo[cote] = { ...cadre }; else delete this.cadresMemo[cote];
      await Memoire.ecrire(this.cadresMemo, "cadres_memorises");
      this._majCadreMemo();
    }
    if (rempl) { // photo de remplacement : recadrée, posée sur les mêmes exemplaires
      rempl.cadre = cadre;
      if (await this._appliquerRemplacement(rempl, await this._reduire(rempl.fichier, rempl.sens, cadre)))
        toast(`${rempl.cote === "verso" ? "Verso" : "Recto"} recadré ✔`);
      return;
    }
    if (this._quoiEdite === "verso") {
      this.cadreVerso = cadre;
      this.verso = await this._reduire(this.sourceVerso.fichier, this.sourceVerso.sens, cadre);
      $("base-verso").src = URL.createObjectURL(this.verso);
      this._lireVerso();
    } else {
      this.cadre = cadre;
      this.photo = await this._reduire(this.source.fichier, this.source.sens, cadre);
      this.photoReco = cadre ? this.photo : null;
      $("base-photo").src = URL.createObjectURL(this.photo);
      // décor et ressemblances recalculés sur la nouvelle image
      try { this.decor = CatalogueJB.classerParDecor(await createImageBitmap(this.photo), 10); } catch (err) { console.warn(err); }
      this.semblables = await this._semblablesCollection().catch(() => []);
      if (!$("base-fiche").hidden) this._deja();
    }
    window.scrollTo(0, 0);
  },

  _installerRecadrage() {
    // 4 coins libres : chaque coin se place seul (photo redressée ensuite), loupe sous le doigt (js/cadre_tactile.js)
    CadreTactile.installerQuad($("base-recadrage-zone"), () => this._cadreEdite, c => { this._cadreEdite = c; this._dessinerCadre(); });
  },

  // « Non numérotée » : pas de numéro ni de série limitée
  _numerote() {
    const non = $("base-non-numerote") && $("base-non-numerote").checked;
    const champs = [...($("base-numeros") ? $("base-numeros").querySelectorAll("input") : []), $("base-numero"), $("base-serie")].filter(Boolean);
    // grisés (valeurs gardées : décocher les retrouve ; elles sont ignorées à l'ajout)
    for (const c of champs) { c.disabled = non; const l = c.closest("div") && c.closest("div").querySelector("label"); if (l) l.classList.toggle("grise", non); }
    if ($("base-numeros-titre")) $("base-numeros-titre").classList.toggle("grise", non);
    if ($("base-numeros-etat")) $("base-numeros-etat").hidden = non;
  },

  // la lecture du verso attend la fin de celle du recto (un seul outil de lecture à la fois)
  lirePhoto(fichier) {
    this._lectureRecto = this._lirePhoto(fichier);
    return this._lectureRecto;
  },

  async _lirePhoto(fichier) {
    this._nouvelle();
    $("base-photo").src = URL.createObjectURL(fichier);
    this._demanderVerso();
    $("base-etat").textContent = "Lecture du nom… (la première fois, téléchargement de l'outil de lecture, environ 27 Mo)";
    let lecture = { texte: "", trouve: false, sens: 0 };
    try {
      await CatalogueJB.charger();
      lecture = await Blister.lireEntier(fichier, (i, n) => {
        if (i > 1) $("base-etat").textContent = `Lecture du nom… (essai ${i} sur ${n})`;
      });
    } catch (err) { console.error(err); }
    this.source = { fichier, sens: lecture.sens || 0 };
    ({ blob: this.photo, cadre: this.cadre, reco: this.photoReco } = await this._preparer(fichier, this.source.sens));
    $("base-photo").src = URL.createObjectURL(this.photo);
    this._boutonsRecadrer();
    // propositions : figurines connues dont le nom a été lu, puis le nom le plus probable du carton
    let connues = lecture.trouve ? CatalogueJB.rapprocher(lecture.texte, 8) : [];
    const lus = new Set(connues); // blisters dont le nom a été lu sur le carton
    const nets = lecture.trouve ? CatalogueJB.lecturesNettes() : new Set();
    // nom lu et décor ensemble : chaque blister a la ressemblance de son décor (0,8 s'il n'a pas d'empreinte), plus un
    // bonus si son nom a été lu. Même nom imprimé (ex. trois « SPECIAL WHATNOT FIGURE 2025 ») : le décor départage.
    this.proches = [];
    try {
      await CatalogueJB.chargerEmpreintes();
      const tous = CatalogueJB.classerParDecor(await createImageBitmap(this.photoReco || this.photo), 100000);
      this.decor = tous.slice(0, 10);
      const score = new Map(tous.map(r => [r.f, r.score]));
      // nom lu en entier sur l'étiquette du carton : il l'emporte sur un décor voisin (mesure du 07/10 : « THE GOLDEN
      // DJ » bien lu, mais « Silver DJ », même fond, passait devant à 0,94 contre 0,83 + 0,06)
      // … sauf si une figurine au nom plus long qui le contient a un décor plus ressemblant (« IMPERIAL » mal lu sur un
      // carton « IMPERIAL DONUTS IN SPACE » : « DONUTS IN SPACE » seul ne doit pas passer devant)
      const contient = (g, f) => { const a = CatalogueJB.motsNom(f), b = CatalogueJB.motsNom(g); return a.length < b.length && a.every(m => b.includes(m)); };
      for (const f of [...nets]) if (tous.some(r => r.f !== f && r.score > (score.get(f) || 0) && contient(r.f, f))) nets.delete(f);
      const note = f => (score.has(f) ? score.get(f) : 0.8) + (nets.has(f) ? 0.2 : lus.has(f) ? 0.06 : 0);
      // relevé des signaux (mesure des taux de reconnaissance, réglage de leur combinaison)
      this.signaux = { lus: (CatalogueJB.dernierRapprochement || []).map(r => ({ code: r.f.code, score: r.score, ligne: r.ligne, part: r.part, net: nets.has(r.f) })),
                       decor: tous.slice(0, 40).map(r => ({ code: r.f.code, score: +r.score.toFixed(4) })) };
      this.signaux.figurine = CatalogueJB.departager(await createImageBitmap(this.photoReco || this.photo),
        [...new Set([...tous.slice(0, 40).map(r => r.f), ...lus])]).map(r => ({ code: r.f.code, score: +r.score.toFixed(4) }));
      connues = [...new Set([...connues, ...tous.slice(0, connues.length ? 3 : 5).map(r => r.f)])].sort((a, b) => note(b) - note(a)).slice(0, 5);
      // plusieurs blisters presque aussi ressemblants : à départager à l'œil (photos)
      // (même nom lu que le premier : un décor voisin d'un autre nom ne compte pas)
      if (connues.length) this.proches = connues.filter(f => score.has(f) && lus.has(f) === lus.has(connues[0]) && note(f) >= note(connues[0]) - 0.03);
      if (this.proches.length < 2) this.proches = [];
      // même carton : la figurine seule départage (ex. Dark Vador doré / droïde argenté / droïde noir)
      const fig = CatalogueJB.departager(await createImageBitmap(this.photoReco || this.photo), this.proches);
      if (fig.length) {
        const ordre = [...fig.map(r => r.f), ...this.proches.filter(f => !fig.some(r => r.f === f))];
        connues = [...ordre, ...connues.filter(f => !ordre.includes(f))];
        this.proches = ordre;
      }
      // reconnaissance d'image (js/vision.js) et combinaison de tous les signaux
      if (typeof Vision !== "undefined") {
        $("base-etat").textContent = "Comparaison de la photo… (la première fois, téléchargement du modèle de vision, environ 24 Mo)";
        try {
          const r = this._combiner(await Vision.classer(await createImageBitmap(this.photoReco || this.photo)), tous, nets, connues);
          if (r) { connues = r.ordre; this.confiance = r.confiance; this.proches = r.confiance < this.SEUIL_SUR ? r.ordre.slice(0, 3) : []; }
        } catch (err) { console.warn("vision", err); }
      }
    } catch (err) { console.warn(err); }
    // pour le verso : candidats du recto dans l'ordre, et si le premier vient d'un nom lu nettement
    this.candidatsRecto = connues.slice();
    this.choixNet = this.confiance != null ? this.confiance >= this.SEUIL_SUR
      : !!(connues[0] && typeof nets !== "undefined" && nets.has(connues[0]));
    const noms = [...connues.map(f => ({ ...this._nomEtPrecision(f), code: f.code })),
                  ...(nomProbable(lecture.texte) ? [{ nom: nomProbable(lecture.texte).toUpperCase(), precision: "", code: "" }] : [])]
      .filter((s, i, t) => s.nom && t.findIndex(x => x.nom === s.nom && x.precision === s.precision) === i);
    if (noms.length) this._choisirNom(noms[0]);
    this.codeAuto = noms.length ? noms[0].code : ""; // choix de l'appli (le « pas sûr » ne vaut que pour lui)
    $("base-suggestions").innerHTML = noms.length > 1
      ? noms.map((s, i) => `<button class="petit" data-base-nom="${i}">${echapper(nomComplet(s))}</button>`).join("") : "";
    $("base-suggestions").querySelectorAll("[data-base-nom]").forEach(b => b.addEventListener("click", () => {
      this._choisirNom(noms[+b.dataset.baseNom]);
      this._deja();
    }));
    this.semblables = await this._semblablesCollection().catch(() => []);
    const serie = /limited\s*to\s*(\d{2,4})|\b(?:of|von)\s*(\d{2,4})\b/i.exec(lecture.texte);
    if (serie) $("base-serie").value = serie[1] || serie[2];
    const numero = /\b(\d{1,4})\s*(?:of|von)\s*\d{2,4}\b/i.exec(lecture.texte);
    if (numero && $("base-numero")) $("base-numero").value = numero[1];
    $("base-etat").textContent = noms.length ? "Vérifiez le nom et le numéro, puis « Ajouter »."
      : "Le nom n'a pas été lu : tapez-le tel qu'il est imprimé sur le blister, ou choisissez un blister qui ressemble.";
    $("base-fiche").hidden = false;
    this._deja();
    if (this.versoTexte) this._afficherVerso();
  },

  // Combinaison des signaux (mesure du 07/10/2026 sur les blisters de la base commune, poids réglés par validation
  // croisée) : ressemblance de l'image (DINOv2) et écart au meilleur, décor, nom lu (part, ligne, lecture nette),
  // figurine seule, premier choix de l'ancienne méthode. Chaque candidat reçoit une probabilité ; sous SEUIL_SUR,
  // l'appli ne tranche pas seule : elle montre les 3 plus probables en photos. Blisters jamais vus (243) : 160 reconnus
  // seuls, 61 en un geste parmi 3 photos, 8 erreurs ; figurines déjà photographiées (39) : 37 seuls, 1 en un geste, 1 erreur.
  SEUIL_SUR: 0.9,
  POIDS: { w: [0.1233, 0.1176, -0.1940, 0.3066, 2.5552, -0.7066, 0.4645, 0.2421, -1.1198, -0.3613, 0.0809, 0.3814, 0.5365],
           mu: [0.7133, -0.1707, 0.8273, 0.5802, 0.0737, 0.0592, 0.0822, 0.0173, 0.0882, 0.3969, 0.0348, 0.0009, 0.0025],
           sd: [0.1064, 0.1115, 0.0526, 0.4935, 0.2415, 0.2035, 0.2715, 0.1302, 0.2835, 0.3721, 0.1832, 0.0072, 0.0175] },
  _combiner(image, tous, nets, connues) {
    if (!image || !image.size) return null;
    const valeurs = [...image.values()].sort((a, b) => b - a), meilleure = valeurs[0], seconde = valeurs[1] ?? valeurs[0];
    const rangDecor = new Map(tous.slice(0, 40).map((r, i) => [r.f, r]));
    const lus = new Map((CatalogueJB.dernierRapprochement || []).map(r => [r.f, r]));
    const fig = new Map(((this.signaux && this.signaux.figurine) || []).map(r => [CatalogueJB.trouver(r.code), r.score]));
    const parImage = [...image.keys()].sort((a, b) => image.get(b) - image.get(a));
    const cands = [...new Set([...lus.keys(), ...tous.slice(0, 15).map(r => r.f), ...parImage.slice(0, 15), ...connues.slice(0, 3)])];
    const { w, mu, sd } = this.POIDS;
    const notes = cands.map(f => {
      const im = image.has(f) ? image.get(f) : meilleure - 0.3, d = rangDecor.get(f), l = lus.get(f);
      const x = [im, im - meilleure, d ? d.score : 0.8, d ? 1 : 0, l ? l.score : 0, l ? l.ligne : 0, l ? l.part : 0,
                 l && nets.has(f) ? 1 : 0, l ? 1 : 0, fig.get(f) || 0, connues[0] === f ? 1 : 0,
                 Math.max(0, im - 0.9), Math.max(0, im - seconde)]; // image presque identique ; nette avance sur la suivante
      return x.reduce((s, v, i) => s + w[i] * (v - mu[i]) / sd[i], 0);
    });
    const max = Math.max(...notes), e = notes.map(n => Math.exp(n - max)), somme = e.reduce((a, b) => a + b, 0);
    const res = cands.map((f, i) => ({ f, p: e[i] / somme })).sort((a, b) => b.p - a.p);
    if (this.signaux) this.signaux.combinaison = res.slice(0, 5).map(r => ({ code: r.f.code, p: +r.p.toFixed(3) }));
    return { ordre: res.slice(0, 5).map(r => r.f), confiance: res[0].p };
  },

  // Nom à écrire pour un blister du catalogue : nom imprimé (sans « Custom Minifigure »), et précision pour ceux de
  // la base commune (« SPECIAL WHATNOT FIGURE 2025 » + « DARK VADOR CHROME ORANGE »)
  _nomEtPrecision(f) {
    if (f.nomImprime) return { nom: f.nomImprime.toUpperCase(), precision: (f.precision || "").toUpperCase() };
    const court = f.nom.replace(/\s*[-–]?\s*\bc[ou]s?t[ou]m\b.*$/i, "").replace(/\s+minifig\w*.*$/i, "").trim();
    return { nom: court.toUpperCase(), precision: "" };
  },
  _choisirNom(s) {
    $("base-nom").value = this.nomLu = s.nom; this.codeLu = s.code;
    if ($("base-precision") && (s.precision || s.code)) $("base-precision").value = s.precision || "";
  },

  // Verso : demandé à chaque blister (preuve et état pour l'assureur, photos prêtes pour une annonce)
  _demanderVerso() {
    if (!$("base-etape-verso")) return;
    $("base-etape-verso").hidden = !!this.verso || this.versoPasse;
    if ($("base-verso-refaire")) $("base-verso-refaire").hidden = !this.verso;
  },

  async prendreVerso(fichier) {
    this.sourceVerso = { fichier, sens: 0 }; this._versoRepris = false;
    ({ blob: this.verso, cadre: this.cadreVerso } = await this._preparer(fichier, 0, "verso"));
    this._boutonsRecadrer();
    $("base-verso").src = URL.createObjectURL(this.verso);
    $("base-verso").hidden = false;
    this._demanderVerso();
    this._lireVerso();
  },

  // Texte du dos du blister, lu pendant qu'on remplit la fiche : il raconte souvent l'histoire de la figurine et
  // aide à la reconnaître (data/jb_versos.tsv) ; il est gardé avec le blister et envoyé à la base commune
  async _lireVerso() {
    const verso = this.verso;
    if (!verso || typeof Paddle === "undefined") return;
    this.versoTexte = "";
    try {
      if (this._lectureRecto) await this._lectureRecto.catch(() => {});
      if (this.verso !== verso) return; // autre photo entre-temps
      let lignes = await Paddle.lignes(await createImageBitmap(verso));
      // presque rien lu : le recadrage a pu couper le texte, essai sur la photo entière
      if (lignes.length < 3 && this.sourceVerso && this.verso === verso) {
        const entiere = await Paddle.lignes(await createImageBitmap(await this._reduire(this.sourceVerso.fichier, this.sourceVerso.sens, null)));
        if (entiere.length > lignes.length) lignes = entiere;
      }
      const texte = texteVerso(lignes.map(l => l.texte).join("\n"));
      // blister déjà ajouté pendant la lecture : son texte lui est donné
      const ajoutes = this.entrees.filter(e => e.verso === verso && !e.versoTexte);
      if (ajoutes.length) { for (const e of ajoutes) e.versoTexte = texte; await Memoire.ecrire(this.entrees, "base"); }
      if (this.verso !== verso) return;
      this.versoTexte = texte;
      await CatalogueJB.chargerVersos();
      if (this.verso === verso) this._afficherVerso();
    } catch (err) { console.warn("verso : lecture impossible", err); }
  },

  // Figurine(s) dont le dos porte le même texte : confirmation du nom choisi, ou proposition(s) à toucher.
  // Nom pas encore trouvé et une seule figurine : elle est choisie.
  _afficherVerso() {
    const info = $("base-verso-info");
    if (!info || this._versoRepris) return; // verso repris d'un exemplaire déjà enregistré : rien à confirmer
    const { fiches } = CatalogueJB.rapprocherVerso(this.versoTexte);
    info.hidden = !fiches.length;
    if (!fiches.length) { info.innerHTML = ""; return; }
    const noms = fiches.map(f => ({ ...this._nomEtPrecision(f), code: f.code }));
    const actuel = $("base-nom").value.trim().toUpperCase();
    let choisie = fiches.find(f => (this.codeLu && CatalogueJB.codes(f).includes(this.codeLu.toUpperCase())) ||
      (actuel && normaliser(this._nomEtPrecision(f).nom) === normaliser(actuel) && fiches.length === 1));
    // le verso départage (mesure du 07/10) : nom du recto pas lu nettement et choisi par l'appli (pas retouché à la
    // main) -> la figurine du verso, la mieux classée au recto s'il y en a plusieurs ; nom lu nettement : on le garde
    const auto = actuel && actuel === (this.nomLu || "").toUpperCase();
    if (!choisie && auto && !this.choixNet && !this._versoApplique) {
      const rang = f => { const i = (this.candidatsRecto || []).indexOf(f); return i < 0 ? 99 : i; };
      const f = fiches.length === 1 ? fiches[0] : [...fiches].sort((a, b) => rang(a) - rang(b)).find(x => rang(x) < 99);
      if (f) {
        this._versoApplique = true;
        this._choisirNom({ ...this._nomEtPrecision(f), code: f.code });
        this._deja();
        choisie = f;
      }
    }
    if (!actuel && fiches.length === 1 && !$("base-fiche").hidden) { this._choisirNom(noms[0]); this._deja(); }
    if (choisie || (!actuel && fiches.length === 1)) {
      const autres = noms.filter((s, i) => fiches[i] !== (choisie || fiches[0]));
      info.innerHTML = `📜 Le texte du verso confirme : <b>${echapper(nomComplet(noms[fiches.indexOf(choisie || fiches[0])]))}</b>` +
        (autres.length ? ` (même texte que : ${autres.map(s => echapper(nomComplet(s))).join(", ")})` : "");
      return;
    }
    info.innerHTML = `📜 D'après le texte du verso, ce serait plutôt${fiches.length > 1 ? " l'une de celles-ci" : ""} : ` +
      noms.map((s, i) => `<button class="petit" data-base-verso-nom="${i}">${echapper(nomComplet(s))}</button>`).join(" ");
    info.querySelectorAll("[data-base-verso-nom]").forEach(b => b.addEventListener("click", () => {
      this._choisirNom(noms[+b.dataset.baseVersoNom]);
      this._deja();
      this._afficherVerso();
    }));
  },

  passerVerso() { this.versoPasse = true; this._demanderVerso(); },

  // Série de scans (ex. scanner de documents du téléphone) choisis d'un coup : rangés par ordre de prise ; si
  // demandé, recto puis verso pour chaque blister. Présentés un par un : après « Ajouter », le suivant s'affiche.
  async importerSerie(fichiers) {
    fichiers = await this._pagesDesPdf(fichiers);
    if (!fichiers.length) return;
    fichiers.sort((a, b) => (a.lastModified - b.lastModified) || a.name.localeCompare(b.name, undefined, { numeric: true }));
    let paires = fichiers.length > 1 && await demander(`${fichiers.length} photos choisies, rangées dans l'ordre où elles ont été prises.\n\n` +
      "Chaque blister a-t-il deux scans à la suite, le recto puis le verso ?", "Oui : recto puis verso", "Non : rectos seulement");
    if (paires && fichiers.length % 2 && !(await demander(`Nombre de photos impair (${fichiers.length}) : le dernier blister n'aura pas de verso. Continuer ?`, "Continuer", "Annuler"))) return;
    const items = [];
    for (let i = 0; i < fichiers.length; i += paires ? 2 : 1) items.push({ recto: fichiers[i], verso: paires ? fichiers[i + 1] || null : null });
    this.serie = { items, i: 0 };
    this._serieSuivant();
  },

  // PDF (scanner de documents de l'iPhone, dans Notes ou Fichiers ; ou de tout autre téléphone) : chaque page devient
  // une photo, dans l'ordre des pages. pdf.js (lib/pdfjs, Mozilla) n'est chargé qu'au premier PDF.
  async _pagesDesPdf(fichiers) {
    const res = [];
    for (const f of fichiers) {
      if (!(f.type === "application/pdf" || /\.pdf$/i.test(f.name))) { res.push(f); continue; }
      $("base-etat").textContent = `Lecture du PDF « ${f.name} »…`;
      try {
        if (!this._pdfjs) {
          this._pdfjs = await import(new URL("lib/pdfjs/pdf.min.mjs", location.href).href);
          this._pdfjs.GlobalWorkerOptions.workerSrc = new URL("lib/pdfjs/pdf.worker.min.mjs", location.href).href;
        }
        const doc = await this._pdfjs.getDocument({ data: await f.arrayBuffer() }).promise;
        for (let n = 1; n <= doc.numPages; n++) {
          $("base-etat").textContent = `Lecture du PDF « ${f.name} » : page ${n} sur ${doc.numPages}…`;
          const page = await doc.getPage(n), v1 = page.getViewport({ scale: 1 });
          const vue = page.getViewport({ scale: Math.min(4, 2000 / Math.max(v1.width, v1.height)) });
          const cv = document.createElement("canvas"); cv.width = Math.round(vue.width); cv.height = Math.round(vue.height);
          await page.render({ canvasContext: cv.getContext("2d"), viewport: vue }).promise;
          const blob = await new Promise(ok => cv.toBlob(ok, "image/jpeg", 0.9));
          res.push(new File([blob], `${f.name.replace(/\.pdf$/i, "")} - page ${n}.jpg`, { type: "image/jpeg", lastModified: f.lastModified + n }));
        }
      } catch (err) {
        console.error(err);
        await demander(`Le PDF « ${f.name} » n'a pas pu être lu : ${err.message}`, "OK", "Fermer");
      }
    }
    $("base-etat").textContent = "";
    return res;
  },

  async _serieSuivant() {
    const s = this.serie, zone = $("base-serie-etat");
    if (!s) return;
    if (s.i >= s.items.length) {
      this.serie = null;
      if (zone) zone.hidden = true;
      await demander(`Série terminée : ${s.items.length} blister${s.items.length > 1 ? "s" : ""} passé${s.items.length > 1 ? "s" : ""} en revue ✔`, "OK", "Fermer");
      return;
    }
    if (zone) {
      zone.hidden = false;
      zone.innerHTML = `🗂️ <b>Série de scans : blister ${s.i + 1} sur ${s.items.length}.</b> Vérifiez le nom et le numéro, puis « Ajouter » : le suivant
        s'affiche tout seul. <button class="bouton-lien" data-action="base-serie-passer">Passer ce blister</button>
        <button class="bouton-lien" data-action="base-serie-arreter">Arrêter la série</button>`;
    }
    const it = s.items[s.i];
    await this.lirePhoto(it.recto);
    if (this.serie !== s) return; // série arrêtée pendant la lecture
    if (it.verso) await this.prendreVerso(it.verso);
    else { this.versoPasse = true; this._demanderVerso(); }
    if ($("base-autre")) $("base-autre").hidden = true;
    window.scrollTo(0, 0);
  },

  arreterSerie() {
    this.serie = null;
    if ($("base-serie-etat")) $("base-serie-etat").hidden = true;
    this._nouvelle();
  },

  // Numéros des exemplaires : un champ par exemplaire (le 1er garde l'id base-numero), valeurs déjà tapées conservées
  _grilleNumeros() {
    const zone = $("base-numeros");
    if (!zone) return;
    const n = Math.min(99, Math.max(1, parseInt($("base-nombre").value, 10) || 1));
    const champs = [...zone.querySelectorAll("input")];
    for (let i = champs.length; i < n; i++)
      zone.insertAdjacentHTML("beforeend", `<input class="champ numero-sup" inputmode="numeric" autocomplete="off" placeholder="n° ${i + 1}">`);
    [...zone.querySelectorAll("input")].forEach((c, i) => { if (i >= n) c.remove(); });
    $("base-numeros-titre").textContent = n > 1 ? `N° des ${n} exemplaires` : "N° de l'exemplaire";
    this._numerote();
    this._grillePrix();
    this._grillePhotos();
  },

  // Prix de chaque exemplaire quand il y en a plusieurs (Mathias, 22/10/2026 : « certains numéros ne sont pas achetés au
  // même prix ») : un champ par exemplaire, nommé d'après son n° ; vide = le prix commun (base-prix)
  // Photo de chaque exemplaire (Mathias, 06/11/2026 : « une photo différente pour chaque exemplaire, comme pour les
  // prix ») : le 1er garde la photo du blister ; pour les autres, une photo prise ou choisie (le téléphone propose les
  // deux), gardée entière ; sans photo, la même que le 1er. this.photosExemplaires[i] = photo de l'exemplaire i.
  _grillePhotos() {
    const zone = $("base-photos-numeros");
    if (!zone) return;
    const n = Math.min(99, Math.max(1, parseInt(($("base-nombre") || {}).value, 10) || 1));
    this.photosExemplaires = (this.photosExemplaires || []).slice(0, n);
    if (n < 2 || !this.photo) { zone.innerHTML = ""; $("base-photos-detail").hidden = true; return; }
    $("base-photos-detail").hidden = false;
    const nums = $("base-numeros") ? [...$("base-numeros").querySelectorAll("input")].map(c => c.value.trim()) : [];
    const non = $("base-non-numerote") && $("base-non-numerote").checked;
    const nomEx = i => !non && nums[i] ? `n° ${nums[i]}` : `Exemplaire ${i + 1}`;
    this._urlsEx = (this._urlsEx || []).filter(u => { URL.revokeObjectURL(u); return false; });
    const url = b => { const u = URL.createObjectURL(b); this._urlsEx.push(u); return u; };
    zone.innerHTML = Array.from({ length: n }, (_, i) => {
      const propre = i > 0 && this.photosExemplaires[i];
      return i === 0
        ? `<div class="photo-exemplaire"><img src="${url(this.photo)}" alt=""><span>${echapper(nomEx(0))}<small>photo du blister</small></span></div>`
        : `<label class="photo-exemplaire"><img src="${url(propre || this.photo)}" alt="" ${propre ? "" : 'style="opacity:.35"'}>
            <span>${echapper(nomEx(i))}<small>${propre ? "📷 sa photo ✔ (toucher pour changer)" : "📷 ajouter sa photo"}</small></span>
            <input type="file" accept="image/*" data-photo-exemplaire="${i}" hidden></label>`;
    }).join("");
  },
  async _photoExemplaire(i, fichier) {
    try {
      const { blob } = await this._preparer(fichier, 0);
      (this.photosExemplaires = this.photosExemplaires || [])[i] = blob;
    } catch (err) { console.error(err); toast("Photo illisible : " + err.message); }
    this._grillePhotos();
  },

  _grillePrix() {
    const zone = $("base-prix-numeros");
    if (!zone) return;
    const n = Math.min(99, Math.max(1, parseInt(($("base-nombre") || {}).value, 10) || 1));
    if (n < 2) { zone.innerHTML = ""; $("base-prix-detail").hidden = true; return; }
    $("base-prix-detail").hidden = false;
    const nums = $("base-numeros") ? [...$("base-numeros").querySelectorAll("input")].map(c => c.value.trim()) : [];
    const non = $("base-non-numerote") && $("base-non-numerote").checked;
    for (let i = zone.children.length; i < n; i++)
      zone.insertAdjacentHTML("beforeend", `<label><span></span><input class="champ" inputmode="decimal" autocomplete="off"></label>`);
    [...zone.children].forEach((l, i) => {
      if (i >= n) { l.remove(); return; }
      l.querySelector("span").textContent = !non && nums[i] ? `n° ${nums[i]}` : `Exemplaire ${i + 1}`;
      l.querySelector("input").placeholder = ($("base-prix") && $("base-prix").value.trim()) || "prix";
    });
    this._majPrixMoyen();
  },
  // Prix de chaque exemplaire : celui tapé à côté de son n° ; sinon, avec un prix total (Mathias, 22/10/2026), le reste
  // du total partagé à parts égales entre les exemplaires sans prix (prix moyen) ; sinon le prix commun
  _prixExemplaires(n) {
    const zone = $("base-prix-numeros");
    const commun = lirePrixSaisi($("base-prix") && $("base-prix").value);
    const total = n > 1 ? lirePrixSaisi($("base-prix-total") && $("base-prix-total").value) : 0;
    const champs = zone ? [...zone.querySelectorAll("input")] : [];
    const tapes = Array.from({ length: n }, (_, i) => lirePrixSaisi(champs[i] && champs[i].value));
    const vides = tapes.filter(x => !x).length;
    const moyen = total && vides ? Math.round(Math.max(0, total - tapes.reduce((a, b) => a + b, 0)) / vides * 100) / 100 : 0;
    return tapes.map(x => x || moyen || commun);
  },
  // « Soit 25 € par exemplaire » sous le prix total
  _majPrixMoyen() {
    const z = $("base-prix-moyen");
    if (!z) return;
    const n = Math.min(99, Math.max(1, parseInt(($("base-nombre") || {}).value, 10) || 1));
    const total = lirePrixSaisi($("base-prix-total") && $("base-prix-total").value);
    if (n < 2 || !total) { z.textContent = ""; return; }
    const champs = [...$("base-prix-numeros").querySelectorAll("input")].slice(0, n);
    const tapes = champs.map(c => lirePrixSaisi(c.value)), vides = tapes.filter(x => !x).length, somme = tapes.reduce((a, b) => a + b, 0);
    const eur = x => x.toLocaleString("fr-FR", { style: "currency", currency: "EUR" });
    const moyen = this._prixExemplaires(n)[tapes.findIndex(x => !x)];
    z.textContent = somme > total + 0.005 ? `⚠️ Les prix tapés (${eur(somme)}) dépassent le total.`
      : !vides ? `Chaque exemplaire a son prix (total : ${eur(somme)}).`
      : somme ? `Soit ${eur(moyen)} pour chacun des ${vides} exemplaire${vides > 1 ? "s" : ""} sans prix.`
      : `Soit ${eur(moyen)} par exemplaire (prix moyen).`;
  },

  // Vos blisters déjà recensés dont le décor ressemble à la photo (même figurine photographiée, ou confusion possible)
  async _semblablesCollection() {
    if (typeof empreinteImage !== "function" || !this.photo || !this.entrees.length) return [];
    const e0 = empreinteImage(await createImageBitmap(this.photo), false);
    let calcule = false;
    const res = [];
    for (const e of this.entrees) {
      if (!e.photo) continue;
      if (!e.empreinte) { e.empreinte = empreinteEnTexte(empreinteImage(await createImageBitmap(e.photo), false)); calcule = true; }
      const sc = similarite(e0, empreinteDepuisTexte(e.empreinte));
      if (sc >= 0.93) res.push({ e, sc });
    }
    if (calcule) Memoire.ecrire(this.entrees, "base");
    return res.sort((a, b) => b.sc - a.sc);
  },

  // Fiche d'identification : base JB (connu ? sinon blisters qui ressemblent), votre collection (exemplaires, n° déjà
  // recensés, photos qui ressemblent), et n° tapés (déjà présents ou nouveaux)
  _deja() {
    const zone = $("base-identite");
    const nomImprime = normaliser($("base-nom").value.trim());
    const nom = cleFigurine($("base-nom").value.trim(), $("base-precision") ? $("base-precision").value.trim() : "");
    const code = this.codeLu && normaliser(this.nomLu) === nomImprime ? this.codeLu : "";
    const f = code && CatalogueJB.trouver ? CatalogueJB.trouver(code) : null;
    const source = f => f.source === "jb" ? (f.epuisee ? "catalogue JB, épuisée" : "catalogue JB") : f.source === "album" ? "photo de collectionneur"
      : f.source === "brickshell" ? "retirée, brickshellcases" : f.source === "archive" ? "retirée, archives JB"
      : f.source === "commune" ? "base commune" : "retirée, vue sur eBay.de";
    const carte = (x, i, sorte = "decor") => `<button class="proposition" data-base-${sorte}="${i}">
        ${x.image ? `<img src="${echapper(x.image)}" alt="" loading="lazy" onerror="this.style.visibility='hidden'">` : `<div class="sans-photo" data-ma-photo="${echapper(x.code)}">${echapper(source(x))}</div>`}
        <span class="nom-court">${echapper(x.nom)}</span></button>`;
    // 1. base JB
    let jb;
    const proches = (this.proches || []).filter(x => x !== f);
    // pas sûr (combinaison des signaux sous le seuil) : l'appli ne tranche pas seule, elle propose
    const doute = this.confiance != null && this.confiance < this.SEUIL_SUR && f && f.code === this.codeAuto;
    if (f && doute) jb = `<p>🤔 <b>Probablement</b> : ${echapper(f.nom)} <span class="score">(${echapper(source(f))})</span></p>` +
      `<p class="alerte">Pas tout à fait sûr : comparez avec la photo, et touchez la bonne figurine si ce n'est pas celle-ci.</p>` +
      (proches.length ? `<div class="grille">${proches.map((x, i) => carte(x, i, "proche")).join("")}</div>` : "");
    else if (f) jb = `<p>✅ <b>Reconnu</b> : ${echapper(f.nom)} <span class="score">(${echapper(source(f))})</span></p>` +
      (proches.length ? `<p class="alerte">👀 D'autres blisters se ressemblent presque autant : vérifiez la figurine, et touchez la bonne si ce n'est pas celle-ci.</p>
        <div class="grille">${proches.map((x, i) => carte(x, i, "proche")).join("")}</div>` : "");
    else {
      const autres = (this.decor || []).slice(0, 3).map(r => r.f);
      jb = `<p>❓ <b>Pas reconnu dans la base JB.</b> ${autres.length ? "Est-ce l'un de ceux-ci ? Touchez-le pour le choisir." : ""}</p>` +
        (autres.length ? `<div class="grille">${autres.map(carte).join("")}</div>` : "") +
        `<p class="score">Sinon, c'est un blister nouveau pour la base : gardez le nom imprimé ; il enrichira la base commune à l'envoi 📤.</p>`;
    }
    // 2. votre collection
    const memes = nom ? this.entrees.filter(e => cleFigurine(e.nom, e.precision) === nom) : [];
    const autresPrecisions = [...new Set(this.entrees.filter(e => normaliser(e.nom) === nomImprime && cleFigurine(e.nom, e.precision) !== nom)
      .map(e => e.precision).filter(Boolean))];
    const nums = memes.map(e => e.numero).filter(Boolean);
    let aussi = "";
    try { // onglet « Customs » du fichier Excel (appli principale)
      if (code && typeof ouFigurine === "function" && etat.collection) { const n = ouFigurine(code).length; if (n) aussi = ` · ${n} dans l'onglet Customs${etat.classeur && etat.classeur.estBase ? "" : " du fichier"}`; }
      if ($("base-excel-info")) $("base-excel-info").textContent = aussi
        ? `⚠️ Déjà ${aussi.replace(/\D+/g, " ").trim().split(" ")[0]} dans l'onglet Customs : les n° déjà présents ne sont pas ajoutés ; décochez si ce blister y est déjà sans numéro.` : "";
    } catch (e) { /* mini-appli : pas de fichier */ }
    const confus = (this.semblables || []).filter(x => cleFigurine(x.e.nom, x.e.precision) !== nom);
    const confusNoms = [...new Map(confus.map(x => [cleFigurine(x.e.nom, x.e.precision), x.e])).values()].slice(0, 3);
    const coll = (memes.length ? `<p>📦 <b>Dans votre collection : ${memes.length} exemplaire${memes.length > 1 ? "s" : ""}</b>${nums.length ? ` (n° ${echapper(nums.join(", "))})` : ""}${aussi}.
        <button class="bouton-lien" data-action="base-voir-liste">✏️ Voir ou corriger</button></p>`
        : `<p>✨ <b>Pas encore dans votre collection</b>${aussi}.</p>`) +
      (autresPrecisions.length ? `<p class="score">Même nom imprimé, autres figurines déjà dans votre base : ${echapper(autresPrecisions.join(" · "))}. Touchez-en une si c'est la même.</p>
        <div class="suggestions">${autresPrecisions.map(x => `<button class="petit" data-base-precision="${echapper(x)}">${echapper(x)}</button>`).join("")}</div>` : "") +
      (confusNoms.length ? `<p class="alerte">⚠️ Ressemble à votre blister ${confusNoms.map(e => `« ${echapper(nomComplet(e))} »`).join(", ")} : même figurine sous un autre nom ? Vérifiez avant d'ajouter.</p>` : "");
    if (zone) {
      zone.innerHTML = `<div class="carte">${jb}${coll}</div>`;
      // blisters de collectionneur (sans image publique) : photo de l'album, lue dans le dépôt privé (appli principale)
      if (typeof Consulter !== "undefined") zone.querySelectorAll("[data-ma-photo]").forEach(async d => {
        const url = await Consulter.maPhoto(d.dataset.maPhoto);
        if (url && d.isConnected) d.outerHTML = `<img src="${url}" alt="">`;
      });
      zone.querySelectorAll("[data-base-precision]").forEach(b => b.addEventListener("click", () => {
        $("base-precision").value = b.dataset.basePrecision; this._deja();
      }));
      zone.querySelectorAll("[data-base-decor]").forEach(b => b.addEventListener("click", () => {
        const x = (this.decor || [])[+b.dataset.baseDecor].f;
        this._choisirNom({ ...this._nomEtPrecision(x), code: x.code });
        this._deja();
      }));
      zone.querySelectorAll("[data-base-proche]").forEach(b => b.addEventListener("click", () => {
        const x = proches[+b.dataset.baseProche];
        this._choisirNom({ ...this._nomEtPrecision(x), code: x.code });
        this._deja();
      }));
    }
    if ($("base-deja")) $("base-deja").textContent = "";
    this._reprendreVerso(memes);
    this._etatNumeros();
  },

  // Le verso est le même pour tous les exemplaires d'une figurine (seul le n° du recto change) : figurine déjà dans la
  // base avec un verso -> ce verso est repris, sans le redemander. Autre nom choisi ensuite : le verso repris est retiré.
  _reprendreVerso(memes) {
    const info = $("base-verso-info");
    if (this.verso && this._versoRepris && !memes.some(e => e.verso === this.verso)) {
      Object.assign(this, { verso: null, versoTexte: "", cadreVerso: null, sourceVerso: null, _versoRepris: false });
      if ($("base-verso")) { $("base-verso").removeAttribute("src"); $("base-verso").hidden = true; }
      if (info) { info.hidden = true; info.innerHTML = ""; }
    }
    const bon = !this.verso && (memes.find(e => e.verso && !(e.forme && e.forme.suspecteVerso)) || memes.find(e => e.verso));
    if (bon) {
      Object.assign(this, { verso: bon.verso, versoTexte: bon.versoTexte || "", cadreVerso: bon.versoEntier ? null : {}, sourceVerso: null, _versoRepris: true });
      if ($("base-verso")) { $("base-verso").src = URL.createObjectURL(bon.verso); $("base-verso").hidden = false; }
      if (info) { info.hidden = false; info.textContent = "📜 Verso repris de votre exemplaire déjà enregistré : il est le même pour tous les exemplaires (seul le numéro du recto change)."; }
    }
    this._demanderVerso();
    this._boutonsRecadrer();
  },

  // chaque n° tapé : déjà recensé pour cette figurine, ou nouveau
  _etatNumeros() {
    const z = $("base-numeros-etat");
    if (!z) return;
    const nom = cleFigurine($("base-nom").value.trim(), $("base-precision") ? $("base-precision").value.trim() : "");
    const deja = new Set(this.entrees.filter(e => cleFigurine(e.nom, e.precision) === nom).map(e => e.numero).filter(Boolean));
    const tapes = $("base-numeros") ? [...$("base-numeros").querySelectorAll("input")].map(c => c.value.trim()).filter(Boolean) : [];
    z.innerHTML = tapes.map((n, i) => deja.has(n) ? `<span class="recense-ecart">n° ${echapper(n)} déjà dans votre base</span>`
      : tapes.indexOf(n) !== i ? `<span class="recense-ecart">n° ${echapper(n)} tapé deux fois</span>`
      : `<span class="recense-ok">n° ${echapper(n)} nouveau ✔</span>`).join(" · ");
  },

  // Blister que l'on n'a pas : seulement pour la base commune de reconnaissance (pas de n°, pas dans la collection)
  async ajouterCommune() {
    const nom = $("base-nom").value.trim().toUpperCase();
    if (!this.photo) { toast("Photographiez d'abord un blister."); return; }
    if (!nom) { await demander("Tapez le nom imprimé sur le blister.", "OK", "Fermer"); return; }
    const precision = $("base-precision") ? $("base-precision").value.trim() : "";
    const code = this.codeLu && normaliser(nom) === normaliser(this.nomLu) ? this.codeLu : "";
    this.entrees.push({ id: `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, recadre: true, nom, precision, numerote: false,
                        numero: "", serie: "", remarque: $("base-remarque").value.trim().toUpperCase(), code, photo: this.photo, verso: this.verso, versoTexte: this.versoTexte || "",
                        exporte: false, possede: false, date: new Date().toISOString() });
    await Memoire.ecrire(this.entrees, "base");
    toast(`« ${nomComplet({ nom, precision })} » ajouté à la base commune ✔ (pas dans votre collection)`, 4500);
    this._precedent = null;
    this._nouvelle();
    if ($("base-autre")) $("base-autre").hidden = true;
    window.scrollTo(0, 0);
    this._afficherListe();
    if (typeof BaseCommune !== "undefined") BaseCommune.envoyerEnFond(this);
    if (this.serie) { this.serie.i++; this._serieSuivant(); } // série de scans : blister suivant
  },

  async ajouter() {
    const nom = $("base-nom").value.trim().toUpperCase();
    if (!this.photo) { toast("Photographiez d'abord un blister."); return; }
    if (!nom) { await demander("Tapez le nom imprimé sur le blister.", "OK", "Fermer"); return; }
    if (!this.verso && !this.versoPasse && $("base-etape-verso") &&
        !(await demander("Pas de photo du verso. Le verso est demandé pour chaque blister : son texte aide à reconnaître la figurine.\n\nAjouter quand même ce blister sans verso ?", "Ajouter sans verso", "Prendre le verso"))) return;
    // nom corrigé à la main : le code de la figurine proposée ne vaut plus
    const code = this.codeLu && normaliser(nom) === normaliser(this.nomLu) ? this.codeLu : "";
    const nonNumerote = !!($("base-non-numerote") && $("base-non-numerote").checked);
    let n = $("base-nombre") ? Math.min(99, Math.max(1, parseInt($("base-nombre").value, 10) || 1)) : 1;
    let numeros = $("base-numeros") ? [...$("base-numeros").querySelectorAll("input")].slice(0, n).map(c => c.value.trim())
      : [$("base-numero") ? $("base-numero").value.trim() : ""];
    while (numeros.length < n) numeros.push("");
    let prixParExemplaire = this._prixExemplaires(n); // un prix par n° (même ordre que les n°)
    let photosParExemplaire = Array.from({ length: n }, (_, i) => (i > 0 && (this.photosExemplaires || [])[i]) || null); // null : la photo du blister
    const precision = $("base-precision") ? $("base-precision").value.trim() : "";
    const memes = this.entrees.filter(e => e.possede !== false && cleFigurine(e.nom, e.precision) === cleFigurine(nom, precision));
    const doublesSaisie = numeros.filter((x, i) => x && numeros.indexOf(x) !== i);
    const dejaLa = numeros.filter(x => x && memes.some(e => e.numero === x));
    // n° en double : seuls ces n° sont écartés, les autres restent saisis (et peuvent être ajoutés tout de suite)
    if (doublesSaisie.length || dejaLa.length) {
      const ecarte = (x, i) => x && (dejaLa.includes(x) || numeros.indexOf(x) !== i);
      const garder = numeros.filter((x, i) => !ecarte(x, i));
      const pluriel = l => l.length > 1 ? "s" : "";
      const txt = [dejaLa.length && `n° ${dejaLa.join(", ")} déjà dans votre base pour « ${nomComplet({ nom, precision })} » (sans doute le même blister compté deux fois)`,
                   doublesSaisie.length && `n° ${doublesSaisie.join(", ")} tapé deux fois`].filter(Boolean).join(" ; ");
      const champs = $("base-numeros") ? [...$("base-numeros").querySelectorAll("input")] : [];
      const viderDoublons = () => { // seuls les champs en double sont vidés
        champs.forEach((c, i) => { if (i < numeros.length && ecarte(numeros[i], i)) c.value = ""; });
        const vide = champs.find((c, i) => i < numeros.length && ecarte(numeros[i], i));
        this._etatNumeros();
        if (vide) vide.focus();
      };
      if (!garder.length) { await demander(`${txt}.\n\nCorrigez le numéro, puis « Ajouter ».`, "OK", "Fermer"); viderDoublons(); return; }
      if (!(await demander(`${txt}.\n\nAjouter les ${garder.length} autre${pluriel(garder)} exemplaire${pluriel(garder)} sans ${dejaLa.length + doublesSaisie.length > 1 ? "ces numéros" : "ce numéro"} ?`,
          `Ajouter les ${garder.length} autre${pluriel(garder)}`, "Corriger d'abord"))) { viderDoublons(); return; }
      prixParExemplaire = prixParExemplaire.filter((x, i) => !ecarte(numeros[i], i));
      photosParExemplaire = photosParExemplaire.filter((x, i) => !ecarte(numeros[i], i));
      numeros = garder; n = garder.length;
    }
    const commun = { recadre: true, entiere: !this.cadre, versoEntier: !!this.verso && !this.cadreVerso, nom, precision, numerote: !nonNumerote, serie: nonNumerote ? "" : $("base-serie").value.trim(), remarque: $("base-remarque").value.trim().toUpperCase(),
                     code, photo: this.photo, verso: this.verso, versoTexte: this.versoTexte || "", exporte: false,
                     // prix payé d'un exemplaire (facultatif) et date d'achat : jamais envoyés (ni base commune, ni .zip)
                     prixPaye: lirePrixSaisi($("base-prix") && $("base-prix").value), dateAchat: $("base-date-achat") ? dateLue($("base-date-achat").value) : "" };
    numeros.forEach((numero, i) =>
      this.entrees.push({ ...commun, id: `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
                          numero: nonNumerote ? "" : numero, date: new Date().toISOString(), prixPaye: prixParExemplaire[i] || 0,
                          ...(photosParExemplaire[i] ? { photo: photosParExemplaire[i], entiere: true } : {}) }));
    $("base-etat").textContent = "Enregistrement du blister dans le téléphone…";
    if (!(await Memoire.ecrire(this.entrees, "base"))) {
      this.entrees.splice(this.entrees.length - numeros.length, numeros.length); // pas enregistré : retiré de la liste
      $("base-etat").textContent = "⚠️ Le blister n'a pas pu être enregistré dans le téléphone (voir le message). Réessayez.";
      return;
    }
    const total = memes.length + n;
    toast(`« ${nomComplet(commun)} » : ${n > 1 ? `${n} exemplaires ajoutés` : "ajouté"} ✔ (${total} au total)`);
    // appli principale : aussi dans l'onglet Customs du fichier Excel (case cochée)
    let compteExcel = "";
    // collection rangée dans l'appli : le blister va toujours dans les Customs (plus de case à cocher)
    if ($("base-excel") && (etat.classeur && etat.classeur.estBase || $("base-excel").checked) && !$("base-bloc-excel").hidden && typeof ajouterCustomsDepuisBase === "function") {
      $("base-etat").textContent = "Ajout à votre collection (Customs)…";
      try { // jamais bloqué : au plus 30 s
        compteExcel = await Promise.race([ajouterCustomsDepuisBase({ nom, precision, code, numeros, serie: commun.serie.replace(/\D/g, ""), nonNumerote }),
          new Promise(ok => setTimeout(() => ok("⚠️ L'ajout aux Customs prend trop de temps : vérifiez Ma collection, et réessayez si besoin."), 30000))]);
      } catch (err) { console.error(err); compteExcel = "⚠️ L'ajout aux Customs a échoué : " + err.message; }
    }
    // on garde la figurine : « Autre exemplaire » ne demande que le numéro
    this._precedent = { source: this.source, sourceVerso: this.sourceVerso, cadre: this.cadre, cadreVerso: this.cadreVerso,
                        nom, precision, code, nomLu: this.nomLu, codeLu: this.codeLu, photo: this.photo, verso: this.verso, versoTexte: this.versoTexte, serie: commun.serie,
                        remarque: commun.remarque, nonNumerote, prixPaye: commun.prixPaye, dateAchat: commun.dateAchat };
    this._nouvelle();
    if (compteExcel) $("base-etat").textContent = compteExcel;
    window.scrollTo(0, 0); // « 📷 Photographier un blister » (suivant) et « Autre exemplaire » juste sous les yeux
    if ($("base-autre")) { $("base-autre").hidden = false; $("btn-base-autre").textContent = `Autre exemplaire de « ${nomComplet(commun)} » : photographier`; }
    this._afficherListe();
    if (typeof BaseCommune !== "undefined") BaseCommune.envoyerEnFond(this);
    if (this.serie) { this.serie.i++; this._serieSuivant(); } // série de scans : blister suivant
  },

  // Exemplaire de plus d'un blister déjà dans la base (nouveau n°), sans reprendre de photo : mêmes photos, nom,
  // précision, série et note ; seul le numéro reste à taper (on peut aussi reprendre une photo)
  exemplaireDe(id) {
    const e = this.entrees.find(x => x.id === id);
    if (!e) return;
    this._precedent = { photo: e.photo, verso: e.verso, versoTexte: e.versoTexte || "", nom: e.nom, precision: e.precision || "", code: e.code || "",
                        nomLu: e.nom, codeLu: e.code || "", serie: e.serie || "", remarque: e.remarque || "", nonNumerote: e.numerote === false,
                        prixPaye: e.prixPaye || 0, dateAchat: e.dateAchat || "",
                        source: null, sourceVerso: null, cadre: e.entiere ? null : {}, cadreVerso: e.versoEntier ? null : {} };
    this.autreExemplaire();
    $("base-etat").textContent = "Exemplaire de plus, mêmes photos : tapez seulement son numéro, puis « Ajouter ». Pour prendre des photos de cet exemplaire, touchez « Autre exemplaire … : photographier ».";
    if ($("base-autre")) { $("base-autre").hidden = false; $("btn-base-autre").textContent = `Autre exemplaire de « ${nomComplet(e)} » : photographier`; }
    $("base-fiche").scrollIntoView({ block: "start" });
    if ($("base-numero") && e.numerote !== false) setTimeout(() => $("base-numero").focus(), 300);
  },

  // Exemplaire suivant de la même figurine : nom, série et note repris ; nouvelles photos recto et verso (état et
  // numéro propres à chaque exemplaire), ou la même photo (fichier = rien) ; seul le numéro reste à taper
  async autreExemplaire(fichier) {
    const p = this._precedent;
    if (!p) return;
    this._nouvelle();
    if (fichier) {
      $("base-photo").src = URL.createObjectURL(fichier);
      const { blob, cadre, reco } = await this._preparer(fichier, 0);
      // le verso ne change pas d'un exemplaire à l'autre : celui du premier est gardé
      Object.assign(this, { photo: blob, cadre, photoReco: reco, source: { fichier, sens: 0 }, nomLu: p.nomLu, codeLu: p.codeLu,
                            verso: p.verso, versoTexte: p.versoTexte || "", versoPasse: !p.verso, sourceVerso: p.sourceVerso, cadreVerso: p.cadreVerso });
      this._demanderVerso();
    } else Object.assign(this, { photo: p.photo, verso: p.verso, versoTexte: p.versoTexte || "", versoPasse: !p.verso, nomLu: p.nomLu, codeLu: p.codeLu,
                                 source: p.source, sourceVerso: p.sourceVerso, cadre: p.cadre, cadreVerso: p.cadreVerso });
    this._boutonsRecadrer();
    $("base-photo").src = URL.createObjectURL(this.photo);
    if (this.verso) { $("base-verso").src = URL.createObjectURL(this.verso); $("base-verso").hidden = false; }
    $("base-nom").value = p.nom; if ($("base-precision")) $("base-precision").value = p.precision || ""; $("base-serie").value = p.serie; $("base-remarque").value = p.remarque;
    // autre exemplaire : même prix et même date proposés (même lot, même vente), modifiables
    if ($("base-prix")) $("base-prix").value = p.prixPaye ? String(p.prixPaye).replace(".", ",") : "";
    if ($("base-date-achat")) $("base-date-achat").value = dateChamp(p.dateAchat) || aujourdhuiChamp();
    if ($("base-non-numerote")) { $("base-non-numerote").checked = p.nonNumerote; this._numerote(); }
    $("base-fiche").hidden = false;
    $("base-etat").textContent = fichier ? (this.verso ? "Même figurine, même verso que le premier : tapez seulement le numéro de cet exemplaire."
        : "Même figurine : photographiez le verso, puis tapez le numéro de cet exemplaire.")
      : "Même figurine, même photo : tapez seulement le numéro de cet exemplaire.";
    this.semblables = fichier ? await this._semblablesCollection().catch(() => []) : [];
    this._deja();
    if ($("base-numero") && !p.nonNumerote) $("base-numero").focus();
  },


  // Reprendre des blisters d'un fichier .zip « Envoyer » (autre téléphone, ou Safari avant l'installation sur l'écran
  // d'accueil : sur iPhone, l'appli installée ne voit pas ce qui a été fait dans Safari). Déjà présents : ignorés.
  async reprendre(fichier, transfert = false) {
    let zip;
    try { zip = await JSZip.loadAsync(fichier); } catch (err) { await demander("Ce fichier n'est pas un envoi de blisters (.zip).", "OK", "Fermer"); return; }
    const tsv = zip.file("base.tsv");
    if (!tsv) { await demander("Ce fichier .zip ne contient pas de blisters.", "OK", "Fermer"); return; }
    const [entete, ...lignes] = (await tsv.async("string")).split("\n").filter(l => l.trim());
    const col = entete.split("\t");
    transfert = transfert || !!zip.file("transfert.txt"); // fichier de transfert de la mini-appli : ce sont les siens
    // appli principale : l'envoi d'un ami va seulement dans la base commune (sa collection reste la sienne)
    const ami = !transfert && typeof BaseCommune !== "undefined" &&
      !(await demander("Ce fichier de blisters vient de qui ?\n\n• De vous (photos faites avant, ou sur un autre téléphone) : ils reviennent dans votre collection.\n" +
        "• D'un ami : ses blisters vont seulement dans la base commune de reconnaissance.", "De moi", "D'un ami"));
    if (ami) {
      const envoi = [];
      for (const l of lignes) {
        const v = {}; l.split("\t").forEach((x, i) => { v[col[i]] = x; });
        const photo = v.id && v.nom && zip.file(v.photo || `photos/${v.id}.jpg`), verso = v.verso && zip.file(v.verso);
        if (!photo) continue;
        envoi.push({ id: "A" + v.id, nom: v.nom, precision: v.precision || "", numero: v.numero || "", serie: v.serie || "", code: v.code || "",
          photo: new Blob([await photo.async("arraybuffer")], { type: "image/jpeg" }),
          verso: verso ? new Blob([await verso.async("arraybuffer")], { type: "image/jpeg" }) : null,
          versoTexte: (v.texte_verso || "").replace(/ \/ /g, "\n") });
      }
      await BaseCommune.ajouterEnvoiAmi(envoi);
      return;
    }
    const connus = new Set(this.entrees.map(e => e.id));
    let ajoutes = 0, deja = 0;
    for (const l of lignes) {
      const v = {}; l.split("\t").forEach((x, i) => { v[col[i]] = x; });
      if (!v.id || !v.nom) continue;
      if (connus.has(v.id)) { deja++; continue; }
      const photo = zip.file(v.photo || `photos/${v.id}.jpg`), verso = v.verso && zip.file(v.verso);
      if (!photo) continue;
      this.entrees.push({ id: v.id, nom: v.nom, precision: v.precision || "", numerote: v.numerote !== "non", numero: v.numero || "", serie: v.serie || "",
        remarque: v.remarque || "", code: v.code || "", date: v.date || new Date().toISOString(),
        photo: new Blob([await photo.async("arraybuffer")], { type: "image/jpeg" }),
        verso: verso ? new Blob([await verso.async("arraybuffer")], { type: "image/jpeg" }) : null, versoTexte: (v.texte_verso || "").replace(/ \/ /g, "\n"),
        exporte: false, possede: v.possede !== "non",
        ...(parseFloat(v.prix_paye) > 0 ? { prixPaye: parseFloat(v.prix_paye) } : {}), ...(v.date_achat ? { dateAchat: v.date_achat } : {}),
        ...(v.entiere === "oui" ? { entiere: true } : {}), ...(v.verso_entier === "oui" ? { versoEntier: true } : {}) });
      connus.add(v.id); ajoutes++;
    }
    await Memoire.ecrire(this.entrees, "base");
    this._afficherListe();
    // appli complète : les blisters repris rejoignent aussi Ma collection (onglet Customs)
    let enCollection = 0;
    if (ajoutes && typeof rattraperCustoms === "function" && typeof etat !== "undefined" && etat.classeur && etat.classeur.estBase) {
      $("base-etat").textContent = "Rangement dans Ma collection…";
      try { rattrapageFait = false; enCollection = await rattraperCustoms(); } catch (err) { console.error(err); }
      $("base-etat").textContent = "";
    }
    await demander((ajoutes ? `${ajoutes} blister${ajoutes > 1 ? "s repris" : " repris"} ✔` : "Aucun nouveau blister dans ce fichier") + (deja ? ` (${deja} déjà dans l'appli)` : "") +
      "." + (enCollection ? `\n\n${enCollection} exemplaire${enCollection > 1 ? "s rangés" : " rangé"} dans Ma collection (Customs).` : "") +
      "\n\nVous pouvez continuer à photographier : rien n'est perdu.", "OK", "Fermer");
  },

  // Première ouverture de l'appli installée, sans aucun blister : proposer de reprendre ceux faits avant
  async proposerReprise() {
    if (this.entrees.length || (await Memoire.lire("reprise-proposee"))) return;
    await Memoire.ecrire(true, "reprise-proposee");
    const safari = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
    if (!(await demander("Avez-vous déjà photographié des blisters avant d'installer l'appli ?", "Oui, les reprendre", "Non, je commence"))) return;
    await demander("Pour les reprendre :\n\n1. " + (safari ? "Ouvrez le lien de l'appli dans Safari (là où vous les avez photographiés)."
      : "Ouvrez l'appli là où vous les avez photographiés.") +
      "\n2. Touchez « 📤 Envoyer les blisters », puis « Enregistrer dans Fichiers ».\n3. Revenez ici et touchez « 📥 Reprendre des blisters déjà photographiés », " +
      "puis choisissez ce fichier.\n\nUn fichier .zip déjà envoyé (Messages, Mail…) convient aussi : enregistrez-le dans Fichiers, puis choisissez-le.", "OK", "Fermer");
  },

  async supprimer(id) {
    const e = this.entrees.find(x => x.id === id);
    if (!e || !(await demander(`Retirer « ${nomComplet(e)} » de la liste ?`))) return;
    this.entrees = this.entrees.filter(x => x.id !== id);
    await Memoire.ecrire(this.entrees, "base");
    this._afficherListe();
  },

  _afficherListe() {
    // cadre de recadrage ouvert dans une fiche de la liste : remis à sa place avant de redessiner la liste
    if (this._placePanneau) { $("base-recadrage").hidden = true; $("base-recadrage").classList.remove("plein-ecran"); document.body.classList.remove("recadrage-ouvert");
      this._rempl = null; this._remettrePanneau(); }
    const n = this.entrees.length, attente = this.entrees.filter(e => !e.exporte).length, pasAMoi = this.entrees.filter(e => e.possede === false).length;
    $("base-compte").textContent = n
      ? `${n - pasAMoi} blister${n - pasAMoi > 1 ? "s" : ""} à vous${pasAMoi ? ` + ${pasAMoi} pour la base commune seulement` : ""}` +
        (typeof BaseCommune === "undefined" ? `, dont ${attente} pas encore exporté${attente > 1 ? "s" : ""}` : "")
      : "Aucun blister dans votre base pour l'instant.";
    if ($("base-commune-etat") && typeof BaseCommune !== "undefined") {
      const a = BaseCommune.enAttente(this.entrees).length;
      $("base-commune-etat").textContent = a ? `🌐 ${a} blister${a > 1 ? "s" : ""} pas encore dans la base commune.` : n ? "🌐 Tous vos blisters sont dans la base commune ✔" : "";
      $("btn-base-commune").hidden = !a;
    }
    $("btn-base-exporter").hidden = !n;
    $("btn-base-vider").hidden = !this.entrees.some(e => e.exporte);
    if ($("btn-base-recadrer-tout")) {
      const n = this.entrees.filter(e => !e.recadre).length;
      $("btn-base-recadrer-tout").hidden = !n;
      $("btn-base-recadrer-tout").textContent = `✂️ Recadrer les photos déjà prises (${n} blister${n > 1 ? "s" : ""})`;
    }
    this._majBoutonARefaire();
    this._mesurerFormes();
    if ($("base-vue-photos")) {
      $("base-vue-photos").classList.toggle("actif", this.vue === "photos");
      $("base-vue-compte").classList.toggle("actif", this.vue === "compte");
    }
    if (this.vue === "compte") { this._afficherCompte(); return; }
    const q = $("base-filtre") ? normaliser($("base-filtre").value.trim()) : "";
    // liste ouverte sur une figurine précise (« Voir ou corriger », Ma collection) : ses blisters seulement, pas ceux
    // dont le nom la contient (« DONUTS IN SPACE » ne montre pas « IMPERIAL DONUTS IN SPACE ») ; filtre retapé : recherche
    const exacte = this.filtreExact && this.filtreExact.texte === q ? this.filtreExact.trouve : null;
    const trouve = exacte || (e => !q || Recherche.correspond([nomComplet(e), e.numero, e.serie, e.remarque].filter(Boolean).join(" "), q)); // tolérante (js/recherche.js)
    const liste = this.entrees.slice().reverse().filter(trouve);
    $("base-liste").innerHTML = (q ? `<p class="aide">${liste.length} blister${liste.length > 1 ? "s" : ""} trouvé${liste.length > 1 ? "s" : ""}.</p>` : "") +
      liste.slice(0, q ? 300 : 100).map(e => `
      <div class="fiche fiche-base" data-fiche="${e.id}">
        <img class="photo" src="${URL.createObjectURL(e.photo)}" alt="Recto" data-base-voir="${e.id}" title="Voir le recto et le verso">
        <div class="infos"><div class="nom-court">${echapper(nomComplet(e))}</div>
          ${this.aRefaire(e) ? `<div class="recense-ecart">📏 Photo${e.forme.suspecteRecto && e.forme.suspecteVerso ? "s" : e.forme.suspecteRecto ? " du recto" : " du verso"} prise${e.forme.suspecteRecto && e.forme.suspecteVerso ? "s" : ""} de loin ou mal cadrée${e.forme.suspecteRecto && e.forme.suspecteVerso ? "s : touchez ✏️ pour les refaire ou les recadrer" : " : touchez ✏️ pour la refaire ou la recadrer"}</div>` : ""}
          <div class="lieu">${echapper([e.possede === false && "pas à moi, pour la base commune", e.possede !== false && e.numerote === false && "non numérotée", e.numero && `n° ${e.numero}${e.serie ? ` / ${e.serie}` : ""}`, !e.numero && e.serie && `série ${e.serie}`, e.remarque,
            e.verso ? "recto + verso" : "sans verso", e.origine === "album" && "d'après l'album photo", e.code, typeof BaseCommune !== "undefined" ? (e.commune ? "🌐 dans la base commune" : "🌐 en attente") : e.exporte ? "exporté" : "pas encore exporté"].filter(Boolean).join(" · "))}</div></div>
        <div class="fiche-actions">
        ${e.verso ? "" : `<label class="petit" title="Ajouter le verso">📷 verso<input type="file" accept="image/*" capture="environment" data-base-verso="${e.id}" hidden></label>`}
        <button class="petit" data-base-plus="${e.id}" title="Ajouter un exemplaire (nouveau n°), même photo">➕</button>
        <button class="petit" data-base-modif="${e.id}" title="Modifier">✏️</button>
        <button class="petit" data-base-suppr="${e.id}" title="Retirer">✕</button></div>
      </div>`).join("");
    $("base-liste").querySelectorAll("[data-base-voir]").forEach(im => im.addEventListener("click", () => {
      const e = this.entrees.find(x => x.id === im.dataset.baseVoir);
      if (e) Visionneuse.ouvrir(nomComplet(e), Base.imagesBlister(e), "", "",
        [{ texte: "➕ Ajouter un exemplaire (nouveau n°)", faire: () => this.exemplaireDe(e.id) }]);
    }));
    $("base-liste").querySelectorAll("[data-base-modif]").forEach(b => b.addEventListener("click", () => this.modifier(b.dataset.baseModif)));
    $("base-liste").querySelectorAll("[data-base-plus]").forEach(b => b.addEventListener("click", () => this.exemplaireDe(b.dataset.basePlus)));
    $("base-liste").querySelectorAll("[data-base-suppr]").forEach(b => b.addEventListener("click", () => this.supprimer(b.dataset.baseSuppr)));
    $("base-liste").querySelectorAll("[data-base-verso]").forEach(c => c.addEventListener("change", async () => {
      const f = c.files[0], e = this.entrees.find(x => x.id === c.dataset.baseVerso);
      if (!f || !e) return;
      // comme une photo de remplacement : recadrée, puis fiche ouverte avec « ✂️ Recadrer le verso »
      this.modifier(e.id);
      const carte = $("base-liste").querySelector(`[data-fiche="${e.id}"]`);
      await this.remplacerPhoto(e, "verso", f, carte);
    }));
  },

  // Recto et verso d'un blister de la base, pour la visionneuse
  imagesBlister(e) {
    const qui = [e.numero && `n° ${e.numero}${e.serie ? ` / ${e.serie}` : ""}`, e.numerote === false && "non numérotée", e.remarque].filter(Boolean).join(" · ");
    return [{ src: URL.createObjectURL(e.photo), legende: `Recto${qui ? " · " + qui : ""}` },
            ...(e.verso ? [{ src: URL.createObjectURL(e.verso), legende: `Verso${qui ? " · " + qui : ""}` }] : [])];
  },

  // Modifier un blister déjà recensé (nom, précision, n°, série, note) : fiche ouverte à la place de sa ligne
  modifier(id) {
    const e = this.entrees.find(x => x.id === id), ligne = $("base-liste").querySelector(`[data-fiche="${id}"]`);
    if (!e || !ligne) return;
    const champ = (cle, titre, val, attrs = "") => `<label class="etiquette-champ">${titre}</label>
      <input class="champ" data-modif="${cle}" value="${echapper(val || "")}" autocomplete="off" ${attrs}>`;
    ligne.outerHTML = `<div class="carte" data-fiche="${id}">
      <p class="sous-titre">✏️ Modifier ce blister</p>
      ${champ("nom", "Nom imprimé", e.nom, 'autocapitalize="characters"')}${champ("precision", "Précision (personnage, couleur…)", e.precision, 'autocapitalize="characters"')}
      <div class="deux-champs"><div>${champ("numero", "N° de l'exemplaire", e.numero, 'inputmode="numeric"')}</div>
        <div>${champ("serie", "Série limitée à", e.serie, 'inputmode="numeric"')}</div></div>
      <label class="case-a-cocher"><input type="checkbox" data-modif="nonnum" ${e.numerote === false ? "checked" : ""}> Non numérotée</label>
      ${champ("remarque", "Note particulière", e.remarque, 'autocapitalize="characters"')}
      <div class="deux-champs"><div>${champ("prix", "Prix payé (€)", e.prixPaye ? String(e.prixPaye).replace(".", ",") : "", 'inputmode="decimal"')}</div>
        <div>${champ("dateachat", "Acheté le", dateChamp(e.dateAchat), 'type="date"')}</div></div>
      <p class="etiquette-champ">Changer la photo</p>
      <div class="recto-verso"><img class="photo-apercu" data-modif-img="recto" src="${URL.createObjectURL(e.photo)}" alt="Recto">
        ${e.verso ? `<img class="photo-apercu" data-modif-img="verso" src="${URL.createObjectURL(e.verso)}" alt="Verso">` : `<p class="photo-apercu aide" data-modif-img="verso">Pas de verso</p>`}</div>
      <div class="suggestions">
        <label class="petit">📷 Nouveau recto<input type="file" accept="image/*" capture="environment" data-remplacer="recto" hidden></label>
        <label class="petit">🖼️ Recto depuis les photos<input type="file" accept="image/*" data-remplacer="recto" hidden></label>
        <label class="petit">📷 Nouveau verso<input type="file" accept="image/*" capture="environment" data-remplacer="verso" hidden></label>
        <label class="petit">🖼️ Verso depuis les photos<input type="file" accept="image/*" data-remplacer="verso" hidden></label>
        <button class="petit" data-recadrer-rempl="recto" hidden>✂️ Recadrer le recto</button>
        <button class="petit" data-recadrer-rempl="verso" hidden>✂️ Recadrer le verso</button>
      </div>
      <button class="gros-bouton vert" data-modif-ok>✔ Enregistrer</button>
      <button class="bouton-lien" data-modif-annuler>Annuler</button></div>`;
    const carte = $("base-liste").querySelector(`[data-fiche="${id}"]`);
    carte.querySelector("[data-modif-annuler]").addEventListener("click", () => this._afficherListe());
    carte.querySelector("[data-modif-ok]").addEventListener("click", () => this._enregistrerModif(e, carte));
    const griser = () => {
      const non = carte.querySelector('[data-modif="nonnum"]').checked;
      for (const k of ["numero", "serie"]) {
        const c = carte.querySelector(`[data-modif="${k}"]`);
        c.disabled = non; c.previousElementSibling.classList.toggle("grise", non);
      }
    };
    carte.querySelectorAll("[data-remplacer]").forEach(c => c.addEventListener("change", async () => {
      const f = c.files[0];
      c.value = "";
      if (f) await this.remplacerPhoto(e, c.dataset.remplacer, f, carte);
    }));
    for (const cote of ["recto", "verso"]) { // photo remplacée ou ajoutée juste avant (Ma collection…) : encore recadrable
      const r = this._remplacements && this._remplacements[`${e.id}|${cote}`];
      if (r) { r.carte = carte; carte.querySelector(`[data-recadrer-rempl="${cote}"]`).hidden = false; }
    }
    carte.querySelectorAll("[data-recadrer-rempl]").forEach(b => b.addEventListener("click", () => {
      const r = this._remplacements && this._remplacements[`${e.id}|${b.dataset.recadrerRempl}`];
      if (r) this.recadrer(r.cote, r);
    }));
    carte.querySelector('[data-modif="nonnum"]').addEventListener("change", griser);
    griser();
    if (e.numerote !== false) carte.querySelector('[data-modif="numero"]').focus();
  },

  // Nouvelle photo du recto ou du verso d'un blister déjà recensé (vieille photo mal prise) : recadrée comme les autres,
  // enregistrée tout de suite ; proposée aussi pour les autres exemplaires de la même figurine qui ont la même photo
  async remplacerPhoto(e, cote, fichier, carte) {
    let blob, cadre;
    try { ({ blob, cadre } = await this._preparer(fichier, 0, cote)); } catch (err) { console.error(err); await demander("Photo illisible : " + err.message, "OK", "Fermer"); return; }
    const ancienne = cote === "verso" ? e.verso : e.photo;
    const taille = b => b ? b.size : -1;
    const autres = this.entrees.filter(x => x !== e && cleFigurine(x.nom, x.precision) === cleFigurine(e.nom, e.precision) &&
      taille(cote === "verso" ? x.verso : x.photo) === taille(ancienne) && ancienne);
    const cibles = [e];
    if (autres.length && await demander(`${autres.length} autre${autres.length > 1 ? "s" : ""} exemplaire${autres.length > 1 ? "s" : ""} de « ${nomComplet(e)} » ${autres.length > 1 ? "ont" : "a"} la même photo du ${cote}. La remplacer aussi ?`,
        "Oui, partout", "Seulement celui-ci")) cibles.push(...autres);
    // gardé pour « ✂️ Recadrer » : même recadrage à la main qu'à la prise de photo
    const r = { cote, fichier, sens: 0, cadre, cibles, carte };
    (this._remplacements = this._remplacements || {})[`${e.id}|${cote}`] = r;
    if (await this._appliquerRemplacement(r, blob))
      toast(`${cote === "verso" ? "Verso" : "Recto"} remplacé ✔${cibles.length > 1 ? ` (${cibles.length} exemplaires)` : ""} · « ✂️ Recadrer » pour ajuster`, 4500);
    const b = carte && carte.querySelector(`[data-recadrer-rempl="${cote}"]`);
    if (b) b.hidden = false;
  },

  // Nouvelle photo posée sur les exemplaires choisis, enregistrée ; texte du verso relu en arrière-plan
  async _appliquerRemplacement(r, blob) {
    const { cote, cibles, carte, fichier } = r;
    for (const x of cibles) {
      if (cote === "verso") { x.verso = blob; x.versoTexte = ""; x.versoEntier = !r.cadre; } else { x.photo = blob; x.entiere = !r.cadre; }
      x.exporte = false;
      if (x.commune) x.communeMaj = Date.now(); // déjà dans la base commune : la photo refaite y remplacera l'ancienne
    }
    if (!(await Memoire.ecrire(this.entrees, "base"))) return false;
    if (typeof BaseCommune !== "undefined") setTimeout(() => BaseCommune.envoyerEnFond(this), 3000); // après un éventuel « ✂️ Recadrer »
    if (typeof Collection !== "undefined") Collection._chargerMesBlisters().catch(() => {}); // photos de Ma collection
    const img = carte && carte.querySelector(`[data-modif-img="${cote}"]`);
    if (img) img.outerHTML = `<img class="photo-apercu" data-modif-img="${cote}" src="${URL.createObjectURL(blob)}" alt="${cote}">`;
    if (cote === "verso" && typeof Paddle !== "undefined") {
      (async () => {
        let l = await Paddle.lignes(await createImageBitmap(blob));
        if (l.length < 3) l = await Paddle.lignes(await createImageBitmap(await this._reduire(fichier, 0, null))); // recadrage trop serré
        return l;
      })().then(async l => {
        const t = texteVerso(l.map(x => x.texte).join("\n"));
        for (const x of cibles) if (x.verso === blob) x.versoTexte = t;
        await Memoire.ecrire(this.entrees, "base");
      }).catch(err => console.warn(err));
    }
    return true;
  },

  async _enregistrerModif(e, carte) {
    const v = k => carte.querySelector(`[data-modif="${k}"]`).value.trim();
    const nonNum = carte.querySelector('[data-modif="nonnum"]').checked;
    const nouveau = { nom: v("nom").toUpperCase(), precision: v("precision"), numero: nonNum ? "" : v("numero"),
                      serie: nonNum ? "" : v("serie").replace(/\D/g, ""), remarque: v("remarque").toUpperCase(), numerote: !nonNum,
                      prixPaye: lirePrixSaisi(v("prix")), dateAchat: dateLue(v("dateachat")) };
    if (!nouveau.nom) { await demander("Le nom ne peut pas être vide.", "OK", "Fermer"); return; }
    const cle = cleFigurine(nouveau.nom, nouveau.precision);
    const doublon = nouveau.numero && this.entrees.find(x => x !== e && x.numero === nouveau.numero && cleFigurine(x.nom, x.precision) === cle);
    if (doublon) { await demander(`Le n° ${nouveau.numero} est déjà dans votre base pour « ${nomComplet(nouveau)} » : corrigez le numéro.`, "OK", "Fermer"); return; }
    const ancien = { numero: e.numero, serie: e.serie, code: e.code, nom: e.nom };
    if (normaliser(nouveau.nom) !== normaliser(e.nom)) e.code = ""; // autre figurine : le code reconnu ne vaut plus
    Object.assign(e, nouveau, { exporte: false }); // à renvoyer corrigé
    await Memoire.ecrire(this.entrees, "base");
    let compteExcel = "";
    if (ancien.numero !== e.numero && typeof corrigerNumeroCustoms === "function")
      compteExcel = await corrigerNumeroCustoms({ code: ancien.code, nom: ancien.nom, ancien: ancien.numero, serie: ancien.serie, nouveau: e.numero, nouvelleSerie: e.serie });
    toast(`« ${nomComplet(e)} » modifié ✔${compteExcel ? " · " + compteExcel : ""}`, 5000);
    this._afficherListe();
  },

  // Liste filtrée sur une figurine précise : texte affiché dans le filtre, blisters retenus par trouve(e)
  filtrerSur(texte, trouve) {
    if (!$("base-filtre")) return;
    $("base-filtre").value = texte;
    this.filtreExact = { texte: normaliser(texte.trim()), trouve };
  },

  // Figurine du panneau d'identification : liste filtrée sur elle, pour corriger un n°
  voirDansLaListe() {
    if (!$("base-filtre")) return;
    const nom = $("base-nom").value.trim(), precision = $("base-precision") ? $("base-precision").value.trim() : "";
    this.filtrerSur([nom, precision].filter(Boolean).join(" "), e => cleFigurine(e.nom, e.precision) === cleFigurine(nom, precision));
    this.vue = "photos";
    this._afficherListe();
    $("base-filtre").scrollIntoView({ block: "start" });
  },

  // Exemplaires recensés par figurine, comparés au nombre acheté (onglet « Customs achetées » du fichier Excel)
  async _afficherCompte() {
    const groupes = new Map();
    for (const e of this.entrees.filter(e => e.possede !== false)) {
      const k = cleFigurine(e.nom, e.precision);
      const g = groupes.get(k) || { nom: nomComplet(e), numeros: [], notes: [], n: 0 };
      g.n++; if (e.numero) g.numeros.push(e.numero); if (e.remarque) g.notes.push(e.remarque); groupes.set(k, g);
    }
    let achats = [];
    try { if (etat.classeur) achats = (await lireCustomsAchetees(etat.classeur)).filter(a => !/^Custom JB \(lot/.test(a.nom)); } catch (err) { console.warn(err); }
    const mots = t => motsCustom(t);
    const achete = nom => {
      const m = mots(nom);
      return m.size ? achats.filter(a => { const x = mots(a.nom); return x.size && [...m].every(w => x.has(w)) && m.size / x.size >= 0.6; }).length : 0;
    };
    const liste = [...groupes.values()].sort((a, b) => b.n - a.n || a.nom.localeCompare(b.nom));
    $("base-liste").innerHTML = liste.length ? `<p class="aide">« Acheté » : achats nommés de votre fichier Excel. Les achats en lot pas encore
      nommés n'y sont pas : un blister compté sans achat correspondant vient peut-être d'un lot.</p>` + liste.map(g => {
        const a = achete(g.nom);
        const etatTxt = !a ? "" : a === g.n ? `<span class="recense-ok">= acheté ${a}</span>` : `<span class="recense-ecart">acheté ${a}</span>`;
        return `<div class="ligne-valeur"><span>${echapper(g.nom)}${g.numeros.length ? ` <span class="score">n° ${echapper(g.numeros.join(", "))}</span>` : ""}${g.notes.length ? ` <span class="badge">${echapper(g.notes.join(" · "))}</span>` : ""}</span>
          <span><b>×${g.n}</b> ${etatTxt}</span></div>`;
      }).join("") : "";
  },

  // Blisters identifiés sur l'album photo partagé (album_photos/recensement.tsv du dépôt privé, lu avec le jeton GitHub) :
  // ajoutés au recensement avec leur photo, sans ceux déjà recensés (même nom et même n°, ou même nom sans n°)
  async importerAlbum() {
    try {
      Valeur.jeton = Valeur.jeton || await Memoire.lire("jeton-github");
      if (!Valeur.jeton) { await demander("Enregistrez d'abord votre jeton GitHub dans l'écran Valeur.", "OK", "Fermer"); return; }
      const rep = await Valeur._api("/contents/album_photos/recensement.tsv", { headers: { Accept: "application/vnd.github.raw" } });
      if (!rep.ok) { await demander("La liste des blisters de l'album n'est pas dans votre dépôt privé.", "OK", "Fermer"); return; }
      const album = (await rep.text()).split("\n").slice(1).filter(Boolean).map(l => {
        const [nom, numero, serie, code, photo] = l.split("\t");
        return { nom: nom.toUpperCase(), numero, serie, code, photo };
      });
      const deja = e => this.entrees.some(x => normaliser(x.nom) === normaliser(e.nom) && (e.numero ? x.numero === e.numero : true));
      const nouveaux = album.filter(e => !deja(e));
      if (!nouveaux.length) { await demander("Tous les blisters de votre album sont déjà dans la base de blisters.", "OK", "Fermer"); return; }
      if (!(await demander(`Ajouter à la base de blisters ${nouveaux.length} blister(s) identifiés sur vos photos (${nouveaux.filter(e => e.numero).length} avec leur n°) ?\n\n` +
          "Ils seront marqués « d'après l'album photo » : vérifiez-les en photographiant vos blisters (un blister vendu ou donné depuis est à retirer).",
          "Ajouter", "Annuler"))) return;
      let i = 0;
      for (const e of nouveaux) {
        $("base-etat").textContent = `Reprise de l'album… (${++i} sur ${nouveaux.length})`;
        let photo = null;
        try {
          const r = await Valeur._api(`/contents/album_photos/${e.photo}`, { headers: { Accept: "application/vnd.github.raw" } });
          if (r.ok) photo = await r.blob();
        } catch (err) { console.warn(err); }
        if (!photo) continue;
        this.entrees.push({ id: `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, nom: e.nom, numero: e.numero || "",
          numerote: true, serie: e.serie || "", remarque: "", origine: "album", code: e.code || "", date: new Date().toISOString(),
          photo, verso: null, exporte: true });
      }
      await Memoire.ecrire(this.entrees, "base");
      $("base-etat").textContent = "";
      toast(`${i} blister(s) de l'album ajoutés à votre base ✔`, 5000);
      this._afficherListe();
    } catch (err) { console.error(err); await demander("La reprise de l'album a échoué : " + err.message, "OK", "Fermer"); }
  },

  // .zip : base.tsv (id, nom, série, remarque, code reconnu, date, photo) + photos/<id>.jpg
  // transfert (Mathias, 06/11/2026) : passage de la mini-appli à l'appli complète, sur le même téléphone. Le fichier
  // garde alors aussi le prix payé, la date d'achat et les photos laissées entières ; il n'est pas compté comme envoyé.
  // Sans transfert (fichier envoyé à Mathias) : jamais de prix ni de date d'achat.
  async exporter(transfert = false) {
    if (!this.entrees.length) return;
    const zip = new JSZip();
    const lignes = ["id\tnom\tnumerote\tnumero\tserie\tremarque\tcode\tdate\tphoto\tverso\tprecision\tpossede\ttexte_verso" +
                    (transfert ? "\tprix_paye\tdate_achat\tentiere\tverso_entier" : "")];
    for (const e of this.entrees) {
      zip.file(`photos/${e.id}.jpg`, e.photo);
      if (e.verso) zip.file(`photos/${e.id}_verso.jpg`, e.verso);
      lignes.push([e.id, e.nom, e.numerote === false ? "non" : "oui", e.numero, e.serie, e.remarque, e.code, e.date, `photos/${e.id}.jpg`, e.verso ? `photos/${e.id}_verso.jpg` : "", e.precision, e.possede === false ? "non" : "oui",
                  String(e.versoTexte || "").split("\n").join(" / "),
                  ...(transfert ? [e.prixPaye > 0 ? e.prixPaye : "", e.dateAchat, e.entiere ? "oui" : "", e.versoEntier ? "oui" : ""] : [])]
                  .map(v => String(v || "").replace(/[\t\n]/g, " ")).join("\t"));
    }
    zip.file("base.tsv", lignes.join("\n") + "\n");
    if (transfert) zip.file("transfert.txt", "Transfert de la mini-appli Blisters JB vers l'appli complète Briquothèque\n");
    const contenu = await zip.generateAsync({ type: "blob" });
    const nom = `${transfert ? "transfert_vers_appli_complete" : "blisters_JB"}_${horodatage()}.zip`;
    const fichier = new File([contenu], nom, { type: "application/zip" });
    // iPhone (et Android) : menu « Partager » (Messages, WhatsApp, Mail, AirDrop, Fichiers…) ; sinon téléchargement
    let envoye = false;
    if (transfert) {
      if (navigator.canShare && navigator.canShare({ files: [fichier] })) {
        if (!(await demander(`Fichier de transfert prêt : ${this.entrees.length} blister${this.entrees.length > 1 ? "s" : ""}, avec leurs photos, numéros, prix et dates.\n\n` +
            "Touchez « Enregistrer », puis « Enregistrer dans Fichiers » : vous le choisirez ensuite dans l'appli complète.", "💾 Enregistrer", "Annuler"))) return;
        try { await navigator.share({ files: [fichier], title: "Transfert Blisters JB" }); }
        catch (err) { if (err.name !== "AbortError") { console.error(err); this._telecharger(fichier, true); } return; }
      } else this._telecharger(fichier, true);
      toast("Fichier de transfert enregistré ✔ Vos blisters restent aussi ici.", 5000);
      return; // pas un envoi : les blisters ne sont pas marqués comme envoyés
    }
    if (navigator.canShare && navigator.canShare({ files: [fichier] })) {
      if (await demander(`Fichier prêt : ${this.entrees.length} blister${this.entrees.length > 1 ? "s" : ""}.\n\nTouchez « Envoyer » puis choisissez Messages, ` +
          "WhatsApp, Mail… (ou « Enregistrer dans Fichiers »).", "📤 Envoyer", "Annuler")) {
        try {
          await navigator.share({ files: [fichier], title: "Blisters JB", text: `${this.entrees.length} blisters JB pour la base commune` });
          envoye = true;
        } catch (err) {
          if (err.name !== "AbortError") { console.error(err); envoye = this._telecharger(fichier); }
        }
      }
    } else envoye = this._telecharger(fichier);
    if (!envoye) return;
    for (const e of this.entrees) e.exporte = true;
    await Memoire.ecrire(this.entrees, "base");
    this._afficherListe();
    toast(`${this.entrees.length} blister${this.entrees.length > 1 ? "s envoyés" : " envoyé"} ✔ Merci !`, 5000);
  },

  _telecharger(fichier, transfert = false) {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(fichier);
    a.download = fichier.name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 60000);
    if (transfert) { demander(`Fichier « ${fichier.name} » enregistré dans Téléchargements : choisissez-le ensuite dans l'appli complète.`, "OK", "Fermer"); return true; }
    demander(`Fichier « ${fichier.name} » enregistré dans Téléchargements.\n\n` +
      "Envoyez-le moi (ou mettez-le dans Google Drive) pour que je l'ajoute à la base de l'appli.", "OK", "Fermer");
    return true;
  },

  // Recadre sur le blister les photos déjà recensées (recto et verso), une seule fois par blister. Une photo où le
  // blister n'est pas trouvé avec assez de certitude reste entière (« ✂️ » n'existe que pendant la saisie).
  async recadrerTout() {
    const liste = this.entrees.filter(e => !e.recadre);
    if (!liste.length) return;
    if (!(await demander(`Recadrer sur le blister les photos de ${liste.length} blister${liste.length > 1 ? "s" : ""} déjà dans votre base ?\n\n` +
        "Les photos où le blister n'est pas trouvé avec certitude restent entières. Le recadrage ne peut pas être annulé.", "✂️ Recadrer", "Annuler"))) return;
    let recto = 0, verso = 0, i = 0;
    const couper = async blob => {
      const cadre = this._cadreAuto(await createImageBitmap(blob));
      return cadre ? this._reduire(blob, 0, cadre) : null;
    };
    for (const e of liste) {
      $("base-etat").textContent = `Recadrage des photos… (${++i} sur ${liste.length})`;
      try {
        const r = e.photo && await couper(e.photo);
        if (r) { e.photo = r; delete e.empreinte; recto++; }
        const v = e.verso && await couper(e.verso);
        if (v) { e.verso = v; verso++; }
      } catch (err) { console.warn(err); }
      e.recadre = true;
      if (i % 20 === 0) await Memoire.ecrire(this.entrees, "base");
    }
    await Memoire.ecrire(this.entrees, "base");
    $("base-etat").textContent = "";
    this._afficherListe();
    await demander(`Recadrage terminé : ${recto} recto${recto > 1 ? "s" : ""} et ${verso} verso${verso > 1 ? "s" : ""} recadrés.\n\n` +
      `Les autres photos sont restées entières (blister déjà bien cadré, ou pas trouvé avec certitude).`, "OK", "Fermer");
  },

  async vider() {
    const n = this.entrees.filter(e => e.exporte).length;
    if (!n || !(await demander(`Effacer du téléphone les ${n} blisters déjà exportés ? (le fichier exporté les garde)`))) return;
    this.entrees = this.entrees.filter(e => !e.exporte);
    await Memoire.ecrire(this.entrees, "base");
    this._afficherListe();
  },
};

if ($("base-non-numerote")) $("base-non-numerote").addEventListener("change", () => { Base._numerote(); Base._grillePrix(); Base._grillePhotos(); });
if ($("base-nombre")) $("base-nombre").addEventListener("input", () => Base._grilleNumeros());
if ($("base-nom")) $("base-nom").addEventListener("input", () => Base._deja());
if ($("base-precision")) $("base-precision").addEventListener("input", () => Base._deja());
if ($("base-filtre")) { let m; $("base-filtre").addEventListener("input", () => { Base.filtreExact = null; clearTimeout(m); m = setTimeout(() => { Base.vue = "photos"; Base._afficherListe(); }, 250); }); }
if ($("base-numeros")) $("base-numeros").addEventListener("input", () => { Base._etatNumeros(); Base._grillePrix(); Base._grillePhotos(); });
if ($("base-photos-numeros")) $("base-photos-numeros").addEventListener("change", e => {
  const i = e.target.dataset && e.target.dataset.photoExemplaire, f = e.target.files && e.target.files[0];
  e.target.value = "";
  if (i && f) Base._photoExemplaire(+i, f);
});
if ($("base-prix")) $("base-prix").addEventListener("input", () => Base._grillePrix());
if ($("base-prix-total")) $("base-prix-total").addEventListener("input", () => Base._majPrixMoyen());
if ($("base-prix-numeros")) $("base-prix-numeros").addEventListener("input", () => Base._majPrixMoyen());
if ($("base-notes")) $("base-notes").addEventListener("click", e => {
  const b = e.target.closest("[data-note]");
  if (!b) return;
  const champ = $("base-remarque"), n = b.dataset.note;
  if (!champ.value.includes(n)) champ.value = champ.value.trim() ? `${champ.value.trim()}, ${n}` : n;
});

for (const id of ["input-base-verso", "input-base-verso2", "input-base-verso-galerie"])
  if ($(id)) $(id).addEventListener("change", e => {
    const f = e.target.files[0];
    e.target.value = "";
    if (f) Base.prendreVerso(f);
  });

for (const id of ["input-base-autre", "input-base-autre-galerie"]) if ($(id)) $(id).addEventListener("change", e => {
  const f = e.target.files[0];
  e.target.value = "";
  if (f) Base.autreExemplaire(f);
});

if ($("input-base-reprendre")) $("input-base-reprendre").addEventListener("change", e => {
  const f = e.target.files[0];
  e.target.value = "";
  if (f) Base.reprendre(f);
});

if ($("input-base-scans")) $("input-base-scans").addEventListener("change", e => {
  const f = [...e.target.files];
  e.target.value = "";
  Base.importerSerie(f);
});

for (const id of ["input-base", "input-base-galerie"]) // appareil photo, ou photo déjà prise (galerie, ou PDF scanné)
  if ($(id)) $(id).addEventListener("change", async e => {
    const f = e.target.files[0];
    e.target.value = "";
    if (!f) return;
    if (f.type === "application/pdf" || /\.pdf$/i.test(f.name)) return Base.importerSerie([f]); // pages = série
    Base.lirePhoto(f);
  });

document.addEventListener("click", e => {
  const b = e.target.closest("[data-action]");
  if (!b) return;
  const action = b.dataset.action;
  if (action === "base") Base.ouvrir();
  else if (action === "base-ajouter") Base.ajouter();
  else if (action === "base-ajouter-commune") Base.ajouterCommune();
  else if (action === "base-commune-envoyer") BaseCommune.envoyerTout(Base);
  else if (action === "base-exporter") Base.exporter();
  else if (action === "base-transfert") Base.exporter(true);
  else if (action === "base-vider") Base.vider();
  else if (action === "base-autre") Base.autreExemplaire();
  else if (action === "base-passer-verso") Base.passerVerso();
  else if (action === "base-recadrer-recto") Base.recadrer("recto");
  else if (action === "base-recadrer-tout") Base.recadrerTout();
  else if (action === "base-a-refaire") Base.voirARefaire();
  else if (action === "base-voir-liste") Base.voirDansLaListe();
  else if (action === "base-recadrer-verso") Base.recadrer("verso");
  else if (action === "base-recadrage-ok") Base.finRecadrage("ok");
  else if (action === "base-recadrage-entiere") Base.finRecadrage("entiere");
  else if (action === "base-recadrage-annuler") Base.finRecadrage("annuler");
  else if (action === "base-oublier-cadre") Base.oublierCadreMemo();
  else if (action === "base-serie-passer") { if (Base.serie) { Base.serie.i++; Base._serieSuivant(); } }
  else if (action === "base-serie-arreter") Base.arreterSerie();
  else if (action === "base-importer-album") Base.importerAlbum();
  else if (action === "base-vue-photos") { Base.vue = "photos"; Base._afficherListe(); }
  else if (action === "base-vue-compte") { Base.vue = "compte"; Base._afficherListe(); }
});

Base._installerRecadrage();

// Appui long sur une photo : pas de menu du navigateur (copier, télécharger, partager l'image)
document.addEventListener("contextmenu", e => { if (e.target.closest && e.target.closest("img, .recadrage-zone")) e.preventDefault(); });

// Champs « nombre » (exemplaires, séries, quantité) : 1 affiché par défaut ; au toucher, le champ se vide (le 1 reste
// visible en grisé) pour taper directement le bon nombre ; laissé vide, il reprend sa valeur d'avant.
document.addEventListener("focusin", e => {
  const c = e.target;
  if (!(c.matches && c.matches('input[type="number"]'))) return;
  c.dataset.avant = c.value;
  c.placeholder = c.value;
  c.value = "";
});
document.addEventListener("focusout", e => {
  const c = e.target;
  if (!(c.matches && c.matches('input[type="number"]')) || c.value.trim() !== "") return;
  c.value = c.dataset.avant || c.min || "";
});

// Visionneuse : une fiche plein écran avec plusieurs photos en grand (recto, verso, photos de collectionneur…).
// images : [{ src (adresse, ou promesse d'adresse ; vide = photo retirée), legende }]
const Visionneuse = {
  ouvrir(titre, images, lien, lienTexte, actions = []) {
    let d = $("visionneuse");
    if (!d) {
      d = document.createElement("dialog");
      d.id = "visionneuse";
      d.className = "visionneuse";
      document.body.appendChild(d);
      d.addEventListener("click", ev => { if (ev.target.closest("[data-fermer]") || ev.target === d) d.close(); });
    }
    d.innerHTML = `<div class="visionneuse-tete"><b>${echapper(titre)}</b><button class="petit" data-fermer>✕ Fermer</button></div>
      <div class="visionneuse-images${images.length > 1 ? " deux" : ""}">${images.length ? images.map((im, i) => `<figure><img data-vi="${i}" alt="">
        <figcaption>${echapper(im.legende || "")}</figcaption></figure>`).join("") : `<p class="aide">Pas de photo.</p>`}</div>
      ${actions.length ? `<div class="visionneuse-actions">${actions.map((a, i) => `<button class="${i ? "bouton bleu" : "gros-bouton vert"}" data-vaction="${i}">${echapper(a.texte)}</button>`).join("")}</div>` : ""}
      ${lien ? `<a class="bouton bleu" href="${echapper(lien)}" target="_blank" rel="noopener">🔗 ${echapper(lienTexte || "Voir la page")}</a>` : ""}`;
    d.querySelectorAll("[data-vaction]").forEach(b => b.addEventListener("click", () => { d.close(); actions[+b.dataset.vaction].faire(); }));
    // deux photos côte à côte : une photo touchée passe en pleine largeur (touchée à nouveau : revient)
    d.querySelectorAll(".visionneuse-images.deux img").forEach(im => im.addEventListener("click", () => im.closest("figure").classList.toggle("grande")));
    images.forEach(async (im, i) => {
      const el = d.querySelector(`img[data-vi="${i}"]`);
      let src = "";
      try { src = await im.src; } catch (err) { console.warn(err); }
      if (!el) return;
      if (src) el.src = src; else el.closest("figure").remove();
    });
    if (!d.open) {
      d.showModal();
      // Sans la gestion du retour de l'appli principale (mini-appli) : le retour ferme les photos au lieu de quitter
      if (typeof armerRetour === "undefined") {
        history.pushState({ visionneuse: true }, "");
        const surRetour = () => { window.removeEventListener("popstate", surRetour); d.close(); };
        window.addEventListener("popstate", surRetour);
        d.addEventListener("close", () => { window.removeEventListener("popstate", surRetour);
          if (history.state && history.state.visionneuse) history.back(); }, { once: true });
      }
    }
    d.scrollTop = 0;
  },
  fermer() { const d = $("visionneuse"); if (d && d.open) { d.close(); return true; } return false; },
};

#!/usr/bin/env node
// Empreintes des blisters du catalogue JB -> data/jb_empreintes.tsv (code, empreinte en base64).
// Télécharge chaque photo de data/jb.tsv, et de data/jb_brickshell.tsv pour les figurines dont le
// numéro d'article JB est connu (mêmes photos que le site JB) ; pas les photos eBay (essai du 29/09 :
// elles faussaient la comparaison). Une photo toutes les 0,5 s ; empreinte calculée avec le
// même code que l'appli (js/empreinte.js, dans un navigateur sans écran) ; les photos ne sont pas gardées.
//
// Les empreintes déjà calculées sont gardées : seules les figurines sans empreinte sont lues. Avec --tout, tout est
// recalculé (l'ancienne empreinte reste si la photo n'est plus accessible).
//
// Utilisation : node outils/empreintes_jb.js [--tout]   (Playwright et curl nécessaires)
// Si playwright n'est pas trouvé : NODE_PATH=$(npm root -g) node outils/empreintes_jb.js

const fs = require("fs"), path = require("path"), { execFileSync } = require("child_process");
const { chromium } = require("playwright");

const racine = path.join(__dirname, "..");
const lireTsv = fichier => fs.existsSync(path.join(racine, fichier))
  ? fs.readFileSync(path.join(racine, fichier), "utf8").split("\n").filter(l => l.startsWith("JB-")) : [];
// (data/jb_archive.tsv : figurines retirées retrouvées dans les archives, mêmes photos que le site JB)
const lignes = [...lireTsv("data/jb.tsv"), ...lireTsv("data/jb_brickshell.tsv"), ...lireTsv("data/jb_archive.tsv")];
const SORTIE = path.join(racine, "data/jb_empreintes.tsv");
const tout = process.argv.includes("--tout");
const attendre = ms => new Promise(r => setTimeout(r, ms));
// (anciennes adresses cdn03.plentymarkets.com : mêmes photos sur cdn03.plentyone.com, l'adresse actuelle du site JB ;
// une photo pas encore demandée est préparée au premier appel : deuxième et troisième essais)
async function telecharger(image) {
  const url = image.replace("//cdn03.plentymarkets.com/", "//cdn03.plentyone.com/");
  for (let essai = 1; ; essai++) {
    try {
      return execFileSync("curl", ["-sfL", "--retry", "2", "--max-time", "30", "-A", "Mozilla/5.0 (catalogue personnel de collectionneur)", url]);
    } catch (e) { if (essai === 3) throw e; await attendre(2000); }
  }
}

(async () => {
  const navigateur = await chromium.launch();
  const page = await navigateur.newPage();
  await page.setContent("<!doctype html><html><body></body></html>");
  await page.addScriptTag({ path: path.join(racine, "js/empreinte.js") });
  const empreintes = new Map(lireTsv("data/jb_empreintes.tsv").map(l => l.split("\t")));
  const vus = new Set();
  let erreurs = 0, calculees = 0;
  for (const ligne of lignes) {
    const [code, , , , image] = ligne.split("\t");
    if (!image || vus.has(code) || (!tout && empreintes.has(code))) continue;
    vus.add(code);
    let octets;
    try {
      octets = await telecharger(image);
    } catch (e) { erreurs++; console.error("photo inaccessible :", code); continue; }
    const type = /\.png$/i.test(image) ? "image/png" : "image/jpeg";
    const texte = await page.evaluate(async url => {
      const img = new Image();
      img.src = url;
      await img.decode();
      return empreinteEnTexte(empreinteImage(img, true));
    }, `data:${type};base64,${octets.toString("base64")}`).catch(() => null);
    if (texte) { empreintes.set(code, texte); calculees++; } else { erreurs++; console.error("photo illisible :", code); }
    await attendre(500);
  }
  await navigateur.close();
  fs.writeFileSync(SORTIE, ["code\tempreinte", ...[...empreintes].map(l => l.join("\t"))].join("\n") + "\n");
  console.error(`${empreintes.size} empreintes, dont ${calculees} calculées (${erreurs} photos manquantes) -> data/jb_empreintes.tsv`);
})();

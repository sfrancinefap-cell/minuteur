// Finitions : hors ligne, mises à jour, icônes, contraste des couleurs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { VERSION } from '../js/version.js';

const racine = new URL('../', import.meta.url);
const lire = (chemin) => readFileSync(new URL(chemin, racine), 'utf8');
const sw = lire('sw.js');
const fichiersSw = [...sw.matchAll(/^\s+'([^']+)',$/gm)].map((m) => m[1]);

test('la version du service worker est celle de l\'app (sinon la mise à jour n\'arrive pas)', () => {
  assert.equal(sw.match(/const VERSION = '([^']+)'/)[1], VERSION);
});

test('hors ligne : tous les fichiers de l\'app sont gardés, et ils existent', () => {
  const attendus = ['./', 'index.html', 'style.css', 'manifest.webmanifest',
    ...readdirSync(new URL('js/', racine)).map((f) => 'js/' + f),
    ...readdirSync(new URL('icones/', racine)).map((f) => 'icones/' + f)];
  for (const f of attendus) assert.ok(fichiersSw.includes(f), `${f} manque dans sw.js`);
  for (const f of fichiersSw) if (f !== './') assert.ok(existsSync(new URL(f, racine)), `${f} n'existe pas`);
});

test('icônes : déclarées dans le manifeste et la page, fichiers présents', () => {
  const manifeste = JSON.parse(lire('manifest.webmanifest'));
  assert.deepEqual(manifeste.icons.map((i) => i.sizes), ['192x192', '512x512', 'any']);
  for (const i of manifeste.icons) assert.ok(existsSync(new URL(i.src, racine)));
  assert.match(lire('index.html'), /<link rel="apple-touch-icon" href="icones\/icone-180.png">/);
});

// Contraste selon la norme WCAG (4,5 = minimum courant ; 7 = renforcé).
function luminance(hex) {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function contraste(a, b) {
  const [l1, l2] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (l1 + 0.05) / (l2 + 0.05);
}
const couleurs = Object.fromEntries([...lire('style.css').matchAll(/--([a-z]+): (#[0-9a-f]{6});/g)].map((m) => [m[1], m[2]]));

test('contraste : texte noir sur chaque couleur de phase (≥ 5,5)', () => {
  for (const phase of ['jaune', 'rouge', 'bleu', 'violet', 'vert']) {
    const c = contraste('#000000', couleurs[phase]);
    assert.ok(c >= 5.5, `${phase} : ${c.toFixed(1)}`);
  }
});

test('contraste : textes des pages (≥ 4,5, texte principal ≥ 7)', () => {
  assert.ok(contraste(couleurs.texte, couleurs.fond) >= 7);
  assert.ok(contraste(couleurs.gris, couleurs.fond) >= 7);
  assert.ok(contraste(couleurs.gris, couleurs.carte) >= 7);
  for (const c of ['rouge', 'vert', 'jaune', 'orange']) {
    assert.ok(contraste(couleurs[c], couleurs.fond) >= 4.5, c);
    assert.ok(contraste(couleurs[c], couleurs.carte) >= 4.5, c);
  }
});

// Le halo de la séance : la couleur de la phase à 24 % sur le fond (color-mix dans style.css).
function melange(couleur, fond, part) {
  const canal = (hex, i) => parseInt(hex.slice(i, i + 2), 16);
  return '#' + [1, 3, 5].map((i) => Math.round(canal(couleur, i) * part + canal(fond, i) * (1 - part)).toString(16).padStart(2, '0')).join('');
}

test('contraste : séance (chiffres blancs ≥ 7, libellé coloré ≥ 3 car en grand) sur le halo de chaque phase', () => {
  assert.match(lire('style.css'), /color-mix\(in srgb, var\(--phase\) 24%, transparent\)/);
  for (const phase of ['jaune', 'rouge', 'bleu', 'violet', 'vert']) {
    const halo = melange(couleurs[phase], couleurs.sombre, 0.24); // pire cas : fond le plus clair, centre du halo
    assert.ok(contraste(couleurs.texte, halo) >= 7, `${phase} : chiffres ${contraste(couleurs.texte, halo).toFixed(1)}`);
    assert.ok(contraste(couleurs[phase], halo) >= 3, `${phase} : libellé ${contraste(couleurs[phase], halo).toFixed(1)}`);
  }
  assert.ok(contraste(couleurs.texte, couleurs.pastille) >= 7); // texte des boutons
  assert.ok(contraste(couleurs.fond, couleurs.texte) >= 7); // icône du grand bouton pause
});

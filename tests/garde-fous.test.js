// Garde-fous : vérifie dans le code les exigences « son » et « confidentialité ».
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { cleExercice } from '../js/moteur.js';
import { MODELES } from '../js/modeles.js';

const racine = new URL('../', import.meta.url);
const lire = (chemin) => readFileSync(new URL(chemin, racine), 'utf8');
const fichiersApp = ['index.html', 'sw.js', ...readdirSync(new URL('js/', racine)).map((f) => 'js/' + f)];

test('aucune synthèse vocale, aucun lecteur <audio>, jamais le mode qui met la musique en pause', () => {
  const interdits = [/speechSynthesis/, /SpeechSynthesisUtterance/, /<audio/i, /new Audio\s*\(/, /['"]playback['"]/, /['"]play-and-record['"]/];
  for (const fichier of fichiersApp) {
    const code = lire(fichier);
    for (const motif of interdits) assert.doesNotMatch(code, motif, `${motif} trouvé dans ${fichier}`);
  }
});

test('le mode de session audio est ambient ou transient', () => {
  const code = lire('js/audio.js');
  assert.match(code, /let modeSession = 'ambient'/);
  assert.match(code, /navigator\.audioSession\.type = modeSession/);
});

test('aucune adresse externe dans l\'app (pas de statistiques ni de ressource en ligne)', () => {
  for (const fichier of fichiersApp) {
    assert.doesNotMatch(lire(fichier), /https?:\/\//, `adresse externe dans ${fichier}`);
  }
  assert.match(lire('index.html'), /Content-Security-Policy" content="default-src 'self'/);
});

test('les clés du script de voix correspondent aux noms d\'exercices', () => {
  const lignes = lire('outils/voix-mac.sh').split('\n').filter((l) => /^ex-[a-z0-9-]+\|/.test(l));
  assert.ok(lignes.length >= 30);
  const cles = new Set();
  for (const ligne of lignes) {
    const [cle, texte] = ligne.split('|');
    assert.equal(cleExercice(texte), cle, ligne);
    cles.add(cle);
  }
  // Tous les exercices des modèles ont une voix.
  for (const m of MODELES) for (const ex of m.exercices) assert.ok(cles.has(cleExercice(ex.nom)), ex.nom);
});

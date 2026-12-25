// Tests automatiques du moteur de temps. Lancer avec : node --test (depuis le dossier du projet)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  construirePhases, dureeTotale, etatA, secondesAffichees, formatMinutes,
  cibleSuivante, ciblePrecedente, Chrono, evenementsSonores, indiceEvenement,
  voixJouables, cleExercice, TRAVAIL, REPOS, REPOS_TOURS, PREPARATION,
} from '../js/moteur.js';
import { MODELES } from '../js/modeles.js';

const modele = (id) => MODELES.find((m) => m.id === id);
const TABATA = modele('tabata');
const HIIT = modele('hiit-30-30');
const CIRCUIT = modele('circuit-6');

// Horloge factice : le test décide de « l'heure actuelle ».
function horlogeFactice(depart = 1_000_000) {
  const h = { maintenant: depart };
  h.lire = () => h.maintenant;
  h.avancer = (ms) => { h.maintenant += ms; };
  return h;
}

// Générateur pseudo-aléatoire reproductible.
function aleatoire(graine) {
  let x = graine;
  return () => {
    x = (x * 1103515245 + 12345) % 2147483648;
    return x / 2147483648;
  };
}

test('durées totales des 3 modèles', () => {
  assert.equal(dureeTotale(construirePhases(TABATA)), 240_000); // 10 + 8×20 + 7×10
  assert.equal(dureeTotale(construirePhases(HIIT)), 580_000); // 10 + 10×30 + 9×30
  assert.equal(dureeTotale(construirePhases(CIRCUIT)), 1_150_000); // 10 + 18×40 + 15×20 + 2×60
});

test('Tabata : enchaînement des phases, pas de repos après le dernier effort', () => {
  const phases = construirePhases(TABATA);
  assert.equal(phases.length, 16);
  assert.equal(phases[0].type, PREPARATION);
  assert.equal(phases.filter((p) => p.type === TRAVAIL).length, 8);
  assert.equal(phases.filter((p) => p.type === REPOS).length, 7);
  assert.equal(phases.at(-1).type, TRAVAIL);
  assert.equal(phases.at(-1).tour, 8);
  // Les phases se suivent sans trou ni chevauchement.
  for (let i = 1; i < phases.length; i++) assert.equal(phases[i].debut, phases[i - 1].fin);
});

test('Circuit : le repos entre tours (60 s) remplace le repos du dernier exercice', () => {
  const phases = construirePhases(CIRCUIT);
  const entreTours = phases.filter((p) => p.type === REPOS_TOURS);
  assert.equal(entreTours.length, 2);
  assert.deepEqual(entreTours.map((p) => p.duree), [60_000, 60_000]);
  assert.deepEqual(entreTours.map((p) => p.debut), [350_000, 750_000]);
  assert.equal(phases[11].nom, 'Gainage');
  assert.equal(phases[12].type, REPOS_TOURS);
  assert.equal(phases[13].nom, 'Jumping jacks');
  assert.equal(phases[13].tour, 2);
});

test('cas limites : sans préparation, sans repos, un seul tour', () => {
  const sansRepos = construirePhases({ preparation: 0, tours: 3, reposEntreTours: 0, exercices: [{ nom: 'A', effort: 20, repos: 0 }] });
  assert.deepEqual(sansRepos.map((p) => p.type), [TRAVAIL, TRAVAIL, TRAVAIL]);
  assert.equal(dureeTotale(sansRepos), 60_000);

  const unTour = construirePhases({ preparation: 5, tours: 1, reposEntreTours: 60, exercices: [{ nom: 'A', effort: 30, repos: 15 }, { nom: 'B', effort: 30, repos: 15 }] });
  assert.deepEqual(unTour.map((p) => p.type), [PREPARATION, TRAVAIL, REPOS, TRAVAIL]);
  assert.equal(dureeTotale(unTour), 80_000);
});

test('état aux instants clés (Tabata)', () => {
  const phases = construirePhases(TABATA);
  let e = etatA(phases, 0);
  assert.equal(e.phase.type, PREPARATION);
  assert.equal(secondesAffichees(e.restantPhase), 10);
  assert.equal(e.restantTotal, 240_000);

  e = etatA(phases, 9_999);
  assert.equal(e.phase.type, PREPARATION);
  assert.equal(secondesAffichees(e.restantPhase), 1);

  e = etatA(phases, 10_000);
  assert.equal(e.phase.type, TRAVAIL);
  assert.equal(e.phase.tour, 1);
  assert.equal(secondesAffichees(e.restantPhase), 20);

  e = etatA(phases, 30_000);
  assert.equal(e.phase.type, REPOS);
  assert.equal(e.phase.tour, 2); // un repos annonce le tour qui suit

  e = etatA(phases, 239_999);
  assert.equal(e.phase.type, TRAVAIL);
  assert.equal(e.phase.tour, 8);
  assert.equal(e.termine, false);

  e = etatA(phases, 240_000);
  assert.equal(e.termine, true);
  assert.equal(e.restantTotal, 0);
});

test('affichage des secondes et des minutes', () => {
  assert.equal(secondesAffichees(20_000), 20);
  assert.equal(secondesAffichees(19_000.5), 20);
  assert.equal(secondesAffichees(19_000), 19);
  assert.equal(secondesAffichees(0.4), 1);
  assert.equal(secondesAffichees(0), 0);
  assert.equal(formatMinutes(240_000), '4:00');
  assert.equal(formatMinutes(61_000), '1:01');
  assert.equal(formatMinutes(59_001), '1:00');
});

test('chrono : une pause de 5 minutes ne fait pas avancer le temps', () => {
  const h = horlogeFactice();
  const c = new Chrono(h.lire);
  c.demarrer();
  h.avancer(5_000);
  assert.equal(c.ecoule(), 5_000);
  c.pause();
  h.avancer(300_000);
  assert.equal(c.ecoule(), 5_000);
  c.reprendre();
  assert.equal(c.ecoule(), 5_000);
  h.avancer(1_000);
  assert.equal(c.ecoule(), 6_000);
  // Pauses répétées
  for (let i = 0; i < 10; i++) {
    c.pause(); h.avancer(7_777); c.reprendre(); h.avancer(100);
  }
  assert.equal(c.ecoule(), 7_000);
});

test('chrono : le temps vient des horodatages, même avec des images irrégulières ou gelées', () => {
  const h = horlogeFactice();
  const c = new Chrono(h.lire);
  const hasard = aleatoire(42);
  c.demarrer();
  let attendu = 0;
  for (let i = 0; i < 20_000; i++) {
    // images de 5 à 60 ms, et de temps en temps un gel de 3 s
    const pas = i % 1000 === 500 ? 3_000 : 5 + hasard() * 55;
    h.avancer(pas);
    attendu += pas;
    assert.ok(Math.abs(c.ecoule() - attendu) < 1e-6);
  }
});

test('20 minutes de circuit image par image : chaque phase commence à l\'heure, sans dérive', () => {
  const phases = construirePhases(CIRCUIT);
  const h = horlogeFactice(0);
  const c = new Chrono(h.lire);
  const hasard = aleatoire(7);
  c.demarrer();
  let indicePrecedent = -1;
  let pasPrecedent = 0;
  while (true) {
    const e = etatA(phases, c.ecoule());
    if (e.termine) break;
    if (e.indice !== indicePrecedent) {
      // La phase est détectée dès la première image qui suit son début.
      assert.equal(e.indice, indicePrecedent + 1);
      assert.ok(c.ecoule() - phases[e.indice].debut <= pasPrecedent + 1e-6);
      indicePrecedent = e.indice;
    }
    pasPrecedent = 10 + hasard() * 30;
    h.avancer(pasPrecedent);
  }
  assert.equal(indicePrecedent, phases.length - 1);
  assert.ok(c.ecoule() >= 1_150_000 && c.ecoule() < 1_150_000 + 41);
});

test('boutons Suivant et Précédent', () => {
  const phases = construirePhases(TABATA);
  assert.equal(cibleSuivante(phases, 13_000), 30_000);
  assert.equal(ciblePrecedente(phases, 13_000), 10_000); // 3 s dans la phase : début de la phase
  assert.equal(ciblePrecedente(phases, 11_000), 0); // 1 s dans la phase : phase d'avant
  assert.equal(ciblePrecedente(phases, 5_000), 0); // première phase
  assert.equal(cibleSuivante(phases, 230_000), 240_000); // dernier effort → fin
  assert.equal(ciblePrecedente(phases, 240_000), 220_000); // depuis la fin → dernier effort

  // Avec le chrono, en marche et en pause
  const h = horlogeFactice();
  const c = new Chrono(h.lire);
  c.demarrer();
  h.avancer(13_000);
  c.allerA(cibleSuivante(phases, c.ecoule()));
  assert.equal(c.ecoule(), 30_000);
  h.avancer(500);
  assert.equal(c.ecoule(), 30_500);
  c.pause();
  c.allerA(ciblePrecedente(phases, c.ecoule()));
  h.avancer(60_000);
  assert.equal(c.ecoule(), 10_000);
  c.reprendre();
  h.avancer(1_000);
  assert.equal(c.ecoule(), 11_000);
});

test('bips : 3 bips sur les 3 dernières secondes de chaque phase', () => {
  const phases = construirePhases(TABATA);
  const evts = evenementsSonores(phases);
  const bips = evts.filter((e) => e.type === 'bip');
  assert.equal(bips.length, 16 * 3);
  assert.deepEqual(bips.slice(0, 3).map((e) => e.t), [7_000, 8_000, 9_000]);
  assert.deepEqual(bips.slice(3, 6).map((e) => e.t), [27_000, 28_000, 29_000]);
  assert.equal(evts.filter((e) => e.type === 'phase').length, 16);
  assert.deepEqual(evts.at(-1), { t: 240_000, type: 'fin', voix: ['termine'] });
  // Ordre chronologique
  for (let i = 1; i < evts.length; i++) assert.ok(evts[i].t >= evts[i - 1].t);
  // Phase trop courte : pas de bip qui tomberait sur le changement de phase
  const courte = evenementsSonores(construirePhases({ preparation: 0, tours: 1, reposEntreTours: 0, exercices: [{ nom: 'A', effort: 3, repos: 0 }] }));
  assert.deepEqual(courte.filter((e) => e.type === 'bip').map((e) => e.t), [1_000, 2_000]);
});

test('annonces du Tabata : préparation, tours, mi-temps, dernier tour', () => {
  const evts = evenementsSonores(construirePhases(TABATA)).filter((e) => e.type === 'phase');
  const a = (t) => evts.find((e) => e.t === t).voix;
  assert.deepEqual(a(0), ['preparez-vous', 'ensuite', 'ex-burpees']);
  assert.deepEqual(a(10_000), ['travail']);
  assert.deepEqual(a(30_000), ['repos', 'ensuite', 'tour-2']); // même exercice : pas de nom
  assert.deepEqual(a(120_000), ['repos', 'mi-temps', 'ensuite', 'tour-5']);
  assert.deepEqual(a(210_000), ['repos', 'ensuite', 'dernier-tour']);
  assert.equal(evts.filter((e) => e.voix.includes('mi-temps')).length, 1);
});

test('annonces du circuit : exercice suivant, changement de tour, mi-temps', () => {
  const evts = evenementsSonores(construirePhases(CIRCUIT)).filter((e) => e.type === 'phase');
  const a = (t) => evts.find((e) => e.t === t).voix;
  assert.deepEqual(a(0), ['preparez-vous', 'ensuite', 'ex-jumping-jacks']);
  assert.deepEqual(a(50_000), ['repos', 'ensuite', 'ex-squats']);
  assert.deepEqual(a(350_000), ['repos', 'ensuite', 'tour-2', 'ex-jumping-jacks']);
  assert.deepEqual(a(750_000), ['repos', 'ensuite', 'dernier-tour', 'ex-jumping-jacks']);
  assert.deepEqual(a(590_000), ['travail', 'mi-temps']); // premier changement après 575 s
});

test('sans repos assez long, le tour est annoncé au début de l\'effort', () => {
  const evts = evenementsSonores(construirePhases({ preparation: 0, tours: 3, reposEntreTours: 0, exercices: [{ nom: 'A', effort: 20, repos: 5 }] }));
  const phasesTravail = evts.filter((e) => e.type === 'phase' && e.phase === TRAVAIL);
  assert.deepEqual(phasesTravail.map((e) => e.voix.filter((v) => v !== 'mi-temps')), [['travail'], ['travail', 'tour-2'], ['travail', 'dernier-tour']]);
  const repos = evts.filter((e) => e.type === 'phase' && e.phase === REPOS);
  assert.ok(repos.every((e) => !e.voix.includes('ensuite'))); // 5 s : trop court pour « Ensuite »
});

test('reprise après Suivant : le son de la nouvelle phase est rejoué, pas les anciens', () => {
  const evts = evenementsSonores(construirePhases(TABATA));
  const i = indiceEvenement(evts, 30_000);
  assert.deepEqual(evts[i], { t: 30_000, type: 'phase', phase: REPOS, voix: ['repos', 'ensuite', 'tour-2'] });
  const j = indiceEvenement(evts, 31_500);
  assert.equal(evts[j].t, 37_000); // prochain : le premier bip du repos
  assert.equal(indiceEvenement(evts, 999_999), evts.length);
});

test('voix manquantes : signal seul, et « Ensuite » n\'est jamais dit seul', () => {
  const dispo = new Set(['repos', 'ensuite', 'tour-3']);
  assert.deepEqual(voixJouables(['repos', 'ensuite', 'ex-inconnu'], (c) => dispo.has(c)), ['repos']);
  assert.deepEqual(voixJouables(['repos', 'ensuite', 'tour-3', 'ex-inconnu'], (c) => dispo.has(c)), ['repos', 'ensuite', 'tour-3']);
  assert.deepEqual(voixJouables(['travail', ''], () => false), []);
});

test('nom d\'exercice → clé de voix', () => {
  assert.equal(cleExercice('Montées de genoux'), 'ex-montees-de-genoux');
  assert.equal(cleExercice('  Squats  Sautés '), 'ex-squats-sautes');
  assert.equal(cleExercice('Corde à sauter'), 'ex-corde-a-sauter');
  assert.equal(cleExercice('Talons-fesses'), 'ex-talons-fesses');
  assert.equal(cleExercice('Cœur'), 'ex-coeur');
  assert.equal(cleExercice('   '), '');
});

test('temps actif : pauses exclues, Suivant / Précédent sans effet', () => {
  const h = horlogeFactice();
  const c = new Chrono(h.lire);
  assert.equal(c.tempsActif(), 0);
  c.demarrer(0);
  h.avancer(90_000);
  c.pause();
  h.avancer(300_000); // pause de 5 min
  assert.equal(c.tempsActif(), 90_000);
  c.pause(); // deux fois : sans effet
  c.reprendre();
  h.avancer(30_000);
  c.allerA(200_000); // Suivant : la position saute, pas le temps passé
  h.avancer(10_000);
  assert.equal(c.tempsActif(), 130_000);
  assert.equal(c.ecoule(), 210_000);
  c.arreter();
  assert.equal(c.tempsActif(), 0);
});

test('« Ensuite » : seulement dans les 10 dernières secondes de l\'effort', async () => {
  const { aVenir, SEUIL_ENSUITE_MS } = await import('../js/moteur.js');
  assert.equal(SEUIL_ENSUITE_MS, 10000);
  const phases = construirePhases({ preparation: 10, tours: 2, reposEntreTours: 0, exercices: [
    { nom: 'Squats', effort: 40, repos: 20 }, { nom: 'Pompes', effort: 8, repos: 0 } ] });
  // préparation, Squats, repos, Pompes, repos (fin de tour), Squats, repos, Pompes
  const squats1 = phases.findIndex((p) => p.type === 'travail');
  assert.equal(aVenir(phases, squats1, 10001, false), null);
  assert.deepEqual(aVenir(phases, squats1, 10000, false), { nom: 'Pompes' });
  assert.deepEqual(aVenir(phases, squats1, 500, false), { nom: 'Pompes' });
  assert.equal(aVenir(phases, 0, 5000, false), null); // préparation
  assert.equal(aVenir(phases, squats1 + 1, 5000, false), null); // repos
  // effort de 8 s : dès son début
  const pompes1 = squats1 + 2;
  assert.equal(phases[pompes1].nom, 'Pompes');
  assert.deepEqual(aVenir(phases, pompes1, 8000, false), { nom: 'Squats' });
  // dernier effort de la séance
  const dernier = phases.length - 1;
  assert.equal(aVenir(phases, dernier, 10001, false), null);
  assert.deepEqual(aVenir(phases, dernier, 3000, false), { dernier: true });
  // séance à un seul exercice : seulement « Dernier effort »
  const tabata = construirePhases({ preparation: 10, tours: 8, reposEntreTours: 0, exercices: [{ nom: 'Burpees', effort: 20, repos: 10 }] });
  assert.equal(aVenir(tabata, 1, 5000, true), null);
  assert.deepEqual(aVenir(tabata, tabata.length - 1, 5000, true), { dernier: true });
});

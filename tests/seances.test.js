// Tests des séances : contrôle des valeurs, copie, modèles.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normaliserSeance, seanceVide, depuisModele, seancesInitiales, dupliquer, dureeSeance, resumeSeance } from '../js/seances.js';
import { MODELES } from '../js/modeles.js';

test('les valeurs saisies sont bornées et complétées', () => {
  const s = normaliserSeance({
    nom: '  ',
    preparation: -5,
    tours: 2.7,
    reposEntreTours: 'abc',
    exercices: [{ nom: '  Squats ', effort: 0, repos: 99999 }, { nom: '', effort: '45', repos: '' }],
  });
  assert.equal(s.nom, 'Nouvelle séance');
  assert.equal(s.preparation, 0);
  assert.equal(s.tours, 3);
  assert.equal(s.reposEntreTours, 0);
  assert.deepEqual(s.exercices, [
    { nom: 'Squats', effort: 1, repos: 3600 },
    { nom: 'Exercice 2', effort: 45, repos: 0 },
  ]);
  assert.ok(s.id);
});

test('une séance sans exercice en reçoit un', () => {
  const s = normaliserSeance({ nom: 'Vide', exercices: [] });
  assert.equal(s.exercices.length, 1);
  assert.equal(normaliserSeance(null).exercices.length, 1);
});

test('au premier lancement : les 3 modèles, avec des identifiants différents', () => {
  const liste = seancesInitiales();
  assert.deepEqual(liste.map((s) => s.nom), MODELES.map((m) => m.nom));
  assert.equal(new Set(liste.map((s) => s.id)).size, 3);
  assert.deepEqual(liste.map((s) => resumeSeance(s)), [
    '1 exercice · 20 s / 10 s · 8 tours · 4:00',
    '1 exercice · 30 s / 30 s · 10 tours · 9:40',
    '6 exercices · 3 tours · 19:10',
  ]);
});

test('dupliquer : copie indépendante, nouvel identifiant', () => {
  const original = depuisModele('circuit-6');
  const copie = dupliquer(original);
  assert.notEqual(copie.id, original.id);
  assert.equal(copie.nom, 'Circuit 6 exercices (copie)');
  copie.exercices[0].nom = 'Modifié';
  copie.exercices.push({ nom: 'X', effort: 10, repos: 0 });
  assert.equal(original.exercices[0].nom, 'Jumping jacks');
  assert.equal(original.exercices.length, 6);
  // Le modèle lui-même n'est jamais modifié.
  assert.equal(MODELES[2].exercices.length, 6);
});

test('circuit de 6 exercices créé à partir d\'une séance vide = même durée que le modèle', () => {
  const s = seanceVide();
  s.nom = 'Mon circuit';
  s.reposEntreTours = 60;
  for (const nom of ['Jumping jacks', 'Squats', 'Pompes', 'Fentes', 'Mountain climbers']) s.exercices.push({ ...s.exercices.at(-1), nom });
  s.exercices[0].nom = 'Gainage';
  assert.equal(normaliserSeance(s).exercices.length, 6);
  assert.equal(dureeSeance(normaliserSeance(s)), dureeSeance(depuisModele('circuit-6')));
});

test('jeu de sons : Bips par défaut, un jeu inconnu devient Bips, « Dupliquer » le garde', () => {
  assert.equal(seanceVide().sons, 'bips');
  assert.equal(depuisModele('tabata').sons, 'bips');
  assert.equal(normaliserSeance({ nom: 'Ancienne' }).sons, 'bips'); // séance d'avant la 0.6
  assert.equal(normaliserSeance({ nom: 'X', sons: 'gong' }).sons, 'bips');
  const cloche = normaliserSeance({ ...depuisModele('tabata'), sons: 'cloche' });
  assert.equal(cloche.sons, 'cloche');
  assert.equal(dupliquer(cloche).sons, 'cloche');
});

test('« + » : un exercice vide juste après, avec les mêmes durées', async () => {
  const { insererApres } = await import('../js/seances.js');
  const circuit = depuisModele('circuit-6');
  const avant = JSON.stringify(circuit.exercices);
  const liste = insererApres(circuit.exercices, 1); // sous « Squats »
  assert.equal(liste.length, 7);
  assert.deepEqual(liste[2], { nom: '', effort: 40, repos: 20 });
  assert.deepEqual(liste.map((e) => e.nom), ['Jumping jacks', 'Squats', '', 'Pompes', 'Fentes', 'Mountain climbers', 'Gainage']);
  assert.equal(JSON.stringify(circuit.exercices), avant); // la liste d'origine n'est pas modifiée
  const dernier = insererApres([{ nom: 'A', effort: 25, repos: 5 }], 0);
  assert.deepEqual(dernier, [{ nom: 'A', effort: 25, repos: 5 }, { nom: '', effort: 25, repos: 5 }]);
});

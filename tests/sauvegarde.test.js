// Tests de l'export et de l'import.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  octetsVersBase64, base64VersOctets, creerSauvegarde, lireFichierImporte, fusionnerSeances, nomFichierSauvegarde, dateLisible,
} from '../js/sauvegarde.js';
import { seancesInitiales, dupliquer, depuisModele, normaliserSeance } from '../js/seances.js';

const octets = (...valeurs) => new Uint8Array(valeurs).buffer;
const egaux = (a, b) => assert.deepEqual([...new Uint8Array(a)], [...new Uint8Array(b)]);

test('base64 : aller-retour exact, y compris pour un gros fichier', () => {
  const gros = new Uint8Array(300_000);
  for (let i = 0; i < gros.length; i++) gros[i] = (i * 7919) % 256;
  egaux(base64VersOctets(octetsVersBase64(gros.buffer)), gros.buffer);
  egaux(base64VersOctets(octetsVersBase64(octets())), octets());
});

test('nom du fichier de sauvegarde', () => {
  assert.equal(nomFichierSauvegarde(new Date(2026, 11, 3, 9, 5)), 'minuteur-sauvegarde-2026-12-03-09h05.json');
  assert.equal(dateLisible(new Date(2026, 11, 3, 9, 5).toISOString()), '03/12/2026 à 9 h 05');
});

test('export puis import : séances et sons identiques', () => {
  const seances = seancesInitiales();
  const sons = [
    { id: 'mac:travail', source: 'mac', cle: 'travail', texte: 'Travail', type: 'audio/wav', octets: octets(1, 2, 3, 255) },
    { id: 'moi:ex-saut-de-grenouille', source: 'moi', cle: 'ex-saut-de-grenouille', texte: 'Saut de grenouille', type: 'audio/mp4', octets: octets(9, 8, 7) },
  ];
  const texte = JSON.stringify(creerSauvegarde(seances, sons, '0.3.0', 'Thomas', new Date('2026-12-13T10:00:00Z')));
  const lu = lireFichierImporte(texte);
  assert.equal(lu.type, 'sauvegarde');
  assert.equal(lu.voixSysteme, 'Thomas');
  assert.deepEqual(lu.seances, seances);
  assert.equal(lu.sons.length, 2);
  for (let i = 0; i < sons.length; i++) {
    const { octets: a, ...resteA } = lu.sons[i];
    const { octets: b, ...resteB } = sons[i];
    assert.deepEqual(resteA, resteB);
    egaux(a, b);
  }
});

test('le fichier de voix du Mac est reconnu', () => {
  const texte = JSON.stringify({ format: 'minuteur-voix', version: 1, voixSysteme: 'Thomas', voix: [{ cle: 'repos', texte: 'Repos', type: 'audio/wav', audio: octetsVersBase64(octets(4, 5)) }, { cle: 3 }] });
  const lu = lireFichierImporte(texte);
  assert.equal(lu.type, 'voix');
  assert.equal(lu.voixSysteme, 'Thomas');
  assert.deepEqual(lu.sons.map((s) => s.id), ['mac:repos']);
});

test('un fichier inconnu est refusé', () => {
  for (const texte of ['pas du json', '{"a":1}', '{"format":"minuteur-voix","voix":[]}', '{"format":"minuteur-sauvegarde","seances":[]}']) {
    assert.throws(() => lireFichierImporte(texte), /format/, texte);
  }
});

test('import : ajoute les nouvelles séances, remplace celles de même identifiant, ne supprime rien', () => {
  const [a, b, c] = seancesInitiales();
  const bModifiee = { ...b, nom: 'HIIT modifié' };
  const d = dupliquer(c);
  const r = fusionnerSeances([a, b, c], [bModifiee, d]);
  assert.deepEqual(r.seances.map((s) => s.nom), ['Tabata', 'HIIT modifié', 'Circuit 6 exercices', 'Circuit 6 exercices (copie)']);
  assert.equal(r.ajoutees, 1);
  assert.equal(r.remplacees, 1);
  assert.deepEqual(fusionnerSeances([a], []).seances, [a]);
});

test('import sur un autre appareil : les modèles identiques ne sont pas dupliqués', () => {
  const iphone = seancesInitiales();
  const perso = { ...dupliquer(iphone[2]), nom: 'Circuit du lundi' };
  const mac = seancesInitiales(); // mêmes modèles, autres identifiants
  const r = fusionnerSeances(mac, [...iphone, perso]);
  assert.deepEqual(r.seances.map((s) => s.nom), ['Tabata', 'HIIT 30/30', 'Circuit 6 exercices', 'Circuit du lundi']);
  assert.equal(r.ajoutees, 1);
  assert.equal(r.remplacees, 0);
});

test('import : une séance identique à une autre (modèle recréé sans changement) n\'est pas perdue', () => {
  const iphone = seancesInitiales();
  const tabata2 = normaliserSeance(depuisModele('tabata')); // « Nouvelle séance » > Tabata, enregistrée telle quelle
  const fichier = [...iphone, tabata2];
  const mac = seancesInitiales();
  const r = fusionnerSeances(mac, fichier);
  assert.deepEqual(r.seances.map((s) => s.nom), ['Tabata', 'HIIT 30/30', 'Circuit 6 exercices', 'Tabata']);
  assert.deepEqual(r.nomsAjoutes, ['Tabata']);
  // Réimporter le même fichier ne crée aucun doublon
  const r2 = fusionnerSeances(r.seances, fichier);
  assert.equal(r2.seances.length, 4);
  assert.equal(r2.ajoutees, 0);
  // Même chose quand la copie est traitée avant l'originale
  const r3 = fusionnerSeances(r.seances, [tabata2, ...iphone]);
  assert.equal(r3.seances.length, 4);
});

test('import : la date de la sauvegarde est lue', () => {
  const d = new Date(2026, 11, 13, 15, 42);
  const lu = lireFichierImporte(JSON.stringify(creerSauvegarde(seancesInitiales(), [], '0.3.1', '', d)));
  assert.equal(dateLisible(lu.date), '13/12/2026 à 15 h 42');
});

test('calendrier : inclus dans la sauvegarde ; une sauvegarde 0.3 (sans calendrier) reste lisible', () => {
  const inscription = { id: 'h1', seanceId: 's1', nom: 'Tabata', debut: new Date(2026, 11, 13, 9).toISOString(), prevue: 240, fait: 240, terminee: true };
  const avec = lireFichierImporte(JSON.stringify(creerSauvegarde(seancesInitiales(), [], '0.5.0', '', new Date(), [inscription, { id: 'abîmée' }])));
  assert.deepEqual(avec.historique, [inscription]);
  const ancienne = creerSauvegarde(seancesInitiales(), [], '0.3.1');
  delete ancienne.historique;
  assert.deepEqual(lireFichierImporte(JSON.stringify(ancienne)).historique, []);
});

test('jeu de sons : gardé par la sauvegarde ; une ancienne sauvegarde donne les Bips, sans doublon', () => {
  const [tabata, hiit] = seancesInitiales();
  const cloche = { ...tabata, sons: 'cloche' };
  const lu = lireFichierImporte(JSON.stringify(creerSauvegarde([cloche, hiit], [], '0.6.0')));
  assert.deepEqual(lu.seances.map((s) => s.sons), ['cloche', 'bips']);

  // Fichier 0.5 : séances sans jeu de sons
  const ancien = { ...hiit };
  delete ancien.sons;
  const fichier05 = JSON.stringify({ format: 'minuteur-sauvegarde', version: 1, app: '0.5.0', seances: [ancien], sons: [] });
  const lu05 = lireFichierImporte(fichier05);
  assert.equal(lu05.seances[0].sons, 'bips');
  // La même séance, déjà sur l'appareil (avec ou sans le champ), n'est pas recopiée
  const r = fusionnerSeances([{ ...ancien, id: 'autre' }], lu05.seances);
  assert.equal(r.ajoutees, 0);
  assert.equal(r.seances.length, 1);
  // Changer seulement le jeu de sons est bien une mise à jour
  const r2 = fusionnerSeances([hiit], [{ ...hiit, sons: 'sifflet' }]);
  assert.equal(r2.remplacees, 1);
  assert.equal(r2.seances[0].sons, 'sifflet');
});

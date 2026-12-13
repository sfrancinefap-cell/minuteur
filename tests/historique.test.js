// Tests du calendrier de suivi.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  aInscrire, creerInscription, normaliserInscription, inscrire, retirer, fusionnerHistorique,
  cleJour, grilleMois, etatsDesJours, resumeMois, duJour, formatDuree, formatTemps, titreMois, titreJour, heure,
} from '../js/historique.js';

const le = (a, m, j, h = 9, min = 0) => new Date(a, m - 1, j, h, min);
const seance = (id, date, faitS, terminee, prevueS = 240) =>
  creerInscription({ id, seanceId: 's1', nom: 'Tabata', debut: date, prevueMs: prevueS * 1000, faitMs: faitS * 1000, terminee });

test('inscription : terminée toujours, arrêtée seulement après 1 minute', () => {
  assert.equal(aInscrire(5_000, true), true);
  assert.equal(aInscrire(59_999, false), false);
  assert.equal(aInscrire(60_000, false), true);
  const x = seance('a', le(2026, 12, 13, 18, 40), 150.4, false);
  assert.deepEqual(x, { id: 'a', seanceId: 's1', nom: 'Tabata', debut: le(2026, 12, 13, 18, 40).toISOString(), prevue: 240, fait: 150, terminee: false });
});

test('inscrire met à jour la même séance (provisoire puis terminée), retirer la supprime', () => {
  let h = inscrire([], seance('b', le(2026, 12, 13, 18), 600, false));
  h = inscrire(h, seance('a', le(2026, 12, 13, 9), 1150, true));
  h = inscrire(h, seance('b', le(2026, 12, 13, 18), 1150, true));
  assert.deepEqual(h.map((x) => [x.id, x.fait, x.terminee]), [['a', 1150, true], ['b', 1150, true]]);
  assert.deepEqual(retirer(h, 'a').map((x) => x.id), ['b']);
});

test('grille du mois : semaines du lundi au dimanche', () => {
  const dec = grilleMois(2026, 11); // décembre 2026 : commence un mardi, 31 jours
  assert.equal(dec.length, 35);
  assert.deepEqual(dec.slice(0, 2).map((c) => [c.cle, c.dansLeMois]), [['2026-11-30', false], ['2026-12-01', true]]);
  assert.equal(dec.filter((c) => c.dansLeMois).length, 31);
  assert.equal(dec.at(-1).cle, '2027-01-03'); // déborde sur l'année suivante
  const fev = grilleMois(2027, 1); // février 2027 : commence un lundi, 28 jours → 4 semaines
  assert.equal(fev.length, 28);
  assert.equal(fev[0].cle, '2027-02-01');
  const mars = grilleMois(2026, 2); // mars 2026 : commence un dimanche → 6 semaines
  assert.equal(mars.length, 42);
  assert.equal(mars[6].cle, '2026-03-01');
  assert.equal(grilleMois(2028, 1).filter((c) => c.dansLeMois).length, 29); // année bissextile
});

test('jours : vert si une séance terminée, orange si seulement arrêtées ; résumé du mois', () => {
  const h = [
    seance('a', le(2026, 12, 11, 8), 150, false),
    seance('b', le(2026, 12, 13, 9), 1150, true),
    seance('c', le(2026, 12, 13, 18), 150, false),
    seance('d', le(2026, 11, 30, 9), 240, true),
  ];
  const etats = etatsDesJours(h);
  assert.equal(etats.get('2026-12-11'), 'arretee');
  assert.equal(etats.get('2026-12-13'), 'terminee');
  assert.equal(etats.get('2026-12-12'), undefined);
  assert.deepEqual(resumeMois(h, 2026, 11), { nombre: 3, fait: 1450 });
  assert.deepEqual(duJour(h, '2026-12-13').map((x) => x.id), ['b', 'c']);
});

test('import : ajoute sans doublon, garde la version la plus complète', () => {
  const ici = [seance('a', le(2026, 12, 1), 240, true), seance('b', le(2026, 12, 2), 90, false)];
  const fichier = [seance('a', le(2026, 12, 1), 240, true), seance('b', le(2026, 12, 2), 240, true), seance('c', le(2026, 12, 3), 240, true)];
  const r = fusionnerHistorique(ici, fichier);
  assert.equal(r.ajoutees, 1);
  assert.deepEqual(r.historique.map((x) => [x.id, x.terminee]), [['a', true], ['b', true], ['c', true]]);
  assert.equal(fusionnerHistorique(r.historique, fichier).ajoutees, 0);
  // une version moins complète ne remplace pas la plus complète
  assert.equal(fusionnerHistorique(r.historique, [seance('b', le(2026, 12, 2), 90, false)]).historique[1].terminee, true);
});

test('fichier abîmé : les inscriptions inutilisables sont ignorées', () => {
  assert.equal(normaliserInscription({ id: 'x', debut: 'pas une date' }), null);
  assert.equal(normaliserInscription({ debut: le(2026, 1, 1).toISOString() }), null);
  assert.deepEqual(normaliserInscription({ id: 'x', debut: le(2026, 1, 1).toISOString(), fait: -5, prevue: '240', nom: '' }),
    { id: 'x', seanceId: '', nom: 'Séance', debut: le(2026, 1, 1).toISOString(), prevue: 240, fait: 0, terminee: false });
});

test('textes', () => {
  assert.equal(formatDuree(0), '0 min');
  assert.equal(formatDuree(47 * 60 + 59), '47 min');
  assert.equal(formatDuree(2 * 3600 + 5 * 60), '2 h 05');
  assert.equal(formatTemps(1150), '19:10');
  assert.equal(formatTemps(3723), '1:02:03');
  assert.equal(titreMois(2026, 11), 'Décembre 2026');
  assert.equal(titreJour('2026-12-13'), 'Dimanche 13 décembre');
  assert.equal(titreJour('2027-01-01'), 'Vendredi 1er janvier');
  assert.equal(heure(le(2026, 12, 13, 9, 5).toISOString()), '09:05');
  assert.equal(cleJour(le(2026, 3, 9, 23, 59)), '2026-03-09');
});

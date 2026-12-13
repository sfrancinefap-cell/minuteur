// Tests du volume des sons de l'app : crans, conversion en gain, ancien réglage.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bornerNiveau, normaliserReglages, NIVEAU_MIN, NIVEAU_MAX } from '../js/stockage.js';
import { gainDepuisNiveau } from '../js/audio.js';

const dB = (g) => 20 * Math.log10(g);

test('niveau : crans de 10 %, entre 10 % et 100 %', () => {
  assert.equal(NIVEAU_MIN, 0.1);
  assert.equal(NIVEAU_MAX, 1);
  assert.equal(bornerNiveau(0.7), 0.7);
  assert.equal(bornerNiveau(0.7 + 0.1), 0.8); // pas d'erreur d'arrondi (0,7999…)
  assert.equal(bornerNiveau(0.1 - 0.1), 0.1); // jamais muet
  assert.equal(bornerNiveau(1.1), 1);
  assert.equal(bornerNiveau(0.44), 0.4);
  assert.equal(bornerNiveau('abc'), 1);
});

test('gain : 100 % = niveau actuel, 50 % ≈ −12 dB, 10 % = −40 dB, chaque cran s\'entend', () => {
  assert.equal(gainDepuisNiveau(1), 1);
  assert.ok(Math.abs(dB(gainDepuisNiveau(0.5)) + 12) < 0.1);
  assert.ok(Math.abs(dB(gainDepuisNiveau(0.1)) + 40) < 0.1);
  for (let i = 2; i <= 10; i++) {
    const ecart = dB(gainDepuisNiveau(i / 10)) - dB(gainDepuisNiveau((i - 1) / 10));
    assert.ok(ecart >= 1.5, `${i - 1}0 % → ${i}0 % : +${ecart.toFixed(1)} dB`); // au moins 1,5 dB : audible
  }
  assert.equal(gainDepuisNiveau(5), 1); // jamais au-delà de 100 %
});

test('ancien réglage « volume » (0,25 à 3) converti en niveau qui sonne pareil', () => {
  assert.deepEqual(normaliserReglages({ volume: 1, mode: 'ambient' }), { niveau: 1, mode: 'ambient' });
  assert.equal(normaliserReglages({ volume: 3 }).niveau, 1);
  assert.equal(normaliserReglages({ volume: 2 }).niveau, 1);
  assert.equal(normaliserReglages({ volume: 0.25 }).niveau, 0.5);
  assert.equal(normaliserReglages({ volume: 0.5 }).niveau, 0.7);
  // les autres réglages sont gardés
  const r = normaliserReglages({ volume: 0.25, mode: 'transient', voixSysteme: 'Thomas' });
  assert.deepEqual(r, { niveau: 0.5, mode: 'transient', voixSysteme: 'Thomas' });
  // nouveau réglage : lu tel quel ; rien d'enregistré : 100 %
  assert.equal(normaliserReglages({ niveau: 0.3, volume: 3 }).niveau, 0.3);
  assert.deepEqual(normaliserReglages(null), { niveau: 1, mode: 'ambient' });
  assert.equal(normaliserReglages({ mode: 'playback' }).mode, 'ambient'); // jamais le mode qui coupe la musique
});

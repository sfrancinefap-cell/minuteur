// Tests des jeux de sons : choix, et sûreté de la pause (chaque son lancé peut être coupé).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JEUX, IDS_JEUX, JEU_DEFAUT, jeuParId, instancierJeu, jouerDemo } from '../js/sons.js';
import { courbeDouce } from '../js/audio.js';

// Faux contexte audio : enregistre les sources lancées et leurs arrêts programmés.
function fauxContexte() {
  const parametre = () => ({ value: 0, setValueAtTime() {}, linearRampToValueAtTime() {}, setTargetAtTime() {}, exponentialRampToValueAtTime() {} });
  const noeud = (extra = {}) => ({ connect(cible) { return cible; }, ...extra });
  const sources = [];
  const source = (genre) => {
    const s = noeud({ genre, frequency: parametre(), type: 'sine', buffer: null, debut: null, fin: null,
      start(t) { this.debut = t; }, stop(t) { this.fin = t; } });
    sources.push(s);
    return s;
  };
  return {
    sources,
    sampleRate: 44100,
    createGain: () => noeud({ gain: parametre() }),
    createBiquadFilter: () => noeud({ frequency: parametre(), Q: parametre(), type: '' }),
    createOscillator: () => source('oscillateur'),
    createBufferSource: () => source('tampon'),
    createBuffer: (canaux, longueur) => ({ getChannelData: () => new Float32Array(longueur) }),
  };
}

test('6 jeux de sons, identifiants uniques ; inconnu ou absent = Bips', () => {
  assert.deepEqual(IDS_JEUX, ['bips', 'cloche', 'sifflet', 'bois', 'marimba', 'retro']);
  assert.equal(JEU_DEFAUT, 'bips');
  assert.equal(jeuParId('cloche').nom, 'Cloche de ring');
  for (const inconnu of [undefined, null, '', 'gong', 42]) assert.equal(jeuParId(inconnu).id, 'bips');
  for (const j of JEUX) assert.ok(j.gain > 0 && j.gain <= 1.5, j.id);
});

test('chaque jeu joue chaque moment ; la voix commence après le son ; tout son lancé peut être coupé', () => {
  for (const id of IDS_JEUX) {
    const ctx = fauxContexte();
    const suivies = new Set();
    const jeu = instancierJeu(id, ctx, ctx.createGain(), (s) => suivies.add(s));
    jeu.decompte(10);
    for (const type of ['preparation', 'travail', 'repos', 'repos-tours']) {
      const voix = jeu.phase(type, 20);
      assert.ok(voix > 20 && voix < 22, `${id} ${type} : ${voix}`);
    }
    const voixFin = jeu.fin(30);
    assert.ok(voixFin > 30 && voixFin < 32, `${id} fin : ${voixFin}`);
    assert.ok(ctx.sources.length > 0, id);
    for (const s of ctx.sources) {
      assert.ok(suivies.has(s), `${id} : une source n'est pas suivie (la pause ne la couperait pas)`);
      assert.ok(s.debut !== null && s.fin !== null && s.fin > s.debut && s.fin - s.debut < 10, `${id} : source sans fin`);
    }
  }
});

test('démonstration « Écouter » : environ 7 s', () => {
  for (const id of IDS_JEUX) {
    const ctx = fauxContexte();
    const duree = jouerDemo(instancierJeu(id, ctx, ctx.createGain()), 0);
    assert.ok(duree > 6.5 && duree < 9, `${id} : ${duree}`);
  }
});

test('écrêtage doux : intact sous 0,8, jamais au-delà de 0,98, toujours croissant', () => {
  const c = courbeDouce(2001);
  const valeur = (x) => c[Math.round((x + 1) * 1000)];
  for (const x of [-0.8, -0.5, 0, 0.3, 0.8]) assert.ok(Math.abs(valeur(x) - x) < 1e-6, String(x));
  for (let i = 1; i < c.length; i++) assert.ok(c[i] > c[i - 1]);
  assert.ok(Math.max(...c) <= 0.98 && Math.min(...c) >= -0.98);
});

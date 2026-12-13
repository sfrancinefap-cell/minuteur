// Jeux de sons : tous fabriqués par l'app (aucun fichier son, aucune dépendance).
//
// Chaque jeu fournit trois fonctions, appelées avec un instant de l'horloge audio :
// - decompte(t) : le son des 3 dernières secondes ;
// - phase(type, t) : le son de début de phase ('preparation', 'travail', 'repos',
//   'repos-tours') ; renvoie l'instant où l'annonce vocale peut commencer ;
// - fin(t) : le son de fin de séance ; renvoie l'instant où « Terminé » peut commencer.
//
// Rien ne s'exécute au chargement : ce fichier se teste aussi sans navigateur.
// « suivre » reçoit chaque source sonore lancée, pour pouvoir tout couper (pause…).

function creerOutils(ctx, dest, suivre) {
  // Enveloppe percussive : attaque courte, décroissance exponentielle.
  // « etouffe » : au bout de ce délai, la résonance s'éteint vite (place nette pour la voix).
  function frappe(freq, t, { niveau = 0.5, attaque = 0.003, tau = 0.3, forme = 'sine', duree = tau * 7, glisse = 0, etouffe = 0 } = {}) {
    const o = ctx.createOscillator();
    o.type = forme;
    o.frequency.setValueAtTime(freq * (1 + glisse), t);
    if (glisse) o.frequency.exponentialRampToValueAtTime(freq, t + 0.03);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(niveau, t + attaque);
    g.gain.setTargetAtTime(0, t + attaque, tau);
    let arret = t + attaque + duree;
    if (etouffe && etouffe < duree) {
      g.gain.setTargetAtTime(0, t + etouffe, 0.06);
      arret = Math.min(arret, t + etouffe + 0.5);
    }
    o.connect(g).connect(dest);
    o.start(t);
    o.stop(arret);
    suivre(o);
  }
  // Note tenue : attaque, maintien, relâchement (sans clic).
  function tenue(freq, t, d, { niveau = 0.5, forme = 'sine', attaque = 0.005, relache = 0.03 } = {}) {
    const o = ctx.createOscillator();
    o.type = forme;
    o.frequency.value = freq;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(niveau, t + attaque);
    g.gain.setValueAtTime(niveau, t + d - relache);
    g.gain.linearRampToValueAtTime(0, t + d);
    o.connect(g).connect(dest);
    o.start(t);
    o.stop(t + d + 0.02);
    suivre(o);
  }
  let tamponBruit = null;
  function bruit(t, d, { niveau = 0.3, freq = 3000, q = 1, tau = 0.01 } = {}) {
    if (!tamponBruit) {
      tamponBruit = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
      const x = tamponBruit.getChannelData(0);
      let s = 12345;
      for (let i = 0; i < x.length; i++) { s = (s * 16807) % 2147483647; x[i] = (s / 2147483647) * 2 - 1; }
    }
    const src = ctx.createBufferSource();
    src.buffer = tamponBruit;
    const f = ctx.createBiquadFilter();
    f.type = 'bandpass';
    f.frequency.value = freq;
    f.Q.value = q;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(niveau, t + 0.002);
    g.gain.setTargetAtTime(0, t + 0.002, tau);
    src.connect(f).connect(g).connect(dest);
    src.start(t, Math.random() * 0.5);
    src.stop(t + d);
    suivre(src);
  }
  return { frappe, tenue, bruit };
}

// 1. Bips : les sons des versions précédentes, à l'identique.
// Une note : onde carrée (perçante) + sinusoïde (corps), enveloppe sans clic.
function bips(ctx, dest, suivre) {
  function note(frequence, debut, duree, niveau = 0.8) {
    const env = ctx.createGain();
    env.gain.setValueAtTime(0, debut);
    env.gain.linearRampToValueAtTime(niveau, debut + 0.005);
    env.gain.setValueAtTime(niveau, debut + duree - 0.03);
    env.gain.linearRampToValueAtTime(0, debut + duree);
    env.connect(dest);
    for (const [forme, part] of [['square', 0.35], ['sine', 0.65]]) {
      const o = ctx.createOscillator();
      o.type = forme;
      o.frequency.value = frequence;
      const g = ctx.createGain();
      g.gain.value = part;
      o.connect(g).connect(env);
      o.start(debut);
      o.stop(debut + duree + 0.02);
      suivre(o);
    }
  }
  return {
    decompte(t) { note(880, t, 0.12); },
    phase(type, t) {
      if (type === 'travail') { note(1320, t, 0.14); note(1760, t + 0.16, 0.34); return t + 0.5; }
      if (type === 'preparation') { note(1320, t, 0.3); return t + 0.3; }
      note(1175, t, 0.14); note(784, t + 0.16, 0.34); return t + 0.5;
    },
    fin(t) { note(1047, t, 0.15); note(1319, t + 0.17, 0.15); note(1568, t + 0.34, 0.5); return t + 0.84; },
  };
}

// 2. Cloche de ring : partiels inharmoniques d'une cloche en métal.
function cloche(ctx, dest, suivre) {
  const { frappe, bruit } = creerOutils(ctx, dest, suivre);
  const F = 1180;
  const PARTIELS = [[1, 0.55, 1.3], [1.004, 0.16, 1.0], [2.76, 0.32, 0.5], [5.4, 0.16, 0.25], [8.93, 0.08, 0.12]];
  function coup(t, n = 1) {
    for (const [r, a, tau] of PARTIELS) frappe(F * r, t, { niveau: a * n, attaque: 0.002, tau, etouffe: 0.5 });
    bruit(t, 0.05, { niveau: 0.1 * n, freq: 4200, q: 2, tau: 0.008 });
  }
  return {
    decompte(t) { frappe(F * 2.76, t, { niveau: 0.8, tau: 0.09 }); frappe(F * 5.4, t, { niveau: 0.3, tau: 0.05 }); bruit(t, 0.03, { niveau: 0.2, freq: 5000, q: 2, tau: 0.005 }); },
    phase(type, t) {
      if (type === 'travail') { coup(t); return t + 0.65; }
      if (type === 'preparation') { coup(t, 0.8); return t + 0.65; }
      coup(t); coup(t + 0.32, 0.8); return t + 0.95;
    },
    fin(t) { coup(t); coup(t + 0.28, 0.8); coup(t + 0.56, 0.8); return t + 1.2; },
  };
}

// 3. Sifflet d'arbitre : note aiguë avec le roulement de la bille.
function sifflet(ctx, dest, suivre) {
  const { bruit } = creerOutils(ctx, dest, suivre);
  function coup(t, d, niveau = 0.75) {
    const o = ctx.createOscillator();
    o.frequency.value = 2900;
    const lfo = ctx.createOscillator();
    lfo.type = 'triangle';
    lfo.frequency.value = 32;
    const prof = ctx.createGain();
    prof.gain.value = 160;
    lfo.connect(prof).connect(o.frequency);
    const am = ctx.createGain();
    am.gain.value = 0.25;
    lfo.connect(am);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(niveau, t + 0.02);
    g.gain.setValueAtTime(niveau, t + d - 0.04);
    g.gain.linearRampToValueAtTime(0, t + d);
    const mod = ctx.createGain();
    mod.gain.value = 0.75;
    am.connect(mod.gain);
    o.connect(mod).connect(g).connect(dest);
    const h = ctx.createOscillator();
    h.frequency.value = 5800;
    const hg = ctx.createGain();
    hg.gain.value = 0.08;
    h.connect(hg).connect(mod);
    for (const x of [o, lfo, h]) { x.start(t); x.stop(t + d + 0.02); suivre(x); }
    bruit(t, d, { niveau: 0.06, freq: 2900, q: 6, tau: d / 2 });
  }
  return {
    decompte(t) { coup(t, 0.12, 0.75); },
    phase(type, t) {
      if (type === 'travail') { coup(t, 0.6); return t + 0.65; }
      if (type === 'preparation') { coup(t, 0.25); return t + 0.3; }
      coup(t, 0.16); coup(t + 0.24, 0.16); return t + 0.45;
    },
    fin(t) { coup(t, 0.18); coup(t + 0.26, 0.18); coup(t + 0.52, 0.8); return t + 1.35; },
  };
}

// 4. Bois : claquements secs, comme un bloc de bois frappé.
function bois(ctx, dest, suivre) {
  const { frappe, bruit } = creerOutils(ctx, dest, suivre);
  function toc(t, f, n = 1) {
    frappe(f, t, { niveau: 0.8 * n, attaque: 0.001, tau: 0.1, glisse: 0.08 });
    frappe(f * 1.5, t, { niveau: 0.25 * n, attaque: 0.001, tau: 0.05 });
    frappe(f * 2.7, t, { niveau: 0.2 * n, attaque: 0.001, tau: 0.02 });
    bruit(t, 0.03, { niveau: 0.25 * n, freq: 2800, q: 1.5, tau: 0.004 });
  }
  return {
    decompte(t) { toc(t, 1250); },
    phase(type, t) {
      if (type === 'travail') { toc(t, 950); toc(t + 0.12, 1250); toc(t + 0.24, 1650); return t + 0.55; }
      if (type === 'preparation') { toc(t, 1250); toc(t + 0.15, 1250); return t + 0.45; }
      toc(t, 1650); toc(t + 0.14, 1100); return t + 0.45;
    },
    fin(t) { [0, 0.11, 0.2, 0.28, 0.35, 0.42].forEach((d, i) => toc(t + d, 950 + i * 140, 0.8)); toc(t + 0.62, 1650); return t + 0.85; },
  };
}

// 5. Marimba : lames en bois frappées, son doux et rond.
function marimba(ctx, dest, suivre) {
  const { frappe } = creerOutils(ctx, dest, suivre);
  function lame(f, t, n = 1) {
    frappe(f, t, { niveau: 0.65 * n, attaque: 0.004, tau: 0.36, etouffe: 0.4 });
    frappe(f * 3.93, t, { niveau: 0.22 * n, attaque: 0.002, tau: 0.06 });
    frappe(f * 9.2, t, { niveau: 0.06 * n, attaque: 0.001, tau: 0.02 });
  }
  return {
    decompte(t) { lame(1568, t, 0.8); },
    phase(type, t) {
      if (type === 'travail') { lame(1047, t); lame(1568, t + 0.15); return t + 0.6; }
      if (type === 'preparation') { lame(1319, t); return t + 0.45; }
      lame(1568, t); lame(1047, t + 0.15); return t + 0.6;
    },
    fin(t) { [1047, 1319, 1568, 2093].forEach((f, i) => lame(f, t + i * 0.13)); return t + 0.85; },
  };
}

// 6. Rétro : sons électroniques façon console 8 bits.
function retro(ctx, dest, suivre) {
  const { tenue } = creerOutils(ctx, dest, suivre);
  const sq = (f, t, d, n = 0.6) => tenue(f, t, d, { niveau: n, forme: 'square', attaque: 0.002, relache: 0.01 });
  return {
    decompte(t) { sq(880, t, 0.09); },
    phase(type, t) {
      if (type === 'travail') { [784, 988, 1175, 1568].forEach((f, i) => sq(f, t + i * 0.06, 0.06)); sq(1568, t + 0.24, 0.18); return t + 0.45; }
      if (type === 'preparation') { sq(1175, t, 0.08); sq(1175, t + 0.12, 0.08); return t + 0.3; }
      [1568, 1175, 988, 784].forEach((f, i) => sq(f, t + i * 0.06, 0.06)); sq(784, t + 0.24, 0.18); return t + 0.45;
    },
    fin(t) { sq(1047, t, 0.1); sq(1047, t + 0.12, 0.1); sq(1319, t + 0.24, 0.1); sq(1568, t + 0.36, 0.42); return t + 0.8; },
  };
}

// gain : équilibre les jeux entre eux (niveaux mesurés par rendu hors ligne dans Chromium).
export const JEUX = [
  { id: 'bips', nom: 'Bips', gain: 1, creer: bips },
  { id: 'cloche', nom: 'Cloche de ring', gain: 1.1, creer: cloche },
  { id: 'sifflet', nom: 'Sifflet', gain: 1, creer: sifflet },
  { id: 'bois', nom: 'Bois', gain: 1.3, creer: bois },
  { id: 'marimba', nom: 'Marimba', gain: 1, creer: marimba },
  { id: 'retro', nom: 'Rétro', gain: 1, creer: retro },
];

export const JEU_DEFAUT = 'bips';
export const IDS_JEUX = JEUX.map((j) => j.id);

// Id inconnu ou absent (ancienne séance) : les Bips.
export const jeuParId = (id) => JEUX.find((j) => j.id === id) || JEUX[0];

// Prépare un jeu pour un contexte audio : renvoie { decompte, phase, fin }.
export function instancierJeu(id, ctx, dest, suivre = () => {}) {
  const jeu = jeuParId(id);
  const entree = ctx.createGain();
  entree.gain.value = jeu.gain;
  entree.connect(dest);
  return jeu.creer(ctx, entree, suivre);
}

// Démonstration (bouton « Écouter ») : 3-2-1, début d'effort, début de repos, fin.
// Renvoie la durée en secondes.
export function jouerDemo(instance, t) {
  for (const d of [0, 1, 2]) instance.decompte(t + d);
  instance.phase('travail', t + 3);
  instance.phase('repos', t + 4.6);
  return instance.fin(t + 6.2) - t + 0.8;
}

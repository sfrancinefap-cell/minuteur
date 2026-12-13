// Moteur audio unique : sons synthétisés (jeu choisi pour la séance) et annonces préenregistrées.
//
// Tout passe par Web Audio, pour que la musique (Spotify…) continue :
// - la session audio est réglée sur « ambient » (ou « transient », pour comparer),
//   deux modes qui se mélangent aux autres apps au lieu de les interrompre ;
// - aucune synthèse vocale du navigateur, aucun lecteur multimédia de page :
//   sur iPhone, ils peuvent couper la musique.

import { voixJouables } from './moteur.js';
import { jeuParId, instancierJeu, jouerDemo, JEU_DEFAUT } from './sons.js';

const CIBLE_RMS = 0.3; // niveau moyen visé pour chaque voix (même niveau pour toutes)
const PIC_MAX = 1.2; // au-delà, le limiteur de sortie prend le relais
const PAUSE_ENTRE_VOIX = 0.08; // secondes

let ctx = null;
let sortie = null; // gain = volume des sons de l'app
let idJeu = JEU_DEFAUT; // jeu de sons de la séance
const instances = new Map(); // id du jeu → jeu prêt pour le contexte audio
let gain = 1; // gain de sortie, déduit du niveau choisi
let modeSession = 'ambient';
let finDesVoix = 0; // instant (horloge audio) où la dernière annonce se termine
const sourcesActives = new Set();
const tamponsParId = new Map(); // id stocké → AudioBuffer normalisé
let tamponsParCle = new Map(); // clé (« travail », « ex-squats »…) → AudioBuffer

export const sessionAudioDisponible = () => typeof navigator !== 'undefined' && 'audioSession' in navigator;

function appliquerSession() {
  if (!sessionAudioDisponible()) return;
  try {
    navigator.audioSession.type = modeSession;
  } catch (e) {
    console.warn('Session audio', e);
  }
}

export function reglerMode(mode) {
  modeSession = mode === 'transient' ? 'transient' : 'ambient';
  if (ctx && ctx.state === 'running') ctx.suspend(); // le nouveau mode s'applique au prochain son
  appliquerSession();
}

// Avant d'utiliser le micro : on laisse le système choisir le mode adapté.
// (La musique se met alors en pause : c'est iOS qui l'impose pendant un enregistrement.)
export function preparerMicro() {
  if (ctx && ctx.state === 'running') ctx.suspend();
  if (!sessionAudioDisponible()) return;
  try {
    navigator.audioSession.type = 'auto';
  } catch (e) {
    console.warn('Session audio', e);
  }
}

// Après l'enregistrement : retour au mode qui se mélange à la musique.
// Le son reprendra au prochain appui (Démarrer, Tester, Écouter).
export function libererMicro() {
  reglerMode(modeSession);
}

// Niveau (10 % à 100 %) → gain. Au carré, pour suivre l'oreille : chaque cran de 10 %
// s'entend ; 50 % ≈ −12 dB, 10 % = −40 dB (très faible, jamais muet).
// 100 % = le plus fort possible sans grésiller : au-delà, seul le volume de l'iPhone monte.
export function gainDepuisNiveau(niveau) {
  const n = Math.min(1, Math.max(0.1, Number(niveau) || 0));
  return n * n;
}

export function reglerVolume(niveau) {
  gain = gainDepuisNiveau(niveau);
  if (sortie) sortie.gain.setTargetAtTime(gain, ctx.currentTime, 0.02);
}

export const gainActuel = () => gain;

// À appeler directement dans un geste de l'utilisateur (appui sur un bouton) :
// iOS n'autorise le son qu'à cette condition. Renvoie une promesse.
export function activer() {
  appliquerSession();
  if (!ctx) {
    const Contexte = window.AudioContext || window.webkitAudioContext;
    ctx = new Contexte({ latencyHint: 'interactive' });
    // Limiteur : évite la saturation (voix fortes, sons superposés).
    const limiteur = ctx.createDynamicsCompressor();
    limiteur.threshold.value = -1;
    limiteur.knee.value = 0;
    limiteur.ratio.value = 20;
    limiteur.attack.value = 0.002;
    limiteur.release.value = 0.1;
    sortie = ctx.createGain();
    sortie.gain.value = gain;
    sortie.connect(limiteur);
    // Écrêtage doux de sécurité : les attaques très brèves qui passent le limiteur
    // sont arrondies au lieu de grésiller.
    const doux = ctx.createWaveShaper();
    doux.curve = courbeDouce();
    doux.oversample = '4x';
    limiteur.connect(doux);
    doux.connect(ctx.destination);
  }
  return ctx.state === 'running' ? Promise.resolve() : ctx.resume();
}

export const actif = () => !!ctx && ctx.state === 'running';
export const maintenant = () => (ctx ? ctx.currentTime : 0);

function suivre(source) {
  sourcesActives.add(source);
  source.onended = () => sourcesActives.delete(source);
}

// Coupe tous les sons programmés (pause, Suivant, Précédent, Arrêt).
export function toutArreter() {
  for (const s of sourcesActives) {
    try { s.stop(); } catch (e) { /* déjà arrêté */ }
  }
  sourcesActives.clear();
  finDesVoix = 0;
}

// Linéaire jusqu'à 0,8, puis arrondi progressif jusqu'à 0,98 (jamais au-delà).
export function courbeDouce(n = 4096) {
  const courbe = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const x = (i / (n - 1)) * 2 - 1;
    const ax = Math.abs(x);
    courbe[i] = Math.sign(x) * (ax <= 0.8 ? ax : 0.8 + 0.18 * Math.tanh((ax - 0.8) / 0.18));
  }
  return courbe;
}

// --- Jeux de sons -------------------------------------------------------------

function instance(id) {
  if (!instances.has(id)) instances.set(id, instancierJeu(id, ctx, sortie, suivre));
  return instances.get(id);
}

// Jeu de sons de la séance (« bips » si inconnu).
export function choisirJeu(id) {
  idJeu = jeuParId(id).id;
}

export const jeuActuel = () => idJeu;

// Son des 3 dernières secondes.
export function bip(debut) {
  instance(idJeu).decompte(debut);
}

// Son de changement de phase, différent selon la phase qui commence.
// Renvoie l'instant où l'annonce peut commencer.
export function sonPhase(phase, debut) {
  return instance(idJeu).phase(phase, debut);
}

// Son de fin. Renvoie l'instant où « Terminé » peut commencer.
export function sonFin(debut) {
  return instance(idJeu).fin(debut);
}

// Bouton « Écouter » de l'éditeur : démonstration d'un jeu. Renvoie sa durée (s).
export function ecouterJeu(id) {
  return jouerDemo(instance(jeuParId(id).id), ctx.currentTime + 0.1);
}

export const voixDisponible = (cle) => tamponsParCle.has(cle);

// Joue une annonce (liste de clés) à partir de l'instant donné, à la suite de la
// précédente si elle n'est pas finie. Les voix absentes sont ignorées.
// Renvoie la liste des voix réellement jouées.
export function annoncer(cles, debut) {
  const liste = voixJouables(cles, voixDisponible);
  let t = Math.max(debut, finDesVoix);
  for (const cle of liste) {
    const source = ctx.createBufferSource();
    source.buffer = tamponsParCle.get(cle);
    source.connect(sortie);
    source.start(t);
    suivre(source);
    t += source.buffer.duration + PAUSE_ENTRE_VOIX;
  }
  if (liste.length) finDesVoix = t;
  return liste;
}

// --- Préparation des voix ---------------------------------------------------

// Normalisation d'un enregistrement (calcul pur, testable) :
// 1) retire les silences au début et à la fin ;
// 2) amène le niveau moyen à CIBLE_RMS, sans dépasser PIC_MAX.
export function normaliserEchantillons(mono, frequence) {
  let pic = 0;
  for (let i = 0; i < mono.length; i++) pic = Math.max(pic, Math.abs(mono[i]));
  if (pic < 1e-4) return null; // silence complet
  const seuil = pic * 0.05;
  let debut = 0;
  while (debut < mono.length && Math.abs(mono[debut]) < seuil) debut++;
  let fin = mono.length - 1;
  while (fin > debut && Math.abs(mono[fin]) < seuil) fin--;
  const marge = Math.round(0.02 * frequence);
  debut = Math.max(0, debut - marge);
  fin = Math.min(mono.length - 1, fin + marge);

  let somme = 0;
  let compte = 0;
  for (let i = debut; i <= fin; i++) {
    if (Math.abs(mono[i]) > seuil) {
      somme += mono[i] * mono[i];
      compte++;
    }
  }
  const rms = Math.sqrt(somme / Math.max(1, compte));
  const gain = Math.min(CIBLE_RMS / rms, PIC_MAX / pic);
  const resultat = new Float32Array(fin - debut + 1);
  for (let i = 0; i < resultat.length; i++) resultat[i] = mono[debut + i] * gain;
  return resultat;
}

let contexteDecodage = null;

// Décode un fichier audio (WAV, M4A…) et le normalise.
// Utilise un contexte « hors ligne » : décoder ne touche pas à la musique.
async function decoderEtNormaliser(octets) {
  if (!contexteDecodage) {
    const Hors = window.OfflineAudioContext || window.webkitOfflineAudioContext;
    contexteDecodage = new Hors(1, 1, 44100);
  }
  const decode = await contexteDecodage.decodeAudioData(octets.slice(0));
  const mono = new Float32Array(decode.length);
  for (let c = 0; c < decode.numberOfChannels; c++) {
    const canal = decode.getChannelData(c);
    for (let i = 0; i < mono.length; i++) mono[i] += canal[i] / decode.numberOfChannels;
  }
  const normalise = normaliserEchantillons(mono, decode.sampleRate);
  if (!normalise) return null;
  const tampon = new AudioBuffer({ length: normalise.length, numberOfChannels: 1, sampleRate: decode.sampleRate });
  tampon.copyToChannel(normalise, 0);
  return tampon;
}

// Oublie une voix précise (avant de la remplacer).
export function oublierId(id) {
  tamponsParId.delete(id);
}

// Oublie les voix d'une source (avant de les remplacer par un nouvel import).
export function oublierSource(source) {
  for (const id of [...tamponsParId.keys()]) if (id.startsWith(source + ':')) tamponsParId.delete(id);
}

// Prépare les sons stockés : [{ id, source: 'mac' | 'moi', cle, octets }].
// Vos enregistrements (« moi ») ont priorité sur les voix du Mac.
// Renvoie le nombre de fichiers illisibles.
export async function chargerSons(sons) {
  let illisibles = 0;
  await Promise.all(sons.map(async (son) => {
    if (tamponsParId.has(son.id)) return;
    try {
      const tampon = await decoderEtNormaliser(son.octets);
      if (tampon) tamponsParId.set(son.id, tampon);
      else illisibles++;
    } catch (e) {
      illisibles++;
      console.warn('Voix illisible', son.id, e);
    }
  }));
  const parCle = new Map();
  for (const source of ['mac', 'moi']) {
    for (const son of sons) {
      if (son.source === source && tamponsParId.has(son.id)) parCle.set(son.cle, tamponsParId.get(son.id));
    }
  }
  tamponsParCle = parCle;
  return illisibles;
}

export const nombreDeVoix = () => tamponsParCle.size;
export const sonPret = (id) => tamponsParId.has(id);

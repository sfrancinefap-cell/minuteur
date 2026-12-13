// Interface du minuteur (étape 1 : séance Tabata codée en dur).
import * as audio from './audio.js';
import * as stockage from './stockage.js';
import { MODELES } from './modeles.js';
import { VERSION } from './version.js';
import {
  construirePhases, dureeTotale, etatA, secondesAffichees, formatMinutes, effortSuivant,
  cibleSuivante, ciblePrecedente, Chrono, evenementsSonores, indiceEvenement, nombreDeTours,
  TRAVAIL,
} from './moteur.js';

const $ = (id) => document.getElementById(id);

const SEANCE = MODELES.find((m) => m.id === 'tabata');

const ANTICIPATION_MS = 250; // les sons sont programmés un peu à l'avance sur l'horloge audio
const RETARD_MAX_BIP_MS = 250; // un bip en retard est inutile : on le saute
const RETARD_MAX_PHASE_MS = 1500;
const DUREE_APPUI_LONG_MS = 1500;

const LIBELLES = {
  preparation: 'Préparez-vous',
  travail: 'Travail',
  repos: 'Repos',
  'repos-tours': 'Repos entre tours',
};

let reglages = stockage.lireReglages();
const chrono = new Chrono();
let seance = null; // { phases, evenements, prochain, termine, toursTotal }
let verrouEcran = null;
let boucleActive = false;
const journal = []; // sons programmés (sert aux tests automatisés)

// --- Petits outils -----------------------------------------------------------

function message(id, texte, type = '') {
  const el = $(id);
  el.textContent = texte;
  el.className = 'message' + (type ? ' ' + type : '');
}

function afficherEcran(nom) {
  for (const id of ['ecran-accueil', 'ecran-reglages', 'ecran-seance']) $(id).hidden = id !== 'ecran-' + nom;
  window.scrollTo(0, 0);
}

const affiche = {};
function ecrire(id, texte) {
  if (affiche[id] === texte) return;
  affiche[id] = texte;
  $(id).textContent = texte;
}

function base64VersOctets(texte) {
  const binaire = atob(texte);
  const octets = new Uint8Array(binaire.length);
  for (let i = 0; i < binaire.length; i++) octets[i] = binaire.charCodeAt(i);
  return octets.buffer;
}

// --- Écran allumé (Screen Wake Lock) ----------------------------------------

async function demanderVerrouEcran() {
  if (!('wakeLock' in navigator) || verrouEcran) return majTemoins();
  try {
    const verrou = await navigator.wakeLock.request('screen');
    verrouEcran = verrou;
    verrou.addEventListener('release', () => {
      if (verrouEcran === verrou) verrouEcran = null;
      majTemoins();
    });
  } catch (e) {
    verrouEcran = null;
    console.warn('Écran allumé refusé', e);
  }
  majTemoins();
}

function libererVerrouEcran() {
  const verrou = verrouEcran;
  verrouEcran = null;
  if (verrou) verrou.release().catch(() => {});
}

function majTemoins() {
  if (!seance) return;
  const t = [];
  if (!('wakeLock' in navigator)) t.push('⚠ écran allumé non disponible');
  else t.push(verrouEcran ? '☀ écran allumé' : "⚠ l'écran peut s'éteindre");
  if (!audio.actif() && !chrono.enPause && !seance.termine) t.push("🔇 son coupé : touchez l'écran");
  ecrire('s-temoins', t.join(' · '));
}

// --- Séance -----------------------------------------------------------------

function boutonsSeance(termine) {
  for (const id of ['s-precedent', 's-pause', 's-suivant', 's-arret']) $(id).hidden = termine;
  $('s-retour').hidden = !termine;
}

async function demarrerSeance() {
  const pret = audio.activer(); // dans le geste de l'utilisateur : iOS l'exige
  demanderVerrouEcran();
  const phases = construirePhases(SEANCE);
  seance = {
    phases,
    evenements: evenementsSonores(phases),
    prochain: 0,
    termine: false,
    toursTotal: nombreDeTours(phases),
    nbExercices: SEANCE.exercices.length,
  };
  chrono.arreter();
  boutonsSeance(false);
  afficherEcran('seance');
  rendre(etatA(phases, 0));
  try { await pret; } catch (e) { console.warn('Son non activé', e); }
  if (!seance) return; // arrêtée entre-temps
  chrono.demarrer(0);
  lancerBoucle();
}

function lancerBoucle() {
  if (boucleActive) return;
  boucleActive = true;
  requestAnimationFrame(tic);
}

// À chaque image : temps écoulé (horodatages) → sons à programmer → affichage.
function tic() {
  if (!seance || seance.termine || chrono.enPause || !chrono.demarre) {
    boucleActive = false;
    return;
  }
  const ecoule = chrono.ecoule();
  programmerSons(ecoule);
  const etat = etatA(seance.phases, ecoule);
  if (etat.termine) {
    terminer();
    boucleActive = false;
    return;
  }
  rendre(etat);
  requestAnimationFrame(tic);
}

function programmerSons(ecoule) {
  if (!audio.actif()) return; // son interrompu par le système : rien à programmer
  const evenements = seance.evenements;
  while (seance.prochain < evenements.length && evenements[seance.prochain].t <= ecoule + ANTICIPATION_MS) {
    const ev = evenements[seance.prochain++];
    const avance = ev.t - ecoule; // ms ; négatif = en retard
    const retardMax = ev.type === 'bip' ? RETARD_MAX_BIP_MS : RETARD_MAX_PHASE_MS;
    if (-avance > retardMax) continue;
    jouer(ev, audio.maintenant() + Math.max(0, avance) / 1000 + 0.02);
  }
}

function jouer(ev, quand) {
  let voix = [];
  if (ev.type === 'bip') {
    audio.bip(quand);
  } else if (ev.type === 'phase') {
    voix = audio.annoncer(ev.voix, audio.sonPhase(ev.phase, quand) + 0.05);
  } else if (ev.type === 'fin') {
    voix = audio.annoncer(ev.voix, audio.sonFin(quand) + 0.05);
  }
  journal.push({ t: ev.t, type: ev.type, voix });
  if (journal.length > 2000) journal.shift();
}

function rendre(etat) {
  const ecran = $('ecran-seance');
  if (etat.termine) {
    ecran.dataset.phase = 'fin';
    ecran.dataset.pause = '0';
    ecrire('s-libelle', 'Terminé');
    ecrire('s-tour', `Tour ${seance.toursTotal} / ${seance.toursTotal}`);
    ecrire('s-chiffres', '✓');
    $('s-chiffres').classList.remove('long');
    ecrire('s-ligne1', 'Séance terminée');
    ecrire('s-ligne2', 'Durée : ' + formatMinutes(dureeTotale(seance.phases)));
    ecrire('s-reste', '');
    ecrire('s-temoins', '');
    return;
  }
  const p = etat.phase;
  ecran.dataset.phase = p.type;
  ecran.dataset.pause = chrono.enPause ? '1' : '0';
  ecrire('s-libelle', chrono.enPause ? 'En pause' : LIBELLES[p.type]);
  ecrire('s-tour', `Tour ${p.tour} / ${seance.toursTotal}`);

  const secondes = secondesAffichees(etat.restantPhase);
  ecrire('s-chiffres', secondes < 100 ? String(secondes) : formatMinutes(etat.restantPhase));
  $('s-chiffres').classList.toggle('long', secondes >= 100);

  const prochain = effortSuivant(seance.phases, etat.indice);
  if (p.type === TRAVAIL) {
    ecrire('s-ligne1', p.nom || 'Travail');
    ecrire('s-ligne2', prochain ? 'Ensuite : ' + prochain.nom : 'Dernier effort');
  } else {
    ecrire('s-ligne1', 'Ensuite : ' + (prochain ? prochain.nom : ''));
    ecrire('s-ligne2', prochain && seance.nbExercices > 1 ? `Exercice ${prochain.exercice + 1} / ${seance.nbExercices}` : '');
  }
  ecrire('s-reste', 'Reste ' + formatMinutes(etat.restantTotal));
  majTemoins();
}

function mettreEnPause() {
  if (!seance || seance.termine || chrono.enPause || !chrono.demarre) return;
  chrono.pause();
  audio.toutArreter();
  rendre(etatA(seance.phases, chrono.ecoule()));
}

function reprendre() {
  if (!seance || !chrono.enPause) return;
  audio.activer(); // dans le geste : relance le son (nécessaire au retour dans l'app)
  demanderVerrouEcran();
  chrono.reprendre();
  seance.prochain = indiceEvenement(seance.evenements, chrono.ecoule());
  lancerBoucle();
}

// Suivant / Précédent : on recale l'heure de départ sur la phase visée.
function aller(cible) {
  if (!seance || seance.termine || !chrono.demarre) return;
  audio.toutArreter();
  chrono.allerA(cible);
  seance.prochain = indiceEvenement(seance.evenements, cible);
  if (chrono.enPause) {
    const etat = etatA(seance.phases, chrono.ecoule());
    if (etat.termine) terminer();
    else rendre(etat);
  }
}

function terminer() {
  seance.termine = true;
  boutonsSeance(true);
  rendre(etatA(seance.phases, dureeTotale(seance.phases)));
  libererVerrouEcran();
}

function arreterSeance() {
  audio.toutArreter();
  chrono.arreter();
  seance = null;
  libererVerrouEcran();
  afficherEcran('accueil');
}

function initialiserAppuiLong() {
  const bouton = $('s-arret');
  let debut = null;
  let image = 0;
  const annuler = () => {
    debut = null;
    cancelAnimationFrame(image);
    bouton.style.setProperty('--progression', '0');
  };
  const avancer = () => {
    if (debut === null) return;
    const p = Math.min(1, (performance.now() - debut) / DUREE_APPUI_LONG_MS);
    bouton.style.setProperty('--progression', String(p));
    if (p >= 1) {
      annuler();
      arreterSeance();
    } else {
      image = requestAnimationFrame(avancer);
    }
  };
  bouton.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    try { bouton.setPointerCapture(e.pointerId); } catch (err) { /* sans importance */ }
    debut = performance.now();
    avancer();
  });
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) bouton.addEventListener(type, annuler);
  bouton.addEventListener('contextmenu', (e) => e.preventDefault());
}

// --- Son : test et voix ------------------------------------------------------

async function testerSon(idMessage) {
  const pret = audio.activer(); // dans le geste de l'utilisateur
  try {
    await pret;
  } catch (e) {
    message(idMessage, 'Le son n\'a pas pu démarrer : réessayez.', 'erreur');
    return;
  }
  const t = audio.maintenant() + 0.1;
  audio.bip(t);
  const voix = audio.annoncer(['travail'], t + 0.4);
  if (voix.length) message(idMessage, 'Bip puis « Travail ». La musique doit continuer.', 'ok');
  else message(idMessage, 'Bip joué. Aucune voix importée : Réglages > Importer le fichier de voix.');
}

function majEtatVoix() {
  const n = audio.nombreDeVoix();
  const nom = reglages.voixSysteme ? ` (voix « ${reglages.voixSysteme} »)` : '';
  $('voix-etat').textContent = n ? `${n} voix prêtes${nom}.` : 'Aucune voix importée.';
  if (!n) message('message-accueil', 'Aucune voix importée : seuls les bips seront joués. Réglages > Importer le fichier de voix.');
  else if ($('message-accueil').textContent.startsWith('Aucune voix')) message('message-accueil', '');
}

async function chargerVoix() {
  try {
    const illisibles = await audio.chargerSons(await stockage.lireSons());
    if (illisibles) message('message-voix', `${illisibles} voix illisible(s).`, 'erreur');
  } catch (e) {
    console.warn('Voix non chargées', e);
  }
  majEtatVoix();
}

async function importerVoix(fichier) {
  message('message-voix', 'Import en cours…');
  let sons;
  try {
    const donnees = JSON.parse(await fichier.text());
    if (donnees?.format !== 'minuteur-voix' || !Array.isArray(donnees.voix)) throw new Error('format');
    sons = donnees.voix
      .filter((v) => v && typeof v.cle === 'string' && typeof v.audio === 'string')
      .map((v) => ({
        id: 'mac:' + v.cle,
        source: 'mac',
        cle: v.cle,
        texte: String(v.texte || v.cle),
        type: String(v.type || ''),
        octets: base64VersOctets(v.audio),
      }));
    if (!sons.length) throw new Error('vide');
    reglages.voixSysteme = String(donnees.voixSysteme || '');
  } catch (e) {
    message('message-voix', "Ce fichier n'est pas un fichier de voix du Minuteur (voix-minuteur.json).", 'erreur');
    return;
  }
  try {
    await stockage.remplacerSons('mac', sons);
    stockage.demanderConservation();
    stockage.ecrireReglages(reglages);
    audio.oublierSource('mac');
    const illisibles = await audio.chargerSons(await stockage.lireSons());
    const lisibles = sons.length - illisibles;
    if (illisibles) message('message-voix', `${lisibles} voix importées, ${illisibles} illisible(s).`, 'erreur');
    else message('message-voix', `✓ ${lisibles} voix importées.`, 'ok');
  } catch (e) {
    message('message-voix', "L'import a échoué : " + (e && e.message ? e.message : e), 'erreur');
  }
  majEtatVoix();
}

// --- Réglages -----------------------------------------------------------------

function initialiserReglages() {
  const curseur = $('volume');
  const majVolume = () => { $('volume-valeur').textContent = Math.round(reglages.volume * 100) + ' %'; };
  curseur.value = String(reglages.volume);
  majVolume();
  curseur.addEventListener('input', () => {
    reglages.volume = Number(curseur.value);
    audio.reglerVolume(reglages.volume);
    stockage.ecrireReglages(reglages);
    majVolume();
  });

  for (const radio of document.querySelectorAll('input[name="mode"]')) {
    radio.checked = radio.value === reglages.mode;
    radio.addEventListener('change', () => {
      reglages.mode = radio.value;
      audio.reglerMode(reglages.mode);
      stockage.ecrireReglages(reglages);
      message('message-reglages', `Mode « ${radio.value} » choisi : appuyez sur « Tester le son ».`);
    });
  }
  if (!audio.sessionAudioDisponible()) {
    $('info-session').textContent = 'Ce navigateur ne propose pas ce réglage (il ne sert que sur iPhone).';
  }

  $('fichier-voix').addEventListener('change', (e) => {
    const fichier = e.target.files && e.target.files[0];
    e.target.value = '';
    if (fichier) importerVoix(fichier);
  });
}

// --- Démarrage de l'app ------------------------------------------------------

function initialiser() {
  for (const el of document.querySelectorAll('.version')) el.textContent = VERSION;

  const ex = SEANCE.exercices[0];
  $('seance-nom').textContent = SEANCE.nom;
  $('seance-resume').textContent = `${ex.nom} · ${ex.effort} s d'effort / ${ex.repos} s de repos × ${SEANCE.tours} tours · `
    + `${formatMinutes(dureeTotale(construirePhases(SEANCE)))} (dont ${SEANCE.preparation} s de préparation)`;

  audio.reglerVolume(reglages.volume);
  audio.reglerMode(reglages.mode); // avant tout son : mode qui se mélange à la musique

  initialiserReglages();
  initialiserAppuiLong();

  $('btn-demarrer').addEventListener('click', demarrerSeance);
  $('btn-tester').addEventListener('click', () => testerSon('message-accueil'));
  $('btn-tester-reglages').addEventListener('click', () => testerSon('message-reglages'));
  $('btn-reglages').addEventListener('click', () => afficherEcran('reglages'));
  $('btn-retour-reglages').addEventListener('click', () => afficherEcran('accueil'));

  $('s-pause').addEventListener('click', () => (chrono.enPause ? reprendre() : mettreEnPause()));
  $('s-suivant').addEventListener('click', () => seance && aller(cibleSuivante(seance.phases, chrono.ecoule())));
  $('s-precedent').addEventListener('click', () => seance && aller(ciblePrecedente(seance.phases, chrono.ecoule())));
  $('s-retour').addEventListener('click', arreterSeance);

  // Son coupé par le système pendant la séance : un appui sur l'écran le relance.
  $('ecran-seance').addEventListener('pointerdown', () => {
    if (seance && !audio.actif()) audio.activer();
  });

  // Quitter l'app met la séance en pause ; au retour, on redemande l'écran allumé.
  document.addEventListener('visibilitychange', () => {
    if (!seance) return;
    if (document.visibilityState === 'hidden') mettreEnPause();
    else if (!seance.termine) demanderVerrouEcran();
  });
  window.addEventListener('pagehide', mettreEnPause);

  if (new URLSearchParams(location.search).has('test')) {
    window.minuteurTest = { journal, chrono, etat: () => seance && etatA(seance.phases, chrono.ecoule()) };
  }

  chargerVoix();
}

initialiser();

// Interface du minuteur : liste des séances, éditeur, séance en cours, réglages.
import * as audio from './audio.js';
import { JEUX, jeuParId } from './sons.js';
import * as stockage from './stockage.js';
import { enregistrer, enregistrementPossible } from './enregistrement.js';
import { creerSauvegarde, lireFichierImporte, fusionnerSeances, nomFichierSauvegarde, dateLisible } from './sauvegarde.js';
import { MODELES } from './modeles.js';
import {
  aInscrire, creerInscription, normaliserInscription, inscrire, retirer, fusionnerHistorique, cleJour, grilleMois,
  etatsDesJours, resumeMois, duJour, formatDuree, formatTemps, titreMois, titreJour, heure,
} from './historique.js';
import { VERSION } from './version.js';
import {
  construirePhases, dureeTotale, etatA, secondesAffichees, formatMinutes, effortSuivant,
  cibleSuivante, ciblePrecedente, Chrono, evenementsSonores, indiceEvenement, nombreDeTours,
  cleExercice, TRAVAIL, aVenir,
} from './moteur.js';
import {
  normaliserSeance, seanceVide, depuisModele, seancesInitiales, dupliquer, dureeSeance, resumeSeance,
  nouvelId, insererApres, LIMITE_SECONDES, LIMITE_TOURS,
} from './seances.js';

const $ = (id) => document.getElementById(id);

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
let seances = []; // séances enregistrées sur l'appareil
let sonsStockes = []; // voix du Mac et vos enregistrements
let historique = stockage.lireHistorique().map(normaliserInscription).filter(Boolean); // calendrier de suivi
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
  for (const id of ['ecran-accueil', 'ecran-editeur', 'ecran-reglages', 'ecran-suivi', 'ecran-seance']) $(id).hidden = id !== 'ecran-' + nom;
  window.scrollTo(0, 0);
}

const affiche = {};
function ecrire(id, texte) {
  if (affiche[id] === texte) return;
  affiche[id] = texte;
  $(id).textContent = texte;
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
  else if (!verrouEcran && !seance.termine) t.push("⚠ l'écran peut s'éteindre");
  if (!audio.actif() && !chrono.enPause && !seance.termine) t.push("🔇 son coupé : touchez l'écran");
  ecrire('s-temoins', t.join(' · '));
}

// --- Séance -----------------------------------------------------------------

function boutonsSeance(termine) {
  ouvrirVolume(false);
  for (const id of ['s-precedent', 's-pause', 's-suivant', 's-arret', 's-volume']) $(id).hidden = termine;
  $('s-retour').hidden = !termine;
}

// Barre de volume de la séance : elle prend la place de « Maintenir pour arrêter »
// et se referme seule après 4 s sans appui. La séance continue pendant ce temps.
const DELAI_BARRE_VOLUME_MS = 4000;
let fermetureVolume = null;

function ouvrirVolume(ouvrir) {
  clearTimeout(fermetureVolume);
  fermetureVolume = null;
  $('s-barre-volume').hidden = !ouvrir;
  $('s-arret').hidden = ouvrir || !seance || seance.termine;
  $('s-volume').setAttribute('aria-expanded', String(ouvrir));
  if (ouvrir) {
    afficherNiveau();
    fermetureVolume = setTimeout(() => ouvrirVolume(false), DELAI_BARRE_VOLUME_MS);
  }
}

// − ou + : nouveau volume tout de suite, et le son du 3-2-1 de la séance pour l'entendre.
function changerNiveau(sens) {
  reglerNiveau(reglages.niveau + sens * 0.1);
  ouvrirVolume(true);
  audio.activer() // dans le geste de l'utilisateur
    .then(() => audio.bip(audio.maintenant() + 0.03))
    .catch(() => {});
}

async function demarrerSeance(seanceChoisie) {
  const pret = audio.activer(); // dans le geste de l'utilisateur : iOS l'exige
  demanderVerrouEcran();
  const choisie = normaliserSeance(seanceChoisie);
  audio.choisirJeu(choisie.sons);
  const phases = construirePhases(choisie);
  seance = {
    phases,
    evenements: evenementsSonores(phases),
    prochain: 0,
    termine: false,
    toursTotal: nombreDeTours(phases),
    nbExercices: choisie.exercices.length,
    idHistorique: nouvelId(), // une même séance = une seule ligne au calendrier, mise à jour
    seanceId: choisie.id,
    nom: choisie.nom,
    debut: null, // heure de départ réelle
    inscrite: false,
  };
  majBandeau();
  chrono.arreter();
  $('s-case-exercice').classList.toggle('vide', seance.nbExercices < 2);
  boutonsSeance(false);
  afficherEcran('seance');
  rendre(etatA(phases, 0));
  try { await pret; } catch (e) { console.warn('Son non activé', e); }
  if (!seance) return; // arrêtée entre-temps
  chrono.demarrer(0);
  seance.debut = new Date();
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
  journal.push({ t: ev.t, type: ev.type, voix, jeu: audio.jeuActuel() });
  if (journal.length > 2000) journal.shift();
}

// Anneau : la part restante de la phase (1 = pleine, 0 = vide), calculée
// à partir du même temps écoulé que les chiffres.
const CIRCONFERENCE = 2 * Math.PI * 46; // rayon du cercle dans index.html
let arcAffiche = null;
function majArc(fraction) {
  const f = Math.round(Math.min(1, Math.max(0, fraction)) * 1000) / 1000;
  if (f === arcAffiche) return;
  arcAffiche = f;
  const arc = $('s-arc');
  arc.style.strokeDasharray = `${CIRCONFERENCE} ${CIRCONFERENCE}`;
  arc.style.strokeDashoffset = String((f - 1) * CIRCONFERENCE); // la partie vide avance dans le sens des aiguilles
  arc.style.visibility = f > 0 ? '' : 'hidden';
}

// Pastille sous l'anneau, dans les 10 dernières secondes de l'effort :
// « ENSUITE Squats », ou « Dernier effort ». Sa place est réservée : l'anneau ne bouge pas.
function afficherAVenir(info) {
  $('s-a-venir').hidden = !info;
  if (!info) return;
  ecrire('s-a-venir-titre', info.dernier ? '' : 'Ensuite');
  ecrire('s-a-venir-nom', info.dernier ? 'Dernier effort' : info.nom);
}

function rendre(etat) {
  const ecran = $('ecran-seance');
  const n = seance.nbExercices;
  if (etat.termine) {
    ecran.dataset.phase = 'fin';
    ecran.dataset.pause = '0';
    ecrire('s-libelle', 'Terminé');
    ecrire('s-reste', '0:00');
    ecrire('s-tour', `${seance.toursTotal} / ${seance.toursTotal}`);
    ecrire('s-exercice', `${n} / ${n}`);
    ecrire('s-chiffres', '✓');
    $('s-chiffres').classList.remove('long');
    majArc(1);
    ecrire('s-prefixe', '');
    ecrire('s-nom', 'Séance terminée');
    afficherAVenir(null);
    ecrire('s-ligne2', 'Durée : ' + formatMinutes(dureeTotale(seance.phases)) + (seance.inscrite ? ' · inscrite au calendrier' : ''));
    ecrire('s-temoins', '');
    return;
  }
  const p = etat.phase;
  ecran.dataset.phase = p.type;
  ecran.dataset.pause = chrono.enPause ? '1' : '0';
  ecrire('s-libelle', chrono.enPause ? 'En pause' : LIBELLES[p.type]);
  ecrire('s-reste', formatMinutes(etat.restantTotal));
  ecrire('s-tour', `${p.tour} / ${seance.toursTotal}`);
  ecrire('s-exercice', `${p.exercice + 1} / ${n}`);

  const secondes = secondesAffichees(etat.restantPhase);
  ecrire('s-chiffres', secondes < 100 ? String(secondes) : formatMinutes(etat.restantPhase));
  $('s-chiffres').classList.toggle('long', secondes >= 100);
  majArc(etat.restantPhase / p.duree);

  const prochain = effortSuivant(seance.phases, etat.indice);
  ecrire('s-ligne2', '');
  if (p.type === TRAVAIL) {
    ecrire('s-prefixe', '');
    ecrire('s-nom', p.nom || 'Travail');
  } else {
    ecrire('s-prefixe', prochain ? 'Ensuite : ' : '');
    ecrire('s-nom', prochain ? prochain.nom : '');
  }
  afficherAVenir(aVenir(seance.phases, etat.indice, etat.restantPhase, seance.nbExercices < 2));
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

// Calendrier : inscrit (ou met à jour) la séance en cours. Le temps fait est le
// temps réellement passé, sans les pauses ; moins d'une minute et pas terminée : rien.
function inscrireSeance(terminee) {
  if (!seance || !seance.debut) return;
  const faitMs = chrono.tempsActif();
  if (!aInscrire(faitMs, terminee)) return;
  historique = inscrire(historique, creerInscription({
    id: seance.idHistorique, seanceId: seance.seanceId, nom: seance.nom, debut: seance.debut,
    prevueMs: dureeTotale(seance.phases), faitMs, terminee,
  }));
  stockage.ecrireHistorique(historique);
  seance.inscrite = true;
}

// Quitter l'app pendant une séance : pause, et inscription provisoire (si iOS
// ferme l'app, la séance reste au calendrier ; elle est mise à jour au retour).
function quitterApp() {
  if (!seance || seance.termine) return;
  mettreEnPause();
  inscrireSeance(false);
}

function terminer() {
  seance.termine = true;
  inscrireSeance(true);
  boutonsSeance(true);
  rendre(etatA(seance.phases, dureeTotale(seance.phases)));
  libererVerrouEcran();
}

function arreterSeance() {
  if (seance && !seance.termine) inscrireSeance(false);
  ouvrirVolume(false);
  audio.toutArreter();
  chrono.arreter();
  seance = null;
  libererVerrouEcran();
  afficherEcran('accueil');
  afficherListe();
  majBandeau();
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
  audio.choisirJeu('bips'); // le test du son garde les Bips ; chaque séance remet son propre jeu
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

async function rechargerSons() {
  sonsStockes = await stockage.lireSons();
  return audio.chargerSons(sonsStockes);
}

async function chargerVoix() {
  try {
    const illisibles = await rechargerSons();
    if (illisibles) message('message-voix', `${illisibles} voix illisible(s).`, 'erreur');
  } catch (e) {
    console.warn('Voix non chargées', e);
  }
  majEtatVoix();
}

// Import d'un fichier : fichier de voix (fabriqué sur le Mac) ou sauvegarde.
async function importerFichier(fichier, idMessage) {
  message(idMessage, 'Import en cours…');
  let lu;
  try {
    lu = lireFichierImporte(await fichier.text());
  } catch (e) {
    message(idMessage, "Ce fichier n'est ni un fichier de voix (voix-minuteur.json) ni une sauvegarde du Minuteur.", 'erreur');
    return;
  }
  let bilan = null;
  try {
    if (lu.type === 'voix') {
      await stockage.remplacerSons('mac', lu.sons); // un nouveau fichier de voix remplace l'ancien
      audio.oublierSource('mac');
    } else {
      for (const son of lu.sons) {
        await stockage.ecrireSon(son);
        audio.oublierId(son.id);
      }
      bilan = fusionnerSeances(seances, lu.seances);
      seances = bilan.seances;
      enregistrerSeances();
      afficherListe();
      const calendrier = fusionnerHistorique(historique, lu.historique);
      historique = calendrier.historique;
      stockage.ecrireHistorique(historique);
      bilan.calendrier = lu.historique.length ? ` ${calendrier.ajoutees} ajoutée(s) au calendrier,` : '';
    }
    if (lu.voixSysteme) reglages.voixSysteme = lu.voixSysteme;
    stockage.ecrireReglages(reglages);
    stockage.demanderConservation();
    const illisibles = await rechargerSons();
    const voix = `${lu.sons.length - illisibles} voix`;
    let texte = `✓ ${voix} importées.`;
    if (lu.type === 'sauvegarde') {
      const quand = dateLisible(lu.date);
      const ajout = bilan.ajoutees
        ? `Ajoutée(s) : ${bilan.nomsAjoutes.map((n) => `« ${n} »`).join(', ')}.`
        : 'Aucune nouvelle séance : celles du fichier étaient déjà là.';
      texte = `✓ Sauvegarde${quand ? ' du ' + quand : ''}. ${ajout} ${bilan.remplacees} mise(s) à jour,${bilan.calendrier} ${voix} importées.`;
    }
    message(idMessage, texte + (illisibles ? ` ${illisibles} illisible(s).` : ''), illisibles ? 'erreur' : 'ok');
  } catch (e) {
    message(idMessage, "L'import a échoué : " + (e && e.message ? e.message : e), 'erreur');
  }
  majEtatVoix();
}

// Export : sur iPhone, la feuille de partage s'ouvre (AirDrop, Enregistrer dans
// Fichiers) ; ailleurs, le fichier est téléchargé.
// Tout est préparé sans attendre, pour rester dans le geste de l'utilisateur.
function exporter() {
  const nom = nomFichierSauvegarde();
  const contenu = JSON.stringify(creerSauvegarde(seances, sonsStockes, VERSION, reglages.voixSysteme || '', new Date(), historique));
  const fichier = new File([contenu], nom, { type: 'application/json' });
  const resume = `${seances.length} séance(s), ${historique.length} au calendrier, ${sonsStockes.length} voix`;
  const tactile = window.matchMedia('(pointer: coarse)').matches;
  if (tactile && navigator.canShare && navigator.canShare({ files: [fichier] })) {
    navigator.share({ files: [fichier] })
      .then(() => message('message-sauvegarde', `✓ ${nom} partagé (${resume}).`, 'ok'))
      .catch((e) => {
        if (e && e.name === 'AbortError') message('message-sauvegarde', 'Export annulé.');
        else telecharger(fichier, resume);
      });
    return;
  }
  telecharger(fichier, resume);
}

function telecharger(fichier, resume) {
  const url = URL.createObjectURL(fichier);
  const lien = document.createElement('a');
  lien.href = url;
  lien.download = fichier.name;
  document.body.append(lien);
  lien.click();
  lien.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
  message('message-sauvegarde', `✓ ${fichier.name} téléchargé (${resume}).`, 'ok');
}

// --- Réglages -----------------------------------------------------------------

// Volume des sons de l'app : un seul réglage, modifiable dans Réglages et pendant la séance.
function afficherNiveau() {
  const pct = Math.round(reglages.niveau * 100);
  $('volume').value = String(reglages.niveau);
  $('volume-valeur').textContent = pct + ' %';
  $('s-volume-valeur').textContent = `Volume ${pct} %`;
  $('s-moins').disabled = reglages.niveau <= stockage.NIVEAU_MIN;
  $('s-plus').disabled = reglages.niveau >= stockage.NIVEAU_MAX;
}

function reglerNiveau(n) {
  reglages.niveau = stockage.bornerNiveau(n);
  audio.reglerVolume(reglages.niveau);
  stockage.ecrireReglages(reglages);
  afficherNiveau();
}

function initialiserReglages() {
  afficherNiveau();
  $('volume').addEventListener('input', () => reglerNiveau(Number($('volume').value)));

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

  for (const [idChamp, idMessage] of [['fichier-voix', 'message-voix'], ['fichier-sauvegarde', 'message-sauvegarde']]) {
    $(idChamp).addEventListener('change', (e) => {
      const fichier = e.target.files && e.target.files[0];
      e.target.value = '';
      if (fichier) importerFichier(fichier, idMessage);
    });
  }
  $('btn-exporter').addEventListener('click', exporter);
}

// --- Liste des séances ------------------------------------------------------

function enregistrerSeances() {
  stockage.ecrireSeances(seances);
  stockage.demanderConservation();
}

function bouton(texte, classes, action, id) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'btn ' + classes;
  b.textContent = texte;
  b.dataset.action = action;
  b.dataset.id = id;
  return b;
}

function afficherListe() {
  $('liste-seances').replaceChildren(...seances.map((s) => {
    const li = document.createElement('li');
    li.className = 'carte';
    const titre = document.createElement('h3');
    titre.textContent = s.nom;
    const resume = document.createElement('p');
    resume.className = 'resume';
    resume.textContent = resumeSeance(s);
    const texte = document.createElement('div');
    texte.append(titre, resume);
    const jouer = document.createElement('button');
    jouer.type = 'button';
    jouer.className = 'btn-jouer';
    jouer.dataset.action = 'demarrer';
    jouer.dataset.id = s.id;
    jouer.setAttribute('aria-label', 'Démarrer ' + s.nom);
    jouer.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 4.5v15l12.5-7.5z"/></svg>';
    const ligne = document.createElement('div');
    ligne.className = 'carte-l1';
    ligne.append(texte, jouer);
    const actions = document.createElement('div');
    actions.className = 'actions';
    actions.append(
      bouton('Modifier', 'btn-secondaire', 'modifier', s.id),
      bouton('Dupliquer', 'btn-secondaire', 'dupliquer', s.id),
      bouton('Supprimer', 'btn-secondaire btn-danger', 'supprimer', s.id),
    );
    li.append(ligne, actions);
    return li;
  }));
  $('liste-vide').hidden = seances.length > 0;
}

function initialiserListe() {
  $('liste-seances').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-action]');
    if (!b) return;
    const i = seances.findIndex((s) => s.id === b.dataset.id);
    if (i === -1) return;
    const s = seances[i];
    if (b.dataset.action === 'demarrer') {
      demarrerSeance(s);
    } else if (b.dataset.action === 'modifier') {
      ouvrirEditeur(s, false);
    } else if (b.dataset.action === 'dupliquer') {
      seances.splice(i + 1, 0, dupliquer(s));
      enregistrerSeances();
      afficherListe();
      message('message-accueil', `✓ « ${s.nom} » dupliquée.`, 'ok');
    } else if (b.dataset.action === 'supprimer') {
      if (!confirm(`Supprimer la séance « ${s.nom} » ?`)) return;
      seances.splice(i, 1);
      enregistrerSeances();
      afficherListe();
      message('message-accueil', `« ${s.nom} » supprimée.`);
    }
  });

  // Nouvelle séance : vide, ou à partir d'un modèle.
  $('choix-modeles').append(
    bouton('Séance vide', 'btn-secondaire', 'nouvelle', ''),
    ...MODELES.map((m) => bouton(m.nom, 'btn-secondaire', 'nouvelle', m.id)),
  );
  $('btn-nouvelle').addEventListener('click', () => {
    const ouvrir = $('choix-nouvelle').hidden;
    $('choix-nouvelle').hidden = !ouvrir;
    $('btn-nouvelle').setAttribute('aria-expanded', String(ouvrir));
  });
  $('choix-modeles').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-action="nouvelle"]');
    if (!b) return;
    $('choix-nouvelle').hidden = true;
    $('btn-nouvelle').setAttribute('aria-expanded', 'false');
    ouvrirEditeur(b.dataset.id ? depuisModele(b.dataset.id) : seanceVide(), true);
  });
}

// --- Calendrier de suivi -----------------------------------------------------

let moisAffiche = null; // { annee, mois (0 à 11) }
let jourChoisi = null; // « AAAA-MM-JJ »

function ouvrirSuivi() {
  const maintenant = new Date();
  moisAffiche = { annee: maintenant.getFullYear(), mois: maintenant.getMonth() };
  jourChoisi = cleJour(maintenant);
  message('message-suivi', '');
  afficherEcran('suivi');
  afficherSuivi();
}

function changerMois(decalage) {
  const d = new Date(moisAffiche.annee, moisAffiche.mois + decalage, 1);
  moisAffiche = { annee: d.getFullYear(), mois: d.getMonth() };
  const maintenant = new Date();
  const moisCourant = maintenant.getFullYear() === moisAffiche.annee && maintenant.getMonth() === moisAffiche.mois;
  jourChoisi = moisCourant ? cleJour(maintenant) : null;
  message('message-suivi', '');
  afficherSuivi();
}

const pluriel = (n, mot) => `${n} ${mot}${n > 1 ? 's' : ''}`;

function afficherSuivi() {
  const { annee, mois } = moisAffiche;
  $('mois-titre').textContent = titreMois(annee, mois);
  const resume = resumeMois(historique, annee, mois);
  $('mois-nombre').textContent = String(resume.nombre);
  $('mois-nombre-texte').textContent = resume.nombre > 1 ? 'séances' : 'séance';
  $('mois-duree').textContent = formatDuree(resume.fait);

  const etats = etatsDesJours(historique);
  const aujourdhui = cleJour(new Date());
  $('grille-jours').replaceChildren(...grilleMois(annee, mois).map((c) => {
    const nombre = document.createElement('span');
    nombre.textContent = String(c.jour);
    if (!c.dansLeMois) {
      const vide = document.createElement('span');
      vide.className = 'jour hors';
      vide.setAttribute('aria-hidden', 'true');
      vide.append(nombre);
      return vide;
    }
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'jour';
    b.dataset.cle = c.cle;
    const etat = etats.get(c.cle);
    if (etat) b.classList.add(etat);
    if (c.cle === aujourdhui) b.classList.add('aujourdhui');
    if (c.cle === jourChoisi) b.classList.add('choisi');
    b.setAttribute('aria-pressed', String(c.cle === jourChoisi));
    const n = duJour(historique, c.cle).length;
    b.setAttribute('aria-label', titreJour(c.cle) + (n ? ' : ' + pluriel(n, 'séance') : ''));
    b.append(nombre);
    return b;
  }));

  const liste = jourChoisi ? duJour(historique, jourChoisi) : [];
  $('jour-titre').hidden = !jourChoisi;
  $('jour-titre').textContent = jourChoisi ? titreJour(jourChoisi) : '';
  $('jour-vide').textContent = !jourChoisi ? 'Touchez un jour pour voir le détail.' : liste.length ? '' : 'Aucune séance ce jour-là.';
  $('jour-liste').replaceChildren(...liste.map(ligneSuivi));
}

function ligneSuivi(x) {
  const li = document.createElement('li');
  li.className = 'ligne-suivi';
  li.dataset.id = x.id;
  const tete = document.createElement('button');
  tete.type = 'button';
  tete.className = 'ligne-tete';
  tete.setAttribute('aria-expanded', 'false');
  const h = document.createElement('span');
  h.className = 'l-heure';
  h.textContent = heure(x.debut);
  const nom = document.createElement('span');
  nom.className = 'l-nom';
  nom.textContent = x.nom;
  const temps = document.createElement('small');
  temps.textContent = x.terminee ? formatTemps(x.fait) : `${formatTemps(x.fait)} sur ${formatTemps(x.prevue)}`;
  nom.append(temps);
  const etat = document.createElement('span');
  etat.className = 'l-etat ' + (x.terminee ? 'terminee' : 'arretee');
  etat.textContent = x.terminee ? '✓ terminée' : 'arrêtée';
  tete.append(h, nom, etat);
  const actions = document.createElement('div');
  actions.className = 'ligne-actions';
  actions.hidden = true;
  const supprimer = bouton('Supprimer du calendrier', 'btn-petit btn-danger', 'retirer-suivi', x.id);
  actions.append(supprimer);
  li.append(tete, actions);
  return li;
}

function initialiserSuivi() {
  $('btn-suivi').addEventListener('click', ouvrirSuivi);
  $('btn-retour-suivi').addEventListener('click', () => afficherEcran('accueil'));
  $('mois-precedent').addEventListener('click', () => changerMois(-1));
  $('mois-suivant').addEventListener('click', () => changerMois(1));
  $('grille-jours').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-cle]');
    if (!b) return;
    jourChoisi = b.dataset.cle;
    message('message-suivi', '');
    afficherSuivi();
  });
  $('jour-liste').addEventListener('click', (e) => {
    const tete = e.target.closest('.ligne-tete');
    if (tete) {
      const ouverte = tete.getAttribute('aria-expanded') === 'true';
      tete.setAttribute('aria-expanded', String(!ouverte));
      tete.nextElementSibling.hidden = ouverte;
      return;
    }
    const b = e.target.closest('button[data-action="retirer-suivi"]');
    if (!b) return;
    const x = historique.find((y) => y.id === b.dataset.id);
    if (!x || !confirm(`Retirer « ${x.nom} » de ${heure(x.debut)} du calendrier ?`)) return;
    historique = retirer(historique, x.id);
    stockage.ecrireHistorique(historique);
    afficherSuivi();
    message('message-suivi', `« ${x.nom} » retirée du calendrier.`);
  });
}

// --- Éditeur de séance -------------------------------------------------------

const BORNES = {
  preparation: [0, LIMITE_SECONDES],
  tours: [1, LIMITE_TOURS],
  reposEntreTours: [0, LIMITE_SECONDES],
  effort: [1, LIMITE_SECONDES],
  repos: [0, LIMITE_SECONDES],
};

let brouillon = null; // copie de travail de la séance modifiée
let brouillonNouveau = false;
let brouillonInitial = '';
let enregistrementEnCours = null; // { index, cle, ctrl }

// Boutons − / + : à la seconde près (on peut aussi taper la valeur).
const pas = (champ, nom) => `
  <div class="pas">
    <button class="pas-btn" type="button" data-pas="-1" aria-label="${nom} : moins 1 seconde">−</button>
    <input class="pas-valeur" type="text" inputmode="numeric" pattern="[0-9]*" data-champ="${champ}" aria-label="${nom} en secondes">
    <span class="unite">s</span>
    <button class="pas-btn" type="button" data-pas="1" aria-label="${nom} : plus 1 seconde">+</button>
  </div>`;

const MODELE_EXERCICE = `
  <div class="ed-ex-tete">
    <span class="ed-num"></span>
    <input class="saisie ed-ex-nom" type="text" data-champ="nom" list="noms-exercices" placeholder="Nom de l'exercice"
      autocomplete="off" autocapitalize="sentences" enterkeyhint="done" maxlength="40" aria-label="Nom de l'exercice">
  </div>
  <div class="ed-ex-voix">
    <span class="ed-voix-etat"></span>
    <button class="btn btn-petit" type="button" data-action="enregistrer"></button>
    <button class="btn btn-petit" type="button" data-action="ecouter">▶ Écouter</button>
  </div>
  <div class="reglage">${'<span>Effort</span>' + pas('effort', 'Effort')}</div>
  <div class="reglage">${'<span>Repos</span>' + pas('repos', 'Repos')}</div>
  <div class="ed-ex-actions">
    <button class="btn btn-petit btn-secondaire btn-inserer" type="button" data-action="inserer" aria-label="Ajouter un exercice après celui-ci">+</button>
    <button class="btn btn-petit btn-secondaire" type="button" data-action="monter">↑ Haut</button>
    <button class="btn btn-petit btn-secondaire" type="button" data-action="descendre">↓ Bas</button>
    <button class="btn btn-petit btn-secondaire btn-danger" type="button" data-action="retirer">Retirer</button>
  </div>`;

const champGlobal = (champ) => $('ecran-editeur').querySelector(`.reglage-global [data-champ="${champ}"]`);

function ouvrirEditeur(s, nouvelle) {
  brouillon = JSON.parse(JSON.stringify(s));
  brouillon.sons = jeuParId(brouillon.sons).id;
  brouillonNouveau = nouvelle;
  brouillonInitial = JSON.stringify(brouillon);
  arreterEcouteJeu();
  $('ed-sons').value = brouillon.sons;
  $('ed-titre').textContent = nouvelle ? 'Nouvelle séance' : 'Modifier';
  $('ed-nom').value = brouillon.nom;
  for (const champ of ['preparation', 'tours', 'reposEntreTours']) champGlobal(champ).value = String(brouillon[champ]);
  message('message-editeur', '');
  majListeNoms();
  afficherExercices();
  afficherEcran('editeur');
}

function afficherExercices() {
  const n = brouillon.exercices.length;
  $('ed-exercices').replaceChildren(...brouillon.exercices.map((ex, i) => {
    const li = document.createElement('li');
    li.className = 'ed-ex';
    li.dataset.index = String(i);
    li.innerHTML = MODELE_EXERCICE;
    li.querySelector('.ed-num').textContent = String(i + 1);
    li.querySelector('[data-champ="nom"]').value = ex.nom;
    li.querySelector('[data-champ="effort"]').value = String(ex.effort);
    li.querySelector('[data-champ="repos"]').value = String(ex.repos);
    li.querySelector('[data-action="monter"]').disabled = i === 0;
    li.querySelector('[data-action="descendre"]').disabled = i === n - 1;
    li.querySelector('[data-action="retirer"]').disabled = n === 1;
    return li;
  }));
  majVoixEditeur();
  majTotal();
}

function majTotal() {
  $('ed-total').textContent = formatMinutes(dureeSeance(normaliserSeance(brouillon)));
}

const lireEntier = (texte) => {
  const n = parseInt(String(texte).replace(/\D/g, ''), 10);
  return Number.isFinite(n) ? n : 0;
};

// Champ modifié → copie de travail. « formater » réécrit la valeur bornée dans le champ.
function majChamp(champ, formater) {
  const li = champ.closest('li[data-index]');
  const cible = li ? brouillon.exercices[Number(li.dataset.index)] : brouillon;
  const nom = champ.dataset.champ;
  if (nom === 'nom') {
    cible.nom = champ.value;
    majVoixExercice(li);
    return;
  }
  const [min, max] = BORNES[nom];
  const valeur = Math.min(max, Math.max(min, lireEntier(champ.value)));
  cible[nom] = valeur;
  if (formater) champ.value = String(valeur);
  majTotal();
}

function majListeNoms() {
  const noms = new Map();
  for (const son of sonsStockes) if (son.cle.startsWith('ex-') && !noms.has(son.cle)) noms.set(son.cle, son.texte);
  $('noms-exercices').replaceChildren(...[...noms.values()].sort((a, b) => a.localeCompare(b, 'fr')).map((texte) => {
    const option = document.createElement('option');
    option.value = texte;
    return option;
  }));
}

function majVoixEditeur() {
  if (!brouillon) return;
  for (const li of $('ed-exercices').children) majVoixExercice(li);
}

// Indique si l'exercice a une voix, et propose d'enregistrer la vôtre sinon.
function majVoixExercice(li) {
  const i = Number(li.dataset.index);
  const cle = cleExercice(brouillon.exercices[i].nom);
  const etat = li.querySelector('.ed-voix-etat');
  const btnEnregistrer = li.querySelector('[data-action="enregistrer"]');
  const btnEcouter = li.querySelector('[data-action="ecouter"]');
  if (enregistrementEnCours && enregistrementEnCours.index === i) {
    etat.textContent = '● Parlez maintenant…';
    btnEnregistrer.textContent = '⏹ Arrêter';
    btnEnregistrer.hidden = false;
    btnEcouter.hidden = true;
    return;
  }
  const aMoi = sonsStockes.some((s) => s.id === 'moi:' + cle);
  const aMac = sonsStockes.some((s) => s.id === 'mac:' + cle);
  const disponible = !!cle && audio.voixDisponible(cle);
  etat.textContent = !cle ? '' : disponible ? (aMoi ? '🔊 votre voix' : '🔊 voix') : '🔇 signal seul';
  btnEnregistrer.textContent = aMoi ? '🎙 Réenregistrer' : '🎙 Enregistrer ma voix';
  btnEnregistrer.hidden = !cle || !enregistrementPossible() || (aMac && !aMoi);
  btnEnregistrer.disabled = !!enregistrementEnCours;
  btnEcouter.hidden = !disponible;
}

async function basculerEnregistrement(li) {
  const i = Number(li.dataset.index);
  if (enregistrementEnCours) {
    if (enregistrementEnCours.index === i) enregistrementEnCours.ctrl.arreter();
    return;
  }
  const nom = brouillon.exercices[i].nom.trim();
  const cle = cleExercice(nom);
  if (!cle) return;
  message('message-editeur', "Autorisez le micro si l'iPhone le demande.");
  let ctrl;
  try {
    ctrl = await enregistrer();
  } catch (e) {
    message('message-editeur', 'Micro indisponible : ' + (e && e.name === 'NotAllowedError' ? 'accès refusé.' : (e && e.message) || e), 'erreur');
    return;
  }
  enregistrementEnCours = { index: i, cle, ctrl };
  majVoixEditeur();
  message('message-editeur', `Dites « ${nom} », puis touchez « Arrêter » (4 s au plus). La musique est en pause pendant l'enregistrement.`);
  try {
    const { octets, type } = await ctrl.resultat;
    const id = 'moi:' + cle;
    await stockage.ecrireSon({ id, source: 'moi', cle, texte: nom, type, octets });
    audio.oublierId(id);
    await rechargerSons();
    if (audio.sonPret(id)) {
      stockage.demanderConservation();
      message('message-editeur', `✓ Voix enregistrée pour « ${nom} ». Touchez « ▶ Écouter » pour vérifier, puis relancez votre musique.`, 'ok');
    } else {
      await stockage.supprimerSon(id);
      await rechargerSons();
      message('message-editeur', "L'enregistrement est vide ou illisible : réessayez en parlant plus fort.", 'erreur');
    }
  } catch (e) {
    message('message-editeur', "L'enregistrement a échoué : " + ((e && e.message) || e), 'erreur');
  } finally {
    enregistrementEnCours = null;
    majListeNoms();
    majVoixEditeur();
    majEtatVoix();
  }
}

async function ecouterExercice(li) {
  const cle = cleExercice(brouillon.exercices[Number(li.dataset.index)].nom);
  const pret = audio.activer(); // dans le geste de l'utilisateur
  try { await pret; } catch (e) { return; }
  audio.annoncer([cle], audio.maintenant() + 0.05);
}

function enregistrerEditeur() {
  if (enregistrementEnCours) {
    message('message-editeur', "Terminez d'abord l'enregistrement de la voix.", 'erreur');
    return;
  }
  arreterEcouteJeu();
  brouillon.nom = $('ed-nom').value;
  const s = normaliserSeance(brouillon);
  const i = seances.findIndex((x) => x.id === s.id);
  if (i === -1) seances.push(s);
  else seances[i] = s;
  enregistrerSeances();
  brouillon = null;
  afficherEcran('accueil');
  afficherListe();
  message('message-accueil', `✓ « ${s.nom} » enregistrée.`, 'ok');
}

function annulerEditeur() {
  if (enregistrementEnCours) enregistrementEnCours.ctrl.arreter();
  brouillon.nom = $('ed-nom').value;
  const modifie = brouillonNouveau || JSON.stringify(brouillon) !== brouillonInitial;
  if (modifie && !confirm(brouillonNouveau ? 'Abandonner cette nouvelle séance ?' : 'Abandonner les modifications ?')) return;
  arreterEcouteJeu();
  brouillon = null;
  afficherEcran('accueil');
}

// Bouton « Écouter » du jeu de sons : joue la démonstration ; second appui = arrêt.
let finEcouteJeu = null;

function arreterEcouteJeu() {
  if (!finEcouteJeu) return;
  clearTimeout(finEcouteJeu);
  finEcouteJeu = null;
  audio.toutArreter();
  $('ed-ecouter-sons').textContent = '▶ Écouter';
}

async function ecouterJeu() {
  if (finEcouteJeu) return void arreterEcouteJeu();
  const pret = audio.activer(); // dans le geste de l'utilisateur
  try { await pret; } catch (e) { return; }
  const duree = audio.ecouterJeu(brouillon.sons);
  $('ed-ecouter-sons').textContent = '■ Arrêter';
  finEcouteJeu = setTimeout(() => {
    finEcouteJeu = null;
    $('ed-ecouter-sons').textContent = '▶ Écouter';
  }, duree * 1000);
}

function initialiserEditeur() {
  const ecran = $('ecran-editeur');
  const choixSons = $('ed-sons');
  choixSons.replaceChildren(...JEUX.map((j) => new Option(j.nom, j.id)));
  choixSons.addEventListener('change', () => {
    arreterEcouteJeu();
    brouillon.sons = jeuParId(choixSons.value).id;
  });
  $('ed-ecouter-sons').addEventListener('click', ecouterJeu);
  $('ed-nom').addEventListener('input', () => { brouillon.nom = $('ed-nom').value; });
  ecran.addEventListener('input', (e) => {
    if (e.target.dataset && e.target.dataset.champ) majChamp(e.target, false);
  });
  ecran.addEventListener('change', (e) => {
    if (e.target.dataset && e.target.dataset.champ && e.target.dataset.champ !== 'nom') majChamp(e.target, true);
  });
  ecran.addEventListener('click', (e) => {
    const boutonPas = e.target.closest('[data-pas]');
    if (boutonPas) {
      const champ = boutonPas.parentElement.querySelector('[data-champ]');
      champ.value = String(lireEntier(champ.value) + Number(boutonPas.dataset.pas));
      majChamp(champ, true);
      return;
    }
    const b = e.target.closest('li[data-index] button[data-action]');
    if (!b) return;
    const li = b.closest('li[data-index]');
    const i = Number(li.dataset.index);
    const ex = brouillon.exercices;
    const action = b.dataset.action;
    if (action === 'enregistrer') return void basculerEnregistrement(li);
    if (action === 'ecouter') return void ecouterExercice(li);
    if (enregistrementEnCours) return; // pas de réorganisation pendant un enregistrement
    if (action === 'inserer') {
      brouillon.exercices = insererApres(ex, i);
      afficherExercices();
      $('ed-exercices').querySelectorAll('.ed-ex-nom')[i + 1].focus();
      return;
    }
    if (action === 'monter' && i > 0) [ex[i - 1], ex[i]] = [ex[i], ex[i - 1]];
    else if (action === 'descendre' && i < ex.length - 1) [ex[i + 1], ex[i]] = [ex[i], ex[i + 1]];
    else if (action === 'retirer' && ex.length > 1) ex.splice(i, 1);
    else return;
    afficherExercices();
  });
  $('ed-ajouter').addEventListener('click', () => {
    if (enregistrementEnCours) return;
    const dernier = brouillon.exercices.at(-1) || { effort: 40, repos: 20 };
    brouillon.exercices.push({ nom: '', effort: dernier.effort, repos: dernier.repos });
    afficherExercices();
    const noms = $('ed-exercices').querySelectorAll('.ed-ex-nom');
    noms[noms.length - 1].focus();
  });
  $('ed-enregistrer').addEventListener('click', enregistrerEditeur);
  $('ed-enregistrer-bas').addEventListener('click', enregistrerEditeur);
  $('ed-annuler').addEventListener('click', annulerEditeur);
}

// --- Mises à jour (service worker) --------------------------------------------

let inscriptionSw = null;
let miseAJourPrete = false;
let rechargementDemande = false;
let derniereVerification = 0;

// Le bandeau « Nouvelle version » n'apparaît jamais pendant une séance.
function majBandeau() {
  $('bandeau-maj').hidden = !miseAJourPrete || !!seance;
}

function verifierAttente() {
  if (inscriptionSw && inscriptionSw.waiting && navigator.serviceWorker.controller) {
    miseAJourPrete = true;
    majBandeau();
  }
}

// Demande au serveur s'il existe une nouvelle version (au plus une fois par minute).
function chercherMiseAJour() {
  if (!inscriptionSw || seance || Date.now() - derniereVerification < 60_000) return;
  derniereVerification = Date.now();
  inscriptionSw.update().catch(() => { /* hors ligne : on réessaiera plus tard */ });
}

async function initialiserMisesAJour() {
  if (!('serviceWorker' in navigator)) return;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (rechargementDemande) location.reload();
  });
  $('btn-maj').addEventListener('click', () => {
    if (!inscriptionSw || !inscriptionSw.waiting) {
      location.reload();
      return;
    }
    rechargementDemande = true;
    inscriptionSw.waiting.postMessage('activer');
  });
  try {
    inscriptionSw = await navigator.serviceWorker.register('sw.js');
  } catch (e) {
    console.warn('Mode hors ligne indisponible', e);
    return;
  }
  derniereVerification = Date.now(); // l'enregistrement vient de vérifier
  inscriptionSw.addEventListener('updatefound', () => {
    const nouveau = inscriptionSw.installing;
    if (nouveau) nouveau.addEventListener('statechange', () => { if (nouveau.state === 'installed') verifierAttente(); });
  });
  verifierAttente();
}

// --- Démarrage de l'app ------------------------------------------------------

function initialiser() {
  for (const el of document.querySelectorAll('.version')) el.textContent = VERSION;

  const enregistrees = stockage.lireSeances();
  if (enregistrees === null) {
    seances = seancesInitiales(); // premier lancement : les 3 modèles
    stockage.ecrireSeances(seances);
  } else {
    seances = enregistrees.map(normaliserSeance);
  }

  audio.reglerVolume(reglages.niveau);
  audio.reglerMode(reglages.mode); // avant tout son : mode qui se mélange à la musique

  initialiserReglages();
  initialiserAppuiLong();
  initialiserListe();
  initialiserEditeur();
  initialiserSuivi();
  afficherListe();

  $('btn-tester').addEventListener('click', () => testerSon('message-accueil'));
  $('btn-tester-reglages').addEventListener('click', () => testerSon('message-reglages'));
  $('btn-reglages').addEventListener('click', () => afficherEcran('reglages'));
  $('btn-retour-reglages').addEventListener('click', () => afficherEcran('accueil'));

  $('s-pause').addEventListener('click', () => (chrono.enPause ? reprendre() : mettreEnPause()));
  $('s-suivant').addEventListener('click', () => seance && aller(cibleSuivante(seance.phases, chrono.ecoule())));
  $('s-precedent').addEventListener('click', () => seance && aller(ciblePrecedente(seance.phases, chrono.ecoule())));
  $('s-retour').addEventListener('click', arreterSeance);
  $('s-volume').addEventListener('click', () => ouvrirVolume($('s-barre-volume').hidden));
  $('s-moins').addEventListener('click', () => changerNiveau(-1));
  $('s-plus').addEventListener('click', () => changerNiveau(1));

  // Son coupé par le système pendant la séance : un appui sur l'écran le relance.
  $('ecran-seance').addEventListener('pointerdown', () => {
    if (seance && !audio.actif()) audio.activer();
  });

  // Quitter l'app met la séance en pause ; au retour, on redemande l'écran allumé.
  document.addEventListener('visibilitychange', () => {
    if (!seance) {
      if (document.visibilityState === 'visible') chercherMiseAJour();
      return;
    }
    if (document.visibilityState === 'hidden') quitterApp();
    else if (!seance.termine) demanderVerrouEcran();
  });
  window.addEventListener('pagehide', quitterApp);

  if (new URLSearchParams(location.search).has('test')) {
    window.minuteurTest = { journal, chrono, etat: () => seance && etatA(seance.phases, chrono.ecoule()), seances: () => seances, historique: () => historique, jeu: () => audio.jeuActuel(), gain: () => audio.gainActuel(), reglages: () => reglages };
  }

  chargerVoix();
  initialiserMisesAJour();
}

initialiser();

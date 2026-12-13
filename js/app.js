// Interface du minuteur : liste des séances, éditeur, séance en cours, réglages.
import * as audio from './audio.js';
import * as stockage from './stockage.js';
import { enregistrer, enregistrementPossible } from './enregistrement.js';
import { MODELES } from './modeles.js';
import { VERSION } from './version.js';
import {
  construirePhases, dureeTotale, etatA, secondesAffichees, formatMinutes, effortSuivant,
  cibleSuivante, ciblePrecedente, Chrono, evenementsSonores, indiceEvenement, nombreDeTours,
  cleExercice, TRAVAIL,
} from './moteur.js';
import {
  normaliserSeance, seanceVide, depuisModele, seancesInitiales, dupliquer, dureeSeance, resumeSeance,
  LIMITE_SECONDES, LIMITE_TOURS,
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
  for (const id of ['ecran-accueil', 'ecran-editeur', 'ecran-reglages', 'ecran-seance']) $(id).hidden = id !== 'ecran-' + nom;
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

async function demarrerSeance(seanceChoisie) {
  const pret = audio.activer(); // dans le geste de l'utilisateur : iOS l'exige
  demanderVerrouEcran();
  const choisie = normaliserSeance(seanceChoisie);
  const phases = construirePhases(choisie);
  seance = {
    phases,
    evenements: evenementsSonores(phases),
    prochain: 0,
    termine: false,
    toursTotal: nombreDeTours(phases),
    nbExercices: choisie.exercices.length,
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
  afficherListe();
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
    const illisibles = await rechargerSons();
    const lisibles = sons.length - illisibles;
    if (illisibles) message('message-voix', `${lisibles} voix importées, ${illisibles} illisible(s).`, 'erreur');
    else message('message-voix', `✓ ${lisibles} voix importées.`, 'ok');
  } catch (e) {
    message('message-voix', "L'import a échoué : " + (e && e.message ? e.message : e), 'erreur');
  }
  majEtatVoix();
  if (!$('ecran-editeur').hidden) majVoixEditeur();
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
    const actions = document.createElement('div');
    actions.className = 'actions';
    actions.append(
      bouton('Modifier', 'btn-secondaire', 'modifier', s.id),
      bouton('Dupliquer', 'btn-secondaire', 'dupliquer', s.id),
      bouton('Supprimer', 'btn-secondaire btn-danger', 'supprimer', s.id),
    );
    li.append(titre, resume, bouton('Démarrer', 'btn-principal', 'demarrer', s.id), actions);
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

const pas = (champ, valeurPas, nom) => `
  <div class="pas">
    <button class="pas-btn" type="button" data-pas="-${valeurPas}" aria-label="${nom} : moins ${valeurPas} secondes">−</button>
    <input class="pas-valeur" type="text" inputmode="numeric" pattern="[0-9]*" data-champ="${champ}" aria-label="${nom} en secondes">
    <span class="unite">s</span>
    <button class="pas-btn" type="button" data-pas="${valeurPas}" aria-label="${nom} : plus ${valeurPas} secondes">+</button>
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
  <div class="reglage">${'<span>Effort</span>' + pas('effort', 5, 'Effort')}</div>
  <div class="reglage">${'<span>Repos</span>' + pas('repos', 5, 'Repos')}</div>
  <div class="ed-ex-actions">
    <button class="btn btn-petit btn-secondaire" type="button" data-action="monter">↑ Monter</button>
    <button class="btn btn-petit btn-secondaire" type="button" data-action="descendre">↓ Descendre</button>
    <button class="btn btn-petit btn-secondaire btn-danger" type="button" data-action="retirer">Retirer</button>
  </div>`;

const champGlobal = (champ) => $('ecran-editeur').querySelector(`.reglage-global [data-champ="${champ}"]`);

function ouvrirEditeur(s, nouvelle) {
  brouillon = JSON.parse(JSON.stringify(s));
  brouillonNouveau = nouvelle;
  brouillonInitial = JSON.stringify(brouillon);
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
  brouillon = null;
  afficherEcran('accueil');
}

function initialiserEditeur() {
  const ecran = $('ecran-editeur');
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

  audio.reglerVolume(reglages.volume);
  audio.reglerMode(reglages.mode); // avant tout son : mode qui se mélange à la musique

  initialiserReglages();
  initialiserAppuiLong();
  initialiserListe();
  initialiserEditeur();
  afficherListe();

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
    window.minuteurTest = { journal, chrono, etat: () => seance && etatA(seance.phases, chrono.ecoule()), seances: () => seances };
  }

  chargerVoix();
}

initialiser();

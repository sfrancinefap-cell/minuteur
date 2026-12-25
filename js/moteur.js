// Moteur du minuteur : calcul du temps, sans affichage ni son.
//
// Règle d'or : aucun compteur n'est décrémenté. Le temps écoulé se calcule
// toujours ainsi : heure actuelle − heure de départ (horodatages). Tout le
// reste (phase en cours, temps restant, sons à jouer) s'en déduit.

export const PREPARATION = 'preparation';
export const TRAVAIL = 'travail';
export const REPOS = 'repos';
export const REPOS_TOURS = 'repos-tours';

// Durée minimale d'un repos (ou d'une préparation) pour y placer l'annonce
// « Ensuite : … » sans empiéter sur les bips des 3 dernières secondes.
export const SEUIL_ANNONCE_MS = 7000;

// « Précédent » revient au début de la phase en cours, ou à la phase d'avant
// si on est dans ses 2 premières secondes.
export const SEUIL_PRECEDENT_MS = 2000;

// Nom d'exercice → clé de voix. « Montées de genoux » → « ex-montees-de-genoux ».
export function cleExercice(nom) {
  const base = String(nom ?? '')
    .toLowerCase()
    .replace(/œ/g, 'oe')
    .replace(/æ/g, 'ae')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return base ? 'ex-' + base : '';
}

// Séance → liste des phases, avec leur début et leur durée en millisecondes.
// Pour un repos (ou la préparation), « tour » et « exercice » désignent
// l'effort qui suit.
export function construirePhases(seance) {
  const phases = [];
  let t = 0;
  const ajouter = (type, secondes, infos) => {
    const duree = Math.round((Number(secondes) || 0) * 1000);
    if (duree <= 0) return;
    phases.push({ type, debut: t, duree, fin: t + duree, ...infos });
    t += duree;
  };

  const exercices = seance.exercices;
  const n = exercices.length;
  const tours = Math.max(1, Math.round(seance.tours) || 1);

  ajouter(PREPARATION, seance.preparation, { tour: 1, exercice: 0 });
  for (let tour = 1; tour <= tours; tour++) {
    for (let i = 0; i < n; i++) {
      const ex = exercices[i];
      ajouter(TRAVAIL, ex.effort, { tour, exercice: i, nom: ex.nom, nomCle: cleExercice(ex.nom) });

      const dernierExercice = i === n - 1;
      const dernierTour = tour === tours;
      if (dernierExercice && dernierTour) continue; // pas de repos après le dernier effort
      if (dernierExercice && seance.reposEntreTours > 0) {
        // Le repos entre tours remplace le repos du dernier exercice.
        ajouter(REPOS_TOURS, seance.reposEntreTours, { tour: tour + 1, exercice: 0 });
      } else if (dernierExercice) {
        ajouter(REPOS, ex.repos, { tour: tour + 1, exercice: 0 });
      } else {
        ajouter(REPOS, ex.repos, { tour, exercice: i + 1 });
      }
    }
  }
  return phases;
}

export function dureeTotale(phases) {
  return phases.length ? phases[phases.length - 1].fin : 0;
}

export function nombreDeTours(phases) {
  return phases.reduce((max, p) => (p.type === TRAVAIL ? Math.max(max, p.tour) : max), 0);
}

// Indice de la phase qui contient l'instant t (recherche dichotomique).
function indiceA(phases, t) {
  let bas = 0;
  let haut = phases.length - 1;
  while (bas < haut) {
    const milieu = (bas + haut + 1) >> 1;
    if (phases[milieu].debut <= t) bas = milieu;
    else haut = milieu - 1;
  }
  return bas;
}

// État complet de la séance pour un temps écoulé donné.
export function etatA(phases, ecoule) {
  const total = dureeTotale(phases);
  const t = Math.max(0, ecoule);
  if (t >= total) {
    return { termine: true, indice: phases.length, phase: null, restantPhase: 0, restantTotal: 0, ecoule: total };
  }
  const indice = indiceA(phases, t);
  const phase = phases[indice];
  return { termine: false, indice, phase, restantPhase: phase.fin - t, restantTotal: total - t, ecoule: t };
}

// Secondes affichées : 20 pendant toute la première seconde d'un effort de 20 s.
export function secondesAffichees(ms) {
  return Math.max(0, Math.ceil(ms / 1000 - 1e-9));
}

// « 4:05 » à partir de millisecondes.
export function formatMinutes(ms) {
  const s = secondesAffichees(ms);
  return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
}

export function effortSuivant(phases, indice) {
  for (let j = indice + 1; j < phases.length; j++) if (phases[j].type === TRAVAIL) return phases[j];
  return null;
}

// Pendant un effort, l'exercice suivant s'affiche dans ses 10 dernières secondes.
export const SEUIL_ENSUITE_MS = 10_000;

// Ce que la pastille sous l'anneau annonce pendant l'effort en cours :
// - null : rien (avant les 10 dernières secondes, pendant un repos…) ;
// - { dernier: true } : c'est le dernier effort de la séance ;
// - { nom } : l'exercice suivant. Pas affiché si la séance n'a qu'un exercice
//   (le suivant est toujours le même).
export function aVenir(phases, indice, restantMs, unSeulExercice) {
  const p = phases[indice];
  if (!p || p.type !== TRAVAIL || restantMs > SEUIL_ENSUITE_MS) return null;
  const prochain = effortSuivant(phases, indice);
  if (!prochain) return { dernier: true };
  if (unSeulExercice) return null;
  return { nom: prochain.nom };
}

export function effortPrecedent(phases, indice) {
  for (let j = indice - 1; j >= 0; j--) if (phases[j].type === TRAVAIL) return phases[j];
  return null;
}

// Position (ms) où mène le bouton « Suivant ».
export function cibleSuivante(phases, ecoule) {
  const etat = etatA(phases, ecoule);
  return etat.termine ? dureeTotale(phases) : etat.phase.fin;
}

// Position (ms) où mène le bouton « Précédent ».
export function ciblePrecedente(phases, ecoule) {
  if (!phases.length) return 0;
  const etat = etatA(phases, ecoule);
  if (etat.termine) return phases[phases.length - 1].debut;
  if (etat.indice === 0 || ecoule - etat.phase.debut > SEUIL_PRECEDENT_MS) return etat.phase.debut;
  return phases[etat.indice - 1].debut;
}

// Chronomètre à horodatages. L'horloge est injectable pour les tests.
export class Chrono {
  constructor(horloge = () => performance.now()) {
    this.horloge = horloge;
    this.depart = null; // horodatage correspondant à la position 0
    this.pauseA = null; // horodatage de la mise en pause
    this.actif = 0; // temps de marche déjà compté (ms), pauses exclues
    this.actifDepuis = null; // horodatage de la dernière mise en marche
  }
  get demarre() { return this.depart !== null; }
  get enPause() { return this.pauseA !== null; }
  demarrer(position = 0) {
    const maintenant = this.horloge();
    this.depart = maintenant - position;
    this.pauseA = null;
    this.actif = 0;
    this.actifDepuis = maintenant;
  }
  ecoule() {
    if (this.depart === null) return 0;
    const reference = this.pauseA ?? this.horloge();
    return reference - this.depart;
  }
  // Temps réellement passé depuis le départ, sans les pauses. Suivant /
  // Précédent déplacent la position dans la séance, pas ce temps-là.
  tempsActif() {
    if (this.actifDepuis === null) return this.actif;
    return this.actif + (this.horloge() - this.actifDepuis);
  }
  pause() {
    if (this.depart === null || this.pauseA !== null) return;
    this.pauseA = this.horloge();
    this.actif += this.pauseA - this.actifDepuis;
    this.actifDepuis = null;
  }
  reprendre() {
    if (this.pauseA === null) return;
    const maintenant = this.horloge();
    this.depart += maintenant - this.pauseA; // décale le départ de la durée de la pause
    this.pauseA = null;
    this.actifDepuis = maintenant;
  }
  allerA(position) {
    const reference = this.pauseA ?? this.horloge();
    this.depart = reference - position;
  }
  arreter() {
    this.depart = null;
    this.pauseA = null;
    this.actif = 0;
    this.actifDepuis = null;
  }
}

function cleTour(tour, toursTotal) {
  return tour === toursTotal ? 'dernier-tour' : 'tour-' + tour;
}

// Annonce vocale (liste de clés) jouée au début de la phase i.
function annoncePhase(phases, i, toursTotal) {
  const p = phases[i];
  if (p.type === TRAVAIL) {
    const voix = ['travail'];
    const precedente = phases[i - 1];
    const nouveauTour = p.exercice === 0 && p.tour > 1;
    const dejaAnnonce = precedente && precedente.type !== TRAVAIL && precedente.duree >= SEUIL_ANNONCE_MS;
    if (nouveauTour && !dejaAnnonce) voix.push(cleTour(p.tour, toursTotal));
    return voix;
  }

  const voix = [p.type === PREPARATION ? 'preparez-vous' : 'repos'];
  const prochain = effortSuivant(phases, i);
  if (prochain && p.duree >= SEUIL_ANNONCE_MS) {
    voix.push('ensuite');
    if (prochain.exercice === 0 && prochain.tour > 1) voix.push(cleTour(prochain.tour, toursTotal));
    const precedent = effortPrecedent(phases, i);
    if (!precedent || precedent.nomCle !== prochain.nomCle) voix.push(prochain.nomCle);
  }
  return voix;
}

// Tous les sons de la séance, avec leur instant (ms depuis le départ) :
// - « phase » : son de changement de phase + annonce, au début de chaque phase ;
// - « bip » : 3 bips sur les 3 dernières secondes de chaque phase ;
// - « fin » : son final + « Terminé ».
export function evenementsSonores(phases) {
  const evenements = [];
  const total = dureeTotale(phases);
  if (!total) return evenements;
  const toursTotal = nombreDeTours(phases);
  let miTempsPlace = false;

  phases.forEach((p, i) => {
    const voix = annoncePhase(phases, i, toursTotal);
    if (!miTempsPlace && i > 0 && p.debut >= total / 2) {
      voix.splice(1, 0, 'mi-temps');
      miTempsPlace = true;
    }
    evenements.push({ t: p.debut, type: 'phase', phase: p.type, voix });
    for (let k = 3; k >= 1; k--) {
      const t = p.fin - k * 1000;
      if (t > p.debut + 400) evenements.push({ t, type: 'bip' });
    }
  });
  evenements.push({ t: total, type: 'fin', voix: ['termine'] });
  return evenements;
}

// Premier événement à jouer à partir de la position donnée.
export function indiceEvenement(evenements, position) {
  const i = evenements.findIndex((e) => e.t >= position - 1);
  return i === -1 ? evenements.length : i;
}

// Ne garde que les voix disponibles ; « Ensuite » seul en fin de liste est retiré.
export function voixJouables(cles, estDisponible) {
  const resultat = cles.filter((c) => c && estDisponible(c));
  if (resultat[resultat.length - 1] === 'ensuite') resultat.pop();
  return resultat;
}

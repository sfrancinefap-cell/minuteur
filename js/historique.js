// Calendrier de suivi : les séances faites, inscrites automatiquement.
// Calculs purs (sans affichage), testés automatiquement. Les inscriptions
// restent sur l'appareil, et dans votre fichier de sauvegarde.

export const DUREE_MIN_MS = 60_000; // un arrêt dans la première minute n'est pas inscrit (faux départ)

const MOIS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];
const JOURS = ['dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi'];
const deux = (n) => String(n).padStart(2, '0');

// Une séance terminée est toujours inscrite ; une séance arrêtée, seulement après 1 min.
export function aInscrire(faitMs, terminee) {
  return terminee || faitMs >= DUREE_MIN_MS;
}

// Inscription : { id, seanceId, nom, debut (date ISO), prevue (s), fait (s), terminee }
export function creerInscription({ id, seanceId, nom, debut, prevueMs, faitMs, terminee }) {
  return {
    id,
    seanceId: seanceId || '',
    nom: nom || 'Séance',
    debut: new Date(debut).toISOString(),
    prevue: Math.round(prevueMs / 1000),
    fait: Math.round(faitMs / 1000),
    terminee: Boolean(terminee),
  };
}

// Vérifie une inscription lue dans un fichier ; renvoie null si elle est inutilisable.
export function normaliserInscription(x) {
  if (!x || typeof x.id !== 'string' || !x.id) return null;
  const debut = new Date(x.debut);
  if (Number.isNaN(debut.getTime())) return null;
  const secondes = (v) => (Number.isFinite(Number(v)) ? Math.max(0, Math.round(Number(v))) : 0);
  return {
    id: x.id,
    seanceId: typeof x.seanceId === 'string' ? x.seanceId : '',
    nom: typeof x.nom === 'string' && x.nom.trim() ? x.nom.trim().slice(0, 60) : 'Séance',
    debut: debut.toISOString(),
    prevue: secondes(x.prevue),
    fait: secondes(x.fait),
    terminee: x.terminee === true,
  };
}

const parDate = (a, b) => (a.debut < b.debut ? -1 : a.debut > b.debut ? 1 : 0);

// Ajoute l'inscription, ou la met à jour si elle existe déjà (même séance en cours).
export function inscrire(historique, inscription) {
  return [...historique.filter((x) => x.id !== inscription.id), inscription].sort(parDate);
}

export function retirer(historique, id) {
  return historique.filter((x) => x.id !== id);
}

// Import : ajoute les inscriptions absentes, sans doublon. Pour une même
// inscription, on garde la version la plus complète (terminée, ou plus de temps fait).
export function fusionnerHistorique(existant, importe) {
  const parId = new Map(existant.map((x) => [x.id, x]));
  let ajoutees = 0;
  for (const x of importe) {
    const deja = parId.get(x.id);
    if (!deja) {
      parId.set(x.id, x);
      ajoutees++;
    } else if ((x.terminee && !deja.terminee) || (x.terminee === deja.terminee && x.fait > deja.fait)) {
      parId.set(x.id, x);
    }
  }
  return { historique: [...parId.values()].sort(parDate), ajoutees };
}

// « 2026-12-13 » : le jour, à l'heure de l'appareil.
export function cleJour(date) {
  const d = new Date(date);
  return `${d.getFullYear()}-${deux(d.getMonth() + 1)}-${deux(d.getDate())}`;
}

// Grille d'un mois (mois de 0 à 11), semaines du lundi au dimanche :
// 4 à 6 semaines de 7 cases { cle, jour, dansLeMois }.
export function grilleMois(annee, mois) {
  const premier = new Date(annee, mois, 1);
  const decalage = (premier.getDay() + 6) % 7; // lundi = 0
  const nbJours = new Date(annee, mois + 1, 0).getDate();
  const nbCases = Math.ceil((decalage + nbJours) / 7) * 7;
  const cases = [];
  for (let i = 0; i < nbCases; i++) {
    const d = new Date(annee, mois, 1 - decalage + i);
    cases.push({ cle: cleJour(d), jour: d.getDate(), dansLeMois: d.getMonth() === mois });
  }
  return cases;
}

// Pour chaque jour : 'terminee' (au moins une séance terminée) ou 'arretee'.
export function etatsDesJours(historique) {
  const etats = new Map();
  for (const x of historique) {
    const cle = cleJour(x.debut);
    if (x.terminee) etats.set(cle, 'terminee');
    else if (!etats.has(cle)) etats.set(cle, 'arretee');
  }
  return etats;
}

export function duMois(historique, annee, mois) {
  return historique.filter((x) => { const d = new Date(x.debut); return d.getFullYear() === annee && d.getMonth() === mois; });
}

export function resumeMois(historique, annee, mois) {
  const liste = duMois(historique, annee, mois);
  return { nombre: liste.length, fait: liste.reduce((t, x) => t + x.fait, 0) };
}

export function duJour(historique, cle) {
  return historique.filter((x) => cleJour(x.debut) === cle).sort(parDate);
}

// --- Textes ---

// Total du mois : « 47 min », « 2 h 05 »
export function formatDuree(secondes) {
  const minutes = Math.floor(secondes / 60);
  if (minutes < 60) return `${minutes} min`;
  return `${Math.floor(minutes / 60)} h ${deux(minutes % 60)}`;
}

// Temps d'une séance : « 19:10 », « 1:02:03 »
export function formatTemps(secondes) {
  const h = Math.floor(secondes / 3600);
  const m = Math.floor((secondes % 3600) / 60);
  const s = secondes % 60;
  return h ? `${h}:${deux(m)}:${deux(s)}` : `${m}:${deux(s)}`;
}

export function titreMois(annee, mois) {
  return MOIS[mois].charAt(0).toUpperCase() + MOIS[mois].slice(1) + ' ' + annee;
}

// « Dimanche 13 décembre »
export function titreJour(cle) {
  const [a, m, j] = cle.split('-').map(Number);
  const d = new Date(a, m - 1, j);
  const nom = JOURS[d.getDay()];
  return `${nom.charAt(0).toUpperCase() + nom.slice(1)} ${j === 1 ? '1er' : j} ${MOIS[m - 1]}`;
}

export function heure(iso) {
  const d = new Date(iso);
  return `${deux(d.getHours())}:${deux(d.getMinutes())}`;
}

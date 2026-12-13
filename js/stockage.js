// Stockage sur l'appareil uniquement : rien n'est envoyé sur internet.
// - réglages, séances, calendrier : stockage local du navigateur ;
// - sons (voix du Mac, vos enregistrements) : base IndexedDB.

const CLE_REGLAGES = 'minuteur.reglages';
const CLE_SEANCES = 'minuteur.seances';
const CLE_HISTORIQUE = 'minuteur.historique';
// niveau : volume des sons de l'app, de 0,1 (10 %) à 1 (100 % = le plus fort sans grésiller).
const REGLAGES_DEFAUT = { niveau: 1, mode: 'ambient' };
export const NIVEAU_MIN = 0.1;
export const NIVEAU_MAX = 1;

// Niveau arrondi au cran de 10 %, entre 10 % et 100 %.
export function bornerNiveau(n) {
  const x = Number(n);
  if (!Number.isFinite(x)) return NIVEAU_MAX;
  return Math.min(NIVEAU_MAX, Math.max(NIVEAU_MIN, Math.round(x * 10) / 10));
}

// Réglages lus → réglages valides. Avant la 0.7, « volume » était un gain de 0,25 à 3
// (au-delà de 1, il n'agissait presque plus) : il devient le niveau qui sonne pareil.
export function normaliserReglages(brut) {
  const lu = brut && typeof brut === 'object' ? brut : {};
  const r = { ...REGLAGES_DEFAUT, ...lu };
  if (lu.niveau !== undefined) r.niveau = bornerNiveau(lu.niveau);
  else if (typeof lu.volume === 'number' && lu.volume > 0) r.niveau = bornerNiveau(Math.sqrt(lu.volume));
  delete r.volume;
  r.mode = r.mode === 'transient' ? 'transient' : 'ambient';
  return r;
}

export function lireReglages() {
  try {
    return normaliserReglages(JSON.parse(localStorage.getItem(CLE_REGLAGES) || '{}'));
  } catch (e) {
    return { ...REGLAGES_DEFAUT };
  }
}

export function ecrireReglages(reglages) {
  localStorage.setItem(CLE_REGLAGES, JSON.stringify(reglages));
}

// Séances : null au tout premier lancement (aucune liste encore enregistrée).
export function lireSeances() {
  const texte = localStorage.getItem(CLE_SEANCES);
  if (texte === null) return null;
  try {
    const liste = JSON.parse(texte);
    return Array.isArray(liste) ? liste : [];
  } catch (e) {
    console.warn('Séances illisibles', e);
    return [];
  }
}

export function ecrireSeances(liste) {
  localStorage.setItem(CLE_SEANCES, JSON.stringify(liste));
}

// Calendrier de suivi : liste des séances faites.
export function lireHistorique() {
  try {
    const liste = JSON.parse(localStorage.getItem(CLE_HISTORIQUE) || '[]');
    return Array.isArray(liste) ? liste : [];
  } catch (e) {
    console.warn('Calendrier illisible', e);
    return [];
  }
}

export function ecrireHistorique(liste) {
  localStorage.setItem(CLE_HISTORIQUE, JSON.stringify(liste));
}

let base = null;

function ouvrir() {
  if (base) return base;
  base = new Promise((resoudre, rejeter) => {
    const requete = indexedDB.open('minuteur', 1);
    requete.onupgradeneeded = () => requete.result.createObjectStore('sons', { keyPath: 'id' });
    requete.onsuccess = () => resoudre(requete.result);
    requete.onerror = () => rejeter(requete.error);
  });
  return base;
}

function attendre(transaction) {
  return new Promise((resoudre, rejeter) => {
    transaction.oncomplete = () => resoudre();
    transaction.onerror = () => rejeter(transaction.error);
    transaction.onabort = () => rejeter(transaction.error);
  });
}

// Tous les sons : [{ id, source, cle, texte, type, octets }]
export async function lireSons() {
  const db = await ouvrir();
  return new Promise((resoudre, rejeter) => {
    const requete = db.transaction('sons').objectStore('sons').getAll();
    requete.onsuccess = () => resoudre(requete.result);
    requete.onerror = () => rejeter(requete.error);
  });
}

// Remplace tous les sons d'une source (« mac » ou « moi ») par la liste donnée.
export async function remplacerSons(source, sons) {
  const db = await ouvrir();
  const transaction = db.transaction('sons', 'readwrite');
  const magasin = transaction.objectStore('sons');
  magasin.openCursor().onsuccess = (evenement) => {
    const curseur = evenement.target.result;
    if (curseur) {
      if (curseur.value.source === source) curseur.delete();
      curseur.continue();
    } else {
      for (const son of sons) magasin.put(son);
    }
  };
  await attendre(transaction);
}

// Ajoute ou remplace un son (par exemple votre enregistrement pour un exercice).
export async function ecrireSon(son) {
  const db = await ouvrir();
  const transaction = db.transaction('sons', 'readwrite');
  transaction.objectStore('sons').put(son);
  await attendre(transaction);
}

export async function supprimerSon(id) {
  const db = await ouvrir();
  const transaction = db.transaction('sons', 'readwrite');
  transaction.objectStore('sons').delete(id);
  await attendre(transaction);
}

// Demande au système de ne pas effacer ces données pour faire de la place.
export async function demanderConservation() {
  try {
    if (navigator.storage && navigator.storage.persist) await navigator.storage.persist();
  } catch (e) { /* sans importance */ }
}

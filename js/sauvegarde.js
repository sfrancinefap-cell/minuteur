// Export et import d'un fichier de sauvegarde (calculs purs, testables).
// Le fichier contient vos séances, votre calendrier, vos enregistrements et les voix du Mac.
// Il est personnel : il ne passe que par vos appareils (AirDrop, Fichiers).
import { normaliserSeance } from './seances.js';
import { normaliserInscription } from './historique.js';

export const FORMAT_SAUVEGARDE = 'minuteur-sauvegarde';
export const FORMAT_VOIX = 'minuteur-voix';

export function octetsVersBase64(octets) {
  const vue = new Uint8Array(octets);
  let binaire = '';
  for (let i = 0; i < vue.length; i += 0x8000) binaire += String.fromCharCode.apply(null, vue.subarray(i, i + 0x8000));
  return btoa(binaire);
}

export function base64VersOctets(texte) {
  const binaire = atob(texte);
  const octets = new Uint8Array(binaire.length);
  for (let i = 0; i < binaire.length; i++) octets[i] = binaire.charCodeAt(i);
  return octets.buffer;
}

const deux = (n) => String(n).padStart(2, '0');

// « minuteur-sauvegarde-2026-12-13-15h42.json » : l'heure distingue deux
// exports du même jour (le plus récent est facile à retrouver dans Fichiers).
export function nomFichierSauvegarde(date = new Date()) {
  const jour = [date.getFullYear(), deux(date.getMonth() + 1), deux(date.getDate())].join('-');
  return `minuteur-sauvegarde-${jour}-${deux(date.getHours())}h${deux(date.getMinutes())}.json`;
}

// « 13/12/2026 à 15 h 42 » (heure de l'appareil)
export function dateLisible(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return `${deux(d.getDate())}/${deux(d.getMonth() + 1)}/${d.getFullYear()} à ${d.getHours()} h ${deux(d.getMinutes())}`;
}

export function creerSauvegarde(seances, sons, versionApp, voixSysteme = '', date = new Date(), historique = []) {
  return {
    format: FORMAT_SAUVEGARDE,
    version: 1,
    date: date.toISOString(),
    versionApp,
    voixSysteme,
    seances,
    historique,
    sons: sons.map((s) => ({ id: s.id, source: s.source, cle: s.cle, texte: s.texte, type: s.type, audio: octetsVersBase64(s.octets) })),
  };
}

function sonValide(v) {
  return v && typeof v.cle === 'string' && v.cle && typeof v.audio === 'string';
}

// Lit le contenu d'un fichier importé : fichier de voix (fabriqué sur le Mac)
// ou sauvegarde. Renvoie { type, seances, sons, voixSysteme } ; lève une
// erreur si le fichier n'est ni l'un ni l'autre. Pour une sauvegarde, « date »
// est le moment de l'export ; « historique » (calendrier) est absent avant la 0.5.
export function lireFichierImporte(texte) {
  let donnees;
  try {
    donnees = JSON.parse(texte);
  } catch (e) {
    throw new Error('format');
  }
  if (donnees?.format === FORMAT_VOIX && Array.isArray(donnees.voix)) {
    const sons = donnees.voix.filter(sonValide).map((v) => ({
      id: 'mac:' + v.cle, source: 'mac', cle: v.cle, texte: String(v.texte || v.cle), type: String(v.type || ''), octets: base64VersOctets(v.audio),
    }));
    if (!sons.length) throw new Error('format');
    return { type: 'voix', seances: [], historique: [], sons, voixSysteme: String(donnees.voixSysteme || '') };
  }
  if (donnees?.format === FORMAT_SAUVEGARDE && Array.isArray(donnees.seances) && Array.isArray(donnees.sons)) {
    const sons = donnees.sons.filter((v) => sonValide(v) && (v.source === 'mac' || v.source === 'moi')).map((v) => ({
      id: v.source + ':' + v.cle, source: v.source, cle: v.cle, texte: String(v.texte || v.cle), type: String(v.type || ''), octets: base64VersOctets(v.audio),
    }));
    return {
      type: 'sauvegarde', seances: donnees.seances.map(normaliserSeance), sons,
      historique: Array.isArray(donnees.historique) ? donnees.historique.map(normaliserInscription).filter(Boolean) : [],
      voixSysteme: String(donnees.voixSysteme || ''), date: String(donnees.date || ''),
    };
  }
  throw new Error('format');
}

// Ajoute les séances importées, sans jamais rien supprimer :
// 1. une séance qui a le même identifiant qu'une séance de l'appareil la remplace ;
// 2. sinon, si l'appareil a déjà une séance identique (par exemple le même modèle,
//    installé au premier lancement de chaque appareil), elle n'est pas recopiée.
//    Chaque séance de l'appareil ne compte qu'une fois : si le fichier contient
//    deux séances identiques, l'appareil en aura deux aussi ;
// 3. sinon, elle est ajoutée.
// Contenu d'une séance sans son identifiant, sous une forme unique (ordre des champs,
// jeu de sons absent = Bips) : deux séances identiques donnent le même texte.
const contenu = (s) => {
  const { id, ...reste } = normaliserSeance(s);
  return JSON.stringify(reste);
};

export function fusionnerSeances(existantes, importees) {
  const seances = existantes.slice();
  const reconnues = new Set(); // indices des séances de l'appareil déjà associées au fichier
  const restantes = [];
  let remplacees = 0;
  for (const s of importees) {
    const i = seances.findIndex((x) => x.id === s.id);
    if (i === -1) { restantes.push(s); continue; }
    if (contenu(seances[i]) !== contenu(s)) remplacees++;
    seances[i] = s;
    reconnues.add(i);
  }
  const nomsAjoutes = [];
  const nExistantes = seances.length;
  for (const s of restantes) {
    const i = seances.findIndex((x, j) => j < nExistantes && !reconnues.has(j) && contenu(x) === contenu(s));
    if (i !== -1) { reconnues.add(i); continue; }
    seances.push(s);
    nomsAjoutes.push(s.nom);
  }
  return { seances, ajoutees: nomsAjoutes.length, remplacees, nomsAjoutes };
}

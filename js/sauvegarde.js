// Export et import d'un fichier de sauvegarde (calculs purs, testables).
// Le fichier contient vos séances, vos enregistrements et les voix du Mac.
// Il est personnel : il ne passe que par vos appareils (AirDrop, Fichiers).
import { normaliserSeance } from './seances.js';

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

// « minuteur-sauvegarde-2026-12-13.json »
export function nomFichierSauvegarde(date = new Date()) {
  const jour = [date.getFullYear(), String(date.getMonth() + 1).padStart(2, '0'), String(date.getDate()).padStart(2, '0')].join('-');
  return `minuteur-sauvegarde-${jour}.json`;
}

export function creerSauvegarde(seances, sons, versionApp, voixSysteme = '', date = new Date()) {
  return {
    format: FORMAT_SAUVEGARDE,
    version: 1,
    date: date.toISOString(),
    versionApp,
    voixSysteme,
    seances,
    sons: sons.map((s) => ({ id: s.id, source: s.source, cle: s.cle, texte: s.texte, type: s.type, audio: octetsVersBase64(s.octets) })),
  };
}

function sonValide(v) {
  return v && typeof v.cle === 'string' && v.cle && typeof v.audio === 'string';
}

// Lit le contenu d'un fichier importé : fichier de voix (fabriqué sur le Mac)
// ou sauvegarde. Renvoie { type, seances, sons, voixSysteme } ; lève une
// erreur si le fichier n'est ni l'un ni l'autre.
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
    return { type: 'voix', seances: [], sons, voixSysteme: String(donnees.voixSysteme || '') };
  }
  if (donnees?.format === FORMAT_SAUVEGARDE && Array.isArray(donnees.seances) && Array.isArray(donnees.sons)) {
    const sons = donnees.sons.filter((v) => sonValide(v) && (v.source === 'mac' || v.source === 'moi')).map((v) => ({
      id: v.source + ':' + v.cle, source: v.source, cle: v.cle, texte: String(v.texte || v.cle), type: String(v.type || ''), octets: base64VersOctets(v.audio),
    }));
    return { type: 'sauvegarde', seances: donnees.seances.map(normaliserSeance), sons, voixSysteme: String(donnees.voixSysteme || '') };
  }
  throw new Error('format');
}

// Ajoute les séances importées. Celles qui ont le même identifiant sont
// remplacées ; celles qui existent déjà à l'identique (par exemple les modèles
// d'un autre appareil) sont ignorées. Rien n'est supprimé.
const contenu = ({ id, ...reste }) => JSON.stringify(reste);

export function fusionnerSeances(existantes, importees) {
  const seances = existantes.slice();
  let ajoutees = 0;
  let remplacees = 0;
  for (const s of importees) {
    const i = seances.findIndex((x) => x.id === s.id);
    if (i !== -1) {
      if (contenu(seances[i]) !== contenu(s)) remplacees++;
      seances[i] = s;
    } else if (!seances.some((x) => contenu(x) === contenu(s))) {
      seances.push(s);
      ajoutees++;
    }
  }
  return { seances, ajoutees, remplacees };
}

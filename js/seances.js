// Séances : création, copie et contrôle des valeurs (calculs purs, testables).
import { MODELES } from './modeles.js';
import { construirePhases, dureeTotale, formatMinutes } from './moteur.js';
import { IDS_JEUX, JEU_DEFAUT } from './sons.js';

export const LIMITE_SECONDES = 3600;
export const LIMITE_TOURS = 99;

export function nouvelId() {
  if (globalThis.crypto && crypto.randomUUID) return crypto.randomUUID();
  return Date.now().toString(36) + Math.random().toString(36).slice(2);
}

function entier(valeur, min, max, defaut) {
  const n = Math.round(Number(valeur));
  if (!Number.isFinite(n)) return defaut;
  return Math.min(max, Math.max(min, n));
}

// Remet une séance dans un état valide (valeurs bornées, au moins un exercice).
export function normaliserSeance(s) {
  const source = s && typeof s === 'object' ? s : {};
  const exercices = (Array.isArray(source.exercices) ? source.exercices : []).map((ex, i) => ({
    nom: String(ex?.nom ?? '').trim() || `Exercice ${i + 1}`,
    effort: entier(ex?.effort, 1, LIMITE_SECONDES, 20),
    repos: entier(ex?.repos, 0, LIMITE_SECONDES, 0),
  }));
  if (!exercices.length) exercices.push({ nom: 'Exercice 1', effort: 20, repos: 10 });
  return {
    id: typeof source.id === 'string' && source.id ? source.id : nouvelId(),
    nom: String(source.nom ?? '').trim() || 'Nouvelle séance',
    preparation: entier(source.preparation, 0, LIMITE_SECONDES, 10),
    tours: entier(source.tours, 1, LIMITE_TOURS, 1),
    reposEntreTours: entier(source.reposEntreTours, 0, LIMITE_SECONDES, 0),
    sons: IDS_JEUX.includes(source.sons) ? source.sons : JEU_DEFAUT, // jeu de sons ; absent = Bips
    exercices,
  };
}

const copie = (s) => JSON.parse(JSON.stringify(s));

export function seanceVide() {
  return { id: nouvelId(), nom: '', preparation: 10, tours: 3, reposEntreTours: 0, sons: JEU_DEFAUT, exercices: [{ nom: '', effort: 40, repos: 20 }] };
}

export function depuisModele(idModele) {
  const modele = MODELES.find((m) => m.id === idModele);
  return { ...copie(modele), id: nouvelId(), sons: JEU_DEFAUT };
}

export function seancesInitiales() {
  return MODELES.map((m) => depuisModele(m.id));
}

// Nouvel exercice juste après le i-ième (bouton « + » de l'éditeur) : mêmes durées, nom vide.
export function insererApres(exercices, i) {
  const modele = exercices[i] || exercices.at(-1) || { effort: 40, repos: 20 };
  const liste = exercices.slice();
  liste.splice(i + 1, 0, { nom: '', effort: modele.effort, repos: modele.repos });
  return liste;
}

export function dupliquer(seance) {
  return { ...copie(seance), id: nouvelId(), nom: seance.nom + ' (copie)' };
}

export function dureeSeance(seance) {
  return dureeTotale(construirePhases(seance));
}

// « 1 exercice · 20 s / 10 s · 8 tours · 4:00 »
export function resumeSeance(seance) {
  const n = seance.exercices.length;
  const morceaux = [n === 1 ? '1 exercice' : `${n} exercices`];
  if (n === 1) morceaux.push(`${seance.exercices[0].effort} s / ${seance.exercices[0].repos} s`);
  morceaux.push(seance.tours === 1 ? '1 tour' : `${seance.tours} tours`);
  morceaux.push(formatMinutes(dureeSeance(seance)));
  return morceaux.join(' · ');
}

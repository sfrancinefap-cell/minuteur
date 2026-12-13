// Modèles de séances. Durées en secondes.
export const MODELES = [
  {
    id: 'tabata',
    nom: 'Tabata',
    preparation: 10,
    tours: 8,
    reposEntreTours: 0,
    exercices: [{ nom: 'Burpees', effort: 20, repos: 10 }],
  },
  {
    id: 'hiit-30-30',
    nom: 'HIIT 30/30',
    preparation: 10,
    tours: 10,
    reposEntreTours: 0,
    exercices: [{ nom: 'Sprint', effort: 30, repos: 30 }],
  },
  {
    id: 'circuit-6',
    nom: 'Circuit 6 exercices',
    preparation: 10,
    tours: 3,
    reposEntreTours: 60,
    exercices: [
      { nom: 'Jumping jacks', effort: 40, repos: 20 },
      { nom: 'Squats', effort: 40, repos: 20 },
      { nom: 'Pompes', effort: 40, repos: 20 },
      { nom: 'Fentes', effort: 40, repos: 20 },
      { nom: 'Mountain climbers', effort: 40, repos: 20 },
      { nom: 'Gainage', effort: 40, repos: 20 },
    ],
  },
];

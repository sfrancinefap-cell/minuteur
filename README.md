# Minuteur

Minuteur Tabata / HIIT / circuits, en web app pour iPhone (écran d'accueil) et Mac.
HTML, CSS et JavaScript, sans framework, sans dépendance, sans compte, sans statistiques.

- Les séances, le calendrier de suivi, les voix et les réglages restent sur l'appareil.
- Calendrier de suivi (`js/historique.js`) : chaque séance terminée s'inscrit toute seule ;
  une séance arrêtée aussi, après au moins une minute (temps réel, pauses exclues).
- Jeux de sons (`js/sons.js`) : Bips, Cloche de ring, Sifflet, Bois, Marimba, Rétro, un par séance.
  Tous synthétisés par l'app : aucun fichier son.
- Pendant un effort, l'exercice suivant s'affiche sous l'anneau dans les 10 dernières secondes
  (« Dernier effort » à la fin de la séance).
- Éditeur : « + » sur un exercice en insère un nouveau juste en dessous.
- Volume des sons de l'app : de 10 % à 100 % (100 % = le plus fort sans grésiller), dans Réglages
  et pendant la séance. Il ne règle pas la musique.
- Les sons et les annonces passent par Web Audio, avec une session audio `ambient`
  (ou `transient`), pour se mélanger à la musique sans l'interrompre.
- Le temps est calculé à partir d'horodatages (`js/moteur.js`), jamais en décrémentant un compteur.

## Voix

Les annonces sont fabriquées sur un Mac avec `outils/voix-mac.sh` (commande `say`).
Le fichier produit (`voix-minuteur.json`) est personnel : la licence de macOS réserve
les voix du système à un usage personnel. Il ne doit pas être ajouté à ce dépôt.

## Sauvegarde

Réglages > Sauvegarde > Exporter crée `minuteur-sauvegarde-AAAA-MM-JJ-HHhMM.json` (séances,
calendrier de suivi, voix, enregistrements). Ce fichier est personnel : il ne doit pas être ajouté à ce dépôt.
L'import ajoute ou met à jour des séances, sans jamais rien supprimer.

## Hors ligne et mises à jour

`sw.js` garde une copie de l'app sur l'appareil. À chaque mise en ligne, changer
`VERSION` dans `js/version.js` **et** dans `sw.js` (un test vérifie qu'elles sont égales) :
l'app affiche alors « Nouvelle version disponible – Recharger », jamais pendant une séance.

## Tests

```bash
node --test
```

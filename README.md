# Minuteur

Minuteur Tabata / HIIT / circuits, en web app pour iPhone (écran d'accueil) et Mac.
HTML, CSS et JavaScript, sans framework, sans dépendance, sans compte, sans statistiques.

- Les séances, les voix et les réglages restent sur l'appareil.
- Les bips et les annonces passent par Web Audio, avec une session audio `ambient`
  (ou `transient`), pour se mélanger à la musique sans l'interrompre.
- Le temps est calculé à partir d'horodatages (`js/moteur.js`), jamais en décrémentant un compteur.

## Voix

Les annonces sont fabriquées sur un Mac avec `outils/voix-mac.sh` (commande `say`).
Le fichier produit (`voix-minuteur.json`) est personnel : la licence de macOS réserve
les voix du système à un usage personnel. Il ne doit pas être ajouté à ce dépôt.

## Tests

```bash
node --test
```

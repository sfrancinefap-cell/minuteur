#!/bin/sh
# Fabrique les annonces vocales du Minuteur avec la commande « say » de macOS.
#
# Résultat : un seul fichier, voix-minuteur.json, posé sur votre Bureau.
# Ce fichier est personnel : ne le publiez pas (la licence de macOS réserve
# les voix du système à un usage personnel). Envoyez-le seulement sur vos
# appareils (AirDrop) et importez-le dans l'app : Réglages > Importer.
#
# Utilisation :   sh voix-mac.sh               (voix « Thomas »)
#                 sh voix-mac.sh "Audrey"      (une autre voix française installée)
#
# Ce script n'installe rien et n'envoie rien sur internet.

set -e

VOIX="${1:-Thomas}"
SORTIE="${SORTIE:-$HOME/Desktop/voix-minuteur.json}"

if ! say -v '?' | grep -q "^$VOIX  *[a-z][a-z]_[A-Z][A-Z]"; then
  echo "La voix « $VOIX » n'est pas installée. Voix françaises disponibles :"
  say -v '?' | grep 'fr_' || echo "(aucune)"
  exit 1
fi

# Liste des annonces : clé|texte prononcé.
# Les clés « ex-… » sont les noms d'exercices (minuscules, sans accents, tirets).
LISTE="preparez-vous|Préparez-vous
travail|Travail
repos|Repos
ensuite|Ensuite
dernier-tour|Dernier tour
mi-temps|Mi-temps
termine|Terminé
ex-abdos|Abdos
ex-burpees|Burpees
ex-chaise|Chaise
ex-ciseaux|Ciseaux
ex-corde-a-sauter|Corde à sauter
ex-crunchs|Crunchs
ex-dips|Dips
ex-fentes|Fentes
ex-fentes-sautees|Fentes sautées
ex-gainage|Gainage
ex-gainage-lateral|Gainage latéral
ex-jumping-jacks|Jumping jacks
ex-kettlebell-swing|Kettlebell swing
ex-montees-de-genoux|Montées de genoux
ex-mountain-climbers|Mountain climbers
ex-planche|Planche
ex-pompes|Pompes
ex-pont-fessier|Pont fessier
ex-rameur|Rameur
ex-releves-de-jambes|Relevés de jambes
ex-russian-twists|Russian twists
ex-shadow-boxing|Shadow boxing
ex-skater|Skater
ex-sprint|Sprint
ex-squats|Squats
ex-squats-sautes|Squats sautés
ex-superman|Superman
ex-talons-fesses|Talons-fesses
ex-tractions|Tractions
ex-velo|Vélo"

i=1
while [ "$i" -le 20 ]; do
  LISTE="$LISTE
tour-$i|Tour $i"
  i=$((i + 1))
done

DOSSIER=$(mktemp -d)
trap 'rm -rf "$DOSSIER"' EXIT

echo "Fabrication des voix avec « $VOIX »…"
printf '{"format":"minuteur-voix","version":1,"voixSysteme":"%s","voix":[' "$VOIX" > "$DOSSIER/voix.json"
SEPARATEUR=""
printf '%s\n' "$LISTE" | while IFS='|' read -r CLE TEXTE; do
  [ -n "$CLE" ] || continue
  say -v "$VOIX" -o "$DOSSIER/$CLE.wav" --file-format=WAVE --data-format=LEI16@22050 "$TEXTE"
  printf '%s{"cle":"%s","texte":"%s","type":"audio/wav","audio":"' "$SEPARATEUR" "$CLE" "$TEXTE" >> "$DOSSIER/voix.json"
  base64 -i "$DOSSIER/$CLE.wav" | tr -d '\n' >> "$DOSSIER/voix.json"
  printf '"}' >> "$DOSSIER/voix.json"
  SEPARATEUR=","
  echo "  ✓ $TEXTE"
done
printf ']}\n' >> "$DOSSIER/voix.json"

mv "$DOSSIER/voix.json" "$SORTIE"
echo ""
echo "Terminé : $SORTIE"
echo "Envoyez ce fichier sur votre iPhone par AirDrop, puis dans l'app : Réglages > Importer le fichier de voix."

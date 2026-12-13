// Service worker : garde une copie de l'app sur l'appareil pour qu'elle se
// lance sans connexion, et installe proprement les nouvelles versions.
//
// À chaque mise en ligne, VERSION change (comme dans js/version.js) : le
// navigateur voit que ce fichier a changé, télécharge la nouvelle version en
// contournant le cache, puis l'app propose « Recharger ».

const VERSION = '0.7.0';
const CACHE = 'minuteur-' + VERSION;
const FICHIERS = [
  './',
  'index.html',
  'style.css',
  'manifest.webmanifest',
  'js/app.js',
  'js/audio.js',
  'js/enregistrement.js',
  'js/historique.js',
  'js/modeles.js',
  'js/moteur.js',
  'js/sauvegarde.js',
  'js/seances.js',
  'js/sons.js',
  'js/stockage.js',
  'js/version.js',
  'icones/icone.svg',
  'icones/icone-180.png',
  'icones/icone-192.png',
  'icones/icone-512.png',
];

self.addEventListener('install', (evenement) => {
  // « reload » : on va chercher les fichiers sur le serveur, jamais dans le cache du navigateur.
  evenement.waitUntil(
    caches.open(CACHE).then((cache) => cache.addAll(FICHIERS.map((f) => new Request(f, { cache: 'reload' })))),
  );
});

self.addEventListener('activate', (evenement) => {
  evenement.waitUntil(
    caches.keys()
      .then((cles) => Promise.all(cles.filter((c) => c.startsWith('minuteur-') && c !== CACHE).map((c) => caches.delete(c))))
      .then(() => self.clients.claim()),
  );
});

// L'app répond toujours depuis sa copie locale : lancement immédiat, même hors ligne.
self.addEventListener('fetch', (evenement) => {
  const requete = evenement.request;
  if (requete.method !== 'GET' || new URL(requete.url).origin !== self.location.origin) return;
  evenement.respondWith(
    caches.open(CACHE)
      .then((cache) => cache.match(requete, { ignoreSearch: true }))
      .then((reponse) => reponse || fetch(requete)),
  );
});

// L'app demande d'activer la nouvelle version quand vous touchez « Recharger ».
self.addEventListener('message', (evenement) => {
  if (evenement.data === 'activer') self.skipWaiting();
});

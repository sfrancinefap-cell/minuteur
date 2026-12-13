// Enregistrement de votre voix pour un nom d'exercice (4 secondes au plus).
// Pendant l'enregistrement, iOS met la musique en pause. Ensuite, le micro est
// libéré et l'app revient au mode qui se mélange à la musique.
import * as audio from './audio.js';

const DUREE_MAX_MS = 4000;

export const enregistrementPossible = () =>
  !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia && window.MediaRecorder);

// Démarre l'enregistrement. Renvoie { arreter(), resultat } :
// « resultat » se résout à l'arrêt (manuel ou après 4 s) avec { octets, type }.
export async function enregistrer() {
  audio.preparerMicro();
  let flux;
  try {
    flux = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: false, noiseSuppression: true, autoGainControl: true },
    });
  } catch (e) {
    audio.libererMicro();
    throw e;
  }

  const format = ['audio/mp4', 'audio/webm;codecs=opus', 'audio/webm'].find((t) => MediaRecorder.isTypeSupported(t));
  const enregistreur = new MediaRecorder(flux, format ? { mimeType: format } : undefined);
  const morceaux = [];
  enregistreur.ondataavailable = (e) => { if (e.data && e.data.size) morceaux.push(e.data); };

  const resultat = new Promise((resoudre, rejeter) => {
    enregistreur.onstop = async () => {
      flux.getTracks().forEach((piste) => piste.stop());
      audio.libererMicro();
      const blob = new Blob(morceaux, { type: enregistreur.mimeType || format || 'audio/mp4' });
      resoudre({ octets: await blob.arrayBuffer(), type: blob.type });
    };
    enregistreur.onerror = (e) => {
      flux.getTracks().forEach((piste) => piste.stop());
      audio.libererMicro();
      rejeter(e.error || e);
    };
  });

  const minuterie = setTimeout(() => arreter(), DUREE_MAX_MS);
  function arreter() {
    clearTimeout(minuterie);
    if (enregistreur.state !== 'inactive') enregistreur.stop();
  }
  enregistreur.start();
  return { arreter, resultat };
}

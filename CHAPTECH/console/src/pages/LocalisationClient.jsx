import { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';

const API_BASE = import.meta.env.VITE_API_BASE || 'https://chaptech.fibretrack.mantota.com/api/v1';

export default function LocalisationClient() {
  const { token } = useParams();
  const [infos, setInfos] = useState(null);
  const [erreur, setErreur] = useState('');
  const [chargement, setChargement] = useState(true);
  const [envoi, setEnvoi] = useState(false);
  const [succes, setSucces] = useState(false);

  useEffect(() => {
    let actif = true;
    fetch(`${API_BASE}/localisation/${encodeURIComponent(token)}`, {
      headers: { Accept: 'application/json' },
    })
      .then(async (r) => {
        const j = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(j.message || 'Lien de localisation invalide ou expiré.');
        return j;
      })
      .then((data) => {
        if (actif) {
          setInfos(data);
          if (data.deja_recu) setSucces(true);
        }
      })
      .catch((e) => {
        if (actif) setErreur(e.message || 'Impossible de charger la demande.');
      })
      .finally(() => {
        if (actif) setChargement(false);
      });
    return () => {
      actif = false;
    };
  }, [token]);

  function partagerPosition() {
    if (!navigator.geolocation) {
      setErreur('La géolocalisation n\'est pas supportée par votre navigateur.');
      return;
    }
    setErreur('');
    setEnvoi(true);
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        try {
          const res = await fetch(`${API_BASE}/localisation/${encodeURIComponent(token)}`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Accept: 'application/json',
            },
            body: JSON.stringify({
              lat: pos.coords.latitude,
              lng: pos.coords.longitude,
              precision_m: Math.round(pos.coords.accuracy || 0),
            }),
          });
          const json = await res.json().catch(() => ({}));
          if (!res.ok) throw new Error(json.message || 'Erreur lors de l\'envoi.');
          setSucces(true);
          setInfos((prev) => ({
            ...prev,
            deja_recu: true,
            client_lat: json.client_lat,
            client_lng: json.client_lng,
          }));
        } catch (e) {
          setErreur(e.message || 'Échec de l\'envoi de la position.');
        } finally {
          setEnvoi(false);
        }
      },
      (geoErr) => {
        setEnvoi(false);
        if (geoErr.code === 1) {
          setErreur('Veuillez autoriser l\'accès à la localisation dans votre navigateur puis réessayer.');
        } else {
          setErreur('Impossible de capter votre GPS. Activez la localisation et réessayez.');
        }
      },
      { enableHighAccuracy: true, timeout: 20000, maximumAge: 0 },
    );
  }

  return (
    <div className="min-h-screen bg-slate-50 flex items-center justify-center p-4">
      <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-sm space-y-5">
        <div className="flex items-center justify-between">
          <span className="inline-block rounded-lg bg-[#142D4E] px-3 py-1 text-xs font-extrabold tracking-wide text-white">
            {infos?.entreprise_nom || 'CHAPTECH'}
          </span>
          <span className="text-[11px] font-semibold text-slate-400">Localisation Client</span>
        </div>

        {chargement ? (
          <p className="text-sm text-slate-500 py-6 text-center">Chargement de votre fiche...</p>
        ) : erreur && !infos ? (
          <div className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-xs font-semibold text-rose-700">
            {erreur}
          </div>
        ) : (
          <>
            <div>
              <h1 className="text-lg font-extrabold text-[#142D4E]">
                Bonjour {infos?.client_nom || 'Client'}
              </h1>
              <p className="text-xs text-slate-500 mt-1">
                Partagez votre position exacte pour aider notre équipe technique à vous localiser rapidement.
              </p>
              {(infos?.adresse || infos?.ville_nom) && (
                <div className="mt-3 rounded-xl bg-slate-50 border border-slate-200 px-3.5 py-2.5 text-xs text-slate-700">
                  <span className="font-bold">Adresse enregistrée : </span>
                  {[infos?.adresse, infos?.ville_nom].filter(Boolean).join(', ')}
                </div>
              )}
            </div>

            {erreur && (
              <div className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs font-semibold text-rose-700">
                {erreur}
              </div>
            )}

            {succes ? (
              <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 space-y-2">
                <p className="text-sm font-extrabold text-emerald-800">
                  Position GPS enregistrée avec succès
                </p>
                <p className="text-xs text-emerald-700">
                  Coordonnées transmises : {Number(infos?.client_lat || 0).toFixed(5)}, {Number(infos?.client_lng || 0).toFixed(5)}
                </p>
                <button
                  type="button"
                  onClick={partagerPosition}
                  disabled={envoi}
                  className="mt-2 w-full rounded-xl border border-emerald-300 bg-white px-4 py-2 text-xs font-bold text-emerald-800 hover:bg-emerald-100 transition-colors"
                >
                  {envoi ? 'Actualisation...' : 'Actualiser ma position'}
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={partagerPosition}
                disabled={envoi}
                className="w-full rounded-xl bg-[#0284C7] hover:bg-[#0369A1] disabled:opacity-60 px-4 py-3.5 text-sm font-extrabold text-white shadow-xs transition-colors"
              >
                {envoi ? 'Détection GPS en cours...' : 'Partager ma position GPS'}
              </button>
            )}
          </>
        )}
      </div>
    </div>
  );
}

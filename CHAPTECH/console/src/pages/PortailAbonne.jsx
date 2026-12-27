import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';

const SYMPTOMES = [
  { val: 'voyant_los_rouge', label: 'Voyant LOS rouge clignotant sur ma box' },
  { val: 'connexion_coupee', label: 'Plus aucune connexion Internet' },
  { val: 'cable_arrache', label: 'Câble fibre arraché ou endommagé' },
  { val: 'debit_lent', label: 'Débit très lent ou coupures fréquentes' },
  { val: 'autre', label: 'Autre problème fibre optique' },
];

const VILLES = ['Matoto', 'Sonfonia', 'Ratoma', 'Kaloum', 'Dixinn', 'Coyah'];

export default function PortailAbonne() {
  const [onglet, setOnglet] = useState('assistant'); // 'assistant' | 'suivi' | 'panne'
  const [ville, setVille] = useState('Matoto');
  const [statutReseau, setStatutReseau] = useState(null);

  // Chat Assistant Abonné
  const [messages, setMessages] = useState([
    {
      role: 'bot',
      text: 'Bonjour ! Je suis l\'Assistant Abonné Fibre ChapTech. Sélectionnez votre quartier ci-dessus pour vérifier l\'état du réseau ou posez-moi votre question.',
    },
  ]);
  const [inputMsg, setInputMsg] = useState('');
  const [envoiChat, setEnvoiChat] = useState(false);

  // Suivi intervention
  const [querySuivi, setQuerySuivi] = useState('');
  const [resSuivi, setResSuivi] = useState(null);
  const [chargeSuivi, setChargeSuivi] = useState(false);

  // Signalement panne
  const [formPanne, setFormPanne] = useState({
    nom: '', telephone: '', ville_zone: 'Matoto', quartier: '',
    symptome: 'voyant_los_rouge', details: '', latitude: '', longitude: '',
  });
  const [envoiPanne, setEnvoiPanne] = useState(false);
  const [ticketCree, setTicketCree] = useState(null);
  const [erreur, setErreur] = useState(null);

  async function chargerStatutReseau(v) {
    try {
      const r = await fetch(`/api/v1/public/abonne/statut-reseau?ville=${encodeURIComponent(v)}`);
      if (r.ok) setStatutReseau(await r.json());
    } catch {}
  }

  useEffect(() => {
    chargerStatutReseau(ville);
  }, [ville]);

  async function envoyerMessage(e) {
    e.preventDefault();
    const txt = inputMsg.trim();
    if (!txt || envoiChat) return;
    setMessages((prev) => [...prev, { role: 'user', text: txt }]);
    setInputMsg('');
    setEnvoiChat(true);
    try {
      const r = await fetch('/api/v1/public/abonne/assistant', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ message: txt, ville }),
      });
      const data = await r.json();
      setMessages((prev) => [
        ...prev,
        { role: 'bot', text: data.reponse || 'Merci pour votre message. Utilisez les onglets ci-dessus pour suivre ou déclarer une panne.' },
      ]);
    } catch {
      setMessages((prev) => [...prev, { role: 'bot', text: 'Service momentanément indisponible. Réessayez dans un instant.' }]);
    } finally {
      setEnvoiChat(false);
    }
  }

  async function lancerSuivi(e) {
    e.preventDefault();
    if (querySuivi.trim().length < 4) return;
    setChargeSuivi(true);
    setErreur(null);
    try {
      const r = await fetch(`/api/v1/public/abonne/suivi?q=${encodeURIComponent(querySuivi.trim())}`);
      const data = await r.json();
      if (!r.ok) throw new Error(data.message || 'Recherche impossible.');
      setResSuivi(data.resultats || []);
    } catch (err) {
      setErreur(err.message);
    } finally {
      setChargeSuivi(false);
    }
  }

  function capturerGps() {
    if (!navigator.geolocation) {
      setErreur('La géolocalisation n\'est pas disponible sur cet appareil.');
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setFormPanne((prev) => ({
          ...prev,
          latitude: pos.coords.latitude.toFixed(6),
          longitude: pos.coords.longitude.toFixed(6),
        }));
      },
      () => setErreur('Autorisez la localisation GPS pour situer votre domicile.')
    );
  }

  async function soumettrePanne(e) {
    e.preventDefault();
    setEnvoiPanne(true);
    setErreur(null);
    try {
      const r = await fetch('/api/v1/public/abonne/signaler-panne', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({
          ...formPanne,
          latitude: formPanne.latitude ? Number(formPanne.latitude) : null,
          longitude: formPanne.longitude ? Number(formPanne.longitude) : null,
        }),
      });
      const data = await r.json();
      if (!r.ok) throw new Error(data.message || 'Impossible d\'enregistrer le signalement.');
      setTicketCree(data);
      setQuerySuivi(data.reference || '');
    } catch (err) {
      setErreur(err.message);
    } finally {
      setEnvoiPanne(false);
    }
  }

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col">
      {/* En-tête Abonné */}
      <header className="bg-[#142D4E] text-white px-4 py-3.5 shadow-sm">
        <div className="max-w-4xl mx-auto flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <img src="/images/logo_chaptech.png" alt="ChapTech" className="w-8 h-8 rounded-lg bg-white p-0.5 object-contain" />
            <div>
              <div className="font-extrabold tracking-tight text-base leading-none">
                CHAP<span className="text-sky-400">TECH</span> <span className="text-xs font-semibold text-sky-200 ml-1">Espace Abonné Fibre</span>
              </div>
              <div className="text-[11px] text-slate-300 mt-0.5">État du réseau, suivi de raccordement et assistance 24h/24</div>
            </div>
          </div>
          <Link to="/login" className="text-xs font-bold px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-white transition">
            Accès Pro
          </Link>
        </div>
      </header>

      <main className="flex-1 max-w-4xl w-full mx-auto px-4 py-6 space-y-5">
        {/* Bandeau État Réseau Temps Réel */}
        <div className={`rounded-2xl border p-4 flex flex-wrap items-center justify-between gap-3 ${
          statutReseau?.statut === 'incident_en_cours'
            ? 'bg-amber-50 border-amber-300 text-amber-950'
            : 'bg-emerald-50 border-emerald-200 text-emerald-950'
        }`}>
          <div className="space-y-1">
            <div className="flex items-center gap-2 text-xs font-extrabold uppercase tracking-wider">
              <span className={`w-2.5 h-2.5 rounded-full ${statutReseau?.statut === 'incident_en_cours' ? 'bg-amber-500 animate-pulse' : 'bg-emerald-500'}`} />
              <span>État du réseau fibre · {ville}</span>
            </div>
            <p className="text-sm font-semibold">
              {statutReseau?.message || 'Vérification de l\'état du réseau en cours...'}
            </p>
          </div>
          <select
            value={ville}
            onChange={(e) => setVille(e.target.value)}
            className="border border-slate-300 bg-white text-slate-800 rounded-lg px-3 py-1.5 text-xs font-bold"
          >
            {VILLES.map((v) => <option key={v} value={v}>{v}</option>)}
          </select>
        </div>

        {/* Navigation 3 onglets */}
        <div className="grid grid-cols-3 gap-2">
          {[
            { id: 'assistant', label: 'Assistant Fibre IA' },
            { id: 'suivi', label: 'Suivre mon intervention' },
            { id: 'panne', label: 'Signaler une panne' },
          ].map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => { setOnglet(t.id); setErreur(null); }}
              className={`py-2.5 px-3 rounded-xl text-xs sm:text-sm font-extrabold border transition cursor-pointer ${
                onglet === t.id
                  ? 'bg-[#142D4E] text-white border-[#142D4E] shadow-sm'
                  : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-100'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        {erreur && (
          <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-semibold">
            {erreur}
          </div>
        )}

        {/* ONGLET 1 : ASSISTANT ABONNÉ IA */}
        {onglet === 'assistant' && (
          <div className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden flex flex-col">
            <div className="p-4 space-y-3 h-[340px] overflow-y-auto bg-slate-50/50">
              {messages.map((m, i) => (
                <div key={i} className={`flex ${m.role === 'user' ? 'justify-end' : 'justify-start'}`}>
                  <div className={`max-w-[85%] rounded-2xl px-4 py-2.5 text-sm whitespace-pre-line ${
                    m.role === 'user'
                      ? 'bg-[#0284C7] text-white rounded-br-sm'
                      : 'bg-white border border-slate-200 text-slate-800 rounded-bl-sm shadow-2xs'
                  }`}>
                    {m.text}
                  </div>
                </div>
              ))}
              {envoiChat && (
                <div className="text-xs text-slate-400 italic">L'assistant vérifie l'état du réseau...</div>
              )}
            </div>
            <form onSubmit={envoyerMessage} className="p-3 bg-white border-t border-slate-200 flex gap-2">
              <input
                type="text"
                placeholder="Ex. Mon voyant LOS est rouge, y a-t-il une coupure à Matoto ?"
                value={inputMsg}
                onChange={(e) => setInputMsg(e.target.value)}
                className="flex-1 border border-slate-300 rounded-xl px-3.5 py-2 text-sm focus:outline-none focus:border-[#0284C7]"
              />
              <button
                type="submit"
                disabled={envoiChat}
                className="px-4 py-2 rounded-xl bg-[#0284C7] hover:bg-[#0369A1] text-white text-sm font-bold cursor-pointer"
              >
                Envoyer
              </button>
            </form>
          </div>
        )}

        {/* ONGLET 2 : SUIVI INTERVENTION */}
        {onglet === 'suivi' && (
          <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-4 shadow-xs">
            <form onSubmit={lancerSuivi} className="flex flex-wrap gap-2">
              <input
                type="text"
                required
                placeholder="Numéro de téléphone ou référence (ex. ABN-2026-0001)"
                value={querySuivi}
                onChange={(e) => setQuerySuivi(e.target.value)}
                className="flex-1 min-w-[220px] border border-slate-300 rounded-xl px-3.5 py-2 text-sm"
              />
              <button
                type="submit"
                disabled={chargeSuivi}
                className="px-5 py-2 rounded-xl bg-[#142D4E] text-white text-sm font-bold cursor-pointer"
              >
                {chargeSuivi ? 'Recherche...' : 'Vérifier'}
              </button>
            </form>

            {resSuivi !== null && (
              resSuivi.length === 0 ? (
                <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-600 text-center">
                  Aucun dossier ou ticket trouvé pour « {querySuivi} ». Vérifiez le numéro ou signalez une panne.
                </div>
              ) : (
                <div className="space-y-3">
                  {resSuivi.map((item, idx) => (
                    <div key={idx} className="p-4 rounded-xl border border-slate-200 bg-slate-50 space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="font-mono font-extrabold text-[#142D4E] text-sm">{item.reference}</span>
                        <span className="text-xs font-bold px-2.5 py-0.5 rounded-full bg-sky-100 text-sky-900">
                          {item.zone}
                        </span>
                      </div>
                      <div className="text-sm font-bold text-slate-800">{item.statut_libelle}</div>
                      <div className="w-full h-2 bg-slate-200 rounded-full overflow-hidden">
                        <div className="h-full bg-[#0284C7]" style={{ width: `${Math.min(100, (item.etape || 1) * 20)}%` }} />
                      </div>
                      <div className="text-[11px] text-slate-500">Enregistré le {item.cree_le}</div>
                    </div>
                  ))}
                </div>
              )
            )}
          </div>
        )}

        {/* ONGLET 3 : SIGNALER UNE PANNE */}
        {onglet === 'panne' && (
          <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-xs">
            {ticketCree ? (
              <div className="text-center py-4 space-y-3">
                <div className="inline-block px-4 py-1.5 rounded-full bg-emerald-100 text-emerald-800 font-extrabold text-sm">
                  Signalement enregistré : {ticketCree.reference}
                </div>
                <p className="text-sm text-slate-700 max-w-md mx-auto">{ticketCree.message}</p>
                <div className="flex justify-center gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => { setOnglet('suivi'); setTicketCree(null); }}
                    className="px-4 py-2 rounded-xl bg-[#142D4E] text-white text-xs font-bold cursor-pointer"
                  >
                    Suivre mon ticket
                  </button>
                  <button
                    type="button"
                    onClick={() => setTicketCree(null)}
                    className="px-4 py-2 rounded-xl border border-slate-300 text-xs font-bold cursor-pointer"
                  >
                    Nouveau signalement
                  </button>
                </div>
              </div>
            ) : (
              <form onSubmit={soumettrePanne} className="space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="text-xs font-bold text-slate-600">Votre nom complet *</label>
                    <input required value={formPanne.nom} onChange={(e) => setFormPanne({ ...formPanne, nom: e.target.value })} className="w-full border border-slate-300 rounded-xl px-3 py-2 text-sm mt-1" />
                  </div>
                  <div>
                    <label className="text-xs font-bold text-slate-600">Téléphone *</label>
                    <input required placeholder="Ex. 620 00 00 00" value={formPanne.telephone} onChange={(e) => setFormPanne({ ...formPanne, telephone: e.target.value })} className="w-full border border-slate-300 rounded-xl px-3 py-2 text-sm mt-1" />
                  </div>
                  <div>
                    <label className="text-xs font-bold text-slate-600">Commune / Ville *</label>
                    <select value={formPanne.ville_zone} onChange={(e) => setFormPanne({ ...formPanne, ville_zone: e.target.value })} className="w-full border border-slate-300 rounded-xl px-3 py-2 text-sm mt-1 bg-white">
                      {VILLES.map((v) => <option key={v} value={v}>{v}</option>)}
                    </select>
                  </div>
                  <div>
                    <label className="text-xs font-bold text-slate-600">Quartier / Repère</label>
                    <input placeholder="Ex. Carrefour Cosa, secteur 2" value={formPanne.quartier} onChange={(e) => setFormPanne({ ...formPanne, quartier: e.target.value })} className="w-full border border-slate-300 rounded-xl px-3 py-2 text-sm mt-1" />
                  </div>
                </div>
                <div>
                  <label className="text-xs font-bold text-slate-600">Que constatez-vous ? *</label>
                  <select value={formPanne.symptome} onChange={(e) => setFormPanne({ ...formPanne, symptome: e.target.value })} className="w-full border border-slate-300 rounded-xl px-3 py-2 text-sm mt-1 bg-white">
                    {SYMPTOMES.map((s) => <option key={s.val} value={s.val}>{s.label}</option>)}
                  </select>
                </div>
                <div>
                  <label className="text-xs font-bold text-slate-600">Précisions (optionnel)</label>
                  <textarea rows="2" placeholder="Ex. Depuis ce matin 9h, voyant rouge fixe..." value={formPanne.details} onChange={(e) => setFormPanne({ ...formPanne, details: e.target.value })} className="w-full border border-slate-300 rounded-xl px-3 py-2 text-sm mt-1" />
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <button
                    type="button"
                    onClick={capturerGps}
                    className="px-3 py-1.5 rounded-lg bg-sky-50 border border-sky-200 text-[#0284C7] text-xs font-bold cursor-pointer"
                  >
                    {formPanne.latitude ? `GPS capturé (${formPanne.latitude}, ${formPanne.longitude})` : 'Joindre ma position GPS'}
                  </button>
                  <button
                    type="submit"
                    disabled={envoiPanne}
                    className="px-5 py-2.5 rounded-xl bg-[#0284C7] hover:bg-[#0369A1] text-white text-sm font-extrabold cursor-pointer"
                  >
                    {envoiPanne ? 'Envoi...' : 'Envoyer le signalement'}
                  </button>
                </div>
              </form>
            )}
          </div>
        )}
      </main>
    </div>
  );
}

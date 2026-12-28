import { useState } from 'react';

const API_BASE = '/api/v1/public/abonne';

const SYMPTOMES = [
  { val: 'voyant_los_rouge', label: 'Voyant LOS rouge sur ma box' },
  { val: 'connexion_coupee', label: 'Plus aucune connexion Internet' },
  { val: 'cable_arrache', label: 'Câble fibre coupé ou arraché' },
  { val: 'debit_lent', label: 'Débit très lent ou coupures répétées' },
  { val: 'autre', label: 'Autre problème sur ma ligne' },
];

export default function PortailAbonne() {
  const [numeroInput, setNumeroInput] = useState('');
  const [profil, setProfil] = useState(null);
  const [chargementProfil, setChargementProfil] = useState(false);
  const [erreurProfil, setErreurProfil] = useState(null);

  const [messages, setMessages] = useState([]);
  const [chatInput, setChatInput] = useState('');
  const [chatEnCours, setChatEnCours] = useState(false);

  const [symptome, setSymptome] = useState('voyant_los_rouge');
  const [details, setDetails] = useState('');
  const [coords, setCoords] = useState({ lat: '', lng: '' });
  const [envoiPanne, setEnvoiPanne] = useState(false);
  const [confirmationPanne, setConfirmationPanne] = useState(null);
  const [erreurPanne, setErreurPanne] = useState(null);

  async function identifierLigne(e, codeForce = null) {
    if (e) e.preventDefault();
    const num = (codeForce || numeroInput).trim();
    if (!num) return;
    setChargementProfil(true);
    setErreurProfil(null);
    setConfirmationPanne(null);
    try {
      const r = await fetch(`${API_BASE}/identifier`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ numero_ligne: num }),
      });
      const data = await r.json();
      if (!r.ok) throw new Error(data.message || 'Numéro de ligne introuvable.');
      setProfil(data);
      setNumeroInput(data.numero_ligne);
      if (!codeForce) {
        setMessages([
          {
            role: 'bot',
            text: data.panne_secteur
              ? `Bonjour ${data.prenom}. ${data.message_reseau} Je reste disponible si vous avez une question.`
              : `Bonjour ${data.prenom}. Votre ligne ${data.numero_ligne} est bien reconnue. Expliquez-moi votre souci (voyant rouge, coupure, lenteur) et je vous guide tout de suite.`,
          },
        ]);
      }
    } catch (err) {
      setErreurProfil(err.message);
    } finally {
      setChargementProfil(false);
    }
  }

  async function envoyerMessage(texteForce = null) {
    const q = (texteForce ?? chatInput).trim();
    if (!q || !profil || chatEnCours) return;
    const nouvelHistorique = [...messages, { role: 'user', text: q }];
    setMessages(nouvelHistorique);
    setChatInput('');
    setChatEnCours(true);
    try {
      const r = await fetch(`${API_BASE}/assistant`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({
          numero_ligne: profil.numero_ligne,
          message: q,
          historique: nouvelHistorique.slice(-6),
        }),
      });
      const data = await r.json();
      setMessages((prev) => [
        ...prev,
        {
          role: 'bot',
          text: data.reponse || 'Je rencontre un souci momentané. Vous pouvez utiliser le formulaire de signalement ci-dessous.',
        },
      ]);
    } catch {
      setMessages((prev) => [
        ...prev,
        { role: 'bot', text: 'Impossible de joindre le service pour le moment. Veuillez réessayer dans un instant.' },
      ]);
    } finally {
      setChatEnCours(false);
    }
  }

  function partagerPosition() {
    if (!navigator.geolocation) return;
    navigator.geolocation.getCurrentPosition(
      (pos) => setCoords({ lat: pos.coords.latitude.toFixed(6), lng: pos.coords.longitude.toFixed(6) }),
      () => {}
    );
  }

  async function signalerPanne(e) {
    e.preventDefault();
    if (!profil || envoiPanne) return;
    setEnvoiPanne(true);
    setErreurPanne(null);
    setConfirmationPanne(null);
    try {
      const r = await fetch(`${API_BASE}/signaler-panne`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({
          numero_ligne: profil.numero_ligne,
          symptome,
          details: details.trim() || null,
          latitude: coords.lat ? Number(coords.lat) : null,
          longitude: coords.lng ? Number(coords.lng) : null,
        }),
      });
      const data = await r.json();
      if (!r.ok) throw new Error(data.message || 'Impossible d\'enregistrer votre signalement.');
      setConfirmationPanne(data.message);
      setDetails('');
      await identifierLigne(null, profil.numero_ligne);
    } catch (err) {
      setErreurPanne(err.message);
    } finally {
      setEnvoiPanne(false);
    }
  }

  function changerDeLigne() {
    setProfil(null);
    setMessages([]);
    setConfirmationPanne(null);
    setErreurPanne(null);
    setErreurProfil(null);
  }

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex flex-col">
      {/* En-tête strictement MOONA Fibre (zéro lien ou mention interne) */}
      <header className="bg-[#142D4E] text-white px-4 py-4 shadow-sm">
        <div className="max-w-5xl mx-auto flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-[#0284C7] flex items-center justify-center font-black text-lg tracking-tight shadow-xs">
              M
            </div>
            <div>
              <h1 className="text-base sm:text-lg font-extrabold tracking-tight">MOONA Fibre</h1>
              <p className="text-[11px] text-sky-200">Espace Assistance Client 24h/24</p>
            </div>
          </div>
          {profil && (
            <button
              type="button"
              onClick={changerDeLigne}
              className="text-xs font-bold px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-white cursor-pointer"
            >
              Changer de ligne
            </button>
          )}
        </div>
      </header>

      <main className="max-w-5xl w-full mx-auto px-4 py-6 flex-1">
        {!profil ? (
          /* ÉTAPE 1 : Identification stricte par Numéro de Ligne */
          <div className="max-w-md mx-auto mt-8 bg-white rounded-2xl border border-slate-200 shadow-sm p-6 space-y-5">
            <div className="text-center space-y-1.5">
              <div className="w-12 h-12 mx-auto rounded-2xl bg-sky-50 text-[#0284C7] flex items-center justify-center font-black text-xl">
                M
              </div>
              <h2 className="text-xl font-extrabold text-[#142D4E]">Accéder à votre assistance</h2>
              <p className="text-xs text-slate-500">
                Saisissez le numéro de ligne figurant sur votre contrat MOONA Fibre pour vérifier votre connexion ou signaler une panne.
              </p>
            </div>

            <form onSubmit={identifierLigne} className="space-y-3">
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Numéro de ligne MOONA
                </label>
                <input
                  type="text"
                  required
                  value={numeroInput}
                  onChange={(e) => setNumeroInput(e.target.value)}
                  placeholder="Ex. MN-2026-001"
                  className="w-full border border-slate-300 rounded-xl px-4 py-3 text-sm font-semibold uppercase tracking-wide focus:outline-none focus:ring-2 focus:ring-[#0284C7]"
                />
              </div>

              {erreurProfil && (
                <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-semibold">
                  {erreurProfil}
                </div>
              )}

              <button
                type="submit"
                disabled={chargementProfil}
                className="w-full py-3 rounded-xl bg-[#0284C7] hover:bg-[#0369A1] text-white font-bold text-sm shadow-xs cursor-pointer disabled:opacity-60"
              >
                {chargementProfil ? 'Vérification de votre ligne...' : 'Vérifier ma ligne'}
              </button>
            </form>

            <div className="pt-3 border-t border-slate-100 text-[11px] text-slate-400 text-center">
              Votre espace est personnel et sécurisé. Aucune donnée d&apos;autres clients n&apos;est accessible.
            </div>
          </div>
        ) : (
          /* ÉTAPE 2 : Espace personnel de l'abonné */
          <div className="space-y-5">
            {/* Bandeau État de ma ligne */}
            <div
              className={`rounded-2xl border p-4 sm:p-5 flex flex-wrap items-center justify-between gap-3 ${
                profil.panne_secteur
                  ? 'bg-amber-50 border-amber-300 text-amber-950'
                  : 'bg-emerald-50 border-emerald-200 text-emerald-950'
              }`}
            >
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span
                    className={`inline-block w-2.5 h-2.5 rounded-full ${
                      profil.panne_secteur ? 'bg-amber-500 animate-pulse' : 'bg-emerald-500'
                    }`}
                  />
                  <span className="text-sm font-extrabold">
                    Bonjour {profil.prenom} | Ligne {profil.numero_ligne}
                  </span>
                  <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-white/70 border border-black/10">
                    {profil.zone}
                  </span>
                </div>
                <p className="text-xs sm:text-sm leading-relaxed">{profil.message_reseau}</p>
              </div>
              <span
                className={`px-3 py-1 rounded-full text-xs font-extrabold ${
                  profil.panne_secteur
                    ? 'bg-amber-200 text-amber-900'
                    : 'bg-emerald-200 text-emerald-900'
                }`}
              >
                {profil.panne_secteur ? 'Incident secteur en cours' : 'Réseau opérationnel'}
              </span>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
              {/* Colonne gauche : Assistant IA MOONA */}
              <section className="lg:col-span-7 bg-white rounded-2xl border border-slate-200 shadow-xs flex flex-col overflow-hidden">
                <div className="px-4 py-3 bg-[#142D4E] text-white flex items-center justify-between">
                  <div>
                    <h2 className="text-sm font-extrabold">Assistant MOONA Fibre</h2>
                    <p className="text-[11px] text-sky-200">Diagnostic instantané de votre connexion</p>
                  </div>
                  <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-400/20 text-emerald-200">
                    En ligne
                  </span>
                </div>

                <div className="p-4 space-y-3 flex-1 min-h-[290px] max-h-[420px] overflow-y-auto bg-slate-50/60">
                  {messages.map((m, idx) => (
                    <div key={idx} className={`flex ${m.role === 'user' ? 'justify-end' : 'justify-start'}`}>
                      <div
                        className={`max-w-[85%] rounded-2xl px-3.5 py-2.5 text-xs sm:text-sm leading-relaxed whitespace-pre-line ${
                          m.role === 'user'
                            ? 'bg-[#0284C7] text-white rounded-br-sm'
                            : 'bg-white border border-slate-200 text-slate-800 rounded-bl-sm shadow-2xs'
                        }`}
                      >
                        {m.text}
                      </div>
                    </div>
                  ))}
                  {chatEnCours && (
                    <div className="flex justify-start">
                      <div className="bg-white border border-slate-200 text-slate-500 rounded-2xl px-3.5 py-2 text-xs">
                        L&apos;assistant analyse votre ligne...
                      </div>
                    </div>
                  )}
                </div>

                <div className="px-4 pt-2.5 pb-1 bg-white border-t border-slate-100 flex flex-wrap gap-1.5">
                  {[
                    'Le voyant LOS de ma box est rouge',
                    'Je n\'ai plus d\'Internet depuis ce matin',
                    'Ma connexion est très lente',
                  ].map((s) => (
                    <button
                      key={s}
                      type="button"
                      onClick={() => envoyerMessage(s)}
                      disabled={chatEnCours}
                      className="text-[11px] font-semibold px-2.5 py-1 rounded-full bg-sky-50 text-[#0284C7] hover:bg-sky-100 border border-sky-200 cursor-pointer"
                    >
                      {s}
                    </button>
                  ))}
                </div>

                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    envoyerMessage();
                  }}
                  className="p-3 bg-white flex gap-2"
                >
                  <input
                    type="text"
                    value={chatInput}
                    onChange={(e) => setChatInput(e.target.value)}
                    placeholder="Décrivez votre problème..."
                    className="flex-1 border border-slate-300 rounded-xl px-3.5 py-2 text-xs sm:text-sm focus:outline-none focus:ring-2 focus:ring-[#0284C7]"
                  />
                  <button
                    type="submit"
                    disabled={chatEnCours || !chatInput.trim()}
                    className="px-4 py-2 rounded-xl bg-[#142D4E] hover:bg-[#1E3A5F] text-white text-xs sm:text-sm font-bold cursor-pointer disabled:opacity-50"
                  >
                    Envoyer
                  </button>
                </form>
              </section>

              {/* Colonne droite : Signaler une panne + Suivi de mes demandes */}
              <div className="lg:col-span-5 space-y-5">
                <section className="bg-white rounded-2xl border border-slate-200 shadow-xs p-4 space-y-3">
                  <div>
                    <h2 className="text-sm font-extrabold text-[#142D4E]">Signaler une panne à MOONA</h2>
                    <p className="text-[11px] text-slate-500">
                      Si le redémarrage de votre box n&apos;a pas résolu le souci, ouvrez une demande auprès de notre équipe technique.
                    </p>
                  </div>

                  {confirmationPanne && (
                    <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-bold">
                      {confirmationPanne}
                    </div>
                  )}
                  {erreurPanne && (
                    <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-bold">
                      {erreurPanne}
                    </div>
                  )}

                  <form onSubmit={signalerPanne} className="space-y-3">
                    <div>
                      <label className="block text-xs font-bold text-slate-700 mb-1">Problème constaté</label>
                      <select
                        value={symptome}
                        onChange={(e) => setSymptome(e.target.value)}
                        className="w-full border border-slate-300 rounded-xl px-3 py-2 text-xs sm:text-sm bg-white"
                      >
                        {SYMPTOMES.map((s) => (
                          <option key={s.val} value={s.val}>
                            {s.label}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label className="block text-xs font-bold text-slate-700 mb-1">Précisions (optionnel)</label>
                      <textarea
                        rows={2}
                        value={details}
                        onChange={(e) => setDetails(e.target.value)}
                        placeholder="Ex. coupure depuis 9h, câble extérieur intact..."
                        className="w-full border border-slate-300 rounded-xl px-3 py-2 text-xs sm:text-sm"
                      />
                    </div>

                    <div className="flex items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={partagerPosition}
                        className="text-[11px] font-bold text-[#0284C7] hover:underline cursor-pointer"
                      >
                        {coords.lat ? `Position ajoutée (${coords.lat}, ${coords.lng})` : 'Partager ma position GPS (optionnel)'}
                      </button>
                    </div>

                    <button
                      type="submit"
                      disabled={envoiPanne}
                      className="w-full py-2.5 rounded-xl bg-[#0284C7] hover:bg-[#0369A1] text-white text-xs sm:text-sm font-bold cursor-pointer disabled:opacity-60"
                    >
                      {envoiPanne ? 'Envoi en cours...' : 'Signaler une panne à MOONA'}
                    </button>
                  </form>
                </section>

                {/* Suivi de mes demandes SAV personnelles uniquement */}
                <section className="bg-white rounded-2xl border border-slate-200 shadow-xs p-4 space-y-3">
                  <h2 className="text-sm font-extrabold text-[#142D4E]">Mes demandes de dépannage</h2>
                  {!profil.mes_tickets || profil.mes_tickets.length === 0 ? (
                    <p className="text-xs text-slate-500">Aucune demande de dépannage en cours sur votre ligne.</p>
                  ) : (
                    <div className="space-y-2.5">
                      {profil.mes_tickets.map((t) => (
                        <div key={t.reference} className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-1.5">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-extrabold text-[#142D4E]">{t.reference}</span>
                            <span className="text-[10px] text-slate-500">{t.cree_le}</span>
                          </div>
                          <div className="text-xs font-semibold text-slate-700">{t.statut_libelle}</div>
                          <div className="w-full h-1.5 rounded-full bg-slate-200 overflow-hidden">
                            <div
                              className={`h-full rounded-full ${t.statut === 'resolu' ? 'bg-emerald-500' : 'bg-[#0284C7]'}`}
                              style={{ width: `${Math.min(100, (t.etape || 1) * 20)}%` }}
                            />
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </section>
              </div>
            </div>
          </div>
        )}
      </main>

      <footer className="py-4 text-center text-[11px] text-slate-400">
        MOONA Fibre | Service Client et Assistance Technique
      </footer>
    </div>
  );
}

import { useState, useRef, useEffect } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { api } from '../api.js';
import { useAuth } from '../auth.jsx';

const EXEMPLES_RACCORDEMENT = [
  'Combien de techniciens et chefs d\'équipe avons-nous ?',
  'Fais le point sur nos dossiers du jour',
  'Crée une fiche client et propose une équipe',
  'État exact des ports FAT utilisés et restants',
];

const EXEMPLES_GFO = [
  'Quels PBO sont actuellement saturés sur notre réseau ?',
  'Fais le point sur nos tickets de maintenance ouverts',
  'Simule une coupure sur le câble CKYMTT01-144FO-04',
  'Quel est l\'état du stock tampon de nos prestataires ?',
];

/** Met en gras les segments **...** sans afficher les astérisques */
function enGras(texte) {
  const morceaux = String(texte).split(/(\*\*[^*]+\*\*)/g);
  return morceaux.map((m, i) =>
    m.startsWith('**') && m.endsWith('**') && m.length > 4
      ? <strong key={i} className="font-extrabold text-slate-900">{m.slice(2, -2)}</strong>
      : <span key={i}>{m.replace(/\*+/g, '')}</span>
  );
}

/** Rendu propre : retire tout bloc JSON parasite {"reponse": ...} puis formate paragraphes et listes */
function TexteIa({ texte, erreur }) {
  let rawText = String(texte || '');
  const trimmed = rawText.trim();
  if (trimmed.startsWith('{') && trimmed.includes('"reponse"')) {
    try {
      const parsed = JSON.parse(trimmed);
      if (parsed && typeof parsed.reponse === 'string') {
        rawText = parsed.reponse;
      }
    } catch {}
  } else if (rawText.includes('"reponse"') && rawText.includes('{')) {
    const idx = rawText.indexOf('{');
    const tail = rawText.slice(idx);
    if (tail.includes('"chiffres_cles"') || tail.includes('"tableau"') || tail.includes('"recommandations"')) {
      const before = rawText.slice(0, idx).trim();
      if (before) {
        rawText = before;
      } else {
        try {
          const parsed = JSON.parse(tail.slice(0, tail.lastIndexOf('}') + 1));
          if (parsed?.reponse) rawText = parsed.reponse;
        } catch {}
      }
    }
  }
  const brut = rawText
    .replace(/\r/g, '')
    .replace(/([.:;!?)])\s+(?=\d{1,2}[.)]\s+\S)/g, '$1\n')
    .replace(/:\s+(?=-\s+\S)/g, ':\n')
    .replace(/\s+-\s+(?=[A-ZÉÈÊÀÂÔÎÙ][^\n]{2,}:)/g, '\n- ');

  const blocs = [];
  let courant = null;
  brut.split('\n').forEach((ligne) => {
    const l = ligne.trim();
    if (!l) { courant = null; return; }
    const num = l.match(/^(\d{1,2})[.)]\s+(.*)$/);
    const puce = l.match(/^[-\u2022*]\s+(.*)$/);
    if (num || puce) {
      const type = num ? 'ol' : 'ul';
      if (!courant || courant.type !== type) {
        courant = { type, items: [] };
        blocs.push(courant);
      }
      courant.items.push({ n: num ? num[1] : null, t: num ? num[2] : puce[1] });
    } else {
      courant = null;
      blocs.push({ type: 'p', t: l });
    }
  });

  const couleur = erreur ? 'text-rose-700 font-semibold' : 'text-slate-800';
  return (
    <div className={`space-y-2 text-xs leading-relaxed ${couleur}`}>
      {blocs.map((b, i) => {
        if (b.type === 'p') return <p key={i}>{enGras(b.t)}</p>;
        return (
          <ul key={i} className="space-y-1.5">
            {b.items.map((it, j) => (
              <li key={j} className="flex gap-2 rounded-lg bg-slate-50 px-2.5 py-1.5">
                <span className={`shrink-0 font-extrabold ${b.type === 'ol' ? 'text-[#0284C7]' : 'text-[#142D4E]'}`}>
                  {b.type === 'ol' ? `${it.n}.` : '\u2022'}
                </span>
                <span className="min-w-0 break-words">{enGras(it.t)}</span>
              </li>
            ))}
          </ul>
        );
      })}
    </div>
  );
}

function buildMessageAccueil(estModeGfo) {
  return {
    id: 'init',
    role: 'ia',
    reponse: estModeGfo
      ? 'Bonjour. Je suis Chap IA, votre assistant dédié à la maintenance et à la supervision de votre réseau FTTH (câbles, SPC, PBO saturés, soudures, simulation de coupure, tickets maintenance et stock tampon prestataires). Comment puis-je vous aider ?'
      : 'Bonjour. Je suis Chap IA, connectée en temps réel à votre espace ChapTech (équipes, dossiers, dispatching, stocks, EPI, boîtiers FAT et ChatTech). Vous pouvez me poser toute question ou préparer une action avec validation sécurisée.',
    chiffres_cles: [],
    tableau: null,
    recommandations: [],
    actions_proposees: [],
  };
}

export default function ChapIaCopilot() {
  const { compte } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();

  const mods = compte?.modules_actifs || {};
  const estModeGfo = Boolean(mods.reseau_ftth) && mods.raccordement === false;
  const EXEMPLES_RAPIDES = estModeGfo ? EXEMPLES_GFO : EXEMPLES_RACCORDEMENT;

  const [ouvert, setOuvert] = useState(false);
  const [question, setQuestion] = useState('');
  const [chargement, setChargement] = useState(false);
  const [enregistrement, setEnregistrement] = useState(false);
  const [actionEnCours, setActionEnCours] = useState(null);
  const [actionsExecutees, setActionsExecutees] = useState({});
  const [echangeList, setEchangeList] = useState(() => [buildMessageAccueil(estModeGfo)]);

  useEffect(() => {
    setEchangeList([buildMessageAccueil(estModeGfo)]);
  }, [estModeGfo, compte?.id]);

  const mediaRecorderRef = useRef(null);
  const audioChunksRef = useRef([]);
  const finFilRef = useRef(null);

  useEffect(() => {
    const onToggle = () => setOuvert((v) => !v);
    window.addEventListener('chap-ia:toggle', onToggle);
    return () => window.removeEventListener('chap-ia:toggle', onToggle);
  }, []);

  useEffect(() => {
    if (ouvert) {
      finFilRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [echangeList, chargement, ouvert]);

  const rolesAutorises = ['super_admin', 'admin', 'gfo', 'moona', 'coordonnateur', 'superviseur', 'conformite', 'gestionnaire'];
  if (!compte || !rolesAutorises.includes(compte.role)) {
    return null;
  }

  function construireHistoriqueApi(liste) {
    return liste
      .filter((m) => m.id !== 'init' && !m.erreur && (m.texte || m.reponse))
      .slice(-8)
      .map((m) => ({
        role: m.role === 'user' ? 'user' : 'assistant',
        content: m.role === 'user'
          ? (m.texte || '')
          : [
              m.reponse || '',
              Array.isArray(m.chiffres_cles) && m.chiffres_cles.length
                ? 'Chiffres : ' + m.chiffres_cles.map((k) => `${k.label}=${k.valeur}`).join(', ')
                : '',
            ].filter(Boolean).join('\n'),
      }));
  }

  async function envoyerQuestionTexte(texteForce) {
    const q = (texteForce ?? question).trim();
    if (!q || chargement) return;
    const historique = construireHistoriqueApi(echangeList);
    setQuestion('');
    setChargement(true);
    setEchangeList((prev) => [...prev, { id: `u_${Date.now()}`, role: 'user', texte: q }]);

    try {
      const res = await api.post('/ai-admin/copilot', {
        question: q,
        context_page: location.pathname,
        historique,
      });
      setEchangeList((prev) => [
        ...prev,
        {
          id: `ia_${Date.now()}`,
          role: 'ia',
          reponse: res.reponse,
          chiffres_cles: res.chiffres_cles || [],
          tableau: res.tableau || null,
          recommandations: res.recommandations || [],
          actions_proposees: res.actions_proposees || [],
        },
      ]);
    } catch (err) {
      setEchangeList((prev) => [
        ...prev,
        {
          id: `err_${Date.now()}`,
          role: 'ia',
          erreur: true,
          reponse: err?.message || 'Impossible de contacter Chap IA pour le moment.',
        },
      ]);
    } finally {
      setChargement(false);
    }
  }

  async function basculerMicro() {
    if (enregistrement) {
      try {
        mediaRecorderRef.current?.stop();
      } catch {}
      setEnregistrement(false);
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      audioChunksRef.current = [];
      const mr = new MediaRecorder(stream);
      mediaRecorderRef.current = mr;

      mr.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) audioChunksRef.current.push(ev.data);
      };

      mr.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        const blob = new Blob(audioChunksRef.current, { type: 'audio/webm' });
        if (blob.size < 400) return;

        const historique = construireHistoriqueApi(echangeList);
        const userMsgId = `u_${Date.now()}`;
        setChargement(true);
        setEchangeList((prev) => [...prev, { id: userMsgId, role: 'user', texte: '[Question vocale envoyée...]' }]);
        try {
          const fd = new FormData();
          fd.append('audio', blob, 'question_admin.webm');
          fd.append('context_page', location.pathname);
          fd.append('historique', JSON.stringify(historique));
          const res = await api.postForm('/ai-admin/copilot', fd);
          setEchangeList((prev) => [
            ...prev.map((m) =>
              m.id === userMsgId && res.transcription
                ? { ...m, texte: res.transcription }
                : m
            ),
            {
              id: `ia_${Date.now()}`,
              role: 'ia',
              transcription: res.transcription,
              reponse: res.reponse,
              chiffres_cles: res.chiffres_cles || [],
              tableau: res.tableau || null,
              recommandations: res.recommandations || [],
              actions_proposees: res.actions_proposees || [],
            },
          ]);
        } catch (err) {
          setEchangeList((prev) => [
            ...prev,
            {
              id: `err_${Date.now()}`,
              role: 'ia',
              erreur: true,
              reponse: err?.message || 'Erreur lors du traitement vocal Chap IA.',
            },
          ]);
        } finally {
          setChargement(false);
        }
      };

      mr.start();
      setEnregistrement(true);
    } catch {
      alert('Autorisez l\'accès au microphone dans votre navigateur pour parler à Chap IA.');
    }
  }

  async function confirmerAction(act, actionKey) {
    if (act.code === 'ouvrir_dispatch_ia' && act.lien_page) {
      setOuvert(false);
      navigate(act.lien_page);
      return;
    }
    const lockId = actionKey || act.code;
    if (actionsExecutees[lockId]) return;
    setActionEnCours(lockId);
    try {
      const res = await api.post('/ai-admin/executer-action', {
        code: act.code,
        payload: act.payload || {},
      });
      setActionsExecutees((prev) => ({ ...prev, [lockId]: true }));
      setEchangeList((prev) => [
        ...prev,
        {
          id: `act_${Date.now()}`,
          role: 'ia',
          reponse: res.message || 'Action exécutée et enregistrée dans le journal d\'audit.',
          chiffres_cles: res.chiffres_cles || [],
        },
      ]);
    } catch (err) {
      setEchangeList((prev) => [
        ...prev,
        {
          id: `act_err_${Date.now()}`,
          role: 'ia',
          erreur: true,
          reponse: err?.message || 'Action refusée par les garde-fous de sécurité.',
        },
      ]);
    } finally {
      setActionEnCours(null);
    }
  }

  const surZoneBasseOccupee = ['/messagerie', '/cartographie', '/fats', '/reseau-ftth', '/comptes'].some((p) =>
    location.pathname.startsWith(p)
  );

  return (
    <>
      {/* Bouton flottant global Copilote Chap IA · se place en onglet latéral droit sur ChatTech / Cartographie pour ne jamais masquer le bouton Envoyer */}
      {!ouvert && (
        <button
          type="button"
          onClick={() => setOuvert(true)}
          className={
            surZoneBasseOccupee
              ? 'fixed right-0 top-1/2 -translate-y-1/2 z-[9980] flex flex-col items-center gap-1 rounded-l-2xl bg-gradient-to-b from-[#142D4E] via-[#0284C7] to-[#0369A1] px-2.5 py-3 text-[11px] font-extrabold text-white shadow-xl ring-1 ring-white/70 hover:px-3.5 transition-all cursor-pointer'
              : 'fixed bottom-5 right-5 z-[9980] flex items-center gap-2.5 rounded-full bg-gradient-to-r from-[#142D4E] via-[#0284C7] to-[#0369A1] px-4 py-3 text-xs font-extrabold text-white shadow-2xl ring-2 ring-white/80 hover:scale-[1.03] transition-all cursor-pointer'
          }
          title="Ouvrir le Copilote Chap IA (Données Temps Réel, Création de Fiche & Dispatching)"
        >
          <span className="flex h-6 w-6 items-center justify-center rounded-full bg-white/20">
            <svg className="w-3.5 h-3.5 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.2" d="M13 10V3L4 14h7v7l9-11h-7z" />
            </svg>
          </span>
          <span className={surZoneBasseOccupee ? ' tracking-tight leading-none' : ''}>Chap IA</span>
        </button>
      )}

      {/* Tiroir latéral Copilote Chap IA */}
      {ouvert && (
        <div className="fixed inset-y-0 right-0 z-[9995] flex w-full max-w-md flex-col border-l border-slate-200 bg-white shadow-2xl">
          {/* En-tête */}
          <div className="flex items-center justify-between bg-gradient-to-r from-[#142D4E] to-[#0284C7] px-4 py-3.5 text-white">
            <div className="flex items-center gap-2.5">
              <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-white/15 font-black text-sm">
                IA
              </div>
              <div>
                <h3 className="text-sm font-extrabold leading-tight">Copilote Chap IA</h3>
                <p className="text-[11px] text-sky-100">Intelligence opérationnelle temps réel & Voix</p>
              </div>
            </div>
            <div className="flex items-center gap-1.5">
              {echangeList.length > 1 && (
                <button
                  type="button"
                  onClick={() => setEchangeList([MESSAGE_ACCUEIL])}
                  className="rounded-lg bg-white/10 px-2.5 py-1 text-xs font-bold hover:bg-white/20"
                  title="Nouvelle discussion"
                >
                  Nouveau
                </button>
              )}
              <button
                type="button"
                onClick={() => setOuvert(false)}
                className="rounded-lg bg-white/10 px-2.5 py-1 text-xs font-bold hover:bg-white/20"
              >
                Fermer
              </button>
            </div>
          </div>

          {/* Suggestions rapides */}
          <div className="flex gap-1.5 overflow-x-auto border-b border-slate-100 bg-slate-50 px-3 py-2">
            {EXEMPLES_RAPIDES.map((ex, idx) => (
              <button
                key={idx}
                type="button"
                onClick={() => envoyerQuestionTexte(ex)}
                className="shrink-0 rounded-full border border-sky-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-sky-800 hover:bg-sky-50"
              >
                {ex}
              </button>
            ))}
          </div>

          {/* Fil de conversation */}
          <div className="flex-1 space-y-3 overflow-y-auto p-3.5 bg-slate-50/50">
            {echangeList.map((item) =>
              item.role === 'user' ? (
                <div key={item.id} className="flex justify-end">
                  <div className="max-w-[85%] rounded-2xl rounded-br-xs bg-[#0084FF] px-3.5 py-2 text-xs font-medium text-white shadow-xs">
                    {item.texte}
                  </div>
                </div>
              ) : (
                <div key={item.id} className="space-y-2.5 rounded-2xl border border-slate-200 bg-white p-3.5 shadow-xs">
                  {item.transcription && (
                    <p className="rounded-lg bg-sky-50 px-2.5 py-1 text-[11px] text-sky-800">
                      <span className="font-bold">Transcrit :</span> {item.transcription}
                    </p>
                  )}
                  <TexteIa texte={item.reponse} erreur={item.erreur} />

                  {/* KPI Chiffres Clés */}
                  {Array.isArray(item.chiffres_cles) && item.chiffres_cles.length > 0 && (
                    <div className="grid grid-cols-2 gap-2 pt-1">
                      {item.chiffres_cles.map((k, ki) => (
                        <div
                          key={ki}
                          className={`rounded-xl border px-2.5 py-2 ${
                            k.ton === 'succes'
                              ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                              : k.ton === 'alerte'
                                ? 'border-amber-200 bg-amber-50 text-amber-900'
                                : 'border-slate-200 bg-slate-50 text-slate-900'
                          }`}
                        >
                          <p className="text-[10px] font-semibold opacity-75">{k.label}</p>
                          <p className="text-sm font-black">{k.valeur}</p>
                        </div>
                      ))}
                    </div>
                  )}

                  {/* Tableau structuré */}
                  {item.tableau?.colonnes && Array.isArray(item.tableau.lignes) && item.tableau.lignes.length > 0 && (
                    <div className="overflow-x-auto rounded-xl border border-slate-200">
                      <table className="min-w-full text-[11px]">
                        <thead className="bg-slate-100 text-slate-700">
                          <tr>
                            {item.tableau.colonnes.map((c, ci) => (
                              <th key={ci} className="px-2 py-1.5 text-left font-bold">
                                {c}
                              </th>
                            ))}
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {item.tableau.lignes.map((row, ri) => (
                            <tr key={ri}>
                              {(Array.isArray(row) ? row : Object.values(row)).map((val, vi) => (
                                <td key={vi} className="px-2 py-1.5 text-slate-700">
                                  {String(val ?? '')}
                                </td>
                              ))}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}

                  {/* Recommandations */}
                  {Array.isArray(item.recommandations) && item.recommandations.length > 0 && (
                    <ul className="space-y-1 rounded-xl bg-indigo-50/70 p-2.5 text-[11px] text-indigo-950">
                      {item.recommandations.map((rec, ri) => (
                        <li key={ri} className="font-medium">
                          {ri + 1}. {rec}
                        </li>
                      ))}
                    </ul>
                  )}

                  {/* Actions Human-in-the-Loop */}
                  {Array.isArray(item.actions_proposees) && item.actions_proposees.length > 0 && (
                    <div className="space-y-2 pt-1">
                      <p className="text-[10px] font-extrabold uppercase tracking-wider text-slate-400">
                        Validation sécurisée requise (aucune suppression autorisée)
                      </p>
                      {item.actions_proposees.map((act, ai) => {
                        const actionKey = `${item.id}_${act.code}_${ai}`;
                        const dejaFait = Boolean(actionsExecutees[actionKey]);
                        const enCours = actionEnCours === actionKey;
                        return (
                          <div key={ai} className="rounded-xl border border-sky-200 bg-sky-50/70 p-3">
                            <div className="flex items-center justify-between gap-2">
                              <p className="text-xs font-bold text-slate-900">{act.titre}</p>
                              {act.badge && (
                                <span className="rounded-full bg-sky-100 px-2 py-0.5 text-[10px] font-bold text-sky-800">
                                  {act.badge}
                                </span>
                              )}
                            </div>
                            <p className="mt-0.5 text-[11px] text-slate-600">{act.description}</p>

                            {Array.isArray(act.recap) && act.recap.length > 0 && (
                              <div className="mt-2 rounded-lg border border-slate-200 bg-white p-2 text-[11px] space-y-1">
                                {act.recap.map((r, ri) => (
                                  <div key={ri} className="flex items-start justify-between gap-2">
                                    <span className="font-semibold text-slate-500">{r.label}</span>
                                    <span className="font-bold text-slate-800 text-right">{r.valeur}</span>
                                  </div>
                                ))}
                              </div>
                            )}

                            {Array.isArray(act.alertes) && act.alertes.length > 0 && (
                              <div className="mt-2 rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-[11px] font-medium text-amber-900 space-y-0.5">
                                {act.alertes.map((al, ali) => (
                                  <p key={ali}>Attention : {al}</p>
                                ))}
                              </div>
                            )}

                            <div className="mt-2.5 flex flex-wrap items-center gap-2">
                              <button
                                type="button"
                                disabled={enCours || dejaFait}
                                onClick={() => confirmerAction(act, actionKey)}
                                className={`rounded-lg px-3 py-1.5 text-[11px] font-bold text-white transition-colors ${
                                  dejaFait
                                    ? 'bg-emerald-600 cursor-default'
                                    : 'bg-[#0284C7] hover:bg-[#0369A1] disabled:opacity-50 cursor-pointer'
                                }`}
                              >
                                {dejaFait
                                  ? 'Confirmé et exécuté'
                                  : enCours
                                    ? 'Exécution...'
                                    : 'Confirmer et Exécuter'}
                              </button>
                              {act.lien_page && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setOuvert(false);
                                    navigate(act.lien_page);
                                  }}
                                  className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-100 cursor-pointer"
                                >
                                  Voir la page
                                </button>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              )
            )}

            {chargement && (
              <div className="rounded-2xl border border-slate-200 bg-white p-3 text-xs font-semibold text-sky-700 animate-pulse">
                Chap IA vérifie vos données temps réel...
              </div>
            )}
            <div ref={finFilRef} />
          </div>

          {/* Barre de saisie clavier + voix */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              envoyerQuestionTexte();
            }}
            className="flex items-center gap-2 border-t border-slate-200 bg-white p-3"
          >
            <button
              type="button"
              onClick={basculerMicro}
              className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full border transition-all ${
                enregistrement
                  ? 'border-rose-500 bg-rose-600 text-white animate-pulse'
                  : 'border-slate-200 bg-slate-100 text-slate-700 hover:bg-sky-50 hover:text-sky-700'
              }`}
              title={enregistrement ? 'Arrêter et envoyer la voix' : 'Parler à Chap IA'}
            >
              <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M12 1a3 3 0 00-3 3v8a3 3 0 006 0V4a3 3 0 00-3-3zm7 11a7 7 0 01-14 0m7 7v4m-4 0h8" />
              </svg>
            </button>

            <input
              type="text"
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              placeholder={
                enregistrement
                  ? 'Parlez maintenant...'
                  : estModeGfo
                    ? 'Posez votre question sur le réseau FTTH...'
                    : 'Posez votre question...'
              }
              className="flex-1 rounded-full border border-slate-200 bg-slate-50 px-3.5 py-2 text-xs text-slate-900 focus:border-sky-500 focus:bg-white focus:outline-none"
            />

            <button
              type="submit"
              disabled={chargement || !question.trim()}
              className="rounded-full bg-[#0084FF] px-3.5 py-2 text-xs font-bold text-white hover:bg-sky-600 disabled:opacity-40"
            >
              Envoyer
            </button>
          </form>
        </div>
      )}
    </>
  );
}

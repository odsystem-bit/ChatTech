import { useEffect, useState } from 'react';
import { api } from '../api.js';

const CAUSES_GFO = [
  { val: 'cable_coupe', label: 'Câble coupé / sectionné' },
  { val: 'cable_brule', label: 'Câble brûlé' },
  { val: 'cable_vandalise', label: 'Câble vandalisé' },
  { val: 'pbo_sature', label: 'PBO saturé' },
  { val: 'poteau_endommage', label: 'Poteau endommagé' },
  { val: 'defaut_soudure', label: 'Défaut soudure / atténuation' },
  { val: 'autre', label: 'Autre panne réseau' },
];

export default function SavAbonne() {
  const [savData, setSavData] = useState({ tickets_sav: [], lignes: [] });
  const [charge, setCharge] = useState(true);
  const [message, setMessage] = useState(null);
  const [erreur, setErreur] = useState(null);

  const [formLigne, setFormLigne] = useState({
    numero_ligne: '',
    nom_abonne: '',
    telephone: '',
    ville_zone: 'Matoto',
    quartier: '',
    pbo_code: '',
    pbo_port: '',
  });

  const [modalEscalade, setModalEscalade] = useState(null);
  const [formEscalade, setFormEscalade] = useState({ motif_escalade: '', cause: 'cable_coupe' });

  async function charger() {
    setCharge(true);
    try {
      const res = await api.get('/ftth/moona-sav');
      setSavData({
        tickets_sav: Array.isArray(res?.tickets_sav) ? res.tickets_sav : [],
        lignes: Array.isArray(res?.lignes) ? res.lignes : [],
      });
    } catch (err) {
      setErreur(err.message);
    } finally {
      setCharge(false);
    }
  }

  useEffect(() => {
    charger();
  }, []);

  async function enregistrerLigne(e) {
    e.preventDefault();
    setErreur(null);
    setMessage(null);
    try {
      await api.post('/ftth/moona-sav/lignes', {
        ...formLigne,
        pbo_port: formLigne.pbo_port ? Number(formLigne.pbo_port) : null,
      });
      setMessage(`Ligne ${formLigne.numero_ligne.toUpperCase()} enregistrée.`);
      setFormLigne({
        numero_ligne: '',
        nom_abonne: '',
        telephone: '',
        ville_zone: 'Matoto',
        quartier: '',
        pbo_code: '',
        pbo_port: '',
      });
      charger();
    } catch (err) {
      setErreur(err.message);
    }
  }

  async function changerStatut(id, statut) {
    setErreur(null);
    setMessage(null);
    try {
      await api.patch(`/ftth/moona-sav/${id}`, { statut });
      setMessage('Statut du dossier SAV mis à jour.');
      charger();
    } catch (err) {
      setErreur(err.message);
    }
  }

  async function confirmerEscaladeGfo(e) {
    e.preventDefault();
    if (!modalEscalade) return;
    setErreur(null);
    setMessage(null);
    try {
      const res = await api.post(`/ftth/moona-sav/${modalEscalade.id}/escalader-gfo`, formEscalade);
      setMessage(res.message || 'Ticket transmis à GFO Guinée.');
      setModalEscalade(null);
      setFormEscalade({ motif_escalade: '', cause: 'cable_coupe' });
      charger();
    } catch (err) {
      setErreur(err.message);
    }
  }

  const nbOuverts = savData.tickets_sav.filter((t) => t.statut !== 'resolu').length;

  return (
    <div className="space-y-5">
      {/* En-tête simple ChapTech / MOONA */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-extrabold text-[#142D4E]">SAV Abonnés</h1>
          <p className="text-xs text-slate-500">
            Réception des signalements clients (/abonne), dispatch équipe interne ou escalade vers le gestionnaire réseau (GFO) si la panne vient de la fibre.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <a
            href="/abonne"
            target="_blank"
            rel="noreferrer"
            className="px-3 py-2 rounded-lg border border-sky-200 bg-sky-50 text-[#0284C7] text-xs font-bold hover:bg-sky-100"
          >
            Ouvrir Portail Abonné
          </a>
          <button
            type="button"
            onClick={charger}
            className="px-3 py-2 rounded-lg bg-[#142D4E] text-white text-xs font-bold cursor-pointer"
          >
            {charge ? 'Actualisation...' : 'Actualiser'}
          </button>
        </div>
      </div>

      {/* KPIs simples */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="bg-white rounded-xl border border-slate-200 p-4">
          <div className="text-xs text-slate-500 font-semibold">Tickets SAV actifs</div>
          <div className="text-2xl font-black text-[#142D4E] mt-1">{nbOuverts}</div>
        </div>
        <div className="bg-white rounded-xl border border-slate-200 p-4">
          <div className="text-xs text-slate-500 font-semibold">Total signalements reçus</div>
          <div className="text-2xl font-black text-[#0284C7] mt-1">{savData.tickets_sav.length}</div>
        </div>
        <div className="bg-white rounded-xl border border-slate-200 p-4">
          <div className="text-xs text-slate-500 font-semibold">Lignes abonnés enregistrées</div>
          <div className="text-2xl font-black text-emerald-600 mt-1">{savData.lignes.length}</div>
        </div>
      </div>

      {message && (
        <div className="px-4 py-2.5 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-semibold flex justify-between">
          <span>{message}</span>
          <button onClick={() => setMessage(null)} className="font-bold cursor-pointer">x</button>
        </div>
      )}
      {erreur && (
        <div className="px-4 py-2.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-800 text-xs font-semibold flex justify-between">
          <span>{erreur}</span>
          <button onClick={() => setErreur(null)} className="font-bold cursor-pointer">x</button>
        </div>
      )}

      {/* Liste des tickets SAV */}
      <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-200">
          <h2 className="text-sm font-extrabold text-[#142D4E]">
            Demandes de dépannage clients ({savData.tickets_sav.length})
          </h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead className="bg-slate-50 text-slate-600 uppercase text-[10px]">
              <tr>
                <th className="px-3 py-2.5">Référence</th>
                <th className="px-3 py-2.5">Ligne &amp; Client</th>
                <th className="px-3 py-2.5">Problème &amp; Pré-diagnostic</th>
                <th className="px-3 py-2.5">Secteur</th>
                <th className="px-3 py-2.5">Statut</th>
                <th className="px-3 py-2.5 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {savData.tickets_sav.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-8 text-center text-slate-400">
                    Aucun signalement abonné pour le moment.
                  </td>
                </tr>
              ) : (
                savData.tickets_sav.map((t) => (
                  <tr key={t.id} className="hover:bg-slate-50/70">
                    <td className="px-3 py-2.5 font-extrabold text-[#142D4E]">
                      <div>{t.reference}</div>
                      {t.ticket_gfo_ref && (
                        <span className="inline-block mt-1 px-1.5 py-0.5 rounded bg-purple-100 text-purple-800 text-[10px] font-bold">
                          Transmis GFO : {t.ticket_gfo_ref}
                        </span>
                      )}
                    </td>
                    <td className="px-3 py-2.5">
                      <div className="font-bold text-slate-800">{t.numero_ligne}</div>
                      <div className="text-slate-600">
                        {t.nom_abonne} {t.telephone ? `(${t.telephone})` : ''}
                      </div>
                    </td>
                    <td className="px-3 py-2.5 max-w-xs">
                      <div className="font-bold text-slate-800">{t.symptome}</div>
                      {t.description && <div className="text-slate-600 mt-0.5">{t.description}</div>}
                      {t.diagnostic_ia && <div className="text-[11px] text-sky-700 mt-0.5">{t.diagnostic_ia}</div>}
                    </td>
                    <td className="px-3 py-2.5">
                      <div className="font-semibold">{t.quartier || t.ville_zone}</div>
                      {t.pbo_code && <div className="text-[11px] text-slate-400">{t.pbo_code}</div>}
                    </td>
                    <td className="px-3 py-2.5">
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                          t.statut === 'resolu'
                            ? 'bg-emerald-100 text-emerald-800'
                            : t.statut === 'escalade_gfo'
                            ? 'bg-purple-100 text-purple-800'
                            : t.statut === 'equipe_envoyee'
                            ? 'bg-sky-100 text-sky-800'
                            : 'bg-amber-100 text-amber-800'
                        }`}
                      >
                        {t.statut}
                      </span>
                    </td>
                    <td className="px-3 py-2.5 text-right space-x-1 whitespace-nowrap">
                      {t.statut !== 'resolu' && t.statut !== 'equipe_envoyee' && (
                        <button
                          type="button"
                          onClick={() => changerStatut(t.id, 'equipe_envoyee')}
                          className="px-2.5 py-1 rounded-md bg-sky-600 hover:bg-sky-700 text-white text-[11px] font-bold cursor-pointer"
                        >
                          Envoyer équipe SAV
                        </button>
                      )}
                      {t.statut !== 'resolu' && t.statut !== 'escalade_gfo' && (
                        <button
                          type="button"
                          onClick={() => {
                            setModalEscalade(t);
                            setFormEscalade({
                              motif_escalade: `Panne réseau confirmée sur le secteur ${t.quartier || t.ville_zone} (ligne ${t.numero_ligne})`,
                              cause: 'cable_coupe',
                            });
                          }}
                          className="px-2.5 py-1 rounded-md bg-purple-600 hover:bg-purple-700 text-white text-[11px] font-bold cursor-pointer"
                        >
                          Transmettre à GFO
                        </button>
                      )}
                      {t.statut !== 'resolu' && (
                        <button
                          type="button"
                          onClick={() => changerStatut(t.id, 'resolu')}
                          className="px-2.5 py-1 rounded-md bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold cursor-pointer"
                        >
                          Résolu
                        </button>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Gestion des numéros de ligne */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <form onSubmit={enregistrerLigne} className="lg:col-span-5 bg-white rounded-xl border border-slate-200 p-4 space-y-2.5">
          <h3 className="text-sm font-extrabold text-[#142D4E]">Attribuer un Numéro de Ligne</h3>
          <div className="grid grid-cols-2 gap-2">
            <input required placeholder="N° Ligne (ex. MN-2026-003)" value={formLigne.numero_ligne} onChange={(e) => setFormLigne({ ...formLigne, numero_ligne: e.target.value })} className="border rounded-lg px-2.5 py-1.5 text-xs uppercase" />
            <input required placeholder="Nom complet client" value={formLigne.nom_abonne} onChange={(e) => setFormLigne({ ...formLigne, nom_abonne: e.target.value })} className="border rounded-lg px-2.5 py-1.5 text-xs" />
            <input placeholder="Téléphone" value={formLigne.telephone} onChange={(e) => setFormLigne({ ...formLigne, telephone: e.target.value })} className="border rounded-lg px-2.5 py-1.5 text-xs" />
            <input placeholder="Ville / Commune" value={formLigne.ville_zone} onChange={(e) => setFormLigne({ ...formLigne, ville_zone: e.target.value })} className="border rounded-lg px-2.5 py-1.5 text-xs" />
            <input placeholder="Quartier" value={formLigne.quartier} onChange={(e) => setFormLigne({ ...formLigne, quartier: e.target.value })} className="border rounded-lg px-2.5 py-1.5 text-xs" />
            <input placeholder="Code PBO (optionnel)" value={formLigne.pbo_code} onChange={(e) => setFormLigne({ ...formLigne, pbo_code: e.target.value })} className="border rounded-lg px-2.5 py-1.5 text-xs" />
            <input type="number" min="1" max="32" placeholder="Port PBO" value={formLigne.pbo_port} onChange={(e) => setFormLigne({ ...formLigne, pbo_port: e.target.value })} className="border rounded-lg px-2.5 py-1.5 text-xs" />
          </div>
          <button type="submit" className="w-full py-2 rounded-lg bg-[#0284C7] hover:bg-[#0369A1] text-white text-xs font-bold cursor-pointer">
            Enregistrer la ligne
          </button>
        </form>

        <div className="lg:col-span-7 bg-white rounded-xl border border-slate-200 overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200">
            <h3 className="text-sm font-extrabold text-[#142D4E]">Lignes abonnés ({savData.lignes.length})</h3>
          </div>
          <div className="overflow-x-auto max-h-64 overflow-y-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-50 text-slate-600 text-[10px] uppercase">
                <tr>
                  <th className="px-3 py-2">N° Ligne</th>
                  <th className="px-3 py-2">Client</th>
                  <th className="px-3 py-2">Secteur</th>
                  <th className="px-3 py-2">FAT / PBO &amp; Port</th>
                  <th className="px-3 py-2">Téléphone</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {savData.lignes.map((l) => (
                  <tr key={l.id}>
                    <td className="px-3 py-2 font-extrabold text-[#0284C7]">{l.numero_ligne}</td>
                    <td className="px-3 py-2 font-semibold">{l.nom_abonne}</td>
                    <td className="px-3 py-2 text-slate-600">{l.quartier ? `${l.quartier} (${l.ville_zone})` : l.ville_zone}</td>
                    <td className="px-3 py-2 font-mono text-[11px] text-slate-700">{l.pbo_code || '-'}{l.pbo_port ? ` #${l.pbo_port}` : ''}</td>
                    <td className="px-3 py-2 text-slate-500">{l.telephone || '-'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {/* Modal transmission vers GFO */}
      {modalEscalade && (
        <div className="fixed inset-0 bg-black/50 z-[1200] flex items-center justify-center p-4">
          <form onSubmit={confirmerEscaladeGfo} className="bg-white rounded-xl max-w-md w-full p-5 space-y-3">
            <h3 className="text-base font-extrabold text-[#142D4E]">
              Transmettre {modalEscalade.reference} à GFO Guinée
            </h3>
            <p className="text-xs text-slate-600">
              Un ticket d&apos;incident réseau sera envoyé dans le tableau de bord de GFO Guinée. Dès que GFO clôture l&apos;incident, ce dossier SAV sera automatiquement marqué résolu.
            </p>
            <div>
              <label className="text-xs font-bold text-slate-700">Nature du défaut réseau</label>
              <select
                value={formEscalade.cause}
                onChange={(e) => setFormEscalade({ ...formEscalade, cause: e.target.value })}
                className="w-full border rounded-lg px-3 py-2 text-xs mt-1"
              >
                {CAUSES_GFO.map((c) => <option key={c.val} value={c.val}>{c.label}</option>)}
              </select>
            </div>
            <div>
              <label className="text-xs font-bold text-slate-700">Motif transmis à GFO</label>
              <textarea
                required
                rows={3}
                value={formEscalade.motif_escalade}
                onChange={(e) => setFormEscalade({ ...formEscalade, motif_escalade: e.target.value })}
                className="w-full border rounded-lg px-3 py-2 text-xs mt-1"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setModalEscalade(null)} className="px-3 py-1.5 rounded-lg border text-xs font-bold cursor-pointer">
                Annuler
              </button>
              <button type="submit" className="px-4 py-1.5 rounded-lg bg-purple-600 hover:bg-purple-700 text-white text-xs font-bold cursor-pointer">
                Envoyer à GFO
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}

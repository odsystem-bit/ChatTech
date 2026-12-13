import { useState, useEffect } from 'react';
import { api } from '../api.js';
import { Bouton, Badge } from '../components/ui.jsx';

const FIELD_TYPES = [
  { value: 'text', label: 'Texte court' },
  { value: 'textarea', label: 'Texte long / Remarque' },
  { value: 'yesno', label: 'Oui / Non' },
  { value: 'checkbox', label: 'Case à cocher' },
  { value: 'rating10', label: 'Note / 10' },
  { value: 'date', label: 'Date' },
  { value: 'select', label: 'Liste déroulante (Options)' },
];

function resolveLogoEntreprise(raw) {
  if (!raw) return './logo.png';
  if (raw.startsWith('http://') || raw.startsWith('https://') || raw.startsWith('data:')) return raw;
  if (raw.startsWith('/storage/')) return `https://chaptech.fibretrack.mantota.com${raw}`;
  return raw;
}

function nouveauChamp(idx = 1) {
  return {
    id: `champ_${Date.now()}_${idx}`,
    label: '',
    type: 'text',
    required: false,
  };
}

function emptyBuilder() {
  return {
    id: null,
    titre: '',
    description: '',
    declaration: "Je certifie que l'intervention a été réalisée conformément aux normes et que le matériel est fonctionnel.",
    sections: [
      {
        titre: 'Informations & Contrôles',
        champs: [nouveauChamp(1)],
      },
    ],
    signatures: ['client', 'technicien'],
  };
}

export default function Fiches() {
  const [fiches, setFiches] = useState([]);
  const [entreprise, setEntreprise] = useState(null);
  const [chargement, setChargement] = useState(true);
  const [message, setMessage] = useState(null);
  const [erreur, setErreur] = useState(null);

  // Import IA
  const [iaFichier, setIaFichier] = useState(null);
  const [iaTexte, setIaTexte] = useState('');
  const [iaEnCours, setIaEnCours] = useState(false);

  // Compositeur visuel & Aperçu Fiche
  const [builderOuvert, setBuilderOuvert] = useState(false);
  const [apercuFiche, setApercuFiche] = useState(null);
  const [form, setForm] = useState(emptyBuilder());
  const [sauvegardeEnCours, setSauvegardeEnCours] = useState(false);

  async function charger() {
    setChargement(true);
    setErreur(null);
    try {
      const res = await api.get('/fiches');
      setFiches(res?.fiches || []);
      setEntreprise(res?.entreprise || null);
    } catch (e) {
      setErreur(e.message || 'Impossible de charger les fiches.');
    } finally {
      setChargement(false);
    }
  }

  useEffect(() => {
    charger();
  }, []);

  async function toggleActif(fiche) {
    try {
      await api.put(`/fiches/${fiche.id}`, { actif: !fiche.actif });
      setMessage(`Fiche « ${fiche.titre} » ${!fiche.actif ? 'activée' : 'désactivée'}.`);
      await charger();
    } catch (e) {
      setErreur(e.message);
    }
  }

  async function supprimerFiche(fiche) {
    if (!confirm(`Supprimer définitivement le modèle « ${fiche.titre} » ?`)) return;
    try {
      await api.delete(`/fiches/${fiche.id}`);
      setMessage('Modèle supprimé.');
      await charger();
    } catch (e) {
      setErreur(e.message);
    }
  }

  async function uploadLogoEntreprise(e) {
    const file = e.target.files?.[0];
    if (!file) return;
    setErreur(null);
    try {
      const fd = new FormData();
      fd.append('logo', file);
      await api.postForm('/entreprise/logo', fd);
      setMessage('Logo officiel de l’entreprise mis à jour et synchronisé sur toutes les fiches.');
      await charger();
    } catch (err) {
      setErreur(err.message || 'Erreur lors de la mise à jour du logo.');
    }
  }

  async function analyserAvecIa(e) {
    e.preventDefault();
    if (!iaFichier && !iaTexte.trim()) {
      setErreur('Importez une image/Word (.docx) ou collez le contenu de votre fiche.');
      return;
    }
    setIaEnCours(true);
    setErreur(null);
    setMessage(null);
    try {
      const fd = new FormData();
      if (iaFichier) fd.append('fichier', iaFichier);
      if (iaTexte.trim()) fd.append('texte', iaTexte.trim());

      const data = await api.postForm('/fiches/analyser-ia', fd);
      const s = data.schema || {};
      setForm({
        id: null,
        titre: s.titre || 'Nouvelle Fiche Entreprise',
        description: s.description || '',
        declaration: s.declaration || '',
        sections: Array.isArray(s.sections) && s.sections.length > 0 ? s.sections : emptyBuilder().sections,
        signatures: Array.isArray(s.signatures) ? s.signatures : ['client', 'technicien'],
      });
      setBuilderOuvert(true);
      setMessage('Fiche décomposée par Chap IA ! Vérifiez les champs ci-dessous puis cliquez sur Publier.');
    } catch (err) {
      setErreur(err.message || 'Analyse IA impossible.');
    } finally {
      setIaEnCours(false);
    }
  }

  function ouvrirEdition(fiche) {
    const s = fiche.schema_json || {};
    setForm({
      id: fiche.id,
      titre: fiche.titre || '',
      description: fiche.description || '',
      declaration: s.declaration || '',
      sections: Array.isArray(s.sections) && s.sections.length > 0 ? s.sections : emptyBuilder().sections,
      signatures: Array.isArray(s.signatures) ? s.signatures : ['client', 'technicien'],
    });
    setBuilderOuvert(true);
  }

  async function enregistrerFiche(e) {
    e.preventDefault();
    if (!form.titre.trim()) {
      setErreur('Le titre de la fiche est obligatoire.');
      return;
    }
    setSauvegardeEnCours(true);
    setErreur(null);
    try {
      const schema_json = {
        declaration: form.declaration,
        sections: form.sections.map((sec) => ({
          titre: sec.titre || 'Section',
          champs: (sec.champs || []).filter((c) => c.label.trim() !== ''),
        })),
        signatures: form.signatures,
      };
      if (form.id) {
        await api.put(`/fiches/${form.id}`, {
          titre: form.titre.trim(),
          description: form.description.trim(),
          schema_json,
        });
        setMessage('Fiche personnalisée mise à jour.');
      } else {
        await api.post('/fiches', {
          titre: form.titre.trim(),
          description: form.description.trim(),
          actif: true,
          schema_json,
        });
        setMessage('Nouvelle fiche publiée pour toutes les équipes de votre entreprise.');
      }
      setBuilderOuvert(false);
      setForm(emptyBuilder());
      await charger();
    } catch (err) {
      setErreur(err.message || 'Erreur lors de la sauvegarde.');
    } finally {
      setSauvegardeEnCours(false);
    }
  }

  function ajouterSection() {
    setForm((f) => ({
      ...f,
      sections: [...f.sections, { titre: `Section ${f.sections.length + 1}`, champs: [nouveauChamp(1)] }],
    }));
  }

  function ajouterChamp(secIdx) {
    setForm((f) => {
      const next = [...f.sections];
      next[secIdx] = { ...next[secIdx], champs: [...next[secIdx].champs, nouveauChamp(next[secIdx].champs.length + 1)] };
      return { ...f, sections: next };
    });
  }

  function majChamp(secIdx, chIdx, key, val) {
    setForm((f) => {
      const next = [...f.sections];
      const champs = [...next[secIdx].champs];
      champs[chIdx] = { ...champs[chIdx], [key]: val };
      next[secIdx] = { ...next[secIdx], champs };
      return { ...f, sections: next };
    });
  }

  function supprimerChamp(secIdx, chIdx) {
    setForm((f) => {
      const next = [...f.sections];
      next[secIdx] = { ...next[secIdx], champs: next[secIdx].champs.filter((_, i) => i !== chIdx) };
      return { ...f, sections: next };
    });
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">Fiches Numériques & Modèles Entreprise</h1>
          <p className="text-xs text-slate-500">
            Configurez les fiches visibles sur le terrain pour vos techniciens : activez les modèles par défaut, importez votre fiche avec l’IA ou composez-la sur mesure.
          </p>
        </div>
        <Bouton variante="primaire" onClick={() => { setForm(emptyBuilder()); setBuilderOuvert(true); }}>
          + Composer une fiche
        </Bouton>
      </div>

      {message && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs font-semibold text-emerald-800">
          ✓ {message}
        </div>
      )}
      {erreur && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-xs font-semibold text-rose-800">
          {erreur}
        </div>
      )}

      {/* Logo & Identité Entreprise */}
      <div className="rounded-xl border border-emerald-200 bg-emerald-50/60 px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
        <span className="font-bold text-emerald-900">
          Synchronisation Temps Réel Active : {fiches.filter((f) => f.actif).length} fiche(s) active(s) transmise(s) à l'APK Technicien et aux Rapports Dossiers
        </span>
        <span className="text-[11px] font-semibold text-emerald-700">API /v1/fiches?actives=1</span>
      </div>

      <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <img
            src={resolveLogoEntreprise(entreprise?.logo_url)}
            onError={(e) => { e.target.style.display = 'none'; }}
            alt="Logo entreprise"
            className="w-14 h-14 rounded-xl object-contain border border-slate-200 bg-slate-50 p-1"
          />
          <div>
            <div className="text-sm font-bold text-slate-900">{entreprise?.nom || 'Votre Entreprise'}</div>
            <div className="text-xs text-slate-500">Ce logo et ce nom apparaissent automatiquement en en-tête de toutes vos fiches client & PDF.</div>
          </div>
        </div>
        <label className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-slate-50 hover:bg-slate-100 px-3 py-2 text-xs font-bold text-slate-700 cursor-pointer">
          <span>Changer le logo officiel</span>
          <input type="file" accept="image/*" onChange={uploadLogoEntreprise} className="hidden" />
        </label>
      </div>

      {/* Import Intelligent par IA */}
      <form onSubmit={analyserAvecIa} className="rounded-xl border border-sky-200 bg-gradient-to-r from-sky-50 via-white to-indigo-50 p-4 shadow-xs space-y-3">
        <div>
          <h3 className="text-sm font-bold text-sky-950">Importer votre propre fiche papier / Word avec l’IA</h3>
          <p className="text-xs text-slate-600">
            Importez une photo de votre fiche actuelle, un fichier Word (<code>.docx</code>) ou décrivez les champs : l’IA la décompose automatiquement en formulaire numérique signable.
          </p>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <input
            type="file"
            accept="image/*,.docx,.txt"
            onChange={(e) => setIaFichier(e.target.files?.[0] || null)}
            className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
          />
          <input
            type="text"
            placeholder="Ou décrivez / collez les rubriques souhaitées (optionnel)…"
            value={iaTexte}
            onChange={(e) => setIaTexte(e.target.value)}
            className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
          />
        </div>
        <div className="flex justify-end">
          <Bouton variante="primaire" type="submit" disabled={iaEnCours}>
            {iaEnCours ? 'Analyse IA en cours…' : 'Décomposer avec l’IA'}
          </Bouton>
        </div>
      </form>

      {/* Liste des modèles configurés */}
      <div className="rounded-xl border border-slate-200 bg-white shadow-xs divide-y divide-slate-100">
        <div className="px-4 py-3 bg-slate-50 flex items-center justify-between">
          <span className="text-xs font-bold text-slate-800">Modèles disponibles pour vos équipes ({fiches.length})</span>
          <span className="text-[11px] text-slate-400">Seules les fiches « Actives » apparaissent sur le téléphone des techniciens</span>
        </div>
        {chargement ? (
          <div className="p-6 text-center text-xs text-slate-400">Chargement des modèles…</div>
        ) : (
          fiches.map((f) => (
            <div key={f.id} className="p-4 flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="flex items-center gap-2">
                  <span className="text-sm font-bold text-slate-900">{f.titre}</span>
                  <Badge couleur={f.type === 'custom' ? 'sky' : 'slate'}>
                    {f.type === 'custom' ? 'Personnalisée' : 'Modèle par défaut'}
                  </Badge>
                  <Badge couleur={f.actif ? 'emerald' : 'rose'}>
                    {f.actif ? 'Active terrain' : 'Désactivée'}
                  </Badge>
                </div>
                {f.description && <p className="text-xs text-slate-500 mt-0.5">{f.description}</p>}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Bouton variante="neutre" onClick={() => setApercuFiche(f)}>
                  Aperçu
                </Bouton>
                <Bouton variante={f.actif ? 'neutre' : 'primaire'} onClick={() => toggleActif(f)}>
                  {f.actif ? 'Désactiver' : 'Activer'}
                </Bouton>
                {f.type === 'custom' && (
                  <>
                    <Bouton variante="secondaire" onClick={() => ouvrirEdition(f)}>Modifier</Bouton>
                    <Bouton variante="danger" onClick={() => supprimerFiche(f)}>Supprimer</Bouton>
                  </>
                )}
              </div>
            </div>
          ))
        )}
      </div>

      {/* Modal Compositeur Visuel */}
      {builderOuvert && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-xs p-4">
          <form onSubmit={enregistrerFiche} className="w-full max-w-3xl max-h-[90vh] overflow-y-auto rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <h3 className="text-base font-bold text-slate-900">
                {form.id ? 'Modifier la fiche personnalisée' : 'Composer une fiche numérique'}
              </h3>
              <button type="button" onClick={() => setBuilderOuvert(false)} className="text-slate-400 hover:text-slate-700 text-xl font-bold">&times;</button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Titre officiel de la fiche *</label>
                <input
                  type="text"
                  required
                  value={form.titre}
                  onChange={(e) => setForm({ ...form, titre: e.target.value })}
                  placeholder="Ex: PV de Réception Client Fibre"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Sous-titre / Description</label>
                <input
                  type="text"
                  value={form.description}
                  onChange={(e) => setForm({ ...form, description: e.target.value })}
                  placeholder="Ex: Document de clôture signé avec le client"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                />
              </div>
            </div>

            {/* Sections & Champs */}
            <div className="space-y-4">
              {form.sections.map((sec, sIdx) => (
                <div key={sIdx} className="rounded-xl border border-slate-200 bg-slate-50/70 p-3 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <input
                      type="text"
                      value={sec.titre}
                      onChange={(e) => {
                        const next = [...form.sections];
                        next[sIdx] = { ...next[sIdx], titre: e.target.value };
                        setForm({ ...form, sections: next });
                      }}
                      className="font-bold text-xs text-slate-900 bg-white border border-slate-300 rounded-lg px-2.5 py-1.5 flex-1"
                      placeholder="Nom de la section"
                    />
                    <Bouton type="button" variante="secondaire" onClick={() => ajouterChamp(sIdx)}>+ Champ</Bouton>
                  </div>

                  <div className="space-y-2">
                    {sec.champs.map((ch, cIdx) => (
                      <div key={ch.id || cIdx} className="flex flex-wrap items-center gap-2 bg-white p-2 rounded-lg border border-slate-200">
                        <input
                          type="text"
                          value={ch.label}
                          onChange={(e) => majChamp(sIdx, cIdx, 'label', e.target.value)}
                          placeholder="Libellé de la question / champ"
                          className="flex-1 min-w-[180px] text-xs border border-slate-200 rounded px-2 py-1"
                        />
                        <select
                          value={ch.type}
                          onChange={(e) => majChamp(sIdx, cIdx, 'type', e.target.value)}
                          className="text-xs border border-slate-200 rounded px-2 py-1 bg-slate-50"
                        >
                          {FIELD_TYPES.map((ft) => (
                            <option key={ft.value} value={ft.value}>{ft.label}</option>
                          ))}
                        </select>
                        <button type="button" onClick={() => supprimerChamp(sIdx, cIdx)} className="text-xs text-rose-600 font-bold px-2">
                          Supprimer
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              ))}
              <Bouton type="button" variante="neutre" onClick={ajouterSection}>+ Ajouter une section</Bouton>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Texte d’engagement / Déclaration avant signature</label>
              <textarea
                rows={2}
                value={form.declaration}
                onChange={(e) => setForm({ ...form, declaration: e.target.value })}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
              />
            </div>

            <div className="flex items-center justify-end gap-3 border-t border-slate-100 pt-3">
              <Bouton type="button" variante="neutre" onClick={() => setBuilderOuvert(false)}>Annuler</Bouton>
              <Bouton type="submit" variante="primaire" disabled={sauvegardeEnCours}>
                {sauvegardeEnCours ? 'Publication…' : 'Publier pour les équipes'}
              </Bouton>
            </div>
          </form>
        </div>
      )}

      {/* Modale d'Aperçu Fiche Mobile / Client */}
      {apercuFiche && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/55 backdrop-blur-xs p-4" onClick={() => setApercuFiche(null)}>
          <div className="w-full max-w-xl max-h-[88vh] overflow-y-auto rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl space-y-4" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div className="flex items-center gap-3">
                {entreprise?.logo_url && (
                  <img src={resolveLogoEntreprise(entreprise.logo_url)} alt="" className="h-10 w-10 rounded-lg object-contain border border-slate-200 p-0.5" />
                )}
                <div>
                  <p className="text-[11px] font-bold uppercase tracking-wider text-sky-700">{entreprise?.nom || 'Entreprise'}</p>
                  <h3 className="text-base font-extrabold text-slate-900">{apercuFiche.titre}</h3>
                </div>
              </div>
              <button type="button" onClick={() => setApercuFiche(null)} className="rounded-lg px-2.5 py-1 text-xs font-bold text-slate-500 hover:bg-slate-100">Fermer</button>
            </div>

            {apercuFiche.type === 'builtin_sbin' && (
              <div className="rounded-xl bg-slate-50 border border-slate-200 p-4 text-xs space-y-2 text-slate-700">
                <p className="font-bold text-slate-900">Sections actives dans l'APK Terrain (Étapes 01 à 05) :</p>
                <ul className="list-disc pl-4 space-y-1">
                  <li>Identification Client, Coordonnées GPS & Lien de localisation</li>
                  <li>Raccordement MSAN / Boîtier FAT, Port attribué & Ports restants libres</li>
                  <li>Métrage câble optique (Départ, Arrivée, Linéaire) & Puissances FAT / PTO (dBm)</li>
                  <li>Équipements posés (Scanner SN/MAC ONT, PTO, Jarretières) & Speedtest</li>
                  <li>Relevé Poteaux géolocalisés & 11 Clichés Conformité CelPros</li>
                </ul>
              </div>
            )}

            {apercuFiche.type === 'builtin_satisfaction' && (
              <div className="rounded-xl bg-slate-50 border border-slate-200 p-4 text-xs space-y-2 text-slate-700">
                <p className="font-bold text-slate-900">Sections actives dans l'APK Terrain (Étape 06 Clôture) :</p>
                <ul className="list-disc pl-4 space-y-1">
                  <li>Contrôles conformité travaux, propreté chantier, test de service et explications client</li>
                  <li>Évaluation qualité client (/10) & Observation libre</li>
                  <li>Signatures tactiles certifiées du Client et du Technicien</li>
                </ul>
              </div>
            )}

            {apercuFiche.type === 'custom' && (apercuFiche.schema_json?.sections || []).map((sec, si) => (
              <div key={si} className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 space-y-2 text-xs">
                <p className="font-extrabold text-slate-900">{sec.titre}</p>
                {(sec.champs || []).map((ch, ci) => (
                  <div key={ci} className="flex items-center justify-between gap-2 rounded-lg bg-white border border-slate-200 px-3 py-2">
                    <span className="font-medium text-slate-800">{ch.label}</span>
                    <span className="rounded bg-sky-50 px-2 py-0.5 text-[10px] font-bold text-sky-800 uppercase">{ch.type}</span>
                  </div>
                ))}
              </div>
            ))}

            {apercuFiche.schema_json?.declaration && (
              <p className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs italic text-amber-950">
                « {apercuFiche.schema_json.declaration} »
              </p>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

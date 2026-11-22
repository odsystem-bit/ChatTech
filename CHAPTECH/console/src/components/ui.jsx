// Petits composants partagés — style clair épuré (Linear / FibreTrack).
import { useCallback, useEffect, useState } from 'react';

export function Champ({ label, ...props }) {
  return (
    <label className="block">
      {label && <span className="mb-1 block text-xs font-semibold uppercase tracking-wider text-slate-600">{label}</span>}
      <input
        className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 shadow-sm outline-none transition-all focus:border-sky-500 focus:ring-1 focus:ring-sky-500"
        {...props}
      />
    </label>
  );
}

export function Select({ label, children, ...props }) {
  return (
    <label className="block">
      {label && <span className="mb-1 block text-xs font-semibold uppercase tracking-wider text-slate-600">{label}</span>}
      <select
        className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 shadow-sm outline-none transition-all focus:border-sky-500 focus:ring-1 focus:ring-sky-500"
        {...props}
      >
        {children}
      </select>
    </label>
  );
}

export function Bouton({ variante = 'primaire', ...props }) {
  const styles = {
    primaire: 'bg-[#142D4E] text-white hover:bg-[#0F223C] shadow-sm',
    accent: 'bg-sky-600 text-white hover:bg-sky-500 shadow-sm',
    danger: 'bg-rose-600 text-white hover:bg-rose-500 shadow-sm',
    neutre: 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 shadow-sm',
  };
  return (
    <button
      className={`rounded-lg px-4 py-2 text-sm font-medium transition-colors disabled:opacity-50 ${styles[variante] ?? styles.primaire}`}
      {...props}
    />
  );
}

export function Tableau({ colonnes, lignes, vide = 'Aucune donnée.' }) {
  return (
    <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-sm">
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b border-slate-200 bg-slate-50 text-left text-xs font-semibold uppercase tracking-wider text-slate-500">
            {colonnes.map((c) => (
              <th key={c.cle ?? c} className="px-4 py-3">
                {c.label ?? c}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {lignes.length === 0 && (
            <tr>
              <td colSpan={colonnes.length} className="px-4 py-8 text-center text-slate-400">
                {vide}
              </td>
            </tr>
          )}
          {lignes.map((ligne, i) => (
            <tr key={ligne.id ?? i} className="border-b border-slate-100 last:border-0 hover:bg-slate-50/70 transition-colors">
              {colonnes.map((c, j) => (
                <td key={j} className="px-4 py-3 text-slate-800">
                  {c.rendu ? c.rendu(ligne) : ligne[c.cle]}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const COULEURS = {
  en_cours: 'bg-amber-50 text-amber-700 border-amber-200',
  termine: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  actif: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  dispatche: 'bg-sky-50 text-sky-700 border-sky-200',
  a_dispatcher: 'bg-amber-50 text-amber-700 border-amber-200',
  a_corriger: 'bg-orange-50 text-orange-800 border-orange-300 font-bold',
  non_traite: 'bg-rose-50 text-rose-700 border-rose-200',
  suspendu: 'bg-rose-50 text-rose-700 border-rose-200',
  resilie: 'bg-slate-100 text-slate-600 border-slate-200',
  valide: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  rejete: 'bg-rose-50 text-rose-700 border-rose-200',
  en_attente: 'bg-amber-50 text-amber-700 border-amber-200',
};

const LABELS = {
  en_cours: 'En cours',
  termine: 'Terminé',
  actif: 'Actif',
  dispatche: 'Dispatché',
  a_dispatcher: 'À dispatcher',
  a_corriger: 'À corriger',
  non_traite: 'Non traité',
  suspendu: 'Suspendu',
  resilie: 'Résilié',
  valide: 'Validé',
  rejete: 'Rejeté',
  en_attente: 'En attente',
};

export function Badge({ valeur }) {
  const style = COULEURS[valeur] ?? 'bg-slate-100 text-slate-700 border-slate-200';
  const label = LABELS[valeur] ?? valeur;
  return (
    <span className={`inline-block rounded-full border px-2.5 py-0.5 text-xs font-medium ${style}`}>
      {label}
    </span>
  );
}

export function EtapePraxedoBadge({ intervention }) {
  if (!intervention) return null;
  const isDone = intervention.statut === 'termine' || intervention.statut_distribution === 'termine';
  const etape = isDone ? 'cloture' : (intervention.etape_terrain || 'accepte');

  const formatH = (str) => {
    if (!str) return '';
    try {
      const d = new Date(str.includes('T') ? str : str.replace(' ', 'T'));
      if (isNaN(d.getTime())) return str.slice(11, 16);
      return `${String(d.getHours()).padStart(2, '0')}h${String(d.getMinutes()).padStart(2, '0')}`;
    } catch {
      return str.slice(11, 16);
    }
  };

  if (isDone || etape === 'cloture') {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-300 bg-emerald-50 px-2.5 py-0.5 text-xs font-bold text-emerald-800 shadow-sm" title={`Clôturé ${intervention.cloture_a || ''}`}>
        <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
        4. Clôturé {intervention.cloture_a ? `(${formatH(intervention.cloture_a)})` : ''}
      </span>
    );
  }
  if (etape === 'sur_place') {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full border border-sky-300 bg-sky-50 px-2.5 py-0.5 text-xs font-bold text-sky-800 shadow-sm animate-pulse" title={`Sur place depuis ${intervention.sur_place_a || ''}`}>
        <span className="h-1.5 w-1.5 rounded-full bg-sky-500" />
        3. Sur place {intervention.sur_place_a ? `(${formatH(intervention.sur_place_a)})` : ''}
      </span>
    );
  }
  if (etape === 'en_route') {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-300 bg-amber-50 px-2.5 py-0.5 text-xs font-bold text-amber-800 shadow-sm" title={`Parti en route à ${intervention.en_route_a || ''}`}>
        <span className="h-1.5 w-1.5 rounded-full bg-amber-500" />
        2. En route {intervention.en_route_a ? `(${formatH(intervention.en_route_a)})` : ''}
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full border border-slate-300 bg-slate-50 px-2.5 py-0.5 text-xs font-medium text-slate-700 shadow-sm">
      <span className="h-1.5 w-1.5 rounded-full bg-slate-400" />
      1. Accepté
    </span>
  );
}

// Charge des données au montage + à chaque appel de `recharger`.
// Retourne {data, chargement, erreur, recharger}.
export function useCharge(requete, deps = []) {
  const [etat, setEtat] = useState({ data: null, chargement: true, erreur: null });

  const recharger = useCallback(() => {
    let actif = true;
    setEtat((e) => ({ ...e, chargement: true, erreur: null }));
    requete()
      .then((data) => actif && setEtat({ data, chargement: false, erreur: null }))
      .catch((erreur) => actif && setEtat({ data: null, chargement: false, erreur }));
    return () => { actif = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);

  useEffect(() => recharger(), [recharger]);

  return { ...etat, recharger };
}

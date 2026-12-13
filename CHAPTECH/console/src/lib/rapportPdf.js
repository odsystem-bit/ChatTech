/**
 * Générateur de rapports imprimables et exportables en PDF pour ChapTech Console
 * Permet aux Superviseurs, Gestionnaires de stock et Responsables Conformité
 * d'exporter des bilans propres, officiels et signables au format PDF.
 */

export function imprimerBilanPoteaux(lignes, { equipeNom = 'Toutes les équipes', debut = '', fin = '' } = {}) {
  const dateStr = new Date().toLocaleDateString('fr-FR', { day: '2-digit', month: 'long', year: 'numeric' });
  const periodeLabel = (debut && fin) ? `Du ${debut} au ${fin}` : (debut ? `À partir du ${debut}` : (fin ? `Jusqu'au ${fin}` : 'Point global cumulé'));

  const totalImplantes = lignes.reduce((s, l) => s + (l.implantes || 0), 0);
  const totalArmes = lignes.reduce((s, l) => s + (l.armes || 0), 0);
  const totalTraverses = lignes.reduce((s, l) => s + (l.traverses || 0), 0);

  const html = `<!DOCTYPE html>
<html lang="fr">
<head>
  <meta charset="UTF-8">
  <title>Bilan Conformité Poteaux — ${equipeNom}</title>
  <style>
    @page { size: A4 portrait; margin: 15mm; }
    body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif; color: #1e293b; margin: 0; padding: 20px; font-size: 11pt; line-height: 1.4; }
    .header { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 2px solid #0284c7; padding-bottom: 12px; margin-bottom: 20px; }
    .title { font-size: 18pt; font-weight: 800; color: #0f172a; margin: 0; }
    .subtitle { font-size: 10pt; color: #64748b; margin-top: 4px; }
    .meta { text-align: right; font-size: 9pt; color: #475569; }
    .cards { display: grid; grid-template-columns: repeat(3, 1fr); gap: 12px; margin-bottom: 24px; }
    .card { background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px; padding: 12px 14px; text-align: center; }
    .card-val { font-size: 20pt; font-weight: 800; color: #0284c7; }
    .card-lbl { font-size: 8.5pt; font-weight: 700; text-transform: uppercase; color: #64748b; margin-top: 4px; }
    table { width: 100%; border-collapse: collapse; margin-bottom: 24px; font-size: 9.5pt; }
    th { background: #f1f5f9; color: #334155; font-weight: 700; text-align: left; padding: 8px 10px; border: 1px solid #cbd5e1; font-size: 8.5pt; text-transform: uppercase; }
    td { padding: 8px 10px; border: 1px solid #e2e8f0; vertical-align: top; }
    tr:nth-child(even) { background: #f8fafc; }
    .badge { display: inline-block; padding: 2px 6px; border-radius: 4px; font-weight: 700; font-size: 8pt; background: #e0f2fe; color: #0369a1; }
    .footer { margin-top: 30px; border-top: 1px solid #e2e8f0; padding-top: 12px; display: flex; justify-content: space-between; font-size: 8.5pt; color: #94a3b8; }
    .signatures { display: grid; grid-template-columns: 1fr 1fr; gap: 40px; margin-top: 30px; page-break-inside: avoid; }
    .sig-box { border: 1px dashed #cbd5e1; border-radius: 6px; padding: 12px; min-height: 70px; }
    .sig-title { font-weight: 700; font-size: 9pt; color: #475569; margin-bottom: 40px; }
    @media print {
      body { padding: 0; }
      .no-print { display: none !important; }
    }
  </style>
</head>
<body>
  <div class="no-print" style="margin-bottom: 15px; padding: 10px; background: #e0f2fe; border-radius: 6px; display: flex; justify-content: space-between; align-items: center;">
    <span>Aperçu avant impression PDF. Cliquez sur le bouton ci-contre pour enregistrer le fichier.</span>
    <button onclick="window.print()" style="background: #0284c7; color: #fff; border: none; padding: 8px 16px; border-radius: 6px; font-weight: 700; cursor: pointer;">Imprimer / Enregistrer en PDF</button>
  </div>

  <div class="header">
    <div>
      <h1 class="title">CHAPTECH — BILAN CONFORMITÉ POTEAUX</h1>
      <div class="subtitle">Poteaux implantés, armés et traversés • Responsable Conformité Réseau</div>
    </div>
    <div class="meta">
      <div><strong>Date d'édition :</strong> ${dateStr}</div>
      <div><strong>Périmètre :</strong> ${equipeNom}</div>
      <div><strong>Période :</strong> ${periodeLabel}</div>
    </div>
  </div>

  <div class="cards">
    <div class="card">
      <div class="card-val">${totalImplantes}</div>
      <div class="card-lbl">Poteaux Implantés (Nouveaux)</div>
    </div>
    <div class="card">
      <div class="card-val">${totalArmes}</div>
      <div class="card-lbl">Poteaux Armés (Consolidation SBEE)</div>
    </div>
    <div class="card">
      <div class="card-val">${totalTraverses}</div>
      <div class="card-lbl">Poteaux Traversés</div>
    </div>
  </div>

  <table>
    <thead>
      <tr>
        <th style="width: 12%;">Date</th>
        <th style="width: 25%;">Client & Contact</th>
        <th style="width: 20%;">Équipe & Chef</th>
        <th style="width: 10%; text-align: center;">Implantés</th>
        <th style="width: 10%; text-align: center;">Armés</th>
        <th style="width: 10%; text-align: center;">Traversés</th>
        <th style="width: 13%;">Points GPS</th>
      </tr>
    </thead>
    <tbody>
      ${lignes.map(l => `
        <tr>
          <td><strong>${l.date || '—'}</strong></td>
          <td>
            <strong>${l.client_nom || 'Client'}</strong><br>
            <span style="font-size: 8.5pt; color: #64748b;">${l.client_tel || ''}</span>
          </td>
          <td>
            <span class="badge">${l.equipe || 'Équipe'}</span><br>
            <span style="font-size: 8.5pt; color: #64748b;">${l.chef_nom || '—'}</span>
          </td>
          <td style="text-align: center; font-weight: 700;">${l.implantes || 0}</td>
          <td style="text-align: center; font-weight: 700;">${l.armes || 0}</td>
          <td style="text-align: center; font-weight: 700;">${l.traverses || 0}</td>
          <td style="font-family: monospace; font-size: 8pt; color: #0369a1;">
            ${(l.gps_implantes?.length || l.gps_armes?.length) ? `${(l.gps_implantes?.length || 0) + (l.gps_armes?.length || 0)} pt(s) GPS` : '—'}
          </td>
        </tr>
      `).join('')}
    </tbody>
  </table>

  <div class="signatures">
    <div class="sig-box">
      <div class="sig-title">Le Responsable Conformité Réseau (Visa / Date)</div>
    </div>
    <div class="sig-box">
      <div class="sig-title">Le Coordonnateur des Opérations (Visa / Signature)</div>
    </div>
  </div>

  <div class="footer">
    <span>ChapTech Telecom Management Platform — Rapport Certifié Conformité</span>
    <span>Page 1 / 1</span>
  </div>

  <script>
    window.addEventListener('load', () => {
      setTimeout(() => window.print(), 400);
    });
  </script>
</body>
</html>`;

  const fenetre = window.open('', '_blank');
  if (fenetre) {
    fenetre.document.open();
    fenetre.document.write(html);
    fenetre.document.close();
  }
}

export function imprimerBilanStockEquipe(articlesStock, mouvements, { equipeNom = 'Équipe terrain', dateStr = '' } = {}) {
  const dateEdition = dateStr || new Date().toLocaleDateString('fr-FR', { day: '2-digit', month: 'long', year: 'numeric' });

  const html = `<!DOCTYPE html>
<html lang="fr">
<head>
  <meta charset="UTF-8">
  <title>Bilan Matériel & Stock — ${equipeNom}</title>
  <style>
    @page { size: A4 portrait; margin: 15mm; }
    body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif; color: #1e293b; margin: 0; padding: 20px; font-size: 10pt; line-height: 1.4; }
    .header { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 2px solid #0284c7; padding-bottom: 12px; margin-bottom: 20px; }
    .title { font-size: 17pt; font-weight: 800; color: #0f172a; margin: 0; }
    .subtitle { font-size: 9.5pt; color: #64748b; margin-top: 4px; }
    .meta { text-align: right; font-size: 9pt; color: #475569; }
    table { width: 100%; border-collapse: collapse; margin-bottom: 24px; font-size: 9.5pt; }
    th { background: #f1f5f9; color: #334155; font-weight: 700; text-align: left; padding: 8px 10px; border: 1px solid #cbd5e1; font-size: 8.5pt; text-transform: uppercase; }
    td { padding: 8px 10px; border: 1px solid #e2e8f0; vertical-align: middle; }
    tr:nth-child(even) { background: #f8fafc; }
    .badge { display: inline-block; padding: 2px 6px; border-radius: 4px; font-weight: 700; font-size: 8pt; }
    .badge-ok { background: #ecfdf5; color: #047857; }
    .badge-warn { background: #fffbeb; color: #b45309; }
    .badge-danger { background: #fef2f2; color: #b91c1c; }
    .signatures { display: grid; grid-template-columns: 1fr 1fr; gap: 40px; margin-top: 30px; page-break-inside: avoid; }
    .sig-box { border: 1px dashed #cbd5e1; border-radius: 6px; padding: 12px; min-height: 70px; }
    .sig-title { font-weight: 700; font-size: 9pt; color: #475569; margin-bottom: 40px; }
    .footer { margin-top: 30px; border-top: 1px solid #e2e8f0; padding-top: 12px; display: flex; justify-content: space-between; font-size: 8.5pt; color: #94a3b8; }
    @media print {
      body { padding: 0; }
      .no-print { display: none !important; }
    }
  </style>
</head>
<body>
  <div class="no-print" style="margin-bottom: 15px; padding: 10px; background: #e0f2fe; border-radius: 6px; display: flex; justify-content: space-between; align-items: center;">
    <span>Aperçu Bilan Matériel Stock. Cliquez sur le bouton ci-contre pour générer le PDF.</span>
    <button onclick="window.print()" style="background: #0284c7; color: #fff; border: none; padding: 8px 16px; border-radius: 6px; font-weight: 700; cursor: pointer;">Imprimer / Enregistrer en PDF</button>
  </div>

  <div class="header">
    <div>
      <h1 class="title">CHAPTECH — BILAN MATÉRIEL & INVENTAIRE VÉHICULE</h1>
      <div class="subtitle">Consommation & Solde Restant en Véhicule • Gestionnaire de Stock</div>
    </div>
    <div class="meta">
      <div><strong>Date d'édition :</strong> ${dateEdition}</div>
      <div><strong>Équipe terrain :</strong> ${equipeNom}</div>
      <div><strong>Statut Inventaire :</strong> Conforme / Audité</div>
    </div>
  </div>

  <table>
    <thead>
      <tr>
        <th style="width: 15%;">Code Article</th>
        <th style="width: 45%;">Désignation Matériel</th>
        <th style="width: 15%; text-align: center;">Unité</th>
        <th style="width: 25%; text-align: right;">Quantité Restante Disponible</th>
      </tr>
    </thead>
    <tbody>
      ${articlesStock.map(s => {
        const qte = s.quantite || 0;
        let badge = 'badge-ok';
        if (qte <= 0) badge = 'badge-danger';
        else if (qte <= 5) badge = 'badge-warn';

        return `
          <tr>
            <td><strong>${s.article?.code || '—'}</strong></td>
            <td>${s.article?.libelle || '—'}</td>
            <td style="text-align: center; color: #64748b;">${s.article?.unite || 'unité'}</td>
            <td style="text-align: right;">
              <span class="badge ${badge}" style="font-size: 10pt; font-family: monospace;">
                ${qte} ${s.article?.unite || ''}
              </span>
            </td>
          </tr>
        `;
      }).join('')}
    </tbody>
  </table>

  <div class="signatures">
    <div class="sig-box">
      <div class="sig-title">Le Chef d'Équipe Terrain (Réceptionnaire)</div>
    </div>
    <div class="sig-box">
      <div class="sig-title">Le Gestionnaire de Stock Central (Émetteur)</div>
    </div>
  </div>

  <div class="footer">
    <span>ChapTech Telecom Management Platform — Bilan Matières Équipe Terrain</span>
    <span>Page 1 / 1</span>
  </div>

  <script>
    window.addEventListener('load', () => {
      setTimeout(() => window.print(), 400);
    });
  </script>
</body>
</html>`;

  const fenetre = window.open('', '_blank');
  if (fenetre) {
    fenetre.document.open();
    fenetre.document.write(html);
    fenetre.document.close();
  }
}

export function imprimerBordereauDotation(demande) {
  if (!demande) return;
  const dateCreation = demande.created_at ? new Date(demande.created_at).toLocaleString('fr-FR') : '—';
  const dateEmission = demande.bordereau_emis_le ? new Date(demande.bordereau_emis_le).toLocaleString('fr-FR') : '—';
  const dateSignature = demande.signe_le ? new Date(demande.signe_le).toLocaleString('fr-FR') : '—';

  let sigSrc = null;
  if (demande.signature_chef) {
    sigSrc = String(demande.signature_chef).startsWith('data:image')
      ? demande.signature_chef
      : `data:image/png;base64,${demande.signature_chef}`;
  }

  const statutMap = {
    soumise: { label: 'DEMANDE SOUMISE — EN ATTENTE DU MAGASIN', bg: '#eff6ff', color: '#1d4ed8' },
    bordereau_emis: { label: 'BORDEREAU ÉMIS — EN ATTENTE DE SIGNATURE DU CHEF', bg: '#fffbeb', color: '#b45309' },
    signee_validee: { label: 'SIGNÉ & VALIDÉ CONTRADICTOIREMENT', bg: '#ecfdf5', color: '#047857' },
    contestee: { label: 'ÉCART CONTESTÉ PAR LE CHEF D\'ÉQUIPE', bg: '#fef2f2', color: '#b91c1c' },
  };
  const st = statutMap[demande.statut] || { label: demande.statut, bg: '#f1f5f9', color: '#334155' };

  const lignes = Array.isArray(demande.lignes) ? demande.lignes : [];

  const html = `<!DOCTYPE html>
<html lang="fr">
<head>
  <meta charset="UTF-8">
  <title>Bordereau Officiel de Dotation — ${demande.reference}</title>
  <style>
    @page { size: A4 portrait; margin: 14mm; }
    body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif; color: #0f172a; margin: 0; padding: 20px; font-size: 10pt; line-height: 1.45; }
    .header { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 3px solid #142D4E; padding-bottom: 14px; margin-bottom: 18px; }
    .title { font-size: 17pt; font-weight: 900; color: #142D4E; margin: 0; letter-spacing: -0.3px; }
    .subtitle { font-size: 9.5pt; color: #475569; margin-top: 4px; font-weight: 600; }
    .meta { text-align: right; font-size: 9pt; color: #334155; }
    .status-banner { padding: 10px 14px; border-radius: 8px; font-weight: 800; font-size: 9.5pt; margin-bottom: 18px; display: flex; justify-content: space-between; align-items: center; background: ${st.bg}; color: ${st.color}; border: 1px solid ${st.color}33; }
    .grid-info { display: grid; grid-template-columns: 1fr 1fr; gap: 14px; margin-bottom: 18px; }
    .info-box { background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px; padding: 10px 14px; font-size: 9pt; }
    .info-box strong { color: #0f172a; }
    table { width: 100%; border-collapse: collapse; margin-bottom: 20px; font-size: 9.5pt; }
    th { background: #142D4E; color: #ffffff; font-weight: 700; text-align: left; padding: 8px 10px; border: 1px solid #142D4E; font-size: 8.5pt; text-transform: uppercase; }
    td { padding: 8px 10px; border: 1px solid #cbd5e1; vertical-align: middle; }
    tr:nth-child(even) { background: #f8fafc; }
    .signatures { display: grid; grid-template-columns: 1fr 1fr; gap: 24px; margin-top: 24px; page-break-inside: avoid; }
    .sig-box { border: 1.5px solid #cbd5e1; border-radius: 8px; padding: 12px 14px; min-height: 135px; background: #fff; }
    .sig-title { font-weight: 800; font-size: 9pt; text-transform: uppercase; color: #142D4E; border-bottom: 1px solid #e2e8f0; padding-bottom: 6px; margin-bottom: 8px; }
    .hash-box { margin-top: 18px; padding: 8px 12px; background: #f1f5f9; border-radius: 6px; font-family: monospace; font-size: 7.5pt; color: #475569; word-break: break-all; }
    .footer { margin-top: 24px; border-top: 1px solid #e2e8f0; padding-top: 10px; display: flex; justify-content: space-between; font-size: 8pt; color: #64748b; }
    @media print { body { padding: 0; } .no-print { display: none !important; } }
  </style>
</head>
<body>
  <div class="no-print" style="margin-bottom: 15px; padding: 10px 14px; background: #e0f2fe; border-radius: 8px; display: flex; justify-content: space-between; align-items: center;">
    <span style="font-weight: 700; color: #0369a1;">Bordereau Officiel Contradictoire ${demande.reference}</span>
    <button onclick="window.print()" style="background: #142D4E; color: #fff; border: none; padding: 8px 16px; border-radius: 6px; font-weight: 700; cursor: pointer;">Imprimer / Télécharger PDF</button>
  </div>

  <div class="header">
    <div>
      <h1 class="title">BORDEREAU DE DOTATION MATÉRIEL</h1>
      <div class="subtitle">Chaîne de Responsabilité Contradictoire à Double Verrou • ChapTech Logistique</div>
    </div>
    <div class="meta">
      <div style="font-size: 12pt; font-weight: 900; color: #142D4E;">${demande.reference}</div>
      <div><strong>Demandé le :</strong> ${dateCreation}</div>
      <div><strong>Émis le :</strong> ${dateEmission}</div>
    </div>
  </div>

  <div class="status-banner">
    <span>STATUT : ${st.label}</span>
    <span>ÉQUIPE : ${demande.equipe?.nom || `#${demande.equipe_id}`}</span>
  </div>

  ${demande.statut === 'contestee' && demande.motif_contestation ? `
    <div style="margin-bottom: 16px; padding: 10px 14px; background: #fef2f2; border: 1.5px solid #f87171; border-radius: 8px; color: #991b1b; font-size: 9.5pt;">
      <strong>MOTIF DE REFUS / ÉCART SIGNALÉ PAR LE CHEF :</strong> ${demande.motif_contestation}
    </div>
  ` : ''}

  <div class="grid-info">
    <div class="info-box">
      <div><strong>Équipe bénéficiaire :</strong> ${demande.equipe?.nom || '—'}</div>
      <div><strong>Chef d'équipe demandeur :</strong> ${demande.demandeur?.nom || '—'}</div>
      ${demande.note_demande ? `<div style="margin-top:4px; color:#475569;"><em>Note Chef :</em> ${demande.note_demande}</div>` : ''}
    </div>
    <div class="info-box">
      <div><strong>Gestionnaire émetteur :</strong> ${demande.gestionnaire?.nom || 'En attente de préparation'}</div>
      <div><strong>Origine stock :</strong> ${demande.de_type === 'ville' ? 'Dépôt Ville' : 'Magasin Central'}</div>
      ${demande.note_gestionnaire ? `<div style="margin-top:4px; color:#475569;"><em>Note Magasin :</em> ${demande.note_gestionnaire}</div>` : ''}
    </div>
  </div>

  <table>
    <thead>
      <tr>
        <th style="width: 14%;">Code</th>
        <th style="width: 30%;">Désignation Matériel</th>
        <th style="width: 11%; text-align: right;">Restant Équipe</th>
        <th style="width: 11%; text-align: right;">Demandé</th>
        <th style="width: 11%; text-align: right;">Accordé</th>
        <th style="width: 10%; text-align: right;">Écart</th>
        <th style="width: 13%; text-align: right;">Reçu & Signé</th>
      </tr>
    </thead>
    <tbody>
      ${lignes.map((l) => {
        const code = String(l.article?.code || `#${l.article_id}`);
        const cpcMatch = code.toUpperCase().match(/^CPC[_-]?(\d+)$/);
        const unite = cpcMatch ? 'pièce' : (l.article?.unite || 'pièce');
        const qRef = l.quantite_accordee ?? l.quantite_demandee ?? 0;
        const cpcSub = cpcMatch && qRef > 0 ? `<br><span style="font-size:8pt; color:#4338ca; font-weight:700;">Soit ${Number(qRef) * Number(cpcMatch[1])}m (${qRef}×${cpcMatch[1]}m)</span>` : '';
        const restant = l.quantite_restante_equipe ?? l.stock_systeme_equipe ?? 0;
        const ecart = l.quantite_accordee != null ? (Number(l.quantite_accordee) - Number(l.quantite_demandee || 0)) : (Number(l.ecart_inventaire || 0));
        const ecartStr = ecart > 0 ? `+${ecart}` : `${ecart}`;

        return `
        <tr>
          <td><strong>${code}</strong></td>
          <td>${l.article?.libelle || '—'}${cpcSub}</td>
          <td style="text-align: right; font-family: monospace; font-weight: 700; color: #92400e;">${restant} ${unite}</td>
          <td style="text-align: right; font-family: monospace; font-weight: 700;">${l.quantite_demandee ?? 0} ${unite}</td>
          <td style="text-align: right; font-family: monospace; font-weight: 800; color: #0369a1;">${l.quantite_accordee != null ? `${l.quantite_accordee} ${unite}` : '—'}</td>
          <td style="text-align: right; font-family: monospace; font-weight: 900; color: ${ecart === 0 ? '#047857' : '#b45309'};">${ecartStr}</td>
          <td style="text-align: right; font-family: monospace; font-weight: 900; color: #047857;">${demande.statut === 'signee_validee' ? `${l.quantite_recue_declaree ?? l.quantite_accordee ?? 0} ${unite}` : '—'}</td>
        </tr>
        `;
      }).join('')}
    </tbody>
  </table>

  <div class="signatures">
    <div class="sig-box">
      <div class="sig-title">1. Visa Magasinier / Gestionnaire</div>
      <div style="font-size: 9pt;"><strong>Nom :</strong> ${demande.gestionnaire?.nom || '—'}</div>
      <div style="font-size: 8.5pt; color: #475569; margin-top: 4px;"><strong>Date d'émission :</strong> ${dateEmission}</div>
      ${demande.bordereau_emis_le ? `<div style="margin-top: 18px; display: inline-block; padding: 4px 8px; border: 1.5px solid #0284c7; color: #0284c7; border-radius: 4px; font-weight: 800; font-size: 8pt; transform: rotate(-2deg);">VISA MAGASIN VALIDÉ</div>` : ''}
    </div>
    <div class="sig-box">
      <div class="sig-title">2. Signature Contradictoire Chef d'Équipe</div>
      <div style="font-size: 9pt;"><strong>Signataire :</strong> ${demande.signataire?.nom || demande.demandeur?.nom || '—'}</div>
      <div style="font-size: 8.5pt; color: #475569; margin-top: 2px;"><strong>Signé le :</strong> ${dateSignature}</div>
      ${demande.lat_signature && demande.lng_signature ? `<div style="font-size: 8pt; color: #64748b; font-family: monospace;">GPS : ${Number(demande.lat_signature).toFixed(5)}, ${Number(demande.lng_signature).toFixed(5)}</div>` : ''}
      ${sigSrc ? `<div style="margin-top: 8px; text-align: center;"><img src="${sigSrc}" alt="Signature Chef" style="max-height: 70px; max-width: 100%; object-fit: contain;" /></div>` : `<div style="margin-top: 22px; color: #94a3b8; font-style: italic; font-size: 8.5pt;">En attente de signature tactile sur APK</div>`}
    </div>
  </div>

  ${demande.hash_integrite ? `
    <div class="hash-box">
      <strong>Certificat d'intégrité cryptographique SHA-256 :</strong> ${demande.hash_integrite}
    </div>
  ` : ''}

  <div class="footer">
    <span>Document visible simultanément par l'Administration, le Gestionnaire de Stock et l'Équipe Terrain</span>
    <span>Réf : ${demande.reference}</span>
  </div>

  <script>
    window.addEventListener('load', () => { setTimeout(() => window.print(), 350); });
  </script>
</body>
</html>`;

  const fenetre = window.open('', '_blank');
  if (fenetre) {
    fenetre.document.open();
    fenetre.document.write(html);
    fenetre.document.close();
  }
}

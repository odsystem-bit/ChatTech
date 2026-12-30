import { jsPDF } from 'jspdf';

const CAUSES_MAP = {
  cable_brule: 'Câble brûlé',
  cable_coupe: 'Câble coupé / sectionné',
  cable_vandalise: 'Câble vandalisé',
  pbo_sature: 'PBO saturé',
  poteau_endommage: 'Poteau endommagé',
  defaut_soudure: 'Défaut de soudure',
  densification: 'Densification PBO',
  autre: 'Autre anomalie réseau',
};

const STATUTS_MAP = {
  ouvert: 'Ouvert',
  assigne: 'Assigné',
  en_route: 'En route',
  sur_place: 'Sur place',
  repare: 'Réparé (En attente validation)',
  cloture: 'Validé & Clôturé',
  rejete: 'Rejeté',
};

function fmtDate(d) {
  if (!d) return '-';
  try {
    return new Date(d).toLocaleString('fr-FR', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return String(d);
  }
}

/**
 * Génère et télécharge un vrai document PDF A4 officiel pour une Fiche d'Intervention Réseau.
 */
export function telechargerFicheInterventionPdf(ticket, entrepriseNom = 'GFO Guinée') {
  if (!ticket) return;
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageW = doc.internal.pageSize.getWidth();
  const margin = 15;
  const contentW = pageW - margin * 2;
  let y = 0;

  // Bandeau En-tête Bleu Marine ChapTech
  doc.setFillColor(20, 45, 78);
  doc.rect(0, 0, pageW, 30, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(15);
  doc.text("FICHE D'INTERVENTION RÉSEAU FTTH", margin, 13);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  doc.text(`${entrepriseNom}  |  Plateforme ChapTech`, margin, 20);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.text(String(ticket.reference || 'TICKET'), pageW - margin, 13, { align: 'right' });
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.text(`Édité le ${fmtDate(new Date().toISOString())}`, pageW - margin, 20, { align: 'right' });

  y = 38;

  // Titre & badges statut
  doc.setTextColor(20, 45, 78);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13);
  const titre = `${ticket.element_code || ''} ${ticket.titre ? `— ${ticket.titre}` : ''}`.trim();
  const titreLines = doc.splitTextToSize(titre || 'Intervention réseau', contentW);
  doc.text(titreLines, margin, y);
  y += titreLines.length * 6 + 2;

  doc.setFontSize(9);
  doc.setTextColor(2, 132, 199);
  const statutTxt = STATUTS_MAP[ticket.statut] || ticket.statut || '-';
  const garantieTxt = ticket.est_sous_garantie ? '   |   SOUS GARANTIE PRESTATAIRE' : '';
  doc.text(`Statut : ${statutTxt}${garantieTxt}`, margin, y);
  y += 8;

  // Helper section box
  function sectionTitle(label) {
    if (y > 265) {
      doc.addPage();
      y = 18;
    }
    doc.setFillColor(241, 245, 249);
    doc.roundedRect(margin, y, contentW, 7.5, 1.5, 1.5, 'F');
    doc.setTextColor(20, 45, 78);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9.5);
    doc.text(label, margin + 3, y + 5.2);
    y += 11;
  }

  function twoColRow(l1, v1, l2, v2) {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.setTextColor(100, 116, 139);
    doc.text(l1, margin + 2, y);
    doc.text(l2, margin + contentW / 2 + 2, y);
    y += 4.5;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9.5);
    doc.setTextColor(15, 23, 42);
    doc.text(String(v1 || '-'), margin + 2, y);
    doc.text(String(v2 || '-'), margin + contentW / 2 + 2, y);
    y += 7;
  }

  // 1. Synthèse & Localisation
  sectionTitle('1. SYNTHÈSE & LOCALISATION');
  twoColRow(
    'CAUSE & PRIORITÉ',
    `${CAUSES_MAP[ticket.cause] || ticket.cause || '-'} (${ticket.priorite || 'normale'})`,
    'ZONE / SRO',
    `${ticket.ville_zone || '-'}  /  SRO ${ticket.sro_code || '-'}`
  );
  twoColRow(
    'PRESTATAIRE ASSIGNÉ',
    ticket.prestataire?.nom || 'Non assigné',
    'TECHNICIEN TERRAIN',
    ticket.technicien?.nom || '-'
  );
  twoColRow(
    'LOCALISATION OTDR / POTEAU',
    `${ticket.distance_otdr_m ? `${ticket.distance_otdr_m} m du départ` : 'Sur site'}${ticket.poteau_proche_code ? ` · Poteau ${ticket.poteau_proche_code}` : ''}`,
    'COORDONNÉES GPS',
    ticket.latitude && ticket.longitude ? `${ticket.latitude}, ${ticket.longitude}` : '-'
  );

  // 2. Chronologie SLA
  sectionTitle("2. CHRONOLOGIE D'INTERVENTION (SLA)");
  twoColRow('CRÉÉ LE', fmtDate(ticket.created_at), 'DÉPART EN ROUTE', fmtDate(ticket.debut_route_at));
  twoColRow('ARRIVÉE SUR SITE', fmtDate(ticket.arrivee_site_at), 'MARQUÉ RÉPARÉ', fmtDate(ticket.repare_at));
  twoColRow('VALIDÉ & CLÔTURÉ', fmtDate(ticket.cloture_at), 'ÉLÉMENT CONCERNÉ', `${(ticket.element_type || '').toUpperCase()} ${ticket.element_code || '-'}`);

  // 3. Consigne & Contrôle du Brin
  sectionTitle('3. CONSIGNE & CONTRÔLE DU BRIN DE SOUDURE');
  const brinGfo = ticket.fibre_assignee
    ? `Tube ${ticket.tube_assigne || Math.ceil(ticket.fibre_assignee / 12)} · Fibre F${ticket.fibre_assignee}`
    : 'Aucun brin pré-assigné';
  const brinReel = ticket.fibre_reelle
    ? `Tube ${ticket.tube_reel || Math.ceil(ticket.fibre_reelle / 12)} · Fibre F${ticket.fibre_reelle}${ticket.brin_valide_gfo ? ' (Validé GFO)' : ''}`
    : 'Identique à la consigne';
  twoColRow('BRIN ASSIGNÉ PAR GFO', brinGfo, 'BRIN SOUDÉ SUR LE TERRAIN', brinReel);
  if (ticket.motif_changement_brin) {
    doc.setFont('helvetica', 'italic');
    doc.setFontSize(8.5);
    doc.setTextColor(71, 85, 105);
    const mLines = doc.splitTextToSize(`Motif changement : ${ticket.motif_changement_brin}`, contentW - 4);
    doc.text(mLines, margin + 2, y);
    y += mLines.length * 4.5 + 3;
  }

  // 4. Matériel consommé
  sectionTitle('4. MATÉRIEL CONSOMMÉ (STOCK TAMPON)');
  const mats = Array.isArray(ticket.materiel_consomme_json) ? ticket.materiel_consomme_json : [];
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  doc.setTextColor(15, 23, 42);
  if (mats.length === 0) {
    doc.setTextColor(100, 116, 139);
    doc.text('Aucun matériel consommé déclaré sur cette fiche.', margin + 2, y);
    y += 7;
  } else {
    mats.forEach((m) => {
      const nom = m.article || m.nom || m.designation || m.code || m.code_article || 'Article';
      const qte = m.quantite ?? m.qte ?? 1;
      const unite = m.unite || 'u';
      doc.text(`•  ${nom} : ${qte} ${unite}`, margin + 3, y);
      y += 5.5;
    });
    y += 2;
  }

  // 5. Diagnostic & Travaux effectués
  sectionTitle('5. COMPTE-RENDU TECHNIQUE');
  const blocsTexte = [
    { lbl: 'Description / Contexte', val: ticket.description },
    { lbl: 'Diagnostic terrain', val: ticket.diagnostic },
    { lbl: 'Travaux effectués', val: ticket.travaux_effectues },
  ];
  blocsTexte.forEach((b) => {
    if (!b.val) return;
    if (y > 260) {
      doc.addPage();
      y = 18;
    }
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.setTextColor(100, 116, 139);
    doc.text(b.lbl, margin + 2, y);
    y += 4.5;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9.5);
    doc.setTextColor(15, 23, 42);
    const lines = doc.splitTextToSize(String(b.val), contentW - 4);
    doc.text(lines, margin + 2, y);
    y += lines.length * 4.8 + 4;
  });

  // 6. Compteur de justificatifs photos
  const nbAvant = Array.isArray(ticket.photos_avant_json) ? ticket.photos_avant_json.length : 0;
  const nbApres = Array.isArray(ticket.photos_apres_json) ? ticket.photos_apres_json.length : 0;
  const nbSoudure = ticket.photo_plan_soudure ? 1 : 0;
  const nbSro = ticket.photo_jarretierage_sro ? 1 : 0;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(71, 85, 105);
  doc.text(
    `Justificatifs photos archivés : ${nbAvant} Avant · ${nbApres} Après · ${nbSoudure} Plan soudure · ${nbSro} Jarretiérage SRO`,
    margin + 2,
    y + 2
  );
  y += 12;

  // 7. Signatures
  if (y > 250) {
    doc.addPage();
    y = 20;
  }
  const boxW = (contentW - 10) / 2;
  doc.setDrawColor(203, 213, 225);
  doc.roundedRect(margin, y, boxW, 24, 2, 2);
  doc.roundedRect(margin + boxW + 10, y, boxW, 24, 2, 2);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.setTextColor(71, 85, 105);
  doc.text('Visa Prestataire / Technicien', margin + 3, y + 5.5);
  doc.text(`Visa Direction ${entrepriseNom}`, margin + boxW + 13, y + 5.5);

  // Pied de page
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(148, 163, 184);
  doc.text(
    `Document officiel généré par ChapTech · ${ticket.reference || ''}`,
    pageW / 2,
    290,
    { align: 'center' }
  );

  const safeRef = String(ticket.reference || 'Fiche').replace(/[^A-Za-z0-9_-]/g, '_');
  doc.save(`Fiche_Intervention_${safeRef}.pdf`);
}

/**
 * Génère et télécharge un vrai rapport PDF A4 Direction & SLA + BOQ + Planning SRO.
 */
export function telechargerRapportDirectionPdf(dash, villeFiltre = '', entrepriseNom = 'GFO Guinée') {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageW = doc.internal.pageSize.getWidth();
  const margin = 15;
  const contentW = pageW - margin * 2;
  const stats = dash?.stats || {};
  const dir = dash?.direction || {};
  let y = 0;

  // En-tête
  doc.setFillColor(20, 45, 78);
  doc.rect(0, 0, pageW, 28, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(14);
  doc.text(`RAPPORT DIRECTION & SLA · ${villeFiltre || 'GLOBAL'}`, margin, 12.5);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.text(`${entrepriseNom}  |  ChapTech`, margin, 19.5);
  doc.text(`Édité le ${fmtDate(new Date().toISOString())}`, pageW - margin, 19.5, { align: 'right' });

  y = 36;

  // KPIs
  const kpis = [
    { lbl: 'Câbles', val: `${stats.cables ?? 0} (${stats.lineaire_km ?? 0} km)` },
    { lbl: 'Boîtiers SPC', val: String(stats.spc ?? 0) },
    { lbl: 'PBO / PBI', val: String(stats.pbo ?? 0) },
    { lbl: 'Poteaux', val: String(stats.poteaux ?? 0) },
  ];
  const cardW = (contentW - 9) / 4;
  kpis.forEach((k, i) => {
    const x = margin + i * (cardW + 3);
    doc.setFillColor(248, 250, 252);
    doc.setDrawColor(226, 232, 240);
    doc.roundedRect(x, y, cardW, 16, 2, 2, 'FD');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.5);
    doc.setTextColor(100, 116, 139);
    doc.text(k.lbl.toUpperCase(), x + 3, y + 5.5);
    doc.setFontSize(10.5);
    doc.setTextColor(20, 45, 78);
    doc.text(k.val, x + 3, y + 12.5);
  });
  y += 23;

  function section(lbl) {
    if (y > 260) { doc.addPage(); y = 18; }
    doc.setFillColor(241, 245, 249);
    doc.roundedRect(margin, y, contentW, 7.5, 1.5, 1.5, 'F');
    doc.setTextColor(20, 45, 78);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9.5);
    doc.text(lbl, margin + 3, y + 5.2);
    y += 11;
  }

  // BOQ Câbles
  section('1. BOQ AUTOMATIQUE — MÉTRAGE CÂBLES');
  const boq = Array.isArray(dir.boq_cables) ? dir.boq_cables : [];
  doc.setFontSize(8.5);
  boq.forEach((b) => {
    if (y > 275) { doc.addPage(); y = 18; }
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(15, 23, 42);
    doc.text(`${b.fonction || 'Câble'} · ${b.capacite || 0} FO`, margin + 2, y);
    doc.setFont('helvetica', 'normal');
    doc.text(`${b.nb_cables || 0} tronçons`, margin + 75, y);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(2, 132, 199);
    doc.text(`${Number(b.km || 0).toFixed(2)} km`, pageW - margin - 2, y, { align: 'right' });
    y += 5.5;
  });
  y += 4;

  // Planning SRO
  section('2. PLANNING & SUIVI PAR SRO');
  const sros = Array.isArray(dir.planning_sros) ? dir.planning_sros : [];
  sros.forEach((s) => {
    if (y > 275) { doc.addPage(); y = 18; }
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(20, 45, 78);
    doc.text(String(s.sro_code || '-'), margin + 2, y);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(51, 65, 85);
    doc.text(`${s.nb_cables || 0} câbles · ${Number(s.km || 0).toFixed(2)} km`, margin + 45, y);
    doc.text(`${s.nb_joints || 0} joint(s) · ${s.nb_pannes || 0} panne(s)`, pageW - margin - 2, y, { align: 'right' });
    y += 5.5;
  });
  y += 4;

  // SLA Prestataires
  section('3. PERFORMANCE SLA PRESTATAIRES');
  const slas = Array.isArray(dir.sla_prestataires) ? dir.sla_prestataires : [];
  if (slas.length === 0) {
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(100, 116, 139);
    doc.text('Aucune donnée SLA sur cette période.', margin + 2, y);
  } else {
    slas.forEach((p) => {
      if (y > 275) { doc.addPage(); y = 18; }
      doc.setFont('helvetica', 'bold');
      doc.setTextColor(15, 23, 42);
      doc.text(String(p.prestataire || '-'), margin + 2, y);
      doc.setFont('helvetica', 'normal');
      doc.text(`${p.clotures || 0}/${p.tickets || 0} clôturés · ${p.sous_garantie || 0} garantie(s)`, pageW - margin - 2, y, { align: 'right' });
      y += 5.5;
    });
  }

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(148, 163, 184);
  doc.text(`Rapport Direction ChapTech · ${villeFiltre || 'Global'}`, pageW / 2, 290, { align: 'center' });

  doc.save(`Rapport_Direction_GFO_${villeFiltre || 'Global'}.pdf`);
}

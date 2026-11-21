/**
 * Parseurs intelligents pour la console ChapTech (Espace Coordonnateur).
 * Permet l'injection ultra-rapide de dossiers du jour à partir de :
 * 1. Copier-coller de tableaux Excel / Web / Listing opérateur
 * 2. Messages structurés SMS / WhatsApp (Celtiis, SBEE, Opérateurs)
 */

function cleanSpaces(str) {
  if (!str) return '';
  return String(str).replace(/[\u00A0\u1680\u2000-\u200B\u202F\u205F\u3000\uFEFF]/g, ' ').trim();
}

function cleanPhone(str) {
  if (!str) return '';
  const cleaned = String(str).trim().replace(/[\s\.\-_]/g, '');
  if (/^\+?\d{6,15}$/.test(cleaned)) {
    return cleaned;
  }
  return '';
}

export function extractMsanAndFat(str) {
  if (!str) return { msan: '', fat_ref: '', offre: 'FTTH' };
  const s = str.trim();

  let offre = 'FTTH';
  if (/ftth/i.test(s)) offre = 'FTTH';
  else if (/fibre\s*pro/i.test(s)) offre = 'Fibre Pro';

  // MSAN : ex SEM-PL02, SEM-PL165, SEM-PL151, CO-MS01, OGA-PL51...
  const msanMatch = s.match(/\b([A-Z0-9]{2,10}-[A-Z0-9]{2,10})\b/i);
  const msan = msanMatch ? msanMatch[1].toUpperCase() : '';

  // FAT : ex FAT103, FAT 103, FAT23, FAT47, FAT215...
  const fatMatch = s.match(/\bFAT\s*(\d+)\b/i);
  let fat_ref = '';
  if (fatMatch) {
    fat_ref = `FAT${fatMatch[1]}`;
  } else {
    const numEndMatch = s.match(/\b(\d{1,4})\b$/);
    if (numEndMatch) fat_ref = `FAT${numEndMatch[1]}`;
  }

  return { msan, fat_ref, offre };
}

/**
 * Analyse une ligne d'un tableau (Excel, TSV ou espaces multiples).
 */
export function parseTourneeLine(line) {
  if (!line || !line.trim()) return null;

  // 1. Découpage par tabulation prioritaire (copier-coller Excel / Web)
  if (line.includes('\t')) {
    const parts = line.split('\t').map((p) => p.trim()).filter((p) => p.length > 0);
    if (parts.length >= 2) {
      const nom = parts[0].replace(/\s+/g, ' ');
      const ligne = parts[1] || '';
      const mobile = parts[2] || '';
      const offre = parts[3] || 'FTTH';
      const msanFatRaw = parts.slice(4).join(' ');
      const { msan, fat_ref } = extractMsanAndFat(msanFatRaw);

      return {
        client_nom: nom,
        client_tel: cleanPhone(ligne),
        mobile: cleanPhone(mobile),
        offre_souscrite: offre || 'FTTH',
        msan,
        fat_ref,
        adresse: parts[5] || '',
        notes: [msan, fat_ref].filter(Boolean).join(' '),
      };
    }
  }

  // 2. Découpage par colonnes à espaces multiples
  const multiSpaceParts = line.split(/\s{2,}/).map((p) => p.trim()).filter(Boolean);
  if (multiSpaceParts.length >= 3) {
    const nom = multiSpaceParts[0].replace(/\s+/g, ' ');
    const ligne = multiSpaceParts[1] || '';
    const mobile = multiSpaceParts[2] || '';
    const offre = multiSpaceParts[3] || 'FTTH';
    const msanFatRaw = multiSpaceParts.slice(4).join(' ') || multiSpaceParts[3] || '';
    const { msan, fat_ref } = extractMsanAndFat(msanFatRaw);

    return {
      client_nom: nom,
      client_tel: cleanPhone(ligne),
      mobile: cleanPhone(mobile),
      offre_souscrite: /ftth/i.test(offre) ? 'FTTH' : offre,
      msan,
      fat_ref,
      adresse: multiSpaceParts[5] || '',
      notes: [msan, fat_ref].filter(Boolean).join(' '),
    };
  }

  // 3. Fallback regex intelligent (détection des numéros de téléphone)
  const phonePattern = /\b(01\d{8}(?:\s*\/\s*\d{8,10})?|\d{8,10}(?:\s*\/\s*\d{8,10})?)\b/g;
  const phones = [];
  let m;
  while ((m = phonePattern.exec(line)) !== null) {
    phones.push({ value: m[1].replace(/\s+/g, ''), index: m.index, end: m.index + m[0].length });
  }

  if (phones.length >= 1) {
    const firstPhone = phones[0];
    const nom = line.slice(0, firstPhone.index).trim().replace(/\s+/g, ' ');
    const ligne = firstPhone.value;
    const mobile = phones[1] ? phones[1].value : '';
    const remainingStartIndex = phones[phones.length - 1].end;
    const rest = line.slice(remainingStartIndex).trim();
    const { msan, fat_ref, offre } = extractMsanAndFat(rest);

    return {
      client_nom: nom || 'Client Dossier',
      client_tel: cleanPhone(ligne),
      mobile: cleanPhone(mobile),
      offre_souscrite: offre || 'FTTH',
      msan,
      fat_ref,
      adresse: '',
      notes: [msan, fat_ref].filter(Boolean).join(' '),
    };
  }

  // 4. Ligne avec un nom seul
  return {
    client_nom: line.trim().replace(/\s+/g, ' '),
    client_tel: '',
    mobile: '',
    offre_souscrite: 'FTTH',
    msan: '',
    fat_ref: '',
    adresse: '',
    notes: '',
  };
}

/**
 * Analyse un listing complet copié-collé (multilignes).
 */
export function parseTourneeListing(rawText) {
  if (!rawText || typeof rawText !== 'string') return [];
  const lines = rawText.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const results = [];

  for (let idx = 0; idx < lines.length; idx++) {
    const line = lines[idx];
    const parsed = parseTourneeLine(line);
    if (parsed && parsed.client_nom) {
      results.push({
        ...parsed,
        ordre: results.length + 1,
      });
    }
  }

  return results;
}

/**
 * Analyse un message SMS / WhatsApp unitaire avec libellés structurés :
 * NOM(DOSSOU ABELLANGE) , numéro de ligne(0121290332) , contact (0147980366) MSAN(OGA-PL51) , FAT(FAT164)
 */
export function parseClientInfo(rawText) {
  const result = {
    client_nom: '',
    client_tel: '',
    mobile: '',
    msan: '',
    fat_ref: '',
    adresse: '',
    notes: '',
  };

  if (!rawText || typeof rawText !== 'string' || !rawText.trim()) {
    return { success: false, data: result };
  }

  const text = cleanSpaces(rawText);

  // Nom
  const nomMatch = text.match(
    /(?:NOM(?:\s+DU\s+CLIENT|\s+CLIENT|\s+ET\s+PR[EÉ]NOMS?)?|CLIENT|ABONN[EÉ])\s*[\(:\-=]\s*([^\)\n,;/|]+?)(?:\)|(?=[,;\n/|]|\s*[-–—]\s*(?:NUM[EÉ]RO|N[°O]|LIGNE|T[EÉ]L|MOBILE|MSAN|FAT|R[EÉ]F)|\s+(?:NUM[EÉ]RO|N[°O]|LIGNE|T[EÉ]L|MOBILE|MSAN|FAT|R[EÉ]F)|\)|$))/i
  );
  if (nomMatch && nomMatch[1]) {
    const candidate = cleanSpaces(nomMatch[1]).replace(/^["']|["']$/g, '').replace(/[,;\-:]+$/, '').trim();
    if (candidate && !/^\d+$/.test(candidate)) {
      result.client_nom = candidate;
    }
  }

  // Numéro de ligne
  const ligneMatch = text.match(
    /(?:NUM[EÉ]RO\s+(?:DE\s+)?LIGNE|N[°O]\s*(?:DE\s+)?LIGNE|NUM[EÉ]RO\s*LIGNE|T[EÉ]L[EÉ]PHONE\s+(?:DE\s+)?LIGNE|LIGNE|ND)\s*[\(:\-=]\s*([^\)\n,;/|]+?)(?:\)|(?=[,;\n/|]|\s*[-–—]\s*(?:NUM[EÉ]RO|N[°O]|T[EÉ]L|MOBILE|MSAN|FAT|R[EÉ]F)|\s+(?:NUM[EÉ]RO|N[°O]|T[EÉ]L|MOBILE|MSAN|FAT|R[EÉ]F)|\)|$))/i
  );
  if (ligneMatch && ligneMatch[1]) {
    const phone = cleanPhone(ligneMatch[1]);
    if (phone) result.client_tel = phone;
  }

  // Mobile / Contact
  const mobileMatch = text.match(
    /(?:T[EÉ]L[EÉ]PHONE|T[EÉ]L\.?|MOBILE|CONTACT|PORTABLE)\s*[\(:\-=]\s*([^\)\n,;/|]+?)(?:\)|(?=[,;\n/|]|\s*[-–—]\s*(?:NUM[EÉ]RO|N[°O]|LIGNE|T[EÉ]L|MOBILE|MSAN|FAT|R[EÉ]F)|\s+(?:NUM[EÉ]RO|N[°O]|LIGNE|T[EÉ]L|MOBILE|MSAN|FAT|R[EÉ]F)|\)|$))/i
  );
  if (mobileMatch && mobileMatch[1]) {
    const phone = cleanPhone(mobileMatch[1]);
    if (phone && phone !== result.client_tel) result.mobile = phone;
  }

  // MSAN
  const msanMatch = text.match(/(?:MSAN|CENTRAL|SR)\s*[\(:\-=]\s*([^\)\n,;/|\s]+)/i);
  if (msanMatch && msanMatch[1]) {
    result.msan = cleanSpaces(msanMatch[1]).toUpperCase();
  }

  // FAT
  const fatMatch = text.match(/(?:R[EÉ]F[EÉ]RENCE\s+FAT|FAT_REF|BO[IÎ]TIER\s+FAT|FAT)\s*[\(:\-=]?\s*([A-Z0-9_\-]+)/i);
  if (fatMatch && fatMatch[1]) {
    const rawFat = cleanSpaces(fatMatch[1]).toUpperCase();
    result.fat_ref = rawFat.startsWith('FAT') ? rawFat : `FAT${rawFat}`;
  }

  // Adresse / Zone
  const adrMatch = text.match(/(?:ADRESSE|ZONE|QUARTIER|COMMUNE|LOCALISATION)\s*[\(:\-=]\s*([^\)\n;]+)/i);
  if (adrMatch && adrMatch[1]) {
    result.adresse = cleanSpaces(adrMatch[1]);
  }

  result.notes = [result.msan, result.fat_ref].filter(Boolean).join(' ');

  const hasData = Boolean(result.client_nom || result.client_tel || result.mobile);
  return { success: hasData, data: result };
}

import * as XLSX from 'xlsx';
import type { ContractantEmployeeInput } from './contractants-types';
import {
  CONTRACTANT_ETATS_CIVILS,
  isContractantEmployeeStatut,
  isContractantEtatCivil,
  isContractantSexe,
} from './contractants-types';
import { inferFemaleSexeFromName } from './contractants-gender';
import { isLocalisationLabel, normalizeLocalisation } from './localisations';

export interface ParsedContractantEmployeesImport {
  rows: ContractantEmployeeInput[];
  sheetName: string;
  skipped: number;
}

function cellText(value: unknown): string {
  if (value == null || value === '') return '';
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return value.toISOString().slice(0, 10);
  }
  if (typeof value === 'object') {
    const record = value as { w?: unknown; v?: unknown; text?: unknown };
    if (record.w != null && String(record.w).trim()) return String(record.w).trim();
    if (record.text != null) return String(record.text).trim();
    if (record.v != null) return cellText(record.v);
    if (Array.isArray(value)) return value.map(cellText).filter(Boolean).join(' ');
  }
  return String(value).trim();
}

function normalizeHeader(value: unknown): string {
  return cellText(value)
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '');
}

function isNameHeader(header: string): boolean {
  if (!header) return false;
  if (
    [
      'nom',
      'noms',
      'prenom',
      'prenoms',
      'postnom',
      'postnoms',
      'name',
      'names',
      'fullname',
      'lastname',
      'firstname',
      'surname',
      'agent',
      'employe',
    ].includes(header)
  ) {
    return true;
  }
  if (header.includes('fullname') || header.includes('lastname') || header.includes('firstname')) return true;
  if (header.includes('noms') || header.includes('prenom') || header.includes('postnom')) return true;
  if (header.startsWith('nom') && !header.startsWith('nombre') && !header.startsWith('numero')) return true;
  if (header.includes('employe') && (header.includes('nom') || header.includes('name'))) return true;
  if (
    header.includes('name')
    && !header.includes('username')
    && !header.includes('filename')
    && !header.includes('sheetname')
  ) {
    return true;
  }
  return false;
}

function headerRowScore(headers: string[]): number {
  let score = 0;
  if (headers.some(isNameHeader)) score += 6;
  if (headers.some((h) => h.includes('matricule'))) score += 3;
  if (headers.some((h) => h.includes('sexe') || h.includes('gender') || h.includes('genre'))) score += 2;
  if (headers.some((h) => h.includes('fonction') || h.includes('poste') || h === 'jobtitle')) score += 2;
  if (headers.some((h) => h.includes('departement') || h.includes('department'))) score += 1;
  if (headers.some((h) => h === 'service' || h === 'services')) score += 1;
  if (headers.some((h) => h.includes('telephone') || h === 'tel' || h.includes('phone'))) score += 1;
  if (headers.some((h) => h.includes('lieu') || h.includes('affectation') || h === 'site')) score += 1;
  if (headers.some((h) => h.includes('statut') || h.includes('etatcivil'))) score += 1;
  return score;
}

function findColumn(headers: string[], candidates: string[]): number {
  const exact = headers.findIndex((header) => candidates.some((c) => header === c));
  if (exact >= 0) return exact;
  return headers.findIndex((header) =>
    candidates.some((c) => c.length >= 2 && header.includes(c)),
  );
}

function findExactColumn(headers: string[], candidates: string[]): number {
  return headers.findIndex((header) => candidates.some((candidate) => header === candidate));
}

function cell(row: unknown[], col: number): string {
  if (col < 0) return '';
  return cellText(row[col]);
}

function parseDateCell(raw: unknown): string {
  const text = cellText(raw);
  if (!text) {
    if (typeof raw === 'number' && raw > 20000 && raw < 80000) {
      const utc = new Date(Math.round((raw - 25569) * 86400 * 1000));
      if (!Number.isNaN(utc.getTime())) return utc.toISOString().slice(0, 10);
    }
    return '';
  }
  if (/^\d{4}-\d{2}-\d{2}/.test(text)) return text.slice(0, 10);
  const fr = text.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
  if (fr) {
    const day = fr[1].padStart(2, '0');
    const month = fr[2].padStart(2, '0');
    return `${fr[3]}-${month}-${day}`;
  }
  if (typeof raw === 'number' && raw > 20000 && raw < 80000) {
    const utc = new Date(Math.round((raw - 25569) * 86400 * 1000));
    if (!Number.isNaN(utc.getTime())) return utc.toISOString().slice(0, 10);
  }
  return '';
}

function parseSexe(raw: string): ContractantEmployeeInput['sexe'] {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  const v = trimmed.toUpperCase();
  if (isContractantSexe(v)) return v;
  const n = trimmed
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
  if (/^(f|feminin|female|woman|femme)\b/.test(n) || n === 'f') return 'F';
  if (/^(m|masculin|male|homme|man)\b/.test(n) || n === 'm') return 'M';
  // Valeur présente mais non reconnue → ne pas inventer
  return '';
}

function parseEtatCivil(raw: string): ContractantEmployeeInput['etatCivil'] {
  const v = raw.trim().toUpperCase();
  if (isContractantEtatCivil(v)) return v;
  const n = raw
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
  for (const item of CONTRACTANT_ETATS_CIVILS) {
    const label = item.label
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '');
    if (n === label || n.includes(label.split(' ')[0]!)) return item.id;
  }
  if (/marie/.test(n)) return 'M';
  if (/celibat/.test(n)) return 'C';
  if (/veuf|veuve/.test(n)) return 'V';
  if (/divorc/.test(n)) return 'D';
  return 'C';
}

function parseStatut(raw: string): ContractantEmployeeInput['statut'] {
  const v = raw.trim();
  if (isContractantEmployeeStatut(v)) return v;
  const n = v
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
  if (/journal|daily|journalier/.test(n)) return 'Journalier';
  return 'Permanent';
}

function composeNom(
  row: unknown[],
  nomCol: number,
  postnomCol: number,
  prenomCol: number,
  combinedCol: number,
): string {
  if (nomCol >= 0 && (postnomCol >= 0 || prenomCol >= 0)) {
    return [cell(row, nomCol), cell(row, postnomCol), cell(row, prenomCol)]
      .map((part) => part.trim())
      .filter(Boolean)
      .join(' ');
  }
  if (combinedCol >= 0) return cell(row, combinedCol);
  return cell(row, nomCol);
}

function findBestHeaderRow(rows: unknown[][]): { index: number; score: number } {
  let best = { index: -1, score: 0 };
  const limit = Math.min(rows.length, 30);
  for (let i = 0; i < limit; i++) {
    const headers = (rows[i] ?? []).map((cell) => normalizeHeader(cell));
    if (!headers.some(Boolean)) continue;
    const score = headerRowScore(headers);
    if (score > best.score) best = { index: i, score };
  }
  return best;
}

/**
 * Colonnes reconnues : nom / noms / nom complet, postnom, prénom, matricule, sexe,
 * lieu, fonction, département, service, téléphone, état civil, statut, dates.
 * Accepte aussi l’export CONTRACTANTS (titre + sous-titre puis en-têtes).
 */
export function parseContractantEmployeesImportBuffer(
  buffer: ArrayBuffer | Uint8Array,
  fileName?: string,
): ParsedContractantEmployeesImport {
  const isCsv = (fileName || '').toLowerCase().endsWith('.csv');
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  const workbook = (() => {
    if (!isCsv) {
      return XLSX.read(bytes, { type: 'array', cellDates: true, raw: false });
    }
    const text = new TextDecoder().decode(bytes).replace(/^\uFEFF/, '');
    const firstLine = text.split(/\r?\n/)[0] || '';
    const delimiter = firstLine.includes(';') && !firstLine.includes(',') ? ';' : ',';
    return XLSX.read(text, { type: 'string', raw: false, FS: delimiter });
  })();
  const sheetNames = workbook.SheetNames;
  if (!sheetNames.length) throw new Error('Feuille Excel introuvable');

  let sheetName = sheetNames[0];
  let rows: unknown[][] = [];
  let headerRowIndex = -1;
  let bestScore = 0;

  for (const name of sheetNames) {
    const sheet = workbook.Sheets[name];
    if (!sheet) continue;
    const candidate = XLSX.utils.sheet_to_json(sheet, {
      header: 1,
      defval: '',
      raw: true,
      blankrows: false,
    }) as unknown[][];
    if (!candidate.length) continue;
    const found = findBestHeaderRow(candidate);
    if (found.score > bestScore) {
      bestScore = found.score;
      headerRowIndex = found.index;
      rows = candidate;
      sheetName = name;
    }
  }

  if (!rows.length) throw new Error('Fichier vide');
  if (headerRowIndex < 0 || bestScore < 5) {
    const preview = (rows[0] ?? [])
      .map((value) => cellText(value))
      .filter(Boolean)
      .slice(0, 8)
      .join(', ');
    throw new Error(
      preview
        ? `En-têtes introuvables (attendu : Noms / Nom, Sexe, Matricule…). Première ligne lue : ${preview}`
        : 'En-têtes introuvables (Noms, Sexe, Matricule, Fonction, Département…)',
    );
  }

  const headers = (rows[headerRowIndex] as unknown[]).map((h) => normalizeHeader(h));
  const nomCol = findExactColumn(headers, ['nom', 'noms', 'name', 'names']);
  const postnomCol = findExactColumn(headers, ['postnom', 'postnoms']);
  const prenomCol = findExactColumn(headers, ['prenom', 'prenoms', 'firstname']);
  const combinedNomCol = findColumn(headers, [
    'nomsetpostnoms',
    'nometpostnoms',
    'nometprenom',
    'nomprenom',
    'nomcomplet',
    'nomdelemploye',
    'fullname',
    'employeename',
  ]);
  const fallbackNomCol = nomCol < 0 && combinedNomCol < 0 && prenomCol < 0
    ? headers.findIndex(isNameHeader)
    : -1;
  const matriculeCol = findColumn(headers, ['matriculeppc', 'matricule', 'matricul', 'empnumber']);
  const sexeCol = findColumn(headers, ['sexe', 'genre', 'gender']);
  const lieuCol = findColumn(headers, [
    'lieudaffectation',
    'lieuaffectation',
    'affectation',
    'lieu',
    'site',
    'localisation',
  ]);
  const fonctionCol = findColumn(headers, ['fonction', 'poste', 'jobtitle', 'title']);
  const departementCol = findColumn(headers, ['departement', 'department', 'dept']);
  const serviceCol = findExactColumn(headers, ['service', 'services']);
  const telephoneCol = findColumn(headers, [
    'numerotelephone',
    'telephone',
    'tel',
    'phone',
    'mobile',
  ]);
  const etatCivilCol = findColumn(headers, ['etatcivil', 'civilstatus', 'marital']);
  const statutCol = findColumn(headers, ['statut', 'status', 'typecontrat', 'categorie']);
  const embaucheCol = findColumn(headers, ['dateembauche', 'embauche', 'datehire', 'hiredate']);
  const sortieCol = findColumn(headers, ['datedesortie', 'datesortie', 'sortie', 'exitdate']);

  const resolvedNomCol = nomCol >= 0 ? nomCol : fallbackNomCol;
  if (resolvedNomCol < 0 && combinedNomCol < 0 && prenomCol < 0) {
    throw new Error('Colonne nom introuvable');
  }

  const parsed: ContractantEmployeeInput[] = [];
  let skipped = 0;

  for (let i = headerRowIndex + 1; i < rows.length; i++) {
    const row = rows[i] as unknown[];
    if (!row || row.every((c) => String(c ?? '').trim() === '')) continue;

    const nom = composeNom(row, resolvedNomCol, postnomCol, prenomCol, combinedNomCol);
    if (!nom) {
      skipped += 1;
      continue;
    }

    const lieuRaw = cell(row, lieuCol);
    const lieuAffectation = lieuCol >= 0 && lieuRaw ? normalizeLocalisation(lieuRaw) : '';
    let fonction = cell(row, fonctionCol);
    // Ne jamais traiter un lieu (MALANGA, KIMPESE, …) comme fonction.
    if (isLocalisationLabel(fonction)) fonction = '';
    const sexeSaisi = parseSexe(cell(row, sexeCol));

    parsed.push({
      nom,
      sexe: sexeSaisi || inferFemaleSexeFromName(nom, ''),
      lieuAffectation,
      fonction,
      departement: cell(row, departementCol),
      service: cell(row, serviceCol),
      telephone: cell(row, telephoneCol),
      etatCivil: parseEtatCivil(cell(row, etatCivilCol)),
      statut: parseStatut(cell(row, statutCol)),
      dateEmbauche: embaucheCol >= 0 ? parseDateCell(row[embaucheCol]) : '',
      dateSortie: sortieCol >= 0 ? parseDateCell(row[sortieCol]) : '',
      matriculePpc: cell(row, matriculeCol),
    });
  }

  if (parsed.length === 0) {
    throw new Error('Aucune ligne employé valide dans le fichier');
  }

  return { rows: parsed, sheetName, skipped };
}

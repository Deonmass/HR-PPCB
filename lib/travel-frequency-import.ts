import 'server-only';

import * as XLSX from 'xlsx-js-style';
import type { TravelFrequencyKind, TravelFrequencyRow } from './travel-frequency';

function unwrapCell(value: unknown): unknown {
  if (value && typeof value === 'object' && !Array.isArray(value) && !(value instanceof Date)) {
    const cell = value as { v?: unknown; w?: unknown };
    if (cell.v != null && cell.v !== '') return cell.v;
    if (cell.w != null && String(cell.w).trim()) return cell.w;
  }
  return value;
}

function cellText(value: unknown): string {
  const raw = unwrapCell(value);
  if (raw == null || raw === '') return '';
  return String(raw).trim();
}

function cellNum(value: unknown): number {
  const raw = unwrapCell(value);
  if (typeof raw === 'number' && Number.isFinite(raw)) return raw;
  const n = Number(cellText(raw).replace(/\s/g, '').replace(',', '.'));
  return Number.isFinite(n) ? n : 0;
}

function normalizeHeader(value: unknown): string {
  return cellText(value)
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '');
}

function colIndex(headers: string[], aliases: string[]): number {
  for (const alias of aliases) {
    const exact = headers.findIndex((header) => header === alias);
    if (exact >= 0) return exact;
  }
  for (const alias of aliases) {
    if (alias.length < 3) continue;
    const hit = headers.findIndex((header) => header.includes(alias));
    if (hit >= 0) return hit;
  }
  return -1;
}

function findHeaderRow(rows: unknown[][]): number {
  for (let i = 0; i < Math.min(rows.length, 16); i += 1) {
    const headers = (rows[i] ?? []).map(normalizeHeader);
    const hasNom = headers.includes('nom');
    const hasTotal = headers.some((header) => header.includes('totalbillet') || header === 'total');
    const hasMatricule = headers.includes('matricule');
    const hasDependants = headers.some((header) => header.includes('dependant'));
    const hasSoldes = headers.includes('soldes') || headers.includes('utilise');
    if (hasNom && (hasTotal || hasMatricule || (hasDependants && hasSoldes))) return i;
  }
  return -1;
}

export function normalizeWorkbookSheetName(name: string): string {
  return name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '');
}

export function isFrequencyWorkbookSheetName(name: string): boolean {
  const key = normalizeWorkbookSheetName(name);
  return key.includes('freq') || key === 'frequencebillets';
}

export function parseTravelFrequencyAoa(
  aoa: unknown[][],
  fallbackYear: number,
): Array<Partial<TravelFrequencyRow>> {
  const headerIndex = findHeaderRow(aoa);
  if (headerIndex < 0) return [];
  const headers = (aoa[headerIndex] ?? []).map(normalizeHeader);
  const idx = {
    year: colIndex(headers, ['annee', 'year']),
    matricule: colIndex(headers, ['matricule']),
    costCenter: colIndex(headers, ['costcenter', 'centrecout', 'centredecout']),
    nom: colIndex(headers, ['nom']),
    dependants: colIndex(headers, ['dependants', 'dependant']),
    destination: colIndex(headers, ['destination']),
    totalBillets: colIndex(headers, ['totalbillet', 'total']),
    kind: colIndex(headers, ['type', 'kind']),
  };
  if (idx.nom < 0 && idx.dependants < 0) return [];

  const pick = (row: unknown[], col: number): unknown => (col >= 0 ? row[col] : '');
  const rows: Array<Partial<TravelFrequencyRow>> = [];
  for (const raw of aoa.slice(headerIndex + 1)) {
    const row = raw ?? [];
    const nom = cellText(pick(row, idx.nom));
    const dependantNom = cellText(pick(row, idx.dependants));
    if ((!nom && !dependantNom) || /^total$/i.test(nom)) continue;
    const kindLabel = cellText(pick(row, idx.kind)).toLowerCase();
    const kind: TravelFrequencyKind = dependantNom || kindLabel.includes('depend')
      ? 'dependant'
      : 'agent';
    rows.push({
      year: cellNum(pick(row, idx.year)) || fallbackYear,
      matricule: cellText(pick(row, idx.matricule)),
      nom: kind === 'dependant' ? (dependantNom || nom) : nom,
      costCenter: cellText(pick(row, idx.costCenter)),
      destination: cellText(pick(row, idx.destination)),
      totalBillets: Math.round(cellNum(pick(row, idx.totalBillets))),
      kind,
    });
  }
  return rows;
}

export function parseTravelFrequencyImportBuffer(
  buffer: Buffer,
  fallbackYear: number,
): Array<Partial<TravelFrequencyRow>> {
  const workbook = XLSX.read(buffer, {
    type: 'buffer',
    cellDates: true,
    cellNF: false,
    cellStyles: false,
  });
  const sheetName = workbook.SheetNames.find((name) => isFrequencyWorkbookSheetName(name))
    ?? workbook.SheetNames[0];
  if (!sheetName) throw new Error('Classeur Excel vide');
  const sheet = workbook.Sheets[sheetName];
  const aoa = XLSX.utils.sheet_to_json<(string | number | Date | null)[]>(sheet, {
    header: 1,
    raw: true,
    defval: '',
  });
  const rows = parseTravelFrequencyAoa(aoa, fallbackYear);
  if (!rows.length) {
    throw new Error('Aucune ligne de fréquence importable.');
  }
  return rows;
}

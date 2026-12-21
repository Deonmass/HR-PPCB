import 'server-only';

import * as XLSX from 'xlsx-js-style';
import { isExpatTicketDestination } from './travel-frequency';
import type { TravelFrequencyRow } from './travel-frequency';
import { isFrequencyWorkbookSheetName, parseTravelFrequencyAoa } from './travel-frequency-import';
import { parseProtocolVoyageScope, type ProtocolVoyageCoutInput } from './protocol-voyage-types';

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
  if (raw instanceof Date && !Number.isNaN(raw.getTime())) {
    return raw.toISOString().slice(0, 10);
  }
  return String(raw).trim();
}

function excelSerialToIso(serial: number): string {
  const utc = Date.UTC(1899, 11, 30) + serial * 86400000;
  return new Date(utc).toISOString().slice(0, 10);
}

function cellDate(value: unknown): string {
  const raw = unwrapCell(value);
  if (raw instanceof Date && !Number.isNaN(raw.getTime())) {
    return raw.toISOString().slice(0, 10);
  }
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 20000 && raw < 80000) {
    return excelSerialToIso(raw);
  }
  const text = cellText(raw);
  if (/^\d{4}-\d{2}-\d{2}/.test(text)) return text.slice(0, 10);
  const fr = text.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  if (fr) return `${fr[3]}-${fr[2].padStart(2, '0')}-${fr[1].padStart(2, '0')}`;
  return '';
}

function cellMoney(value: unknown): number {
  const raw = unwrapCell(value);
  if (typeof raw === 'number' && Number.isFinite(raw)) return raw;
  const text = cellText(raw).replace(/\s/g, '').replace(',', '.');
  const n = Number(text);
  return Number.isFinite(n) ? n : 0;
}

function normalizeHeader(value: unknown): string {
  return cellText(value)
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '');
}

function findHeaderRow(rows: unknown[][]): number {
  for (let i = 0; i < Math.min(rows.length, 12); i += 1) {
    const headers = (rows[i] ?? []).map(normalizeHeader);
    if (headers.includes('voyageur') && (headers.includes('destination') || headers.includes('date'))) {
      return i;
    }
  }
  return -1;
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

function sheetToAoa(sheet: XLSX.WorkSheet): unknown[][] {
  return XLSX.utils.sheet_to_json<(string | number | Date | null)[]>(sheet, {
    header: 1,
    raw: true,
    defval: '',
  });
}

function parseVoyagesAoa(aoa: unknown[][]): ProtocolVoyageCoutInput[] {
  const headerIndex = findHeaderRow(aoa);
  if (headerIndex < 0) return [];
  const headers = (aoa[headerIndex] ?? []).map(normalizeHeader);
  const idx = {
    numero: colIndex(headers, ['n', 'numero']),
    date: colIndex(headers, ['date']),
    voyageur: colIndex(headers, ['voyageur']),
    matricule: colIndex(headers, ['matricule']),
    destination: colIndex(headers, ['destination']),
    ticketAvion: colIndex(headers, ['ticketavion', 'ticket']),
    visaVolant: colIndex(headers, ['visavolant', 'visa']),
    lettreLegaliser: colIndex(headers, ['lettre']),
    goPass: colIndex(headers, ['gopass']),
    transfert: colIndex(headers, ['transfert']),
    hotelNuit: colIndex(headers, ['hotelnuit', 'hotel']),
    nbreNuits: colIndex(headers, ['nuits', 'nbrenuits']),
    categorieHotel: colIndex(headers, ['categoriehotel', 'categorie']),
    appartement: colIndex(headers, ['appartement']),
    autresCharges: colIndex(headers, ['autrescharges', 'autres']),
    departement: colIndex(headers, ['departement']),
    centreCout: colIndex(headers, ['centredecout', 'centrecout']),
    voyageScope: colIndex(headers, ['typedevoyage', 'voyagescope']),
  };
  if (idx.voyageur < 0 || idx.date < 0) return [];

  const pick = (row: unknown[], col: number): unknown => (col >= 0 ? row[col] : '');
  const rows: ProtocolVoyageCoutInput[] = [];
  for (const raw of aoa.slice(headerIndex + 1)) {
    const row = raw ?? [];
    const numero = cellText(pick(row, idx.numero));
    const voyageur = cellText(pick(row, idx.voyageur));
    if (!voyageur || /^total$/i.test(voyageur) || /^total$/i.test(numero)) continue;
    const date = cellDate(pick(row, idx.date));
    if (!date) continue;
    const destination = cellText(pick(row, idx.destination));
    if (!destination) continue;
    const parsedScope = parseProtocolVoyageScope(cellText(pick(row, idx.voyageScope)), destination);
    rows.push({
      numero,
      date,
      voyageur,
      voyageurMatricule: cellText(pick(row, idx.matricule)),
      destination,
      voyageScope: parsedScope === 'national' && isExpatTicketDestination(destination)
        ? 'international'
        : parsedScope,
      ticketAvion: cellMoney(pick(row, idx.ticketAvion)),
      visaVolant: cellMoney(pick(row, idx.visaVolant)),
      lettreLegaliser: cellMoney(pick(row, idx.lettreLegaliser)),
      goPass: cellMoney(pick(row, idx.goPass)),
      transfert: cellMoney(pick(row, idx.transfert)),
      hotelNuit: cellMoney(pick(row, idx.hotelNuit)),
      nbreNuits: cellMoney(pick(row, idx.nbreNuits)),
      categorieHotel: cellText(pick(row, idx.categorieHotel)),
      appartement: cellMoney(pick(row, idx.appartement)),
      autresCharges: cellMoney(pick(row, idx.autresCharges)),
      departement: cellText(pick(row, idx.departement)),
      centreCout: cellText(pick(row, idx.centreCout)),
    });
  }
  return rows;
}

export interface ProtocolVoyageWorkbookImport {
  voyages: ProtocolVoyageCoutInput[];
  frequencies: Array<Partial<TravelFrequencyRow>>;
}

export function parseProtocolVoyageWorkbook(
  buffer: Buffer,
  fallbackYear: number,
): ProtocolVoyageWorkbookImport {
  const workbook = XLSX.read(buffer, {
    type: 'buffer',
    cellDates: true,
    cellNF: false,
    cellStyles: false,
  });
  if (!workbook.SheetNames.length) throw new Error('Classeur Excel vide');

  const voyageSheetName = workbook.SheetNames.includes('Voyages')
    ? 'Voyages'
    : workbook.SheetNames.find((name) => {
      const key = name
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase();
      return !isFrequencyWorkbookSheetName(name) && !key.includes('synthese');
    })
      ?? workbook.SheetNames[0];

  const voyages = voyageSheetName
    ? parseVoyagesAoa(sheetToAoa(workbook.Sheets[voyageSheetName]))
    : [];

  const preferredFrequency = workbook.SheetNames.find((name) => isFrequencyWorkbookSheetName(name));
  const frequencySheetNames = preferredFrequency
    ? [preferredFrequency, ...workbook.SheetNames.filter((name) => name !== preferredFrequency)]
    : workbook.SheetNames;
  let frequencies: Array<Partial<TravelFrequencyRow>> = [];
  for (const name of frequencySheetNames) {
    if (name === voyageSheetName) continue;
    const key = name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
    if (key.includes('synthese')) continue;
    const parsed = parseTravelFrequencyAoa(sheetToAoa(workbook.Sheets[name]), fallbackYear);
    if (parsed.length) {
      frequencies = parsed;
      break;
    }
  }

  if (!voyages.length && !frequencies.length) {
    throw new Error('Aucune ligne importable. Vérifiez le format de l’export Gestion de voyage.');
  }
  return { voyages, frequencies };
}

export function parseProtocolVoyageImportBuffer(buffer: Buffer): ProtocolVoyageCoutInput[] {
  const { voyages } = parseProtocolVoyageWorkbook(buffer, new Date().getFullYear());
  if (!voyages.length) {
    throw new Error('Aucune ligne importable. Vérifiez le format de l’export Gestion de voyage.');
  }
  return voyages;
}

import * as XLSX from 'xlsx-js-style';
import {
  GUEST_STAY_SLOT_LABELS,
  effectiveStaySlots,
  type GuestStaySlot,
} from '@/lib/guest-stay-slot';
import type { GuestReservation, GuestRoom } from '@/lib/guest-house-types';
import { roomDisplayName } from '@/lib/guest-house-types';

export const GUEST_HOUSE_DATA_SHEET = 'Données';

export const GUEST_HOUSE_DATA_HEADERS = [
  'Ref',
  'Nom',
  'Description',
  'Dép.',
  'Matricule',
  'Chambre',
  "Date d'entrée",
  "Heure d'entrée",
  'Date de sortie',
  'Heure de sortie',
  'Nbr jrs',
  'Statut',
  'Notes',
] as const;

export type GuestHouseDataExportRow = {
  numero: string;
  personName: string;
  motif: string;
  departement: string;
  matricule: string;
  chambre: string;
  startDate: string;
  startSlot: string;
  endDate: string;
  endSlot: string;
  nbrJours: string;
  statut: string;
  notes: string;
};

export type GuestHouseDataImportRow = {
  line: number;
  numero: string;
  personName: string;
  motif: string;
  departement: string;
  matricule: string;
  chambre: string;
  startDate: string;
  startSlot: GuestStaySlot | '';
  endDate: string;
  endSlot: GuestStaySlot | '';
  notes: string;
};

function lodgingLabel(
  item: Pick<GuestReservation, 'roomId' | 'maisonNumero'>,
  roomsById: Map<string, GuestRoom>,
): string {
  if (item.maisonNumero) return `Maison ${item.maisonNumero}`;
  if (item.roomId) {
    const room = roomsById.get(item.roomId);
    return room ? roomDisplayName(room) : '';
  }
  return '';
}

function stayDayCount(startDate: string, endDate: string): number {
  const start = Date.parse(`${startDate}T00:00:00`);
  const end = Date.parse(`${endDate}T00:00:00`);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) return 0;
  return Math.round((end - start) / 86400000) + 1;
}

export function guestHouseStayToExportRow(
  item: GuestReservation,
  roomsById: Map<string, GuestRoom>,
  extras: { departement: string; statut: string },
): GuestHouseDataExportRow {
  const slots = effectiveStaySlots(item);
  return {
    numero: item.numero,
    personName: item.personName,
    motif: item.motif === '—' ? '' : item.motif,
    departement: extras.departement === '—' ? '' : extras.departement,
    matricule: item.matricule || '',
    chambre: lodgingLabel(item, roomsById),
    startDate: item.startDate,
    startSlot: GUEST_STAY_SLOT_LABELS[slots.startSlot],
    endDate: item.endDate,
    endSlot: GUEST_STAY_SLOT_LABELS[slots.endSlot],
    nbrJours: String(stayDayCount(item.startDate, item.endDate)),
    statut: extras.statut,
    notes: item.notes || '',
  };
}

export function buildGuestHouseDataWorkbook(rows: GuestHouseDataExportRow[]): Buffer {
  const sheetRows = [
    [...GUEST_HOUSE_DATA_HEADERS],
    ...rows.map((row) => [
      row.numero,
      row.personName,
      row.motif,
      row.departement,
      row.matricule,
      row.chambre,
      row.startDate,
      row.startSlot,
      row.endDate,
      row.endSlot,
      row.nbrJours,
      row.statut,
      row.notes,
    ]),
  ];
  const sheet = XLSX.utils.aoa_to_sheet(sheetRows);
  sheet['!cols'] = [
    { wch: 16 },
    { wch: 28 },
    { wch: 28 },
    { wch: 18 },
    { wch: 14 },
    { wch: 22 },
    { wch: 14 },
    { wch: 14 },
    { wch: 14 },
    { wch: 14 },
    { wch: 10 },
    { wch: 16 },
    { wch: 28 },
  ];
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, sheet, GUEST_HOUSE_DATA_SHEET);
  return XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
}

function normalizeHeader(value: unknown): string {
  return String(value ?? '')
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '');
}

const HEADER_ALIASES: Record<string, keyof Omit<GuestHouseDataImportRow, 'line'>> = {
  ref: 'numero',
  numero: 'numero',
  nom: 'personName',
  personne: 'personName',
  nometdescription: 'personName',
  description: 'motif',
  motif: 'motif',
  dep: 'departement',
  departement: 'departement',
  matricule: 'matricule',
  chambre: 'chambre',
  datedentree: 'startDate',
  dateentree: 'startDate',
  entree: 'startDate',
  heuredentree: 'startSlot',
  heureentree: 'startSlot',
  datedesortie: 'endDate',
  datesortie: 'endDate',
  sortie: 'endDate',
  heuredesortie: 'endSlot',
  heuresortie: 'endSlot',
  notes: 'notes',
};

function excelSerialToIso(serial: number): string {
  const utc = Date.UTC(1899, 11, 30) + serial * 86400000;
  return new Date(utc).toISOString().slice(0, 10);
}

function cellDate(value: unknown): string {
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return value.toISOString().slice(0, 10);
  }
  if (typeof value === 'number' && Number.isFinite(value) && value > 20000 && value < 80000) {
    return excelSerialToIso(value);
  }
  const text = String(value ?? '').trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(text)) return text.slice(0, 10);
  const fr = text.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  if (fr) return `${fr[3]}-${fr[2].padStart(2, '0')}-${fr[1].padStart(2, '0')}`;
  return '';
}

function cellSlot(value: unknown): GuestStaySlot | '' {
  const raw = String(value ?? '').trim().toLowerCase();
  if (raw === 'matin' || raw === 'midi' || raw === 'soir') return raw;
  return '';
}

function cellText(value: unknown): string {
  if (value == null) return '';
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return value.toISOString().slice(0, 10);
  }
  return String(value).trim();
}

export function parseGuestHouseDataWorkbook(buffer: Buffer): GuestHouseDataImportRow[] {
  const workbook = XLSX.read(buffer, { type: 'buffer', cellDates: true });
  const sheetName = workbook.SheetNames.includes(GUEST_HOUSE_DATA_SHEET)
    ? GUEST_HOUSE_DATA_SHEET
    : workbook.SheetNames[0];
  if (!sheetName) throw new Error('Fichier Excel vide');
  const sheet = workbook.Sheets[sheetName];
  const rows = XLSX.utils.sheet_to_json<(string | number | Date | null)[]>(sheet, {
    header: 1,
    raw: true,
    defval: '',
  });
  if (!rows.length) throw new Error('Aucune ligne dans le fichier');

  const headerIndex = rows.findIndex((row) =>
    row.some((cell) => HEADER_ALIASES[normalizeHeader(cell)]),
  );
  if (headerIndex < 0) {
    throw new Error('En-têtes introuvables. Utilisez le même template que l’export des données.');
  }

  const headers = rows[headerIndex].map((cell) => HEADER_ALIASES[normalizeHeader(cell)] || null);
  if (!headers.includes('personName') || !headers.includes('chambre') || !headers.includes('startDate')) {
    throw new Error('Le template doit contenir au moins Nom, Chambre et Date d’entrée.');
  }

  const parsed: GuestHouseDataImportRow[] = [];
  for (let i = headerIndex + 1; i < rows.length; i += 1) {
    const raw = rows[i] || [];
    const item: GuestHouseDataImportRow = {
      line: i + 1,
      numero: '',
      personName: '',
      motif: '',
      departement: '',
      matricule: '',
      chambre: '',
      startDate: '',
      startSlot: '',
      endDate: '',
      endSlot: '',
      notes: '',
    };
    headers.forEach((key, col) => {
      if (!key) return;
      const value = raw[col];
      if (key === 'startDate' || key === 'endDate') {
        item[key] = cellDate(value);
        return;
      }
      if (key === 'startSlot' || key === 'endSlot') {
        item[key] = cellSlot(value);
        return;
      }
      item[key] = cellText(value);
    });
    if (!item.personName && !item.numero && !item.chambre && !item.startDate) continue;
    parsed.push(item);
  }
  return parsed;
}

export function buildGuestHouseDataExportFilename(monthKey?: string): string {
  const stamp = monthKey && /^\d{4}-\d{2}$/.test(monthKey) ? monthKey : 'toutes';
  return `GUEST_HOUSE_DONNEES_${stamp}.xlsx`;
}

import 'server-only';

import fs from 'fs';
import fsPromises from 'fs/promises';
import path from 'path';
import {
  DURABLE_TRAVEL_FREQUENCY_KEY,
  hydrateDurableFile,
  persistDurableFile,
} from './durable-fs';
import { canPersistProjectFiles, getWritableDataRoot } from './runtime-mode';
import { TRAVEL_FREQUENCY_SEED_2026 } from './travel-frequency-seed';
import {
  compactFrequencyRows,
  employeeNameForMatricule,
  enrichFrequencyRow,
  enrichFrequencyRows,
  frequencyPersonMergeKey,
  mergeFrequencyRowValues,
  travelFrequencyPeriod,
  type TravelFrequencyComputedRow,
  type TravelFrequencyKind,
  type TravelFrequencyRow,
  type TravelFrequencyYearData,
  type TravelHistoryMatchInput,
} from './travel-frequency';
import { voyageCountsTowardFrequency } from './protocol-voyage-types';
import { listProtocolVoyages } from './protocol-voyage-store';
import { readEmployees } from './employees-json-store';

interface TravelFrequencyStoreData {
  rows: TravelFrequencyRow[];
  /** Présent après une suppression volontaire de toutes les lignes — ne pas réinjecter le seed. */
  cleared?: boolean;
}

let frequencyLock: Promise<unknown> = Promise.resolve();

function withFrequencyLock<T>(fn: () => Promise<T>): Promise<T> {
  const run = frequencyLock.then(fn, fn);
  frequencyLock = run.then(() => undefined, () => undefined);
  return run;
}

function resolveStorePath(): string {
  if (canPersistProjectFiles()) {
    return path.join(process.cwd(), 'data', 'travel', 'frequency.json');
  }
  const writable = path.join(getWritableDataRoot(), 'travel', 'frequency.json');
  const bundled = path.join(process.cwd(), 'data', 'travel', 'frequency.json');
  try {
    if (!fs.existsSync(writable) && fs.existsSync(bundled)) {
      fs.mkdirSync(path.dirname(writable), { recursive: true });
      fs.copyFileSync(bundled, writable);
    }
  } catch {
    // ignore seed errors
  }
  return writable;
}

function str(value: unknown): string {
  return String(value ?? '').trim();
}

function num(value: unknown): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function normalizeRow(raw: Partial<TravelFrequencyRow>, fallbackYear: number): TravelFrequencyRow | null {
  const nom = str(raw.nom);
  if (!nom) return null;
  const year = Number(raw.year) > 0 ? Number(raw.year) : fallbackYear;
  const kind: TravelFrequencyKind = raw.kind === 'dependant' ? 'dependant' : 'agent';
  return {
    id: str(raw.id) || `freq-${year}-${crypto.randomUUID().slice(0, 8)}`,
    year,
    matricule: str(raw.matricule),
    nom,
    costCenter: str(raw.costCenter),
    destination: str(raw.destination),
    totalBillets: Math.max(0, Math.round(num(raw.totalBillets))),
    kind,
    parentId: str(raw.parentId) || undefined,
    dependantId: Number(raw.dependantId) > 0 ? Number(raw.dependantId) : undefined,
  };
}

async function readJsonFile(): Promise<TravelFrequencyStoreData> {
  const storePath = resolveStorePath();
  await hydrateDurableFile(DURABLE_TRAVEL_FREQUENCY_KEY, storePath);
  try {
    const raw = await fsPromises.readFile(storePath, 'utf8');
    const parsed = JSON.parse(raw) as TravelFrequencyStoreData;
    const rows = Array.isArray(parsed.rows)
      ? parsed.rows
        .map((row) => normalizeRow(row, 2026))
        .filter((row): row is TravelFrequencyRow => row !== null)
      : [];
    return { rows, cleared: parsed.cleared === true };
  } catch (err) {
    const code = (err as NodeJS.ErrnoException)?.code;
    if (code === 'ENOENT') return { rows: [...TRAVEL_FREQUENCY_SEED_2026] };
    throw err;
  }
}

async function writeJsonFile(data: TravelFrequencyStoreData): Promise<void> {
  const storePath = resolveStorePath();
  const rows = compactFrequencyRows(data.rows);
  const payload: TravelFrequencyStoreData = {
    rows,
    ...(rows.length === 0 ? { cleared: true } : {}),
  };
  await fsPromises.mkdir(path.dirname(storePath), { recursive: true });
  await fsPromises.writeFile(storePath, JSON.stringify(payload, null, 2), 'utf8');
  await persistDurableFile(DURABLE_TRAVEL_FREQUENCY_KEY, storePath);
}

async function ensureSeeded(): Promise<TravelFrequencyStoreData> {
  const storePath = resolveStorePath();
  const exists = await fsPromises.access(storePath).then(() => true).catch(() => false);
  if (!exists) {
    const seeded = { rows: [...TRAVEL_FREQUENCY_SEED_2026] };
    await writeJsonFile(seeded);
    return seeded;
  }
  const data = await readJsonFile();
  if (data.rows.length === 0) {
    if (data.cleared) return { rows: [] };
    const seeded = { rows: [...TRAVEL_FREQUENCY_SEED_2026] };
    await writeJsonFile(seeded);
    return seeded;
  }
  const compacted = compactFrequencyRows(data.rows);
  if (compacted.length !== data.rows.length) {
    const next = { rows: compacted };
    await writeJsonFile(next);
    return next;
  }
  return { rows: compacted };
}

function historyAsMatchInput(): Promise<TravelHistoryMatchInput[]> {
  return listProtocolVoyages().then((voyages) => voyages
    .filter((item) => voyageCountsTowardFrequency(item.voyageScope, item.destination))
    .map((item) => ({
      id: item.id,
      date: item.date,
      employee: item.voyageur,
      matricule: item.voyageurMatricule,
      destinationPlace: item.destination,
      isInternationalTravel: item.voyageScope === 'international',
      departement: item.departement,
      centreCout: item.centreCout,
      ticketAvion: item.ticketAvion,
      coutHotel: item.coutHotel,
      appartement: item.appartement,
      coutTotal: item.coutTotal,
    })));
}

async function frequencyAliases(rows: TravelFrequencyRow[]): Promise<Map<string, string[]>> {
  const employees = await readEmployees();
  const map = new Map<string, string[]>();
  for (const row of rows) {
    const official = employeeNameForMatricule(row.matricule, employees);
    const aliases = [official, row.nom].filter(Boolean);
    map.set(row.id, [...new Set(aliases)]);
  }
  return map;
}

function enrichRows(
  rows: TravelFrequencyRow[],
  trips: TravelHistoryMatchInput[],
  aliases: Map<string, string[]>,
) {
  return enrichFrequencyRows(rows, trips, aliases);
}

export type { TravelFrequencyYearData } from './travel-frequency';

export async function readTravelFrequency(year?: number): Promise<TravelFrequencyYearData> {
  const store = await ensureSeeded();
  const trips = await historyAsMatchInput();
  const years = [...new Set(store.rows.map((row) => row.year))].sort((a, b) => b - a);
  const selected = year && year > 2000 ? year : years[0] ?? new Date().getFullYear();
  if (!years.includes(selected)) years.unshift(selected);
  const yearRows = store.rows.filter((row) => row.year === selected);
  const aliases = await frequencyAliases(yearRows);
  return {
    year: selected,
    years,
    period: travelFrequencyPeriod(selected),
    rows: enrichRows(yearRows, trips, aliases),
  };
}

export async function readAllTravelFrequencyRows(): Promise<TravelFrequencyComputedRow[]> {
  const store = await ensureSeeded();
  const trips = await historyAsMatchInput();
  const aliases = await frequencyAliases(store.rows);
  return enrichRows(store.rows, trips, aliases);
}

export async function createTravelFrequencyRow(
  input: Omit<TravelFrequencyRow, 'id'>,
): Promise<TravelFrequencyComputedRow> {
  const store = await ensureSeeded();
  const row = normalizeRow({ ...input, id: `freq-${input.year}-${crypto.randomUUID().slice(0, 8)}` }, input.year);
  if (!row) throw new Error('Nom requis');
  const key = frequencyPersonMergeKey(row);
  const existingIndex = store.rows.findIndex((item) => frequencyPersonMergeKey(item) === key);
  if (existingIndex >= 0 && row.kind === 'agent') {
    store.rows[existingIndex] = mergeFrequencyRowValues(store.rows[existingIndex], row);
  } else {
    store.rows.push(row);
  }
  await writeJsonFile(store);
  const saved = compactFrequencyRows(store.rows);
  const kept = saved.find((item) => frequencyPersonMergeKey(item) === key) ?? row;
  const trips = await historyAsMatchInput();
  const aliases = await frequencyAliases(saved);
  return enrichFrequencyRow(kept, trips, saved, aliases);
}

export async function updateTravelFrequencyRow(
  id: string,
  patch: Partial<Omit<TravelFrequencyRow, 'id'>>,
): Promise<TravelFrequencyComputedRow> {
  const store = await ensureSeeded();
  const index = store.rows.findIndex((row) => row.id === id);
  if (index < 0) throw new Error('Ligne de fréquence introuvable');
  const next = normalizeRow({ ...store.rows[index], ...patch, id }, store.rows[index].year);
  if (!next) throw new Error('Nom requis');
  store.rows[index] = next;
  await writeJsonFile(store);
  const saved = compactFrequencyRows(store.rows);
  const kept = saved.find((item) => item.id === id)
    ?? saved.find((item) => frequencyPersonMergeKey(item) === frequencyPersonMergeKey(next))
    ?? next;
  const trips = await historyAsMatchInput();
  const aliases = await frequencyAliases(saved);
  return enrichFrequencyRow(kept, trips, saved, aliases);
}

export async function deleteTravelFrequencyRow(id: string): Promise<boolean> {
  return (await deleteTravelFrequencyRows([id])) > 0;
}

export async function deleteTravelFrequencyRows(ids: string[]): Promise<number> {
  return withFrequencyLock(async () => {
    const requested = new Set(ids.map((id) => id.trim()).filter(Boolean));
    if (!requested.size) return 0;
    const store = await ensureSeeded();
    const next = store.rows.filter((row) => !requested.has(row.id) && !requested.has(row.parentId || ''));
    const removed = store.rows.length - next.length;
    if (removed === 0) return 0;
    await writeJsonFile({ rows: next });
    return removed;
  });
}

export async function importTravelFrequencyRows(
  inputs: Array<Partial<TravelFrequencyRow>>,
): Promise<{ imported: number; skipped: number }> {
  const store = await ensureSeeded();
  let imported = 0;
  let skipped = 0;
  let lastAgentId = '';
  for (const input of inputs) {
    const year = Number(input.year) > 2000 ? Number(input.year) : new Date().getFullYear();
    const kind: TravelFrequencyKind = input.kind === 'dependant' ? 'dependant' : 'agent';
    const parentId = kind === 'dependant' ? (str(input.parentId) || lastAgentId || undefined) : undefined;
    const row = normalizeRow({ ...input, year, kind, parentId }, year);
    if (!row) {
      skipped += 1;
      continue;
    }
    const key = frequencyPersonMergeKey(row);
    const existingIndex = store.rows.findIndex((item) => frequencyPersonMergeKey(item) === key);
    if (existingIndex >= 0) {
      const before = store.rows[existingIndex];
      const merged = mergeFrequencyRowValues(before, row);
      if (
        merged.destination === before.destination
        && merged.totalBillets === before.totalBillets
        && merged.costCenter === before.costCenter
      ) {
        skipped += 1;
      } else {
        store.rows[existingIndex] = merged;
        imported += 1;
      }
      if (merged.kind === 'agent') lastAgentId = merged.id;
      continue;
    }
    store.rows.push(row);
    imported += 1;
    if (row.kind === 'agent') lastAgentId = row.id;
  }
  if (imported > 0) await writeJsonFile(store);
  return { imported, skipped };
}

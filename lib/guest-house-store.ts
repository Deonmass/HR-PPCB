import 'server-only';

import { randomUUID } from 'crypto';
import fs from 'fs';
import fsPromises from 'fs/promises';
import path from 'path';
import {
  DURABLE_GUEST_HOUSE_KEY,
  DURABLE_GUEST_HOUSE_OVERLAY_KEY,
  hydrateDurableFile,
  persistDurableFile,
} from './durable-fs';
import {
  guestStaySlotAt,
  isStayOrderValid,
  localTodayIso,
  normalizeGuestStaySlot,
  stayCoversMoment,
  stayHasEnded,
  staysOverlap,
  type GuestStaySlot,
} from './guest-stay-slot';
import type {
  GuestHouseDashboard,
  GuestHouseMeta,
  GuestHouseMonthlyPoint,
  GuestHouseStoreData,
  GuestReservation,
  GuestReservationInput,
  GuestReservationStatus,
  GuestRoom,
  GuestRoomCategory,
  GuestRoomInput,
  GuestRoomPassage,
} from './guest-house-types';
import {
  buildTemplateLabel,
  GUEST_HOUSE_MAISON_CAPACITY,
  KIMPESE_BUILDING,
  roomDisplayName,
  type GuestMaisonLodgingSummary,
} from './guest-house-types';
import { canPersistProjectFiles, getWritableDataRoot } from './runtime-mode';
import { ratioToRate } from './format-rate';
import { readEmployees } from './employees-json-store';
import { readDependantsData } from './dependants-json-store';
import { readVillageCatalog } from './village-store';
import {
  buildMaisonOccupancy,
  buildZambaAgentsFromEmployees,
  splitVillageKimpese,
} from './village-agents';
import type { VillageMaisonOccupancy } from './village-types';

const MONTH_LABELS = [
  'Janvier', 'Février', 'Mars', 'Avril', 'Mai', 'Juin',
  'Juillet', 'Août', 'Septembre', 'Octobre', 'Novembre', 'Décembre',
];

function resolveOverlayPath(): string {
  return path.join(path.dirname(resolveStorePath()), 'overlay.json');
}

function resolveStorePath(): string {
  if (canPersistProjectFiles()) {
    return path.join(process.cwd(), 'data', 'guest-house', 'store.json');
  }
  const writable = path.join(getWritableDataRoot(), 'guest-house', 'store.json');
  const bundled = path.join(process.cwd(), 'data', 'guest-house', 'store.json');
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

function emptyStore(): GuestHouseStoreData {
  return {
    meta: {
      version: 2,
      buildings: ['Batiment #1', 'Batiment #2', 'Kimpese'],
    },
    rooms: [],
    reservations: [],
    passages: [],
    nextReservationSeq: 1,
  };
}

function str(value: unknown): string {
  return String(value ?? '').trim();
}

function todayIso(): string {
  return localTodayIso();
}

function parseIsoDate(value: string): Date | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const date = new Date(`${value}T00:00:00`);
  return Number.isNaN(date.getTime()) ? null : date;
}

function daysBetweenInclusive(start: string, end: string): number {
  const a = parseIsoDate(start);
  const b = parseIsoDate(end);
  if (!a || !b || b < a) return 0;
  return Math.floor((b.getTime() - a.getTime()) / 86_400_000) + 1;
}

function isActiveOn(reservation: GuestReservation, day: string, now = new Date()): boolean {
  if (reservation.status !== 'confirmed' || !reservation.roomId) return false;
  const today = localTodayIso(now);
  if (day === today) return stayCoversMoment(reservation, today, guestStaySlotAt(now));
  return reservation.startDate <= day && reservation.endDate >= day;
}

function isOnsiteRoom(room: GuestRoom): boolean {
  return room.category !== 'kimpese' && room.building !== KIMPESE_BUILDING;
}

function normalizeCategory(value: unknown, building: string): GuestRoomCategory {
  if (value === 'kimpese' || building === KIMPESE_BUILDING || /^kimpese$/i.test(building)) {
    return 'kimpese';
  }
  return 'standard';
}

function normalizeRoom(raw: Partial<GuestRoom> & { id?: string }, index: number): GuestRoom | null {
  const id = str(raw.id) || randomUUID();
  const building = str(raw.building) || 'Batiment #1';
  const category = normalizeCategory(raw.category, building);
  const hotelName = str(raw.hotelName);
  const roomNumber = str(raw.roomNumber) || (category === 'kimpese' ? `K${index + 1}` : '');
  const roomName = str(raw.roomName) || (category === 'kimpese' ? hotelName : '');
  if (category === 'kimpese') {
    if (!hotelName && !roomName) return null;
  } else if (!roomNumber && !roomName && !str(raw.templateLabel)) {
    return null;
  }

  const now = new Date().toISOString();
  const room: GuestRoom = {
    id,
    roomNumber,
    roomName: category === 'kimpese' ? (hotelName || roomName) : roomName,
    templateLabel: str(raw.templateLabel),
    templateRow: typeof raw.templateRow === 'number' ? raw.templateRow : undefined,
    building: category === 'kimpese' ? KIMPESE_BUILDING : building,
    buildingKey: category === 'kimpese' ? KIMPESE_BUILDING : (str(raw.buildingKey) || building),
    category,
    hotelName: category === 'kimpese' ? (hotelName || roomName) : '',
    characteristics: str(raw.characteristics),
    capacity: Number(raw.capacity) > 0 ? Number(raw.capacity) : 1,
    floor: str(raw.floor),
    amenities: Array.isArray(raw.amenities)
      ? raw.amenities.map((item) => str(item)).filter(Boolean)
      : [],
    notes: str(raw.notes),
    sortOrder: Number(raw.sortOrder) > 0 ? Number(raw.sortOrder) : index + 1,
    status: raw.status === 'maintenance' || raw.status === 'inactive' ? raw.status : 'available',
    createdAt: str(raw.createdAt) || now,
    updatedAt: str(raw.updatedAt) || now,
  };
  room.templateLabel = buildTemplateLabel(room);
  return room;
}

function normalizeReservation(raw: Partial<GuestReservation>): GuestReservation | null {
  const id = str(raw.id);
  const personName = str(raw.personName);
  const startDate = str(raw.startDate);
  const endDate = str(raw.endDate);
  if (!id || !personName || !startDate || !endDate) return null;
  const status = (['pending', 'confirmed', 'rejected', 'cancelled', 'completed'] as GuestReservationStatus[])
    .includes(raw.status as GuestReservationStatus)
    ? (raw.status as GuestReservationStatus)
    : 'pending';
  return {
    id,
    numero: str(raw.numero) || id.slice(0, 8),
    createdAt: str(raw.createdAt) || new Date().toISOString(),
    personName,
    matricule: str(raw.matricule) || undefined,
    isAgent: Boolean(raw.isAgent || str(raw.matricule)),
    motif: str(raw.motif) || '—',
    departement: str(raw.departement) || undefined,
    startDate,
    startSlot: raw.startSlot ? normalizeGuestStaySlot(raw.startSlot, 'matin') : undefined,
    endDate,
    endSlot: raw.endSlot ? normalizeGuestStaySlot(raw.endSlot, 'soir') : undefined,
    roomId: str(raw.roomId) || undefined,
    maisonNumero: str(raw.maisonNumero) || undefined,
    status,
    notes: str(raw.notes) || undefined,
    company: str(raw.company) || undefined,
    mission: str(raw.mission) || undefined,
    phone: str(raw.phone) || undefined,
    email: str(raw.email) || undefined,
    nationality: str(raw.nationality) || undefined,
    idDoc: str(raw.idDoc) || undefined,
    billing: str(raw.billing) || undefined,
    source: str(raw.source) || undefined,
    sourceMonth: str(raw.sourceMonth) || undefined,
    sheetName: str(raw.sheetName) || undefined,
    updatedAt: str(raw.updatedAt) || str(raw.createdAt) || new Date().toISOString(),
  };
}

function ensurePassages(data: GuestHouseStoreData): GuestHouseStoreData {
  const passages = [...data.passages];
  let changed = false;
  for (const item of data.reservations) {
    if (item.status !== 'confirmed' && item.status !== 'completed') continue;
    if (!item.roomId && !item.maisonNumero) continue;
    if (passages.some((p) => p.reservationId === item.id)) continue;
    passages.unshift({
      id: randomUUID(),
      roomId: item.roomId || '',
      maisonNumero: item.maisonNumero,
      reservationId: item.id,
      numero: item.numero,
      personName: item.personName,
      matricule: item.matricule,
      motif: item.motif,
      startDate: item.startDate,
      startSlot: item.startSlot,
      endDate: item.endDate,
      endSlot: item.endSlot,
      checkedInAt: item.updatedAt || item.createdAt,
      checkedOutAt: item.status === 'completed' ? item.updatedAt : undefined,
    });
    changed = true;
  }
  return changed ? { ...data, passages } : data;
}

function normalizeStore(parsed: Partial<GuestHouseStoreData>): GuestHouseStoreData {
  const rooms = (Array.isArray(parsed.rooms) ? parsed.rooms : [])
    .map((room, index) => normalizeRoom(room as Partial<GuestRoom>, index))
    .filter((room): room is GuestRoom => Boolean(room));
  const reservations = (Array.isArray(parsed.reservations) ? parsed.reservations : [])
    .map((item) => normalizeReservation(item as Partial<GuestReservation>))
    .filter((item): item is GuestReservation => Boolean(item));
  const passages = Array.isArray(parsed.passages) ? parsed.passages : [];
  const meta: GuestHouseMeta = {
    version: Number(parsed.meta?.version) || 2,
    seededFrom: parsed.meta?.seededFrom,
    seededAt: parsed.meta?.seededAt,
    historyImportedFrom: parsed.meta?.historyImportedFrom,
    historyImportedAt: parsed.meta?.historyImportedAt,
    historySheetsImported: parsed.meta?.historySheetsImported,
    historyMonths: parsed.meta?.historyMonths,
    templateSheet: parsed.meta?.templateSheet || 'Gestion',
    templateMonthHint: parsed.meta?.templateMonthHint ?? null,
    buildings: parsed.meta?.buildings?.length
      ? parsed.meta.buildings
      : ['Batiment #1', 'Batiment #2', 'Kimpese'],
    notes: parsed.meta?.notes,
  };
  return {
    meta,
    rooms,
    reservations,
    passages,
    nextReservationSeq: Number(parsed.nextReservationSeq) > 0
      ? Number(parsed.nextReservationSeq)
      : 1,
  };
}

interface GuestHouseOverlay {
  version: 1;
  reservations: GuestReservation[];
  deletedReservationIds: string[];
  rooms: GuestRoom[];
  deletedRoomIds: string[];
  passages: GuestRoomPassage[];
  deletedPassageIds: string[];
  nextReservationSeq?: number;
  meta?: GuestHouseMeta;
}

function emptyOverlay(): GuestHouseOverlay {
  return {
    version: 1,
    reservations: [],
    deletedReservationIds: [],
    rooms: [],
    deletedRoomIds: [],
    passages: [],
    deletedPassageIds: [],
  };
}

let baseCache: GuestHouseStoreData | null = null;
let overlayCache: GuestHouseOverlay = emptyOverlay();
let overlayFreshUntil = 0;

function sameJson(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

function recordSig(item: object): string {
  const row = item as Record<string, unknown>;
  return [
    row.id, row.updatedAt, row.status, row.startDate, row.endDate, row.startSlot, row.endSlot,
    row.roomId, row.maisonNumero, row.personName, row.motif, row.notes, row.roomNumber, row.roomName,
  ].join('\u0001');
}

function applyOverlay(base: GuestHouseStoreData, overlay: GuestHouseOverlay): GuestHouseStoreData {
  const data = structuredClone(base);
  if (overlay.meta) data.meta = overlay.meta;
  if (overlay.nextReservationSeq != null) data.nextReservationSeq = overlay.nextReservationSeq;

  if (overlay.deletedRoomIds.length) {
    const drop = new Set(overlay.deletedRoomIds);
    data.rooms = data.rooms.filter((room) => !drop.has(room.id));
  }
  for (const room of overlay.rooms) {
    const index = data.rooms.findIndex((item) => item.id === room.id);
    if (index >= 0) data.rooms[index] = room;
    else data.rooms.push(room);
  }

  if (overlay.deletedReservationIds.length) {
    const drop = new Set(overlay.deletedReservationIds);
    data.reservations = data.reservations.filter((item) => !drop.has(item.id));
  }
  for (const reservation of overlay.reservations) {
    const index = data.reservations.findIndex((item) => item.id === reservation.id);
    if (index >= 0) data.reservations[index] = reservation;
    else data.reservations.unshift(reservation);
  }

  if (overlay.deletedPassageIds.length) {
    const drop = new Set(overlay.deletedPassageIds);
    data.passages = data.passages.filter((item) => !drop.has(item.id));
  }
  for (const passage of overlay.passages) {
    const index = data.passages.findIndex((item) => item.id === passage.id);
    if (index >= 0) data.passages[index] = passage;
    else data.passages.unshift(passage);
  }
  return data;
}

function diffOverlay(base: GuestHouseStoreData, next: GuestHouseStoreData): GuestHouseOverlay {
  const overlay = emptyOverlay();
  const baseRooms = new Map(base.rooms.map((room) => [room.id, room]));
  const nextRooms = new Map(next.rooms.map((room) => [room.id, room]));
  for (const [id, room] of nextRooms) {
    const prev = baseRooms.get(id);
    if (!prev || recordSig(prev) !== recordSig(room)) overlay.rooms.push(room);
  }
  for (const id of baseRooms.keys()) {
    if (!nextRooms.has(id)) overlay.deletedRoomIds.push(id);
  }

  const baseReservations = new Map(base.reservations.map((item) => [item.id, item]));
  const nextReservations = new Map(next.reservations.map((item) => [item.id, item]));
  for (const [id, item] of nextReservations) {
    const prev = baseReservations.get(id);
    if (!prev || recordSig(prev) !== recordSig(item)) overlay.reservations.push(item);
  }
  for (const id of baseReservations.keys()) {
    if (!nextReservations.has(id)) overlay.deletedReservationIds.push(id);
  }

  const basePassages = new Map(base.passages.map((item) => [item.id, item]));
  const nextPassages = new Map(next.passages.map((item) => [item.id, item]));
  for (const [id, item] of nextPassages) {
    const prev = basePassages.get(id);
    if (!prev || recordSig(prev) !== recordSig(item)) overlay.passages.push(item);
  }
  for (const id of basePassages.keys()) {
    if (!nextPassages.has(id)) overlay.deletedPassageIds.push(id);
  }

  if (next.nextReservationSeq !== base.nextReservationSeq) {
    overlay.nextReservationSeq = next.nextReservationSeq;
  }
  if (!sameJson(next.meta, base.meta)) overlay.meta = next.meta;
  return overlay;
}

async function ensureBase(): Promise<GuestHouseStoreData> {
  if (baseCache) return baseCache;
  const storePath = resolveStorePath();
  await hydrateDurableFile(DURABLE_GUEST_HOUSE_KEY, storePath);
  try {
    const raw = await fsPromises.readFile(storePath, 'utf8');
    const parsed = JSON.parse(raw) as Partial<GuestHouseStoreData>;
    baseCache = normalizeStore(parsed);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException)?.code;
    if (code !== 'ENOENT') throw err;
    baseCache = emptyStore();
  }
  return baseCache;
}

async function ensureOverlay(): Promise<GuestHouseOverlay> {
  if (Date.now() < overlayFreshUntil) return overlayCache;
  const overlayPath = resolveOverlayPath();
  await hydrateDurableFile(DURABLE_GUEST_HOUSE_OVERLAY_KEY, overlayPath);
  try {
    const raw = await fsPromises.readFile(overlayPath, 'utf8');
    const parsed = JSON.parse(raw) as Partial<GuestHouseOverlay>;
    overlayCache = {
      ...emptyOverlay(),
      ...parsed,
      reservations: Array.isArray(parsed.reservations)
        ? parsed.reservations
          .map((item) => normalizeReservation(item))
          .filter((item): item is GuestReservation => Boolean(item))
        : [],
      rooms: Array.isArray(parsed.rooms) ? parsed.rooms : [],
      passages: Array.isArray(parsed.passages) ? parsed.passages : [],
      deletedReservationIds: Array.isArray(parsed.deletedReservationIds) ? parsed.deletedReservationIds : [],
      deletedRoomIds: Array.isArray(parsed.deletedRoomIds) ? parsed.deletedRoomIds : [],
      deletedPassageIds: Array.isArray(parsed.deletedPassageIds) ? parsed.deletedPassageIds : [],
    };
  } catch (err) {
    const code = (err as NodeJS.ErrnoException)?.code;
    if (code !== 'ENOENT') throw err;
    overlayCache = emptyOverlay();
  }
  overlayFreshUntil = Date.now() + 1500;
  return overlayCache;
}

async function readStore(): Promise<GuestHouseStoreData> {
  const base = await ensureBase();
  const overlay = await ensureOverlay();
  return ensurePassages(applyOverlay(base, overlay));
}

async function writeStore(data: GuestHouseStoreData): Promise<void> {
  const base = await ensureBase();
  const overlay = diffOverlay(base, data);
  if (sameJson(overlay, overlayCache)) return;
  const overlayPath = resolveOverlayPath();
  await fsPromises.mkdir(path.dirname(overlayPath), { recursive: true });
  await fsPromises.writeFile(overlayPath, JSON.stringify(overlay), 'utf8');
  overlayCache = overlay;
  overlayFreshUntil = Date.now() + 1500;
  await persistDurableFile(DURABLE_GUEST_HOUSE_OVERLAY_KEY, overlayPath);
}

function nextNumero(seq: number): string {
  const year = new Date().getFullYear();
  return `GH-${year}-${String(seq).padStart(4, '0')}`;
}

function nightsInMonth(startDate: string, endDate: string, year: number, month: number): number {
  const monthStart = `${year}-${String(month).padStart(2, '0')}-01`;
  const lastDay = new Date(year, month, 0).getDate();
  const monthEnd = `${year}-${String(month).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`;
  if (endDate < monthStart || startDate > monthEnd) return 0;
  const from = startDate > monthStart ? startDate : monthStart;
  const to = endDate < monthEnd ? endDate : monthEnd;
  return daysBetweenInclusive(from, to);
}

function buildYearMonthly(data: GuestHouseStoreData, year: number): GuestHouseMonthlyPoint[] {
  const roomsById = new Map(data.rooms.map((room) => [room.id, room]));
  const onsiteRoomCount = data.rooms.filter(isOnsiteRoom).length;
  const points: GuestHouseMonthlyPoint[] = [];
  for (let month = 1; month <= 12; month += 1) {
    const key = `${year}-${String(month).padStart(2, '0')}`;
    const daysInMonth = new Date(year, month, 0).getDate();
    const monthReservations = data.reservations.filter((item) => {
      const sourceMonth = str(item.sourceMonth);
      if (sourceMonth) return sourceMonth === key;
      return item.createdAt.startsWith(key) || item.startDate.startsWith(key);
    });
    const reservations = monthReservations.length;
    const approved = monthReservations.filter(
      (item) => item.status === 'confirmed' || item.status === 'completed',
    ).length;
    let nights = 0;
    let kimpese = 0;
    for (const item of data.reservations) {
      if (item.status !== 'confirmed' && item.status !== 'completed') continue;
      const n = nightsInMonth(item.startDate, item.endDate, year, month);
      if (n <= 0) continue;
      const room = item.roomId ? roomsById.get(item.roomId) : undefined;
      if (room && !isOnsiteRoom(room)) {
        kimpese += 1;
        continue;
      }
      // On-site room-nights only (unassigned treated as on-site capacity usage).
      if (!room || isOnsiteRoom(room)) nights += n;
    }
    const capacityNights = onsiteRoomCount * daysInMonth;
    const occupancyRate = capacityNights > 0
      ? ratioToRate(nights, capacityNights)
      : 0;
    points.push({
      key,
      month,
      label: MONTH_LABELS[month - 1],
      reservations,
      approved,
      nights,
      daysInMonth,
      capacityNights,
      occupancyRate,
      kimpese,
    });
  }
  return points;
}

export async function getGuestHouseStore(): Promise<GuestHouseStoreData> {
  return readStore();
}

export async function getGuestHouseBundle(): Promise<
  GuestHouseStoreData & {
    dashboard: GuestHouseDashboard;
    emptyMaisons: Array<VillageMaisonOccupancy & { guestLodgers: number }>;
  }
> {
  const data = await readStore();
  const emptyMaisons = await listEmptyMaisonsForGuestHouse(data);
  return { ...data, dashboard: buildDashboard(data), emptyMaisons };
}

export type GuestEmptyMaison = VillageMaisonOccupancy & { guestLodgers: number };

/**
 * Occupation Guest House par numéro de maison (confirmé aujourd’hui / sous réserve).
 * Sert à synchroniser l’affichage « Maisons » village.
 */
export async function listGuestMaisonLodgingSummaries(
  data?: GuestHouseStoreData,
): Promise<GuestMaisonLodgingSummary[]> {
  const store = data ?? (await readStore());
  const now = new Date();
  const today = localTodayIso(now);
  const slot = guestStaySlotAt(now);
  const byNumero = new Map<string, GuestReservation[]>();

  for (const item of store.reservations) {
    const num = (item.maisonNumero || '').trim();
    if (!num) continue;
    if (item.status !== 'confirmed' && item.status !== 'pending' && item.status !== 'completed') {
      continue;
    }
    if (item.endDate < today && item.status !== 'pending') continue;
    const key = num.toLowerCase();
    const list = byNumero.get(key) ?? [];
    list.push(item);
    byNumero.set(key, list);
  }

  const summaries: GuestMaisonLodgingSummary[] = [];
  for (const [key, visitors] of byNumero) {
    const occupiedVisitors = visitors.filter(
      (v) =>
        (v.status === 'confirmed' || v.status === 'completed')
        && stayCoversMoment(v, today, slot),
    );
    const reservedVisitors = visitors.filter((v) => {
      if (stayHasEnded(v, today, slot)) return false;
      if (v.status === 'pending') return true;
      return v.status === 'confirmed' && !stayCoversMoment(v, today, slot);
    });
    const occupiedCount = occupiedVisitors.length;
    const reservedCount = reservedVisitors.length;
    if (occupiedCount === 0 && reservedCount === 0) continue;
    const primary = occupiedVisitors.length > 0 ? occupiedVisitors : reservedVisitors;
    const names = primary.map((v) => v.personName).filter(Boolean);
    summaries.push({
      numero: visitors[0]?.maisonNumero?.trim() || key,
      occupiedCount,
      reservedCount,
      names,
      occupied: occupiedCount > 0,
      reserved: occupiedCount === 0 && reservedCount > 0,
    });
  }

  return summaries.sort((a, b) =>
    a.numero.localeCompare(b.numero, 'fr', { numeric: true }),
  );
}

/** Maisons village sans occupant permanent, avec compteur de lodgers GH sur la période (optionnelle). */
export async function listEmptyMaisonsForGuestHouse(
  data?: GuestHouseStoreData,
  period?: {
    startDate: string;
    endDate: string;
    startSlot?: GuestStaySlot | null;
    endSlot?: GuestStaySlot | null;
    excludeReservationId?: string;
  },
): Promise<GuestEmptyMaison[]> {
  const store = data ?? (await readStore());
  const [employees, dependantsData, catalog] = await Promise.all([
    readEmployees(),
    readDependantsData(),
    readVillageCatalog(),
  ]);
  const zamba = buildZambaAgentsFromEmployees(employees, dependantsData.dependants ?? []);
  const { village } = splitVillageKimpese(zamba);
  const occupancy = buildMaisonOccupancy(
    catalog.maisons,
    catalog.tailles,
    village,
    dependantsData.dependants ?? [],
  );
  const empty = occupancy.filter((m) => !m.occupied);

  return empty
    .map((maison) => {
      const key = maison.numero.trim().toLowerCase();
      let guestLodgers = 0;
      for (const item of store.reservations) {
        if (item.status !== 'confirmed' && item.status !== 'completed') continue;
        if (!item.maisonNumero) continue;
        if (item.maisonNumero.trim().toLowerCase() !== key) continue;
        if (period?.excludeReservationId && item.id === period.excludeReservationId) continue;
        if (period) {
          if (!staysOverlap(item, period)) continue;
        } else {
          // Compte les lodgers encore présents au créneau actuel.
          const now = new Date();
          if (!stayCoversMoment(item, localTodayIso(now), guestStaySlotAt(now))) continue;
        }
        guestLodgers += 1;
      }
      return { ...maison, guestLodgers };
    })
    .filter((m) => m.guestLodgers < GUEST_HOUSE_MAISON_CAPACITY)
    .sort((a, b) => a.numero.localeCompare(b.numero, 'fr', { numeric: true }));
}

export async function getGuestRoom(id: string): Promise<GuestRoom | null> {
  const data = await readStore();
  return data.rooms.find((room) => room.id === id) ?? null;
}

export async function getGuestReservation(id: string): Promise<GuestReservation | null> {
  const data = await readStore();
  return data.reservations.find((item) => item.id === id) ?? null;
}

export function buildDashboard(data: GuestHouseStoreData): GuestHouseDashboard {
  const today = todayIso();
  const roomsById = new Map(data.rooms.map((room) => [room.id, room]));
  const onsiteRoomsList = data.rooms.filter(isOnsiteRoom);
  const kimpeseRooms = data.rooms.filter((room) => !isOnsiteRoom(room));

  const occupiedReservations = data.reservations.filter((item) => isActiveOn(item, today));
  const occupiedRoomIds = new Set(occupiedReservations.map((item) => item.roomId!).filter(Boolean));

  const occupiedOnsite = onsiteRoomsList.filter((room) => occupiedRoomIds.has(room.id)).length;
  const emptyOnsite = onsiteRoomsList.filter(
    (room) => room.status === 'available' && !occupiedRoomIds.has(room.id),
  );
  const now = new Date();
  const presenceSlot = guestStaySlotAt(now);
  const reservedOnsite = onsiteRoomsList.filter((room) => {
    if (occupiedRoomIds.has(room.id)) return false;
    return data.reservations.some((item) => {
      if (item.roomId !== room.id || stayHasEnded(item, today, presenceSlot)) return false;
      if (item.status === 'pending') return true;
      return item.status === 'confirmed' && !stayCoversMoment(item, today, presenceSlot);
    });
  });

  const kimpeseOccupied = kimpeseRooms.filter((room) => occupiedRoomIds.has(room.id)).length;
  const onsiteRooms = onsiteRoomsList.length;
  const occupancyRate = onsiteRooms > 0
    ? ratioToRate(occupiedOnsite, onsiteRooms)
    : 0;

  const endingSoon = data.reservations
    .filter((item) => item.status === 'confirmed' && item.endDate >= today)
    .map((item) => {
      const end = parseIsoDate(item.endDate);
      const now = parseIsoDate(today)!;
      const daysLeft = end ? Math.floor((end.getTime() - now.getTime()) / 86_400_000) : 999;
      const room = item.roomId ? roomsById.get(item.roomId) : undefined;
      return { item, daysLeft, room };
    })
    .filter(({ daysLeft }) => daysLeft >= 0 && daysLeft <= 7)
    .sort((a, b) => a.daysLeft - b.daysLeft)
    .map(({ item, daysLeft, room }) => ({
      id: item.id,
      numero: item.numero,
      personName: item.personName,
      endDate: item.endDate,
      daysLeft,
      roomNumber: room ? roomDisplayName(room) : '—',
      building: room?.building ?? '—',
      isKimpese: room ? !isOnsiteRoom(room) : false,
    }));

  const yearSet = new Set<number>([new Date().getFullYear()]);
  for (const item of data.reservations) {
    const y = Number(item.createdAt.slice(0, 4));
    if (Number.isFinite(y)) yearSet.add(y);
    const ys = Number(item.startDate.slice(0, 4));
    if (Number.isFinite(ys)) yearSet.add(ys);
  }
  const years = [...yearSet].sort((a, b) => b - a);
  const monthlyByYear: Record<number, GuestHouseMonthlyPoint[]> = {};
  for (const year of years) {
    monthlyByYear[year] = buildYearMonthly(data, year);
  }

  return {
    totalRooms: data.rooms.length,
    onsiteRooms,
    occupied: occupiedOnsite,
    empty: emptyOnsite.length,
    reserved: reservedOnsite.length,
    pendingReservations: data.reservations.filter((item) => item.status === 'pending').length,
    kimpeseHotels: kimpeseRooms.length,
    kimpeseOccupied,
    occupancyRate,
    endingSoon,
    years,
    monthlyByYear,
    occupiedReservations,
    emptyRooms: emptyOnsite,
    reservedRooms: reservedOnsite,
  };
}

export async function upsertGuestRoom(input: GuestRoomInput & { id?: string }): Promise<GuestRoom> {
  const category = normalizeCategory(input.category, str(input.building));
  const hotelName = str(input.hotelName);
  const building = category === 'kimpese' ? KIMPESE_BUILDING : (str(input.building) || 'Batiment #1');
  const roomNumber = str(input.roomNumber);
  const roomName = category === 'kimpese'
    ? (hotelName || str(input.roomName))
    : str(input.roomName);

  if (category === 'kimpese') {
    if (!hotelName && !roomName) throw new Error('Nom de l’hôtel requis pour Kimpese');
  } else {
    if (!roomNumber) throw new Error('N° chambre requis');
    if (!building) throw new Error('Bâtiment / lieu requis');
  }

  const data = await readStore();
  const now = new Date().toISOString();
  const displayHotel = hotelName || roomName;

  const duplicate = data.rooms.find((room) => {
    if (room.id === input.id) return false;
    if (category === 'kimpese') {
      return room.category === 'kimpese'
        && room.hotelName.toLowerCase() === displayHotel.toLowerCase();
    }
    return (
      room.category !== 'kimpese'
      && room.roomNumber.toLowerCase() === roomNumber.toLowerCase()
      && room.building.toLowerCase() === building.toLowerCase()
    );
  });
  if (duplicate) {
    throw new Error(
      category === 'kimpese'
        ? 'Cet hôtel Kimpese existe déjà'
        : 'Cette chambre existe déjà dans ce bâtiment',
    );
  }

  if (input.id) {
    const index = data.rooms.findIndex((room) => room.id === input.id);
    if (index < 0) throw new Error('Chambre introuvable');
    const prev = data.rooms[index];
    const updated: GuestRoom = {
      ...prev,
      roomNumber: category === 'kimpese'
        ? (roomNumber || prev.roomNumber || `K${index + 1}`)
        : roomNumber,
      roomName: category === 'kimpese' ? displayHotel : roomName,
      building,
      buildingKey: building,
      category,
      hotelName: category === 'kimpese' ? displayHotel : '',
      characteristics: str(input.characteristics),
      capacity: Number(input.capacity) > 0 ? Number(input.capacity) : prev.capacity || 1,
      floor: str(input.floor),
      amenities: Array.isArray(input.amenities)
        ? input.amenities.map((item) => str(item)).filter(Boolean)
        : prev.amenities,
      notes: str(input.notes),
      status: input.status === 'maintenance' || input.status === 'inactive'
        ? input.status
        : (prev.status || 'available'),
      updatedAt: now,
      templateLabel: '',
    };
    updated.templateLabel = buildTemplateLabel(updated);
    data.rooms[index] = updated;
    await writeStore(data);
    return updated;
  }

  const created: GuestRoom = {
    id: randomUUID(),
    roomNumber: category === 'kimpese'
      ? (roomNumber || `K${data.rooms.filter((r) => r.category === 'kimpese').length + 1}`)
      : roomNumber,
    roomName: category === 'kimpese' ? displayHotel : roomName,
    templateLabel: '',
    building,
    buildingKey: building,
    category,
    hotelName: category === 'kimpese' ? displayHotel : '',
    characteristics: str(input.characteristics),
    capacity: Number(input.capacity) > 0 ? Number(input.capacity) : 1,
    floor: str(input.floor),
    amenities: Array.isArray(input.amenities)
      ? input.amenities.map((item) => str(item)).filter(Boolean)
      : [],
    notes: str(input.notes),
    sortOrder: data.rooms.length + 1,
    status: input.status === 'maintenance' || input.status === 'inactive'
      ? input.status
      : 'available',
    createdAt: now,
    updatedAt: now,
  };
  created.templateLabel = buildTemplateLabel(created);
  data.rooms.push(created);
  await writeStore(data);
  return created;
}

export async function deleteGuestRoom(id: string): Promise<boolean> {
  const data = await readStore();
  const index = data.rooms.findIndex((room) => room.id === id);
  if (index < 0) return false;
  const active = data.reservations.some(
    (item) => item.roomId === id && (item.status === 'pending' || item.status === 'confirmed'),
  );
  if (active) throw new Error('Impossible de supprimer une chambre liée à une réservation active');
  data.rooms.splice(index, 1);
  await writeStore(data);
  return true;
}

function lodgingOccupies(item: GuestReservation): boolean {
  return item.status === 'confirmed' || item.status === 'pending' || item.status === 'completed';
}

async function resolveGuestLodging(
  data: GuestHouseStoreData,
  stay: {
    startDate: string;
    endDate: string;
    startSlot?: GuestStaySlot | null;
    endSlot?: GuestStaySlot | null;
  },
  roomId?: string,
  maisonNumero?: string,
  excludeId?: string,
): Promise<{ roomId?: string; maisonNumero?: string }> {
  const nextMaison = str(maisonNumero) || undefined;
  const nextRoomId = nextMaison ? undefined : (str(roomId) || undefined);
  if (!nextRoomId && !nextMaison) {
    throw new Error('Attribuez une chambre, un hôtel Kimpese ou une maison vide');
  }

  if (nextMaison) {
    const empty = await listEmptyMaisonsForGuestHouse(data, {
      startDate: stay.startDate,
      endDate: stay.endDate,
      startSlot: stay.startSlot,
      endSlot: stay.endSlot,
      excludeReservationId: excludeId,
    });
    const maison = empty.find(
      (m) => m.numero.trim().toLowerCase() === nextMaison.toLowerCase(),
    );
    if (!maison) {
      throw new Error(
        'Maison introuvable, déjà occupée (affectation permanente), ou pleine (max 5 personnes)',
      );
    }
    if (maison.guestLodgers >= GUEST_HOUSE_MAISON_CAPACITY) {
      throw new Error(`Maison pleine (max ${GUEST_HOUSE_MAISON_CAPACITY} personnes)`);
    }
    return { roomId: undefined, maisonNumero: nextMaison };
  }

  const roomExists = data.rooms.some((room) => room.id === nextRoomId);
  if (!roomExists) throw new Error('Chambre / hôtel introuvable');
  const conflict = data.reservations.some(
    (item) =>
      item.id !== excludeId
      && lodgingOccupies(item)
      && item.status !== 'completed'
      && item.roomId === nextRoomId
      && staysOverlap(item, stay),
  );
  if (conflict) throw new Error('Cette chambre / cet hôtel est déjà réservé(e) sur cette période');
  return { roomId: nextRoomId, maisonNumero: undefined };
}

function normalizeLodgingKey(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '');
}

export function resolveGuestLodgingFromLabel(
  data: GuestHouseStoreData,
  label: string,
): { roomId?: string; maisonNumero?: string } {
  const raw = str(label);
  if (!raw) throw new Error('Chambre requise');
  const maisonMatch = raw.match(/^maison\s+(.+)$/i);
  if (maisonMatch) {
    return { maisonNumero: maisonMatch[1].trim() };
  }
  const key = normalizeLodgingKey(raw);
  const room = data.rooms.find((item) => {
    const candidates = [
      roomDisplayName(item),
      item.roomNumber,
      item.roomName,
      item.hotelName,
      item.templateLabel,
      `${item.roomNumber} ${item.roomName}`,
    ];
    return candidates.some((candidate) => normalizeLodgingKey(candidate || '') === key);
  });
  if (room) return { roomId: room.id };
  throw new Error(`Chambre introuvable : ${raw}`);
}

export type GuestHouseDataImportInput = {
  line: number;
  numero?: string;
  personName: string;
  motif: string;
  departement?: string;
  matricule?: string;
  chambre: string;
  startDate: string;
  startSlot?: GuestStaySlot | '';
  endDate: string;
  endSlot?: GuestStaySlot | '';
  notes?: string;
};

export async function importGuestHouseDataRows(
  rows: GuestHouseDataImportInput[],
): Promise<{ created: number; updated: number; errors: string[] }> {
  const data = await readStore();
  let created = 0;
  let updated = 0;
  const errors: string[] = [];
  const today = localTodayIso();
  const slotNow = guestStaySlotAt();

  for (const row of rows) {
    try {
      const personName = str(row.personName);
      const motif = str(row.motif) || '—';
      const startDate = str(row.startDate);
      const endDate = str(row.endDate) || startDate;
      if (!personName) throw new Error('Nom requis');
      if (!parseIsoDate(startDate) || !parseIsoDate(endDate)) throw new Error('Dates invalides');
      const startSlot = row.startSlot ? normalizeGuestStaySlot(row.startSlot, 'matin') : 'matin';
      const endSlot = row.endSlot ? normalizeGuestStaySlot(row.endSlot, 'soir') : 'soir';
      if (!isStayOrderValid(startDate, startSlot, endDate, endSlot)) {
        throw new Error('La sortie doit être au même moment ou après l\'entrée');
      }
      const lodgingHint = resolveGuestLodgingFromLabel(data, row.chambre);
      const existing = str(row.numero)
        ? data.reservations.find((item) => item.numero.toLowerCase() === str(row.numero).toLowerCase())
        : undefined;
      const ended = stayHasEnded(
        { startDate, endDate, startSlot, endSlot },
        today,
        slotNow,
      );
      let lodging: { roomId?: string; maisonNumero?: string };
      if (ended) {
        if (lodgingHint.maisonNumero) {
          lodging = { maisonNumero: lodgingHint.maisonNumero };
        } else if (lodgingHint.roomId && data.rooms.some((room) => room.id === lodgingHint.roomId)) {
          lodging = { roomId: lodgingHint.roomId };
        } else {
          throw new Error('Chambre / hôtel introuvable');
        }
      } else {
        lodging = await resolveGuestLodging(
          data,
          { startDate, endDate, startSlot, endSlot },
          lodgingHint.roomId,
          lodgingHint.maisonNumero,
          existing?.id,
        );
      }
      const now = new Date().toISOString();
      if (existing) {
        const next: GuestReservation = {
          ...existing,
          personName,
          matricule: str(row.matricule) || undefined,
          isAgent: Boolean(str(row.matricule) || existing.isAgent),
          motif,
          departement: str(row.departement) || existing.departement,
          startDate,
          startSlot,
          endDate,
          endSlot,
          roomId: lodging.roomId,
          maisonNumero: lodging.maisonNumero,
          notes: str(row.notes) || undefined,
          status: existing.status === 'pending' ? 'confirmed' : existing.status,
          updatedAt: now,
        };
        const index = data.reservations.findIndex((item) => item.id === existing.id);
        data.reservations[index] = next;
        upsertStayPassage(data, next, now);
        updated += 1;
      } else {
        const reservation: GuestReservation = {
          id: randomUUID(),
          numero: str(row.numero) || nextNumero(data.nextReservationSeq),
          createdAt: now,
          personName,
          matricule: str(row.matricule) || undefined,
          isAgent: Boolean(str(row.matricule)),
          motif,
          departement: str(row.departement) || undefined,
          startDate,
          startSlot,
          endDate,
          endSlot,
          roomId: lodging.roomId,
          maisonNumero: lodging.maisonNumero,
          status: 'confirmed',
          notes: str(row.notes) || undefined,
          source: 'data-import',
          updatedAt: now,
        };
        if (!str(row.numero)) data.nextReservationSeq += 1;
        data.reservations.unshift(reservation);
        upsertStayPassage(data, reservation, now);
        created += 1;
      }
    } catch (err) {
      errors.push(`Ligne ${row.line} : ${err instanceof Error ? err.message : 'Import impossible'}`);
    }
  }

  if (created || updated) await writeStore(data);
  return { created, updated, errors };
}

function upsertStayPassage(
  data: GuestHouseStoreData,
  reservation: GuestReservation,
  now: string,
): void {
  if (!reservation.roomId && !reservation.maisonNumero) return;
  const existingPassage = data.passages.find((p) => p.reservationId === reservation.id);
  if (!existingPassage) {
    data.passages.unshift({
      id: randomUUID(),
      roomId: reservation.roomId || '',
      maisonNumero: reservation.maisonNumero,
      reservationId: reservation.id,
      numero: reservation.numero,
      personName: reservation.personName,
      matricule: reservation.matricule,
      motif: reservation.motif,
      startDate: reservation.startDate,
      startSlot: reservation.startSlot,
      endDate: reservation.endDate,
      endSlot: reservation.endSlot,
      checkedInAt: now,
    });
    return;
  }
  existingPassage.roomId = reservation.roomId || '';
  existingPassage.maisonNumero = reservation.maisonNumero;
  existingPassage.personName = reservation.personName;
  existingPassage.matricule = reservation.matricule;
  existingPassage.motif = reservation.motif;
  existingPassage.startDate = reservation.startDate;
  existingPassage.startSlot = reservation.startSlot;
  existingPassage.endDate = reservation.endDate;
  existingPassage.endSlot = reservation.endSlot;
}

export async function createGuestReservation(input: GuestReservationInput): Promise<GuestReservation> {
  const personName = str(input.personName);
  const motif = str(input.motif);
  const startDate = str(input.startDate);
  const endDate = str(input.endDate);
  if (!personName) throw new Error('Personne requise');
  if (!motif) throw new Error('Motif requis');
  const startSlot = input.startSlot ? normalizeGuestStaySlot(input.startSlot, 'midi') : 'midi';
  const endSlot = input.endSlot ? normalizeGuestStaySlot(input.endSlot, 'matin') : 'matin';
  if (!parseIsoDate(startDate) || !parseIsoDate(endDate)) throw new Error('Dates invalides');
  if (!isStayOrderValid(startDate, startSlot, endDate, endSlot)) {
    throw new Error('La sortie doit être au même moment ou après l\'entrée (matin, midi, soir).');
  }

  const data = await readStore();
  const lodging = await resolveGuestLodging(
    data,
    { startDate, endDate, startSlot, endSlot },
    input.roomId,
    input.maisonNumero,
  );
  const now = new Date().toISOString();
  const reservation: GuestReservation = {
    id: randomUUID(),
    numero: nextNumero(data.nextReservationSeq),
    createdAt: now,
    personName,
    matricule: str(input.matricule) || undefined,
    isAgent: Boolean(input.isAgent || str(input.matricule)),
    motif,
    departement: str(input.departement) || str(input.company) || undefined,
    startDate,
    startSlot,
    endDate,
    endSlot,
    roomId: lodging.roomId,
    maisonNumero: lodging.maisonNumero,
    status: 'confirmed',
    notes: str(input.notes) || undefined,
    company: str(input.company) || undefined,
    mission: str(input.mission) || undefined,
    phone: str(input.phone) || undefined,
    email: str(input.email) || undefined,
    nationality: str(input.nationality) || undefined,
    idDoc: str(input.idDoc) || undefined,
    billing: str(input.billing) || undefined,
    updatedAt: now,
  };
  data.nextReservationSeq += 1;
  data.reservations.unshift(reservation);
  upsertStayPassage(data, reservation, now);
  await writeStore(data);
  return reservation;
}

/** Met à jour les informations d'une réservation (personne, motif, dates, contacts…). */
export async function updateGuestReservation(
  id: string,
  input: GuestReservationInput,
): Promise<GuestReservation> {
  const personName = str(input.personName);
  const motif = str(input.motif);
  const startDate = str(input.startDate);
  const endDate = str(input.endDate);
  if (!personName) throw new Error('Personne requise');
  if (!motif) throw new Error('Motif requis');
  const startSlot = input.startSlot ? normalizeGuestStaySlot(input.startSlot, 'matin') : (undefined);
  const endSlot = input.endSlot ? normalizeGuestStaySlot(input.endSlot, 'soir') : (undefined);
  const orderStart = startSlot ?? 'matin';
  const orderEnd = endSlot ?? 'soir';
  if (!parseIsoDate(startDate) || !parseIsoDate(endDate)) throw new Error('Dates invalides');
  if (!isStayOrderValid(startDate, orderStart, endDate, orderEnd)) {
    throw new Error('La sortie doit être au même moment ou après l\'entrée (matin, midi, soir).');
  }

  const data = await readStore();
  const index = data.reservations.findIndex((item) => item.id === id);
  if (index < 0) throw new Error('Réservation introuvable');
  const current = data.reservations[index];

  const nextStartSlot = startSlot ?? current.startSlot;
  const nextEndSlot = endSlot ?? current.endSlot;
  const lodgingProvided = input.roomId !== undefined || input.maisonNumero !== undefined;
  const lodging = lodgingProvided || current.roomId || current.maisonNumero
    ? await resolveGuestLodging(
        data,
        { startDate, endDate, startSlot: orderStart, endSlot: orderEnd },
        lodgingProvided ? input.roomId : current.roomId,
        lodgingProvided ? input.maisonNumero : current.maisonNumero,
        id,
      )
    : { roomId: current.roomId, maisonNumero: current.maisonNumero };

  const now = new Date().toISOString();
  const updated: GuestReservation = {
    ...current,
    personName,
    matricule: str(input.matricule) || undefined,
    isAgent: Boolean(input.isAgent || str(input.matricule)),
    motif,
    departement: str(input.departement) || str(input.company) || current.departement,
    startDate,
    startSlot: nextStartSlot,
    endDate,
    endSlot: nextEndSlot,
    roomId: lodging.roomId,
    maisonNumero: lodging.maisonNumero,
    status: current.status === 'pending' ? 'confirmed' : current.status,
    notes: str(input.notes) || undefined,
    company: str(input.company) || undefined,
    mission: str(input.mission) || undefined,
    phone: str(input.phone) || undefined,
    email: str(input.email) || undefined,
    updatedAt: now,
  };
  data.reservations[index] = updated;
  upsertStayPassage(data, updated, now);

  await writeStore(data);
  return updated;
}

/** Retire chambre / maison de la proposition sans changer le statut (pending reste pending). */
export async function clearGuestReservationLodging(id: string): Promise<GuestReservation> {
  const data = await readStore();
  const index = data.reservations.findIndex((item) => item.id === id);
  if (index < 0) throw new Error('Réservation introuvable');
  const current = data.reservations[index];
  if (current.status !== 'pending') {
    throw new Error('Seules les propositions en attente peuvent être retirées de l’affichage');
  }
  const now = new Date().toISOString();
  const updated: GuestReservation = {
    ...current,
    roomId: undefined,
    maisonNumero: undefined,
    updatedAt: now,
  };
  data.reservations[index] = updated;
  await writeStore(data);
  return updated;
}

export async function updateGuestReservationStatus(
  id: string,
  status: GuestReservationStatus,
  roomId?: string,
  maisonNumero?: string,
): Promise<GuestReservation> {
  const data = await readStore();
  const index = data.reservations.findIndex((item) => item.id === id);
  if (index < 0) throw new Error('Réservation introuvable');
  const current = data.reservations[index];

  let nextRoomId = roomId !== undefined ? str(roomId) || undefined : current.roomId;
  let nextMaison = maisonNumero !== undefined
    ? str(maisonNumero) || undefined
    : current.maisonNumero;

  // roomId and maisonNumero are mutually exclusive when confirming.
  if (status === 'confirmed') {
    if (maisonNumero !== undefined && str(maisonNumero)) {
      nextMaison = str(maisonNumero);
      nextRoomId = undefined;
    } else if (roomId !== undefined && str(roomId)) {
      nextRoomId = str(roomId);
      nextMaison = undefined;
    }

    if (!nextRoomId && !nextMaison) {
      throw new Error('Attribuez une chambre, un hôtel Kimpese ou une maison vide pour confirmer');
    }

    if (nextMaison) {
      const empty = await listEmptyMaisonsForGuestHouse(data, {
        startDate: current.startDate,
        endDate: current.endDate,
        startSlot: current.startSlot,
        endSlot: current.endSlot,
        excludeReservationId: id,
      });
      const maison = empty.find(
        (m) => m.numero.trim().toLowerCase() === nextMaison!.toLowerCase(),
      );
      if (!maison) {
        throw new Error(
          'Maison introuvable, déjà occupée (affectation permanente), ou pleine (max 5 personnes)',
        );
      }
      if (maison.guestLodgers >= GUEST_HOUSE_MAISON_CAPACITY) {
        throw new Error(`Maison pleine (max ${GUEST_HOUSE_MAISON_CAPACITY} personnes)`);
      }
    } else if (nextRoomId) {
      const roomExists = data.rooms.some((room) => room.id === nextRoomId);
      if (!roomExists) throw new Error('Chambre / hôtel introuvable');
      const conflict = data.reservations.some(
        (item) =>
          item.id !== id
          && item.status === 'confirmed'
          && item.roomId === nextRoomId
          && staysOverlap(item, current),
      );
      if (conflict) throw new Error('Cette chambre / cet hôtel est déjà réservé(e) sur cette période');
    }
  }

  const now = new Date().toISOString();
  const updated: GuestReservation = {
    ...current,
    status,
    roomId: nextRoomId,
    maisonNumero: nextMaison,
    updatedAt: now,
  };
  data.reservations[index] = updated;

  if (status === 'confirmed' && (nextRoomId || nextMaison)) {
    const existingPassage = data.passages.find((p) => p.reservationId === id);
    if (!existingPassage) {
      const passage: GuestRoomPassage = {
        id: randomUUID(),
        roomId: nextRoomId || '',
        maisonNumero: nextMaison,
        reservationId: id,
        numero: updated.numero,
        personName: updated.personName,
        matricule: updated.matricule,
        motif: updated.motif,
        startDate: updated.startDate,
        startSlot: updated.startSlot,
        endDate: updated.endDate,
        endSlot: updated.endSlot,
        checkedInAt: now,
      };
      data.passages.unshift(passage);
    } else {
      existingPassage.roomId = nextRoomId || '';
      existingPassage.maisonNumero = nextMaison;
      existingPassage.startDate = updated.startDate;
      existingPassage.endDate = updated.endDate;
    }
  }

  if (status === 'completed' || status === 'cancelled' || status === 'rejected') {
    const passage = data.passages.find((p) => p.reservationId === id && !p.checkedOutAt);
    if (passage) passage.checkedOutAt = now;
  }

  await writeStore(data);
  return updated;
}

export async function deleteGuestReservation(id: string): Promise<boolean> {
  const data = await readStore();
  const index = data.reservations.findIndex((item) => item.id === id);
  if (index < 0) return false;
  data.reservations.splice(index, 1);
  await writeStore(data);
  return true;
}

/** Restore / upsert a room snapshot (audit undo). */
export async function restoreGuestRoom(room: GuestRoom): Promise<GuestRoom> {
  const data = await readStore();
  const restored: GuestRoom = {
    ...room,
    id: str(room.id),
    updatedAt: new Date().toISOString(),
  };
  if (!restored.id) throw new Error('ID chambre manquant');
  const index = data.rooms.findIndex((item) => item.id === restored.id);
  if (index >= 0) data.rooms[index] = { ...data.rooms[index], ...restored };
  else data.rooms.push(restored);
  await writeStore(data);
  return restored;
}

/** Restore / upsert a reservation snapshot (audit undo). */
export async function restoreGuestReservation(reservation: GuestReservation): Promise<GuestReservation> {
  const data = await readStore();
  const restored: GuestReservation = {
    ...reservation,
    id: str(reservation.id),
    updatedAt: new Date().toISOString(),
  };
  if (!restored.id) throw new Error('ID réservation manquant');
  const index = data.reservations.findIndex((item) => item.id === restored.id);
  if (index >= 0) data.reservations[index] = { ...data.reservations[index], ...restored };
  else data.reservations.unshift(restored);
  await writeStore(data);
  return restored;
}

export function remainingDays(endDate: string, from = todayIso()): number {
  const end = parseIsoDate(endDate);
  const start = parseIsoDate(from);
  if (!end || !start) return 0;
  return Math.floor((end.getTime() - start.getTime()) / 86_400_000);
}

export function reservationNightCount(startDate: string, endDate: string): number {
  return Math.max(0, daysBetweenInclusive(startDate, endDate) - 1) || daysBetweenInclusive(startDate, endDate);
}

export { isOnsiteRoom, roomDisplayName };

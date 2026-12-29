import 'server-only';

import { randomUUID } from 'crypto';
import fs from 'fs';
import fsPromises from 'fs/promises';
import path from 'path';
import {
  DURABLE_VILLAGE_EQUIPEMENTS_KEY,
  hydrateDurableFile,
  persistDurableFile,
  rememberDurableMergeBase,
} from './durable-fs';
import { canPersistProjectFiles, getWritableDataRoot } from './runtime-mode';
import {
  DEFAULT_VILLAGE_EQUIPMENT_TYPES,
  emptyVillageEquipmentStore,
  type VillageEquipmentStatus,
  type VillageEquipmentStoreData,
  type VillageEquipmentType,
  type VillageMaisonEquipment,
} from './village-equipment-types';

function resolveStorePath(relativePath: string): string {
  if (canPersistProjectFiles()) {
    return path.join(process.cwd(), relativePath);
  }
  const writable = path.join(getWritableDataRoot(), relativePath.replace(/^data[\\/]/, ''));
  const bundled = path.join(process.cwd(), relativePath);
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

function storePath(): string {
  return resolveStorePath(path.join('data', 'village', 'equipements.json'));
}

function str(value: unknown): string {
  return String(value ?? '').trim();
}

function normalizeStatus(value: unknown): VillageEquipmentStatus {
  const raw = str(value).toLowerCase();
  if (raw === 'panne' || raw === 'absent' || raw === 'ok') return raw;
  return 'ok';
}

function normalizeType(raw: Partial<VillageEquipmentType> | null | undefined): VillageEquipmentType | null {
  const name = str(raw?.name);
  if (!name) return null;
  const id = str(raw?.id) || name.toLowerCase().replace(/[^a-z0-9]+/g, '-');
  return {
    id,
    name,
    required: raw?.required !== false,
  };
}

function normalizeItem(raw: Partial<VillageMaisonEquipment> | null | undefined): VillageMaisonEquipment | null {
  const maisonNumero = str(raw?.maisonNumero);
  const typeId = str(raw?.typeId);
  if (!maisonNumero || !typeId) return null;
  return {
    id: str(raw?.id) || randomUUID(),
    maisonNumero,
    typeId,
    marque: str(raw?.marque),
    modele: str(raw?.modele),
    numeroSerie: str(raw?.numeroSerie),
    dateInstallation: str(raw?.dateInstallation),
    etat: normalizeStatus(raw?.etat),
    notes: str(raw?.notes),
    updatedAt: str(raw?.updatedAt) || new Date().toISOString(),
  };
}

function normalizeStore(raw: Partial<VillageEquipmentStoreData> | null | undefined): VillageEquipmentStoreData {
  const types = (Array.isArray(raw?.types) ? raw!.types : [])
    .map((item) => normalizeType(item))
    .filter((item): item is VillageEquipmentType => Boolean(item));
  const seeded = types.length
    ? types
    : DEFAULT_VILLAGE_EQUIPMENT_TYPES.map((item) => ({ ...item }));
  const items = (Array.isArray(raw?.items) ? raw!.items : [])
    .map((item) => normalizeItem(item))
    .filter((item): item is VillageMaisonEquipment => Boolean(item));
  return { types: seeded, items };
}

async function readStore(): Promise<VillageEquipmentStoreData> {
  const filePath = storePath();
  await hydrateDurableFile(DURABLE_VILLAGE_EQUIPEMENTS_KEY, filePath);
  try {
    const raw = await fsPromises.readFile(filePath, 'utf8');
    return normalizeStore(JSON.parse(raw) as Partial<VillageEquipmentStoreData>);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException)?.code;
    if (code === 'ENOENT') return emptyVillageEquipmentStore();
    throw err;
  }
}

async function writeStore(data: VillageEquipmentStoreData): Promise<VillageEquipmentStoreData> {
  const filePath = storePath();
  await fsPromises.mkdir(path.dirname(filePath), { recursive: true });
  await hydrateDurableFile(DURABLE_VILLAGE_EQUIPEMENTS_KEY, filePath);
  try {
    const previous = await fsPromises.readFile(filePath);
    rememberDurableMergeBase(DURABLE_VILLAGE_EQUIPEMENTS_KEY, previous);
  } catch {
    // nouveau fichier
  }
  const saved = normalizeStore(data);
  await fsPromises.writeFile(filePath, JSON.stringify(saved, null, 2), 'utf8');
  await persistDurableFile(DURABLE_VILLAGE_EQUIPEMENTS_KEY, filePath);
  return saved;
}

export async function readVillageEquipment(): Promise<VillageEquipmentStoreData> {
  return readStore();
}

export async function upsertVillageEquipmentType(input: {
  id?: string;
  name: string;
  required?: boolean;
}): Promise<VillageEquipmentStoreData> {
  const store = await readStore();
  const name = str(input.name);
  if (!name) throw new Error('Nom de l’équipement requis');
  const id = str(input.id) || randomUUID();
  const next: VillageEquipmentType = {
    id,
    name,
    required: input.required !== false,
  };
  const index = store.types.findIndex((item) => item.id === id);
  if (index >= 0) store.types[index] = next;
  else store.types.push(next);
  return writeStore(store);
}

export async function deleteVillageEquipmentType(id: string): Promise<VillageEquipmentStoreData> {
  const store = await readStore();
  const key = str(id);
  if (!key) throw new Error('Équipement introuvable');
  if (store.items.some((item) => item.typeId === key)) {
    throw new Error('Retirez d’abord cet équipement des maisons');
  }
  store.types = store.types.filter((item) => item.id !== key);
  if (!store.types.length) throw new Error('Conservez au moins un type d’équipement');
  return writeStore(store);
}

export async function upsertVillageMaisonEquipment(input: {
  id?: string;
  maisonNumero: string;
  typeId: string;
  marque?: string;
  modele?: string;
  numeroSerie?: string;
  dateInstallation?: string;
  etat?: VillageEquipmentStatus;
  notes?: string;
}): Promise<VillageEquipmentStoreData> {
  const store = await readStore();
  const maisonNumero = str(input.maisonNumero);
  const typeId = str(input.typeId);
  if (!maisonNumero) throw new Error('Maison requise');
  if (!store.types.some((item) => item.id === typeId)) throw new Error('Type d’équipement introuvable');
  const saved: VillageMaisonEquipment = {
    id: str(input.id) || randomUUID(),
    maisonNumero,
    typeId,
    marque: str(input.marque),
    modele: str(input.modele),
    numeroSerie: str(input.numeroSerie),
    dateInstallation: str(input.dateInstallation),
    etat: normalizeStatus(input.etat),
    notes: str(input.notes),
    updatedAt: new Date().toISOString(),
  };
  const index = store.items.findIndex((item) => item.id === saved.id);
  if (index >= 0) store.items[index] = saved;
  else store.items.push(saved);
  return writeStore(store);
}

export async function deleteVillageMaisonEquipment(id: string): Promise<VillageEquipmentStoreData> {
  const store = await readStore();
  const key = str(id);
  store.items = store.items.filter((item) => item.id !== key);
  return writeStore(store);
}

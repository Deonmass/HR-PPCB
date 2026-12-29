export type VillageEquipmentStatus = 'ok' | 'panne' | 'absent';

export interface VillageEquipmentType {
  id: string;
  name: string;
  required: boolean;
}

export interface VillageMaisonEquipment {
  id: string;
  maisonNumero: string;
  typeId: string;
  marque: string;
  modele: string;
  numeroSerie: string;
  dateInstallation: string;
  etat: VillageEquipmentStatus;
  notes: string;
  updatedAt: string;
}

export interface VillageEquipmentStoreData {
  types: VillageEquipmentType[];
  items: VillageMaisonEquipment[];
}

export const DEFAULT_VILLAGE_EQUIPMENT_TYPES: VillageEquipmentType[] = [
  { id: 'ac', name: 'Climatisation AC', required: true },
  { id: 'rechaud', name: 'Réchaud', required: true },
  { id: 'chauffe-eau', name: 'Chauffe-eau', required: true },
];

export const VILLAGE_EQUIPMENT_STATUS_LABELS: Record<VillageEquipmentStatus, string> = {
  ok: 'Bon',
  panne: 'En panne',
  absent: 'Absent',
};

export function emptyVillageEquipmentStore(): VillageEquipmentStoreData {
  return {
    types: DEFAULT_VILLAGE_EQUIPMENT_TYPES.map((item) => ({ ...item })),
    items: [],
  };
}

export function isEquipmentPresent(item: VillageMaisonEquipment): boolean {
  return item.etat !== 'absent';
}

export function maisonEquipmentCompleteness(
  maisonNumero: string,
  types: VillageEquipmentType[],
  items: VillageMaisonEquipment[],
): { complete: boolean; present: number; required: number; missing: string[] } {
  const required = types.filter((type) => type.required);
  const key = maisonNumero.trim().toLowerCase();
  const houseItems = items.filter((item) => item.maisonNumero.trim().toLowerCase() === key);
  const missing = required
    .filter((type) => !houseItems.some((item) => item.typeId === type.id && isEquipmentPresent(item)))
    .map((type) => type.name);
  return {
    complete: required.length > 0 && missing.length === 0,
    present: required.length - missing.length,
    required: required.length,
    missing,
  };
}

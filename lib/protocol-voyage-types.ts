export type ProtocolVoyageScope = 'national' | 'international' | 'interregional';

const CITY_ALIASES: Record<string, string> = {
  zamba: 'zamba',
  zamaba: 'zamba',
  kinshasa: 'kinshasa',
  kinhasa: 'kinshasa',
  kishasa: 'kinshasa',
  lubumbashi: 'lubumbashi',
  lubumabshi: 'lubumbashi',
  lubumbash: 'lubumbashi',
  lumbubashi: 'lubumbashi',
  lubudi: 'lubudi',
  lubdi: 'lubudi',
  likasi: 'likasi',
  kolwozi: 'kolwezi',
  kolwezi: 'kolwezi',
  colwezi: 'kolwezi',
};

const INTERREGIONAL_PATTERNS: string[][] = [
  ['zamba', 'kinshasa', 'zamba'],
  ['lubumbashi', 'likasi', 'lubudi'],
  ['lubumbashi', 'kolwezi', 'lubumbashi'],
  ['lubudi', 'kolwezi'],
  ['lubudi', 'lubumbashi', 'lubudi'],
  ['lubudi', 'likasi'],
];

const CITY_DISPLAY: Record<string, string> = {
  zamba: 'Zamba',
  kinshasa: 'Kinshasa',
  lubumbashi: 'Lubumbashi',
  lubudi: 'Lubudi',
  likasi: 'Likasi',
  kolwezi: 'Kolwezi',
};

function itineraryCityToken(value: string): string {
  const token = value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
  return CITY_ALIASES[token] ?? token;
}

function itineraryContainsPattern(tokens: string[], pattern: string[]): boolean {
  if (tokens.length < pattern.length) return false;
  for (let start = 0; start <= tokens.length - pattern.length; start += 1) {
    if (pattern.every((city, offset) => tokens[start + offset] === city)) return true;
  }
  return false;
}

/** Remplace Kolwozi, Kishasa, Lubumabshi, etc. par l’appellation officielle. */
export function canonicalizeProtocolDestination(destination: string): string {
  return destination.replace(/[A-Za-zÀ-ÿ]+/g, (word) => {
    const canonical = itineraryCityToken(word);
    return CITY_DISPLAY[canonical] ?? word;
  });
}

/** Itinéraires interrégionaux (Katanga / Zamba–Kinshasa). */
export function isInterregionalItinerary(destination: string): boolean {
  const tokens = destination
    .split(/[^A-Za-z0-9]+/)
    .map(itineraryCityToken)
    .filter(Boolean);
  return INTERREGIONAL_PATTERNS.some((pattern) => itineraryContainsPattern(tokens, pattern));
}

export function isZambaKinshasaZambaItinerary(destination: string): boolean {
  return isInterregionalItinerary(destination);
}

export function parseProtocolVoyageScope(value: unknown, destination = ''): ProtocolVoyageScope {
  if (isInterregionalItinerary(destination)) return 'interregional';
  const raw = String(value ?? '')
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
  if (raw.includes('interregion') || raw.includes('inter-region')) return 'interregional';
  if (raw === 'international' || raw.includes('internat')) return 'international';
  return 'national';
}

export const PROTOCOL_VOYAGE_SCOPE_OPTIONS: Array<{ id: ProtocolVoyageScope; label: string }> = [
  { id: 'national', label: 'National' },
  { id: 'international', label: 'International' },
  { id: 'interregional', label: 'Interrégional' },
];

export function protocolVoyageScopeLabel(scope: ProtocolVoyageScope | undefined): string {
  return PROTOCOL_VOYAGE_SCOPE_OPTIONS.find((item) => item.id === scope)?.label
    ?? PROTOCOL_VOYAGE_SCOPE_OPTIONS[0].label;
}

export function voyageCountsTowardFrequency(
  scope: ProtocolVoyageScope | undefined,
  destination = '',
): boolean {
  return parseProtocolVoyageScope(scope, destination) !== 'interregional';
}

export interface ProtocolVoyageCout {
  id: string;
  numero: string;
  date: string;
  voyageur: string;
  voyageurMatricule: string;
  departement: string;
  centreCout: string;
  destination: string;
  /** Voyage national, international, ou interrégional (ex. Zamba–Kinshasa–Zamba). */
  voyageScope?: ProtocolVoyageScope;
  ticketAvion: number;
  visaVolant: number;
  lettreLegaliser: number;
  goPass: number;
  transfert: number;
  hotelNuit: number;
  nbreNuits: number;
  coutHotel: number;
  categorieHotel: string;
  appartement: number;
  autresCharges: number;
  coutTotal: number;
  createdAt: string;
  updatedAt: string;
}

export type ProtocolVoyageCoutInput = Partial<ProtocolVoyageCout>;

export interface ProtocolVoyagesStore {
  voyages: ProtocolVoyageCout[];
  nextSeq: number;
}

export const PROTOCOL_VOYAGE_COST_NATURES = [
  { id: 'ticketAvion', label: 'Billets avion' },
  { id: 'coutHotel', label: 'Hôtel' },
  { id: 'goPass', label: 'Go Pass' },
  { id: 'visaVolant', label: 'Visa volant' },
  { id: 'lettreLegaliser', label: 'Lettre à légaliser' },
  { id: 'transfert', label: 'Transferts' },
  { id: 'appartement', label: 'Appartement' },
  { id: 'autresCharges', label: 'Autres charges' },
] as const;

export type ProtocolVoyageCostNature = (typeof PROTOCOL_VOYAGE_COST_NATURES)[number]['id'];

export function roundMoney(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

export function computeCoutHotel(hotelNuit: number, nbreNuits: number): number {
  return roundMoney(Math.max(0, hotelNuit) * Math.max(0, nbreNuits));
}

export function computeCoutTotal(input: Pick<
  ProtocolVoyageCout,
  'ticketAvion' | 'visaVolant' | 'lettreLegaliser' | 'goPass' | 'transfert' | 'coutHotel' | 'appartement' | 'autresCharges'
>): number {
  return roundMoney(
    input.ticketAvion
    + input.visaVolant
    + input.lettreLegaliser
    + input.goPass
    + input.transfert
    + input.coutHotel
    + input.appartement
    + input.autresCharges,
  );
}

export const PROTOCOL_VOYAGE_UNASSIGNED = 'Non renseigné';

function normalizePersonName(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .replace(/^(mr|mme|mlle|ms|mrs|dr|m)\s+/, '');
}

function lookupPersonValue(
  item: Pick<ProtocolVoyageCout, 'voyageur' | 'voyageurMatricule'>,
  byMatricule: Map<string, string>,
  byName: Map<string, string>,
): string {
  const matricule = item.voyageurMatricule.trim();
  if (matricule && byMatricule.has(matricule)) return byMatricule.get(matricule) ?? '';
  const name = normalizePersonName(item.voyageur);
  if (name && byName.has(name)) return byName.get(name) ?? '';
  return '';
}

export function buildProtocolVoyageOrgLookup(
  people: { matricule?: string; nom?: string; departement?: string; centreCout?: string }[],
  org?: {
    departments?: Array<{ id: string; name: string }>;
    costCenters?: Array<{ code?: string; name?: string; departmentId?: string }>;
  },
): {
  departementOf: (item: ProtocolVoyageCout) => string;
  centreCoutOf: (item: ProtocolVoyageCout) => string;
} {
  const officialDepts = (org?.departments ?? [])
    .map((item) => item.name.trim())
    .filter(Boolean);
  const deptByKey = new Map(officialDepts.map((name) => [name.toLowerCase(), name]));
  const canonicalizeDept = (value: string): string => {
    const trimmed = value.trim();
    if (!trimmed) return '';
    return deptByKey.get(trimmed.toLowerCase()) || trimmed;
  };

  const deptByCostCenter = new Map<string, string>();
  const deptById = new Map(
    (org?.departments ?? []).map((item) => [item.id, canonicalizeDept(item.name)]),
  );
  for (const center of org?.costCenters ?? []) {
    const department = deptById.get(center.departmentId ?? '') ?? '';
    if (!department) continue;
    const code = center.code?.trim().toLowerCase() ?? '';
    const name = center.name?.trim().toLowerCase() ?? '';
    if (code) deptByCostCenter.set(code, department);
    if (name) deptByCostCenter.set(name, department);
  }

  const deptByMatricule = new Map<string, string>();
  const deptByName = new Map<string, string>();
  const ccByMatricule = new Map<string, string>();
  const ccByName = new Map<string, string>();
  for (const person of people) {
    const matricule = person.matricule?.trim() ?? '';
    const name = normalizePersonName(person.nom ?? '');
    const department = canonicalizeDept(person.departement ?? '');
    const centreCout = person.centreCout?.trim() ?? '';
    if (department) {
      if (matricule && !deptByMatricule.has(matricule)) deptByMatricule.set(matricule, department);
      if (name && !deptByName.has(name)) deptByName.set(name, department);
    }
    if (centreCout) {
      if (matricule && !ccByMatricule.has(matricule)) ccByMatricule.set(matricule, centreCout);
      if (name && !ccByName.has(name)) ccByName.set(name, centreCout);
    }
  }

  const departmentFromCostCenter = (value: string): string => {
    const key = value.trim().toLowerCase();
    if (!key) return '';
    const direct = deptByCostCenter.get(key);
    if (direct) return direct;
    const code = key.split(/\s+[—–-]\s+/)[0]?.trim() ?? '';
    return code ? (deptByCostCenter.get(code) ?? '') : '';
  };

  return {
    departementOf: (item) => {
      const stored = canonicalizeDept(item.departement ?? '');
      if (stored) return stored;
      const fromPerson = canonicalizeDept(lookupPersonValue(item, deptByMatricule, deptByName));
      if (fromPerson) return fromPerson;
      const centreCout = item.centreCout?.trim() || lookupPersonValue(item, ccByMatricule, ccByName);
      return departmentFromCostCenter(centreCout);
    },
    centreCoutOf: (item) => item.centreCout?.trim() || lookupPersonValue(item, ccByMatricule, ccByName),
  };
}

export function groupProtocolVoyageCosts(
  items: Array<{ label: string; value: number }>,
): Array<{ label: string; value: number }> {
  const map = new Map<string, number>();
  for (const item of items) {
    const label = item.label.trim() || PROTOCOL_VOYAGE_UNASSIGNED;
    map.set(label, (map.get(label) ?? 0) + item.value);
  }
  return [...map.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'fr', { sensitivity: 'base' }))
    .map(([label, value]) => ({ label, value: roundMoney(value) }));
}

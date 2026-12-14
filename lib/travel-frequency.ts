/** Quota billets expats : période d’une année civile jusqu’au 31 mars de l’année suivante. */

export type TravelFrequencyKind = 'agent' | 'dependant';

export interface TravelFrequencyRow {
  id: string;
  year: number;
  matricule: string;
  nom: string;
  costCenter: string;
  destination: string;
  totalBillets: number;
  kind: TravelFrequencyKind;
  parentId?: string;
  dependantId?: number;
}

export interface TravelFrequencyTrip {
  id: string;
  date: string;
  voyageur: string;
  matricule?: string;
  destination: string;
  departement?: string;
  centreCout?: string;
  ticketAvion?: number;
  coutHotel?: number;
  appartement?: number;
  coutTotal?: number;
}

export interface TravelFrequencyComputedRow extends TravelFrequencyRow {
  utilise: number;
  soldes: number;
  formuleUtilise: string;
  formuleSoldes: string;
  trips: TravelFrequencyTrip[];
}

export interface TravelFrequencyYearData {
  year: number;
  years: number[];
  period: { start: string; end: string; label: string };
  rows: TravelFrequencyComputedRow[];
}

export interface TravelHistoryMatchInput {
  id?: string;
  date: string;
  employee: string;
  matricule?: string;
  destinationPlace?: string;
  isInternationalTravel?: boolean;
  departement?: string;
  centreCout?: string;
  ticketAvion?: number;
  coutHotel?: number;
  appartement?: number;
  coutTotal?: number;
}

export function travelFrequencyPeriod(year: number): { start: string; end: string; label: string } {
  const start = `${year}-01-01`;
  const end = `${year + 1}-03-31`;
  return {
    start,
    end,
    label: `janv. ${year} → mars ${year + 1}`,
  };
}

export function totalBilletsHeader(_year?: number): string {
  return 'Total billet';
}

export function normalizeTravelPersonKey(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ');
}

export function extractMatriculeFromEmployeeLine(employee: string): string {
  const match = employee.match(/\((\d+|DEP-[^)]+)\)\s*$/i);
  return match?.[1]?.trim() ?? '';
}

export function splitFrequencyLabels(value: string): string[] {
  return value.split(/[,;/|]+/).map((part) => part.trim()).filter(Boolean);
}

export function joinFrequencyLabels(...values: string[]): string {
  const seen = new Set<string>();
  const labels: string[] = [];
  for (const value of values) {
    for (const part of splitFrequencyLabels(value)) {
      const key = normalizeTravelPersonKey(part);
      if (!key || seen.has(key)) continue;
      seen.add(key);
      labels.push(part);
    }
  }
  return labels.join(', ');
}

function preferredPersonName(left: string, right: string): string {
  const a = left.trim();
  const b = right.trim();
  if (!a) return b;
  if (!b) return a;
  const tokensA = a.split(/\s+/).length;
  const tokensB = b.split(/\s+/).length;
  if (tokensB !== tokensA) return tokensB > tokensA ? b : a;
  return b.length > a.length ? b : a;
}

export function frequencyPersonMergeKey(row: Pick<TravelFrequencyRow, 'year' | 'kind' | 'matricule' | 'nom' | 'parentId' | 'dependantId'>): string {
  const kind = row.kind === 'dependant' ? 'dependant' : 'agent';
  const year = Number(row.year) || 0;
  if (kind === 'agent') {
    const matricule = row.matricule.trim().toLowerCase();
    if (matricule) return `${year}|agent|m:${matricule}`;
    return `${year}|agent|n:${normalizeTravelPersonKey(row.nom)}`;
  }
  const parent = (row.parentId || '').trim().toLowerCase();
  const dependant = row.dependantId
    ? `id:${row.dependantId}`
    : `n:${normalizeTravelPersonKey(row.nom)}`;
  return `${year}|dependant|${parent}|${dependant}`;
}

export function mergeFrequencyRowValues(base: TravelFrequencyRow, extra: TravelFrequencyRow): TravelFrequencyRow {
  const destination = joinFrequencyLabels(base.destination, extra.destination);
  const destGrew = splitFrequencyLabels(destination).length > splitFrequencyLabels(base.destination).length;
  return {
    ...base,
    nom: preferredPersonName(base.nom, extra.nom),
    matricule: base.matricule.trim() || extra.matricule.trim(),
    costCenter: joinFrequencyLabels(base.costCenter, extra.costCenter),
    destination,
    totalBillets: destGrew
      ? base.totalBillets + extra.totalBillets
      : Math.max(base.totalBillets, extra.totalBillets),
    parentId: base.parentId || extra.parentId,
    dependantId: base.dependantId || extra.dependantId,
  };
}

/** Une ligne par personne (matricule) : destinations et centres de coût concaténés. */
export function compactFrequencyRows(rows: TravelFrequencyRow[]): TravelFrequencyRow[] {
  const redirect = new Map<string, string>();
  const mergedAgents = new Map<string, TravelFrequencyRow>();

  for (const row of rows) {
    if (row.kind === 'dependant') continue;
    const key = frequencyPersonMergeKey(row);
    const existing = mergedAgents.get(key);
    if (!existing) {
      mergedAgents.set(key, { ...row });
      continue;
    }
    redirect.set(row.id, existing.id);
    mergedAgents.set(key, mergeFrequencyRowValues(existing, row));
  }

  const seenAgents = new Set<string>();
  const next: TravelFrequencyRow[] = [];
  for (const row of rows) {
    if (row.kind === 'dependant') {
      const parentId = redirect.get(row.parentId || '') || row.parentId;
      next.push({ ...row, parentId });
      continue;
    }
    const key = frequencyPersonMergeKey(row);
    if (seenAgents.has(key)) continue;
    seenAgents.add(key);
    const merged = mergedAgents.get(key);
    if (merged) next.push(merged);
  }
  return next;
}

function isoFromHistoryDate(value: string): string {
  const trimmed = value.trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(trimmed)) return trimmed.slice(0, 10);
  const fr = trimmed.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  if (fr) {
    return `${fr[3]}-${fr[2].padStart(2, '0')}-${fr[1].padStart(2, '0')}`;
  }
  const arrow = trimmed.split('→')[0]?.trim() ?? '';
  if (arrow && arrow !== trimmed) return isoFromHistoryDate(arrow);
  return '';
}

export function isDateInTravelFrequencyPeriod(isoOrDisplay: string, year: number): boolean {
  const iso = isoFromHistoryDate(isoOrDisplay);
  if (!iso) return false;
  const { start, end } = travelFrequencyPeriod(year);
  return iso >= start && iso <= end;
}

export function isDateInYearMonth(isoOrDisplay: string, year: number, month = 0): boolean {
  const iso = isoFromHistoryDate(isoOrDisplay);
  if (!iso) return false;
  if (!month || month < 1 || month > 12) {
    return isDateInTravelFrequencyPeriod(iso, year);
  }
  return iso.startsWith(`${year}-${String(month).padStart(2, '0')}`);
}

const INTERNATIONAL_DESTINATION = /(nairobi|kenya|cote.?d.?ivoire|abidjan|cameroun|cameroon|douala|yaound|kigali|rwanda|enteb|uganda|ouganda)/i;

export function isExpatTicketDestination(destination: string): boolean {
  return INTERNATIONAL_DESTINATION.test(destination.trim());
}

function destinationsMatch(a: string, b: string): boolean {
  const left = normalizeTravelPersonKey(a);
  const right = normalizeTravelPersonKey(b);
  if (!left || !right) return false;
  return left === right || left.includes(right) || right.includes(left);
}

function nameTokens(value: string): string[] {
  return normalizeTravelPersonKey(value.replace(/\s*\([^)]+\)\s*$/, ''))
    .split(' ')
    .filter((token) => token.length > 1);
}

function tokensOverlap(left: string[], right: string[]): number {
  return left.filter((token) => right.some((other) => (
    token === other
    || (token.length >= 4 && other.length >= 4 && (token.includes(other) || other.includes(token)))
  ))).length;
}

function familyTokens(value: string): string[] {
  const tokens = nameTokens(value);
  if (tokens.length <= 1) return tokens;
  return tokens.slice(0, -1);
}

export function travelNamesMatch(a: string, b: string): boolean {
  const left = normalizeTravelPersonKey(a.replace(/\s*\([^)]+\)\s*$/, ''));
  const right = normalizeTravelPersonKey(b.replace(/\s*\([^)]+\)\s*$/, ''));
  if (!left || !right) return false;
  if (left === right) return true;
  const tokensA = nameTokens(a);
  const tokensB = nameTokens(b);
  if (tokensOverlap(tokensA, tokensB) >= 2) return true;
  if (tokensA.length >= 2 && right.includes(left)) return true;
  if (tokensB.length >= 2 && left.includes(right)) return true;
  if (tokensA.length === 1 && familyTokens(b).some((token) => token === tokensA[0])) return true;
  if (tokensB.length === 1 && familyTokens(a).some((token) => token === tokensB[0])) return true;
  return false;
}

export function frequencyPersonMatchesTrip(
  row: Pick<TravelFrequencyRow, 'matricule' | 'nom' | 'kind'>,
  trip: TravelHistoryMatchInput,
  aliases: string[] = [],
): boolean {
  if (row.kind === 'dependant') {
    const depTokens = nameTokens(row.nom).filter((token) => token.length > 2);
    if (!depTokens.length) return false;
    const tripTokens = nameTokens(trip.employee);
    return depTokens.every((token) => tripTokens.some((other) => other === token || other.includes(token)));
  }
  const tripMatricule = (trip.matricule || extractMatriculeFromEmployeeLine(trip.employee)).trim();
  const rowMatricule = row.matricule.trim();
  if (rowMatricule && tripMatricule) {
    return rowMatricule.toLowerCase() === tripMatricule.toLowerCase();
  }
  const names = [row.nom, ...aliases].filter(Boolean);
  return names.some((name) => travelNamesMatch(name, trip.employee));
}

export function tripConsumesFrequencyQuota(
  row: TravelFrequencyRow,
  trip: TravelHistoryMatchInput,
  aliases: string[] = [],
): boolean {
  if (!isDateInTravelFrequencyPeriod(trip.date, row.year)) return false;
  return frequencyPersonMatchesTrip(row, trip, aliases);
}

function nameScore(rowName: string, tripName: string): number {
  if (travelNamesMatch(rowName, tripName)) {
    return 10 + tokensOverlap(nameTokens(rowName), nameTokens(tripName));
  }
  return 0;
}

function tripAsFrequencyTrip(trip: TravelHistoryMatchInput): TravelFrequencyTrip {
  return {
    id: trip.id || `${trip.date}-${trip.employee}-${trip.destinationPlace ?? ''}`,
    date: trip.date,
    voyageur: trip.employee,
    matricule: trip.matricule,
    destination: trip.destinationPlace ?? '',
    departement: trip.departement,
    centreCout: trip.centreCout,
    ticketAvion: trip.ticketAvion,
    coutHotel: trip.coutHotel,
    appartement: trip.appartement,
    coutTotal: trip.coutTotal,
  };
}

function pickFrequencyRowForTrip(
  rows: TravelFrequencyRow[],
  trip: TravelHistoryMatchInput,
  aliasesById: Map<string, string[]>,
): TravelFrequencyRow | undefined {
  const candidates = rows.filter((row) => isDateInTravelFrequencyPeriod(trip.date, row.year));
  const dependants = candidates.filter((row) => (
    row.kind === 'dependant' && frequencyPersonMatchesTrip(row, trip, aliasesById.get(row.id))
  ));
  if (dependants.length === 1) return dependants[0];
  if (dependants.length > 1) {
    return [...dependants].sort((a, b) => nameScore(b.nom, trip.employee) - nameScore(a.nom, trip.employee))[0];
  }

  const tripMatricule = (trip.matricule || extractMatriculeFromEmployeeLine(trip.employee)).trim().toLowerCase();
  const agents = tripMatricule
    ? candidates.filter((row) => row.kind === 'agent' && row.matricule.trim().toLowerCase() === tripMatricule)
    : candidates.filter((row) => (
      row.kind === 'agent' && frequencyPersonMatchesTrip(row, trip, aliasesById.get(row.id))
    ));
  if (agents.length === 1) return agents[0];
  if (agents.length > 1) {
    return [...agents].sort((a, b) => {
      const nameDelta = nameScore(b.nom, trip.employee) - nameScore(a.nom, trip.employee);
      if (nameDelta) return nameDelta;
      const destA = destinationsMatch(a.destination, trip.destinationPlace ?? '') ? 1 : 0;
      const destB = destinationsMatch(b.destination, trip.destinationPlace ?? '') ? 1 : 0;
      return destB - destA;
    })[0];
  }
  return undefined;
}

export function computeFrequencyUtilise(
  row: TravelFrequencyRow,
  trips: TravelHistoryMatchInput[],
  allRows: TravelFrequencyRow[] = [row],
): number {
  return trips.reduce((count, trip) => {
    const match = pickFrequencyRowForTrip(allRows, trip, new Map());
    return count + (match?.id === row.id ? 1 : 0);
  }, 0);
}

function computedFromUtilise(
  row: TravelFrequencyRow,
  utilise: number,
  trips: TravelFrequencyTrip[] = [],
): TravelFrequencyComputedRow {
  return {
    ...row,
    utilise,
    soldes: row.totalBillets - utilise,
    formuleUtilise: '',
    formuleSoldes: '',
    trips,
  };
}

export function enrichFrequencyRow(
  row: TravelFrequencyRow,
  trips: TravelHistoryMatchInput[],
  allRows: TravelFrequencyRow[] = [row],
  aliasesById?: Map<string, string[]>,
): TravelFrequencyComputedRow {
  return enrichFrequencyRows(allRows, trips, aliasesById ?? new Map())
    .find((item) => item.id === row.id) ?? computedFromUtilise(row, 0);
}

export function enrichFrequencyRows(
  rows: TravelFrequencyRow[],
  trips: TravelHistoryMatchInput[],
  aliasesById: Map<string, string[]> = new Map(),
): TravelFrequencyComputedRow[] {
  const compacted = compactFrequencyRows(rows);
  const yearTrips = new Map<string, TravelFrequencyTrip[]>(compacted.map((row) => [row.id, []]));
  for (const trip of trips) {
    const match = pickFrequencyRowForTrip(compacted, trip, aliasesById);
    if (!match) continue;
    yearTrips.get(match.id)?.push(tripAsFrequencyTrip(trip));
  }
  return compacted.map((row) => {
    const yearList = yearTrips.get(row.id) ?? [];
    const utilise = yearList.length;
    return {
      ...row,
      utilise,
      soldes: row.totalBillets - utilise,
      formuleUtilise: '',
      formuleSoldes: '',
      trips: yearList,
    };
  });
}

export function employeeNameForMatricule(
  matricule: string,
  employees: Array<{ matricule: string; nom: string }>,
): string {
  const key = matricule.trim().toLowerCase();
  if (!key) return '';
  return employees.find((item) => item.matricule.trim().toLowerCase() === key)?.nom.trim() ?? '';
}

/** Affichage table : matricule / CC hérités du parent, nom agent + colonne dépendant. */
export function frequencyTableDisplay(
  row: TravelFrequencyComputedRow,
  rows: TravelFrequencyComputedRow[],
  employees: Array<{ matricule: string; nom: string }> = [],
): TravelFrequencyComputedRow & { agentNom: string; dependantNom: string } {
  const parent = row.kind === 'dependant'
    ? rows.find((item) => item.id === row.parentId)
    : undefined;
  const agent = parent ?? row;
  const official = employeeNameForMatricule(agent.matricule, employees);
  const agentNom = official || agent.nom;
  if (row.kind !== 'dependant') {
    return { ...row, agentNom, dependantNom: '' };
  }
  return {
    ...row,
    agentNom,
    dependantNom: row.nom,
    matricule: row.matricule.trim() || parent?.matricule.trim() || '',
    costCenter: row.costCenter.trim() || parent?.costCenter.trim() || '',
  };
}

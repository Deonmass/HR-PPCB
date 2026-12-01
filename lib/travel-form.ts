import { getBudgetAmountsForCategory, type EmployeeAllowanceCategory } from './travel-allowance-rates';
import type { MissionSiteId } from './travel-mission-sites';

export const TRAVEL_COMPANY_OPTIONS = [
  'PPC Barnet Manufacturing SA',
  'PPC Barnet Quarring SA',
] as const;

export type TravelCompanyName = (typeof TRAVEL_COMPANY_OPTIONS)[number];

export interface TripBudgetLine {
  label: string;
  amount: number;
}

/** Budget propre à une personne quand le voyage compte plus de deux personnes. */
export interface TravelBudgetPerson {
  name: string;
  matricule: string;
  budgetLines: TripBudgetLine[];
}

export interface FlightBookingFields {
  passportFullName: string;
  nearestAirport: string;
  carrier: string;
  frequentFlyerNumber: string;
  seatPreference: string;
  estimatedCost: string;
  flyDepartureDate: string;
  flyDepartureFrom: string;
  flyDepartureTo: string;
  flyReturnDate: string;
  flyReturnFrom: string;
  flyReturnTo: string;
}

export const emptyFlightBookingFields = (): FlightBookingFields => ({
  passportFullName: '',
  nearestAirport: '',
  carrier: '',
  frequentFlyerNumber: '',
  seatPreference: '',
  estimatedCost: '',
  flyDepartureDate: '',
  flyDepartureFrom: '',
  flyDepartureTo: '',
  flyReturnDate: '',
  flyReturnFrom: '',
  flyReturnTo: '',
});

export const DEFAULT_TRIP_BUDGET_LABELS = [
  'Accommodation ( Required)',
  'Food allowance ',
  'Trip allowance ',
  'Transport (if required)',
  'Airport Tax ( If required)',
  'Toll ( if required)',
] as const;

export const MAX_BUDGET_LINES = 10;

export type MissionDocumentLanguage = 'fr' | 'en';
export type MissionOrderKind = 'individuel' | 'collectif';
export type MissionTransportMode = 'air' | 'road' | 'other';

export interface MissionOrderPerson {
  name: string;
  matricule: string;
  position: string;
}

export interface TravelFormFields {
  position: string;
  department: string;
  tripPurpose: string;
  costCenter: string;
  documentDate: string;
  departureDate: string;
  departurePlace: string;
  destinationPlace: string;
  returnDate: string;
  peopleCount: number;
  companyName: TravelCompanyName | '';
  departmentToWorkWith: string;
  contactPerson: string;
  transportMeans: string;
  /** Précision saisie quand le moyen de transport est « Autre ». */
  transportMeansOther?: string;
  paymentOrderSignatory: string;
  budgetLines: TripBudgetLine[];
  /** Renseigné seulement quand peopleCount > 2 : un budget par personne. */
  budgetPeople?: TravelBudgetPerson[];
  isInternationalTravel?: boolean;
  flightBooking?: FlightBookingFields;
  /** Site d’émission de l’ordre de mission (KN / ZA / ZC / LU). */
  missionSite?: MissionSiteId;
  missionCategory?: string;
  /** Conservé pour les dossiers déjà enregistrés. N’est plus saisi. */
  missionType?: string;
  missionObservation?: string;
  documentLanguage?: MissionDocumentLanguage;
  missionOrderKind?: MissionOrderKind;
  missionPeople?: MissionOrderPerson[];
}

export function missionTransportMode(value: string | undefined): MissionTransportMode | '' {
  const stored = value?.trim() ?? '';
  if (stored === 'air' || stored === 'Aérien (Avion)') return 'air';
  if (stored === 'road' || stored === 'Routier (Route)') return 'road';
  if (stored === 'other') return 'other';
  if (!stored) return '';
  return 'other';
}

/** Libellé imprimé sur l’ordre de mission, selon la langue du document. */
export function formatMissionTransport(
  modeField: string | undefined,
  otherField: string | undefined,
  language: MissionDocumentLanguage,
): string {
  const mode = missionTransportMode(modeField);
  if (mode === 'air') return language === 'en' ? 'Air (Plane)' : 'Aérien (Avion)';
  if (mode === 'road') return language === 'en' ? 'Road' : 'Routier (Route)';
  if (mode === 'other') {
    const custom = otherField?.trim() || (modeField?.trim() && modeField.trim() !== 'other' ? modeField.trim() : '');
    return custom;
  }
  return '';
}

export function todayInputDate(): string {
  return new Date().toISOString().slice(0, 10);
}

export function createDefaultBudgetLines(
  category: EmployeeAllowanceCategory = 'others',
): TripBudgetLine[] {
  const amounts = getBudgetAmountsForCategory(category);
  return DEFAULT_TRIP_BUDGET_LABELS.map((label) => ({
    label,
    amount: amounts[label] ?? 0,
  }));
}

export function emptyBudgetLine(): TripBudgetLine {
  return { label: '', amount: 0 };
}

export function computeTripDays(departureDate: string, returnDate: string): number {
  if (!departureDate.trim() || !returnDate.trim()) return 0;
  const start = new Date(`${departureDate.trim()}T00:00:00`);
  const end = new Date(`${returnDate.trim()}T00:00:00`);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end < start) return 0;
  return Math.floor((end.getTime() - start.getTime()) / 86400000) + 1;
}

export function computeHotelNights(departureDate: string, returnDate: string): number {
  const tripDays = computeTripDays(departureDate, returnDate);
  if (tripDays <= 1) return tripDays;
  return tripDays - 1;
}

export function formatMissionDuration(tripDays: number): string {
  if (tripDays <= 0) return '';
  return `${tripDays} Jour${tripDays > 1 ? 's' : ''}`;
}

export function normalizeBudgetLines(lines: TripBudgetLine[]): TripBudgetLine[] {
  return lines
    .map((line) => ({
      label: line.label.trim(),
      amount: Math.round((Number(line.amount) || 0) * 100) / 100,
    }))
    .filter((line) => line.label);
}

export function computeBudgetLineTotal(
  amount: number,
  peopleCount: number,
  tripDays: number,
): number {
  if (amount <= 0 || peopleCount <= 0 || tripDays <= 0) return 0;
  return Math.round(amount * peopleCount * tripDays * 100) / 100;
}

export function computeBudgetTotal(
  budgetLines: TripBudgetLine[],
  peopleCount: number,
  tripDays: number,
): number {
  return budgetLines.reduce(
    (sum, line) => sum + computeBudgetLineTotal(line.amount, peopleCount, tripDays),
    0,
  );
}

/** Au-delà de deux personnes, chaque personne a son propre budget. */
export function usesPerPersonBudget(peopleCount: number): boolean {
  return Math.max(1, Number(peopleCount) || 1) > 2;
}

export function syncBudgetPeople(
  people: TravelBudgetPerson[] | undefined,
  peopleCount: number,
  fallbackLines: TripBudgetLine[],
  primary?: { name?: string; matricule?: string },
): TravelBudgetPerson[] {
  const count = Math.max(1, Number(peopleCount) || 1);
  const seed = (fallbackLines.length ? fallbackLines : createDefaultBudgetLines()).map((line) => ({
    label: line.label,
    amount: Number(line.amount) || 0,
  }));
  const next: TravelBudgetPerson[] = [];
  for (let index = 0; index < count; index += 1) {
    const existing = people?.[index];
    if (existing) {
      next.push({
        name: existing.name ?? '',
        matricule: existing.matricule ?? '',
        budgetLines: existing.budgetLines?.length
          ? existing.budgetLines.map((line) => ({
              label: line.label ?? '',
              amount: Number(line.amount) || 0,
            }))
          : seed.map((line) => ({ ...line })),
      });
      continue;
    }
    next.push({
      name: index === 0 ? (primary?.name ?? '') : '',
      matricule: index === 0 ? (primary?.matricule ?? '') : '',
      budgetLines: seed.map((line) => ({ ...line })),
    });
  }
  return next;
}

export function computeTravelBudgetTotal(
  travel: Pick<TravelFormFields, 'budgetLines' | 'peopleCount' | 'budgetPeople'>,
  tripDays: number,
): number {
  if (usesPerPersonBudget(travel.peopleCount) && travel.budgetPeople?.length) {
    return travel.budgetPeople.reduce(
      (sum, person) => sum + computeBudgetTotal(person.budgetLines, 1, tripDays),
      0,
    );
  }
  return computeBudgetTotal(travel.budgetLines, travel.peopleCount, tripDays);
}

export function buildWorkDestination(destinationPlace: string, departmentToWorkWith: string): string {
  const destination = destinationPlace.trim();
  const department = departmentToWorkWith.trim();
  if (destination && department) return `${destination} — ${department}`;
  return destination || department;
}

import 'server-only';

import fs from 'fs/promises';
import path from 'path';
import {
  buildRequestorLine,
  budgetLinesToCashRequestLines,
  budgetPeopleToCashRequestLines,
  computeCashRequestTotal,
} from './cash-request-utils';
import { fillCashRequestTemplate } from './cash-request';
import { readEmployees } from './employees-json-store';
import { fillFlightBookingTemplate } from './flight-booking';
import { fillHotelBookingTemplate } from './hotel-booking';
import { fillMissionOrderTemplate } from './mission-order';
import { fillTripBudgetTemplate } from './trip-budget';
import { fillTravelAuthorizationTemplate } from './travel-authorization';
import { appendMissionOrderHistoryRow } from './mission-order-history-store';
import {
  allocateMissionRef,
  upsertTravelHistoryRow,
} from './travel-history-store';
import { isMissionSiteId, missionOrderPlaceName } from './travel-mission-sites';
import { localizeJobTitle } from './job-title-i18n';
import {
  buildWorkDestination,
  computeTripDays,
  formatMissionTransport,
  missionTransportMode,
  normalizeBudgetLines,
  MAX_BUDGET_LINES,
  emptyFlightBookingFields,
  syncBudgetPeople,
  usesPerPersonBudget,
  type MissionOrderPerson,
  type TravelFormFields,
} from './travel-form';
import {
  buildCashRequestFileName,
  buildFlightBookingFileName,
  buildHotelBookingFileName,
  buildMissionOrderFileName,
  buildTravelAuthorizationFileName,
  buildTravelPdfFileName,
  buildTripBudgetFileName,
  resolveTravelSaveDirectory,
  uniqueFilePath,
} from './travel-paths';
import { buildTravelPdfBundle } from './travel-pdf';
import type {
  CashRequestLine,
  CashRequestRecord,
  TravelFileType,
  TravelGeneratedFile,
  TravelHistoryData,
} from './travel-types';
import { canPersistProjectFiles, getWritableDataRoot } from './runtime-mode';
import fsSync from 'fs';

const DATA_DIR = canPersistProjectFiles()
  ? path.join(process.cwd(), 'data', 'travel')
  : path.join(getWritableDataRoot(), 'travel');
const HISTORY_PATH = path.join(DATA_DIR, 'cash-requests.json');

function seedTravelHistoryIfNeeded(): void {
  if (canPersistProjectFiles()) return;
  const bundled = path.join(process.cwd(), 'data', 'travel', 'cash-requests.json');
  try {
    if (!fsSync.existsSync(HISTORY_PATH) && fsSync.existsSync(bundled)) {
      fsSync.mkdirSync(DATA_DIR, { recursive: true });
      fsSync.copyFileSync(bundled, HISTORY_PATH);
    }
  } catch {
    // ignore
  }
}
seedTravelHistoryIfNeeded();

let generationChain: Promise<unknown> = Promise.resolve();

async function ensureDataDir(): Promise<void> {
  await fs.mkdir(DATA_DIR, { recursive: true });
}

async function fileExists(filePath: string): Promise<boolean> {
  try {
    await fs.access(filePath);
    return true;
  } catch {
    return false;
  }
}

async function readHistory(): Promise<TravelHistoryData> {
  try {
    const raw = await fs.readFile(HISTORY_PATH, 'utf8');
    const json = JSON.parse(raw) as TravelHistoryData;
    return { cashRequests: json.cashRequests ?? [] };
  } catch (err) {
    const code = (err as NodeJS.ErrnoException)?.code;
    if (code === 'ENOENT') return { cashRequests: [] };
    throw err;
  }
}

async function writeHistory(data: TravelHistoryData): Promise<void> {
  await ensureDataDir();
  await fs.writeFile(HISTORY_PATH, JSON.stringify(data, null, 2), 'utf8');
}

export async function listCashRequests(): Promise<CashRequestRecord[]> {
  const data = await readHistory();
  return [...data.cashRequests].sort(
    (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
  );
}

export async function getCashRequest(id: string): Promise<CashRequestRecord | undefined> {
  const data = await readHistory();
  return data.cashRequests.find((item) => item.id === id);
}

export async function getCashRequestByMissionRef(
  missionRef: string,
): Promise<CashRequestRecord | undefined> {
  const normalized = missionRef.trim();
  if (!normalized) return undefined;
  const data = await readHistory();
  return data.cashRequests.find((item) => item.missionRef?.trim() === normalized);
}

export async function deleteCashRequestById(id: string): Promise<CashRequestRecord | null> {
  const normalized = id.trim();
  if (!normalized) return null;

  const data = await readHistory();
  const index = data.cashRequests.findIndex((item) => item.id === normalized);
  if (index < 0) return null;
  const [removed] = data.cashRequests.splice(index, 1);
  await writeHistory(data);
  return removed;
}

export async function deleteCashRequestByMissionRef(missionRef: string): Promise<boolean> {
  const normalized = missionRef.trim();
  if (!normalized) return false;

  const data = await readHistory();
  const before = data.cashRequests.length;
  data.cashRequests = data.cashRequests.filter(
    (item) => item.missionRef?.trim() !== normalized,
  );
  if (data.cashRequests.length === before) return false;
  await writeHistory(data);
  return true;
}

export async function getCashRequestFilePath(record: CashRequestRecord): Promise<string> {
  if (record.filePath && (await fileExists(record.filePath))) {
    return record.filePath;
  }
  const legacyPath = path.join(DATA_DIR, 'files', `${record.id}.xlsx`);
  if (await fileExists(legacyPath)) return legacyPath;
  if (record.filePath) return record.filePath;
  throw new Error(`Fichier introuvable pour le document ${record.id}`);
}

export interface CreateTravelDocumentsInput {
  employeeMatricule: string;
  employeeName: string;
  employeeDepartment: string;
  travel: TravelFormFields;
  lines: CashRequestLine[];
  saveDirectory?: string;
  /** Si fourni, seuls ces types de fichiers sont générés. Sinon : tous. */
  selectedDocuments?: TravelFileType[];
  /** Chauffeur externe : pas de signataire d’ordre de paiement. */
  skipPaymentSignatory?: boolean;
  /** Numéro saisi dans le formulaire. Vide : le prochain numéro du site est attribué. */
  missionRef?: string;
}

export type TravelGenerationProgressEvent = {
  type: 'step-start' | 'step-complete';
  stepId: TravelFileType;
};

export type TravelGenerationProgressCallback = (event: TravelGenerationProgressEvent) => void;

async function trackDocumentStep(
  stepId: TravelFileType,
  task: () => Promise<unknown>,
  onProgress?: TravelGenerationProgressCallback,
): Promise<void> {
  onProgress?.({ type: 'step-start', stepId });
  await task();
  onProgress?.({ type: 'step-complete', stepId });
}

function findNamedEmployee(
  name: string,
  matricule: string,
  employees: Awaited<ReturnType<typeof readEmployees>>,
) {
  const byMatricule = matricule.trim()
    ? employees.find((employee) => employee.matricule === matricule.trim())
    : undefined;
  if (byMatricule) return byMatricule;
  const normalized = name.trim().toLowerCase();
  if (!normalized) return undefined;
  return employees.find((employee) => employee.nom.trim().toLowerCase() === normalized);
}

function localizePersonPosition(
  person: MissionOrderPerson,
  language: 'fr' | 'en',
  employees: Awaited<ReturnType<typeof readEmployees>>,
): string {
  const match = findNamedEmployee(person.name, person.matricule, employees);
  const source = person.position.trim() || match?.jobTitle?.trim() || match?.grade?.trim() || '';
  return localizeJobTitle(source, language, match?.gender);
}

function collectMissionPeople(travel: TravelFormFields, fallback: MissionOrderPerson): MissionOrderPerson[] {
  const listed = (travel.missionPeople ?? [])
    .map((person) => ({
      name: person.name.trim(),
      matricule: person.matricule.trim(),
      position: person.position.trim(),
      allowanceCategory: person.allowanceCategory,
    }))
    .filter((person) => person.name);
  if (travel.missionOrderKind === 'collectif') return listed;
  if (listed.length) return listed.slice(0, 1);
  if (!fallback.name.trim()) return [];
  return [fallback];
}

function normalizeTravelForm(travel: TravelFormFields): TravelFormFields {
  const missionOrderKind = travel.missionOrderKind === 'collectif' ? 'collectif' : 'individuel';
  const missionPeople = (travel.missionPeople ?? [])
    .map((person) => ({
      name: person.name.trim(),
      matricule: person.matricule.trim(),
      position: person.position.trim(),
      allowanceCategory: person.allowanceCategory,
    }))
    .filter((person) => person.name);
  const resolvedPeople = missionOrderKind === 'collectif'
    ? missionPeople
    : missionPeople.slice(0, 1);
  const peopleCount = Math.max(
    1,
    resolvedPeople.length || (missionOrderKind === 'collectif' ? Number(travel.peopleCount) || 1 : 1),
  );
  const budgetLines = normalizeBudgetLines(travel.budgetLines);
  const budgetPeople = usesPerPersonBudget(peopleCount)
    ? syncBudgetPeople(
        travel.budgetPeople,
        peopleCount,
        budgetLines,
        resolvedPeople[0],
        resolvedPeople,
      ).map((person) => ({
        name: person.name.trim(),
        matricule: person.matricule.trim(),
        allowanceCategory: person.allowanceCategory,
        budgetLines: normalizeBudgetLines(person.budgetLines),
      }))
    : undefined;
  return {
    position: travel.position.trim(),
    department: travel.department.trim(),
    tripPurpose: travel.tripPurpose.trim(),
    costCenter: travel.costCenter.trim(),
    documentDate: travel.documentDate.trim(),
    departureDate: travel.departureDate.trim(),
    departurePlace: travel.departurePlace.trim(),
    destinationPlace: travel.destinationPlace.trim(),
    returnDate: travel.returnDate.trim(),
    peopleCount,
    companyName: travel.companyName,
    departmentToWorkWith: travel.departmentToWorkWith.trim(),
    contactPerson: travel.contactPerson.trim(),
    transportMeans: travel.transportMeans.trim(),
    transportMeansOther: travel.transportMeansOther?.trim() ?? '',
    paymentOrderSignatory: travel.paymentOrderSignatory.trim(),
    budgetLines,
    budgetPeople,
    isInternationalTravel: Boolean(travel.isInternationalTravel),
    missionSite: travel.missionSite,
    missionCategory: travel.missionCategory?.trim() ?? '',
    missionType: travel.missionType?.trim() ?? '',
    missionObservation: travel.missionObservation?.trim() ?? '',
    documentLanguage: travel.documentLanguage === 'en' ? 'en' : 'fr',
    missionOrderKind,
    missionPeople: resolvedPeople,
    flightBooking: travel.isInternationalTravel
      ? {
          passportFullName: travel.flightBooking?.passportFullName?.trim() ?? '',
          nearestAirport: travel.flightBooking?.nearestAirport?.trim() ?? '',
          carrier: travel.flightBooking?.carrier?.trim() ?? '',
          frequentFlyerNumber: travel.flightBooking?.frequentFlyerNumber?.trim() ?? '',
          seatPreference: travel.flightBooking?.seatPreference?.trim() ?? '',
          estimatedCost: travel.flightBooking?.estimatedCost?.trim() ?? '',
          flyDepartureDate: travel.flightBooking?.flyDepartureDate?.trim() ?? '',
          flyDepartureFrom: travel.flightBooking?.flyDepartureFrom?.trim() ?? '',
          flyDepartureTo: travel.flightBooking?.flyDepartureTo?.trim() ?? '',
          flyReturnDate: travel.flightBooking?.flyReturnDate?.trim() ?? '',
          flyReturnFrom: travel.flightBooking?.flyReturnFrom?.trim() ?? '',
          flyReturnTo: travel.flightBooking?.flyReturnTo?.trim() ?? '',
        }
      : undefined,
  };
}

export async function createTravelDocuments(
  input: CreateTravelDocumentsInput,
  onProgress?: TravelGenerationProgressCallback,
): Promise<CashRequestRecord> {
  const run = generationChain.then(() => createTravelDocumentsInternal(input, onProgress));
  generationChain = run.catch(() => undefined);
  return run;
}

async function createTravelDocumentsInternal(
  input: CreateTravelDocumentsInput,
  onProgress?: TravelGenerationProgressCallback,
): Promise<CashRequestRecord> {
  const rawBudgetLines = input.travel.budgetLines ?? [];
  if (rawBudgetLines.length < 1) {
    throw new Error('Ajoutez au moins une ligne au budget voyage');
  }
  if (rawBudgetLines.length > MAX_BUDGET_LINES) {
    throw new Error(`Maximum ${MAX_BUDGET_LINES} lignes au budget voyage`);
  }

  const travel = normalizeTravelForm(input.travel);

  const selectedSet = new Set<TravelFileType>(
    input.selectedDocuments?.length
      ? input.selectedDocuments
      : ([
          'cash-request',
          'trip-budget',
          'travel-authorization',
          'hotel-booking',
          ...(travel.isInternationalTravel ? (['flight-booking'] as const) : []),
          'mission-order',
          'travel-pdf',
        ] as TravelFileType[]),
  );

  const wants = (type: TravelFileType) => selectedSet.has(type);

  if (input.selectedDocuments && input.selectedDocuments.length === 0) {
    throw new Error('Sélectionnez au moins un fichier à générer');
  }

  const contentTypes: TravelFileType[] = [
    'cash-request',
    'trip-budget',
    'travel-authorization',
    'hotel-booking',
    'flight-booking',
    'mission-order',
  ];
  const wantsAnyContent = contentTypes.some((type) => wants(type));
  if (!wantsAnyContent && !wants('travel-pdf')) {
    throw new Error('Sélectionnez au moins un fichier à générer');
  }
  if (wants('travel-pdf') && !wantsAnyContent) {
    throw new Error('Le PDF combiné nécessite au moins un autre document');
  }

  if (!input.employeeName.trim()) throw new Error('Employé requis');
  // Champs requis uniquement par certains documents (génération unitaire possible).
  if (wants('cash-request') && !travel.costCenter.trim()) {
    throw new Error('Centre de coût requis');
  }
  if (!travel.tripPurpose.trim()) throw new Error('Trip purpose requis');
  if (!travel.documentDate.trim()) throw new Error('Date document requise');
  if (!travel.departureDate.trim()) throw new Error('Departure date requise');
  if (!travel.returnDate.trim()) throw new Error('Return date requise');
  if (!travel.companyName) throw new Error('Company name requis');
  if (wants('mission-order') && !formatMissionTransport(travel.transportMeans, travel.transportMeansOther, 'fr')) {
    throw new Error(
      missionTransportMode(travel.transportMeans) === 'other'
        ? 'Précisez le moyen de transport'
        : 'Moyen de transport requis',
    );
  }
  if (wants('mission-order') && travel.missionOrderKind === 'collectif') {
    const namedBudget = (travel.budgetPeople ?? []).filter((person) => person.name.trim());
    const named = (travel.missionPeople ?? []).filter((person) => person.name.trim());
    if (namedBudget.length < 2 && named.length < 2) {
      throw new Error('Un ordre de mission collectif requiert au moins deux agents');
    }
  }
  if (wants('mission-order') && !input.skipPaymentSignatory && !travel.paymentOrderSignatory.trim()) {
    throw new Error('Signataire de l\'ordre de mission requis');
  }
  if (wants('mission-order') && !travel.destinationPlace.trim()) {
    throw new Error('Destination requise');
  }
  const needsBudget = wants('cash-request') || wants('trip-budget') || wants('travel-authorization');
  if (needsBudget && usesPerPersonBudget(travel.peopleCount)) {
    const people = travel.budgetPeople ?? [];
    if (people.length < travel.peopleCount || people.some((person) => !person.name.trim())) {
      throw new Error('Indiquez le nom de chaque personne');
    }
    if (people.some((person) => !person.budgetLines.length)) {
      throw new Error('Chaque personne doit avoir au moins une ligne de budget');
    }
  } else if (needsBudget && !travel.budgetLines.length) {
    throw new Error('Renseignez au moins une description au budget voyage');
  }

  if (travel.isInternationalTravel) {
    const flight = travel.flightBooking ?? emptyFlightBookingFields();
    if (!flight.passportFullName.trim()) {
      throw new Error('Nom complet (passeport) requis pour un déplacement international');
    }
    if (!flight.nearestAirport.trim()) throw new Error('Aéroport le plus proche requis');
    if (!flight.carrier.trim()) throw new Error('Compagnie aérienne requise');
    if (!flight.flyDepartureDate.trim()) throw new Error('Date de vol aller requise');
    if (!flight.flyDepartureFrom.trim()) throw new Error('Vol aller — départ requis');
    if (!flight.flyDepartureTo.trim()) throw new Error('Vol aller — destination requise');
    if (!flight.flyReturnDate.trim()) throw new Error('Date de vol retour requise');
    if (!flight.flyReturnFrom.trim()) throw new Error('Vol retour — départ requis');
    if (!flight.flyReturnTo.trim()) throw new Error('Vol retour — destination requise');
    travel.flightBooking = flight;
  } else {
    travel.flightBooking = undefined;
  }

  const tripDays = computeTripDays(travel.departureDate, travel.returnDate);
  const perPerson = usesPerPersonBudget(travel.peopleCount) && (travel.budgetPeople?.length ?? 0) > 1;
  const budgetBlocks = perPerson
    ? (travel.budgetPeople ?? []).map((person) => ({
        name: person.name,
        matricule: person.matricule,
        peopleCount: 1,
        budgetLines: person.budgetLines,
      }))
    : [{
        name: input.employeeName,
        matricule: input.employeeMatricule,
        peopleCount: travel.peopleCount,
        budgetLines: travel.budgetLines,
      }];
  const lines = perPerson
    ? budgetPeopleToCashRequestLines(travel.budgetPeople ?? [], tripDays)
    : budgetLinesToCashRequestLines(travel.budgetLines, travel.peopleCount, tripDays);
  const authorizationLines = perPerson
    ? budgetBlocks.flatMap((block) => block.budgetLines)
    : travel.budgetLines;
  const authorizationPeople = perPerson ? 1 : travel.peopleCount;
  const listedNames = perPerson
    ? budgetBlocks.map((block) => block.name.trim()).filter(Boolean).join(' ; ')
    : input.employeeName;
  if (!isMissionSiteId(travel.missionSite)) {
    throw new Error('Site d’ordre de mission requis');
  }
  const refDate = travel.documentDate
    ? new Date(`${travel.documentDate}T00:00:00`)
    : new Date();
  const missionDate = Number.isNaN(refDate.getTime()) ? new Date() : refDate;
  const missionRef = input.missionRef?.trim()
    || await allocateMissionRef(travel.missionSite, missionDate);
  if (!missionRef.trim()) {
    throw new Error('Numéro d’ordre de mission requis');
  }

  await ensureDataDir();

  const existingHistory = await readHistory();
  const existing = existingHistory.cashRequests.find(
    (item) => item.missionRef?.trim() === missionRef.trim(),
  );
  const id = existing?.id || `cr-${Date.now()}`;
  const createdAt = existing?.createdAt || new Date().toISOString();
  const saveDirectory = resolveTravelSaveDirectory(input.saveDirectory);
  await fs.mkdir(saveDirectory, { recursive: true });

  const employees = await readEmployees();
  const documentLanguage = travel.documentLanguage === 'en' ? 'en' : 'fr';
  const signatory = findNamedEmployee(travel.paymentOrderSignatory, '', employees);
  const signatoryPosition = localizeJobTitle(
    signatory?.jobTitle?.trim() || signatory?.grade?.trim() || '',
    documentLanguage,
    signatory?.gender,
  ) || travel.paymentOrderSignatory;
  const missionSource = collectMissionPeople(travel, {
    name: input.employeeName,
    matricule: input.employeeMatricule,
    position: travel.position,
    allowanceCategory: travel.missionPeople?.[0]?.allowanceCategory,
  });
  const missionPeople = missionSource.map((person) => ({
    ...person,
    position: localizePersonPosition(person, documentLanguage, employees),
  }));
  const missionKind = missionPeople.length > 1 ? 'collectif' as const : 'individuel' as const;

  const cashFileName = buildCashRequestFileName(input.employeeName);
  const tripFileName = buildTripBudgetFileName(input.employeeName);
  const authFileName = buildTravelAuthorizationFileName(input.employeeName);
  const hotelFileName = buildHotelBookingFileName(input.employeeName);
  const flightFileName = buildFlightBookingFileName(input.employeeName);
  const missionFileName = buildMissionOrderFileName(input.employeeName);
  const pdfFileName = buildTravelPdfFileName(input.employeeName);

  const previousFilePath = (type: TravelFileType) =>
    existing?.files?.find((file) => file.type === type)?.filePath || null;

  const resolveOutputPath = async (type: TravelFileType, fileName: string) => {
    const previous = previousFilePath(type);
    if (previous) return previous;
    return uniqueFilePath(saveDirectory, fileName, fileExists);
  };

  const [
    cashFilePath,
    tripFilePath,
    authFilePath,
    hotelFilePath,
    flightFilePath,
    missionFilePath,
    pdfFilePath,
  ] = await Promise.all([
    wants('cash-request')
      ? resolveOutputPath('cash-request', cashFileName)
      : Promise.resolve(null),
    wants('trip-budget')
      ? resolveOutputPath('trip-budget', tripFileName)
      : Promise.resolve(null),
    wants('travel-authorization')
      ? resolveOutputPath('travel-authorization', authFileName)
      : Promise.resolve(null),
    wants('hotel-booking')
      ? resolveOutputPath('hotel-booking', hotelFileName)
      : Promise.resolve(null),
    travel.isInternationalTravel && wants('flight-booking')
      ? resolveOutputPath('flight-booking', flightFileName)
      : Promise.resolve(null),
    wants('mission-order')
      ? resolveOutputPath('mission-order', missionFileName)
      : Promise.resolve(null),
    wants('travel-pdf')
      ? resolveOutputPath('travel-pdf', pdfFileName)
      : Promise.resolve(null),
  ]);

  const requestorLine = buildRequestorLine(
    input.employeeName,
    travel.department || input.employeeDepartment,
    travel.costCenter,
    input.employeeMatricule,
  );
  const total = computeCashRequestTotal(lines);

  const documentFillTasks: Promise<void>[] = [];

  if (cashFilePath) {
    documentFillTasks.push(
      trackDocumentStep(
        'cash-request',
        () =>
          fillCashRequestTemplate(
            {
              requestorLine,
              objet: travel.tripPurpose,
              requestDate: travel.documentDate,
              lines,
            },
            cashFilePath,
          ),
        onProgress,
      ),
    );
  }

  if (tripFilePath) {
    documentFillTasks.push(
      trackDocumentStep(
        'trip-budget',
        () =>
          fillTripBudgetTemplate(
            {
              employeeName: input.employeeName,
              employeeMatricule: input.employeeMatricule,
              departureDate: travel.departureDate,
              returnDate: travel.returnDate,
              tripPurpose: travel.tripPurpose,
              peopleCount: travel.peopleCount,
              budgetLines: travel.budgetLines,
              people: budgetBlocks,
            },
            tripFilePath,
          ),
        onProgress,
      ),
    );
  }

  if (authFilePath) {
    documentFillTasks.push(
      trackDocumentStep(
        'travel-authorization',
        () =>
          fillTravelAuthorizationTemplate(
            {
              documentDate: travel.documentDate,
              employeeName: listedNames,
              employeeMatricule: input.employeeMatricule,
              position: travel.position,
              workDestination: buildWorkDestination(travel.destinationPlace, travel.departmentToWorkWith),
              departureDate: travel.departureDate,
              returnDate: travel.returnDate,
              tripPurpose: travel.tripPurpose,
              budgetLines: authorizationLines,
              peopleCount: authorizationPeople,
              tripDays,
              currency: 'USD',
              allowanceTotal: total,
            },
            authFilePath,
          ),
        onProgress,
      ),
    );
  }

  if (hotelFilePath) {
    documentFillTasks.push(
      trackDocumentStep(
        'hotel-booking',
        () =>
          fillHotelBookingTemplate(
            {
              employeeName: input.employeeName,
              employeeMatricule: input.employeeMatricule,
              department: travel.department || input.employeeDepartment,
              destinationPlace: travel.destinationPlace,
              companyName: travel.companyName,
              tripPurpose: travel.tripPurpose,
              departureDate: travel.departureDate,
              returnDate: travel.returnDate,
              departmentToWorkWith: travel.departmentToWorkWith,
              contactPerson: travel.contactPerson,
              guests: missionPeople.map((person) => ({
                name: person.name,
                matricule: person.matricule,
              })),
            },
            hotelFilePath,
          ),
        onProgress,
      ),
    );
  }

  if (missionFilePath) {
    documentFillTasks.push(
      trackDocumentStep(
        'mission-order',
        () =>
          fillMissionOrderTemplate(
            {
              people: missionPeople,
              tripPurpose: travel.tripPurpose,
              tripDays,
              departureDate: travel.departureDate,
              returnDate: travel.returnDate,
              transportMeans: travel.transportMeans,
              transportMeansOther: travel.transportMeansOther,
              companyName: travel.companyName,
              documentDate: travel.documentDate,
              signatoryName: travel.paymentOrderSignatory,
              signatoryPosition,
              missionRef,
              destination: travel.destinationPlace,
              issuedAtPlace: isMissionSiteId(travel.missionSite)
                ? missionOrderPlaceName(travel.missionSite)
                : '',
              language: documentLanguage,
              kind: missionKind,
            },
            missionFilePath,
          ),
        onProgress,
      ),
    );
  }

  if (flightFilePath && travel.flightBooking) {
    documentFillTasks.push(
      trackDocumentStep(
        'flight-booking',
        () =>
          fillFlightBookingTemplate(
            {
              ...travel.flightBooking!,
              employeeName: input.employeeName,
              tripPurpose: travel.tripPurpose,
              peopleCount: travel.peopleCount,
            },
            flightFilePath,
          ),
        onProgress,
      ),
    );
  }

  await Promise.all(documentFillTasks);

  const files: TravelGeneratedFile[] = [];
  if (cashFilePath) {
    files.push({
      type: 'cash-request',
      fileName: path.basename(cashFilePath),
      filePath: cashFilePath,
    });
  }
  if (tripFilePath) {
    files.push({
      type: 'trip-budget',
      fileName: path.basename(tripFilePath),
      filePath: tripFilePath,
    });
  }
  if (authFilePath) {
    files.push({
      type: 'travel-authorization',
      fileName: path.basename(authFilePath),
      filePath: authFilePath,
    });
  }
  if (hotelFilePath) {
    files.push({
      type: 'hotel-booking',
      fileName: path.basename(hotelFilePath),
      filePath: hotelFilePath,
    });
  }
  if (flightFilePath) {
    files.push({
      type: 'flight-booking',
      fileName: path.basename(flightFilePath),
      filePath: flightFilePath,
    });
  }
  if (missionFilePath) {
    files.push({
      type: 'mission-order',
      fileName: path.basename(missionFilePath),
      filePath: missionFilePath,
    });
  }

  if (pdfFilePath && files.length > 0) {
    onProgress?.({ type: 'step-start', stepId: 'travel-pdf' });
    try {
      await buildTravelPdfBundle(files, pdfFilePath);
      files.push({
        type: 'travel-pdf',
        fileName: path.basename(pdfFilePath),
        filePath: pdfFilePath,
      });
    } catch (error) {
      console.error('PDF combiné ignoré', error);
      await fs.rm(pdfFilePath, { force: true }).catch(() => undefined);
    }
    onProgress?.({ type: 'step-complete', stepId: 'travel-pdf' });
  }

  const mergedFiles: TravelGeneratedFile[] = [
    ...(existing?.files ?? []).filter((file) => !selectedSet.has(file.type)),
    ...files,
  ];
  const primary =
    mergedFiles.find((file) => file.type === 'cash-request')
    ?? mergedFiles.find((file) => file.type !== 'travel-pdf')
    ?? mergedFiles[0];

  const record: CashRequestRecord = {
    id,
    type: 'cash-request',
    createdAt,
    missionRef,
    employeeMatricule: input.employeeMatricule.trim(),
    employeeName: input.employeeName.trim(),
    employeeDepartment: travel.department || input.employeeDepartment.trim(),
    costCenter: travel.costCenter.trim(),
    requestorLine,
    objet: travel.tripPurpose,
    requestDate: travel.documentDate,
    travel: {
      ...travel,
      missionOrderKind: missionKind,
      missionPeople,
      peopleCount: Math.max(1, missionPeople.length || travel.peopleCount),
    },
    lines,
    total,
    fileName: primary?.fileName ?? '',
    filePath: primary?.filePath,
    files: mergedFiles,
    saveDirectory,
  };

  const latest = await readHistory();
  const latestIndex = latest.cashRequests.findIndex(
    (item) => item.id === id || item.missionRef?.trim() === missionRef.trim(),
  );
  if (latestIndex >= 0) {
    latest.cashRequests[latestIndex] = record;
  } else {
    latest.cashRequests.push(record);
  }
  await writeHistory(latest);
  void upsertTravelHistoryRow(record).catch(() => undefined);
  void appendMissionOrderHistoryRow(record).catch(() => undefined);
  return record;
}

/** @deprecated Utiliser createTravelDocuments */
export const createCashRequest = createTravelDocuments;

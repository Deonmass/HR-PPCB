'use client';

import Link from 'next/link';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useSearchParams } from 'next/navigation';
import EmployeePicker, { EmployeeSuggestInput, type EmployeeSelection } from '@/components/EmployeePicker';
import SaveButton from '@/components/SaveButton';
import TravelAllowanceRatesModal from '@/components/travel/TravelAllowanceRatesModal';
import TravelDocumentSelectModal from '@/components/travel/TravelDocumentSelectModal';
import TravelGenerationModal, { type GenerationStep } from '@/components/TravelGenerationModal';
import { usePermissions } from '@/contexts/PermissionContext';
import {
  ALLOWANCE_CATEGORY_OPTIONS,
  resolveAllowanceCategory,
  type EmployeeAllowanceCategory,
} from '@/lib/travel-allowance-rates';
import {
  TRAVEL_COMPANY_OPTIONS,
  applyAllowanceToBudgetLines,
  computeBudgetLineTotal,
  computeTravelBudgetTotal,
  computeTripDays,
  createDefaultBudgetLines,
  emptyBudgetLine,
  emptyFlightBookingFields,
  emptyMissionPerson,
  formatMissionTransport,
  MAX_BUDGET_LINES,
  missionTransportMode,
  syncBudgetPeople,
  todayInputDate,
  usesPerPersonBudget,
  type MissionOrderKind,
  type MissionOrderPerson,
  type TravelFormFields,
  type TripBudgetLine,
} from '@/lib/travel-form';
import {
  formatAirportOption,
  SEAT_PREFERENCE_OPTIONS,
  TRAVEL_AIRLINE_LABELS,
  TRAVEL_AIRPORTS,
} from '@/lib/travel-flight-data';
import { showError } from '@/lib/swal';
import {
  SINGLE_TRAVEL_DOCS,
  type SingleTravelDocField,
  type SingleTravelDocId,
} from '@/lib/travel-single-doc';
import {
  MISSION_SITES,
  suggestMissionSite,
  type MissionSiteId,
} from '@/lib/travel-mission-sites';
import { inferMissionSiteFromRef } from '@/lib/travel-mission-ref';
import { readTravelGenerationStream } from '@/lib/travel-generation-stream';
import type { CashRequestRecord, TravelFileType } from '@/lib/travel-types';
import type { CostCenterSetting, DepartmentSetting } from '@/lib/auth-types';
import type { Employee } from '@/lib/types';

function triggerBrowserDownload(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = fileName;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}

async function readDownloadBlob(
  response: Response,
  onFileProgress: (ratio: number) => void,
): Promise<Blob> {
  const total = Number(response.headers.get('Content-Length') || 0);
  const reader = response.body?.getReader();
  if (!reader) {
    onFileProgress(1);
    return response.blob();
  }

  const chunks: Uint8Array[] = [];
  let received = 0;
  let unknown = 8;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      chunks.push(value);
      received += value.byteLength;
    }
    if (total > 0) {
      onFileProgress(Math.min(received / total, 0.98));
    } else {
      unknown = Math.min(unknown + 6, 90);
      onFileProgress(unknown / 100);
    }
  }
  onFileProgress(1);
  const type = response.headers.get('Content-Type') || 'application/octet-stream';
  const parts = chunks.map((chunk) => {
    const copy = new Uint8Array(chunk.byteLength);
    copy.set(chunk);
    return copy.buffer;
  });
  return new Blob(parts, { type });
}

function pulseUntil(onProgress: (percent: number) => void, from: number, to: number): () => void {
  let value = from;
  const timer = setInterval(() => {
    value = Math.min(value + Math.max(1, (to - value) * 0.12), to);
    onProgress(Math.round(value));
  }, 180);
  return () => clearInterval(timer);
}

async function downloadGeneratedTravelFiles(
  record: CashRequestRecord,
  onProgress?: (percent: number) => void,
): Promise<void> {
  const files = record.files?.length
    ? record.files
    : record.fileName
      ? [{ type: 'cash-request' as const, fileName: record.fileName }]
      : [];
  if (!files.length) return;

  for (let index = 0; index < files.length; index += 1) {
    const file = files[index];
    const span = 100 / files.length;
    const start = index * span;
    const stopPulse = pulseUntil(
      (percent) => onProgress?.(percent),
      start + 4,
      start + span * 0.85,
    );
    try {
      const res = await fetch(
        `/api/travel/cash-requests/${encodeURIComponent(record.id)}/download?type=${encodeURIComponent(file.type)}`,
      );
      if (!res.ok) {
        const json = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(json.error || `Impossible de télécharger ${file.fileName}`);
      }
      const blob = await readDownloadBlob(res, (ratio) => {
        onProgress?.(Math.round(start + ratio * span));
      });
      const header = res.headers.get('Content-Disposition');
      const match = header?.match(/filename="([^"]+)"/);
      triggerBrowserDownload(blob, match?.[1] || file.fileName);
      onProgress?.(Math.round(start + span));
    } finally {
      stopPulse();
    }
    await new Promise((resolve) => setTimeout(resolve, 350));
  }
}

const BASE_GENERATION_STEPS: GenerationStep[] = [
  { id: 'cash-request', label: 'Cash Request' },
  { id: 'trip-budget', label: 'TRIP BUDGET FORM' },
  { id: 'travel-authorization', label: 'Formulaire autorisation de voyage' },
  { id: 'hotel-booking', label: 'Hotel booking form' },
  { id: 'flight-booking', label: 'FLIGHT BOOKING FORM' },
  { id: 'mission-order', label: 'Ordre de mission' },
  { id: 'travel-pdf', label: 'PDF combiné' },
];

function buildGenerationSteps(isInternational: boolean): GenerationStep[] {
  return BASE_GENERATION_STEPS.filter(
    (step) => step.id !== 'flight-booking' || isInternational,
  );
}

function resolveCostCenterValue(
  stored: string | undefined,
  costCenters: CostCenterSetting[],
  departments: DepartmentSetting[],
  departmentName?: string,
): string {
  const raw = String(stored || '').trim();
  const active = costCenters.filter((item) => item.active !== false);
  if (raw) {
    const hit = active.find(
      (item) => item.code === raw || item.name === raw || `${item.code} — ${item.name}` === raw,
    );
    return hit?.code || raw;
  }
  const departmentId = departments.find((item) => item.name === departmentName)?.id;
  const forDepartment = departmentId
    ? active.filter((item) => !item.departmentId || item.departmentId === departmentId)
    : active;
  return forDepartment[0]?.code || '';
}

function withPrimaryPerson(
  people: MissionOrderPerson[] | undefined,
  person: MissionOrderPerson,
  kind: MissionOrderKind | undefined,
): MissionOrderPerson[] {
  const next = emptyMissionPerson({
    ...people?.[0],
    ...person,
    allowanceCategory: person.allowanceCategory || people?.[0]?.allowanceCategory || 'others',
  });
  if (kind === 'collectif') return [next, ...(people ?? []).slice(1)];
  return [next];
}

function listedMissionPeople(
  travel: TravelFormFields,
  employee?: { nom?: string; matricule?: string } | null,
): MissionOrderPerson[] {
  if (travel.missionPeople?.length) {
    return travel.missionPeople.map((person) => emptyMissionPerson(person));
  }
  return [
    emptyMissionPerson({
      name: employee?.nom ?? '',
      matricule: employee?.matricule ?? '',
      position: travel.position,
    }),
  ];
}

function partyStateFromPeople(
  prev: TravelFormFields,
  people: MissionOrderPerson[],
  kind?: MissionOrderKind,
  employee?: { nom?: string; matricule?: string } | null,
): Pick<TravelFormFields, 'missionPeople' | 'peopleCount' | 'missionOrderKind' | 'budgetPeople' | 'budgetLines'> {
  const nextKind: MissionOrderKind = kind
    ?? (people.length > 1 ? 'collectif' : 'individuel');
  const nextPeople = nextKind === 'individuel' ? people.slice(0, 1) : people;
  const peopleCount = Math.max(1, nextPeople.length);
  const budgetPeople = syncBudgetPeople(
    prev.budgetPeople,
    peopleCount,
    prev.budgetLines,
    {
      name: nextPeople[0]?.name || employee?.nom || '',
      matricule: nextPeople[0]?.matricule || employee?.matricule || '',
      allowanceCategory: nextPeople[0]?.allowanceCategory,
    },
    nextPeople,
  );
  return {
    missionPeople: nextPeople,
    peopleCount,
    missionOrderKind: nextKind,
    budgetPeople: usesPerPersonBudget(peopleCount) ? budgetPeople : undefined,
    budgetLines: budgetPeople[0]?.budgetLines ?? prev.budgetLines,
  };
}

function createInitialTravelForm(): TravelFormFields {
  return {
    position: '',
    department: '',
    tripPurpose: '',
    costCenter: '',
    documentDate: '',
    departureDate: '',
    departurePlace: '',
    destinationPlace: '',
    returnDate: '',
    peopleCount: 1,
    companyName: TRAVEL_COMPANY_OPTIONS[0],
    departmentToWorkWith: '',
    contactPerson: '',
    transportMeans: '',
    paymentOrderSignatory: '',
    budgetLines: createDefaultBudgetLines(),
    isInternationalTravel: false,
    flightBooking: emptyFlightBookingFields(),
    missionSite: undefined,
    missionCategory: '',
    missionType: '',
    missionObservation: '',
    documentLanguage: 'fr',
    missionOrderKind: 'individuel',
    missionPeople: [],
    transportMeansOther: '',
  };
}

export interface TravelFormPersonPrefill {
  id: string;
  role: 'passenger' | 'driver';
  label: string;
  employee: EmployeeSelection;
  travel?: Partial<TravelFormFields>;
  skipPaymentSignatory?: boolean;
}

export interface TravelFormPrefill {
  employee?: EmployeeSelection | null;
  travel?: Partial<TravelFormFields>;
  skipPaymentSignatory?: boolean;
  people?: TravelFormPersonPrefill[];
}

interface EtablirTravelFormProps {
  /** Mode « document unique » : le formulaire est réduit aux champs requis. */
  singleDoc?: SingleTravelDocId;
  /** Données initiales (ex. voyage charroi). */
  prefill?: TravelFormPrefill;
  /** Masque l’en-tête page (usage en modal). */
  compact?: boolean;
  /** Si fourni, les onglets passager / chauffeur sont rendus dans cet élément (header du modal). */
  tabsHost?: HTMLElement | null;
}

export default function EtablirTravelForm({
  singleDoc,
  prefill,
  compact = false,
  tabsHost,
}: EtablirTravelFormProps = {}) {
  const searchParams = useSearchParams();
  const { can } = usePermissions();
  const docConfig = singleDoc ? SINGLE_TRAVEL_DOCS[singleDoc] : null;
  const editRef = searchParams.get('ref')?.trim() ?? '';
  const permittedSites = useMemo(() => {
    const fromMenus = MISSION_SITES.filter(
      (site) => can(site.menuId, 'view') || can(site.menuId, 'create'),
    );
    if (fromMenus.length) return fromMenus;
    if (can('travel.etablir', 'view') || can('travel.etablir', 'create')) {
      return [...MISSION_SITES];
    }
    return [];
  }, [can]);
  const editLoadedRef = useRef(false);
  const prefillAppliedRef = useRef(false);
  const [peopleTabs, setPeopleTabs] = useState<TravelFormPersonPrefill[]>(prefill?.people ?? []);
  const [activePersonId, setActivePersonId] = useState(prefill?.people?.[0]?.id ?? '');
  const [skipPaymentSignatory, setSkipPaymentSignatory] = useState(
    Boolean(prefill?.skipPaymentSignatory || prefill?.people?.[0]?.skipPaymentSignatory),
  );

  const [employees, setEmployees] = useState<Employee[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const [employee, setEmployee] = useState<EmployeeSelection | null>(null);
  const [travel, setTravel] = useState<TravelFormFields>(createInitialTravelForm);
  const [budgetPersonIndex, setBudgetPersonIndex] = useState(0);

  const siteMenuId = MISSION_SITES.find((item) => item.id === travel.missionSite)?.menuId;
  const canSubmit = Boolean(
    travel.missionSite
      && (editRef
        ? can('travel.etablir', 'edit') || (siteMenuId ? can(siteMenuId, 'edit') : false)
        : can('travel.etablir', 'create') || (siteMenuId ? can(siteMenuId, 'create') : false)),
  );

  const [genOpen, setGenOpen] = useState(false);
  const [genComplete, setGenComplete] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [downloadProgress, setDownloadProgress] = useState(0);
  const [genError, setGenError] = useState<string | null>(null);
  const [genProgress, setGenProgress] = useState<number[]>([]);
  const [genActiveStep, setGenActiveStep] = useState(0);
  const [selectDocsOpen, setSelectDocsOpen] = useState(false);
  const [selectedDocIds, setSelectedDocIds] = useState<string[]>([]);
  const [allowanceModalOpen, setAllowanceModalOpen] = useState(false);
  const [missionRef, setMissionRef] = useState('');
  const missionRefEditedRef = useRef(false);
  const [settingsDepartments, setSettingsDepartments] = useState<DepartmentSetting[]>([]);
  const [costCenters, setCostCenters] = useState<CostCenterSetting[]>([]);
  const stepTimersRef = useRef<Map<number, ReturnType<typeof setInterval>>>(new Map());

  const generationSteps = useMemo(
    () => buildGenerationSteps(Boolean(travel.isInternationalTravel)),
    [travel.isInternationalTravel],
  );
  const activeGenerationSteps = useMemo(() => {
    if (!selectedDocIds.length) return generationSteps;
    return generationSteps.filter((step) => selectedDocIds.includes(step.id));
  }, [generationSteps, selectedDocIds]);

  /** Employé issu de la base (suggestion) vs saisie libre. */
  const isKnownEmployee = Boolean(employee?.matricule);

  /** Mode document unique : n'afficher que les champs requis par le document. */
  const showField = (field: SingleTravelDocField) =>
    !docConfig || docConfig.fields.includes(field);

  /** Cash Request seul : lignes en montants directs (pas de × pers. × jours). */
  const cashMode = docConfig?.id === 'cash-request';

  const paramDepartmentNames = useMemo(
    () => settingsDepartments.map((item) => item.name).filter(Boolean),
    [settingsDepartments],
  );
  const availableCostCenters = useMemo(() => {
    const activeCenters = costCenters.filter((item) => item.active !== false);
    if (!travel.department) return activeCenters;
    const departmentId = settingsDepartments.find((item) => item.name === travel.department)?.id;
    if (!departmentId) return activeCenters;
    return activeCenters.filter(
      (item) => !item.departmentId || item.departmentId === departmentId,
    );
  }, [costCenters, settingsDepartments, travel.department]);
  const tripDays = useMemo(
    () => computeTripDays(travel.departureDate, travel.returnDate),
    [travel.departureDate, travel.returnDate],
  );
  const perPersonBudget = !cashMode
    && showField('peopleCount')
    && showField('budget')
    && usesPerPersonBudget(travel.peopleCount);
  const budgetPeople = useMemo(
    () => (perPersonBudget
      ? syncBudgetPeople(
          travel.budgetPeople,
          travel.peopleCount,
          travel.budgetLines,
          {
            name: employee?.nom ?? '',
            matricule: employee?.matricule ?? '',
            allowanceCategory: travel.missionPeople?.[0]?.allowanceCategory,
          },
          travel.missionPeople,
        )
      : []),
    [
      employee?.matricule,
      employee?.nom,
      perPersonBudget,
      travel.budgetLines,
      travel.budgetPeople,
      travel.missionPeople,
      travel.peopleCount,
    ],
  );
  const activeBudgetIndex = Math.min(
    budgetPersonIndex,
    Math.max(0, budgetPeople.length - 1),
  );
  const shownBudgetLines = perPersonBudget
    ? (budgetPeople[activeBudgetIndex]?.budgetLines ?? [])
    : travel.budgetLines;
  const budgetTotal = useMemo(() => {
    if (perPersonBudget) {
      return budgetPeople.reduce(
        (sum, person) => sum + person.budgetLines.reduce(
          (lineSum, line) => lineSum + computeBudgetLineTotal(line.amount, 1, tripDays),
          0,
        ),
        0,
      );
    }
    return computeTravelBudgetTotal(travel, tripDays);
  }, [budgetPeople, perPersonBudget, travel, tripDays]);
  /** Total en montants directs (mode Cash Request seul). */
  const cashTotal = useMemo(
    () => travel.budgetLines.reduce((sum, line) => sum + (Number(line.amount) || 0), 0),
    [travel.budgetLines],
  );

  const patchTravel = (patch: Partial<TravelFormFields>) => {
    setTravel((prev) => ({ ...prev, ...patch }));
  };

  const persistActivePerson = (nextEmployee = employee, nextTravel = travel) => {
    if (!activePersonId) return;
    setPeopleTabs((prev) => prev.map((person) => (
      person.id === activePersonId
        ? {
            ...person,
            employee: nextEmployee ?? person.employee,
            travel: nextTravel,
          }
        : person
    )));
  };

  const switchPerson = (id: string) => {
    if (id === activePersonId) return;
    persistActivePerson();
    const next = peopleTabs.find((person) => person.id === id);
    if (!next) return;
    setActivePersonId(id);
    setEmployee(next.employee);
    setSkipPaymentSignatory(Boolean(next.skipPaymentSignatory));
    const travelPrefill = next.travel;
    if (travelPrefill) {
      setTravel((prev) => ({
        ...createInitialTravelForm(),
        ...prev,
        ...travelPrefill,
        contactPerson: travelPrefill.contactPerson ?? '',
        budgetLines: travelPrefill.budgetLines?.length ? travelPrefill.budgetLines : prev.budgetLines,
        flightBooking: travelPrefill.flightBooking ?? prev.flightBooking,
      }));
    }
  };

  const handleEmployeeChange = (selection: EmployeeSelection | null) => {
    setEmployee(selection);
    if (!selection) {
      setTravel((prev) => {
        const rest = (prev.missionPeople ?? []).slice(1);
        const people = rest.length
          ? rest
          : [emptyMissionPerson({ position: '', allowanceCategory: 'others' })];
        return {
          ...prev,
          department: '',
          position: '',
          ...partyStateFromPeople(prev, people, prev.missionOrderKind, null),
        };
      });
      return;
    }

    // Saisie libre (hors suggestions) : position / département éditables.
    if (!selection.matricule) {
      setTravel((prev) => {
        const people = withPrimaryPerson(
          prev.missionPeople,
          { name: selection.nom, matricule: '', position: prev.position },
          prev.missionOrderKind,
        );
        return {
          ...prev,
          department: selection.departement || prev.department,
          position: prev.position,
          ...partyStateFromPeople(prev, people, prev.missionOrderKind, selection),
        };
      });
      return;
    }

    const full = employees.find((item) => item.matricule === selection.matricule);
    const position = full?.jobTitle?.trim() || '';
    const category = resolveAllowanceCategory({
      jobTitle: full?.jobTitle,
      grade: full?.grade,
      position,
    });
    const suggested = suggestMissionSite(full);
    const nextSite =
      permittedSites.some((site) => site.id === suggested)
        ? suggested
        : permittedSites[0]?.id;
    const costCenter = resolveCostCenterValue(
      full?.centreCout,
      costCenters,
      settingsDepartments,
      selection.departement || full?.departement,
    );
    setTravel((prev) => {
      const people = withPrimaryPerson(
        prev.missionPeople,
        {
          name: selection.nom,
          matricule: selection.matricule,
          position: position || prev.position,
          allowanceCategory: category,
        },
        prev.missionOrderKind,
      );
      const next = partyStateFromPeople(prev, people, prev.missionOrderKind, selection);
      const budgetLines = applyAllowanceToBudgetLines(next.budgetLines, category);
      return {
        ...prev,
        department: selection.departement,
        position: position || prev.position,
        ...next,
        budgetLines,
        budgetPeople: next.budgetPeople?.map((person, index) => (
          index === 0 ? { ...person, allowanceCategory: category, budgetLines } : person
        )),
        costCenter: costCenter || prev.costCenter,
        missionSite: prev.missionSite || nextSite,
        flightBooking: {
          ...(prev.flightBooking ?? emptyFlightBookingFields()),
          passportFullName: prev.flightBooking?.passportFullName || selection.nom,
        },
      };
    });
  };

  const loadMissionRef = useCallback(async (site?: MissionSiteId, date?: string) => {
    if (!site) {
      setMissionRef('');
      return;
    }
    try {
      const params = new URLSearchParams({ site });
      if (date) params.set('date', date);
      const res = await fetch(`/api/travel/mission-ref?${params.toString()}`);
      const json = (await res.json()) as { ref?: string };
      if (!missionRefEditedRef.current) {
        setMissionRef(res.ok && json.ref ? json.ref : '');
      }
    } catch {
      if (!missionRefEditedRef.current) setMissionRef('');
    }
  }, []);

  const loadSettingsParams = useCallback(async () => {
    try {
      const [deptRes, centersRes] = await Promise.all([
        fetch('/api/settings/departments'),
        fetch('/api/settings/cost-centers'),
      ]);
      const deptJson = (await deptRes.json()) as DepartmentSetting[];
      const centersJson = (await centersRes.json()) as CostCenterSetting[];
      setSettingsDepartments(Array.isArray(deptJson) ? deptJson : []);
      setCostCenters(Array.isArray(centersJson) ? centersJson : []);
    } catch {
      setSettingsDepartments([]);
      setCostCenters([]);
    }
  }, []);

  const loadEmployees = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/employees');
      const data = (await res.json()) as Employee[];
      setEmployees(Array.isArray(data) ? data : []);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    setTravel((prev) => ({
      ...prev,
      documentDate: prev.documentDate || todayInputDate(),
    }));
    loadEmployees();
    loadSettingsParams();
  }, [loadEmployees, loadSettingsParams, editRef]);

  useEffect(() => {
    if (editRef) return;
    if (!travel.missionSite && permittedSites.length === 1) {
      const onlySite = permittedSites[0].id;
      setTravel((prev) => (prev.missionSite ? prev : { ...prev, missionSite: onlySite }));
      return;
    }
    if (travel.missionSite) {
      void loadMissionRef(travel.missionSite, travel.documentDate);
    }
  }, [editRef, travel.missionSite, travel.documentDate, permittedSites, loadMissionRef]);

  useEffect(() => {
    if (editRef || prefillAppliedRef.current || loading || !prefill) return;
    prefillAppliedRef.current = true;
    const people = prefill.people?.length ? prefill.people : [];
    if (people.length) setPeopleTabs(people);
    const first = people[0];
    const sourceEmployee = first?.employee || prefill.employee;
    const sourceTravel = first?.travel || prefill.travel;
    setSkipPaymentSignatory(Boolean(first?.skipPaymentSignatory || prefill.skipPaymentSignatory));
    if (first?.id) setActivePersonId(first.id);
    if (sourceEmployee) setEmployee(sourceEmployee);
    if (sourceTravel) {
      setTravel((prev) => ({
        ...prev,
        ...sourceTravel,
        contactPerson: sourceTravel.contactPerson ?? '',
        budgetLines: sourceTravel.budgetLines?.length
          ? sourceTravel.budgetLines
          : prev.budgetLines,
        flightBooking: sourceTravel.flightBooking ?? prev.flightBooking,
      }));
    }
  }, [editRef, loading, prefill]);

  useEffect(() => {
    if (!costCenters.length) return;
    setTravel((prev) => {
      if (prev.costCenter.trim()) {
        return {
          ...prev,
          costCenter: resolveCostCenterValue(
            prev.costCenter,
            costCenters,
            settingsDepartments,
            prev.department,
          ) || prev.costCenter,
        };
      }
      const full = employee?.matricule
        ? employees.find((item) => item.matricule === employee.matricule)
        : undefined;
      const next = resolveCostCenterValue(
        full?.centreCout,
        costCenters,
        settingsDepartments,
        prev.department || employee?.departement || full?.departement,
      );
      return next ? { ...prev, costCenter: next } : prev;
    });
  }, [costCenters, employee, employees, settingsDepartments]);

  useEffect(() => {
    if (!editRef || editLoadedRef.current || loading) return;
    editLoadedRef.current = true;

    void (async () => {
      try {
        const res = await fetch(
          `/api/travel/cash-requests/by-ref/${encodeURIComponent(editRef)}`,
        );
        const json = (await res.json()) as CashRequestRecord & { error?: string };
        if (!res.ok) {
          await showError(json.error || 'Mission introuvable');
          return;
        }

        setEmployee({
          matricule: json.employeeMatricule,
          nom: json.employeeName,
          departement: json.employeeDepartment,
        });

        if (json.travel) {
          const loaded = {
            ...createInitialTravelForm(),
            ...json.travel,
            missionSite:
              json.travel.missionSite
              || inferMissionSiteFromRef(json.missionRef || '')
              || undefined,
            budgetLines: json.travel.budgetLines?.length
              ? json.travel.budgetLines
              : createDefaultBudgetLines(),
            flightBooking: json.travel.flightBooking ?? emptyFlightBookingFields(),
          };
          const employeeSeed = {
            nom: json.employeeName,
            matricule: json.employeeMatricule,
          };
          const people = listedMissionPeople(loaded, employeeSeed);
          setTravel({
            ...loaded,
            ...partyStateFromPeople(loaded, people, loaded.missionOrderKind, employeeSeed),
          });
        }

        if (json.missionRef) {
          missionRefEditedRef.current = true;
          setMissionRef(json.missionRef);
        }
      } catch {
        await showError('Impossible de charger la mission');
      }
    })();
  }, [editRef, loading]);

  useEffect(() => {
    return () => {
      stepTimersRef.current.forEach((timer) => clearInterval(timer));
      stepTimersRef.current.clear();
    };
  }, []);

  const stopAllStepProgress = () => {
    stepTimersRef.current.forEach((timer) => clearInterval(timer));
    stepTimersRef.current.clear();
  };

  const startStepProgress = (stepIndex: number) => {
    if (stepIndex < 0 || stepTimersRef.current.has(stepIndex)) return;

    const timer = setInterval(() => {
      setGenProgress((prev) => {
        const next = [...prev];
        const current = next[stepIndex] ?? 0;
        if (current >= 92) return prev;
        next[stepIndex] = Math.min(current + 2, 92);
        return next;
      });
      setGenActiveStep(stepIndex);
    }, 80);

    stepTimersRef.current.set(stepIndex, timer);
  };

  const completeStepProgress = (stepIndex: number) => {
    const timer = stepTimersRef.current.get(stepIndex);
    if (timer) {
      clearInterval(timer);
      stepTimersRef.current.delete(stepIndex);
    }

    setGenProgress((prev) => {
      const next = [...prev];
      next[stepIndex] = 100;
      return next;
    });
  };

  const findStepIndex = (stepId: string, steps: GenerationStep[]) =>
    steps.findIndex((step) => step.id === stepId);

  const updateBudgetPeople = (
    prev: TravelFormFields,
    recipe: (people: ReturnType<typeof syncBudgetPeople>) => ReturnType<typeof syncBudgetPeople>,
  ): TravelFormFields => {
    const people = recipe(syncBudgetPeople(prev.budgetPeople, prev.peopleCount, prev.budgetLines, {
      name: employee?.nom ?? '',
      matricule: employee?.matricule ?? '',
    }));
    return {
      ...prev,
      budgetPeople: people,
      budgetLines: people[0]?.budgetLines ?? prev.budgetLines,
    };
  };

  const updateBudgetLine = (index: number, patch: Partial<TripBudgetLine>) => {
    setTravel((prev) => {
      if (!usesPerPersonBudget(prev.peopleCount) || cashMode) {
        return {
          ...prev,
          budgetLines: prev.budgetLines.map((line, i) => (i === index ? { ...line, ...patch } : line)),
        };
      }
      return updateBudgetPeople(prev, (people) => people.map((person, personIndex) => (
        personIndex === activeBudgetIndex
          ? {
              ...person,
              budgetLines: person.budgetLines.map((line, lineIndex) => (
                lineIndex === index ? { ...line, ...patch } : line
              )),
            }
          : person
      )));
    });
  };

  const addBudgetLine = () => {
    const currentLength = perPersonBudget
      ? (budgetPeople[activeBudgetIndex]?.budgetLines.length ?? 0)
      : travel.budgetLines.length;
    if (currentLength >= MAX_BUDGET_LINES) return;
    setTravel((prev) => {
      if (!usesPerPersonBudget(prev.peopleCount) || cashMode) {
        return { ...prev, budgetLines: [...prev.budgetLines, emptyBudgetLine()] };
      }
      return updateBudgetPeople(prev, (people) => people.map((person, personIndex) => (
        personIndex === activeBudgetIndex
          ? { ...person, budgetLines: [...person.budgetLines, emptyBudgetLine()] }
          : person
      )));
    });
  };

  const removeBudgetLine = (index: number) => {
    const currentLength = perPersonBudget
      ? (budgetPeople[activeBudgetIndex]?.budgetLines.length ?? 0)
      : travel.budgetLines.length;
    if (currentLength <= 1) return;
    setTravel((prev) => {
      if (!usesPerPersonBudget(prev.peopleCount) || cashMode) {
        return { ...prev, budgetLines: prev.budgetLines.filter((_, i) => i !== index) };
      }
      return updateBudgetPeople(prev, (people) => people.map((person, personIndex) => (
        personIndex === activeBudgetIndex
          ? { ...person, budgetLines: person.budgetLines.filter((_, lineIndex) => lineIndex !== index) }
          : person
      )));
    });
  };

  const updateBudgetPerson = (index: number, patch: { name?: string; matricule?: string }) => {
    setTravel((prev) => {
      const nextBudget = updateBudgetPeople(prev, (people) => people.map((person, personIndex) => (
        personIndex === index ? { ...person, ...patch } : person
      )));
      const roster = listedMissionPeople(nextBudget, employee).map((person, personIndex) => (
        personIndex === index
          ? { ...person, name: patch.name ?? person.name, matricule: patch.matricule ?? person.matricule }
          : person
      ));
      return {
        ...nextBudget,
        missionPeople: roster,
        peopleCount: Math.max(1, roster.length),
      };
    });
  };

  const applyPartyPeople = (
    recipe: (people: MissionOrderPerson[]) => MissionOrderPerson[],
    kind?: MissionOrderKind,
  ) => {
    setTravel((prev) => {
      const current = listedMissionPeople(prev, employee);
      const people = recipe(current);
      return {
        ...prev,
        ...partyStateFromPeople(prev, people, kind ?? prev.missionOrderKind, employee),
        position: people[0]?.position ?? prev.position,
      };
    });
  };

  const setPersonAllowance = (index: number, category: EmployeeAllowanceCategory) => {
    setBudgetPersonIndex(index);
    setTravel((prev) => {
      const people = listedMissionPeople(prev, employee).map((person, personIndex) => (
        personIndex === index ? { ...person, allowanceCategory: category } : person
      ));
      const peopleCount = Math.max(1, people.length);
      const sourceLines = usesPerPersonBudget(peopleCount)
        ? (prev.budgetPeople?.[index]?.budgetLines ?? prev.budgetLines)
        : (index === 0 ? prev.budgetLines : prev.budgetPeople?.[index]?.budgetLines ?? prev.budgetLines);
      const lines = applyAllowanceToBudgetLines(sourceLines, category);
      const synced = syncBudgetPeople(
        prev.budgetPeople,
        peopleCount,
        index === 0 ? lines : prev.budgetLines,
        {
          name: people[0]?.name || employee?.nom || '',
          matricule: people[0]?.matricule || employee?.matricule || '',
          allowanceCategory: people[0]?.allowanceCategory,
        },
        people,
      ).map((person, personIndex) => (
        personIndex === index
          ? { ...person, allowanceCategory: category, budgetLines: lines }
          : person
      ));
      return {
        ...prev,
        missionPeople: people,
        peopleCount,
        budgetLines: index === 0 ? lines : (synced[0]?.budgetLines ?? prev.budgetLines),
        budgetPeople: usesPerPersonBudget(peopleCount) ? synced : undefined,
      };
    });
  };

  const stopProgressAnimation = () => {
    stopAllStepProgress();
  };

  const startProgressAnimation = (stepCount: number) => {
    stopAllStepProgress();
    setGenProgress(Array.from({ length: stepCount }, () => 0));
    setGenActiveStep(0);
  };

  const patchFlightBooking = (patch: Partial<NonNullable<TravelFormFields['flightBooking']>>) => {
    setTravel((prev) => ({
      ...prev,
      flightBooking: { ...(prev.flightBooking ?? emptyFlightBookingFields()), ...patch },
    }));
  };

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();

    if (!employee?.nom.trim()) {
      await showError('Sélectionnez ou saisissez un employé');
      return;
    }

    if (!travel.missionSite) {
      await showError('Sélectionnez le site d’émission de l’ordre de mission');
      return;
    }

    if (!isKnownEmployee) {
      if (showField('position') && !travel.position.trim()) {
        await showError('Renseignez la position');
        return;
      }
      if (!travel.department.trim()) {
        await showError('Renseignez le département');
        return;
      }
    }

    if (showField('costCenter') && !travel.costCenter.trim()) {
      await showError('Renseignez le centre de coût');
      return;
    }

    if (showField('signatory') && !skipPaymentSignatory && !travel.paymentOrderSignatory.trim()) {
      await showError(
        docConfig?.id === 'mission-order'
          ? 'Renseignez le signataire de l’ordre de mission'
          : 'Renseignez le signataire de l’ordre de paiement',
      );
      return;
    }

    if (docConfig?.id === 'mission-order' && !travel.destinationPlace.trim()) {
      await showError('Renseignez la destination');
      return;
    }

    if (showField('transportMeans') && !formatMissionTransport(travel.transportMeans, travel.transportMeansOther, 'fr')) {
      await showError(
        missionTransportMode(travel.transportMeans) === 'other'
          ? 'Précisez le moyen de transport'
          : 'Renseignez le moyen de transport',
      );
      return;
    }

    if (showField('missionPeople') && !missionRef.trim()) {
      await showError('Renseignez le numéro d’ordre de mission');
      return;
    }

    if (perPersonBudget) {
      const missing = budgetPeople.findIndex((person) => !person.name.trim());
      if (missing >= 0) {
        await showError(`Indiquez le nom de la personne ${missing + 1}`);
        return;
      }
    }

    if (showField('missionPeople') && travel.missionOrderKind === 'collectif') {
      const named = (travel.missionPeople ?? []).filter((person) => person.name.trim());
      if (named.length < 2) {
        await showError('Un ordre de mission collectif requiert au moins deux agents');
        return;
      }
    }

    if (!docConfig && travel.isInternationalTravel) {
      const flight = travel.flightBooking ?? emptyFlightBookingFields();
      if (!flight.passportFullName.trim()) {
        await showError('Renseignez le nom complet tel qu\'inscrit sur le passeport');
        return;
      }
      if (!flight.nearestAirport.trim()) {
        await showError('Renseignez l\'aéroport le plus proche');
        return;
      }
      if (!flight.carrier.trim()) {
        await showError('Renseignez la compagnie aérienne');
        return;
      }
    }

    if (docConfig) {
      void runGeneration([docConfig.id]);
      return;
    }

    setSelectDocsOpen(true);
  };

  const runGeneration = async (docIds: string[]) => {
    if (!employee) return;

    const steps = generationSteps.filter((step) => docIds.includes(step.id));
    if (!steps.length) {
      await showError('Sélectionnez au moins un fichier à générer');
      return;
    }

    const contentIds = docIds.filter((id) => id !== 'travel-pdf');
    if (docIds.includes('travel-pdf') && contentIds.length === 0) {
      await showError('Le PDF combiné nécessite au moins un autre document');
      return;
    }

    setSelectDocsOpen(false);
    setSelectedDocIds(docIds);
    setSaving(true);
    setGenOpen(true);
    setGenComplete(false);
    setDownloading(false);
    setDownloadProgress(0);
    setGenError(null);
    startProgressAnimation(steps.length);

    // Mode document unique : ne transmettre que les données utiles au document.
    const missionPeople = (travel.missionPeople ?? []).filter((person) => person.name.trim());
    const resolvedMissionPeople = missionPeople.length
      ? (travel.missionOrderKind === 'collectif' ? missionPeople : missionPeople.slice(0, 1))
      : [{ name: employee.nom, matricule: employee.matricule, position: travel.position }];
    const travelPayload: TravelFormFields = docConfig
      ? {
          ...travel,
          missionPeople: resolvedMissionPeople,
          peopleCount: travel.missionOrderKind === 'collectif'
            ? Math.max(1, resolvedMissionPeople.length)
            : travel.peopleCount,
          isInternationalTravel: false,
          flightBooking: undefined,
          budgetLines: docConfig.fields.includes('budget')
            ? travel.budgetLines
            : [{ label: 'N/A', amount: 0 }],
          budgetPeople: docConfig.fields.includes('budget') && usesPerPersonBudget(travel.peopleCount)
            ? budgetPeople
            : undefined,
          // Cash Request seul : montants directs (1 personne × 1 jour),
          // les dates de voyage ne sont pas demandées par le document.
          ...(cashMode
            ? {
                peopleCount: 1,
                departureDate: travel.documentDate,
                returnDate: travel.documentDate,
              }
            : {}),
        }
      : {
          ...travel,
          missionPeople: resolvedMissionPeople,
          peopleCount: travel.missionOrderKind === 'collectif'
            ? Math.max(1, resolvedMissionPeople.length)
            : travel.peopleCount,
          budgetPeople: usesPerPersonBudget(travel.peopleCount) ? budgetPeople : undefined,
        };

    try {
      const res = await fetch('/api/travel/cash-requests/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          employeeMatricule: employee.matricule,
          employeeName: employee.nom,
          employeeDepartment: travel.department || employee.departement,
          travel: travelPayload,
          selectedDocuments: docIds as TravelFileType[],
          skipPaymentSignatory,
          missionRef: missionRef.trim(),
        }),
      });

      if (!res.ok) {
        const json = (await res.json().catch(() => ({}))) as { error?: string };
        stopProgressAnimation();
        setGenError(json.error || 'Erreur lors de la génération');
        setGenProgress(Array.from({ length: steps.length }, () => 0));
        await showError(json.error || 'Erreur lors de la génération');
        return;
      }

      let generatedRecord: CashRequestRecord | undefined;
      let streamError: string | null = null;

      await readTravelGenerationStream(res, (event) => {
        if (event.type === 'step-start') {
          const stepIndex = findStepIndex(event.stepId, steps);
          if (stepIndex >= 0) startStepProgress(stepIndex);
          return;
        }

        if (event.type === 'step-complete') {
          const stepIndex = findStepIndex(event.stepId, steps);
          if (stepIndex >= 0) completeStepProgress(stepIndex);
          return;
        }

        if (event.type === 'error') {
          streamError = event.message;
          return;
        }

        if (event.type === 'done') {
          generatedRecord = event.record;
        }
      });

      stopProgressAnimation();

      if (streamError) {
        setGenError(streamError);
        setGenProgress(Array.from({ length: steps.length }, () => 0));
        await showError(streamError);
        return;
      }

      if (!generatedRecord) {
        setGenError('Erreur lors de la génération');
        setGenProgress(Array.from({ length: steps.length }, () => 0));
        await showError('Erreur lors de la génération');
        return;
      }

      setGenProgress(Array.from({ length: steps.length }, () => 100));
      setGenActiveStep(steps.length - 1);
      setDownloading(true);
      setDownloadProgress(0);

      try {
        await downloadGeneratedTravelFiles(generatedRecord, setDownloadProgress);
        setDownloadProgress(100);
        setGenComplete(true);
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Téléchargement impossible';
        setGenError(message);
        await showError(message);
      } finally {
        setDownloading(false);
      }

      if (generatedRecord.missionRef) {
        missionRefEditedRef.current = true;
        setMissionRef(generatedRecord.missionRef);
      }
    } catch {
      stopProgressAnimation();
      setGenError('Erreur réseau');
      setGenProgress([]);
      await showError('Erreur réseau');
    } finally {
      setSaving(false);
    }
  };

  const closeGenerationModal = () => {
    setGenOpen(false);
    setGenComplete(false);
    setDownloading(false);
    setDownloadProgress(0);
    setGenError(null);
    setGenProgress([]);
  };

  const airportSuggestions = useMemo(
    () => TRAVEL_AIRPORTS.map(formatAirportOption),
    [],
  );
  const airlineSuggestions = TRAVEL_AIRLINE_LABELS;

  if (loading) return <div className="loading">Chargement...</div>;

  const peopleTabsBar = peopleTabs.length > 1 ? (
    <div className="tabs header-tabs header-tabs-compact travel-people-tabs">
      {peopleTabs.map((person) => (
        <button
          key={person.id}
          type="button"
          className={`tab-btn tab-btn-sm${activePersonId === person.id ? ' active' : ''}`}
          onClick={() => switchPerson(person.id)}
        >
          {person.role === 'driver' ? `Chauffeur — ${person.label}` : person.label}
        </button>
      ))}
    </div>
  ) : null;
  const peopleTabsNode = peopleTabsBar
    ? (tabsHost ? createPortal(peopleTabsBar, tabsHost) : tabsHost === null ? null : peopleTabsBar)
    : null;

  const missionKind: MissionOrderKind = travel.missionOrderKind === 'collectif' ? 'collectif' : 'individuel';
  const missionRows = listedMissionPeople(travel, employee)
    .slice(0, missionKind === 'individuel' ? 1 : undefined);
  const showPeopleTable = showField('peopleCount') || showField('missionPeople');

  const align = (slot: string) => (docConfig?.id === 'mission-order' ? ` mo-${slot}` : '');
  const isMissionOrder = docConfig?.id === 'mission-order';

  const updateMissionPerson = (index: number, patch: Partial<MissionOrderPerson>) => {
    applyPartyPeople((people) => {
      const base = people.length ? [...people] : missionRows;
      const current = base[index] ?? emptyMissionPerson();
      base[index] = { ...current, ...patch };
      return base;
    });
  };

  const signatoryField = showField('signatory') && !skipPaymentSignatory ? (
    <div className={`form-group${align('signatory')}`}>
      <label htmlFor="paymentOrderSignatory">
        {isMissionOrder ? 'Signataire de l’ordre de mission' : 'Signataire de l’ordre de paiement'}
      </label>
      <EmployeeSuggestInput
        id="paymentOrderSignatory"
        employees={employees}
        value={travel.paymentOrderSignatory}
        onChange={(value) => patchTravel({ paymentOrderSignatory: value })}
        placeholder="Rechercher un agent"
        required
      />
    </div>
  ) : null;

  return (
    <div className="cash-request-page">
      {!docConfig && !compact && (
        <div className="cash-request-sticky">
          <div className="page-header page-header-with-tabs">
            <div>
              <h2>{missionRef || 'Cash request — Documents de voyage'}</h2>
              <p>
                {missionRef
                  ? 'Ordre de mission · Informations voyage et génération des fichiers'
                  : 'Informations voyage et génération des fichiers'}
              </p>
            </div>
            <div className="travel-history-header-actions">
              <Link href="/documents" className="btn btn-secondary btn-sm" prefetch={false}>
                ← Documents
              </Link>
              <div className="tabs header-tabs header-tabs-dashboard header-tabs-compact">
                <button type="button" className="tab-btn tab-btn-sm tab-btn-dashboard active">
                  Formulaire
                </button>
                <Link
                  href="/documents-voyage/historique"
                  className="tab-btn tab-btn-sm tab-btn-dashboard"
                  prefetch={false}
                >
                  Documents émis
                </Link>
              </div>
            </div>
          </div>
        </div>
      )}

      <div className="panel cash-request-panel">
        {peopleTabsNode}
        <form onSubmit={handleSubmit}>
          {showField('missionPeople') && (
            <div className="mission-order-lead">
              {showField('documentLanguage') && (
                <div className="form-group">
                  <label htmlFor="documentLanguage">Langue du document</label>
                  <select
                    id="documentLanguage"
                    value={travel.documentLanguage === 'en' ? 'en' : 'fr'}
                    onChange={(e) => patchTravel({
                      documentLanguage: e.target.value === 'en' ? 'en' : 'fr',
                    })}
                  >
                    <option value="fr">Français</option>
                    <option value="en">English</option>
                  </select>
                </div>
              )}
              {showField('missionOrderKind') && (
                <div className="form-group">
                  <label htmlFor="missionOrderKind">Type d&apos;OM</label>
                  <select
                    id="missionOrderKind"
                    value={missionKind}
                    onChange={(e) => {
                      const nextKind: MissionOrderKind = e.target.value === 'collectif' ? 'collectif' : 'individuel';
                      setTravel((prev) => {
                        const current = listedMissionPeople(prev, employee);
                        const people = nextKind === 'individuel'
                          ? current.slice(0, 1)
                          : (current.length >= 2
                            ? current
                            : [...current, emptyMissionPerson()]);
                        return {
                          ...prev,
                          ...partyStateFromPeople(prev, people, nextKind, employee),
                        };
                      });
                    }}
                  >
                    <option value="individuel">Individuel</option>
                    <option value="collectif">Collectif</option>
                  </select>
                </div>
              )}
              <div className="form-group">
                <label htmlFor="missionRef">N° ordre de mission</label>
                <input
                  id="missionRef"
                  required
                  value={missionRef}
                  onChange={(e) => {
                    missionRefEditedRef.current = true;
                    setMissionRef(e.target.value);
                  }}
                  placeholder="PPCB-DOC-HR-ZA 001/11/2026"
                />
              </div>
            </div>
          )}
          <div className={`travel-form-grid-3${isMissionOrder ? ' is-aligned' : ''}`}>
            <div className="travel-form-col">
              <h4 className={`travel-form-col-title${align('title-id')}`}>Identité</h4>
              <div className={`form-group${align('site')}`}>
                <label htmlFor="missionSite">Site — ordre de mission</label>
                <select
                  id="missionSite"
                  required
                  value={travel.missionSite ?? ''}
                  onChange={(e) => {
                    missionRefEditedRef.current = false;
                    patchTravel({
                      missionSite: (e.target.value || undefined) as TravelFormFields['missionSite'],
                    });
                  }}
                >
                  <option value="">Sélectionner le site</option>
                  {permittedSites.map((site) => (
                    <option key={site.id} value={site.id}>
                      {site.label} ({site.code})
                    </option>
                  ))}
                </select>
              </div>
              <div className={`form-group${align('employee')}`}>
                <label htmlFor="employee">Nom employé</label>
                <EmployeePicker
                  employees={employees}
                  value={employee}
                  onChange={handleEmployeeChange}
                  required
                />
              </div>
              {showField('position') && (
                <div className={`form-group${align('position')}`}>
                  <label htmlFor="position">Position</label>
                  <input
                    id="position"
                    disabled={isKnownEmployee}
                    required={!isKnownEmployee}
                    value={travel.position}
                    onChange={(e) => {
                      const position = e.target.value;
                      setTravel((prev) => ({
                        ...prev,
                        position,
                        missionPeople: withPrimaryPerson(
                          prev.missionPeople,
                          {
                            name: prev.missionPeople?.[0]?.name || employee?.nom || '',
                            matricule: prev.missionPeople?.[0]?.matricule || employee?.matricule || '',
                            position,
                          },
                          prev.missionOrderKind,
                        ),
                      }));
                    }}
                    placeholder={isKnownEmployee ? 'Rempli automatiquement' : 'Saisir la position'}
                  />
                </div>
              )}
              <div className={`form-group${align('department')}`}>
                <label htmlFor="department">Département</label>
                {isKnownEmployee ? (
                  <input
                    id="department"
                    disabled
                    required
                    value={travel.department}
                    placeholder="Rempli automatiquement"
                  />
                ) : (
                  <input
                    id="department"
                    required
                    list="travel-department-suggestions"
                    value={travel.department}
                    onChange={(e) => patchTravel({ department: e.target.value })}
                    placeholder="Saisir ou choisir un département"
                    autoComplete="off"
                  />
                )}
              </div>
              {showField('costCenter') && (
                <div className="form-group">
                  <label htmlFor="costCenter">Centre de coût</label>
                  <input
                    id="costCenter"
                    required
                    list="travel-cost-center-suggestions"
                    value={travel.costCenter}
                    onChange={(e) => patchTravel({ costCenter: e.target.value })}
                    placeholder="Saisir ou filtrer un centre de coût"
                    autoComplete="off"
                  />
                </div>
              )}
              {showField('companyName') && (
                <div className={`form-group${align('company')}`}>
                  <label htmlFor="companyName">Company name</label>
                  <select
                    id="companyName"
                    required
                    value={travel.companyName}
                    onChange={(e) => patchTravel({ companyName: e.target.value as TravelFormFields['companyName'] })}
                  >
                    {TRAVEL_COMPANY_OPTIONS.map((company) => (
                      <option key={company} value={company}>
                        {company}
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>

            <div className="travel-form-col">
              <h4 className={`travel-form-col-title${align('title-voyage')}`}>Voyage</h4>
              <div className={`form-group${align('purpose')}`}>
                <label htmlFor="tripPurpose">{cashMode ? 'Objet de la demande' : 'Trip purpose'}</label>
                <input
                  id="tripPurpose"
                  required
                  value={travel.tripPurpose}
                  onChange={(e) => patchTravel({ tripPurpose: e.target.value })}
                  placeholder={cashMode ? 'Ex. Mission de Kimpese à Kinshasa' : 'Objet du déplacement'}
                />
              </div>
              {showField('documentDate') && (
                <div className={`form-group${align('docdate')}`}>
                  <label htmlFor="documentDate">Date document</label>
                  <input
                    id="documentDate"
                    type="date"
                    required
                    value={travel.documentDate}
                    onChange={(e) => patchTravel({ documentDate: e.target.value })}
                  />
                </div>
              )}
              {showField('travelDates') && (
                <>
                  <div className={`form-group${align('departure')}`}>
                    <label htmlFor="departureDate">Departure date</label>
                    <input
                      id="departureDate"
                      type="date"
                      required
                      value={travel.departureDate}
                      onChange={(e) => patchTravel({ departureDate: e.target.value })}
                    />
                  </div>
                  <div className={`form-group${align('return')}`}>
                    <label htmlFor="returnDate">Return date</label>
                    <input
                      id="returnDate"
                      type="date"
                      required
                      value={travel.returnDate}
                      onChange={(e) => patchTravel({ returnDate: e.target.value })}
                    />
                  </div>
                </>
              )}
              {showField('peopleCount') && (
                <div className="form-group">
                  <label htmlFor="peopleCount">Nombre de personnes</label>
                  <input
                    id="peopleCount"
                    type="number"
                    min="1"
                    step="1"
                    readOnly
                    value={missionRows.length}
                    title="Mis à jour automatiquement par le tableau des personnes"
                  />
                </div>
              )}
            </div>

            {(!docConfig
              || showField('destinationPlace')
              || showField('departmentToWorkWith')
              || showField('contactPerson')
              || showField('transportMeans')
              || showField('signatory')) && (
            <div className="travel-form-col">
              <h4 className={`travel-form-col-title${align('title-dest')}`}>Destination & contacts</h4>
              {!docConfig && (
                <div className="form-group">
                  <label htmlFor="departurePlace">Departure place</label>
                  <input
                    id="departurePlace"
                    value={travel.departurePlace}
                    onChange={(e) => patchTravel({ departurePlace: e.target.value })}
                    placeholder="Lieu de départ"
                  />
                </div>
              )}
              {showField('destinationPlace') && (
                <div className={`form-group${align('destination')}`}>
                  <label htmlFor="destinationPlace">Destination place</label>
                  <input
                    id="destinationPlace"
                    required={Boolean(docConfig?.id === 'mission-order')}
                    value={travel.destinationPlace}
                    onChange={(e) => patchTravel({ destinationPlace: e.target.value })}
                    placeholder="Destination"
                  />
                </div>
              )}
              {showField('departmentToWorkWith') && (
                <div className="form-group">
                  <label htmlFor="departmentToWorkWith">Department to work with</label>
                  <select
                    id="departmentToWorkWith"
                    value={travel.departmentToWorkWith}
                    onChange={(e) => patchTravel({ departmentToWorkWith: e.target.value })}
                  >
                    <option value="">Sélectionner un département</option>
                    {paramDepartmentNames.map((department) => (
                      <option key={department} value={department}>
                        {department}
                      </option>
                    ))}
                  </select>
                </div>
              )}
              {showField('contactPerson') && (
                <div className="form-group">
                  <label htmlFor="contactPerson">Contact person to work with</label>
                  <EmployeeSuggestInput
                    employees={employees}
                    value={travel.contactPerson}
                    onChange={(value) => patchTravel({ contactPerson: value })}
                    placeholder="Rechercher ou saisir un contact"
                  />
                </div>
              )}
              {showField('transportMeans') && (
                <div className={`form-group${align('transport')}`}>
                  <label htmlFor="transportMeans">Moyen de transport</label>
                  <select
                    id="transportMeans"
                    required
                    value={missionTransportMode(travel.transportMeans)}
                    onChange={(e) => {
                      const mode = e.target.value;
                      patchTravel({
                        transportMeans: mode,
                        transportMeansOther: mode === 'other' ? (travel.transportMeansOther ?? '') : '',
                      });
                    }}
                  >
                    <option value="">Sélectionner</option>
                    <option value="air">Aérien (Avion)</option>
                    <option value="road">Routier (Route)</option>
                    <option value="other">Autre</option>
                  </select>
                  {missionTransportMode(travel.transportMeans) === 'other' && (
                    <input
                      id="transportMeansOther"
                      required
                      style={{ marginTop: '0.45rem' }}
                      value={
                        travel.transportMeans === 'other'
                          ? (travel.transportMeansOther ?? '')
                          : (travel.transportMeansOther || travel.transportMeans)
                      }
                      onChange={(e) => patchTravel({
                        transportMeans: 'other',
                        transportMeansOther: e.target.value,
                      })}
                      placeholder="Préciser le moyen de transport"
                    />
                  )}
                </div>
              )}
              {showField('missionObservation') && (
                <div className={`form-group${align('observation')}`}>
                  <label htmlFor="missionObservation">Observation</label>
                  <input
                    id="missionObservation"
                    value={travel.missionObservation ?? ''}
                    onChange={(e) => patchTravel({ missionObservation: e.target.value })}
                    placeholder="Observation (optionnel)"
                  />
                </div>
              )}
              {signatoryField}
            </div>
            )}
          </div>

          {showPeopleTable && (
            <section className="mission-order-extra">
              <div className="mission-people-block">
                <h4 className="travel-form-col-title">Personnes de la mission</h4>
                <p className="form-hint">
                  L’ajout ou le retrait d’une ligne met à jour le nombre de personnes et les onglets du budget voyage.
                </p>
                <div className="table-wrap">
                  <table className="mission-people-table">
                    <thead>
                      <tr>
                        <th>N°</th>
                        <th>Nom, post-nom et prénom</th>
                        <th>Fonction</th>
                        {showField('budget') && <th>Type allowance</th>}
                        <th aria-label="Retirer" />
                      </tr>
                    </thead>
                    <tbody>
                      {missionRows.map((person, index) => (
                        <tr key={`${person.matricule || 'row'}-${index}`}>
                          <td className="mission-people-sr">{index + 1}</td>
                          <td>
                            <EmployeeSuggestInput
                              employees={employees}
                              value={person.name}
                              excludeNames={missionRows
                                .filter((_, rowIndex) => rowIndex !== index)
                                .map((row) => row.name)
                                .filter(Boolean)}
                              onChange={(value) => {
                                updateMissionPerson(index, { name: value, matricule: '' });
                                if (index === 0) {
                                  setEmployee({
                                    nom: value,
                                    matricule: '',
                                    departement: employee?.departement ?? travel.department,
                                  });
                                }
                              }}
                              onEmployeeSelect={(selected) => {
                                const full = employees.find((item) => item.matricule === selected.matricule);
                                const category = resolveAllowanceCategory({
                                  jobTitle: full?.jobTitle || selected.jobTitle,
                                  grade: full?.grade,
                                  position: selected.jobTitle?.trim() || full?.jobTitle,
                                });
                                if (index === 0) {
                                  handleEmployeeChange({
                                    matricule: selected.matricule,
                                    nom: selected.nom,
                                    departement: selected.departement,
                                  });
                                  if (showField('budget')) setPersonAllowance(0, category);
                                  return;
                                }
                                updateMissionPerson(index, {
                                  name: selected.nom,
                                  matricule: selected.matricule,
                                  position: selected.jobTitle?.trim() || '',
                                  allowanceCategory: category,
                                });
                                if (showField('budget')) setPersonAllowance(index, category);
                              }}
                              placeholder="Rechercher un agent"
                              required={index === 0}
                            />
                          </td>
                          <td>
                            <input
                              value={person.position}
                              onChange={(e) => updateMissionPerson(index, { position: e.target.value })}
                              placeholder="Fonction"
                            />
                          </td>
                          {showField('budget') && (
                            <td>
                              <select
                                className="mission-people-allowance"
                                value={person.allowanceCategory || 'others'}
                                onChange={(e) => setPersonAllowance(
                                  index,
                                  e.target.value as EmployeeAllowanceCategory,
                                )}
                                aria-label={`Type allowance personne ${index + 1}`}
                              >
                                {ALLOWANCE_CATEGORY_OPTIONS.map((option) => (
                                  <option key={option.value} value={option.value}>
                                    {option.label}
                                  </option>
                                ))}
                              </select>
                            </td>
                          )}
                          <td className="mission-people-remove-cell">
                            {index > 0 && (
                              <button
                                type="button"
                                className="action-btn action-delete"
                                title="Retirer"
                                aria-label="Retirer"
                                onClick={() => {
                                  applyPartyPeople((people) => {
                                    const next = people.filter((_, rowIndex) => rowIndex !== index);
                                    return next.length ? next : people.slice(0, 1);
                                  }, missionRows.length <= 2 ? 'individuel' : 'collectif');
                                  setBudgetPersonIndex((current) => (
                                    current >= index ? Math.max(0, current - 1) : current
                                  ));
                                }}
                              >
                                <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                                  <polyline points="3 6 5 6 21 6" />
                                  <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
                                  <line x1="10" y1="11" x2="10" y2="17" />
                                  <line x1="14" y1="11" x2="14" y2="17" />
                                </svg>
                              </button>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <div className="mission-people-actions">
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => {
                      applyPartyPeople(
                        (people) => [...people, emptyMissionPerson()],
                        'collectif',
                      );
                    }}
                  >
                    Ajouter une personne
                  </button>
                </div>
              </div>
            </section>
          )}

          {!docConfig && (
          <div className="travel-international-row">
            <label className="travel-international-check">
              <input
                type="checkbox"
                checked={Boolean(travel.isInternationalTravel)}
                onChange={(e) => {
                  const checked = e.target.checked;
                  setTravel((prev) => ({
                    ...prev,
                    isInternationalTravel: checked,
                    flightBooking: checked
                      ? {
                          ...(prev.flightBooking ?? emptyFlightBookingFields()),
                          passportFullName:
                            prev.flightBooking?.passportFullName || employee?.nom || '',
                          flyDepartureDate: prev.flightBooking?.flyDepartureDate || prev.departureDate,
                          flyReturnDate: prev.flightBooking?.flyReturnDate || prev.returnDate,
                          flyDepartureFrom: prev.flightBooking?.flyDepartureFrom || prev.departurePlace,
                          flyDepartureTo: prev.flightBooking?.flyDepartureTo || prev.destinationPlace,
                          flyReturnFrom: prev.flightBooking?.flyReturnFrom || prev.destinationPlace,
                          flyReturnTo: prev.flightBooking?.flyReturnTo || prev.departurePlace,
                        }
                      : prev.flightBooking,
                  }));
                }}
              />
              <span>Déplacement international et national ?</span>
            </label>
          </div>
          )}

          {!docConfig && travel.isInternationalTravel && (
            <div className="travel-flight-section panel">
              <h3 className="form-section-title">FLIGHT BOOKING FORM</h3>
              <p className="form-hint">
                Purpose et Number of Travellers sont repris automatiquement depuis le voyage.
              </p>
              <div className="travel-flight-grid">
                <div className="form-group">
                  <label htmlFor="passportFullName">Full name as written in the passport</label>
                  <input
                    id="passportFullName"
                    required
                    value={travel.flightBooking?.passportFullName ?? ''}
                    onChange={(e) => patchFlightBooking({ passportFullName: e.target.value })}
                    placeholder="Nom complet du passeport"
                  />
                </div>
                <div className="form-group">
                  <label htmlFor="flightPurpose">Purpose</label>
                  <input id="flightPurpose" disabled value={travel.tripPurpose} placeholder="Trip purpose" />
                </div>
                <div className="form-group">
                  <label htmlFor="flightTravellers">Number of Travellers</label>
                  <input id="flightTravellers" disabled value={String(travel.peopleCount)} />
                </div>
                <div className="form-group">
                  <label htmlFor="nearestAirport">Nearest airport</label>
                  <input
                    id="nearestAirport"
                    list="airport-options"
                    required
                    value={travel.flightBooking?.nearestAirport ?? ''}
                    onChange={(e) => patchFlightBooking({ nearestAirport: e.target.value })}
                    placeholder="Ex. FIH — Kinshasa N'djili"
                  />
                </div>
                <div className="form-group">
                  <label htmlFor="carrier">Carrier</label>
                  <input
                    id="carrier"
                    list="airline-options"
                    required
                    value={travel.flightBooking?.carrier ?? ''}
                    onChange={(e) => patchFlightBooking({ carrier: e.target.value })}
                    placeholder="Compagnie aérienne"
                  />
                </div>
                <div className="form-group">
                  <label htmlFor="frequentFlyerNumber">Frequent Flyer Number</label>
                  <input
                    id="frequentFlyerNumber"
                    value={travel.flightBooking?.frequentFlyerNumber ?? ''}
                    onChange={(e) => patchFlightBooking({ frequentFlyerNumber: e.target.value })}
                  />
                </div>
                <div className="form-group">
                  <label htmlFor="seatPreference">Seat Preference</label>
                  <input
                    id="seatPreference"
                    list="seat-preference-options"
                    value={travel.flightBooking?.seatPreference ?? ''}
                    onChange={(e) => patchFlightBooking({ seatPreference: e.target.value })}
                    placeholder="Window, Aisle…"
                  />
                </div>
                <div className="form-group">
                  <label htmlFor="estimatedCost">Estimated cost (if business)</label>
                  <input
                    id="estimatedCost"
                    value={travel.flightBooking?.estimatedCost ?? ''}
                    onChange={(e) => patchFlightBooking({ estimatedCost: e.target.value })}
                    placeholder="Ex. 2500 USD"
                  />
                </div>
                <div className="form-group">
                  <label htmlFor="flyDepartureDate">Fly departure date</label>
                  <input
                    id="flyDepartureDate"
                    type="date"
                    required
                    value={travel.flightBooking?.flyDepartureDate ?? ''}
                    onChange={(e) => patchFlightBooking({ flyDepartureDate: e.target.value })}
                  />
                </div>
                <div className="form-group">
                  <label htmlFor="flyDepartureFrom">Fly departure from</label>
                  <input
                    id="flyDepartureFrom"
                    list="airport-options"
                    required
                    value={travel.flightBooking?.flyDepartureFrom ?? ''}
                    onChange={(e) => patchFlightBooking({ flyDepartureFrom: e.target.value })}
                    placeholder="Aéroport de départ"
                  />
                </div>
                <div className="form-group">
                  <label htmlFor="flyDepartureTo">Fly departure to</label>
                  <input
                    id="flyDepartureTo"
                    list="airport-options"
                    required
                    value={travel.flightBooking?.flyDepartureTo ?? ''}
                    onChange={(e) => patchFlightBooking({ flyDepartureTo: e.target.value })}
                    placeholder="Aéroport d'arrivée"
                  />
                </div>
                <div className="form-group">
                  <label htmlFor="flyReturnDate">Fly return date</label>
                  <input
                    id="flyReturnDate"
                    type="date"
                    required
                    value={travel.flightBooking?.flyReturnDate ?? ''}
                    onChange={(e) => patchFlightBooking({ flyReturnDate: e.target.value })}
                  />
                </div>
                <div className="form-group">
                  <label htmlFor="flyReturnFrom">Fly return from</label>
                  <input
                    id="flyReturnFrom"
                    list="airport-options"
                    required
                    value={travel.flightBooking?.flyReturnFrom ?? ''}
                    onChange={(e) => patchFlightBooking({ flyReturnFrom: e.target.value })}
                    placeholder="Aéroport de départ retour"
                  />
                </div>
                <div className="form-group">
                  <label htmlFor="flyReturnTo">Fly return to</label>
                  <input
                    id="flyReturnTo"
                    list="airport-options"
                    required
                    value={travel.flightBooking?.flyReturnTo ?? ''}
                    onChange={(e) => patchFlightBooking({ flyReturnTo: e.target.value })}
                    placeholder="Aéroport d'arrivée retour"
                  />
                </div>
              </div>
            </div>
          )}

          {showField('budget') && (
          <>
          <div className="cash-request-section-head travel-budget-section">
            <div>
              <div className="travel-budget-title-row">
                <h3 className="form-section-title">
                  {cashMode ? 'Goods / Services' : 'Budget voyage'}
                </h3>
                {!cashMode && (
                  <button
                    type="button"
                    className="travel-budget-info-btn"
                    onClick={() => setAllowanceModalOpen(true)}
                    title="Grille des indemnités de voyage domestique"
                    aria-label="Afficher la grille des indemnités de voyage domestique"
                  >
                    <svg viewBox="0 0 24 24" aria-hidden="true">
                      <circle cx="12" cy="12" r="10" />
                      <path d="M12 16v-4M12 8h.01" />
                    </svg>
                  </button>
                )}
              </div>
              <p className="form-hint travel-budget-meta">
                {cashMode
                  ? 'Montants directs en USD — tels qu’ils apparaîtront sur le document'
                  : tripDays > 0
                    ? perPersonBudget
                      ? `${tripDays} jour${tripDays > 1 ? 's' : ''} · budget de ${budgetPeople[activeBudgetIndex]?.name.trim() || `la personne ${activeBudgetIndex + 1}`}`
                      : `${tripDays} jour${tripDays > 1 ? 's' : ''} · ${travel.peopleCount} personne${travel.peopleCount > 1 ? 's' : ''}`
                    : 'Renseignez les dates de départ et de retour pour calculer les jours'}
              </p>
            </div>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={addBudgetLine}
              disabled={shownBudgetLines.length >= MAX_BUDGET_LINES}
            >
              + Ajouter une ligne
            </button>
          </div>
          {perPersonBudget && (
            <div className="tabs travel-budget-person-tabs" role="tablist">
              {budgetPeople.map((person, index) => (
                <button
                  key={index}
                  type="button"
                  role="tab"
                  aria-selected={index === activeBudgetIndex}
                  className={`tab-btn${index === activeBudgetIndex ? ' active' : ''}`}
                  onClick={() => setBudgetPersonIndex(index)}
                >
                  {person.name.trim() || `Personne ${index + 1}`}
                </button>
              ))}
            </div>
          )}

          <div className="table-wrap cash-request-lines-wrap travel-budget-table-wrap">
            <table className="cash-request-lines">
              <thead>
                <tr>
                  <th>Description</th>
                  <th>Montant (USD)</th>
                  {!cashMode && (
                    <>
                      <th># Jours</th>
                      <th>Total</th>
                    </>
                  )}
                  <th aria-label="Actions" />
                </tr>
              </thead>
              <tbody>
                {shownBudgetLines.map((line, index) => {
                  const lineTotal = computeBudgetLineTotal(line.amount, 1, tripDays);
                  return (
                    <tr key={index}>
                      <td>
                        <input
                          value={line.label}
                          onChange={(e) => updateBudgetLine(index, { label: e.target.value })}
                          placeholder="Description"
                        />
                      </td>
                      <td>
                        <input
                          type="number"
                          min="0"
                          step="0.01"
                          value={line.amount || ''}
                          onChange={(e) =>
                            updateBudgetLine(index, { amount: Number(e.target.value) || 0 })
                          }
                          placeholder="0.00"
                        />
                      </td>
                      {!cashMode && (
                        <>
                          <td className="travel-budget-readonly">{tripDays > 0 ? tripDays : '—'}</td>
                          <td className="travel-budget-readonly">
                            {lineTotal > 0
                              ? lineTotal.toLocaleString('fr-FR', {
                                  minimumFractionDigits: 2,
                                  maximumFractionDigits: 2,
                                })
                              : '—'}
                          </td>
                        </>
                      )}
                      <td>
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          onClick={() => removeBudgetLine(index)}
                          disabled={shownBudgetLines.length <= 1}
                          title="Supprimer la ligne"
                        >
                          ×
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
              <tfoot>
                <tr>
                  <td colSpan={cashMode ? 1 : 3} className="cash-request-total-label">
                    {cashMode ? 'Total' : perPersonBudget ? 'Total personne' : 'Total budget'}
                  </td>
                  <td className="cash-request-total-value">
                    {(() => {
                      const amount = cashMode
                        ? cashTotal
                        : perPersonBudget
                          ? shownBudgetLines.reduce(
                              (sum, line) => sum + computeBudgetLineTotal(line.amount, 1, tripDays),
                              0,
                            )
                          : budgetTotal;
                      return amount > 0
                        ? amount.toLocaleString('fr-FR', {
                            minimumFractionDigits: 2,
                            maximumFractionDigits: 2,
                          })
                        : '—';
                    })()}
                  </td>
                  <td />
                </tr>
              </tfoot>
            </table>
          </div>
          {perPersonBudget && budgetTotal > 0 && (
            <p className="travel-budget-grand">
              Total général : {budgetTotal.toLocaleString('fr-FR', {
                minimumFractionDigits: 2,
                maximumFractionDigits: 2,
              })} USD
            </p>
          )}
          </>
          )}

          <datalist id="travel-department-suggestions">
            {paramDepartmentNames.map((department) => (
              <option key={department} value={department} />
            ))}
          </datalist>
          <datalist id="travel-cost-center-suggestions">
            {availableCostCenters.map((center) => (
              <option key={center.id} value={center.code}>
                {center.code}
              </option>
            ))}
          </datalist>
          <datalist id="airport-options">
            {airportSuggestions.map((airport) => (
              <option key={airport} value={airport} />
            ))}
          </datalist>
          <datalist id="airline-options">
            {airlineSuggestions.map((airline) => (
              <option key={airline} value={airline} />
            ))}
          </datalist>
          <datalist id="seat-preference-options">
            {SEAT_PREFERENCE_OPTIONS.map((seat) => (
              <option key={seat} value={seat} />
            ))}
          </datalist>

          <div className="cash-request-form-actions">
            {canSubmit && (
              <SaveButton
                saving={saving}
                label={docConfig ? 'Générer le document' : 'Générer les documents'}
                savingLabel="Génération…"
              />
            )}
          </div>
        </form>
      </div>

      <TravelDocumentSelectModal
        open={selectDocsOpen}
        steps={generationSteps}
        onConfirm={(ids) => {
          void runGeneration(ids);
        }}
        onClose={() => setSelectDocsOpen(false)}
      />

      <TravelGenerationModal
        open={genOpen}
        steps={activeGenerationSteps}
        activeStepIndex={genActiveStep}
        stepProgress={genProgress}
        complete={genComplete}
        downloading={downloading}
        downloadProgress={downloadProgress}
        error={genError}
        onClose={closeGenerationModal}
      />

      <TravelAllowanceRatesModal
        open={allowanceModalOpen}
        onClose={() => setAllowanceModalOpen(false)}
      />
    </div>
  );
}

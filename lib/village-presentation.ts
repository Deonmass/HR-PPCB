import { formatDisplayName } from './format-display-name';
import type { Employee } from './types';

export type VillageProposalBadge = 'relocalisation' | 'affectation';

export interface VillagePresentationProposal {
  id: string;
  house: string;
  name: string;
  matricule: string;
  purpose: string;
  /** Postes suggérés pour l’agent (ou le poste visé s’il n’y a pas d’agent). */
  postes: string;
  badge: VillageProposalBadge;
}

export interface VillageAllocationCriteria {
  title: string;
  intro: string;
  items: string[];
}

export interface VillagePresentation {
  chromeKicker: string;
  period: string;
  cover: {
    title: string;
    date: string;
    place: string;
  };
  dashboard: {
    title: string;
    note: string;
    criteria: VillageAllocationCriteria;
  };
  vacant: {
    title: string;
    note: string;
  };
  proposals: {
    title: string;
    note: string;
    items: VillagePresentationProposal[];
  };
  thankYou: {
    kicker: string;
    message: string;
  };
  updatedAt?: string;
}

export type VillagePresentationAgent = {
  matricule: string;
  nom: string;
  departement: string;
  jobTitle: string;
};

export type VillagePresentationLive = {
  maisonsTotal: number;
  maisonsOccupees: number;
  maisonsVides: number;
  village: number;
  villagePersonnes: number;
  kimpese: number;
  kimpesePersonnes: number;
  zamba: number;
  occPct: number;
  parTaille: Array<{ label: string; total: number; occupees: number; vides: number }>;
  tailleColumns: string[];
  parDepartementTaille: Array<{
    departement: string;
    counts: Record<string, number>;
    total: number;
  }>;
  vacant: Array<{ numero: string; type: string }>;
};

const SEED_PROPOSALS: Array<{
  id: string;
  house: string;
  matricule?: string;
  nameSearch?: string;
  name: string;
  purpose: string;
  postes?: string;
  badge: VillageProposalBadge;
}> = [
  {
    id: 'p-5',
    house: '5',
    matricule: '70000109',
    name: 'Fred Moleka Gbanga',
    purpose: 'Proposed assignment',
    badge: 'affectation',
  },
  {
    id: 'p-6',
    house: '6',
    nameSearch: 'BOMPETA',
    name: 'Erick Bompeta Mpingo',
    purpose: 'To be housed',
    badge: 'relocalisation',
  },
  {
    id: 'p-20',
    house: '20',
    name: 'Mechanical Foreman',
    purpose: 'Position to be filled',
    postes: 'Mechanical Foreman',
    badge: 'affectation',
  },
  {
    id: 'p-26b',
    house: '26B',
    matricule: '70000306',
    name: 'Blanchard Muzo Nkiene',
    purpose: 'Proposed assignment',
    badge: 'affectation',
  },
  {
    id: 'p-28b',
    house: '28B',
    matricule: '70000270',
    name: 'Archipp Mulenda',
    purpose: 'Proposed assignment',
    badge: 'relocalisation',
  },
  {
    id: 'p-45',
    house: '45',
    name: 'Guest house',
    purpose: 'Overflow when the guest house is full',
    postes: 'Guest house',
    badge: 'affectation',
  },
  {
    id: 'p-61',
    house: '61',
    name: 'Mechanical Vulcanizer',
    purpose: 'Position to be filled',
    postes: 'Mechanical Vulcanizer',
    badge: 'affectation',
  },
];

function findEmployee(
  employees: Employee[],
  opts: { matricule?: string; nameSearch?: string },
): Employee | undefined {
  if (opts.matricule) {
    const key = opts.matricule.trim().toLowerCase();
    const byMat = employees.find((e) => e.matricule.trim().toLowerCase() === key);
    if (byMat) return byMat;
  }
  if (opts.nameSearch) {
    const needle = opts.nameSearch.trim().toLowerCase();
    return employees.find((e) => e.nom.toLowerCase().includes(needle));
  }
  return undefined;
}

export function villagePresentationCoverDate(d = new Date()): string {
  return d
    .toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })
    .toUpperCase();
}

export function villagePresentationPeriod(d = new Date()): string {
  return d.toLocaleDateString('en-GB', { month: 'short', year: '2-digit' }).replace(' ', '-');
}

export const DEFAULT_ALLOCATION_CRITERIA: VillageAllocationCriteria = {
  title: 'PPC Barnet house allocation criteria',
  intro: 'Criteria defined to grant a house at PPC Village as follow :',
  items: [
    'Critical position',
    'Seniority in employment',
    'Mobility requirement',
    'Talent attraction',
    'Family composition (living alone or with family)',
  ],
};

function normalizeCriteria(raw: unknown, fallback: VillageAllocationCriteria): VillageAllocationCriteria {
  if (!raw || typeof raw !== 'object') return fallback;
  const src = raw as Partial<VillageAllocationCriteria>;
  const items = Array.isArray(src.items)
    ? src.items.map((item) => str(item)).filter(Boolean)
    : fallback.items;
  return {
    title: str(src.title, fallback.title),
    intro: str(src.intro, fallback.intro),
    items,
  };
}

export function emptyProposal(): VillagePresentationProposal {
  return {
    id: `p-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    house: '',
    name: '',
    matricule: '',
    purpose: '',
    postes: '',
    badge: 'affectation',
  };
}

export function defaultVillagePresentation(employees: Employee[] = []): VillagePresentation {
  return {
    chromeKicker: 'PPC · VILLAGE',
    period: villagePresentationPeriod(),
    cover: {
      title: 'VILLAGE HOUSING BRIEFING',
      date: villagePresentationCoverDate(),
      place: 'ZAMBA',
    },
    dashboard: {
      title: 'Houses & dashboard by department',
      note: '',
      criteria: { ...DEFAULT_ALLOCATION_CRITERIA, items: [...DEFAULT_ALLOCATION_CRITERIA.items] },
    },
    vacant: {
      title: 'Vacant houses',
      note: '',
    },
    proposals: {
      title: 'Allocation proposals',
      note: 'Presentation only — these allocations are not recorded in the system.',
      items: SEED_PROPOSALS.map((seed) => {
        const emp = seed.matricule || seed.nameSearch
          ? findEmployee(employees, { matricule: seed.matricule, nameSearch: seed.nameSearch })
          : undefined;
        const matricule = emp?.matricule || seed.matricule || '';
        const name = formatDisplayName(emp?.nom || (matricule ? seed.name : ''));
        return {
          id: seed.id,
          house: seed.house,
          name,
          matricule,
          purpose: seed.purpose,
          postes: seed.postes || (matricule ? '' : seed.name),
          badge: seed.badge,
        };
      }),
    },
    thankYou: {
      kicker: 'PPC · VILLAGE',
      message: 'Thank You',
    },
  };
}

function normalizeProposalBadge(value: unknown): VillageProposalBadge {
  return value === 'relocalisation' ? 'relocalisation' : 'affectation';
}

function str(value: unknown, fallback = ''): string {
  const text = String(value ?? '').trim();
  return text || fallback;
}

export function normalizeVillagePresentation(
  raw: unknown,
  employees: Employee[] = [],
): VillagePresentation {
  const base = defaultVillagePresentation(employees);
  if (!raw || typeof raw !== 'object') return base;
  const src = raw as Partial<VillagePresentation>;
  const cover = (src.cover && typeof src.cover === 'object' ? src.cover : {}) as Partial<VillagePresentation['cover']>;
  const dashboard = (src.dashboard && typeof src.dashboard === 'object'
    ? src.dashboard
    : {}) as Partial<VillagePresentation['dashboard']>;
  const vacant = (src.vacant && typeof src.vacant === 'object'
    ? src.vacant
    : {}) as Partial<VillagePresentation['vacant']>;
  const proposals = (src.proposals && typeof src.proposals === 'object'
    ? src.proposals
    : {}) as Partial<VillagePresentation['proposals']>;
  const thankYou = (src.thankYou && typeof src.thankYou === 'object'
    ? src.thankYou
    : {}) as Partial<VillagePresentation['thankYou']>;
  const rawItems = Array.isArray(proposals.items) ? proposals.items : [];
  const items = rawItems.length
    ? rawItems.map((item, i) => {
        const matricule = str(item?.matricule);
        const rawName = str(item?.name);
        const rawBadge = (item as { badge?: unknown } | undefined)?.badge;
        const legacyPost = rawBadge === 'role' || !matricule;
        return {
          id: str(item?.id, `p-${i + 1}`),
          house: str(item?.house),
          name: matricule ? rawName : '',
          matricule,
          purpose: str(item?.purpose),
          postes: str(item?.postes) || (legacyPost ? rawName : ''),
          badge: normalizeProposalBadge(item?.badge),
        };
      })
    : base.proposals.items;
  return {
    chromeKicker: str(src.chromeKicker, base.chromeKicker).replace(/exco/gi, 'VILLAGE'),
    period: str(src.period, base.period),
    cover: {
      title: str(cover.title, base.cover.title),
      date: str(cover.date, base.cover.date),
      place: str(cover.place, base.cover.place),
    },
    dashboard: {
      title: str(dashboard.title, base.dashboard.title),
      note: str(dashboard.note),
      criteria: normalizeCriteria(dashboard.criteria, base.dashboard.criteria),
    },
    vacant: {
      title: str(vacant.title, base.vacant.title),
      note: str(vacant.note),
    },
    proposals: {
      title: str(proposals.title, base.proposals.title),
      note: str(proposals.note, base.proposals.note),
      items,
    },
    thankYou: {
      kicker: str(thankYou.kicker, base.thankYou.kicker).replace(/exco/gi, 'VILLAGE'),
      message: str(thankYou.message, base.thankYou.message),
    },
    updatedAt: str(src.updatedAt) || undefined,
  };
}

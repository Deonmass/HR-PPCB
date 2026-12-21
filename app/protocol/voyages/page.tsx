'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import ProtocolFrequencyPanel from '@/components/protocol/ProtocolFrequencyPanel';
import ProtocolTableBulkBar, { SelectAllCheckbox } from '@/components/protocol/ProtocolTableBulkBar';
import CardActionMenu from '@/components/CardActionMenu';
import DashboardListModal, {
  type DashboardListColumn,
  type DashboardListRow,
} from '@/components/DashboardListModal';
import DependantsBarChart from '@/components/dependants/DependantsBarChart';
import { EmployeeSuggestInput, TextSuggestInput } from '@/components/EmployeePicker';
import PermissionGate from '@/components/PermissionGate';
import RefreshButton from '@/components/RefreshButton';
import RowContextMenu, { type ContextMenuItem } from '@/components/RowContextMenu';
import { usePermissions } from '@/contexts/PermissionContext';
import {
  PROTOCOL_VOYAGE_COST_NATURES,
  PROTOCOL_VOYAGE_UNASSIGNED,
  buildProtocolVoyageOrgLookup,
  computeCoutHotel,
  computeCoutTotal,
  groupProtocolVoyageCosts,
  isInterregionalItinerary,
  parseProtocolVoyageScope,
  PROTOCOL_VOYAGE_SCOPE_OPTIONS,
  type ProtocolVoyageCout,
  type ProtocolVoyageCostNature,
  type ProtocolVoyageScope,
} from '@/lib/protocol-voyage-types';
import { confirmDelete, showError, showSuccess } from '@/lib/swal';
import type { CostCenterSetting, DepartmentSetting } from '@/lib/auth-types';
import type { Employee } from '@/lib/types';
import {
  frequencyPersonMatchesTrip,
  type TravelFrequencyComputedRow,
} from '@/lib/travel-frequency';

const MENU = 'protocol.voyages';
const MONTHS = ['Janvier', 'Février', 'Mars', 'Avril', 'Mai', 'Juin', 'Juillet', 'Août', 'Septembre', 'Octobre', 'Novembre', 'Décembre'];
const MONTHS_SHORT = ['Jan', 'Fév', 'Mar', 'Avr', 'Mai', 'Juin', 'Juil', 'Août', 'Sep', 'Oct', 'Nov', 'Déc'];

type Tab = 'dashboard' | 'liste' | 'frequence';

type FormState = {
  id: string;
  date: string;
  voyageur: string;
  voyageurMatricule: string;
  departement: string;
  centreCout: string;
  destination: string;
  ticketAvion: string;
  visaVolant: string;
  lettreLegaliser: string;
  goPass: string;
  transfert: string;
  hotelNuit: string;
  nbreNuits: string;
  categorieHotel: string;
  appartement: string;
  autresCharges: string;
  voyageScope: ProtocolVoyageScope;
};

const DRILL_COLUMNS: DashboardListColumn[] = [
  { key: 'date', label: 'Date' },
  { key: 'voyageur', label: 'Voyageur' },
  { key: 'departement', label: 'Département' },
  { key: 'centreCout', label: 'Centre de coût' },
  { key: 'destination', label: 'Destination' },
  { key: 'billets', label: 'Billets', align: 'right' },
  { key: 'hebergement', label: 'Hébergement', align: 'right' },
  { key: 'total', label: 'Total', align: 'right' },
];

function todayIso(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

function padMonth(month: number): string {
  return String(month).padStart(2, '0');
}

function moneyLabel(value: number): string {
  const text = Math.abs(value).toLocaleString('en-US', {
    minimumFractionDigits: Number.isInteger(value) ? 0 : 2,
    maximumFractionDigits: 2,
  });
  return `$${text}`;
}

function num(value: string): number {
  const n = Number(String(value).replace(/\s/g, '').replace(',', '.'));
  return Number.isFinite(n) && n > 0 ? n : 0;
}

function formatDate(iso: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return '—';
  const [year, month, day] = iso.split('-');
  return `${day}/${month}/${year}`;
}

function emptyForm(): FormState {
  return {
    id: '',
    date: todayIso(),
    voyageur: '',
    voyageurMatricule: '',
    departement: '',
    centreCout: '',
    destination: '',
    ticketAvion: '',
    visaVolant: '',
    lettreLegaliser: '',
    goPass: '',
    transfert: '',
    hotelNuit: '',
    nbreNuits: '',
    categorieHotel: '',
    appartement: '',
    autresCharges: '',
    voyageScope: 'national',
  };
}

function orgFromEmployee(employee: Pick<Employee, 'departement' | 'centreCout'> | undefined) {
  return {
    departement: employee?.departement?.trim() || '',
    centreCout: employee?.centreCout?.trim() || '',
  };
}

function costCenterValueFromSuggestion(value: string): string {
  const trimmed = value.trim();
  const sep = trimmed.indexOf(' — ');
  return sep > 0 ? trimmed.slice(0, sep).trim() : trimmed;
}

function departmentValueFromSuggestion(value: string): string {
  return value.trim();
}

function costCentersForDepartment(
  costCenters: CostCenterSetting[],
  departments: DepartmentSetting[],
  departmentName: string,
  current: string,
): Array<Pick<CostCenterSetting, 'id' | 'code' | 'name'>> {
  const departmentId = departments.find((item) => item.name === departmentName)?.id;
  const filtered = departmentId
    ? costCenters.filter((item) => !item.departmentId || item.departmentId === departmentId)
    : [...costCenters];
  const extra = current.trim();
  if (extra && !filtered.some((item) => item.code === extra || item.name === extra)) {
    filtered.push({ id: `current-${extra}`, code: extra, name: extra, active: true });
  }
  return filtered;
}

function formFrom(item: ProtocolVoyageCout, employees: Employee[] = []): FormState {
  const text = (value: number) => (value ? String(value) : '');
  const linked = item.voyageurMatricule
    ? employees.find((employee) => employee.matricule === item.voyageurMatricule)
    : undefined;
  const org = orgFromEmployee(linked);
  return {
    id: item.id,
    date: item.date,
    voyageur: item.voyageur,
    voyageurMatricule: item.voyageurMatricule,
    departement: item.departement?.trim() || org.departement,
    centreCout: item.centreCout?.trim() || org.centreCout,
    destination: item.destination,
    ticketAvion: text(item.ticketAvion),
    visaVolant: text(item.visaVolant),
    lettreLegaliser: text(item.lettreLegaliser),
    goPass: text(item.goPass),
    transfert: text(item.transfert),
    hotelNuit: text(item.hotelNuit),
    nbreNuits: item.nbreNuits ? String(item.nbreNuits) : '',
    categorieHotel: item.categorieHotel,
    appartement: text(item.appartement),
    autresCharges: text(item.autresCharges),
    voyageScope: parseProtocolVoyageScope(item.voyageScope, item.destination),
  };
}

async function readError(response: Response): Promise<string> {
  const data = await response.json().catch(() => ({} as { error?: string }));
  return data.error || 'Erreur inattendue';
}

export default function ProtocolVoyagesPage() {
  const { can } = usePermissions();
  const canCreate = can(MENU, 'create');
  const canEdit = can(MENU, 'edit');
  const canDelete = can(MENU, 'delete');
  const canExport = can(MENU, 'export');
  const canImport = can(MENU, 'create');
  const now = new Date();
  const [year, setYear] = useState(now.getFullYear());
  const [month, setMonth] = useState(now.getMonth() + 1);
  const [tab, setTab] = useState<Tab>('dashboard');
  const [items, setItems] = useState<ProtocolVoyageCout[]>([]);
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [dependants, setDependants] = useState<Employee[]>([]);
  const [frequencyRows, setFrequencyRows] = useState<TravelFrequencyComputedRow[]>([]);
  const importRef = useRef<HTMLInputElement>(null);
  const [importing, setImporting] = useState(false);
  const [departments, setDepartments] = useState<DepartmentSetting[]>([]);
  const [costCenters, setCostCenters] = useState<CostCenterSetting[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [search, setSearch] = useState('');
  const [form, setForm] = useState<FormState | null>(null);
  const [drill, setDrill] = useState<{ title: string; items: ProtocolVoyageCout[] } | null>(null);
  const [contextMenu, setContextMenu] = useState<{ x: number; y: number; item: ProtocolVoyageCout } | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [bulkProgress, setBulkProgress] = useState<{ current: number; total: number } | null>(null);

  const load = useCallback(async (silent = false) => {
    if (silent) setRefreshing(true);
    else setLoading(true);
    try {
      const [voyagesRes, employeesRes, departmentsRes, costCentersRes, peopleRes, freqRes] = await Promise.all([
        fetch('/api/protocol/voyages'),
        fetch('/api/employees'),
        fetch('/api/settings/departments'),
        fetch('/api/settings/cost-centers'),
        fetch('/api/protocol/voyages/people'),
        fetch(`/api/protocol/voyages/frequency?year=${year}`),
      ]);
      if (!voyagesRes.ok) throw new Error(await readError(voyagesRes));
      const voyages = (await voyagesRes.json()) as ProtocolVoyageCout[];
      setItems(Array.isArray(voyages) ? voyages : []);
      if (employeesRes.ok) {
        const people = (await employeesRes.json()) as Employee[];
        setEmployees(Array.isArray(people) ? people : []);
      }
      if (departmentsRes.ok) {
        const list = (await departmentsRes.json()) as DepartmentSetting[];
        setDepartments(Array.isArray(list) ? list : []);
      }
      if (costCentersRes.ok) {
        const list = (await costCentersRes.json()) as CostCenterSetting[];
        setCostCenters(Array.isArray(list) ? list : []);
      }
      if (peopleRes.ok) {
        const people = (await peopleRes.json()) as { dependants?: Employee[] };
        setDependants(Array.isArray(people.dependants) ? people.dependants : []);
      }
      if (freqRes.ok) {
        const freq = (await freqRes.json()) as { rows?: TravelFrequencyComputedRow[] };
        setFrequencyRows(Array.isArray(freq.rows) ? freq.rows : []);
      }
    } catch (err) {
      await showError(err instanceof Error ? err.message : 'Chargement impossible');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [year]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    setSelectedIds(new Set());
  }, [tab, year, month, search]);

  const years = useMemo(() => {
    const set = new Set<number>([new Date().getFullYear(), 2026]);
    for (const item of items) {
      const value = Number(item.date.slice(0, 4));
      if (Number.isFinite(value) && value > 1900) set.add(value);
    }
    return [...set].sort((a, b) => b - a);
  }, [items]);

  const yearItems = useMemo(
    () => items.filter((item) => item.date.startsWith(String(year))),
    [items, year],
  );

  const periodItems = useMemo(() => {
    if (month === 0) return yearItems;
    const prefix = `${year}-${padMonth(month)}`;
    return yearItems.filter((item) => item.date.startsWith(prefix));
  }, [month, year, yearItems]);

  const totals = useMemo(() => {
    const sum = (pick: (item: ProtocolVoyageCout) => number) => periodItems.reduce((acc, item) => acc + pick(item), 0);
    const count = periodItems.length;
    const global = sum((item) => item.coutTotal);
    const yearTotal = yearItems.reduce((acc, item) => acc + item.coutTotal, 0);
    return {
      global,
      yearTotal,
      count,
      moyen: count ? global / count : 0,
      nuits: sum((item) => item.nbreNuits),
      hebergement: sum((item) => item.coutHotel),
      ticket: sum((item) => item.ticketAvion),
      visa: sum((item) => item.visaVolant),
      lettre: sum((item) => item.lettreLegaliser),
      goPass: sum((item) => item.goPass),
      transfert: sum((item) => item.transfert),
      tauxBillets: global ? sum((item) => item.ticketAvion) / global : 0,
    };
  }, [periodItems, yearItems]);

  const monthly = useMemo(() => MONTHS_SHORT.map((label, index) => ({
    label,
    value: items
      .filter((item) => item.date.startsWith(`${year}-${padMonth(index + 1)}`))
      .reduce((sum, item) => sum + item.coutTotal, 0),
  })), [items, year]);

  const destinations = useMemo(() => {
    const map = new Map<string, number>();
    for (const item of periodItems) map.set(item.destination, (map.get(item.destination) ?? 0) + item.coutTotal);
    return [...map.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5)
      .map(([label, value]) => ({ label, value }));
  }, [periodItems]);

  const natures = useMemo(() => PROTOCOL_VOYAGE_COST_NATURES.map((nature) => ({
    label: nature.label,
    value: periodItems.reduce((sum, item) => sum + item[nature.id], 0),
  })), [periodItems]);

  const voyageurs = useMemo(() => {
    const map = new Map<string, number>();
    for (const item of periodItems) map.set(item.voyageur, (map.get(item.voyageur) ?? 0) + item.coutTotal);
    return [...map.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5)
      .map(([label, value]) => ({ label, value }));
  }, [periodItems]);

  const peopleCatalog = useMemo(
    () => [...employees, ...dependants],
    [employees, dependants],
  );
  const orgLookup = useMemo(
    () => buildProtocolVoyageOrgLookup(peopleCatalog, { departments, costCenters }),
    [costCenters, departments, peopleCatalog],
  );

  const byDepartment = useMemo(() => groupProtocolVoyageCosts(
    periodItems.map((item) => ({ label: orgLookup.departementOf(item), value: item.coutTotal })),
  ), [orgLookup, periodItems]);

  const byCostCenter = useMemo(() => groupProtocolVoyageCosts(
    periodItems.map((item) => ({ label: orgLookup.centreCoutOf(item), value: item.coutTotal })),
  ), [orgLookup, periodItems]);

  const activeDepartments = useMemo(
    () => departments.filter((item) => item.active !== false),
    [departments],
  );

  const activeCostCenters = useMemo(
    () => costCenters.filter((item) => item.active !== false),
    [costCenters],
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return periodItems;
    return periodItems.filter((item) => [
      item.numero, item.voyageur, item.destination, item.categorieHotel, item.departement, item.centreCout,
    ].join(' ').toLowerCase().includes(q));
  }, [periodItems, search]);

  const formLinked = form?.voyageurMatricule
    ? peopleCatalog.find((employee) => employee.matricule === form.voyageurMatricule)
    : undefined;
  const departmentSuggestions = useMemo(() => {
    const names = activeDepartments.map((item) => item.name.trim()).filter(Boolean);
    return [...new Set(names)].sort((a, b) => a.localeCompare(b, 'fr', { sensitivity: 'base' }));
  }, [activeDepartments]);
  const costCenterSuggestions = useMemo(() => {
    const labels = activeCostCenters.map((item) => {
      const code = item.code.trim();
      const name = item.name.trim();
      if (!code) return name;
      return name && name !== code ? `${code} — ${name}` : code;
    }).filter(Boolean);
    return [...new Set(labels)].sort((a, b) => a.localeCompare(b, 'fr', { sensitivity: 'base' }));
  }, [activeCostCenters]);
  const formCostCenterSuggestions = useMemo(() => {
    if (!form) return costCenterSuggestions;
    const scoped = costCentersForDepartment(
      activeCostCenters,
      activeDepartments,
      form.departement,
      form.centreCout,
    ).map((item) => {
      const code = item.code.trim();
      const name = item.name.trim();
      if (!code) return name;
      return name && name !== code ? `${code} — ${name}` : code;
    }).filter(Boolean);
    return [...new Set(scoped)].sort((a, b) => a.localeCompare(b, 'fr', { sensitivity: 'base' }));
  }, [activeCostCenters, activeDepartments, costCenterSuggestions, form]);

  const previewHotel = computeCoutHotel(num(form?.hotelNuit ?? ''), Math.round(num(form?.nbreNuits ?? '')));
  const previewTotal = form ? computeCoutTotal({
    ticketAvion: num(form.ticketAvion),
    visaVolant: num(form.visaVolant),
    lettreLegaliser: num(form.lettreLegaliser),
    goPass: num(form.goPass),
    transfert: num(form.transfert),
    coutHotel: previewHotel,
    appartement: num(form.appartement),
    autresCharges: num(form.autresCharges),
  }) : 0;

  function openDrill(title: string, list: ProtocolVoyageCout[]) {
    setDrill({ title: `Voir la liste — ${title}`, items: list });
  }

  function drillRows(list: ProtocolVoyageCout[]): DashboardListRow[] {
    return list.map((item) => ({
      id: item.id,
      cells: {
        date: formatDate(item.date),
        voyageur: item.voyageur,
        departement: orgLookup.departementOf(item) || '—',
        centreCout: orgLookup.centreCoutOf(item) || '—',
        destination: item.destination,
        billets: moneyLabel(item.ticketAvion),
        hebergement: moneyLabel(item.coutHotel + item.appartement),
        total: moneyLabel(item.coutTotal),
      },
    }));
  }

  function natureItems(id: ProtocolVoyageCostNature): ProtocolVoyageCout[] {
    return periodItems.filter((item) => item[id] > 0);
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    if (!form || busy) return;
    if (!form.departement.trim() || !form.centreCout.trim()) {
      await showError('Département et centre de coût requis');
      return;
    }
    setBusy(true);
    try {
      const payload = {
        date: form.date,
        voyageur: form.voyageur.trim(),
        voyageurMatricule: form.voyageurMatricule.trim(),
        departement: form.departement.trim(),
        centreCout: costCenterValueFromSuggestion(form.centreCout),
        destination: form.destination.trim(),
        ticketAvion: num(form.ticketAvion),
        visaVolant: num(form.visaVolant),
        lettreLegaliser: num(form.lettreLegaliser),
        goPass: num(form.goPass),
        transfert: num(form.transfert),
        hotelNuit: num(form.hotelNuit),
        nbreNuits: Math.round(num(form.nbreNuits)),
        categorieHotel: form.categorieHotel.trim(),
        appartement: num(form.appartement),
        autresCharges: num(form.autresCharges),
        voyageScope: form.voyageScope,
      };
      const response = await fetch(form.id ? `/api/protocol/voyages/${form.id}` : '/api/protocol/voyages', {
        method: form.id ? 'PATCH' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      if (!response.ok) throw new Error(await readError(response));
      setForm(null);
      await showSuccess(form.id ? 'Voyage mis à jour' : 'Voyage enregistré');
      await load(true);
    } catch (err) {
      await showError(err instanceof Error ? err.message : 'Enregistrement impossible');
    } finally {
      setBusy(false);
    }
  }

  async function remove(item: ProtocolVoyageCout) {
    const ok = await confirmDelete('Supprimer ce voyage ?', `${item.numero} — ${item.voyageur}`);
    if (!ok) return;
    setBusy(true);
    try {
      const response = await fetch(`/api/protocol/voyages/${item.id}`, { method: 'DELETE' });
      if (!response.ok) throw new Error(await readError(response));
      await showSuccess('Voyage supprimé');
      await load(true);
    } catch (err) {
      await showError(err instanceof Error ? err.message : 'Suppression impossible');
    } finally {
      setBusy(false);
    }
  }

  function toggleSelected(id: string) {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function toggleAllSelected(list: ProtocolVoyageCout[]) {
    setSelectedIds((prev) => {
      const allOn = list.length > 0 && list.every((item) => prev.has(item.id));
      return allOn ? new Set() : new Set(list.map((item) => item.id));
    });
  }

  async function removeSelected(list: ProtocolVoyageCout[]) {
    const chosen = list.filter((item) => selectedIds.has(item.id));
    if (!chosen.length || busy) return;
    const ok = await confirmDelete(
      `Supprimer ${chosen.length} voyage(s) ?`,
      chosen.slice(0, 6).map((item) => item.numero).join(', ')
        + (chosen.length > 6 ? ` et ${chosen.length - 6} autre(s)` : ''),
    );
    if (!ok) return;
    setBusy(true);
    setBulkProgress({ current: 0, total: chosen.length });
    let failed = 0;
    try {
      for (let index = 0; index < chosen.length; index += 1) {
        const response = await fetch(`/api/protocol/voyages/${chosen[index].id}`, { method: 'DELETE' });
        if (!response.ok) failed += 1;
        setBulkProgress({ current: index + 1, total: chosen.length });
      }
      setSelectedIds(new Set());
      if (failed) await showError(`${failed} suppression(s) impossible(s)`);
      else await showSuccess(`${chosen.length} voyage(s) supprimé(s)`);
      await load(true);
    } catch (err) {
      await showError(err instanceof Error ? err.message : 'Suppression impossible');
      await load(true);
    } finally {
      setBusy(false);
      setBulkProgress(null);
    }
  }

  async function exportExcel() {
    if (exporting) return;
    setExporting(true);
    try {
      const params = new URLSearchParams({ year: String(year) });
      const response = await fetch(`/api/protocol/voyages/export?${params}`);
      if (!response.ok) throw new Error(await readError(response));
      const blob = await response.blob();
      const disposition = response.headers.get('Content-Disposition') ?? '';
      const filename = disposition.match(/filename="([^"]+)"/i)?.[1]
        ?? `gestion-voyage-${year}.xlsx`;
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = filename;
      anchor.click();
      URL.revokeObjectURL(url);
      await showSuccess('Export Excel : voyages, synthèse et fréquences');
    } catch (err) {
      await showError(err instanceof Error ? err.message : 'Export Excel impossible');
    } finally {
      setExporting(false);
    }
  }

  async function importFile(file: File) {
    setImporting(true);
    try {
      const body = new FormData();
      body.append('file', file);
      body.append('year', String(year));
      const response = await fetch('/api/protocol/voyages/import', { method: 'POST', body });
      if (!response.ok) throw new Error(await readError(response));
      const json = await response.json() as {
        imported?: number;
        skipped?: number;
        frequencyImported?: number;
        frequencySkipped?: number;
      };
      const freq = json.frequencyImported || json.frequencySkipped
        ? `, fréquences ${json.frequencyImported ?? 0} / ignoré ${json.frequencySkipped ?? 0}`
        : '';
      await showSuccess(`Import : ${json.imported ?? 0} voyage(s), ${json.skipped ?? 0} ignoré(s)${freq}`);
      await load(true);
    } catch (err) {
      await showError(err instanceof Error ? err.message : 'Import impossible');
    } finally {
      setImporting(false);
      if (importRef.current) importRef.current.value = '';
    }
  }

  function menuItems(item: ProtocolVoyageCout): ContextMenuItem[] {
    const actions: ContextMenuItem[] = [];
    if (canEdit) actions.push({ id: 'edit', label: 'Modifier', icon: 'edit', onClick: () => setForm(formFrom(item, peopleCatalog)) });
    if (canDelete) actions.push({ id: 'delete', label: 'Supprimer', icon: 'delete', danger: true, onClick: () => void remove(item) });
    return actions;
  }

  const kpi = (label: string, value: string, tone: string, list?: ProtocolVoyageCout[]) => {
    const className = `card card-glow ${tone} guest-house-kpi-card charroi-kpi-card dependants-kpi-clickable`;
    if (!list) {
      return (
        <div className={`card card-glow ${tone} guest-house-kpi-card charroi-kpi-card`}>
          <div className="guest-house-kpi-text">
            <div className="card-label">{label}</div>
            <div className="card-value">{value}</div>
          </div>
        </div>
      );
    }
    return (
      <button type="button" className={className} title={`Voir la liste — ${label}`} onClick={() => openDrill(label, list)}>
        <div className="guest-house-kpi-text">
          <div className="card-label">{label}</div>
          <div className="card-value">{value}</div>
        </div>
      </button>
    );
  };

  return (
    <PermissionGate menuId={MENU} action="view">
      <div className={`charroi-page protocol-voyage-page${tab === 'frequence' ? ' charroi-fill' : ''}`}>
        <div className="page-header page-header-with-tabs">
          <div>
            <div className="page-header-title-row">
              <h2>Gestion de voyage</h2>
              <RefreshButton onClick={() => void load(true)} loading={refreshing} />
            </div>
            <p>Suivi des coûts : billets, visas, Go Pass, transferts et hébergement.</p>
          </div>
          <div className="guest-house-header-actions">
            <div className="guest-house-toolbar-right">
              <div className="tabs header-tabs header-tabs-compact guest-house-main-tabs">
                <button type="button" className={`tab-btn tab-btn-sm${tab === 'dashboard' ? ' active' : ''}`} onClick={() => setTab('dashboard')}>Dashboard</button>
                <button type="button" className={`tab-btn tab-btn-sm${tab === 'liste' ? ' active' : ''}`} onClick={() => setTab('liste')}>Voyages</button>
                <button type="button" className={`tab-btn tab-btn-sm${tab === 'frequence' ? ' active' : ''}`} onClick={() => setTab('frequence')}>Fréquence</button>
              </div>
              {canExport && (
                <button
                  type="button"
                  className="btn btn-sm btn-with-icon protocol-voyage-excel"
                  title="Exporter. Formules sur les coûts, le mois, les fréquences (utilisé / soldes) et liste déroulante Type de voyage."
                  aria-label="Exporter Excel"
                  disabled={exporting || loading}
                  onClick={() => void exportExcel()}
                >
                  {exporting ? <span className="btn-spinner" aria-hidden="true" /> : (
                    <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                      <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                      <polyline points="7 10 12 15 17 10" />
                      <line x1="12" y1="15" x2="12" y2="3" />
                    </svg>
                  )}
                  <span>{exporting ? 'Export…' : 'Export Excel'}</span>
                </button>
              )}
              <div className="charroi-voyage-period">
                <label>
                  Année
                  <select value={year} onChange={(event) => setYear(Number(event.target.value))}>
                    {years.map((value) => <option key={value} value={value}>{value}</option>)}
                  </select>
                </label>
                <label>
                  Mois
                  <select value={month} onChange={(event) => setMonth(Number(event.target.value))}>
                    <option value={0}>Tous</option>
                    {MONTHS.map((label, index) => <option key={label} value={index + 1}>{label}</option>)}
                  </select>
                </label>
              </div>
            </div>
          </div>
        </div>

        {loading && tab !== 'frequence' ? (
          <div className="protocol-voyage-page-skeleton" aria-busy="true" aria-label="Chargement">
            <div className="protocol-voyage-page-skeleton-kpis">
              {Array.from({ length: 6 }, (_, index) => (
                <div key={index} className="protocol-frequency-sk protocol-voyage-page-skeleton-kpi" />
              ))}
            </div>
            <div className="protocol-frequency-sk protocol-voyage-page-skeleton-block" />
            <div className="protocol-voyage-page-skeleton-charts">
              {Array.from({ length: 3 }, (_, index) => (
                <div key={index} className="protocol-frequency-sk protocol-voyage-page-skeleton-block" />
              ))}
            </div>
          </div>
        ) : null}

        {!loading && tab === 'dashboard' && (
          <div className="charroi-voyage-dash">
            <div className="protocol-voyage-kpis">
              {kpi('Coût global', moneyLabel(totals.global), 'card-glow-cyan', periodItems)}
              {kpi(`Cumul ${year}`, moneyLabel(totals.yearTotal), 'card-glow-pink', yearItems)}
              {kpi('Voyages', String(totals.count), 'card-glow-amber', periodItems)}
              {kpi('Coût moyen / voyage', moneyLabel(totals.moyen), 'card-glow-violet')}
              {kpi('Nuits réservées', String(totals.nuits), 'card-glow-green', periodItems.filter((item) => item.nbreNuits > 0))}
              {kpi('Hébergement', moneyLabel(totals.hebergement), 'card-glow-red', periodItems.filter((item) => item.coutHotel > 0))}
            </div>
            <div className="protocol-voyage-stats">
              {([
                ['Visa volant', totals.visa, 'visaVolant'],
                ['Lettre à légaliser', totals.lettre, 'lettreLegaliser'],
                ['Go Pass', totals.goPass, 'goPass'],
                ['Transferts', totals.transfert, 'transfert'],
              ] as const).map(([label, value, key]) => (
                <button key={key} type="button" title={`Voir la liste — ${label}`} onClick={() => openDrill(label, natureItems(key))}>
                  <span>{label}</span>
                  <strong>{moneyLabel(value)}</strong>
                </button>
              ))}
              <div>
                <span>Taux billets avion</span>
                <strong>{Math.round(totals.tauxBillets * 1000) / 10}%</strong>
              </div>
            </div>
            <DependantsBarChart
              title={`Coût par mois — ${year}`}
              items={monthly}
              compact
              fitAll
              formatValue={moneyLabel}
              onItemClick={(label) => {
                const index = MONTHS_SHORT.indexOf(label);
                openDrill(`${label} ${year}`, items.filter((item) => item.date.startsWith(`${year}-${padMonth(index + 1)}`)));
              }}
            />
            <div className="protocol-voyage-charts">
              <DependantsBarChart
                title="Top destinations"
                items={destinations}
                compact
                formatValue={moneyLabel}
                onItemClick={(label) => openDrill(label, periodItems.filter((item) => item.destination === label))}
              />
              <DependantsBarChart
                title="Nature de coût"
                items={natures}
                compact
                fitAll
                formatValue={moneyLabel}
                onItemClick={(label) => {
                  const nature = PROTOCOL_VOYAGE_COST_NATURES.find((item) => item.label === label);
                  if (!nature) return;
                  openDrill(label, natureItems(nature.id));
                }}
              />
              <DependantsBarChart
                title="Top voyageurs"
                items={voyageurs}
                compact
                formatValue={moneyLabel}
                onItemClick={(label) => openDrill(label, periodItems.filter((item) => item.voyageur === label))}
              />
            </div>
            <div className="protocol-voyage-charts protocol-voyage-charts-org">
              <DependantsBarChart
                title="Par département"
                items={byDepartment}
                compact
                fitAll
                formatValue={moneyLabel}
                onItemClick={(label) => openDrill(
                  label,
                  periodItems.filter((item) => (orgLookup.departementOf(item) || PROTOCOL_VOYAGE_UNASSIGNED) === label),
                )}
              />
              <DependantsBarChart
                title="Par centre de coût"
                items={byCostCenter}
                compact
                formatValue={moneyLabel}
                onItemClick={(label) => openDrill(
                  label,
                  periodItems.filter((item) => (orgLookup.centreCoutOf(item) || PROTOCOL_VOYAGE_UNASSIGNED) === label),
                )}
              />
            </div>
          </div>
        )}

        {tab === 'frequence' && (
          <ProtocolFrequencyPanel
            year={year}
            canCreate={canCreate}
            canEdit={canEdit}
            canDelete={canDelete}
            employees={employees}
            dependants={dependants}
            costCenterSuggestions={costCenterSuggestions}
            voyages={yearItems}
            onEditVoyage={(item) => setForm(formFrom(item, peopleCatalog))}
            onVoyageChanged={() => void load(true)}
          />
        )}

        {!loading && tab === 'liste' && (
          <>
            <div className="panel docs-filter-bar-compact charroi-filters">
              <input className="search-input" type="search" placeholder="Rechercher voyageur, destination, département…" value={search} onChange={(event) => setSearch(event.target.value)} />
              {canImport && (
                <>
                  <input
                    ref={importRef}
                    type="file"
                    accept=".xlsx,.xls"
                    hidden
                    onChange={(event) => {
                      const file = event.target.files?.[0];
                      if (file) void importFile(file);
                    }}
                  />
                  <button
                    type="button"
                    className="btn btn-sm btn-with-icon"
                    title="Importer un Excel au même format que l’export (voyages et fréquences)"
                    disabled={importing || loading}
                    onClick={() => importRef.current?.click()}
                  >
                    {importing ? <span className="btn-spinner" aria-hidden="true" /> : (
                      <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                        <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                        <polyline points="17 8 12 3 7 8" />
                        <line x1="12" y1="3" x2="12" y2="15" />
                      </svg>
                    )}
                    <span>{importing ? 'Import…' : 'Importer'}</span>
                  </button>
                </>
              )}
              {canCreate && (
                <button type="button" className="btn btn-accent charroi-voyage-add" title="Nouveau voyage" aria-label="Nouveau voyage" onClick={() => setForm(emptyForm())}>
                  <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden>
                    <path d="M12 5v14M5 12h14" />
                  </svg>
                </button>
              )}
            </div>
            {filtered.length === 0 ? (
              <div className="charroi-voyage-empty">
                <svg className="charroi-voyage-empty-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.2" aria-hidden>
                  <path d="M3 17h2l1.2-3.2A2 2 0 0 1 8.1 12h7.8a2 2 0 0 1 1.9 1.4L19 17h2" />
                  <circle cx="7.5" cy="17.5" r="1.5" />
                  <circle cx="16.5" cy="17.5" r="1.5" />
                  <path d="M4 8c2.2-3 4.6-4.5 8-4.5S17.8 5 20 8" />
                </svg>
                <p>Aucun voyage pour ce filtre.</p>
              </div>
            ) : (
              <>
                {canDelete && selectedIds.size > 0 && (
                  <ProtocolTableBulkBar
                    count={filtered.filter((item) => selectedIds.has(item.id)).length}
                    busy={busy}
                    progress={bulkProgress}
                    onDelete={() => void removeSelected(filtered)}
                  />
                )}
                <div className="table-wrap charroi-table-wrap">
                  <table className="data-table charroi-table protocol-voyage-table">
                    <thead>
                      <tr>
                        {canDelete && (
                          <th className="charroi-voyage-select-col">
                            <SelectAllCheckbox
                              checked={filtered.length > 0 && filtered.every((item) => selectedIds.has(item.id))}
                              indeterminate={
                                selectedIds.size > 0
                                && !filtered.every((item) => selectedIds.has(item.id))
                                && filtered.some((item) => selectedIds.has(item.id))
                              }
                              label="Sélectionner tous les voyages affichés"
                              onChange={() => toggleAllSelected(filtered)}
                            />
                          </th>
                        )}
                        <th>Date</th>
                        <th>Voyageur</th>
                        <th>Département</th>
                        <th>Centre de coût</th>
                        <th>Destination</th>
                        <th>Billets</th>
                        <th>Hôtel</th>
                        <th>Autres</th>
                        <th>Total</th>
                        <th />
                      </tr>
                    </thead>
                    <tbody>
                      {filtered.map((item) => (
                        <tr
                          key={item.id}
                          className={selectedIds.has(item.id) ? 'is-selected' : undefined}
                          title="Clic droit pour les actions"
                          onContextMenu={(event) => {
                            event.preventDefault();
                            if (menuItems(item).length === 0) return;
                            setContextMenu({ x: event.clientX, y: event.clientY, item });
                          }}
                        >
                          {canDelete && (
                            <td className="charroi-voyage-select-col" onClick={(event) => event.stopPropagation()}>
                              <input
                                type="checkbox"
                                checked={selectedIds.has(item.id)}
                                aria-label={`Sélectionner ${item.numero}`}
                                onChange={() => toggleSelected(item.id)}
                              />
                            </td>
                          )}
                          <td>{formatDate(item.date)}</td>
                          <td><strong>{item.voyageur}</strong></td>
                          <td>{orgLookup.departementOf(item) || '—'}</td>
                          <td>{orgLookup.centreCoutOf(item) || '—'}</td>
                          <td>{item.destination}</td>
                          <td>{moneyLabel(item.ticketAvion)}</td>
                          <td>{moneyLabel(item.coutHotel)}{item.nbreNuits ? <div className="text-muted">{item.nbreNuits} nuit{item.nbreNuits > 1 ? 's' : ''}</div> : null}</td>
                          <td>{moneyLabel(item.visaVolant + item.lettreLegaliser + item.goPass + item.transfert + item.appartement + item.autresCharges)}</td>
                          <td><strong>{moneyLabel(item.coutTotal)}</strong></td>
                          <td className="charroi-actions-cell">
                            <CardActionMenu items={menuItems(item)} ariaLabel={`Actions — ${item.numero}`} />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </>
        )}

        {form && (
          <div className="modal-overlay open" onClick={() => setForm(null)}>
            <div className="modal modal-lg modal-form" onClick={(event) => event.stopPropagation()}>
              <form onSubmit={(event) => void save(event)}>
                <div className="modal-header">
                  <h3>{form.id ? 'Modifier le voyage' : 'Nouveau voyage'}</h3>
                  <button type="button" className="modal-close" onClick={() => setForm(null)}>×</button>
                </div>
                <div className="modal-body">
                  <div className="form-grid">
                    <div className="form-group">
                      <label>Date</label>
                      <input type="date" required value={form.date} onChange={(event) => setForm({ ...form, date: event.target.value })} />
                    </div>
                    <div className="form-group">
                      <label>Voyageur</label>
                      <EmployeeSuggestInput
                        employees={employees}
                        extraEmployees={dependants}
                        extraKind="Dépendant"
                        value={form.voyageur}
                        required
                        placeholder="Employé PPC, dépendant ou saisie libre"
                        onChange={(value) => setForm({
                          ...form,
                          voyageur: value,
                          voyageurMatricule: '',
                          departement: '',
                          centreCout: '',
                        })}
                        onEmployeeSelect={(employee) => setForm({
                          ...form,
                          voyageur: employee.nom,
                          voyageurMatricule: employee.matricule,
                          ...orgFromEmployee(employee),
                        })}
                      />
                      {(() => {
                        const match = frequencyRows.find((row) => frequencyPersonMatchesTrip(row, {
                          date: form.date || new Date().toISOString().slice(0, 10),
                          employee: form.voyageur,
                          matricule: form.voyageurMatricule,
                        }));
                        if (!match) return null;
                        const exhausted = match.soldes <= 0;
                        return (
                          <span
                            className={`travel-quota-badge${exhausted ? ' is-exhausted' : match.soldes === 1 ? ' is-low' : ''}`}
                            title={match.formuleUtilise}
                          >
                            Quota {match.year} · {match.totalBillets} billet{match.totalBillets > 1 ? 's' : ''} · {match.utilise} utilisé · solde {match.soldes}
                            {match.destination ? ` · ${match.destination}` : ''}
                          </span>
                        );
                      })()}
                    </div>
                    <div className="form-group">
                      <label htmlFor="voyage-scope">Type de voyage</label>
                      <select
                        id="voyage-scope"
                        value={form.voyageScope}
                        onChange={(event) => setForm({
                          ...form,
                          voyageScope: parseProtocolVoyageScope(event.target.value, form.destination),
                        })}
                      >
                        {PROTOCOL_VOYAGE_SCOPE_OPTIONS.map((option) => (
                          <option key={option.id} value={option.id}>{option.label}</option>
                        ))}
                      </select>
                    </div>
                    <div className="form-group">
                      <label htmlFor="voyage-departement">Département</label>
                      <TextSuggestInput
                        id="voyage-departement"
                        value={form.departement}
                        onChange={(value) => {
                          const departement = departmentValueFromSuggestion(value);
                          const nextCenters = costCentersForDepartment(
                            activeCostCenters,
                            activeDepartments,
                            departement,
                            '',
                          );
                          const keepCenter = nextCenters.some((item) => item.code === form.centreCout || item.name === form.centreCout);
                          setForm({
                            ...form,
                            departement,
                            centreCout: keepCenter ? form.centreCout : '',
                          });
                        }}
                        suggestions={departmentSuggestions}
                        placeholder="Saisir ou rechercher un département"
                      />
                      <span className="text-muted protocol-voyage-org-hint">
                        {formLinked?.departement?.trim()
                          ? 'Prérempli depuis la fiche, modifiable à la saisie.'
                          : 'Saisissez un département : les suggestions s’affichent en cours de frappe.'}
                      </span>
                    </div>
                    <div className="form-group">
                      <label htmlFor="voyage-centre-cout">Centre de coût</label>
                      <TextSuggestInput
                        id="voyage-centre-cout"
                        value={form.centreCout}
                        onChange={(value) => setForm({ ...form, centreCout: costCenterValueFromSuggestion(value) })}
                        suggestions={formCostCenterSuggestions}
                        placeholder="Rechercher un centre de coût"
                      />
                    </div>
                    <div className="form-group" style={{ gridColumn: '1 / -1' }}>
                      <label>Destination</label>
                      <input
                        required
                        value={form.destination}
                        placeholder="Kinshasa - Nairobi - Kinshasa"
                        onChange={(event) => {
                          const destination = event.target.value;
                          setForm({
                            ...form,
                            destination,
                            voyageScope: isInterregionalItinerary(destination)
                              ? 'interregional'
                              : form.voyageScope,
                          });
                        }}
                      />
                    </div>
                    <div className="form-group" style={{ gridColumn: '1 / -1' }}>
                      <table className="data-table protocol-voyage-charges">
                        <thead>
                          <tr>
                            <th>Charge</th>
                            <th>Montant ($)</th>
                          </tr>
                        </thead>
                        <tbody>
                          {([
                            ['ticketAvion', 'Ticket avion'],
                            ['visaVolant', 'Visa volant'],
                            ['lettreLegaliser', 'Lettre à légaliser'],
                            ['goPass', 'Go Pass'],
                            ['transfert', 'Transfert aéroport–ville'],
                            ['appartement', 'Appartement'],
                          ] as const).map(([key, label]) => (
                            <tr key={key}>
                              <th scope="row">{label}</th>
                              <td>
                                <input
                                  type="number"
                                  min={0}
                                  step="0.01"
                                  value={form[key]}
                                  aria-label={label}
                                  onChange={(event) => setForm({ ...form, [key]: event.target.value })}
                                />
                              </td>
                            </tr>
                          ))}
                          <tr>
                            <th scope="row">Hôtel / nuit</th>
                            <td>
                              <input
                                type="number"
                                min={0}
                                step="0.01"
                                value={form.hotelNuit}
                                aria-label="Hôtel par nuit"
                                onChange={(event) => setForm({ ...form, hotelNuit: event.target.value })}
                              />
                            </td>
                          </tr>
                          <tr>
                            <th scope="row">Nombre de nuits</th>
                            <td>
                              <input
                                type="number"
                                min={0}
                                step="1"
                                value={form.nbreNuits}
                                aria-label="Nombre de nuits"
                                onChange={(event) => setForm({ ...form, nbreNuits: event.target.value })}
                              />
                            </td>
                          </tr>
                          <tr>
                            <th scope="row">Catégorie hôtel</th>
                            <td>
                              <input
                                value={form.categorieHotel}
                                aria-label="Catégorie hôtel"
                                onChange={(event) => setForm({ ...form, categorieHotel: event.target.value })}
                              />
                            </td>
                          </tr>
                          <tr>
                            <th scope="row">Coût hôtel</th>
                            <td><input readOnly value={moneyLabel(previewHotel)} aria-label="Coût hôtel" /></td>
                          </tr>
                          <tr>
                            <th scope="row">Autres charges</th>
                            <td>
                              <input
                                type="number"
                                min={0}
                                step="0.01"
                                value={form.autresCharges}
                                aria-label="Autres charges"
                                onChange={(event) => setForm({ ...form, autresCharges: event.target.value })}
                              />
                            </td>
                          </tr>
                          <tr className="is-total">
                            <th scope="row">Coût total</th>
                            <td><input readOnly value={moneyLabel(previewTotal)} aria-label="Coût total" /></td>
                          </tr>
                        </tbody>
                      </table>
                    </div>
                  </div>
                </div>
                <div className="modal-footer">
                  <button type="button" className="btn btn-outline" onClick={() => setForm(null)} disabled={busy}>Fermer</button>
                  <button type="submit" className="btn btn-primary" disabled={busy}>
                    {busy && <span className="btn-spinner" aria-hidden="true" />}
                    {busy ? 'Enregistrement…' : 'Enregistrer'}
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}

        {drill && (
          <DashboardListModal
            title={drill.title}
            columns={DRILL_COLUMNS}
            rows={drillRows(drill.items)}
            onClose={() => setDrill(null)}
            searchPlaceholder="Rechercher un voyage…"
          />
        )}
        {contextMenu && (
          <RowContextMenu
            x={contextMenu.x}
            y={contextMenu.y}
            items={menuItems(contextMenu.item)}
            onClose={() => setContextMenu(null)}
          />
        )}
      </div>
    </PermissionGate>
  );
}

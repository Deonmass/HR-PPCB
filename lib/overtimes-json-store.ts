import 'server-only';

import fs from 'fs';
import fsPromises from 'fs/promises';
import path from 'path';
import {
  DURABLE_OVERTIMES_TIMESHEETS_KEY,
  DURABLE_OVERTIMES_WEEKLY_KEY,
  durableTimesheetsMonthKey,
  hasHydratedRemoteSha,
  hydrateDurableFile,
  isDurableRemoteEnabled,
  persistDurableFile,
  rememberDurableMergeBase,
} from './durable-fs';
import { canPersistProjectFiles, getWritableDataRoot } from './runtime-mode';
import type { TimesheetDayEntry, TimesheetShiftType } from './timesheet-types';
import type { WeeklyOvertimeData, WeeklyOvertimeEntry, WeeklyOvertimeWeek } from './timesheet-weekly-ot';
import { emptyWeeklyOvertimeEntry, weeklyEntryHasHours, weeklyOtKey, weeklyOtWeekKey } from './timesheet-weekly-ot';
import { getTimesheetWeekFromTo } from './timesheet-period';
import { matchesDepartment } from './timesheet-permissions';
import { OVERTIMES_DATA_XLSX_PATH } from './excel-overtimes-paths';

export interface TimesheetPeriodStore {
  days: Record<string, Record<string, TimesheetDayEntry>>;
}

export interface TimesheetEntriesData {
  periods: Record<string, TimesheetPeriodStore>;
}

/** One month, keyed by agent — small GitHub writes, easy merge of concurrent saves. */
export interface TimesheetAgentMonthStore {
  matricule: string;
  days: Record<string, TimesheetDayEntry>;
}

export interface TimesheetMonthFile {
  year: number;
  month: number;
  updatedAt?: string;
  /** True only after the app persisted this month (ignore git seeds online). */
  persistedByApp?: boolean;
  agents: Record<string, TimesheetAgentMonthStore>;
}

function resolveStorePath(relativePath: string): string {
  if (canPersistProjectFiles()) return path.join(process.cwd(), relativePath);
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

function timesheetsLegacyPath(): string {
  return resolveStorePath(path.join('data', 'overtimes', 'timesheets.json'));
}

function timesheetsMonthPath(year: number, month: number): string {
  return resolveStorePath(path.join('data', 'overtimes', 'timesheets', monthFileName(year, month)));
}

function weeklyPath(): string {
  return resolveStorePath(path.join('data', 'overtimes', 'weekly-overtime.json'));
}

function periodKey(year: number, month: number): string {
  return `${year}-${month}`;
}

function monthFileName(year: number, month: number): string {
  return `${String(Math.trunc(year)).padStart(4, '0')}-${String(Math.trunc(month)).padStart(2, '0')}.json`;
}

function monthLockKey(year: number, month: number): string {
  return `timesheets:${monthFileName(year, month)}`;
}

function legacyPeriodKeys(year: number, month: number): string[] {
  const raw = periodKey(year, month);
  const padded = `${year}-${String(month).padStart(2, '0')}`;
  return raw === padded ? [raw] : [raw, padded];
}

function pickLegacyPeriod(data: TimesheetEntriesData, year: number, month: number): TimesheetPeriodStore {
  for (const key of legacyPeriodKeys(year, month)) {
    const period = data.periods[key];
    if (period?.days) return period;
  }
  return { days: {} };
}

function emptyMonthFile(year: number, month: number): TimesheetMonthFile {
  return { year, month, agents: {} };
}

function periodToMonthFile(
  year: number,
  month: number,
  period: TimesheetPeriodStore,
  persistedByApp = false,
): TimesheetMonthFile {
  const agents: Record<string, TimesheetAgentMonthStore> = {};
  for (const [dateKey, dayMap] of Object.entries(period.days ?? {})) {
    for (const [matricule, entry] of Object.entries(dayMap ?? {})) {
      const id = String(matricule).trim();
      if (!id) continue;
      if (!agents[id]) agents[id] = { matricule: id, days: {} };
      agents[id].days[dateKey] = entry;
    }
  }
  const file: TimesheetMonthFile = {
    year,
    month,
    updatedAt: new Date().toISOString(),
    agents,
  };
  if (persistedByApp) file.persistedByApp = true;
  return file;
}

function monthFileToPeriod(file: TimesheetMonthFile): TimesheetPeriodStore {
  const days: Record<string, Record<string, TimesheetDayEntry>> = {};
  for (const [matricule, agent] of Object.entries(file.agents ?? {})) {
    for (const [dateKey, entry] of Object.entries(agent?.days ?? {})) {
      if (!days[dateKey]) days[dateKey] = {};
      days[dateKey][matricule] = entry;
    }
  }
  return { days };
}

function parseMonthFile(raw: unknown, year: number, month: number): TimesheetMonthFile | null {
  if (!raw || typeof raw !== 'object') return null;
  const value = raw as Partial<TimesheetMonthFile> & { days?: TimesheetPeriodStore['days'] };
  if (value.agents && typeof value.agents === 'object') {
    return {
      year: Number(value.year) || year,
      month: Number(value.month) || month,
      updatedAt: value.updatedAt,
      persistedByApp: Boolean(value.persistedByApp),
      agents: value.agents,
    };
  }
  if (value.days && typeof value.days === 'object') {
    const file = periodToMonthFile(year, month, { days: value.days }, Boolean(value.persistedByApp));
    return file;
  }
  return null;
}

async function readJsonFile<T>(repoKey: string, filePath: string, fallback: T): Promise<T> {
  await hydrateDurableFile(repoKey, filePath);
  try {
    const raw = await fsPromises.readFile(filePath, 'utf8');
    return JSON.parse(raw) as T;
  } catch (err) {
    const code = (err as NodeJS.ErrnoException)?.code;
    if (code === 'ENOENT') return fallback;
    throw err;
  }
}

async function writeJsonFile(repoKey: string, filePath: string, value: unknown): Promise<void> {
  await fsPromises.mkdir(path.dirname(filePath), { recursive: true });
  await fsPromises.writeFile(filePath, JSON.stringify(value, null, 2), 'utf8');
  await persistDurableFile(repoKey, filePath);
}

const jsonStoreLocks = new Map<string, Promise<unknown>>();

function withJsonStoreLock<T>(lockKey: string, fn: () => Promise<T>): Promise<T> {
  const previous = jsonStoreLocks.get(lockKey) ?? Promise.resolve();
  const run = previous.then(fn, fn);
  jsonStoreLocks.set(lockKey, run.catch(() => undefined));
  return run;
}

async function loadLegacyTimesheets(): Promise<TimesheetEntriesData> {
  const candidates = [
    path.join(process.cwd(), 'data', 'timesheet', 'entries.json'),
    path.join(process.cwd(), 'data', 'timesheet', 'entries.json.bak'),
  ];
  for (const candidate of candidates) {
    try {
      const raw = await fsPromises.readFile(candidate, 'utf8');
      const json = JSON.parse(raw) as TimesheetEntriesData;
      return { periods: json.periods ?? {} };
    } catch (err) {
      const code = (err as NodeJS.ErrnoException)?.code;
      if (code !== 'ENOENT') throw err;
    }
  }
  // Excel fallback via existing Excel store only if needed — avoid circular import;
  // seed empty and let one-shot Excel read happen through dynamic import.
  try {
    const { readWorkbookForData, getSheetBlock, withExcelLock } = await import('./excel-io');
    const {
      OVERTIMES_PLANNING_SHEET,
      OVERTIMES_DATA_START,
      PLAN_COL,
      PLAN_LAST_COL,
    } = await import('./overtimes-data-columns');
    if (!fs.existsSync(OVERTIMES_DATA_XLSX_PATH)) return { periods: {} };
    return withExcelLock(OVERTIMES_DATA_XLSX_PATH, async () => {
      const wb = await readWorkbookForData(OVERTIMES_DATA_XLSX_PATH);
      if (!wb.Sheets[OVERTIMES_PLANNING_SHEET]) return { periods: {} };
      const sheet = getSheetBlock(wb, OVERTIMES_PLANNING_SHEET, OVERTIMES_DATA_START, {
        keyCol: PLAN_COL.dateKey,
        emptyStreakLimit: 3,
        maxCols: PLAN_LAST_COL,
      });
      const data: TimesheetEntriesData = { periods: {} };
      for (const row of sheet.dataRows) {
        const year = Number(row[PLAN_COL.year]) || 0;
        const month = Number(row[PLAN_COL.month]) || 0;
        const dateKey = String(row[PLAN_COL.dateKey] ?? '').trim();
        if (!year || !month || !dateKey) continue;
        let entries: Record<string, TimesheetDayEntry> = {};
        try {
          const parsed = JSON.parse(String(row[PLAN_COL.entries] ?? '')) as unknown;
          const list = Array.isArray(parsed)
            ? parsed
            : parsed && typeof parsed === 'object'
              ? Object.values(parsed as Record<string, unknown>)
              : [];
          for (const item of list) {
            if (!item || typeof item !== 'object') continue;
            const rowItem = item as Partial<TimesheetDayEntry>;
            const matricule = String(rowItem.matricule ?? '').trim();
            if (!matricule) continue;
            const from = String(rowItem.from ?? '').trim();
            const to = String(rowItem.to ?? '').trim();
            entries[matricule] = {
              matricule,
              present: Boolean(from && to),
              from,
              to,
              shiftType: (rowItem.shiftType as TimesheetShiftType | null) ?? null,
              holiday: Boolean(rowItem.holiday),
              updatedAt: rowItem.updatedAt ? String(rowItem.updatedAt) : undefined,
              updatedBy: rowItem.updatedBy ? String(rowItem.updatedBy) : undefined,
            };
          }
        } catch {
          entries = {};
        }
        if (!Object.keys(entries).length) continue;
        const key = periodKey(year, month);
        if (!data.periods[key]) data.periods[key] = { days: {} };
        data.periods[key].days[dateKey] = entries;
      }
      return data;
    });
  } catch {
    return { periods: {} };
  }
}

async function loadLegacyWeekly(): Promise<WeeklyOvertimeData> {
  const candidates = [
    path.join(process.cwd(), 'data', 'timesheet', 'weekly-ot.json'),
    path.join(process.cwd(), 'data', 'timesheet', 'weekly-ot.json.bak'),
  ];
  for (const candidate of candidates) {
    try {
      const raw = await fsPromises.readFile(candidate, 'utf8');
      return JSON.parse(raw) as WeeklyOvertimeData;
    } catch (err) {
      const code = (err as NodeJS.ErrnoException)?.code;
      if (code !== 'ENOENT') throw err;
    }
  }
  return { periods: {} };
}

async function ensureTimesheetsMigrated(): Promise<void> {
  const exists = await fsPromises.access(timesheetsLegacyPath()).then(() => true).catch(() => false);
  if (exists) return;
  const legacy = await loadLegacyTimesheets();
  await writeJsonFile(DURABLE_OVERTIMES_TIMESHEETS_KEY, timesheetsLegacyPath(), legacy);
}

function monthFileBuffer(file: TimesheetMonthFile): Buffer {
  return Buffer.from(JSON.stringify(file, null, 2), 'utf8');
}

async function readMonthFileFromDisk(year: number, month: number): Promise<TimesheetMonthFile | null> {
  try {
    const raw = await fsPromises.readFile(timesheetsMonthPath(year, month), 'utf8');
    return parseMonthFile(JSON.parse(raw), year, month);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException)?.code;
    if (code === 'ENOENT') return null;
    throw err;
  }
}

async function rememberMonthMergeBase(year: number, month: number, file: TimesheetMonthFile): Promise<void> {
  rememberDurableMergeBase(durableTimesheetsMonthKey(year, month), monthFileBuffer(file));
}

async function readLegacyTimesheetData(): Promise<TimesheetEntriesData> {
  await ensureTimesheetsMigrated();
  return readJsonFile(DURABLE_OVERTIMES_TIMESHEETS_KEY, timesheetsLegacyPath(), { periods: {} });
}

async function readMonthPeriod(year: number, month: number): Promise<TimesheetPeriodStore> {
  const monthlyKey = durableTimesheetsMonthKey(year, month);
  const monthlyPath = timesheetsMonthPath(year, month);
  await hydrateDurableFile(monthlyKey, monthlyPath);
  const monthly = await readMonthFileFromDisk(year, month);
  const remoteMonthly = hasHydratedRemoteSha(monthlyKey);

  if (isDurableRemoteEnabled()) {
    if (remoteMonthly && monthly?.persistedByApp) {
      await rememberMonthMergeBase(year, month, monthly);
      return monthFileToPeriod(monthly);
    }
    const legacy = await readLegacyTimesheetData();
    const period = pickLegacyPeriod(legacy, year, month);
    if (Object.keys(period.days).length) {
      await rememberMonthMergeBase(year, month, periodToMonthFile(year, month, period));
      return period;
    }
    if (monthly) {
      await rememberMonthMergeBase(year, month, monthly);
      return monthFileToPeriod(monthly);
    }
    await rememberMonthMergeBase(year, month, emptyMonthFile(year, month));
    return { days: {} };
  }

  if (monthly) {
    await rememberMonthMergeBase(year, month, monthly);
    return monthFileToPeriod(monthly);
  }

  const legacy = await readLegacyTimesheetData();
  const period = pickLegacyPeriod(legacy, year, month);
  const seed = periodToMonthFile(year, month, period);
  await fsPromises.mkdir(path.dirname(monthlyPath), { recursive: true });
  await fsPromises.writeFile(monthlyPath, monthFileBuffer(seed), 'utf8');
  await rememberMonthMergeBase(year, month, seed);
  return period;
}

async function writeMonthPeriod(year: number, month: number, period: TimesheetPeriodStore): Promise<void> {
  const file = periodToMonthFile(year, month, period, true);
  await writeJsonFile(durableTimesheetsMonthKey(year, month), timesheetsMonthPath(year, month), file);
}

async function ensureWeeklyMigrated(): Promise<void> {
  const exists = await fsPromises.access(weeklyPath()).then(() => true).catch(() => false);
  if (exists) return;
  const legacy = await loadLegacyWeekly();
  await writeJsonFile(DURABLE_OVERTIMES_WEEKLY_KEY, weeklyPath(), legacy);
}

async function readWeeklyData(): Promise<WeeklyOvertimeData> {
  await ensureWeeklyMigrated();
  return readJsonFile(DURABLE_OVERTIMES_WEEKLY_KEY, weeklyPath(), { periods: {} });
}

async function writeWeeklyData(data: WeeklyOvertimeData): Promise<void> {
  await writeJsonFile(DURABLE_OVERTIMES_WEEKLY_KEY, weeklyPath(), data);
}

function normalizeEntry(entry: Partial<TimesheetDayEntry> & { matricule: string }): TimesheetDayEntry {
  const from = entry.from?.trim() ?? '';
  const to = entry.to?.trim() ?? '';
  return {
    matricule: entry.matricule,
    present: Boolean(from && to),
    from,
    to,
    shiftType: entry.shiftType ?? null,
    holiday: Boolean(entry.holiday),
    updatedAt: entry.updatedAt,
    updatedBy: entry.updatedBy,
  };
}

function isActiveEntry(entry: TimesheetDayEntry): boolean {
  return Boolean(entry.from?.trim() && entry.to?.trim());
}

function shouldPersistEntry(entry: TimesheetDayEntry): boolean {
  return isActiveEntry(entry) || entry.shiftType !== null || Boolean(entry.holiday);
}

function isConfiguredEntry(entry: TimesheetDayEntry): boolean {
  return entry.shiftType !== null && entry.shiftType !== undefined;
}

export async function getDepartmentCalendarStatus(
  year: number,
  month: number,
  departmentMatricules: Set<string>,
): Promise<{ savedDateKeys: string[]; completeDateKeys: string[]; planningCompleteDateKeys: string[] }> {
  const total = departmentMatricules.size;
  if (!total) return { savedDateKeys: [], completeDateKeys: [], planningCompleteDateKeys: [] };
  const days = (await readMonthPeriod(year, month)).days;
  const savedDateKeys: string[] = [];
  const completeDateKeys: string[] = [];
  const planningCompleteDateKeys: string[] = [];
  for (const [dateKey, dayEntries] of Object.entries(days)) {
    let configuredCount = 0;
    let activeCount = 0;
    let hasProgress = false;
    for (const matricule of departmentMatricules) {
      const entry = dayEntries[matricule];
      if (!entry) continue;
      if (isConfiguredEntry(entry)) configuredCount += 1;
      if (isActiveEntry(entry)) activeCount += 1;
      if (isConfiguredEntry(entry) || isActiveEntry(entry)) hasProgress = true;
    }
    if (configuredCount === total) planningCompleteDateKeys.push(dateKey);
    if (configuredCount === total || activeCount === total) completeDateKeys.push(dateKey);
    else if (hasProgress) savedDateKeys.push(dateKey);
  }
  return { savedDateKeys, completeDateKeys, planningCompleteDateKeys };
}

export async function getSavedDateKeysForDepartment(
  year: number,
  month: number,
  departmentMatricules: Set<string>,
): Promise<string[]> {
  const { savedDateKeys, completeDateKeys } = await getDepartmentCalendarStatus(year, month, departmentMatricules);
  return [...savedDateKeys, ...completeDateKeys];
}

/** Une lecture du mois, indexée par matricule. Les contractants (CTR-) sont ignorés. */
export async function loadMonthTimesheetByMatricule(
  year: number,
  month: number,
): Promise<Map<string, Record<string, TimesheetDayEntry>>> {
  const period = await readMonthPeriod(year, month);
  const byMatricule = new Map<string, Record<string, TimesheetDayEntry>>();
  for (const [dateKey, dayEntries] of Object.entries(period.days)) {
    for (const [matricule, entry] of Object.entries(dayEntries)) {
      if (matricule.trim().toUpperCase().startsWith('CTR-')) continue;
      let bucket = byMatricule.get(matricule);
      if (!bucket) {
        bucket = {};
        byMatricule.set(matricule, bucket);
      }
      bucket[dateKey] = entry;
    }
  }
  return byMatricule;
}

export async function getEmployeeTimesheetEntries(
  year: number,
  month: number,
  matricule: string,
): Promise<Record<string, TimesheetDayEntry>> {
  const period = await readMonthPeriod(year, month);
  const result: Record<string, TimesheetDayEntry> = {};
  for (const [dateKey, dayEntries] of Object.entries(period.days)) {
    const entry = dayEntries[matricule];
    if (entry) result[dateKey] = entry;
  }
  return result;
}

export async function getDayEntriesMap(
  year: number,
  month: number,
  dateKey: string,
): Promise<Record<string, TimesheetDayEntry>> {
  const period = await readMonthPeriod(year, month);
  return { ...(period.days[dateKey] ?? {}) };
}

export interface SaveDayEntryPayload {
  matricule: string;
  from: string;
  to: string;
  shiftType: TimesheetShiftType | null;
  holiday?: boolean;
}

export interface SaveDayEntriesInput {
  year: number;
  month: number;
  dateKey: string;
  entries: SaveDayEntryPayload[];
  updatedBy: string;
}

function upsertDayEntry(
  dayMap: Record<string, TimesheetDayEntry>,
  entry: SaveDayEntryPayload,
  updatedBy: string,
  now: string,
): void {
  const normalized = normalizeEntry(entry);
  if (!isActiveEntry(normalized)) {
    if (shouldPersistEntry(normalized)) {
      dayMap[entry.matricule] = {
        ...normalized,
        present: false,
        from: '',
        to: '',
        updatedAt: now,
        updatedBy,
      };
    } else {
      delete dayMap[entry.matricule];
    }
    return;
  }
  dayMap[entry.matricule] = { ...normalized, updatedAt: now, updatedBy };
}

export async function saveDayEntries(input: SaveDayEntriesInput): Promise<Record<string, TimesheetDayEntry>> {
  return withJsonStoreLock(monthLockKey(input.year, input.month), async () => {
    const period = await readMonthPeriod(input.year, input.month);
    if (!period.days[input.dateKey]) period.days[input.dateKey] = {};
    const now = new Date().toISOString();
    const dayMap = period.days[input.dateKey];
    for (const entry of input.entries) {
      upsertDayEntry(dayMap, entry, input.updatedBy, now);
    }
    if (!Object.keys(dayMap).length) delete period.days[input.dateKey];
    await writeMonthPeriod(input.year, input.month, period);
    return { ...dayMap };
  });
}

export interface SaveEmployeePeriodInput {
  year: number;
  month: number;
  matricule: string;
  entries: Array<{
    dateKey: string;
    from: string;
    to: string;
    shiftType: TimesheetShiftType | null;
    holiday?: boolean;
  }>;
  updatedBy: string;
}

export async function saveEmployeePeriodEntries(input: SaveEmployeePeriodInput): Promise<void> {
  return withJsonStoreLock(monthLockKey(input.year, input.month), async () => {
    const period = await readMonthPeriod(input.year, input.month);
    const now = new Date().toISOString();
    for (const entry of input.entries) {
      if (!period.days[entry.dateKey]) period.days[entry.dateKey] = {};
      const dayMap = period.days[entry.dateKey];
      upsertDayEntry(
        dayMap,
        {
          matricule: input.matricule,
          from: entry.from,
          to: entry.to,
          shiftType: entry.shiftType,
          holiday: entry.holiday,
        },
        input.updatedBy,
        now,
      );
      if (!Object.keys(dayMap).length) delete period.days[entry.dateKey];
    }
    await writeMonthPeriod(input.year, input.month, period);
  });
}

export async function getPlanningCompleteWeekIndexes(
  year: number,
  month: number,
  departmentMatricules: Set<string>,
  periodDays: Array<{ dateKey: string; isInactive?: boolean }>,
): Promise<number[]> {
  const total = departmentMatricules.size;
  if (!total || !periodDays.length) return [];
  const days = (await readMonthPeriod(year, month)).days;
  const weekCount = Math.ceil(periodDays.length / 7);
  const complete: number[] = [];
  for (let weekIndex = 0; weekIndex < weekCount; weekIndex += 1) {
    const weekDayKeys = periodDays
      .slice(weekIndex * 7, weekIndex * 7 + 7)
      .filter((day) => !day.isInactive)
      .map((day) => day.dateKey);
    if (!weekDayKeys.length) continue;
    let weekComplete = true;
    for (const dateKey of weekDayKeys) {
      const dayEntries = days[dateKey] ?? {};
      let configuredCount = 0;
      for (const matricule of departmentMatricules) {
        const entry = dayEntries[matricule];
        if (entry && isConfiguredEntry(entry)) configuredCount += 1;
      }
      if (configuredCount !== total) {
        weekComplete = false;
        break;
      }
    }
    if (weekComplete) complete.push(weekIndex);
  }
  return complete;
}

export async function getWeekPlanningEntries(
  year: number,
  month: number,
  dateKeys: string[],
): Promise<Record<string, Record<string, TimesheetDayEntry>>> {
  const days = (await readMonthPeriod(year, month)).days;
  const result: Record<string, Record<string, TimesheetDayEntry>> = {};
  for (const dateKey of dateKeys) result[dateKey] = { ...(days[dateKey] ?? {}) };
  return result;
}

export interface SavePlanningWeekInput {
  year: number;
  month: number;
  entries: Array<{
    matricule: string;
    dateKey: string;
    shiftType: TimesheetShiftType | null;
  }>;
  updatedBy: string;
}

export async function savePlanningWeekEntries(input: SavePlanningWeekInput): Promise<void> {
  return withJsonStoreLock(monthLockKey(input.year, input.month), async () => {
    const period = await readMonthPeriod(input.year, input.month);
    const now = new Date().toISOString();
    for (const entry of input.entries) {
      if (!period.days[entry.dateKey]) period.days[entry.dateKey] = {};
      const dayMap = period.days[entry.dateKey];
      if (entry.shiftType === null) {
        delete dayMap[entry.matricule];
        if (!Object.keys(dayMap).length) delete period.days[entry.dateKey];
        continue;
      }
      dayMap[entry.matricule] = {
        matricule: entry.matricule,
        present: false,
        from: '',
        to: '',
        shiftType: entry.shiftType,
        updatedAt: now,
        updatedBy: input.updatedBy,
      };
    }
    await writeMonthPeriod(input.year, input.month, period);
  });
}

export async function clearPlanningWeekEntries(input: {
  year: number;
  month: number;
  dateKeys: string[];
  matricules: Set<string>;
}): Promise<number> {
  let removed = 0;
  await withJsonStoreLock(monthLockKey(input.year, input.month), async () => {
    const period = await readMonthPeriod(input.year, input.month);
    for (const dateKey of input.dateKeys) {
      const dayMap = period.days[dateKey];
      if (!dayMap) continue;
      for (const matricule of input.matricules) {
        if (!dayMap[matricule]) continue;
        delete dayMap[matricule];
        removed += 1;
      }
      if (!Object.keys(dayMap).length) delete period.days[dateKey];
    }
    await writeMonthPeriod(input.year, input.month, period);
  });
  return removed;
}

export async function savePlanningDayEntries(
  input: SaveDayEntriesInput,
): Promise<Record<string, TimesheetDayEntry>> {
  return saveDayEntries({
    ...input,
    entries: input.entries.map((entry) => ({ ...entry, from: '', to: '' })),
  });
}

function syncLockFlags(week: WeeklyOvertimeWeek): void {
  week.locked = Boolean(week.confirmedAt || week.closedAt);
  if (week.closedAt) {
    week.lockedAt = week.closedAt;
    week.lockedBy = week.closedBy;
  } else if (week.confirmedAt) {
    week.lockedAt = week.confirmedAt;
    week.lockedBy = week.confirmedBy;
  } else {
    delete week.lockedAt;
    delete week.lockedBy;
  }
}

function ensureWeekFromTo(year: number, month: number, week: WeeklyOvertimeWeek): void {
  week.weekFromTo = getTimesheetWeekFromTo(year, month, week.weekIndex).label;
}

function findWeekInPeriod(
  weeks: Record<string, WeeklyOvertimeWeek>,
  department: string,
  weekIndex: number,
): WeeklyOvertimeWeek | undefined {
  const direct = weeks[weeklyOtWeekKey(department, weekIndex)];
  if (direct) return direct;
  return Object.values(weeks).find(
    (week) => week.weekIndex === weekIndex && matchesDepartment(week.department, department),
  );
}

function ensureWeek(
  data: WeeklyOvertimeData,
  year: number,
  month: number,
  department: string,
  weekIndex: number,
): WeeklyOvertimeWeek {
  const key = weeklyOtKey(year, month);
  if (!data.periods[key]) data.periods[key] = { weeks: {} };
  const existing = findWeekInPeriod(data.periods[key].weeks, department, weekIndex);
  if (existing) {
    ensureWeekFromTo(year, month, existing);
    return existing;
  }
  const weekKey = weeklyOtWeekKey(department, weekIndex);
  data.periods[key].weeks[weekKey] = {
    weekIndex,
    department,
    weekFromTo: getTimesheetWeekFromTo(year, month, weekIndex).label,
    locked: false,
    entries: {},
  };
  return data.periods[key].weeks[weekKey];
}

function stampUpdated(week: WeeklyOvertimeWeek, userId: string): void {
  week.updatedAt = new Date().toISOString();
  week.updatedBy = userId;
}

/** Toutes les semaines OT d’un mois (tous départements). */
export async function listWeeklyOvertimeWeeks(
  year: number,
  month: number,
): Promise<WeeklyOvertimeWeek[]> {
  const data = await readWeeklyData();
  const weeks = data.periods[weeklyOtKey(year, month)]?.weeks ?? {};
  return Object.values(weeks).map((week) => {
    ensureWeekFromTo(year, month, week);
    syncLockFlags(week);
    return week;
  });
}

export async function getWeeklyOvertimeWeek(
  year: number,
  month: number,
  department: string,
  weekIndex: number,
): Promise<WeeklyOvertimeWeek> {
  const data = await readWeeklyData();
  const weeks = data.periods[weeklyOtKey(year, month)]?.weeks ?? {};
  const week = findWeekInPeriod(weeks, department, weekIndex) ?? {
    weekIndex,
    department,
    weekFromTo: getTimesheetWeekFromTo(year, month, weekIndex).label,
    locked: false,
    entries: {},
  };
  ensureWeekFromTo(year, month, week);
  syncLockFlags(week);
  return week;
}

export async function getLockedWeekIndexes(
  year: number,
  month: number,
  department: string,
): Promise<number[]> {
  const data = await readWeeklyData();
  const weeks = data.periods[weeklyOtKey(year, month)]?.weeks ?? {};
  return Object.values(weeks)
    .filter((week) => {
      syncLockFlags(week);
      return matchesDepartment(week.department, department) && week.locked;
    })
    .map((week) => week.weekIndex)
    .sort((a, b) => a - b);
}

export async function saveWeeklyOvertimeWeek(input: {
  year: number;
  month: number;
  department: string;
  weekIndex: number;
  entries: WeeklyOvertimeEntry[];
  userId: string;
  /** Permission « Modifier OT après validation » */
  allowWhenLocked?: boolean;
}): Promise<WeeklyOvertimeWeek> {
  const data = await readWeeklyData();
  const week = ensureWeek(data, input.year, input.month, input.department, input.weekIndex);
  syncLockFlags(week);
  if (week.locked && !input.allowWhenLocked) {
    throw new Error('Heures sup. de la semaine verrouillées — validation requise pour modifier');
  }
  for (const entry of input.entries) {
    week.entries[entry.matricule] = {
      matricule: entry.matricule,
      ot13: Math.round(entry.ot13 * 1000) / 1000,
      ot16: Math.round(entry.ot16 * 1000) / 1000,
      ot2: Math.round(entry.ot2 * 1000) / 1000,
      night: Math.round(entry.night * 1000) / 1000,
    };
  }
  stampUpdated(week, input.userId);
  await writeWeeklyData(data);
  return week;
}

export async function clearWeeklyOvertimeWeek(input: {
  year: number;
  month: number;
  department: string;
  weekIndex: number;
  userId: string;
  allowWhenLocked?: boolean;
}): Promise<WeeklyOvertimeWeek> {
  const data = await readWeeklyData();
  const week = ensureWeek(data, input.year, input.month, input.department, input.weekIndex);
  syncLockFlags(week);
  if (week.locked && !input.allowWhenLocked) {
    throw new Error('Heures sup. de la semaine verrouillées — validation requise pour vider');
  }
  week.entries = {};
  stampUpdated(week, input.userId);
  await writeWeeklyData(data);
  return week;
}

export async function lockWeeklyOvertimeWeek(input: {
  year: number;
  month: number;
  department: string;
  weekIndex: number;
  userId: string;
}): Promise<WeeklyOvertimeWeek> {
  const data = await readWeeklyData();
  const week = ensureWeek(data, input.year, input.month, input.department, input.weekIndex);
  const timestamp = new Date().toISOString();
  week.confirmedAt = timestamp;
  week.confirmedBy = input.userId;
  syncLockFlags(week);
  await writeWeeklyData(data);
  return week;
}

export async function setWeeklyOvertimeMonthClosed(input: {
  year: number;
  month: number;
  department: string;
  weekIndexes: number[];
  closed: boolean;
  userId: string;
}): Promise<void> {
  const data = await readWeeklyData();
  const timestamp = new Date().toISOString();
  for (const weekIndex of input.weekIndexes) {
    const week = ensureWeek(data, input.year, input.month, input.department, weekIndex);
    if (input.closed) {
      week.closedAt = timestamp;
      week.closedBy = input.userId;
    } else {
      delete week.closedAt;
      delete week.closedBy;
    }
    syncLockFlags(week);
  }
  await writeWeeklyData(data);
}

export async function getImportedWeekIndexes(
  year: number,
  month: number,
  department: string,
): Promise<number[]> {
  const data = await readWeeklyData();
  const weeks = data.periods[weeklyOtKey(year, month)]?.weeks ?? {};
  return Object.values(weeks)
    .filter(
      (week) =>
        matchesDepartment(week.department, department)
        && Object.values(week.entries).some((entry) => weeklyEntryHasHours(entry)),
    )
    .map((week) => week.weekIndex)
    .sort((a, b) => a - b);
}

export async function getDepartmentWeeklyOtForMatricule(
  year: number,
  month: number,
  department: string,
  matricule: string,
): Promise<Record<number, WeeklyOvertimeEntry>> {
  const data = await readWeeklyData();
  const weeks = data.periods[weeklyOtKey(year, month)]?.weeks ?? {};
  const byWeek: Record<number, WeeklyOvertimeEntry> = {};
  for (const week of Object.values(weeks)) {
    if (!matchesDepartment(week.department, department)) continue;
    const entry = week.entries[matricule];
    if (entry) byWeek[week.weekIndex] = entry;
  }
  return byWeek;
}

export async function importWeeklyOvertimeBulk(input: {
  year: number;
  month: number;
  weekIndex: number;
  rowsByDepartment: Map<string, WeeklyOvertimeEntry[]>;
  allowedByDepartment: Map<string, Set<string>>;
  userId: string;
  allowWhenLocked?: boolean;
}): Promise<{
  results: Array<{ department: string; status: 'imported' | 'locked'; imported: number; skipped: number }>;
  importedMatriculeKeys: Set<string>;
  totalImported: number;
  totalSkipped: number;
}> {
  const data = await readWeeklyData();
  const results: Array<{ department: string; status: 'imported' | 'locked'; imported: number; skipped: number }> = [];
  const importedMatriculeKeys = new Set<string>();
  let totalImported = 0;
  let totalSkipped = 0;
  for (const [department, rows] of input.rowsByDepartment.entries()) {
    const allowed = input.allowedByDepartment.get(department);
    if (!allowed?.size) continue;
    const week = ensureWeek(data, input.year, input.month, department, input.weekIndex);
    syncLockFlags(week);
    if (week.locked && !input.allowWhenLocked) {
      results.push({ department, status: 'locked', imported: 0, skipped: 0 });
      continue;
    }
    let imported = 0;
    let skipped = 0;
    for (const row of rows) {
      if (!allowed.has(row.matricule)) continue;
      if (weeklyEntryHasHours(week.entries[row.matricule])) {
        skipped += 1;
        continue;
      }
      week.entries[row.matricule] = {
        matricule: row.matricule,
        ot13: Math.round(row.ot13 * 1000) / 1000,
        ot16: Math.round(row.ot16 * 1000) / 1000,
        ot2: Math.round(row.ot2 * 1000) / 1000,
        night: Math.round(row.night * 1000) / 1000,
      };
      importedMatriculeKeys.add(`${department}::${row.matricule}`);
      imported += 1;
    }
    totalImported += imported;
    totalSkipped += skipped;
    if (imported > 0) stampUpdated(week, input.userId);
    if (imported > 0 || skipped > 0) {
      results.push({ department, status: 'imported', imported, skipped });
    }
  }
  if (totalImported > 0) await writeWeeklyData(data);
  if (!results.length) throw new Error('Aucune ligne importée pour les départements autorisés');
  if (totalImported === 0 && totalSkipped > 0) {
    throw new Error('Toutes les lignes du fichier étaient déjà importées pour cette semaine');
  }
  return { results, importedMatriculeKeys, totalImported, totalSkipped };
}

export async function importWeeklyOvertimeRows(input: {
  year: number;
  month: number;
  department: string;
  weekIndex: number;
  rows: WeeklyOvertimeEntry[];
  allowedMatricules: Set<string>;
  userId: string;
  allowWhenLocked?: boolean;
}): Promise<{ week: WeeklyOvertimeWeek; imported: number; skipped: number }> {
  const data = await readWeeklyData();
  const week = ensureWeek(data, input.year, input.month, input.department, input.weekIndex);
  syncLockFlags(week);
  if (week.locked && !input.allowWhenLocked) {
    throw new Error('Heures sup. de la semaine verrouillées');
  }
  let imported = 0;
  let skipped = 0;
  for (const row of input.rows) {
    if (!input.allowedMatricules.has(row.matricule)) continue;
    if (weeklyEntryHasHours(week.entries[row.matricule])) {
      skipped += 1;
      continue;
    }
    week.entries[row.matricule] = {
      matricule: row.matricule,
      ot13: Math.round(row.ot13 * 1000) / 1000,
      ot16: Math.round(row.ot16 * 1000) / 1000,
      ot2: Math.round(row.ot2 * 1000) / 1000,
      night: Math.round(row.night * 1000) / 1000,
    };
    imported += 1;
  }
  if (imported === 0 && skipped > 0) {
    throw new Error('Toutes les lignes du fichier étaient déjà importées pour cette semaine');
  }
  if (imported > 0) {
    stampUpdated(week, input.userId);
    await writeWeeklyData(data);
  }
  return { week, imported, skipped };
}

export function buildWeeklyEntriesForAgents(
  matricules: string[],
  existing: Record<string, WeeklyOvertimeEntry>,
): WeeklyOvertimeEntry[] {
  return matricules.map((matricule) => existing[matricule] ?? emptyWeeklyOvertimeEntry(matricule));
}

export function getOvertimesDataPath(): string {
  return resolveStorePath(path.join('data', 'overtimes', 'timesheets'));
}

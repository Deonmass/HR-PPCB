import 'server-only';

import fs from 'fs/promises';
import path from 'path';
import XlsxPopulate from 'xlsx-populate';
import {
  computeBudgetLineTotal,
  computeTripDays,
  type TripBudgetLine,
} from './travel-form';
import { formatDisplayDate, clearCellValue, clearSheetRow, copySheetRow, setCellValue } from './xlsx-populate-utils';
import { TRIP_BUDGET_TEMPLATE_PATH } from './travel-template-paths';

export { TRIP_BUDGET_TEMPLATE_PATH };

export const TRIP_BUDGET_SHEET = 'Budget form';
export const TRIP_BUDGET_DATA_START_ROW = 15;
export const TRIP_BUDGET_DATA_END_ROW = 24;

export interface TripBudgetPersonBlock {
  name: string;
  matricule: string;
  peopleCount: number;
  budgetLines: TripBudgetLine[];
}

export interface TripBudgetFillInput {
  employeeName: string;
  employeeMatricule: string;
  departureDate: string;
  returnDate: string;
  tripPurpose: string;
  peopleCount: number;
  budgetLines: TripBudgetLine[];
  /** Plus de deux personnes : un tableau par personne, dans la même feuille. */
  people?: TripBudgetPersonBlock[];
}

const TABLE_COLUMNS = 5;
const FOOTER_START_ROW = 27;
const FOOTER_END_ROW = 32;
/** Nom + ligne vide + en-tête (3) + données (10) + total. */
const EXTRA_BLOCK_ROWS = 16;

function personNameLine(name: string, matricule: string): string {
  const cleanName = name.trim();
  const cleanMatricule = matricule.trim();
  if (cleanName && cleanMatricule) return `Name : ${cleanName} (${cleanMatricule})`;
  return `Name : ${cleanName}`;
}

function fillBudgetTable(
  sheet: {
    cell(address: string): { value(value?: unknown): unknown; formula(formula?: string): unknown };
  },
  startRow: number,
  peopleCount: number,
  budgetLines: TripBudgetLine[],
  tripDays: number,
): void {
  const maxRows = TRIP_BUDGET_DATA_END_ROW - TRIP_BUDGET_DATA_START_ROW + 1;
  for (let index = 0; index < maxRows; index += 1) {
    const line = budgetLines[index];
    const row = startRow + index;
    const label = line?.label?.trim() ?? '';
    if (!label) {
      clearCellValue(sheet, `A${row}`);
      clearCellValue(sheet, `B${row}`);
      clearCellValue(sheet, `C${row}`);
      clearCellValue(sheet, `D${row}`);
      clearCellValue(sheet, `E${row}`);
      continue;
    }

    setCellValue(sheet, `A${row}`, label);
    if (line.amount > 0) {
      setCellValue(sheet, `B${row}`, line.amount);
      setCellValue(sheet, `C${row}`, peopleCount);
      if (tripDays > 0) {
        setCellValue(sheet, `D${row}`, tripDays);
        setCellValue(
          sheet,
          `E${row}`,
          computeBudgetLineTotal(line.amount, peopleCount, tripDays),
        );
      }
    } else {
      clearCellValue(sheet, `B${row}`);
      clearCellValue(sheet, `C${row}`);
      clearCellValue(sheet, `D${row}`);
      clearCellValue(sheet, `E${row}`);
    }
  }
  const totalRow = startRow + maxRows;
  sheet.cell(`E${totalRow}`).formula(`SUM(E${startRow}:E${totalRow - 1})`);
}

function duplicateBudgetBlock(
  sheet: Parameters<typeof copySheetRow>[0],
  startRow: number,
): void {
  copySheetRow(sheet, 6, startRow, TABLE_COLUMNS);
  clearSheetRow(sheet, startRow + 1, TABLE_COLUMNS);
  for (let offset = 0; offset < 14; offset += 1) {
    copySheetRow(sheet, 12 + offset, startRow + 2 + offset, TABLE_COLUMNS);
  }
  const header = startRow + 2;
  sheet.range(`A${header}:A${header + 2}`).merged(true);
  sheet.range(`B${header}:B${header + 2}`).merged(true);
  sheet.range(`C${header}:D${header + 1}`).merged(true);
  sheet.range(`E${header}:E${header + 2}`).merged(true);
}

export async function fillTripBudgetTemplate(
  record: TripBudgetFillInput,
  outputPath: string,
): Promise<void> {
  await fs.mkdir(path.dirname(outputPath), { recursive: true });

  const workbook = await XlsxPopulate.fromFileAsync(TRIP_BUDGET_TEMPLATE_PATH);
  const sheet = workbook.sheet(TRIP_BUDGET_SHEET);
  const tripDays = computeTripDays(record.departureDate, record.returnDate);
  const people = record.people?.length
    ? record.people
    : [{
        name: record.employeeName,
        matricule: record.employeeMatricule,
        peopleCount: record.peopleCount,
        budgetLines: record.budgetLines,
      }];

  setCellValue(sheet, 'A7', `Departure date: ${formatDisplayDate(record.departureDate)}`);
  setCellValue(sheet, 'A8', `Return date : ${formatDisplayDate(record.returnDate)}`);
  setCellValue(sheet, 'A9', `Trip purpose : ${record.tripPurpose.trim()}`);

  const footerShift = Math.max(0, people.length - 1) * EXTRA_BLOCK_ROWS;
  if (footerShift > 0) {
    if (sheet.range('A31:E32').merged()) sheet.range('A31:E32').merged(false);
    for (let row = FOOTER_END_ROW; row >= FOOTER_START_ROW; row -= 1) {
      copySheetRow(sheet, row, row + footerShift, TABLE_COLUMNS);
      clearSheetRow(sheet, row, TABLE_COLUMNS);
    }
    const noteStart = 31 + footerShift;
    sheet.range(`A${noteStart}:E${noteStart + 1}`).merged(true);
  }

  people.forEach((person, index) => {
    if (index === 0) {
      setCellValue(sheet, 'A6', personNameLine(person.name, person.matricule));
      fillBudgetTable(sheet, TRIP_BUDGET_DATA_START_ROW, person.peopleCount, person.budgetLines, tripDays);
      return;
    }
    const startRow = FOOTER_START_ROW + (index - 1) * EXTRA_BLOCK_ROWS;
    duplicateBudgetBlock(sheet, startRow);
    setCellValue(sheet, `A${startRow}`, personNameLine(person.name, person.matricule));
    fillBudgetTable(sheet, startRow + 5, person.peopleCount, person.budgetLines, tripDays);
  });

  await workbook.toFileAsync(path.resolve(outputPath));
}

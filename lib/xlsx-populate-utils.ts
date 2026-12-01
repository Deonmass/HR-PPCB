export function setCellValue(
  sheet: { cell(address: string): { value(value?: unknown): unknown } },
  address: string,
  value: unknown,
): void {
  if (value === undefined || value === null || value === '') return;
  sheet.cell(address).value(value);
}

export function clearCellValue(
  sheet: { cell(address: string): { value(value?: unknown): unknown } },
  address: string,
): void {
  // Use null (not "") — Excel COUNTA counts empty strings as non-blank.
  sheet.cell(address).value(null);
}

export function parseExcelDate(value: string): Date | string {
  const trimmed = value.trim();
  if (!trimmed) return '';
  const date = new Date(`${trimmed}T00:00:00`);
  return Number.isNaN(date.getTime()) ? trimmed : date;
}

export function formatDisplayDate(value: string): string {
  const trimmed = value.trim();
  if (!trimmed) return '';
  const date = new Date(`${trimmed}T00:00:00`);
  if (Number.isNaN(date.getTime())) return trimmed;
  return date.toLocaleDateString('fr-FR');
}

const ROW_STYLE_KEYS = [
  'bold',
  'italic',
  'underline',
  'fontSize',
  'fontFamily',
  'fontColor',
  'horizontalAlignment',
  'verticalAlignment',
  'wrapText',
  'numberFormat',
  'fill',
  'border',
] as const;

interface PopulateCell {
  value(value?: unknown): unknown;
  formula(formula?: string): unknown;
  style(arg?: unknown): unknown;
}

// xlsx-populate typings don't match its runtime cell(row, column) overload.
type PopulateSheetRows = any;

function readFormula(cell: PopulateCell): string | null {
  try {
    const formula = cell.formula();
    return typeof formula === 'string' && formula.trim() ? formula : null;
  } catch {
    return null;
  }
}

export function copySheetRow(
  sheet: PopulateSheetRows,
  fromRow: number,
  toRow: number,
  columns: number,
): void {
  if (fromRow === toRow) return;
  const height = sheet.row(fromRow).height();
  if (height) sheet.row(toRow).height(height);
  for (let col = 1; col <= columns; col += 1) {
    const src = sheet.cell(fromRow, col);
    const dst = sheet.cell(toRow, col);
    const formula = readFormula(src);
    if (formula) dst.formula(formula);
    else dst.value(src.value() ?? null);
    try {
      const style = src.style([...ROW_STYLE_KEYS]);
      if (style && typeof style === 'object') dst.style(style);
    } catch {
      /* Le style du modèle n'est pas toujours recopiable tel quel. */
    }
  }
}

export function clearSheetRow(sheet: PopulateSheetRows, row: number, columns: number): void {
  for (let col = 1; col <= columns; col += 1) {
    sheet.cell(row, col).value(null);
  }
}

export function shiftSheetRowsDown(
  sheet: PopulateSheetRows,
  fromRow: number,
  throughRow: number,
  extra: number,
  columns: number,
): void {
  if (extra <= 0) return;
  for (let row = throughRow; row >= fromRow; row -= 1) {
    copySheetRow(sheet, row, row + extra, columns);
  }
  for (let row = fromRow; row < fromRow + extra; row += 1) {
    clearSheetRow(sheet, row, columns);
  }
}

import 'server-only';

import fs from 'fs/promises';
import path from 'path';
import XlsxPopulate from 'xlsx-populate';
import {
  CASH_REQUEST_DATA_END_ROW,
  CASH_REQUEST_DATA_START_ROW,
} from './cash-request-utils';
import type { CashRequestRecord } from './travel-types';
import { CASH_REQUEST_TEMPLATE_PATH } from './travel-template-paths';
import { clearCellValue, copySheetRow, parseExcelDate, setCellValue, shiftSheetRowsDown } from './xlsx-populate-utils';

export { CASH_REQUEST_TEMPLATE_PATH };

export const CASH_REQUEST_SHEET = 'Sheet1';

const LINE_COLUMNS = {
  description: 'E',
  currency: 'F',
  amount: 'G',
} as const;

export async function fillCashRequestTemplate(
  record: Pick<CashRequestRecord, 'requestorLine' | 'objet' | 'requestDate' | 'lines'>,
  outputPath: string,
): Promise<void> {
  await fs.mkdir(path.dirname(outputPath), { recursive: true });

  const workbook = await XlsxPopulate.fromFileAsync(CASH_REQUEST_TEMPLATE_PATH);
  const sheet = workbook.sheet(CASH_REQUEST_SHEET);

  setCellValue(sheet, 'D13', record.requestorLine);
  setCellValue(sheet, 'D16', parseExcelDate(record.requestDate));
  setCellValue(sheet, 'E16', record.objet);

  const capacity = CASH_REQUEST_DATA_END_ROW - CASH_REQUEST_DATA_START_ROW + 1;
  const extra = Math.max(0, record.lines.length - capacity);
  if (extra > 0) {
    const footerMerge = 'C58:G58';
    if (sheet.range(footerMerge).merged()) sheet.range(footerMerge).merged(false);
    shiftSheetRowsDown(sheet, 34, 59, extra, 8);
    const totalRow = 34 + extra;
    sheet.cell(`G${totalRow}`).formula(`SUM(G17:G${totalRow - 1})`);
    const noteRow = 58 + extra;
    sheet.range(`C${noteRow}:G${noteRow}`).merged(true);
  }

  record.lines.forEach((line, index) => {
    const row = CASH_REQUEST_DATA_START_ROW + index;
    if (row > CASH_REQUEST_DATA_END_ROW) copySheetRow(sheet, 20, row, 8);
    if (line.separator) {
      setCellValue(sheet, `${LINE_COLUMNS.description}${row}`, line.description);
      sheet.cell(`${LINE_COLUMNS.description}${row}`).style({
        bold: true,
        horizontalAlignment: 'left',
        border: {
          top: { style: 'medium', color: '000000' },
          bottom: { style: 'medium', color: '000000' },
        },
      });
      sheet.cell(`${LINE_COLUMNS.currency}${row}`).value(null);
      sheet.cell(`${LINE_COLUMNS.amount}${row}`).value(null);
      return;
    }

    setCellValue(sheet, `${LINE_COLUMNS.description}${row}`, line.description);
    setCellValue(sheet, `${LINE_COLUMNS.currency}${row}`, line.currency);
    if (line.amount > 0) {
      setCellValue(sheet, `${LINE_COLUMNS.amount}${row}`, line.amount);
    } else {
      // Une ligne copiée pour dépasser le modèle garde sinon le montant de la ligne source.
      clearCellValue(sheet, `${LINE_COLUMNS.amount}${row}`);
    }
  });

  await workbook.toFileAsync(path.resolve(outputPath));
}

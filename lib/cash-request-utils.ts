import type { CashRequestLine } from './travel-types';
import {
  computeBudgetLineTotal,
  normalizeBudgetLines,
  type TravelBudgetPerson,
  type TripBudgetLine,
} from './travel-form';

export const CASH_REQUEST_DATA_START_ROW = 17;
export const CASH_REQUEST_DATA_END_ROW = 33;
export const CASH_REQUEST_LINE_COLUMNS = {
  ref: 2,
  description: 4,
  currency: 5,
  amount: 6,
} as const;

export function buildRequestorLine(
  employeeName: string,
  employeeDepartment: string,
  costCenter: string,
  employeeMatricule = '',
): string {
  const name = employeeName.trim();
  const matricule = employeeMatricule.trim();
  const displayName = matricule ? `${name} (${matricule})` : name;
  const department = employeeDepartment.trim();
  const coastCenter = costCenter.trim();
  return `${displayName}        Department : ${department}        Coast center : ${coastCenter}`;
}

export function computeCashRequestTotal(lines: CashRequestLine[]): number {
  return lines.reduce((sum, line) => sum + (Number(line.amount) || 0), 0);
}

export function normalizeCashRequestLines(lines: CashRequestLine[]): CashRequestLine[] {
  return lines
    .map((line) => ({
      ref: line.ref.trim(),
      description: line.description.trim(),
      currency: line.currency.trim() || 'USD',
      amount: Math.round((Number(line.amount) || 0) * 100) / 100,
    }))
    .filter((line) => line.ref || line.description || line.amount > 0);
}

export function budgetLinesToCashRequestLines(
  budgetLines: TripBudgetLine[],
  peopleCount: number,
  tripDays: number,
): CashRequestLine[] {
  return normalizeBudgetLines(budgetLines).map((line, index) => ({
    ref: String(index + 1),
    description: line.label,
    currency: 'USD',
    amount: computeBudgetLineTotal(line.amount, peopleCount, tripDays) || line.amount,
  }));
}

/** Un bloc par personne : le nom sert de ligne de séparation, puis ses dépenses. */
export function budgetPeopleToCashRequestLines(
  people: TravelBudgetPerson[],
  tripDays: number,
): CashRequestLine[] {
  const lines: CashRequestLine[] = [];
  people.forEach((person, personIndex) => {
    const label = person.name.trim() || `Personne ${personIndex + 1}`;
    lines.push({
      ref: '',
      description: label,
      currency: '',
      amount: 0,
      separator: true,
    });
    normalizeBudgetLines(person.budgetLines).forEach((line) => {
      lines.push({
        ref: String(lines.filter((item) => !item.separator).length + 1),
        description: line.label,
        currency: 'USD',
        amount: computeBudgetLineTotal(line.amount, 1, tripDays) || line.amount,
      });
    });
  });
  return lines;
}

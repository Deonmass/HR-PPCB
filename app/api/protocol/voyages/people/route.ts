import { NextResponse } from 'next/server';
import { excelErrorResponse } from '@/lib/excel-io';
import { checkPermission } from '@/lib/require-permission';
import { readDependantsData } from '@/lib/dependants-json-store';
import { isEmployeeStatut } from '@/lib/dependants-utils';
import { readEmployees } from '@/lib/employees-json-store';
import { dependantAsTravelEmployee } from '@/lib/travel-people';

export async function GET() {
  const denied = await checkPermission('protocol.voyages', 'view');
  if (denied) return denied;
  try {
    const [data, employees] = await Promise.all([readDependantsData(), readEmployees()]);
    const byMatricule = new Map(employees.map((item) => [item.matricule.trim(), item]));
    const dependants = data.dependants
      .filter((item) => item.nom.trim() && !isEmployeeStatut(item.statut))
      .map((item) => dependantAsTravelEmployee(item, byMatricule.get(item.matricule.trim())));
    return NextResponse.json({ dependants });
  } catch (err) {
    const { status, message } = excelErrorResponse(err);
    return NextResponse.json({ error: message }, { status });
  }
}

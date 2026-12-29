import { NextResponse } from 'next/server';
import {
  buildGuestHouseDataExportFilename,
  buildGuestHouseDataWorkbook,
  guestHouseStayToExportRow,
} from '@/lib/guest-house-data-xlsx';
import { getGuestHouseStore } from '@/lib/guest-house-store';
import {
  guestStaySlotAt,
  localTodayIso,
  stayHasEnded,
  stayHasStarted,
} from '@/lib/guest-stay-slot';
import { checkPermission } from '@/lib/require-permission';
import { auditSimpleAction } from '@/lib/with-audit';
import { readEmployees } from '@/lib/employees-json-store';

export const maxDuration = 10;
export const dynamic = 'force-dynamic';

function overlapsMonth(startDate: string, endDate: string, monthKey: string): boolean {
  if (!/^\d{4}-\d{2}$/.test(monthKey)) return true;
  const start = `${monthKey}-01`;
  const [year, month] = monthKey.split('-').map(Number);
  const last = new Date(year, month, 0).getDate();
  const end = `${monthKey}-${String(last).padStart(2, '0')}`;
  return startDate <= end && endDate >= start;
}

export async function GET(request: Request) {
  const denied = await checkPermission('village.guest-house', 'export');
  if (denied) return denied;

  try {
    const url = new URL(request.url);
    const monthKey = url.searchParams.get('month') || '';
    const [data, employees] = await Promise.all([
      getGuestHouseStore(),
      readEmployees().catch(() => []),
    ]);
    const employeesByMatricule = new Map(
      (Array.isArray(employees) ? employees : []).map((employee) => [employee.matricule, employee]),
    );
    const roomsById = new Map(data.rooms.map((room) => [room.id, room]));
    const today = localTodayIso();
    const slot = guestStaySlotAt();
    const rows = data.reservations
      .filter((item) => item.status !== 'rejected' && item.status !== 'cancelled')
      .filter((item) => overlapsMonth(item.startDate, item.endDate, monthKey))
      .map((item) => {
        const storedDep = (item.departement || '').trim();
        const employee = item.matricule ? employeesByMatricule.get(item.matricule) : undefined;
        const departement = storedDep || employee?.departement || item.company || '';
        const statut = stayHasEnded(item, today, slot)
          ? 'Terminé'
          : !stayHasStarted(item, today, slot)
            ? 'En réservation'
            : 'En cours';
        return guestHouseStayToExportRow(item, roomsById, { departement, statut });
      });
    const buffer = buildGuestHouseDataWorkbook(rows);
    const filename = buildGuestHouseDataExportFilename(monthKey);
    void auditSimpleAction({
      module: 'guest-house',
      action: 'export',
      summary: `Export données guest house (${filename})`,
    }).catch(() => undefined);
    return new NextResponse(new Uint8Array(buffer), {
      headers: {
        'Content-Type':
          'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'Content-Disposition': `attachment; filename="${filename}"`,
        'Cache-Control': 'no-store',
      },
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Export impossible';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

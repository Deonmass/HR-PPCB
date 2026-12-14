import { NextResponse } from 'next/server';
import { listContractants } from '@/lib/contractants-store';
import { readEmployees, readExitedEmployees } from '@/lib/employees-json-store';
import {
  buildProtocolVoyageOrgLookup,
  buildProtocolVoyageExportBuffer,
  buildProtocolVoyageExportFilename,
  filterProtocolVoyagesForExport,
  filterProtocolVoyagesForSummary,
  protocolVoyagePeriodLabel,
  protocolVoyageSummaryLabel,
  type ProtocolVoyageExportQuery,
} from '@/lib/protocol-voyage-export.server';
import { listProtocolVoyages } from '@/lib/protocol-voyage-store';
import { frequencyTableDisplay } from '@/lib/travel-frequency';
import { readAllTravelFrequencyRows } from '@/lib/travel-frequency-store';
import { checkPermission } from '@/lib/require-permission';
import { withAudit } from '@/lib/with-audit';

const MENU = 'protocol.voyages';

function parseQuery(url: URL): ProtocolVoyageExportQuery {
  const year = Number(url.searchParams.get('year') || '');
  const month = Number(url.searchParams.get('month') || '');
  const q = url.searchParams.get('q')?.trim() || '';
  return {
    year: Number.isFinite(year) && year > 1900 ? year : undefined,
    month: Number.isFinite(month) && month >= 1 && month <= 12 ? month : undefined,
    q: q || undefined,
  };
}

export async function GET(request: Request) {
  const denied = await checkPermission(MENU, 'export');
  if (denied) return denied;
  try {
    const query = parseQuery(new URL(request.url));
    const [voyages, employees, exits, contractants, frequency] = await Promise.all([
      listProtocolVoyages(),
      readEmployees(),
      readExitedEmployees(),
      listContractants(),
      readAllTravelFrequencyRows(),
    ]);
    const items = filterProtocolVoyagesForExport(voyages, { ...query, month: undefined, q: undefined });
    const summaryItems = filterProtocolVoyagesForSummary(voyages, query);
    const orgOf = buildProtocolVoyageOrgLookup([
      ...employees,
      ...exits,
      ...contractants.flatMap((contractant) => contractant.employees.map((employee) => ({
        matricule: employee.matriculePpc,
        nom: employee.nom,
        departement: employee.departement,
        centreCout: '',
      }))),
    ]);
    const yearFreq = query.year
      ? frequency.filter((row) => row.year === query.year)
      : frequency;
    const frequencyRows = yearFreq.map((row) => {
      const display = frequencyTableDisplay(row, yearFreq, employees);
      return {
        year: row.year,
        matricule: display.matricule,
        costCenter: display.costCenter,
        nom: display.agentNom,
        dependantNom: display.dependantNom,
        destination: row.destination,
        totalBillets: row.totalBillets,
        utilise: row.utilise,
        soldes: row.soldes,
      };
    });
    const buffer = await withAudit(
      {
        module: MENU,
        action: 'export',
        entityType: 'protocol.voyage',
        summary: `Export Excel gestion de voyage (${items.length} voyage(s), ${frequencyRows.length} fréquence(s), ${protocolVoyagePeriodLabel(query)}, synthèse ${protocolVoyageSummaryLabel(query)})`,
        path: '/api/protocol/voyages/export',
        method: 'GET',
      },
      async () => buildProtocolVoyageExportBuffer(items, query, {
        summaryItems,
        frequencyRows,
        departmentOf: orgOf.departementOf,
        centreCoutOf: orgOf.centreCoutOf,
      }),
    );
    const filename = buildProtocolVoyageExportFilename(query);
    return new NextResponse(new Uint8Array(buffer), {
      status: 200,
      headers: {
        'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'Content-Disposition': `attachment; filename="${filename}"`,
        'Cache-Control': 'no-store',
      },
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Erreur d’export';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

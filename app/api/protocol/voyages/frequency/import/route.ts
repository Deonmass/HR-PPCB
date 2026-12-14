import { NextResponse } from 'next/server';
import { excelErrorResponse } from '@/lib/excel-io';
import { checkPermission } from '@/lib/require-permission';
import { parseTravelFrequencyImportBuffer } from '@/lib/travel-frequency-import';
import { importTravelFrequencyRows } from '@/lib/travel-frequency-store';
import { auditSimpleAction } from '@/lib/with-audit';

const MENU = 'protocol.voyages';

export async function POST(request: Request) {
  const denied = await checkPermission(MENU, 'create');
  if (denied) return denied;
  try {
    const form = await request.formData();
    const file = form.get('file');
    if (!(file instanceof File)) {
      return NextResponse.json({ error: 'Fichier manquant' }, { status: 400 });
    }
    const yearRaw = Number(form.get('year'));
    const year = Number.isInteger(yearRaw) && yearRaw > 2000 ? yearRaw : new Date().getFullYear();
    const buffer = Buffer.from(await file.arrayBuffer());
    const rows = parseTravelFrequencyImportBuffer(buffer, year);
    const result = await importTravelFrequencyRows(rows);
    await auditSimpleAction({
      module: MENU,
      action: 'import',
      summary: `Import fréquences voyage (${file.name}) — +${result.imported} / ignoré ${result.skipped}`,
    });
    return NextResponse.json({ ok: true, ...result });
  } catch (err) {
    const { status, message } = excelErrorResponse(err);
    return NextResponse.json({ error: message }, { status });
  }
}

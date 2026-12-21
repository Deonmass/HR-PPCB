import { NextResponse } from 'next/server';
import { excelErrorResponse } from '@/lib/excel-io';
import { checkPermission } from '@/lib/require-permission';
import { parseProtocolVoyageWorkbook } from '@/lib/protocol-voyage-import';
import { importProtocolVoyages } from '@/lib/protocol-voyage-store';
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
    const parsed = parseProtocolVoyageWorkbook(buffer, year);
    const frequencies = parsed.frequencies.length
      ? await importTravelFrequencyRows(parsed.frequencies)
      : { imported: 0, skipped: 0 };
    const voyages = parsed.voyages.length
      ? await importProtocolVoyages(parsed.voyages)
      : { imported: 0, skipped: 0 };
    await auditSimpleAction({
      module: MENU,
      action: 'import',
      summary: `Import fréquences voyage (${file.name}) — fréquences +${frequencies.imported}/ignoré ${frequencies.skipped}, voyages +${voyages.imported}/ignoré ${voyages.skipped}`,
    });
    return NextResponse.json({
      ok: true,
      imported: frequencies.imported,
      skipped: frequencies.skipped,
      voyagesImported: voyages.imported,
      voyagesSkipped: voyages.skipped,
    });
  } catch (err) {
    const { status, message } = excelErrorResponse(err);
    return NextResponse.json({ error: message }, { status });
  }
}

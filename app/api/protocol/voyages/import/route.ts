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
    const voyages = parsed.voyages.length
      ? await importProtocolVoyages(parsed.voyages)
      : { imported: 0, skipped: 0 };
    const frequencies = parsed.frequencies.length
      ? await importTravelFrequencyRows(parsed.frequencies)
      : { imported: 0, skipped: 0 };
    await auditSimpleAction({
      module: MENU,
      action: 'import',
      summary: `Import gestion de voyage (${file.name}) — voyages +${voyages.imported}/ignoré ${voyages.skipped}, fréquences +${frequencies.imported}/ignoré ${frequencies.skipped}`,
    });
    return NextResponse.json({
      ok: true,
      imported: voyages.imported,
      skipped: voyages.skipped,
      frequencyImported: frequencies.imported,
      frequencySkipped: frequencies.skipped,
    });
  } catch (err) {
    const { status, message } = excelErrorResponse(err);
    return NextResponse.json({ error: message }, { status });
  }
}

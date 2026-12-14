import { NextResponse } from 'next/server';
import { excelErrorResponse } from '@/lib/excel-io';
import { checkPermission } from '@/lib/require-permission';
import { parseProtocolVoyageImportBuffer } from '@/lib/protocol-voyage-import';
import { importProtocolVoyages } from '@/lib/protocol-voyage-store';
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
    const buffer = Buffer.from(await file.arrayBuffer());
    const rows = parseProtocolVoyageImportBuffer(buffer);
    const result = await importProtocolVoyages(rows);
    await auditSimpleAction({
      module: MENU,
      action: 'import',
      summary: `Import gestion de voyage (${file.name}) — +${result.imported} / ignoré ${result.skipped}`,
    });
    return NextResponse.json({ ok: true, ...result });
  } catch (err) {
    const { status, message } = excelErrorResponse(err);
    return NextResponse.json({ error: message }, { status });
  }
}

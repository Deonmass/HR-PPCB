import { NextResponse } from 'next/server';
import { parseGuestHouseDataWorkbook } from '@/lib/guest-house-data-xlsx';
import { importGuestHouseDataRows } from '@/lib/guest-house-store';
import { checkPermission } from '@/lib/require-permission';
import { auditSimpleAction } from '@/lib/with-audit';

export const maxDuration = 60;
export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  const denied = await checkPermission('village.guest-house', 'create');
  if (denied) return denied;

  try {
    const form = await request.formData();
    const file = form.get('file');
    if (!(file instanceof File)) {
      return NextResponse.json({ error: 'Fichier manquant' }, { status: 400 });
    }
    const buffer = Buffer.from(await file.arrayBuffer());
    const rows = parseGuestHouseDataWorkbook(buffer);
    if (!rows.length) {
      return NextResponse.json({ error: 'Aucune donnée à importer' }, { status: 400 });
    }
    const result = await importGuestHouseDataRows(rows);
    await auditSimpleAction({
      module: 'guest-house',
      action: 'import',
      summary: `Import données guest house (${file.name}) — ${result.created} créée(s), ${result.updated} mise(s) à jour, ${result.errors.length} erreur(s)`,
    });
    return NextResponse.json({ ok: true, ...result, total: rows.length });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Import impossible';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

import { NextResponse } from 'next/server';
import { excelErrorResponse } from '@/lib/excel-io';
import { checkPermission } from '@/lib/require-permission';
import type { TravelFrequencyKind } from '@/lib/travel-frequency';
import {
  createTravelFrequencyRow,
  deleteTravelFrequencyRows,
  readTravelFrequency,
  updateTravelFrequencyRow,
} from '@/lib/travel-frequency-store';
import { auditSimpleAction } from '@/lib/with-audit';

const MENU = 'protocol.voyages';

export async function GET(request: Request) {
  const denied = await checkPermission(MENU, 'view');
  if (denied) return denied;
  try {
    const { searchParams } = new URL(request.url);
    const yearRaw = Number(searchParams.get('year'));
    const year = Number.isInteger(yearRaw) && yearRaw > 2000 ? yearRaw : new Date().getFullYear();
    const data = await readTravelFrequency(year);
    return NextResponse.json(data);
  } catch (err) {
    const { status, message } = excelErrorResponse(err);
    return NextResponse.json({ error: message }, { status });
  }
}

export async function POST(request: Request) {
  const denied = await checkPermission(MENU, 'create');
  if (denied) return denied;
  try {
    const body = await request.json() as {
      year?: number;
      matricule?: string;
      nom?: string;
      costCenter?: string;
      destination?: string;
      totalBillets?: number;
      kind?: TravelFrequencyKind;
      parentId?: string;
      dependantId?: number;
    };
    const year = Number(body.year) > 2000 ? Number(body.year) : new Date().getFullYear();
    const created = await createTravelFrequencyRow({
      year,
      matricule: body.matricule ?? '',
      nom: body.nom ?? '',
      costCenter: body.costCenter ?? '',
      destination: body.destination ?? '',
      totalBillets: Number(body.totalBillets) || 0,
      kind: body.kind === 'dependant' ? 'dependant' : 'agent',
      parentId: body.parentId,
      dependantId: body.dependantId,
    });
    await auditSimpleAction({
      module: MENU,
      action: 'other',
      summary: `Fréquence voyage ${created.year} — ${created.nom} (${created.totalBillets} billets)`,
    });
    return NextResponse.json(created, { status: 201 });
  } catch (err) {
    const { status, message } = excelErrorResponse(err);
    return NextResponse.json({ error: message }, { status });
  }
}

export async function PUT(request: Request) {
  const denied = await checkPermission(MENU, 'edit');
  if (denied) return denied;
  try {
    const body = await request.json() as {
      id?: string;
      matricule?: string;
      nom?: string;
      costCenter?: string;
      destination?: string;
      totalBillets?: number;
      kind?: TravelFrequencyKind;
      parentId?: string;
      year?: number;
    };
    const id = String(body.id ?? '').trim();
    if (!id) return NextResponse.json({ error: 'Identifiant requis' }, { status: 400 });
    const updated = await updateTravelFrequencyRow(id, {
      matricule: body.matricule,
      nom: body.nom,
      costCenter: body.costCenter,
      destination: body.destination,
      totalBillets: body.totalBillets,
      kind: body.kind,
      parentId: body.parentId,
      year: body.year,
    });
    await auditSimpleAction({
      module: MENU,
      action: 'update',
      summary: `Fréquence voyage mise à jour — ${updated.nom}`,
    });
    return NextResponse.json(updated);
  } catch (err) {
    const { status, message } = excelErrorResponse(err);
    return NextResponse.json({ error: message }, { status });
  }
}

export async function DELETE(request: Request) {
  const denied = await checkPermission(MENU, 'delete');
  if (denied) return denied;
  try {
    const { searchParams } = new URL(request.url);
    const ids = [
      ...searchParams.getAll('id'),
      ...(searchParams.get('ids')?.split(',') ?? []),
    ].map((id) => id.trim()).filter(Boolean);
    if (!ids.length) return NextResponse.json({ error: 'Identifiant requis' }, { status: 400 });
    const deleted = await deleteTravelFrequencyRows(ids);
    await auditSimpleAction({
      module: MENU,
      action: 'other',
      summary: `Suppression fréquence voyage (${deleted} ligne(s))`,
    });
    return NextResponse.json({ ok: true, deleted });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Erreur inattendue';
    if (/introuvable/i.test(message)) return NextResponse.json({ ok: true, deleted: 0 });
    const { status, message: excelMessage } = excelErrorResponse(err);
    return NextResponse.json({ error: excelMessage }, { status });
  }
}

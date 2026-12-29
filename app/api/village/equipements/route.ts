import { NextResponse } from 'next/server';
import { checkAnyPermission, checkPermission } from '@/lib/require-permission';
import {
  deleteVillageEquipmentType,
  deleteVillageMaisonEquipment,
  readVillageEquipment,
  upsertVillageEquipmentType,
  upsertVillageMaisonEquipment,
} from '@/lib/village-equipment-store';
import type { VillageEquipmentStatus } from '@/lib/village-equipment-types';
import { auditSimpleAction } from '@/lib/with-audit';

const VIEW = [
  { menuId: 'village.maisons', action: 'view' as const },
  { menuId: 'village.dependants-dashboard', action: 'view' as const },
  { menuId: 'village.dependants-liste', action: 'view' as const },
];

export const dynamic = 'force-dynamic';

export async function GET() {
  const denied = await checkAnyPermission(VIEW);
  if (denied) return denied;
  try {
    const data = await readVillageEquipment();
    return NextResponse.json(data);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Chargement des équipements impossible';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function POST(request: Request) {
  const denied = await checkPermission('village.maisons', 'edit');
  if (denied) {
    const createDenied = await checkPermission('village.maisons', 'create');
    if (createDenied) return denied;
  }
  try {
    const body = (await request.json()) as {
      entity?: 'type' | 'item';
      action?: 'upsert' | 'delete';
      id?: string;
      name?: string;
      required?: boolean;
      maisonNumero?: string;
      typeId?: string;
      marque?: string;
      modele?: string;
      numeroSerie?: string;
      dateInstallation?: string;
      etat?: VillageEquipmentStatus;
      notes?: string;
    };

    if (body.entity === 'type') {
      if (body.action === 'delete') {
        if (!body.id) return NextResponse.json({ error: 'ID requis' }, { status: 400 });
        const data = await deleteVillageEquipmentType(body.id);
        await auditSimpleAction({
          module: 'village.maisons',
          action: 'update',
          summary: `Suppression type équipement ${body.id}`,
        });
        return NextResponse.json(data);
      }
      const data = await upsertVillageEquipmentType({
        id: body.id,
        name: body.name || '',
        required: body.required,
      });
      await auditSimpleAction({
        module: 'village.maisons',
        action: 'update',
        summary: `Type équipement ${body.name || body.id || ''}`,
      });
      return NextResponse.json(data);
    }

    if (body.action === 'delete') {
      if (!body.id) return NextResponse.json({ error: 'ID requis' }, { status: 400 });
      const data = await deleteVillageMaisonEquipment(body.id);
      await auditSimpleAction({
        module: 'village.maisons',
        action: 'update',
        summary: `Suppression équipement maison ${body.id}`,
      });
      return NextResponse.json(data);
    }

    const data = await upsertVillageMaisonEquipment({
      id: body.id,
      maisonNumero: body.maisonNumero || '',
      typeId: body.typeId || '',
      marque: body.marque,
      modele: body.modele,
      numeroSerie: body.numeroSerie,
      dateInstallation: body.dateInstallation,
      etat: body.etat,
      notes: body.notes,
    });
    await auditSimpleAction({
      module: 'village.maisons',
      action: 'update',
      summary: `Équipement maison ${body.maisonNumero || ''}`,
    });
    return NextResponse.json(data);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Enregistrement impossible';
    return NextResponse.json({ error: message }, { status: 400 });
  }
}

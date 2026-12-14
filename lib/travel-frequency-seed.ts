import type { TravelFrequencyRow } from './travel-frequency';

function row(
  sr: number,
  patch: Omit<TravelFrequencyRow, 'id' | 'year'>,
): TravelFrequencyRow {
  return {
    id: `freq-2026-${String(sr).padStart(2, '0')}`,
    year: 2026,
    ...patch,
  };
}

/** Quotas 2026 (capture Billet Expat) — utilisé / soldes sont des formules. */
export const TRAVEL_FREQUENCY_SEED_2026: TravelFrequencyRow[] = [
  row(1, { matricule: '70000050', nom: 'Elias Tanui', costCenter: 'KM8910', destination: 'Nairobi', totalBillets: 3, kind: 'agent' }),
  row(2, { matricule: '70000038', nom: 'Simon Macharia', costCenter: 'KM5310', destination: 'Nairobi', totalBillets: 3, kind: 'agent' }),
  row(3, { matricule: '70000203', nom: 'Edgar', costCenter: 'DL9411', destination: 'Nairobi', totalBillets: 1, kind: 'agent' }),
  row(4, { matricule: '', nom: 'Edgar Spouse', costCenter: '', destination: 'Nairobi', totalBillets: 1, kind: 'dependant', parentId: 'freq-2026-03' }),
  row(5, { matricule: '', nom: 'Edgar Son', costCenter: '', destination: 'Nairobi', totalBillets: 1, kind: 'dependant', parentId: 'freq-2026-03' }),
  row(6, { matricule: '', nom: 'Edgar Daugther', costCenter: '', destination: 'Nairobi', totalBillets: 1, kind: 'dependant', parentId: 'freq-2026-03' }),
  row(7, { matricule: '70000208', nom: 'Cyrille Kone', costCenter: 'KC8411', destination: "Cote d'ivoire", totalBillets: 3, kind: 'agent' }),
  row(8, { matricule: '70000281', nom: 'Louis Eteme Marie', costCenter: 'KM5310', destination: 'Cameroun', totalBillets: 3, kind: 'agent' }),
  row(9, { matricule: '70000252', nom: 'Andrew', costCenter: 'KM5410', destination: 'Cameroun', totalBillets: 1, kind: 'agent' }),
  row(10, { matricule: '', nom: 'Andrew + Epouse', costCenter: '', destination: 'Cameroun', totalBillets: 1, kind: 'dependant', parentId: 'freq-2026-09' }),
  row(11, { matricule: '', nom: 'Andrew fille', costCenter: '', destination: 'Cameroun', totalBillets: 1, kind: 'dependant', parentId: 'freq-2026-09' }),
  row(12, { matricule: '', nom: 'Andrew fille', costCenter: '', destination: 'Cameroun', totalBillets: 1, kind: 'dependant', parentId: 'freq-2026-09' }),
  row(13, { matricule: '', nom: 'Andrew fille', costCenter: '', destination: 'Cameroun', totalBillets: 1, kind: 'dependant', parentId: 'freq-2026-09' }),
  row(14, { matricule: '', nom: 'Andrew fille', costCenter: '', destination: 'Cameroun', totalBillets: 1, kind: 'dependant', parentId: 'freq-2026-09' }),
  row(15, { matricule: '70000046', nom: 'MUKENDI KABONGO PATRICK', costCenter: 'KM5310', destination: 'Lubumbashi', totalBillets: 1, kind: 'agent' }),
  row(16, { matricule: '', nom: 'Patrick +Epouse', costCenter: '', destination: 'Lubumbashi', totalBillets: 1, kind: 'dependant', parentId: 'freq-2026-15' }),
  row(17, { matricule: '', nom: 'Patricl fille', costCenter: '', destination: 'Lubumbashi', totalBillets: 1, kind: 'dependant', parentId: 'freq-2026-15' }),
  row(18, { matricule: '', nom: 'Patricl fils', costCenter: '', destination: 'Lubumbashi', totalBillets: 1, kind: 'dependant', parentId: 'freq-2026-15' }),
  row(19, { matricule: '', nom: 'Patricl fille', costCenter: '', destination: 'Lubumbashi', totalBillets: 1, kind: 'dependant', parentId: 'freq-2026-15' }),
  row(20, { matricule: '', nom: 'Patricl fille', costCenter: '', destination: 'Lubumbashi', totalBillets: 1, kind: 'dependant', parentId: 'freq-2026-15' }),
  row(21, { matricule: '', nom: 'Patricl fille', costCenter: '', destination: 'Lubumbashi', totalBillets: 1, kind: 'dependant', parentId: 'freq-2026-15' }),
  row(22, { matricule: '', nom: 'Patricl fille', costCenter: '', destination: 'Lubumbashi', totalBillets: 1, kind: 'dependant', parentId: 'freq-2026-15' }),
  row(23, { matricule: '70000233', nom: 'Hassan', costCenter: 'KQ1910', destination: 'Lubumbashi', totalBillets: 1, kind: 'agent' }),
  row(24, { matricule: '70000232', nom: 'Lucio', costCenter: 'KM5310', destination: 'Lubumbashi', totalBillets: 1, kind: 'agent' }),
  row(25, { matricule: '70000204', nom: 'Marques', costCenter: 'KQ1910', destination: 'Lubumbashi', totalBillets: 1, kind: 'agent' }),
  row(26, { matricule: '70000302', nom: 'Samson', costCenter: 'DL5110', destination: 'Kigali', totalBillets: 3, kind: 'agent' }),
  row(27, { matricule: '70000300', nom: 'Jeremy Atala', costCenter: 'DL5110', destination: 'Kinpesse', totalBillets: 2, kind: 'agent' }),
  row(28, { matricule: '70000305', nom: 'PANDA KYALEVA PATRICK', costCenter: 'DL5110', destination: 'Kisangani', totalBillets: 3, kind: 'agent' }),
  row(29, { matricule: '70000303', nom: 'Jerry Buhendwa', costCenter: 'DL5110', destination: 'Entebe', totalBillets: 3, kind: 'agent' }),
];

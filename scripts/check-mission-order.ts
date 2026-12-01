import os from 'os';
import path from 'path';
import { fillMissionOrderTemplate } from '../lib/mission-order';

const outDir = os.tmpdir();

async function main() {
  const individual = path.join(outDir, 'om-individuel-fr.docx');
  const collective = path.join(outDir, 'om-collectif-en.docx');

  await fillMissionOrderTemplate(
    {
      people: [{ name: 'ADHULE NYADRIA JOEL', matricule: '70000112', position: 'Safety Manager' }],
      tripPurpose: 'Séance de travail',
      tripDays: 4,
      departureDate: '2026-11-26',
      returnDate: '2026-11-29',
      transportMeans: 'air',
      companyName: 'PPC Barnet Manufacturing SA',
      documentDate: '2026-11-30',
      signatoryName: 'Pelagie KINKINIA',
      signatoryPosition: 'Responsable RH',
      missionRef: 'PPCB-DOC-HR-ZA 12/11/2026',
      destination: 'Kinshasa',
      issuedAtPlace: 'Zamba',
      language: 'fr',
      kind: 'individuel',
    },
    individual,
  );

  await fillMissionOrderTemplate(
    {
      people: [
        { name: 'ALPHA TEST', matricule: '100', position: 'Engineer' },
        { name: 'BETA TEST', matricule: '200', position: 'Driver' },
      ],
      tripPurpose: 'Site visit',
      tripDays: 2,
      departureDate: '2026-12-01',
      returnDate: '2026-12-02',
      transportMeans: 'other',
      transportMeansOther: 'Bateau',
      companyName: 'PPC Barnet Quarring SA',
      documentDate: '2026-11-30',
      signatoryName: 'Plant Manager',
      signatoryPosition: 'Plant Manager',
      missionRef: 'PPCB-DOC-HR-KN 1/11/2026',
      destination: 'Lubumbashi',
      issuedAtPlace: 'Kinshasa',
      language: 'en',
      kind: 'collectif',
    },
    collective,
  );

  console.log(individual);
  console.log(collective);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});

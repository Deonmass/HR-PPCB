import 'server-only';

import {
  escapeXmlText,
  formatEmployeeWithMatricule,
  writeDocxFromTemplate,
} from './docx-template';
import {
  formatMissionTransport,
  type MissionDocumentLanguage,
  type MissionOrderKind,
  type MissionOrderPerson,
} from './travel-form';
import { MISSION_ORDER_TEMPLATE_PATH } from './travel-template-paths';
import { formatDisplayDate } from './xlsx-populate-utils';

export { MISSION_ORDER_TEMPLATE_PATH };

export interface MissionOrderFillInput {
  people: MissionOrderPerson[];
  tripPurpose: string;
  tripDays: number;
  departureDate: string;
  returnDate: string;
  transportMeans: string;
  transportMeansOther?: string;
  companyName: string;
  documentDate: string;
  signatoryName: string;
  signatoryPosition: string;
  missionRef: string;
  destination: string;
  issuedAtPlace: string;
  language: MissionDocumentLanguage;
  kind: MissionOrderKind;
}

const MISSION_REF_PARA_ID = '78B70347';
const INTRO_PARA_ID = '48203F6E';
const DESTINATION_PARA_ID = '57A8ACA3';
const PURPOSE_PARA_ID = '1BB3E1CB';
const DURATION_PARA_ID = '3DD2CBA9';
const START_PARA_ID = '5ADBF23A';
const END_PARA_ID = '42E8811F';
const TRANSPORT_PARA_ID = '6CAE6B3C';
const FEES_PARA_ID = '7A0C129A';
const CLOSING_PARA_ID = '692EA124';
const ISSUED_PARA_ID = '0AA90B61';
const SIGNATORY_NAME_PARA_ID = '57C3ED9B';
const SIGNATORY_POSITION_PARA_ID = '3D9F08B1';

const MONTHS_FR = [
  'janvier', 'février', 'mars', 'avril', 'mai', 'juin',
  'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre',
];
const MONTHS_EN = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

function formatMissionLetterDate(value: string, language: MissionDocumentLanguage): string {
  const trimmed = value.trim();
  if (!trimmed) return '';
  const date = new Date(`${trimmed.slice(0, 10)}T00:00:00`);
  if (Number.isNaN(date.getTime())) return trimmed;
  const month = (language === 'en' ? MONTHS_EN : MONTHS_FR)[date.getMonth()];
  return `${date.getDate()}/${month}/${date.getFullYear()}`;
}

function formatDuration(tripDays: number, language: MissionDocumentLanguage): string {
  if (tripDays <= 0) return '';
  if (language === 'en') return `${tripDays} Day${tripDays > 1 ? 's' : ''}`;
  return `${tripDays} Jour${tripDays > 1 ? 's' : ''}`;
}

function textRun(
  text: string,
  options?: { bold?: boolean; underline?: boolean; size?: string },
): string {
  const size = options?.size ?? '24';
  const bold = options?.bold ? '<w:b/><w:bCs/>' : '';
  const underline = options?.underline ? '<w:u w:val="single"/>' : '';
  return `<w:r><w:rPr><w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman"/>${bold}${underline}<w:sz w:val="${size}"/><w:szCs w:val="${size}"/></w:rPr><w:t xml:space="preserve">${escapeXmlText(text)}</w:t></w:r>`;
}

function fieldLine(label: string, value: string): string {
  const tab = `<w:r><w:rPr><w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman"/><w:sz w:val="24"/><w:szCs w:val="24"/></w:rPr><w:tab/></w:r>`;
  return `${textRun(label, { bold: true })}${tab}${textRun(`: ${value}`)}`;
}

/** Même colonne de valeurs que « Objet » et « Durée » (tabulation à 2880). */
function ensureValueTab(paragraphOpen: string): string {
  const pPrStart = paragraphOpen.indexOf('<w:pPr');
  const pPrEnd = paragraphOpen.indexOf('</w:pPr>');
  if (pPrStart < 0 || pPrEnd < 0) return paragraphOpen;
  const pPrOpenEnd = paragraphOpen.indexOf('>', pPrStart);
  if (pPrOpenEnd < 0 || pPrOpenEnd > pPrEnd) return paragraphOpen;
  const inside = paragraphOpen.slice(pPrStart, pPrEnd);
  if (inside.includes('<w:ind ')) return paragraphOpen;
  const tabs = inside.includes('<w:tabs')
    ? ''
    : '<w:tabs><w:tab w:val="left" w:pos="2880"/></w:tabs>';
  const indent = '<w:ind w:left="2880" w:hanging="2880"/>';
  return `${paragraphOpen.slice(0, pPrOpenEnd + 1)}${tabs}${indent}${paragraphOpen.slice(pPrOpenEnd + 1)}`;
}

function replaceParagraphInner(xml: string, paraId: string, innerXml: string, alignValue = false): string {
  const marker = `w14:paraId="${paraId}"`;
  const paraIndex = xml.indexOf(marker);
  if (paraIndex < 0) {
    throw new Error(`Paragraphe introuvable dans le modèle Ordre de mission : ${paraId}`);
  }
  const paragraphStart = xml.lastIndexOf('<w:p ', paraIndex);
  const paragraphEnd = xml.indexOf('</w:p>', paraIndex);
  if (paragraphStart < 0 || paragraphEnd < 0) {
    throw new Error(`Paragraphe introuvable : ${paraId}`);
  }
  const paragraph = xml.slice(paragraphStart, paragraphEnd + '</w:p>'.length);
  const pPrEnd = paragraph.indexOf('</w:pPr>');
  if (pPrEnd < 0) {
    throw new Error(`Style de paragraphe introuvable : ${paraId}`);
  }
  const properties = alignValue
    ? ensureValueTab(paragraph.slice(0, pPrEnd + '</w:pPr>'.length))
    : paragraph.slice(0, pPrEnd + '</w:pPr>'.length);
  const rebuilt = `${properties}${innerXml}</w:p>`;
  return `${xml.slice(0, paragraphStart)}${rebuilt}${xml.slice(paragraphEnd + '</w:p>'.length)}`;
}

function extractTableRows(tableXml: string): string[] {
  const rows: string[] = [];
  let index = 0;
  while (index < tableXml.length) {
    const start = tableXml.indexOf('<w:tr', index);
    if (start < 0) break;
    const end = tableXml.indexOf('</w:tr>', start);
    if (end < 0) break;
    rows.push(tableXml.slice(start, end + '</w:tr>'.length));
    index = end + '</w:tr>'.length;
  }
  return rows;
}

function setRowCellTexts(rowXml: string, texts: string[], bold: boolean[]): string {
  let cursor = 0;
  let out = '';
  for (let index = 0; index < texts.length; index += 1) {
    const pPrEnd = rowXml.indexOf('</w:pPr>', cursor);
    const pEnd = pPrEnd >= 0 ? rowXml.indexOf('</w:p>', pPrEnd) : -1;
    if (pPrEnd < 0 || pEnd < 0) {
      throw new Error('Cellule du tableau agents introuvable');
    }
    out += rowXml.slice(cursor, pPrEnd + '</w:pPr>'.length);
    out += textRun(texts[index] ?? '', { bold: bold[index] });
    out += '</w:p>';
    cursor = pEnd + '</w:p>'.length;
  }
  return `${out}${rowXml.slice(cursor)}`;
}

function uniquifyParaIds(rowXml: string, seed: number): string {
  let counter = seed;
  return rowXml.replace(/w14:paraId="[^"]+"/g, () => {
    counter += 1;
    return `w14:paraId="${counter.toString(16).toUpperCase().padStart(8, '0')}"`;
  });
}

function fillPeopleTable(xml: string, people: MissionOrderPerson[], headers: readonly string[]): string {
  const tableStart = xml.indexOf('<w:tbl');
  const tableEnd = xml.indexOf('</w:tbl>', tableStart);
  if (tableStart < 0 || tableEnd < 0) {
    throw new Error('Tableau des agents introuvable dans le modèle Ordre de mission');
  }
  const table = xml.slice(tableStart, tableEnd + '</w:tbl>'.length);
  const rows = extractTableRows(table);
  if (rows.length < 2) {
    throw new Error('Ligne d’agent introuvable dans le modèle Ordre de mission');
  }
  const header = setRowCellTexts(rows[0], [...headers], [true, true, true]);
  const prototype = rows[1];
  const dataRows = people.map((person, index) => {
    const line = formatEmployeeWithMatricule(person.name, person.matricule);
    const row = setRowCellTexts(
      prototype,
      [String(index + 1), line, person.position.trim()],
      [true, false, true],
    );
    return uniquifyParaIds(row, 0xA1000000 + index * 16);
  });
  const firstRow = table.indexOf('<w:tr');
  const lastRowEnd = table.lastIndexOf('</w:tr>') + '</w:tr>'.length;
  const rebuilt = `${table.slice(0, firstRow)}${header}${dataRows.join('')}${table.slice(lastRowEnd)}`;
  return `${xml.slice(0, tableStart)}${rebuilt}${xml.slice(tableEnd + '</w:tbl>'.length)}`;
}

interface MissionCopy {
  intro: string;
  destination: string;
  closing: string;
  issuedPrefix: string;
  issuedSuffix: string;
  headers: readonly [string, string, string];
  purpose: string;
  duration: string;
  start: string;
  end: string;
  transport: string;
  fees: string;
}

function missionCopy(
  language: MissionDocumentLanguage,
  kind: MissionOrderKind,
  companyName: string,
  destination: string,
  documentDate: string,
): MissionCopy {
  const collective = kind === 'collectif';
  if (language === 'en') {
    return {
      intro: `We, the undersigned, ${companyName}, authorize the ${collective ? 'persons' : 'person'} named below:`,
      destination: `To carry out an official mission to ${destination}`,
      closing: `This mission order is issued to the above-named ${collective ? 'persons' : 'person'} for all legal purposes.`,
      issuedPrefix: 'Done at ',
      issuedSuffix: `, on ${documentDate}`,
      headers: ['Sr.', 'Full name', 'Position'],
      purpose: 'Purpose of the mission',
      duration: 'Duration of the mission',
      start: 'Start of the mission',
      end: 'End of the mission',
      transport: 'Means of transport',
      fees: 'Expenses borne by',
    };
  }
  return {
    intro: `Nous soussignée, ${companyName}, autorisons ${collective ? 'les personnes ci-après' : 'la personne ci-après'} :`,
    destination: `A effectuer une mission de service à ${destination}`,
    closing: `Cet ordre de mission ${collective ? 'leur' : 'lui'} est délivré pour faire valoir ce que de droit.`,
    issuedPrefix: 'Fait à ',
    issuedSuffix: `, le ${documentDate}`,
    headers: ['Sr.', 'Nom, Post Nom & Prénom', 'Fonction'],
    purpose: 'Objet de la mission',
    duration: 'Durée de la mission',
    start: 'Début de la Mission',
    end: 'Fin de la mission',
    transport: 'Moyen de transport',
    fees: 'Frais à charge de',
  };
}

function fillMissionOrderXml(xml: string, record: MissionOrderFillInput): string {
  const language = record.language === 'en' ? 'en' : 'fr';
  const kind = record.kind === 'collectif' ? 'collectif' : 'individuel';
  const people = record.people.filter((person) => person.name.trim());
  if (!people.length) {
    throw new Error('Aucun agent à inscrire sur l’ordre de mission');
  }
  const copy = missionCopy(
    language,
    kind,
    record.companyName.trim(),
    record.destination.trim(),
    formatDisplayDate(record.documentDate),
  );
  const transport = formatMissionTransport(
    record.transportMeans,
    record.transportMeansOther,
    language,
  );

  let next = xml;
  next = replaceParagraphInner(next, MISSION_REF_PARA_ID, textRun(record.missionRef.trim(), {
    bold: true,
    underline: true,
    size: '28',
  }));
  next = replaceParagraphInner(next, INTRO_PARA_ID, textRun(copy.intro));
  next = fillPeopleTable(next, people, copy.headers);
  next = replaceParagraphInner(next, DESTINATION_PARA_ID, textRun(copy.destination));
  next = replaceParagraphInner(next, PURPOSE_PARA_ID, fieldLine(copy.purpose, record.tripPurpose.trim()), true);
  next = replaceParagraphInner(next, DURATION_PARA_ID, fieldLine(copy.duration, formatDuration(record.tripDays, language)), true);
  next = replaceParagraphInner(next, START_PARA_ID, fieldLine(copy.start, formatMissionLetterDate(record.departureDate, language)), true);
  next = replaceParagraphInner(next, END_PARA_ID, fieldLine(copy.end, formatMissionLetterDate(record.returnDate, language)), true);
  next = replaceParagraphInner(next, TRANSPORT_PARA_ID, fieldLine(copy.transport, transport), true);
  next = replaceParagraphInner(next, FEES_PARA_ID, fieldLine(copy.fees, record.companyName.trim()), true);
  next = replaceParagraphInner(next, CLOSING_PARA_ID, textRun(copy.closing));
  next = replaceParagraphInner(
    next,
    ISSUED_PARA_ID,
    `${textRun(copy.issuedPrefix)}${textRun(record.issuedAtPlace.trim(), { bold: true })}${textRun(copy.issuedSuffix)}`,
  );
  next = replaceParagraphInner(next, SIGNATORY_NAME_PARA_ID, textRun(record.signatoryName.trim(), {
    bold: true,
    underline: true,
  }));
  next = replaceParagraphInner(
    next,
    SIGNATORY_POSITION_PARA_ID,
    textRun(record.signatoryPosition.trim(), { bold: true }),
  );
  return next;
}

export async function fillMissionOrderTemplate(
  record: MissionOrderFillInput,
  outputPath: string,
): Promise<void> {
  await writeDocxFromTemplate(MISSION_ORDER_TEMPLATE_PATH, outputPath, (xml) =>
    fillMissionOrderXml(xml, record),
  );
}

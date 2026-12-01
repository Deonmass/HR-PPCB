import 'server-only';

import {
  escapeXmlText,
  fillEmptyParagraph,
  formatEmployeeWithMatricule,
  replaceFirstPreserveSpaceAfter,
  replaceOnce,
  writeDocxFromTemplate,
} from './docx-template';
import { formatDisplayDate } from './xlsx-populate-utils';
import { computeHotelNights } from './travel-form';
import { HOTEL_BOOKING_TEMPLATE_PATH } from './travel-template-paths';

export { HOTEL_BOOKING_TEMPLATE_PATH };

export interface HotelBookingGuest {
  name: string;
  matricule: string;
}

export interface HotelBookingFillInput {
  employeeName: string;
  employeeMatricule: string;
  department: string;
  destinationPlace: string;
  companyName: string;
  tripPurpose: string;
  departureDate: string;
  returnDate: string;
  departmentToWorkWith: string;
  contactPerson: string;
  /** Voyage collectif : une ligne du tableau par personne. */
  guests?: HotelBookingGuest[];
}

function guestRun(value: string): string {
  return `<w:r><w:rPr><w:rFonts w:ascii="Arial" w:hAnsi="Arial" w:cs="Arial"/><w:sz w:val="24"/><w:szCs w:val="24"/></w:rPr><w:t>${escapeXmlText(value)}</w:t></w:r>`;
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

function setRowCellTexts(rowXml: string, texts: string[]): string {
  let cursor = 0;
  let out = '';
  for (let index = 0; index < texts.length; index += 1) {
    const pPrEnd = rowXml.indexOf('</w:pPr>', cursor);
    const pEnd = pPrEnd >= 0 ? rowXml.indexOf('</w:p>', pPrEnd) : -1;
    if (pPrEnd < 0 || pEnd < 0) {
      throw new Error('Cellule du tableau hôtel introuvable');
    }
    out += rowXml.slice(cursor, pPrEnd + '</w:pPr>'.length);
    out += guestRun(texts[index] ?? '');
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

function fillGuestTable(
  xml: string,
  guests: HotelBookingGuest[],
  checkIn: string,
  checkOut: string,
  nights: string,
): string {
  const marker = 'w14:paraId="0AD8CE92"';
  const markerIndex = xml.indexOf(marker);
  if (markerIndex < 0) throw new Error('Tableau des chambres introuvable dans le modèle Hôtel');
  const tableStart = xml.lastIndexOf('<w:tbl', markerIndex);
  const tableEnd = xml.indexOf('</w:tbl>', markerIndex);
  if (tableStart < 0 || tableEnd < 0) {
    throw new Error('Tableau des chambres introuvable dans le modèle Hôtel');
  }
  const table = xml.slice(tableStart, tableEnd + '</w:tbl>'.length);
  const rows = extractTableRows(table);
  const prototypeIndex = rows.findIndex((row) => row.includes(marker));
  if (prototypeIndex < 0) throw new Error('Ligne invité introuvable dans le modèle Hôtel');
  let blankEnd = prototypeIndex + 1;
  while (blankEnd < rows.length && !rows[blankEnd].includes('…')) blankEnd += 1;
  const prototype = rows[prototypeIndex];
  const dataRows = guests.map((guest, index) => {
    const row = setRowCellTexts(prototype, [
      formatEmployeeWithMatricule(guest.name, guest.matricule),
      checkIn,
      checkOut,
      nights,
    ]);
    return uniquifyParaIds(row, 0xB2000000 + index * 16);
  });
  const firstRow = table.indexOf('<w:tr');
  const rebuilt = `${table.slice(0, firstRow)}${rows.slice(0, prototypeIndex).join('')}${dataRows.join('')}${rows.slice(blankEnd).join('')}`;
  return `${xml.slice(0, tableStart)}${rebuilt}${xml.slice(tableEnd + '</w:tbl>'.length)}`;
}

function fillHotelBookingXml(xml: string, record: HotelBookingFillInput): string {
  const guestName = formatEmployeeWithMatricule(record.employeeName, record.employeeMatricule);
  const checkIn = formatDisplayDate(record.departureDate);
  const checkOut = formatDisplayDate(record.returnDate);
  const nights = String(computeHotelNights(record.departureDate, record.returnDate));

  let next = xml;

  next = replaceFirstPreserveSpaceAfter(
    next,
    'Employee / Guest </w:t></w:r><w:r w:rsidR="3E4ABD06"',
    guestName,
  );
  next = replaceFirstPreserveSpaceAfter(next, 'Department:</w:t>', record.department.trim());
  next = replaceOnce(next, '<w:t>origin</w:t>', '<w:t>destination</w:t>');
  next = replaceFirstPreserveSpaceAfter(
    next,
    'if applicable</w:t>',
    record.destinationPlace.trim(),
  );
  next = replaceFirstPreserveSpaceAfter(
    next,
    'Company </w:t></w:r><w:r w:rsidR="3E4ABD06"',
    record.companyName.trim(),
  );
  next = replaceFirstPreserveSpaceAfter(next, 'visit:</w:t>', record.tripPurpose.trim());
  next = replaceFirstPreserveSpaceAfter(next, 'Arrival </w:t></w:r><w:r w:rsidR="3E4ABD06"', checkIn);
  next = replaceFirstPreserveSpaceAfter(next, 'Departure </w:t></w:r><w:r w:rsidR="3E4ABD06"', checkOut);
  next = replaceFirstPreserveSpaceAfter(
    next,
    'Department to work </w:t></w:r><w:r w:rsidR="3E4ABD06"',
    record.departmentToWorkWith.trim(),
  );
  next = replaceFirstPreserveSpaceAfter(
    next,
    'w:rsidR="008A069D" w:rsidRPr="004F3F40"',
    record.contactPerson.trim(),
  );

  const guests = (record.guests ?? [])
    .map((guest) => ({ name: guest.name.trim(), matricule: guest.matricule.trim() }))
    .filter((guest) => guest.name);
  if (guests.length > 1) {
    next = fillGuestTable(next, guests, checkIn, checkOut, nights);
  } else {
    next = fillEmptyParagraph(next, '0AD8CE92', guestName);
    next = fillEmptyParagraph(next, '3A7968DE', checkIn);
    next = fillEmptyParagraph(next, '5EB8DE78', checkOut);
    next = fillEmptyParagraph(next, '753B88EB', nights);
  }

  return next;
}

export async function fillHotelBookingTemplate(
  record: HotelBookingFillInput,
  outputPath: string,
): Promise<void> {
  await writeDocxFromTemplate(HOTEL_BOOKING_TEMPLATE_PATH, outputPath, (xml) =>
    fillHotelBookingXml(xml, record),
  );
}

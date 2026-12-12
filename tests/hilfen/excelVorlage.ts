// Erfundene Excel-Tabelle mit Makros im Aufbau der alten Auftragstabelle: drei
// Auftragszeilen, vorbereitete Leerzeilen mit Formeln, bedingte Formatierung,
// Filter, Rechenkette und ein (unechtes) VBA-Projekt. Dient als Vorlage in
// den Tests. Wegen des unechten VBA-Projekts öffnet Excel selbst die .xlsm
// nicht; für die Tests zählt nur, dass seine Bytes unverändert bleiben.

import ExcelJS from 'exceljs';
import JSZip from 'jszip';

export const VBA_INHALT = Buffer.from('Unechtes VBA-Projekt, nur zum Vergleichen der Bytes');
export const LEERE_ZEILEN_BIS = 20;

const GELD = '"€" #,##0.00';

/** Formeln der Spalten G, J, K, M, N, O in Zeile r, wie in der Excel-Tabelle */
function formeln(r: number) {
  return {
    G: `IF(OR(E${r}="",F${r}=""),"",E${r}*F${r})`,
    J: `IF(H${r}="","",ROUND(H${r}*1.2,2))`,
    K: `IF(OR(C${r}="",J${r}=""),"",C${r}*J${r})`,
    M: `IF(OR(C${r}="",E${r}=""),"",C${r}*E${r})`,
    N: `IF(OR(C${r}="",H${r}=""),"",C${r}*H${r})`,
    O: `IFERROR(IF(OR(M${r}="",N${r}=""),"",ABS(M${r}-N${r})),"")`,
  };
}

export interface VorlagenOptionen {
  /** Überschrift in D1; ohne "Artikel" ist es keine Auftragstabelle */
  artikelTitel?: string;
  makros?: boolean;
}

export async function baueVorlage({ artikelTitel = 'Artikel', makros = true }: VorlagenOptionen = {}): Promise<Buffer> {
  const mappe = new ExcelJS.Workbook();
  const blatt = mappe.addWorksheet('FIRMA', { views: [{ state: 'frozen', ySplit: 1 }] });
  mappe.addWorksheet('Tabelle1');
  blatt.getRow(1).values = [
    'Privat', 'Datum', 'Stk.', artikelTitel, 'Netto EK', '', '', 'VK stk.netto Kunde', '', '',
    'VK gesammt Kunde inkl.', 'bez.', 'inkl EK gesammt', 'inkl.VK gesammt', 'DB', 'Tel.', 'Bestellung', 'Tel:', 'Lager',
  ];
  blatt.getRow(1).font = { bold: true };

  const auftrag = (r: number, kunde: string, artikel: string, bez: string) => {
    const f = formeln(r);
    const z = blatt.getRow(r);
    z.values = [
      kunde, new Date(Date.UTC(2024, 0, r)), 2, artikel, 40, 1.2, { formula: f.G, result: 48 }, 50, 1.2,
      { formula: f.J, result: 60 }, { formula: f.K, result: 120 }, bez, { formula: f.M, result: 80 },
      { formula: f.N, result: 100 }, { formula: f.O, result: 20 }, '0664 1234567',
    ];
    z.getCell('B').numFmt = 'dd.mm.yyyy';
    for (const sp of ['E', 'G', 'K', 'M', 'N', 'O']) z.getCell(sp).numFmt = GELD;
    return z;
  };
  // Zeile 2 hat ein eigenes Format beim Kunden (fett), das nur sie hat.
  auftrag(2, 'Muster Max', 'Alter Artikel', '0b').getCell('A').font = { bold: true };
  auftrag(3, 'Jemand Anderes', 'Noch ein Artikel', 'x');
  auftrag(4, 'Dritte Person', 'Dritter Artikel', 'x');

  for (let r = 5; r <= LEERE_ZEILEN_BIS; r++) {
    const f = formeln(r);
    const z = blatt.getRow(r);
    z.getCell('F').value = 1.2;
    z.getCell('I').value = 1.2;
    for (const sp of ['G', 'J', 'K', 'M', 'N', 'O'] as const) z.getCell(sp).value = { formula: f[sp], result: '' };
    z.getCell('B').numFmt = 'dd.mm.yyyy';
    for (const sp of ['E', 'G', 'K', 'M', 'N', 'O']) z.getCell(sp).numFmt = GELD;
  }
  blatt.addConditionalFormatting({
    ref: `L2:L${LEERE_ZEILEN_BIS}`,
    rules: [
      {
        type: 'cellIs',
        operator: 'equal',
        priority: 1,
        formulae: ['"0b"'],
        style: { fill: { type: 'pattern', pattern: 'solid', bgColor: { argb: 'FFFF0000' } } },
      },
    ],
  });
  blatt.autoFilter = `A1:O${LEERE_ZEILEN_BIS}`;

  const zip = await JSZip.loadAsync(await mappe.xlsx.writeBuffer());
  if (!makros) return zip.generateAsync({ type: 'nodebuffer' });

  // Wie eine .xlsm: VBA-Projekt, Inhaltstyp der Arbeitsmappe, Codenamen,
  // Filterbereich als Name und eine Rechenkette, wie Excel sie schreibt
  zip.file('xl/vbaProject.bin', VBA_INHALT);
  zip.file('xl/calcChain.xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<calcChain xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><c r="G2" i="1"/></calcChain>');
  const typen = await zip.file('[Content_Types].xml')!.async('string');
  zip.file(
    '[Content_Types].xml',
    typen
      .replace(
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml',
        'application/vnd.ms-excel.sheet.macroEnabled.main+xml',
      )
      .replace(
        '</Types>',
        '<Default Extension="bin" ContentType="application/vnd.ms-office.vbaProject"/>' +
          '<Override PartName="/xl/calcChain.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.calcChain+xml"/></Types>',
      ),
  );
  const rels = await zip.file('xl/_rels/workbook.xml.rels')!.async('string');
  zip.file(
    'xl/_rels/workbook.xml.rels',
    rels.replace(
      '</Relationships>',
      '<Relationship Id="rIdVba" Type="http://schemas.microsoft.com/office/2006/relationships/vbaProject" Target="vbaProject.bin"/>' +
        '<Relationship Id="rIdKette" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/calcChain" Target="calcChain.xml"/></Relationships>',
    ),
  );
  const mappeXml = await zip.file('xl/workbook.xml')!.async('string');
  zip.file(
    'xl/workbook.xml',
    mappeXml
      .replace(/<workbookPr\b/, '<workbookPr codeName="DieseArbeitsmappe"')
      .replace(
        '</sheets>',
        `</sheets><definedNames><definedName name="_xlnm._FilterDatabase" localSheetId="0" hidden="1">FIRMA!$A$1:$O$${LEERE_ZEILEN_BIS}</definedName></definedNames>`,
      ),
  );
  const blattXml = await zip.file('xl/worksheets/sheet1.xml')!.async('string');
  zip.file('xl/worksheets/sheet1.xml', blattXml.replace('<dimension', '<sheetPr codeName="Tabelle1"/><dimension'));
  return zip.generateAsync({ type: 'nodebuffer' });
}

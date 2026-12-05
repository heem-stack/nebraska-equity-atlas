import {
  Document,
  Packer,
  Paragraph,
  TextRun,
  HeadingLevel,
  Table,
  TableRow,
  TableCell,
  WidthType,
  BorderStyle,
  AlignmentType,
} from 'docx';

export type GrantDocParams = {
  programLabel: string;
  agency: string;
  orgName: string;
  geography: string;
  population: string;
  requestedAmount: number;
  needsStatement: string;
  keyIndicators: Array<{
    label: string;
    value: number | null;
    totalValue: number | null;
    year: number | null;
  }>;
  compositeGapScore: number | null;
};

function fmt(v: number | null): string {
  if (v === null) return 'N/A';
  if (v < 1 && v > 0) return (v * 100).toFixed(1) + '%';
  if (v >= 1000) return v.toLocaleString('en-US', { maximumFractionDigits: 0 });
  return v.toLocaleString('en-US', { maximumFractionDigits: 2 });
}

export async function buildGrantDoc(params: GrantDocParams): Promise<Blob> {
  const {
    programLabel,
    agency,
    orgName,
    geography,
    population,
    requestedAmount,
    needsStatement,
    keyIndicators,
    compositeGapScore,
  } = params;

  const metaRows = [
    ['Grant Program', programLabel],
    ['Federal Agency', agency],
    ['Organization', orgName],
    ['Geography', geography],
    ['Target Population', population],
    ['Requested Amount', `$${requestedAmount.toLocaleString()}`],
  ];

  const metaTable = new Table({
    width: { size: 100, type: WidthType.PERCENTAGE },
    rows: metaRows.map(
      ([label, value]) =>
        new TableRow({
          children: [
            new TableCell({
              width: { size: 30, type: WidthType.PERCENTAGE },
              children: [
                new Paragraph({
                  children: [new TextRun({ text: label, bold: true })],
                }),
              ],
            }),
            new TableCell({
              width: { size: 70, type: WidthType.PERCENTAGE },
              children: [new Paragraph({ children: [new TextRun({ text: value })] })],
            }),
          ],
        }),
    ),
  });

  const dataRows = keyIndicators.map(
    (k) =>
      new TableRow({
        children: [
          new TableCell({ children: [new Paragraph({ children: [new TextRun({ text: k.label })] })] }),
          new TableCell({ children: [new Paragraph({ children: [new TextRun({ text: fmt(k.value) })] })] }),
          new TableCell({ children: [new Paragraph({ children: [new TextRun({ text: fmt(k.totalValue) })] })] }),
          new TableCell({ children: [new Paragraph({ children: [new TextRun({ text: String(k.year ?? '') })] })] }),
        ],
      }),
  );

  const dataTable = new Table({
    width: { size: 100, type: WidthType.PERCENTAGE },
    rows: [
      new TableRow({
        children: ['Indicator', population, 'Statewide', 'Year'].map(
          (h) =>
            new TableCell({
              children: [
                new Paragraph({
                  children: [new TextRun({ text: h, bold: true })],
                }),
              ],
            }),
        ),
      }),
      ...dataRows,
    ],
  });

  const doc = new Document({
    sections: [
      {
        children: [
          new Paragraph({
            text: 'Grant Needs Statement',
            heading: HeadingLevel.TITLE,
            alignment: AlignmentType.CENTER,
          }),
          new Paragraph({ text: '' }),

          new Paragraph({ text: 'Application Summary', heading: HeadingLevel.HEADING_1 }),
          metaTable,
          new Paragraph({ text: '' }),

          new Paragraph({ text: 'Needs Statement', heading: HeadingLevel.HEADING_1 }),
          new Paragraph({ children: [new TextRun({ text: needsStatement })] }),
          new Paragraph({ text: '' }),

          ...(keyIndicators.length > 0
            ? [
                new Paragraph({ text: 'Supporting Equity Data', heading: HeadingLevel.HEADING_1 }),
                dataTable,
                new Paragraph({ text: '' }),
                ...(compositeGapScore !== null
                  ? [
                      new Paragraph({
                        children: [
                          new TextRun({ text: 'Composite Equity Gap Score: ', bold: true }),
                          new TextRun({ text: `${compositeGapScore.toFixed(1)}%` }),
                        ],
                      }),
                    ]
                  : []),
                new Paragraph({ text: '' }),
              ]
            : []),

          new Paragraph({
            children: [
              new TextRun({
                text: 'Source: Nebraska Equity Atlas · Data: ACS 5-Year Estimates, NDE, DHHS',
                italics: true,
                size: 18,
              }),
            ],
          }),
        ],
      },
    ],
  });

  const buffer = await Packer.toBuffer(doc);
  return new Blob([new Uint8Array(buffer)], {
    type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  });
}

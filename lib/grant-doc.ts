import { Document, Packer, Paragraph, TextRun, HeadingLevel } from 'docx';

export type GrantDocParams = {
  title: string;
  organization: string;
  amount: number;
  narrative: string;
};

export async function buildGrantDoc(params: GrantDocParams): Promise<Blob> {
  const doc = new Document({
    sections: [
      {
        properties: {},
        children: [
          new Paragraph({
            text: params.title,
            heading: HeadingLevel.TITLE,
          }),
          new Paragraph({
            children: [
              new TextRun({ text: 'Organization: ', bold: true }),
              new TextRun(params.organization),
            ],
          }),
          new Paragraph({
            children: [
              new TextRun({ text: 'Amount Requested: ', bold: true }),
              new TextRun(`$${params.amount.toLocaleString()}`),
            ],
          }),
          new Paragraph({ text: '' }),
          new Paragraph({
            text: 'Project Narrative',
            heading: HeadingLevel.HEADING_1,
          }),
          new Paragraph({ text: params.narrative }),
        ],
      },
    ],
  });

  const buffer = await Packer.toBuffer(doc);
  return new Blob([new Uint8Array(buffer)], {
    type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  });
}


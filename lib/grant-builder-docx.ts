/**
 * grant-builder-docx.ts -- the Word file of the grant builder's needs statement.
 *
 * lib/grant-doc.ts (buildGrantDoc, shared with the CNA page) writes the whole narrative into a single paragraph; Word shows
 * newlines inside a run as spaces, so a multi-section needs statement came out as one run-on block, headed by an
 * "Amount Requested: $0" line that a needs statement does not have. This builds the same document the way a reader expects:
 * a title, the organization, then one paragraph per line, a heading per SECTION and real bullets.
 */
import { Document, HeadingLevel, Packer, Paragraph, TextRun } from 'docx';

export type NeedsStatementItem = { kind: 'heading' | 'subheading' | 'bullet' | 'text' | 'spacer'; text: string };

/** Lines (which may themselves contain newlines) -> one item per paragraph; blank lines collapse into a single spacer. */
export function needsStatementParagraphs(lines: readonly string[]): NeedsStatementItem[] {
  const items: NeedsStatementItem[] = [];
  const spacer = () => {
    if (items.length > 0 && items[items.length - 1].kind !== 'spacer') items.push({ kind: 'spacer', text: '' });
  };
  for (const line of lines) {
    for (const raw of line.split(/\r?\n/)) {
      const text = raw.trim();
      if (!text) { spacer(); continue; }
      if (/^SECTION [A-Z][0-9]? — /.test(text)) { spacer(); items.push({ kind: 'heading', text }); }
      else if (/^NARRATIVE PART [A-Z] — /.test(text)) { spacer(); items.push({ kind: 'subheading', text }); }
      else if (text.startsWith('- ')) items.push({ kind: 'bullet', text: text.slice(2).trim() });
      else items.push({ kind: 'text', text });
    }
  }
  while (items.length > 0 && items[items.length - 1].kind === 'spacer') items.pop();
  return items;
}

export async function buildNeedsStatementDoc(params: { title: string; organization: string; lines: readonly string[] }): Promise<Blob> {
  const body = needsStatementParagraphs(params.lines).map((item) => {
    if (item.kind === 'spacer') return new Paragraph({ text: '' });
    if (item.kind === 'heading') return new Paragraph({ text: item.text, heading: HeadingLevel.HEADING_2 });
    if (item.kind === 'subheading') return new Paragraph({ text: item.text, heading: HeadingLevel.HEADING_3 });
    if (item.kind === 'bullet') return new Paragraph({ text: item.text, bullet: { level: 0 } });
    return new Paragraph({ text: item.text });
  });
  const doc = new Document({
    sections: [
      {
        properties: {},
        children: [
          new Paragraph({ text: params.title, heading: HeadingLevel.TITLE }),
          ...(params.organization
            ? [new Paragraph({ children: [new TextRun({ text: 'Organization: ', bold: true }), new TextRun(params.organization)] })]
            : []),
          new Paragraph({ text: '' }),
          ...body,
        ],
      },
    ],
  });
  const buffer = await Packer.toBuffer(doc);
  return new Blob([new Uint8Array(buffer)], {
    type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  });
}

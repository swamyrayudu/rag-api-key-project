import { PDFDocument, StandardFonts } from "pdf-lib";

/** Builds a real PDF with one page per entry. An empty string makes a blank page. */
export async function makePdf(pages: string[]): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  for (const text of pages) {
    const page = pdf.addPage([600, 800]);
    if (text) page.drawText(text, { x: 40, y: 750, size: 11, font, maxWidth: 520, lineHeight: 14 });
  }
  return pdf.save();
}

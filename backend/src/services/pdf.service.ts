import { extractText, getDocumentProxy } from "unpdf";
import { UnprocessableDocumentError } from "../utils/errors.ts";

export interface PdfPage {
  pageNumber: number;
  text: string;
}

/** Reads the text of every page. Throws UnprocessableDocumentError when the file itself is the problem. */
export async function extractPdfPages(file: Uint8Array): Promise<PdfPage[]> {
  let pages: string[];
  try {
    // PDF.js takes ownership of the buffer it is given, so hand it a copy.
    const pdf = await getDocumentProxy(file.slice());
    try {
      pages = (await extractText(pdf, { mergePages: false })).text;
    } finally {
      await pdf.cleanup();
    }
  } catch (err) {
    const name = err instanceof Error ? err.name : "";
    throw new UnprocessableDocumentError(
      name === "PasswordException"
        ? "This PDF is password-protected. Remove the password and upload it again."
        : "This PDF is damaged and could not be read.",
      { cause: err },
    );
  }
  const withText = pages
    .map((text, i) => ({ pageNumber: i + 1, text }))
    .filter((page) => /[\p{L}\p{N}]/u.test(page.text));
  if (withText.length === 0) {
    throw new UnprocessableDocumentError(
      "No text was found in this PDF. It may be a scan or contain only images, which is not supported.",
    );
  }
  return withText;
}

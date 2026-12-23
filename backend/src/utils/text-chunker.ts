import type { PdfPage } from "../services/pdf.service.ts";

export interface TextChunk {
  chunkIndex: number;
  pageNumber: number;
  content: string;
}

export interface ChunkOptions {
  /** Maximum characters per chunk. */
  size: number;
  /** How many characters of the previous chunk to repeat, in whole sentences. */
  overlap: number;
}

/**
 * Groups whole sentences into chunks. The same input always gives the same chunks, which is what
 * lets an interrupted job continue where it stopped.
 */
export function chunkPages(pages: PdfPage[], options: ChunkOptions): TextChunk[] {
  return pages
    .flatMap((page) =>
      chunkText(cleanText(page.text), options).map((content) => ({ pageNumber: page.pageNumber, content })),
    )
    .map((chunk, chunkIndex) => ({ chunkIndex, ...chunk }));
}

export function cleanText(text: string): string {
  return text
    .replace(/\r\n?/g, "\n")
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u00ad]/g, "") // Postgres rejects NUL characters
    .replace(/(\p{Ll})-\n(\p{Ll})/gu, "$1$2") // re-join words hyphenated at a line end
    .replace(/[^\S\n]+/g, " ")
    .replace(/ ?\n ?/g, "\n")
    .replace(/\n{2,}/g, "\n\n")
    .replace(/(?<!\n)\n(?!\n)/g, " ") // a single line break is only layout
    .trim();
}

function chunkText(text: string, { size, overlap }: ChunkOptions): string[] {
  const chunks: string[] = [];
  let current: string[] = [];
  let length = 0;

  for (const sentence of splitSentences(text).flatMap((s) => splitLong(s, size))) {
    if (length + sentence.length > size && current.length > 0) {
      chunks.push(current.join("").trim());
      // Start the next chunk with the last sentences of this one, if they fit.
      const budget = Math.min(overlap, size - sentence.length);
      const carried: string[] = [];
      let carriedLength = 0;
      for (const previous of current.toReversed()) {
        if (carriedLength + previous.length > budget) break;
        carried.unshift(previous);
        carriedLength += previous.length;
      }
      current = carried;
      length = carriedLength;
    }
    current.push(sentence);
    length += sentence.length;
  }
  chunks.push(current.join("").trim());
  return chunks.filter(Boolean);
}

const segmenter = new Intl.Segmenter(undefined, { granularity: "sentence" });
const splitSentences = (text: string) => Array.from(segmenter.segment(text), (s) => s.segment);

/** Only for a "sentence" longer than a whole chunk (tables, lists): split it between words. */
function splitLong(sentence: string, size: number): string[] {
  const parts: string[] = [];
  let rest = sentence;
  while (rest.length > size) {
    const space = rest.lastIndexOf(" ", size - 1);
    let end = space > size / 2 ? space + 1 : size;
    // Do not cut an emoji or rare character (a surrogate pair) in half.
    if (/[\ud800-\udbff]/.test(rest[end - 1]!)) end -= 1;
    parts.push(rest.slice(0, end));
    rest = rest.slice(end);
  }
  if (rest) parts.push(rest);
  return parts;
}

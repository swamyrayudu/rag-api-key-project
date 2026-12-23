import { api } from "./api";
import type { PdfDocument } from "./types";

/** Keep in step with MAX_PDF_SIZE_MB. The server has the final say; this only gives faster feedback. */
export const MAX_FILE_MB = 20;

/** Sends the PDF straight to private storage, then asks the server to check and process it. */
export async function uploadPdf(
  knowledgeBaseId: string,
  file: File,
  onProgress: (percent: number) => void,
): Promise<PdfDocument> {
  const { uploadUrl, ticket } = await api<{ uploadUrl: string; ticket: string }>(
    `/knowledge-bases/${knowledgeBaseId}/uploads`,
    { method: "POST", body: { filename: file.name, fileSize: file.size } },
  );
  await putFile(uploadUrl, file, onProgress);
  const { document } = await api<{ document: PdfDocument }>("/uploads/complete", {
    method: "POST",
    body: { ticket },
  });
  return document;
}

/** fetch() cannot report upload progress, XMLHttpRequest can. */
function putFile(url: string, file: File, onProgress: (percent: number) => void) {
  return new Promise<void>((resolve, reject) => {
    const failed = () => reject(new Error("The upload was interrupted. Please try again."));
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", url);
    xhr.setRequestHeader("Content-Type", "application/pdf");
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress(Math.round((e.loaded / e.total) * 100));
    xhr.onload = () => (xhr.status < 300 ? resolve() : failed());
    xhr.onerror = failed;
    xhr.send(file);
  });
}

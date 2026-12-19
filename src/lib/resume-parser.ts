import "server-only";

export type ParsedResume = { text: string; kind: "pdf" | "docx"; pages?: number };

export const MAX_RESUME_BYTES = 5 * 1024 * 1024;

export class ResumeParseError extends Error {}

function sanitize(text: string): string {
  return text
    .replace(/\u0000/g, " ")
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .slice(0, 120_000)
    .trim();
}

export async function parseResume(buffer: Buffer, mimeType: string, filename: string): Promise<ParsedResume> {
  if (buffer.byteLength === 0) throw new ResumeParseError("The uploaded file is empty.");
  if (buffer.byteLength > MAX_RESUME_BYTES) throw new ResumeParseError("File is larger than the 5 MB limit.");

  const lower = filename.toLowerCase();
  const isPdf = mimeType === "application/pdf" || lower.endsWith(".pdf");
  const isDocx = mimeType === "application/vnd.openxmlformats-officedocument.wordprocessingml.document" || lower.endsWith(".docx");
  const isLegacyDoc = lower.endsWith(".doc") || mimeType === "application/msword";

  if (isLegacyDoc) throw new ResumeParseError("Legacy .doc files are not supported. Please upload a PDF or DOCX.");
  if (!isPdf && !isDocx) throw new ResumeParseError("Only PDF and DOCX resumes are supported.");

  if (isPdf) {
    // basic magic-number check so renamed binaries are rejected early
    if (buffer.subarray(0, 5).toString("latin1") !== "%PDF-") throw new ResumeParseError("The file does not look like a valid PDF.");
    const { extractText, getDocumentProxy } = await import("unpdf");
    const pdf = await getDocumentProxy(new Uint8Array(buffer));
    const result = await extractText(pdf, { mergePages: true });
    const text = Array.isArray(result.text) ? result.text.join("\n") : result.text;
    const clean = sanitize(text ?? "");
    if (clean.length < 40) {
      throw new ResumeParseError("No readable text could be extracted. If your resume is a scanned image, export it as a text-based PDF.");
    }
    return { text: clean, kind: "pdf", pages: result.totalPages };
  }

  // DOCX is a ZIP container
  if (buffer.subarray(0, 2).toString("latin1") !== "PK") throw new ResumeParseError("The file does not look like a valid DOCX document.");
  const mammoth = await import("mammoth");
  const { value } = await mammoth.extractRawText({ buffer });
  const clean = sanitize(value ?? "");
  if (clean.length < 40) throw new ResumeParseError("No readable text could be extracted from this document.");
  return { text: clean, kind: "docx" };
}

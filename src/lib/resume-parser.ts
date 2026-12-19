import "server-only";
import os from "node:os";
import path from "node:path";
import { extractPdfTextWithVision } from "@/lib/ai/provider";

export type ParsedResume = { text: string; kind: "pdf" | "docx"; pages?: number; ocrUsed?: boolean };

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

async function ocrPdfBuffer(buffer: Buffer, totalPages: number): Promise<string> {
  const visionText = await extractPdfTextWithVision(buffer);
  if (visionText && sanitize(visionText).length >= 40) return sanitize(visionText);

  const { extractImages, getDocumentProxy } = await import("unpdf");
  const pdf = await getDocumentProxy(new Uint8Array(buffer));
  const pageCap = Math.min(Math.max(totalPages, 1), 3);
  const pngChunks: Buffer[] = [];
  for (let p = 1; p <= pageCap; p += 1) {
    try {
      const imgs = await extractImages(pdf, p, { format: "png" });
      for (const img of imgs) {
        if (img.width >= 180 && img.height >= 180 && img.data.byteLength > 0) {
          pngChunks.push(Buffer.from(img.data));
          if (pngChunks.length >= 4) break;
        }
      }
    } catch {
      /* continue to next page */
    }
    if (pngChunks.length >= 4) break;
  }
  if (pngChunks.length === 0) return "";

  const { createWorker } = await import("tesseract.js");
  const worker = await createWorker("eng", 1, {
    cachePath: path.join(os.tmpdir(), "careerpilot-ocr"),
    logger: () => undefined,
  });
  try {
    const texts: string[] = [];
    for (const chunk of pngChunks) {
      const out = await worker.recognize(chunk);
      if (out?.data?.text) texts.push(out.data.text);
    }
    return sanitize(texts.join("\n\n"));
  } finally {
    await worker.terminate().catch(() => undefined);
  }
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
    let text = "";
    let totalPages = 1;
    try {
      const pdf = await getDocumentProxy(new Uint8Array(buffer));
      const result = await extractText(pdf, { mergePages: true });
      text = Array.isArray(result.text) ? result.text.join("\n") : (result.text ?? "");
      totalPages = result.totalPages ?? 1;
    } catch {
      throw new ResumeParseError("This PDF could not be read. It may be corrupted or password-protected.");
    }
    const clean = sanitize(text);
    if (clean.length >= 40) {
      return { text: clean, kind: "pdf", pages: totalPages, ocrUsed: false };
    }
    try {
      const ocrClean = await ocrPdfBuffer(buffer, totalPages);
      if (ocrClean.length >= 40) {
        return { text: ocrClean, kind: "pdf", pages: totalPages, ocrUsed: true };
      }
    } catch {
      /* fall through to clean actionable error below */
    }
    throw new ResumeParseError(
      "No readable text could be extracted, and automatic OCR could not recover text from this PDF. Please export a text-based PDF or paste your resume text.",
    );
  }

  // DOCX is a ZIP container
  if (buffer.subarray(0, 2).toString("latin1") !== "PK") throw new ResumeParseError("The file does not look like a valid DOCX document.");
  const mammoth = await import("mammoth");
  let value = "";
  try {
    ({ value } = await mammoth.extractRawText({ buffer }));
  } catch {
    throw new ResumeParseError("This DOCX file appears corrupted or encrypted and could not be read.");
  }
  const clean = sanitize(value ?? "");
  if (clean.length < 40) throw new ResumeParseError("No readable text could be extracted from this document.");
  return { text: clean, kind: "docx" };
}

import { Document, HeadingLevel, Packer, Paragraph, TextRun } from "docx";

/** Neutralizes spreadsheet formula injection (=, +, -, @, tab, CR) and quotes per RFC 4180. */
export function toSafeCsvCell(value: unknown): string {
  const raw = value === null || value === undefined ? "" : String(value);
  const needsPrefix = /^[=+\-@\t\r]/.test(raw);
  const safe = needsPrefix ? `'${raw}` : raw;
  return `"${safe.replace(/"/g, '""')}"`;
}

export type ApplicationCsvRow = {
  title: string;
  company: string;
  opportunityType: string;
  status: string;
  matchScore: number | null;
  location: string | null;
  sourceName: string;
  deadline: string | null;
  appliedAt: string | null;
  updatedAt: string;
  externalUrl: string;
  notes: string | null;
};

export function buildApplicationsCsv(rows: ApplicationCsvRow[]): string {
  const header = ["Title", "Company", "Type", "Status", "Match %", "Location", "Source", "Deadline", "Applied At", "Updated At", "URL", "Notes"];
  const lines = [header.map(toSafeCsvCell).join(",")];
  for (const r of rows) {
    lines.push(
      [
        r.title,
        r.company,
        r.opportunityType,
        r.status,
        r.matchScore != null ? Math.round(r.matchScore) : "",
        r.location ?? "",
        r.sourceName,
        r.deadline ?? "",
        r.appliedAt ?? "",
        r.updatedAt,
        r.externalUrl,
        r.notes ?? "",
      ]
        .map(toSafeCsvCell)
        .join(","),
    );
  }
  return `\uFEFF${lines.join("\r\n")}`;
}

export type CoverLetterDocInput = {
  title: string;
  company: string;
  coverLetter: string;
  emailSubject?: string;
  emailBody?: string;
  resumeSuggestions?: string[];
};

export function buildCoverLetterDocument(input: CoverLetterDocInput): Document {
  const children: Paragraph[] = [
    new Paragraph({ text: `Application Pack — ${input.title}`, heading: HeadingLevel.HEADING_1 }),
    new Paragraph({
      children: [new TextRun({ text: input.company || "Company not stated", bold: true })],
      spacing: { after: 200 },
    }),
    new Paragraph({ text: "Cover Letter", heading: HeadingLevel.HEADING_2 }),
    ...input.coverLetter.split(/\r?\n\r?\n/).map(
      (block) =>
        new Paragraph({
          text: block.trim(),
          spacing: { after: 160 },
        }),
    ),
  ];

  if (input.emailSubject || input.emailBody) {
    children.push(new Paragraph({ text: "Application Email Draft", heading: HeadingLevel.HEADING_2, spacing: { before: 240 } }));
    if (input.emailSubject) {
      children.push(
        new Paragraph({
          children: [new TextRun({ text: "Subject: ", bold: true }), new TextRun(input.emailSubject)],
          spacing: { after: 120 },
        }),
      );
    }
    if (input.emailBody) {
      for (const block of input.emailBody.split(/\r?\n\r?\n/)) {
        children.push(new Paragraph({ text: block.trim(), spacing: { after: 140 } }));
      }
    }
  }

  if (input.resumeSuggestions?.length) {
    children.push(new Paragraph({ text: "Tailoring Checklist", heading: HeadingLevel.HEADING_2, spacing: { before: 240 } }));
    for (const s of input.resumeSuggestions) {
      children.push(new Paragraph({ text: s, bullet: { level: 0 } }));
    }
  }

  return new Document({ sections: [{ children }] });
}

export type ResumeDocInput = {
  fullName?: string | null;
  filename: string;
  score: number;
  atsScore: number;
  contact: { email: string | null; phone: string | null; github: string | null; linkedin: string | null; leetcode: string | null; portfolio: string | null };
  skills: { technical: string[]; soft: string[] };
  education: { degree: string | null; branch: string | null; college: string | null; graduationYear: number | null; cgpa: number | null };
  experience: { role: string; company: string; period: string | null }[];
  projects: { title: string; description: string; technologies: string[] }[];
  certifications: { name: string; issuer: string | null }[];
  achievements: string[];
};

export function buildResumeDocument(input: ResumeDocInput): Document {
  const contactLine = [input.contact.email, input.contact.phone, input.contact.github, input.contact.linkedin, input.contact.leetcode, input.contact.portfolio].filter(Boolean).join(" | ");
  const eduLine = [input.education.degree, input.education.branch, input.education.college, input.education.graduationYear, input.education.cgpa ? `CGPA ${input.education.cgpa}` : null]
    .filter(Boolean)
    .join(" · ");

  const children: Paragraph[] = [
    new Paragraph({ text: input.fullName?.trim() || "Candidate Resume Summary", heading: HeadingLevel.HEADING_1 }),
    ...(contactLine ? [new Paragraph({ text: contactLine, spacing: { after: 200 } })] : []),
    new Paragraph({ text: "Technical Skills", heading: HeadingLevel.HEADING_2 }),
    new Paragraph({ text: input.skills.technical.join(", ") || "None listed", spacing: { after: 160 } }),
  ];

  if (input.skills.soft.length > 0) {
    children.push(new Paragraph({ text: "Soft Skills", heading: HeadingLevel.HEADING_2 }));
    children.push(new Paragraph({ text: input.skills.soft.join(", "), spacing: { after: 160 } }));
  }

  if (eduLine) {
    children.push(new Paragraph({ text: "Education", heading: HeadingLevel.HEADING_2 }));
    children.push(new Paragraph({ text: eduLine, spacing: { after: 160 } }));
  }

  if (input.experience.length > 0) {
    children.push(new Paragraph({ text: "Experience", heading: HeadingLevel.HEADING_2 }));
    for (const x of input.experience) {
      children.push(new Paragraph({ text: `${x.role}${x.company ? ` — ${x.company}` : ""}${x.period ? ` (${x.period})` : ""}`, bullet: { level: 0 } }));
    }
  }

  if (input.projects.length > 0) {
    children.push(new Paragraph({ text: "Projects", heading: HeadingLevel.HEADING_2, spacing: { before: 160 } }));
    for (const p of input.projects) {
      const stack = p.technologies.length ? ` [${p.technologies.join(", ")}]` : "";
      children.push(
        new Paragraph({
          children: [new TextRun({ text: p.title, bold: true }), new TextRun(`${stack}${p.description ? `: ${p.description}` : ""}`)],
          bullet: { level: 0 },
        }),
      );
    }
  }

  if (input.certifications.length > 0) {
    children.push(new Paragraph({ text: "Certifications", heading: HeadingLevel.HEADING_2, spacing: { before: 160 } }));
    for (const c of input.certifications) {
      children.push(new Paragraph({ text: `${c.name}${c.issuer ? ` — ${c.issuer}` : ""}`, bullet: { level: 0 } }));
    }
  }

  if (input.achievements.length > 0) {
    children.push(new Paragraph({ text: "Achievements", heading: HeadingLevel.HEADING_2, spacing: { before: 160 } }));
    for (const a of input.achievements) {
      children.push(new Paragraph({ text: a, bullet: { level: 0 } }));
    }
  }

  return new Document({ sections: [{ children }] });
}

export async function coverLetterDocxBlob(input: CoverLetterDocInput): Promise<Blob> {
  return Packer.toBlob(buildCoverLetterDocument(input));
}

export async function coverLetterDocxBuffer(input: CoverLetterDocInput): Promise<Buffer> {
  return Packer.toBuffer(buildCoverLetterDocument(input));
}

export async function resumeDocxBlob(input: ResumeDocInput): Promise<Blob> {
  return Packer.toBlob(buildResumeDocument(input));
}

export async function resumeDocxBuffer(input: ResumeDocInput): Promise<Buffer> {
  return Packer.toBuffer(buildResumeDocument(input));
}

export function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

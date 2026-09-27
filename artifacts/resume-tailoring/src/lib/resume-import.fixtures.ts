import {
  normalizeGeneratedContent,
  serializeRichDocument,
} from "./rich-document";

type FixtureFile = {
  name: string;
  data: string;
};

const documentNamespace =
  'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function writeUint16(view: DataView, offset: number, value: number): void {
  view.setUint16(offset, value, true);
}

function writeUint32(view: DataView, offset: number, value: number): void {
  view.setUint32(offset, value >>> 0, true);
}

function createStoredZip(files: FixtureFile[]): Uint8Array {
  const encoder = new TextEncoder();
  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let localOffset = 0;

  for (const file of files) {
    const name = encoder.encode(file.name);
    const data = encoder.encode(file.data);
    const checksum = crc32(data);

    const localHeader = new Uint8Array(30);
    const localView = new DataView(localHeader.buffer);
    writeUint32(localView, 0, 0x04034b50);
    writeUint16(localView, 4, 20);
    writeUint16(localView, 6, 0x800);
    writeUint32(localView, 14, checksum);
    writeUint32(localView, 18, data.length);
    writeUint32(localView, 22, data.length);
    writeUint16(localView, 26, name.length);
    localParts.push(localHeader, name, data);

    const centralHeader = new Uint8Array(46);
    const centralView = new DataView(centralHeader.buffer);
    writeUint32(centralView, 0, 0x02014b50);
    writeUint16(centralView, 4, 20);
    writeUint16(centralView, 6, 20);
    writeUint16(centralView, 8, 0x800);
    writeUint32(centralView, 16, checksum);
    writeUint32(centralView, 20, data.length);
    writeUint32(centralView, 24, data.length);
    writeUint16(centralView, 28, name.length);
    writeUint32(centralView, 42, localOffset);
    centralParts.push(centralHeader, name);
    localOffset += localHeader.length + name.length + data.length;
  }

  const localLength = localParts.reduce((sum, part) => sum + part.length, 0);
  const centralLength = centralParts.reduce((sum, part) => sum + part.length, 0);
  const end = new Uint8Array(22);
  const endView = new DataView(end.buffer);
  writeUint32(endView, 0, 0x06054b50);
  writeUint16(endView, 8, files.length);
  writeUint16(endView, 10, files.length);
  writeUint32(endView, 12, centralLength);
  writeUint32(endView, 16, localLength);

  return new Uint8Array([
    ...localParts.flatMap((part) => [...part]),
    ...centralParts.flatMap((part) => [...part]),
    ...end,
  ]);
}

export function docxFixture(
  paragraphs: string,
  styles?: string,
): Uint8Array {
  const files: FixtureFile[] = [
    {
      name: "word/document.xml",
      data: `<?xml version="1.0"?><w:document ${documentNamespace}><w:body>${paragraphs}<w:sectPr/></w:body></w:document>`,
    },
  ];
  if (styles !== undefined) {
    files.push({
      name: "word/styles.xml",
      data: `<?xml version="1.0"?><w:styles ${documentNamespace}>${styles}</w:styles>`,
    });
  }
  return createStoredZip(files);
}

export function textPdfFixture(text: string, linkHref?: string): Uint8Array {
  const annotation = linkHref ? " /Annots [6 0 R]" : "";
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R${annotation} >>`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    `<< /Length ${text.length + 31} >>\nstream\nBT /F1 12 Tf 72 720 Td (${text}) Tj ET\nendstream`,
    ...(linkHref
      ? [
          `<< /Type /Annot /Subtype /Link /Rect [72 717 220 735] /A << /S /URI /URI (${linkHref}) >> >>`,
        ]
      : []),
  ];
  let pdf = "%PDF-1.4\n";
  const offsets = [0];
  for (let index = 0; index < objects.length; index += 1) {
    offsets.push(pdf.length);
    pdf += `${index + 1} 0 obj\n${objects[index]}\nendobj\n`;
  }
  const xrefOffset = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets.slice(1)) {
    pdf += `${String(offset).padStart(10, "0")} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${
    objects.length + 1
  } /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF`;
  return new TextEncoder().encode(pdf);
}

export type TextPdfFragment = {
  text: string;
  x: number;
  y: number;
};

export type TextPdfLink = {
  href: string;
  rect: [number, number, number, number];
  quadPoints?: number[];
};

function escapePdfString(value: string): string {
  return value.replace(/([\\()])/g, "\\$1");
}

export function fragmentedTextPdfFixture(
  fragments: TextPdfFragment[],
  links: TextPdfLink[],
): Uint8Array {
  const stream = [
    "BT",
    "/F1 12 Tf",
    ...fragments.map(
      ({ text, x, y }) =>
        `1 0 0 1 ${x} ${y} Tm (${escapePdfString(text)}) Tj`,
    ),
    "ET",
  ].join("\n");
  const annotationStart = 6;
  const annotationRefs = links.map(
    (_, index) => `${annotationStart + index} 0 R`,
  );
  const pageAnnotations = annotationRefs.length
    ? ` /Annots [${annotationRefs.join(" ")}]`
    : "";
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R${pageAnnotations} >>`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    `<< /Length ${new TextEncoder().encode(stream).length} >>\nstream\n${stream}\nendstream`,
    ...links.map(
      ({ href, rect, quadPoints }) =>
        `<< /Type /Annot /Subtype /Link /Rect [${rect.join(" ")}]${
          quadPoints ? ` /QuadPoints [${quadPoints.join(" ")}]` : ""
        } /A << /S /URI /URI (${escapePdfString(href)}) >> >>`,
    ),
  ];
  let pdf = "%PDF-1.4\n";
  const offsets = [0];
  for (let index = 0; index < objects.length; index += 1) {
    offsets.push(pdf.length);
    pdf += `${index + 1} 0 obj\n${objects[index]}\nendobj\n`;
  }
  const xrefOffset = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets.slice(1)) {
    pdf += `${String(offset).padStart(10, "0")} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${
    objects.length + 1
  } /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF`;
  return new TextEncoder().encode(pdf);
}

export type TextPdfPage = {
  fragments: TextPdfFragment[];
  links: TextPdfLink[];
};

export function multiPageFragmentedTextPdfFixture(
  pages: TextPdfPage[],
): Uint8Array {
  const encoder = new TextEncoder();
  const streams = pages.map(({ fragments }) => {
    return [
      "BT",
      "/F1 12 Tf",
      ...fragments.map(
        ({ text, x, y }) =>
          `1 0 0 1 ${x} ${y} Tm (${escapePdfString(text)}) Tj`,
      ),
      "ET",
    ].join("\n");
  });
  const pageObjectStart = 4;
  const annotationObjectStart = pageObjectStart + pages.length * 2;
  const pageRefs = pages.map(
    (_, index) => `${pageObjectStart + index * 2} 0 R`,
  );
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    `<< /Type /Pages /Kids [${pageRefs.join(" ")}] /Count ${pages.length} >>`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    ...pages.flatMap((page, index) => {
      const annotationRefs = page.links.map(
        (_, linkIndex) =>
          `${annotationObjectStart + pages
            .slice(0, index)
            .reduce((count, previous) => count + previous.links.length, 0) + linkIndex} 0 R`,
      );
      const annotations = annotationRefs.length
        ? ` /Annots [${annotationRefs.join(" ")}]`
        : "";
      return [
        `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${pageObjectStart + index * 2 + 1} 0 R${annotations} >>`,
        `<< /Length ${encoder.encode(streams[index]).length} >>\nstream\n${streams[index]}\nendstream`,
      ];
    }),
    ...pages.flatMap((page) =>
      page.links.map(
        ({ href, rect, quadPoints }) =>
          `<< /Type /Annot /Subtype /Link /Rect [${rect.join(" ")}]${
            quadPoints ? ` /QuadPoints [${quadPoints.join(" ")}]` : ""
          } /A << /S /URI /URI (${escapePdfString(href)}) >> >>`,
      ),
    ),
  ];
  let pdf = "%PDF-1.4\n";
  const offsets = [0];
  for (let index = 0; index < objects.length; index += 1) {
    offsets.push(pdf.length);
    pdf += `${index + 1} 0 obj\n${objects[index]}\nendobj\n`;
  }
  const xrefOffset = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets.slice(1)) {
    pdf += `${String(offset).padStart(10, "0")} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${
    objects.length + 1
  } /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF`;
  return encoder.encode(pdf);
}

export const styledHeadingParagraphs = [
  '<w:p><w:pPr><w:pStyle w:val="ResumeSection"/></w:pPr><w:r><w:t>Experience</w:t></w:r></w:p>',
  '<w:p><w:pPr><w:pStyle w:val="ResumeSubsection"/></w:pPr><w:r><w:t>Selected work</w:t></w:r></w:p>',
].join("");

export const unknownStyleParagraphs =
  '<w:p><w:pPr><w:pStyle w:val="MissingStyle"/></w:pPr><w:r><w:t>Plain paragraph</w:t></w:r></w:p>';

export const inheritedHeadingStyles = [
  '<w:style w:type="paragraph" w:styleId="ResumeSection"><w:basedOn w:val="Heading2"/></w:style>',
  '<w:style w:type="paragraph" w:styleId="ResumeSubsection"><w:basedOn w:val="ResumeSection"/></w:style>',
].join("");

export const nonParagraphStyleParagraphs = [
  '<w:p><w:pPr><w:pStyle w:val="ResumeCharacter"/></w:pPr><w:r><w:t>Character style</w:t></w:r></w:p>',
  '<w:p><w:pPr><w:pStyle w:val="ResumeTable"/></w:pPr><w:r><w:t>Table style</w:t></w:r></w:p>',
  '<w:p><w:pPr><w:pStyle w:val="ResumeNumbering"/></w:pPr><w:r><w:t>Numbering style</w:t></w:r></w:p>',
].join("");

export const nonParagraphStyles = [
  '<w:style w:type="character" w:styleId="ResumeCharacter"><w:basedOn w:val="Heading2"/></w:style>',
  '<w:style w:type="table" w:styleId="ResumeTable"><w:basedOn w:val="Heading2"/></w:style>',
  '<w:style w:type="numbering" w:styleId="ResumeNumbering"><w:basedOn w:val="Heading2"/></w:style>',
].join("");

export const flattenedGeneratedResume = [
  "Jordan Candidate | Austin, Texas | jordan@example.com",
  "",
  "Professional Summary Results-driven engineer with a focus on reliable systems.",
  "",
  "Technical Skills",
  "",
  "Programming Languages: TypeScript, Python",
  "",
  "Professional ExperienceAcme – Austin, Texas (Hybrid)Senior Engineer | January 2024 – Present",
  "",
  "Built resilient services for a high-volume platform.",
  "",
  "ProjectsPortfolio App | March 2023 – December 2023",
  "",
  "Shipped an accessible product experience.",
  "",
  "EducationState UniversityM.S. in Computer Science | Graduated: May 2023",
  "",
  "Certifications",
  "",
  "Cloud Developer Certificate – 2024",
].join("\n");

export const flattenedGeneratedResumeContent = normalizeGeneratedContent(
  flattenedGeneratedResume,
  { type: "resume" },
);

export const longFlattenedGeneratedResume = [
  "Jordan Candidate | Austin, Texas | jordan@example.com",
  "",
  "Professional Summary Results-driven engineer with a focus on reliable systems and measurable customer outcomes.",
  "",
  "Technical Skills",
  "",
  "Programming Languages: TypeScript, Python, SQL",
  "Frameworks: React, Node.js, Express",
  "Infrastructure: AWS, Docker, Kubernetes",
  "",
  "Professional ExperienceAcme – Austin, Texas (Hybrid)Senior Engineer | January 2024 – Present",
  "",
  "Built resilient services for a high-volume platform.",
  "Reduced processing time by 42% through targeted caching.",
  "Mentored four engineers through their first production launches.",
  "Improved observability with actionable service-level dashboards.",
  "",
  "Globex – Denver, Colorado (Remote)Staff Engineer | March 2021 – December 2023",
  "",
  "Led the migration from a monolith to independently deployable services.",
  "Established contract tests that prevented breaking API changes.",
  "Coordinated incident response across three engineering teams.",
  "Delivered a zero-downtime database migration for customer records.",
  "",
  "Northwind – Chicago, Illinois (Hybrid)Software Engineer | June 2018 – February 2021",
  "",
  "Launched a self-service analytics workspace used by 12,000 customers.",
  "Replaced manual release steps with a documented deployment pipeline.",
  "Partnered with support to remove the most common onboarding failures.",
  "Presented reliability improvements at the annual engineering summit.",
  "",
  "ProjectsPortfolio App | March 2023 – December 2023",
  "",
  "Shipped an accessible product experience for independent creators.",
  "Added offline support so users could continue drafting without a connection.",
  "Published a reusable component library for future product teams.",
  "",
  "Open Source Toolkit | January 2022 – August 2022",
  "",
  "Maintained a validation toolkit adopted by 30 community projects.",
  "Reviewed contributions and documented the release process.",
  "",
  "EducationState UniversityM.S. in Computer Science | Graduated: May 2023",
  "",
  "Westlake CollegeB.S. in Software Engineering | Graduated: May 2018",
  "",
  "Certifications",
  "",
  "Cloud Developer Certificate – 2024",
  "Kubernetes Administrator Certificate – 2023",
].join("\n");

const normalizedLongFlattenedGeneratedResumeContent = normalizeGeneratedContent(
  longFlattenedGeneratedResume,
  { type: "resume" },
);

export const longFlattenedGeneratedResumeContent = serializeRichDocument(
  normalizedLongFlattenedGeneratedResumeContent
    .replace(
      /^<!-- draftline-rich-document:v1 -->\s*<!-- draftline-rich-document:provenance=authored -->\s*/,
      "",
    )
    .replace(/(<\/(?:p|ul)>)(?=\s*<h2>)/g, "$1<p></p>"),
);

export const repeatedBlankParagraphContent = serializeRichDocument(
  "<p>Before the intentional gap</p><p></p><p></p><p>After the intentional gap</p>",
);

export const repeatedBlankPdfContent = serializeRichDocument(
  '<p>Before the intentional gap</p><p></p><p></p><p>After the intentional gap with <a href="https://example.com/gap">a link</a></p>',
);

export const exportedResumeBlankParagraphAtPdfPageBoundary =
  serializeRichDocument(
    [
      ...Array.from(
        { length: 45 },
        (_, index) =>
          `<p>Resume achievement ${index + 1}: delivered measurable outcomes for the team.</p>`,
      ),
      "<p></p>",
      '<p><a href="https://example.com/boundary">Boundary achievement</a></p>',
      '<p><a href="https://example.com/after-boundary">After the page boundary</a></p>',
    ].join(""),
  );

export const exportedCoverLetterBlankParagraphAtPdfPageBoundary =
  serializeRichDocument(
    [
      ...Array.from(
        { length: 45 },
        (_, index) =>
          `<p>Cover letter paragraph ${index + 1}: delivered impact through collaborative execution.</p>`,
      ),
      "<p></p>",
      '<p><a href="https://example.com/cover-letter-boundary">Boundary paragraph</a></p>',
      '<p><a href="https://example.com/cover-letter-after-boundary">After the page boundary</a></p>',
    ].join(""),
  );

export const exportedCoverLetterRepeatedBlankParagraphsAcrossPdfPageJoins =
  serializeRichDocument(
    Array.from({ length: 120 }, (_, index) => {
      const paragraph = `<p>Cover letter paragraph ${index + 1}: led teams through measurable product delivery with <a href="https://example.com/cover-letter-portfolio">portfolio.</a></p>`;
      const authoredGap =
        index === 34 || index === 74 ? "<p></p><p></p>" : "";
      return `${paragraph}${authoredGap}`;
    }).join(""),
  );

export const exportedCoverLetterWrappedParagraph = serializeRichDocument(
  [
    "<p>Dear Hiring Committee,</p>",
    "<p>In my current role, I lead cross-functional initiatives that turn complex customer needs into accessible, reliable <a href=\"https://example.com/products\">products</a> while mentoring teammates and improving delivery practices across the organization. Please consider my experience building thoughtful solutions with measurable results for the people who depend on them.</p>",
    "<p></p>",
    "<p>Thank you for your consideration. I would welcome the opportunity to discuss how my experience can support your team with <a href=\"https://example.com/portfolio\">my portfolio</a>.</p>",
    "<p></p>",
    "<p>Sincerely,</p>",
  ].join(""),
);

const pageSpanningCoverLetterParagraph = Array.from(
  { length: 70 },
  (_, index) =>
    `In project cycle ${index + 1}, I partnered with customers and teammates to turn complex requirements into accessible, reliable products while measuring outcomes and improving the delivery process.`,
).join(" ");

export const exportedCoverLetterParagraphAcrossPdfPageBreak =
  serializeRichDocument(
    [
      "<p></p>",
      `<p>In project cycle 1, I partnered with customers and teammates through a representative delivery effort that established the approach for the work ahead. ${pageSpanningCoverLetterParagraph}</p>`,
      "<p></p>",
      "<p>Thank you for your consideration and for reviewing my application.</p>",
    ].join(""),
  );

const shortFinalLineCoverLetterParagraph = [
  ...Array.from(
    { length: 46 },
    (_, index) =>
      `Cycle ${index + 1}: I built accessible products with customers and teammates and measured results.`,
  ),
  "At the page boundary, I kept this paragraph going.",
  "The same thought continues here.",
  "I kept building on that work, sharing concrete outcomes and responsibilities with the team.",
].join("<br>");

export const exportedCoverLetterShortFinalLineAcrossPdfPageBreak =
  serializeRichDocument(
    `<p>${shortFinalLineCoverLetterParagraph}</p><p></p><p>Thank you for your consideration.</p>`,
  );

const coverLetterPageBreakPrefix =
  "I partnered with teams to build accessible products and improve results for customers.";

export const exportedCoverLetterInlineLinkAcrossPdfPageBreak =
  serializeRichDocument(
    [
      "<p></p>",
      `<p>${Array.from(
        { length: 45 },
        (_, index) =>
          `In project cycle ${index + 1}, I supported customers and teammates with reliable product delivery.`,
      ).join("\n")}<br>${coverLetterPageBreakPrefix} <a href="https://example.com/cover-letter-portfolio">my portfolio</a><strong> continues with specific examples and measurable results that fit the organization goals.</strong></p>`,
      "<p></p>",
      "<p>Thank you for your consideration and for reviewing my application.</p>",
    ].join(""),
  );

const pageBreakLink = "https://example.com/page-break";

export const blankParagraphAtPdfPageBreak = multiPageFragmentedTextPdfFixture([
  {
    fragments: [
      { text: "Before the authored gap", x: 72, y: 720 },
      { text: "Page one context", x: 72, y: 706 },
      { text: "After the authored gap", x: 72, y: 678 },
    ],
    links: [
      { href: pageBreakLink, rect: [70, 717, 240, 735] },
      { href: pageBreakLink, rect: [70, 703, 220, 721] },
      { href: pageBreakLink, rect: [70, 675, 240, 693] },
    ],
  },
  {
    fragments: [{ text: "After the PDF page break", x: 72, y: 720 }],
    links: [{ href: pageBreakLink, rect: [70, 717, 260, 735] }],
  },
]);

export const blankParagraphsAcrossPdfPageJoins =
  multiPageFragmentedTextPdfFixture([
    {
      fragments: [
        { text: "Page one opening", x: 72, y: 720 },
        { text: "Page one before the join", x: 72, y: 706 },
        { text: "Page one closing", x: 72, y: 678 },
      ],
      links: [
        { href: pageBreakLink, rect: [70, 717, 220, 735] },
        { href: pageBreakLink, rect: [70, 703, 260, 721] },
        { href: pageBreakLink, rect: [70, 675, 220, 693] },
      ],
    },
    {
      fragments: [
        { text: "Page two opening", x: 72, y: 720 },
        { text: "Page two before the join", x: 72, y: 706 },
        { text: "Page two closing", x: 72, y: 678 },
      ],
      links: [
        { href: pageBreakLink, rect: [70, 717, 220, 735] },
        { href: pageBreakLink, rect: [70, 703, 260, 721] },
        { href: pageBreakLink, rect: [70, 675, 220, 693] },
      ],
    },
    {
      fragments: [{ text: "Page three closing", x: 72, y: 720 }],
      links: [{ href: pageBreakLink, rect: [70, 717, 230, 735] }],
    },
  ]);

export const repeatedBlankLinkFreePdf = fragmentedTextPdfFixture(
  [
    { text: "Tailored Resume", x: 54, y: 756 },
    { text: "Before the intentional gaps", x: 54, y: 720 },
    { text: "Between the intentional gaps", x: 54, y: 692 },
    { text: "After the intentional gaps", x: 54, y: 664 },
  ],
  [],
);

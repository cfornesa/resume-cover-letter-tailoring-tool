import assert from "node:assert/strict";
import test from "node:test";
import {
  importResumeFile,
  MAX_RESUME_FILE_BYTES,
  ResumeImportError,
  resumeImportSuccessMessage,
} from "./resume-import";
import { createExportFile } from "./export";
import {
  isImportedRichDocument,
  richDocumentToBlocks,
  normalizeGeneratedContent,
  richDocumentToEditorHtml,
  richDocumentToPlainText,
  serializeRichDocument,
} from "./rich-document";
import {
  docxFixture,
  blankParagraphAtPdfPageBreak,
  blankParagraphsAcrossPdfPageJoins,
  exportedCoverLetterBlankParagraphAtPdfPageBoundary,
  exportedCoverLetterInlineLinkAcrossPdfPageBreak,
  exportedCoverLetterParagraphAcrossPdfPageBreak,
  exportedCoverLetterRepeatedBlankParagraphsAcrossPdfPageJoins,
  exportedCoverLetterShortFinalLineAcrossPdfPageBreak,
  exportedCoverLetterWrappedParagraph,
  exportedResumeBlankParagraphAtPdfPageBoundary,
  fragmentedTextPdfFixture,
  inheritedHeadingStyles,
  flattenedGeneratedResumeContent,
  longFlattenedGeneratedResumeContent,
  nonParagraphStyleParagraphs,
  nonParagraphStyles,
  repeatedBlankLinkFreePdf,
  repeatedBlankPdfContent,
  repeatedBlankParagraphContent,
  styledHeadingParagraphs,
  unknownStyleParagraphs,
} from "./resume-import.fixtures";

function file(name: string, contents: Uint8Array, type = "") {
  return {
    name,
    type,
    size: contents.byteLength,
    arrayBuffer: async () => contents.buffer,
  };
}

function textPdf(
  text: string,
  annotationMode?: "safe" | "unsafe" | "unsupported" | "ambiguous",
): Uint8Array {
  const annotationObjects =
    annotationMode === "safe"
      ? [
          "<< /Type /Annot /Subtype /Link /Rect [72 717 220 735] /A << /S /URI /URI (https://example.com/portfolio) >> >>",
        ]
      : annotationMode === "unsafe"
        ? [
            "<< /Type /Annot /Subtype /Link /Rect [72 717 220 735] /A << /S /URI /URI (javascript:alert(1)) >> >>",
          ]
        : annotationMode === "unsupported"
          ? [
              "<< /Type /Annot /Subtype /Link /Rect [72 717 220 735] /A << /S /GoTo /D [1 0 R /Fit] >> >>",
            ]
          : annotationMode === "ambiguous"
            ? [
                "<< /Type /Annot /Subtype /Link /Rect [72 717 220 735] /A << /S /URI /URI (https://example.com/one) >> >>",
                "<< /Type /Annot /Subtype /Link /Rect [72 717 220 735] /A << /S /URI /URI (https://example.com/two) >> >>",
              ]
            : [];
  const annotationRefs = annotationObjects.map(
    (_, index) => `${6 + index} 0 R`,
  );
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R${
      annotationRefs.length ? ` /Annots [${annotationRefs.join(" ")}]` : ""
    } >>`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    `<< /Length ${text.length + 31} >>\nstream\nBT /F1 12 Tf 72 720 Td (${text}) Tj ET\nendstream`,
    ...annotationObjects,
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

function emptyDocx(): Uint8Array {
  const name = new TextEncoder().encode("word/document.xml");
  const data = new TextEncoder().encode(
    '<?xml version="1.0"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:sectPr/></w:body></w:document>',
  );
  let crc = 0xffffffff;
  for (const byte of data) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
  }
  crc = (crc ^ 0xffffffff) >>> 0;
  const local = new Uint8Array(30 + name.length + data.length);
  const localView = new DataView(local.buffer);
  localView.setUint32(0, 0x04034b50, true);
  localView.setUint16(4, 20, true);
  localView.setUint16(26, name.length, true);
  localView.setUint32(14, crc, true);
  localView.setUint32(18, data.length, true);
  localView.setUint32(22, data.length, true);
  local.set(name, 30);
  local.set(data, 30 + name.length);

  const central = new Uint8Array(46 + name.length);
  const centralView = new DataView(central.buffer);
  centralView.setUint32(0, 0x02014b50, true);
  centralView.setUint16(4, 20, true);
  centralView.setUint16(6, 20, true);
  centralView.setUint16(28, name.length, true);
  centralView.setUint32(16, crc, true);
  centralView.setUint32(20, data.length, true);
  centralView.setUint32(24, data.length, true);
  central.set(name, 46);

  const end = new Uint8Array(22);
  const endView = new DataView(end.buffer);
  endView.setUint32(0, 0x06054b50, true);
  endView.setUint16(8, 1, true);
  endView.setUint16(10, 1, true);
  endView.setUint32(12, central.length, true);
  endView.setUint32(16, local.length, true);
  return new Uint8Array([...local, ...central, ...end]);
}

const unusualRichLinkSource = serializeRichDocument(
  '<p><a href="https://example.com/path&lt;angle&gt;">Angle target</a> <a href="https://example.com/path\\segment">Backslash target</a> <a href="https://example.com/path with spaces">Whitespace target</a></p>',
);

const authoredHardBreakSource = serializeRichDocument(
  '<p><strong>First line</strong><br><em>Second line</em><br><br><a href="https://example.com/third">Third line</a></p><p>Next paragraph</p>',
);

const legacyLineOrientedSource = "First line\nSecond line\n\nNext paragraph";

const generatedMarkdownSource = normalizeGeneratedContent(
  [
    "## Selected impact",
    "",
    "**Built** *reliable* systems with a [portfolio](https://example.com/portfolio).",
    "",
    "- Improved delivery",
    "  - Reduced cycle time",
    "- Automated **quality** checks",
    "",
    "1. Led launch",
    "   1. Coordinated release",
    "2. Mentored team",
  ].join("\n"),
);

const multiPageGeneratedMarkdownSource = normalizeGeneratedContent(
  [
    "## Multi-page impact",
    "",
    "**Built** *reliable* systems with a [portfolio](https://example.com/portfolio) and visible punctuation: (alpha), 100%, and end.",
    "",
    ...Array.from({ length: 50 }, (_, index) => [
      `Milestone ${index + 1}: **built** systems; see [details](https://example.com/m${index + 1}) (v${index + 1}).`,
      "",
    ]).flat(),
    "",
    "## Closing impact",
    "",
    "Published a case study safely: done.",
    "",
    "[case study](https://example.com/case-study)",
  ].join("\n"),
);

const mixedGeneratedMarkdownSource = normalizeGeneratedContent(
  [
    "- Primary **bullet**",
    "  1. Nested *number*",
    "     - Deep [bullet](https://example.com/deep-bullet)",
    "",
    "1. Primary *number*",
    "   - Nested **bullet**",
    "     1. Deep [number](https://example.com/deep-number)",
  ].join("\n"),
);

const unusualRichLinks = [
  {
    label: "Angle target",
    href: "https://example.com/path<angle>",
    serializedHref: "https://example.com/path&lt;angle&gt;",
  },
  {
    label: "Backslash target",
    href: "https://example.com/path\\segment",
    serializedHref: "https://example.com/path\\segment",
  },
  {
    label: "Whitespace target",
    href: "https://example.com/path with spaces",
    serializedHref: "https://example.com/path with spaces",
  },
] as const;

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

async function importExportedResume(
  format: "pdf" | "docx",
  source = unusualRichLinkSource,
): Promise<Awaited<ReturnType<typeof importResumeFile>>> {
  const exported = createExportFile("resume", format, source);
  return importResumeFile({
    name: exported.filename,
    type: exported.mimeType,
    size: exported.blob.size,
    arrayBuffer: () => exported.blob.arrayBuffer(),
  });
}

test("imports and normalizes UTF-8 plain text without sending file bytes elsewhere", async () => {
  const imported = await importResumeFile(
    file(
      "resume.txt",
      new TextEncoder().encode("  Alex Candidate\r\n\r\n\r\nEngineer  "),
      "text/plain",
    ),
  );

  assert.deepEqual(imported, {
    rawText: "Alex Candidate\n\nEngineer",
    source: "upload",
    format: "text",
  });
});

test("describes which imported formats retain editable content", () => {
  assert.equal(
    resumeImportSuccessMessage("pdf"),
    "PDF text imported and saved locally. Formatting and clickable links are not retained; choose DOCX to keep editable links.",
  );
  assert.equal(
    resumeImportSuccessMessage("pdf", { hasEditableLinks: true }),
    "PDF text imported and saved locally. Formatting is not retained; approved clickable links are retained when their visible labels can be mapped safely.",
  );
  assert.equal(
    resumeImportSuccessMessage("docx"),
    "Formatted DOCX imported and saved locally.",
  );
  assert.equal(
    resumeImportSuccessMessage("html"),
    "Formatted HTML imported and saved locally.",
  );
});

test("rejects cancellation, unsupported files, invalid UTF-8, empty files, and oversized files", async () => {
  await assert.rejects(
    () => importResumeFile(undefined),
    (error: unknown) =>
      error instanceof ResumeImportError && error.code === "cancelled",
  );
  await assert.rejects(
    () => importResumeFile(file("resume.docx", new Uint8Array([1, 2, 3]))),
    /could not be read reliably/,
  );
  await assert.rejects(
    () =>
      importResumeFile(
        file("resume.txt", new Uint8Array([0xc3, 0x28]), "text/plain"),
      ),
    /valid UTF-8/,
  );
  await assert.rejects(
    () => importResumeFile(file("resume.txt", new Uint8Array(), "text/plain")),
    /empty/,
  );
  await assert.rejects(
    () =>
      importResumeFile({
        ...file("resume.txt", new Uint8Array(), "text/plain"),
        size: MAX_RESUME_FILE_BYTES + 1,
      }),
    /too large/,
  );
});


test("rejects malformed and scanned PDFs with actionable messages", async () => {
  await assert.rejects(
    () => importResumeFile(file("resume.pdf", new TextEncoder().encode("no pdf"))),
    /not a readable PDF/,
  );
  await assert.rejects(
    () => importResumeFile(file("resume.pdf", textPdf(""), "application/pdf")),
    /Scanned PDFs are not supported/,
  );
});

test("extracts editable text from a text-based PDF", async () => {
  const imported = await importResumeFile(
    file("resume.pdf", textPdf("Alex Candidate"), "application/pdf"),
  );

  assert.equal(imported.rawText, "Alex Candidate");
  assert.equal(imported.source, "upload");
  assert.equal(imported.format, "pdf");
});

test("preserves safe PDF link annotations in the editable rich document", async () => {
  const imported = await importResumeFile(
    file("linked-resume.pdf", textPdf("Portfolio", "safe"), "application/pdf"),
  );

  assert.equal(imported.rawText, "Portfolio (https://example.com/portfolio)");
  assert.match(
    imported.richText ?? "",
    /<a href="https:\/\/example\.com\/portfolio">Portfolio<\/a>/,
  );
});

test("preserves one PDF link across wrapped text placements without linking nearby text", async () => {
  const href = "https://example.com/portfolio";
  const imported = await importResumeFile(
    file(
      "wrapped-link.pdf",
      fragmentedTextPdfFixture(
        [
          { text: "See", x: 72, y: 720 },
          { text: "our", x: 100, y: 720 },
          { text: "portfolio", x: 72, y: 700 },
          { text: "page", x: 125, y: 700 },
          { text: "nearby", x: 180, y: 700 },
        ],
        [
          {
            href,
            rect: [70, 697, 190, 735],
            quadPoints: [
              70, 735, 130, 735, 70, 717, 130, 717,
              70, 715, 145, 715, 70, 697, 145, 697,
            ],
          },
        ],
      ),
      "application/pdf",
    ),
  );

  assert.match(
    imported.richText ?? "",
    new RegExp(`<a href="${escapeRegExp(href)}">See our</a>`),
  );
  assert.match(
    imported.richText ?? "",
    new RegExp(
      `<a href="${escapeRegExp(href)}">portfolio</a> <a href="${escapeRegExp(
        href,
      )}">page</a>`,
    ),
  );
  assert.doesNotMatch(
    imported.richText ?? "",
    new RegExp(`<a href="${escapeRegExp(href)}">nearby</a>`),
  );
});

test("leaves text under overlapping PDF link annotations unlinked", async () => {
  const imported = await importResumeFile(
    file(
      "overlapping-links.pdf",
      fragmentedTextPdfFixture(
        [
          { text: "Safe", x: 72, y: 720 },
          { text: "Ambiguous", x: 110, y: 720 },
          { text: "nearby", x: 190, y: 720 },
        ],
        [
          {
            href: "https://example.com/safe",
            rect: [70, 717, 100, 735],
          },
          {
            href: "https://example.com/one",
            rect: [108, 717, 180, 735],
          },
          {
            href: "https://example.com/two",
            rect: [108, 717, 180, 735],
          },
        ],
      ),
      "application/pdf",
    ),
  );

  assert.match(
    imported.richText ?? "",
    /<a href="https:\/\/example\.com\/safe">Safe<\/a>/,
  );
  assert.doesNotMatch(imported.richText ?? "", /<a [^>]*>Ambiguous<\/a>/);
  assert.doesNotMatch(imported.richText ?? "", /<a [^>]*>nearby<\/a>/);
});

test("imports supported HTML with safe rich content and visible text", async () => {
  const imported = await importResumeFile(
    file(
      "resume.html",
      new TextEncoder().encode(
        '<h1>Alex Candidate</h1><p><strong>Engineer</strong> · <a href="https://example.com">portfolio</a></p><script>alert(1)</script>',
      ),
      "text/html",
    ),
  );

  assert.equal(imported.format, "html");
  assert.equal(isImportedRichDocument(imported.richText ?? ""), true);
  assert.equal(
    imported.rawText,
    "Alex Candidate\nEngineer · portfolio (https://example.com)",
  );
  assert.match(imported.richText ?? "", /draftline-rich-document:v1/);
  assert.doesNotMatch(imported.richText ?? "", /script|alert/);
});

test("preserves imported HTML blank paragraphs through PDF and DOCX downloads", async () => {
  const html = new TextEncoder().encode(
    '<p>Before the imported gap</p><p><br></p><p><br></p><p>After the imported gap with <a href="https://example.com/after">a link</a></p>',
  );
  const imported = await importResumeFile(
    file("resume.html", html, "text/html"),
  );

  assert.equal(imported.format, "html");
  for (const format of ["pdf", "docx"] as const) {
    const exported = createExportFile(
      "resume",
      format,
      imported.richText ?? imported.rawText,
    );
    const reimported = await importResumeFile({
      name: exported.filename,
      type: exported.mimeType,
      size: exported.blob.size,
      arrayBuffer: () => exported.blob.arrayBuffer(),
    });
    const paragraphText = richDocumentToBlocks(
      reimported.richText ?? "",
    )?.map((block) => block.text.map((run) => run.text).join(""));

    assert.equal(reimported.format, format);
    assert.deepEqual(paragraphText, [
      "Tailored Resume",
      "Before the imported gap",
      "",
      "",
      "After the imported gap with a link",
    ]);
  }
});

test("preserves mixed imported HTML blank paragraphs through PDF and DOCX downloads", async () => {
  const html = new TextEncoder().encode(
    '<h2>Experience</h2><p>Before the mixed gap</p><p> \t </p><p><br></p><p><a href="https://example.com/after">After the gap</a><br>Continued on a hard break</p><h3>Next section</h3>',
  );
  const imported = await importResumeFile(
    file("mixed-resume.html", html, "text/html"),
  );

  assert.equal(imported.format, "html");
  const normalizedRichText = serializeRichDocument(
    richDocumentToEditorHtml(imported.richText ?? "", {
      splitParagraphBreaks: true,
    }),
    { provenance: "imported" },
  );
  assert.deepEqual(
    richDocumentToBlocks(normalizedRichText)?.map((block) =>
      block.text.map((run) => run.text).join(""),
    ),
    [
    "Experience",
    "Before the mixed gap",
    "",
    "",
    "After the gap",
    "Continued on a hard break",
    "Next section",
    ],
  );

  for (const format of ["pdf", "docx"] as const) {
    const exported = createExportFile(
      "resume",
      format,
      imported.richText ?? imported.rawText,
    );
    const reimported = await importResumeFile({
      name: exported.filename,
      type: exported.mimeType,
      size: exported.blob.size,
      arrayBuffer: () => exported.blob.arrayBuffer(),
    });
    const paragraphText = richDocumentToBlocks(
      reimported.richText ?? "",
    )?.map((block) => block.text.map((run) => run.text).join(""));

    assert.equal(reimported.format, format);
    assert.deepEqual(paragraphText, [
      "Tailored Resume",
      "Experience",
      "Before the mixed gap",
      "",
      "",
      "After the gap",
      "Continued on a hard break",
      "Next section",
    ]);
    assert.equal(
      paragraphText?.filter((paragraph) => paragraph === "").length,
      2,
    );
  }
});

test("imports editable DOCX with supported formatting, lists, and safe links", async () => {
  const source = serializeRichDocument(
    '<h2>Experience</h2><p><strong>Built</strong> <em>reliable</em> products with <a href="https://example.com">measurable results</a>.</p><ul><li>Improved delivery</li></ul><ol><li>Reduced incidents</li></ol>',
  );
  const exported = createExportFile("resume", "docx", source);
  const imported = await importResumeFile({
    name: "resume.docx",
    type: exported.mimeType,
    size: exported.blob.size,
    arrayBuffer: () => exported.blob.arrayBuffer(),
  });

  assert.equal(imported.format, "docx");
  assert.equal(isImportedRichDocument(imported.richText ?? ""), true);
  assert.equal(
    imported.rawText,
    "Tailored Resume\nExperience\nBuilt reliable products with measurable results (https://example.com).\n- Improved delivery\n- Reduced incidents",
  );
  assert.match(imported.richText ?? "", /<h2>Experience<\/h2>/);
  assert.match(imported.richText ?? "", /<strong>Built<\/strong>/);
  assert.match(imported.richText ?? "", /<em>reliable<\/em>/);
  assert.match(imported.richText ?? "", /<a href="https:\/\/example.com">/);
  assert.match(imported.richText ?? "", /<ul><li>Improved delivery<\/li><\/ul>/);
  assert.match(imported.richText ?? "", /<ol><li>Reduced incidents<\/li><\/ol>/);
});

test("preserves generated Markdown formatting and list levels through PDF and DOCX round trips", async () => {
  const imported = await importExportedResume("docx", generatedMarkdownSource);

  assert.equal(imported.format, "docx");
  assert.equal(
    imported.rawText,
    [
      "Tailored Resume",
      "Selected impact",
      "Built reliable systems with a portfolio (https://example.com/portfolio).",
      "- Improved delivery",
      "- Reduced cycle time",
      "- Automated quality checks",
      "- Led launch",
      "- Coordinated release",
      "- Mentored team",
    ].join("\n"),
  );
  assert.match(
    imported.richText ?? "",
    /<h2>Selected impact<\/h2><p><strong>Built<\/strong> <em>reliable<\/em> systems with a <a href="https:\/\/example\.com\/portfolio">portfolio<\/a>\.<\/p>/,
  );
  assert.match(
    imported.richText ?? "",
    /<ul><li>Improved delivery<ul><li>Reduced cycle time<\/li><\/ul><\/li><li>Automated <strong>quality<\/strong> checks<\/li><\/ul>/,
  );
  assert.match(
    imported.richText ?? "",
    /<ol><li>Led launch<ol><li>Coordinated release<\/li><\/ol><\/li><li>Mentored team<\/li><\/ol>/,
  );
  assert.doesNotMatch(imported.richText ?? "", /(?:\*\*|\*reliable\*|\[[^\]]+\]\()/);

  const pdf = await importExportedResume("pdf", generatedMarkdownSource);
  assert.equal(pdf.format, "pdf");
  assert.equal(isImportedRichDocument(pdf.richText ?? ""), true);
  assert.match(
    pdf.richText ?? "",
    /<a href="https:\/\/example\.com\/portfolio">portfolio<\/a>/,
  );
  assert.match(pdf.rawText, /Selected impact/);
  assert.match(pdf.rawText, /Improved delivery/);
  assert.match(pdf.rawText, /Reduced cycle time/);
  assert.match(pdf.rawText, /Led launch/);
  assert.match(pdf.rawText, /Coordinated release/);
  assert.match(pdf.rawText, /Mentored team/);
  assert.doesNotMatch(pdf.richText ?? "", /(?:\*\*|\*reliable\*|\[[^\]]+\]\()/);
});

test("preserves flattened generated resume structure through PDF and DOCX round trips", async () => {
  for (const format of ["pdf", "docx"] as const) {
    const bullet = format === "pdf" ? "•" : "-";
    const expected = [
      "Tailored Resume",
      "Jordan Candidate | Austin, Texas | jordan@example.com",
      "Professional Summary",
      "Results-driven engineer with a focus on reliable systems.",
      "Technical Skills",
      `${bullet} Programming Languages: TypeScript, Python`,
      "Professional Experience",
      "Acme – Austin, Texas (Hybrid)",
      "Senior Engineer | January 2024 – Present",
      `${bullet} Built resilient services for a high-volume platform.`,
      "Projects",
      "Portfolio App | March 2023 – December 2023",
      `${bullet} Shipped an accessible product experience.`,
      "Education",
      "State University",
      "M.S. in Computer Science | Graduated: May 2023",
      "Certifications",
      `${bullet} Cloud Developer Certificate – 2024`,
    ];
    const imported = await importExportedResume(
      format,
      flattenedGeneratedResumeContent,
    );
    const visibleLines = imported.rawText.split(/\n+/).filter(Boolean);

    assert.equal(imported.format, format);
    assert.deepEqual(visibleLines, expected);
    assert.deepEqual(
      richDocumentToPlainText(imported.richText ?? imported.rawText)
        .split(/\n+/)
        .filter(Boolean),
      expected,
    );
  }
});

test("preserves long flattened generated resume order after PDF re-import", async () => {
  const imported = await importExportedResume(
    "pdf",
    longFlattenedGeneratedResumeContent,
  );
  const expected = [
    "Tailored Resume",
    "Jordan Candidate | Austin, Texas | jordan@example.com",
    "Professional Summary",
    "Results-driven engineer with a focus on reliable systems and measurable customer outcomes.",
    "Technical Skills",
    "• Programming Languages: TypeScript, Python, SQL",
    "• Frameworks: React, Node.js, Express",
    "• Infrastructure: AWS, Docker, Kubernetes",
    "Professional Experience",
    "Acme – Austin, Texas (Hybrid)",
    "Senior Engineer | January 2024 – Present",
    "• Built resilient services for a high-volume platform.",
    "• Reduced processing time by 42% through targeted caching.",
    "• Mentored four engineers through their first production launches.",
    "• Improved observability with actionable service-level dashboards.",
    "Globex – Denver, Colorado (Remote)",
    "Staff Engineer | March 2021 – December 2023",
    "• Led the migration from a monolith to independently deployable services.",
    "• Established contract tests that prevented breaking API changes.",
    "• Coordinated incident response across three engineering teams.",
    "• Delivered a zero-downtime database migration for customer records.",
    "Northwind – Chicago, Illinois (Hybrid)",
    "Software Engineer | June 2018 – February 2021",
    "• Launched a self-service analytics workspace used by 12,000 customers.",
    "• Replaced manual release steps with a documented deployment pipeline.",
    "• Partnered with support to remove the most common onboarding failures.",
    "• Presented reliability improvements at the annual engineering summit.",
    "Projects",
    "Portfolio App | March 2023 – December 2023",
    "• Shipped an accessible product experience for independent creators.",
    "• Added offline support so users could continue drafting without a connection.",
    "• Published a reusable component library for future product teams.",
    "Open Source Toolkit | January 2022 – August 2022",
    "• Maintained a validation toolkit adopted by 30 community projects.",
    "• Reviewed contributions and documented the release process.",
    "Education",
    "State University",
    "M.S. in Computer Science | Graduated: May 2023",
    "Westlake College",
    "B.S. in Software Engineering | Graduated: May 2018",
    "Certifications",
    "• Cloud Developer Certificate – 2024",
    "• Kubernetes Administrator Certificate – 2023",
  ];
  const importedLines = imported.rawText.split(/\n+/).filter(Boolean);
  const importedRichLines = richDocumentToPlainText(
    imported.richText ?? imported.rawText,
  )
    .split(/\n+/)
    .filter(Boolean);

  assert.equal(imported.format, "pdf");
  assert.ok(imported.rawText.includes("Northwind – Chicago, Illinois (Hybrid)"));
  assert.deepEqual(importedLines, expected);
  assert.deepEqual(importedRichLines, expected);
});

test("preserves long flattened generated resume order after DOCX re-import", async () => {
  const imported = await importExportedResume(
    "docx",
    longFlattenedGeneratedResumeContent,
  );
  const expected = [
    "Tailored Resume",
    "Jordan Candidate | Austin, Texas | jordan@example.com",
    "",
    "Professional Summary",
    "Results-driven engineer with a focus on reliable systems and measurable customer outcomes.",
    "",
    "Technical Skills",
    "- Programming Languages: TypeScript, Python, SQL",
    "- Frameworks: React, Node.js, Express",
    "- Infrastructure: AWS, Docker, Kubernetes",
    "",
    "Professional Experience",
    "Acme – Austin, Texas (Hybrid)",
    "Senior Engineer | January 2024 – Present",
    "- Built resilient services for a high-volume platform.",
    "- Reduced processing time by 42% through targeted caching.",
    "- Mentored four engineers through their first production launches.",
    "- Improved observability with actionable service-level dashboards.",
    "Globex – Denver, Colorado (Remote)",
    "Staff Engineer | March 2021 – December 2023",
    "- Led the migration from a monolith to independently deployable services.",
    "- Established contract tests that prevented breaking API changes.",
    "- Coordinated incident response across three engineering teams.",
    "- Delivered a zero-downtime database migration for customer records.",
    "Northwind – Chicago, Illinois (Hybrid)",
    "Software Engineer | June 2018 – February 2021",
    "- Launched a self-service analytics workspace used by 12,000 customers.",
    "- Replaced manual release steps with a documented deployment pipeline.",
    "- Partnered with support to remove the most common onboarding failures.",
    "- Presented reliability improvements at the annual engineering summit.",
    "",
    "Projects",
    "Portfolio App | March 2023 – December 2023",
    "- Shipped an accessible product experience for independent creators.",
    "- Added offline support so users could continue drafting without a connection.",
    "- Published a reusable component library for future product teams.",
    "Open Source Toolkit | January 2022 – August 2022",
    "- Maintained a validation toolkit adopted by 30 community projects.",
    "- Reviewed contributions and documented the release process.",
    "",
    "Education",
    "State University",
    "M.S. in Computer Science | Graduated: May 2023",
    "Westlake College",
    "B.S. in Software Engineering | Graduated: May 2018",
    "",
    "Certifications",
    "- Cloud Developer Certificate – 2024",
    "- Kubernetes Administrator Certificate – 2023",
  ];
  const importedLines = imported.rawText.split("\n");
  const importedRichLines = richDocumentToPlainText(
    imported.richText ?? imported.rawText,
  )
    .split("\n");

  assert.equal(imported.format, "docx");
  assert.deepEqual(importedLines, expected);
  assert.deepEqual(importedRichLines, expected);
  assert.notEqual(importedLines[1], "");
});

test("preserves long flattened generated resume content after a second DOCX save", async () => {
  const firstImport = await importExportedResume(
    "docx",
    longFlattenedGeneratedResumeContent,
  );
  const firstRichText = firstImport.richText ?? firstImport.rawText;
  const secondExport = createExportFile("resume", "docx", firstRichText);
  const secondImport = await importResumeFile({
    name: secondExport.filename,
    type: secondExport.mimeType,
    size: secondExport.blob.size,
    arrayBuffer: () => secondExport.blob.arrayBuffer(),
  });

  assert.equal(secondImport.format, "docx");
  assert.deepEqual(
    secondImport.rawText.split("\n"),
    firstImport.rawText.split("\n"),
  );
  assert.deepEqual(
    richDocumentToPlainText(secondImport.richText ?? secondImport.rawText)
      .split("\n"),
    richDocumentToPlainText(firstRichText).split("\n"),
  );
});

test("preserves consecutive intentional empty paragraphs after a DOCX round trip", async () => {
  const imported = await importExportedResume(
    "docx",
    repeatedBlankParagraphContent,
  );
  const paragraphText = richDocumentToBlocks(imported.richText ?? "")?.map(
    (block) => block.text.map((run) => run.text).join(""),
  );

  assert.equal(imported.format, "docx");
  assert.deepEqual(paragraphText?.slice(1), [
    "Before the intentional gap",
    "",
    "",
    "After the intentional gap",
  ]);
});

test("preserves consecutive intentional empty paragraphs after a PDF round trip", async () => {
  const imported = await importExportedResume(
    "pdf",
    repeatedBlankPdfContent,
  );
  const paragraphText = richDocumentToBlocks(imported.richText ?? "")?.map(
    (block) => block.text.map((run) => run.text).join(""),
  );

  assert.equal(imported.format, "pdf");
  assert.deepEqual(paragraphText?.slice(1), [
    "Before the intentional gap",
    "",
    "",
    "After the intentional gap with a link",
  ]);
  assert.equal(
    paragraphText?.slice(1).filter((text) => text === "").length,
    2,
  );
});

test("distinguishes an authored blank paragraph from a PDF page join", async () => {
  const imported = await importResumeFile(
    file(
      "blank-at-page-break.pdf",
      blankParagraphAtPdfPageBreak,
      "application/pdf",
    ),
  );
  const paragraphText = richDocumentToBlocks(imported.richText ?? "")?.map(
    (block) => block.text.map((run) => run.text).join(""),
  );

  assert.equal(imported.format, "pdf");
  assert.deepEqual(paragraphText, [
    "Before the authored gap",
    "Page one context",
    "",
    "After the authored gap",
    "",
    "After the PDF page break",
  ]);
  assert.equal(
    paragraphText?.filter((text) => text === "").length,
    2,
  );
  assert.equal(
    richDocumentToPlainText(imported.richText ?? "").split("\n").filter(
      (text) => text === "",
    ).length,
    2,
  );
});

test("preserves authored blank paragraphs across repeated PDF page joins", async () => {
  const imported = await importResumeFile(
    file(
      "blank-paragraphs-across-page-joins.pdf",
      blankParagraphsAcrossPdfPageJoins,
      "application/pdf",
    ),
  );
  const blocks = richDocumentToBlocks(imported.richText ?? "");
  const paragraphText = blocks?.map((block) =>
    block.text.map((run) => run.text).join(""),
  );
  const expectedBlocks = [
    "Page one opening",
    "Page one before the join",
    "",
    "Page one closing",
    "",
    "Page two opening",
    "Page two before the join",
    "",
    "Page two closing",
    "",
    "Page three closing",
  ];

  assert.equal(imported.format, "pdf");
  assert.deepEqual(
    blocks?.map((block) => ({
      kind: block.kind,
      text: block.text.map((run) => run.text).join(""),
    })),
    expectedBlocks.map((text) => ({ kind: "paragraph", text })),
  );
  assert.equal(paragraphText?.filter((text) => text === "").length, 4);
  assert.deepEqual(
    richDocumentToPlainText(imported.richText ?? "").split("\n"),
    expectedBlocks.map((text) =>
      text ? `${text} (https://example.com/page-break)` : text,
    ),
  );
  assert.equal(
    richDocumentToPlainText(imported.richText ?? "")
      .split("\n")
      .filter((text) => text === "").length,
    4,
  );
});

test("preserves an authored blank paragraph at a generated PDF page boundary", async () => {
  const imported = await importExportedResume(
    "pdf",
    exportedResumeBlankParagraphAtPdfPageBoundary,
  );
  const paragraphText = richDocumentToBlocks(imported.richText ?? "")?.map(
    (block) => block.text.map((run) => run.text).join(""),
  );
  const expectedBlocks = [
    "Tailored Resume",
    ...Array.from(
      { length: 45 },
      (_, index) =>
        `Resume achievement ${index + 1}: delivered measurable outcomes for the team.`,
    ),
    "",
    "Boundary achievement",
    "",
    "After the page boundary",
  ];
  const expectedPlainText = expectedBlocks.map((text) => {
    if (text === "Boundary achievement") {
      return "Boundary achievement (https://example.com/boundary)";
    }
    if (text === "After the page boundary") {
      return "After the page boundary (https://example.com/after-boundary)";
    }
    return text;
  });

  assert.equal(imported.format, "pdf");
  assert.deepEqual(paragraphText, expectedBlocks);
  assert.equal(
    paragraphText?.filter((text) => text === "").length,
    2,
  );
  assert.deepEqual(
    richDocumentToPlainText(imported.richText ?? "").split("\n"),
    expectedPlainText,
  );
});

test("preserves a cover letter blank paragraph at a generated PDF page boundary", async () => {
  const exported = createExportFile(
    "coverLetter",
    "pdf",
    exportedCoverLetterBlankParagraphAtPdfPageBoundary,
  );
  const imported = await importResumeFile({
    name: exported.filename,
    type: exported.mimeType,
    size: exported.blob.size,
    arrayBuffer: () => exported.blob.arrayBuffer(),
  });
  const paragraphText = richDocumentToBlocks(imported.richText ?? "")?.map(
    (block) => block.text.map((run) => run.text).join(""),
  );
  const expectedBlocks = [
    "Cover Letter",
    ...Array.from(
      { length: 45 },
      (_, index) =>
        `Cover letter paragraph ${index + 1}: delivered impact through collaborative execution.`,
    ),
    "",
    "Boundary paragraph",
    "",
    "After the page boundary",
  ];
  const expectedPlainText = expectedBlocks.map((text) => {
    if (text === "Boundary paragraph") {
      return "Boundary paragraph (https://example.com/cover-letter-boundary)";
    }
    if (text === "After the page boundary") {
      return "After the page boundary (https://example.com/cover-letter-after-boundary)";
    }
    return text;
  });

  assert.equal(imported.format, "pdf");
  assert.deepEqual(paragraphText, expectedBlocks);
  assert.equal(
    paragraphText?.filter((text) => text === "").length,
    2,
  );
  assert.deepEqual(
    richDocumentToPlainText(imported.richText ?? "").split("\n"),
    expectedPlainText,
  );
  assert.equal(
    richDocumentToPlainText(imported.richText ?? "")
      .split("\n")
      .filter((text) => text === "").length,
    2,
  );
});

test("preserves repeated cover letter blank paragraphs across generated PDF page joins", async () => {
  const exported = createExportFile(
    "coverLetter",
    "pdf",
    exportedCoverLetterRepeatedBlankParagraphsAcrossPdfPageJoins,
  );
  const imported = await importResumeFile({
    name: exported.filename,
    type: exported.mimeType,
    size: exported.blob.size,
    arrayBuffer: () => exported.blob.arrayBuffer(),
  });
  const paragraphText = richDocumentToBlocks(imported.richText ?? "")?.map(
    (block) => block.text.map((run) => run.text).join(""),
  );
  const paragraphContent = Array.from(
    { length: 120 },
    (_, index) =>
      `Cover letter paragraph ${index + 1}: led teams through measurable product delivery with portfolio.`,
  );
  const expectedBlocks = [
    "Cover Letter",
    ...paragraphContent.flatMap((text, index) =>
      index === 34 || index === 74
        ? [text, "", ""]
        : index === 44 || index === 92
          ? [text, ""]
          : [text],
    ),
  ];

  assert.equal(imported.format, "pdf");
  assert.deepEqual(paragraphText, expectedBlocks);
  assert.equal(
    paragraphText?.filter((text) => text === "").length,
    6,
  );
  assert.equal(
    paragraphText?.filter((text) => text === "").length - 2,
    4,
  );
});

test("keeps wrapped cover letter prose in one rich paragraph after PDF import", async () => {
  const exported = createExportFile(
    "coverLetter",
    "pdf",
    exportedCoverLetterWrappedParagraph,
  );
  const imported = await importResumeFile({
    name: exported.filename,
    type: exported.mimeType,
    size: exported.blob.size,
    arrayBuffer: () => exported.blob.arrayBuffer(),
  });
  const paragraphText = richDocumentToBlocks(imported.richText ?? "")?.map(
    (block) => block.text.map((run) => run.text).join(""),
  );
  const wrappedParagraph =
    "In my current role, I lead cross-functional initiatives that turn complex customer needs into accessible, reliable products while mentoring teammates and improving delivery practices across the organization. Please consider my experience building thoughtful solutions with measurable results for the people who depend on them.";

  assert.ok(wrappedParagraph.length > 94);
  assert.equal(imported.format, "pdf");
  assert.deepEqual(paragraphText, [
    "Cover Letter",
    "Dear Hiring Committee,",
    wrappedParagraph,
    "",
    "Thank you for your consideration. I would welcome the opportunity to discuss how my experience can support your team with my portfolio .",
    "",
    "Sincerely,",
  ]);
  assert.equal(paragraphText?.filter((text) => text === wrappedParagraph).length, 1);
  const importedBlocks = richDocumentToBlocks(imported.richText ?? "");
  const wrappedBlock = importedBlocks?.find(
    (block) => block.text.map((run) => run.text).join("") === wrappedParagraph,
  );
  assert.deepEqual(
    wrappedBlock?.text.filter((run) => run.href),
    [{ text: "products", href: "https://example.com/products" }],
  );
  assert.equal(paragraphText?.filter((text) => text === "").length, 2);
  assert.equal(
    richDocumentToPlainText(imported.richText ?? "").split("\n").filter(
      (text) => text === "",
    ).length,
    2,
  );
});

test("preserves a cover letter paragraph across a generated PDF page break", async () => {
  const exported = createExportFile(
    "coverLetter",
    "pdf",
    exportedCoverLetterParagraphAcrossPdfPageBreak,
  );
  const imported = await importResumeFile({
    name: exported.filename,
    type: exported.mimeType,
    size: exported.blob.size,
    arrayBuffer: () => exported.blob.arrayBuffer(),
  });
  const paragraphText = richDocumentToBlocks(imported.richText ?? "")?.map(
    (block) => block.text.map((run) => run.text).join(""),
  );
  const expectedProse = [
    "In project cycle 1, I partnered with customers and teammates through a representative delivery effort that established the approach for the work ahead.",
    ...Array.from(
      { length: 70 },
      (_, index) =>
        `In project cycle ${index + 1}, I partnered with customers and teammates to turn complex requirements into accessible, reliable products while measuring outcomes and improving the delivery process.`,
    ),
  ].join(" ");

  assert.equal(imported.format, "pdf");
  assert.deepEqual(paragraphText, [
    "Cover Letter",
    "",
    expectedProse,
    "",
    "Thank you for your consideration and for reviewing my application.",
  ]);
  assert.equal(paragraphText?.filter((text) => text === expectedProse).length, 1);
  assert.equal(paragraphText?.filter((text) => text === "").length, 2);
});

test("preserves a short final wrapped line across a cover letter PDF page break", async () => {
  const exported = createExportFile(
    "coverLetter",
    "pdf",
    exportedCoverLetterShortFinalLineAcrossPdfPageBreak,
  );
  const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const pdf = await getDocument({
    data: new Uint8Array(await exported.blob.arrayBuffer()),
    isEvalSupported: false,
    useSystemFonts: false,
  }).promise;
  try {
    assert.equal(pdf.numPages, 2);
    const firstPage = await pdf.getPage(1);
    const firstPageText = (await firstPage.getTextContent()).items.filter(
      (item): item is typeof item & { str: string; transform: number[] } =>
        "str" in item && typeof item.str === "string",
    );
    const finalLineY = Math.min(
      ...firstPageText.map((item) => item.transform[5]),
    );
    const finalPageOneLine = firstPageText
      .filter((item) => Math.abs(item.transform[5] - finalLineY) < 2)
      .map((item) => item.str)
      .join("");
    assert.equal(
      finalPageOneLine,
      "At the page boundary, I kept this paragraph going.",
    );

    const secondPage = await pdf.getPage(2);
    const secondPageText = (await secondPage.getTextContent()).items.filter(
      (item): item is typeof item & { str: string; transform: number[] } =>
        "str" in item && typeof item.str === "string",
    );
    const firstPageTwoY = Math.max(
      ...secondPageText.map((item) => item.transform[5]),
    );
    const firstPageTwoLine = secondPageText
      .filter((item) => Math.abs(item.transform[5] - firstPageTwoY) < 2)
      .map((item) => item.str)
      .join("");
    assert.equal(firstPageTwoLine, "The same thought continues here.");
  } finally {
    await pdf.destroy();
  }

  const imported = await importResumeFile({
    name: exported.filename,
    type: exported.mimeType,
    size: exported.blob.size,
    arrayBuffer: () => exported.blob.arrayBuffer(),
  });
  const paragraphText = richDocumentToBlocks(imported.richText ?? "")?.map(
    (block) => block.text.map((run) => run.text).join(""),
  );
  const expectedParagraph = richDocumentToBlocks(
    exportedCoverLetterShortFinalLineAcrossPdfPageBreak,
  )?.[0]?.text.map((run) => run.text).join("");
  const normalizeWhitespace = (text: string) =>
    text.replace(/\s+/g, " ").trim();

  assert.equal(imported.format, "pdf");
  assert.deepEqual(
    paragraphText?.map(normalizeWhitespace),
    [
      "Cover Letter",
      normalizeWhitespace(expectedParagraph ?? ""),
      "",
      "Thank you for your consideration.",
    ],
  );
  assert.equal(paragraphText?.filter((text) => text === "").length, 1);
});

test("preserves an inline link and authored blank paragraphs in a page-spanning cover letter paragraph", async () => {
  const exported = createExportFile(
    "coverLetter",
    "pdf",
    exportedCoverLetterInlineLinkAcrossPdfPageBreak,
  );
  const imported = await importResumeFile({
    name: exported.filename,
    type: exported.mimeType,
    size: exported.blob.size,
    arrayBuffer: () => exported.blob.arrayBuffer(),
  });
  const blocks = richDocumentToBlocks(imported.richText ?? "");
  const blockText = (block: NonNullable<typeof blocks>[number]) =>
    block.text.map((run) => run.text).join("");
  const targetBlockIndex =
    blocks?.findIndex((block) =>
      blockText(block).includes("In project cycle 1"),
    ) ?? -1;
  const targetBlock =
    targetBlockIndex >= 0 ? blocks?.[targetBlockIndex] : undefined;
  const expectedSourceParagraph = richDocumentToBlocks(
    exportedCoverLetterInlineLinkAcrossPdfPageBreak,
  )?.find((block) => blockText(block).includes("In project cycle 1"));
  const normalizeWhitespace = (text: string) => text.replace(/\s+/g, " ").trim();
  const linkRuns = targetBlock?.text.filter((run) => run.href) ?? [];

  assert.equal(imported.format, "pdf");
  assert.ok(targetBlock, "the wrapped source paragraph should be imported");
  assert.equal(
    blocks?.filter((block) => blockText(block).includes("In project cycle 1"))
      .length,
    1,
  );
  assert.equal(
    normalizeWhitespace(blockText(targetBlock!)),
    normalizeWhitespace(blockText(expectedSourceParagraph!)),
  );
  assert.equal(
    linkRuns.map((run) => run.text).join(" "),
    "my portfolio",
  );
  assert.ok(
    linkRuns.every(
      (run) => run.href === "https://example.com/cover-letter-portfolio",
    ),
  );
  assert.equal(blockText(blocks![targetBlockIndex - 1]), "");
  assert.equal(blockText(blocks![targetBlockIndex + 1]), "");
});

test("preserves repeated blank lines in link-free PDF imports", async () => {
  const imported = await importResumeFile(
    file(
      "repeated-blank-lines.pdf",
      repeatedBlankLinkFreePdf,
      "application/pdf",
    ),
  );

  assert.equal(imported.format, "pdf");
  assert.equal(imported.richText, undefined);
  assert.deepEqual(imported.rawText.split("\n").slice(1), [
    "Before the intentional gaps",
    "",
    "Between the intentional gaps",
    "",
    "After the intentional gaps",
  ]);
});

test("preserves consecutive empty paragraphs after saving and reloading an imported DOCX", async () => {
  const imported = await importExportedResume(
    "docx",
    repeatedBlankParagraphContent,
  );
  const savedRichText = serializeRichDocument(
    richDocumentToEditorHtml(imported.richText ?? imported.rawText, {
      splitParagraphBreaks: true,
    }),
  );
  const reloadedExport = createExportFile("resume", "docx", savedRichText);
  const reloaded = await importResumeFile({
    name: reloadedExport.filename,
    type: reloadedExport.mimeType,
    size: reloadedExport.blob.size,
    arrayBuffer: () => reloadedExport.blob.arrayBuffer(),
  });
  const paragraphText = richDocumentToBlocks(reloaded.richText ?? "")?.map(
    (block) => block.text.map((run) => run.text).join(""),
  );

  assert.deepEqual(paragraphText, [
    "Tailored Resume",
    "Before the intentional gap",
    "",
    "",
    "After the intentional gap",
  ]);
  assert.deepEqual(
    richDocumentToPlainText(reloaded.richText ?? "").split("\n"),
    [
      "Tailored Resume",
      "Before the intentional gap",
      "",
      "",
      "After the intentional gap",
    ],
  );
});

test("preserves generated line boundaries across a multi-page PDF round trip", async () => {
  const exported = createExportFile(
    "resume",
    "pdf",
    multiPageGeneratedMarkdownSource,
  );
  const pdf = await importResumeFile({
    name: exported.filename,
    type: exported.mimeType,
    size: exported.blob.size,
    arrayBuffer: () => exported.blob.arrayBuffer(),
  });

  assert.equal(pdf.format, "pdf");
  assert.equal(isImportedRichDocument(pdf.richText ?? ""), true);
  assert.match(
    pdf.rawText,
    /Multi-page impact\nBuilt reliable systems with a portfolio \(https:\/\/example\.com\/portfolio\) and visible punctuation: \(alpha\), 100%, and end\./,
  );
  assert.match(
    pdf.rawText,
    /Milestone 1: built systems; see details \(https:\/\/example\.com\/m1\) \(v1\)\./,
  );
  assert.match(
    pdf.rawText,
    /Milestone 50: built systems; see details \(https:\/\/example\.com\/m50\) \(v50\)\./,
  );
  assert.match(
    pdf.rawText,
    /Closing impact\nPublished a case study safely: done\.\ncase study \(https:\/\/example\.com\/case-study\)/,
  );
  assert.match(
    pdf.richText ?? "",
    /<a href="https:\/\/example\.com\/portfolio">portfolio<\/a>/,
  );
  assert.match(
    pdf.richText ?? "",
    /<a href="https:\/\/example\.com\/case-study">case study<\/a>/,
  );
  assert.ok((pdf.rawText.match(/\n\n/g) ?? []).length >= 1);
  assert.doesNotMatch(
    pdf.richText ?? "",
    /(?:\*\*|\*reliable\*|\[[^\]]+\]\([^)]*\))/,
  );
});

test("preserves mixed generated list types, levels, and formatting through a DOCX round trip", async () => {
  const imported = await importExportedResume("docx", mixedGeneratedMarkdownSource);

  assert.equal(imported.format, "docx");
  assert.equal(
    imported.rawText,
    [
      "Tailored Resume",
      "- Primary bullet",
      "- Nested number",
      "- Deep bullet (https://example.com/deep-bullet)",
      "- Primary number",
      "- Nested bullet",
      "- Deep number (https://example.com/deep-number)",
    ].join("\n"),
  );
  assert.match(
    imported.richText ?? "",
    /<ul><li>Primary <strong>bullet<\/strong><ol><li>Nested <em>number<\/em><ul><li>Deep <a href="https:\/\/example\.com\/deep-bullet">bullet<\/a><\/li><\/ul><\/li><\/ol><\/li><\/ul>/,
  );
  assert.match(
    imported.richText ?? "",
    /<ol><li>Primary <em>number<\/em><ul><li>Nested <strong>bullet<\/strong><ol><li>Deep <a href="https:\/\/example\.com\/deep-number">number<\/a><\/li><\/ol><\/li><\/ul><\/li><\/ol>/,
  );
  assert.doesNotMatch(
    imported.richText ?? "",
    /(?:\*\*|\*[^*]+\*|\[[^\]]+\]\([^)]*\))/,
  );
});

test("preserves unusual approved link destinations through a DOCX round trip", async () => {
  const imported = await importExportedResume("docx");

  assert.equal(imported.format, "docx");
  assert.match(imported.richText ?? "", /<p>Tailored Resume<\/p>/);
  for (const link of unusualRichLinks) {
    assert.match(
      imported.richText ?? "",
      new RegExp(
        `<a href="${escapeRegExp(link.serializedHref)}">${link.label}<\\/a>`,
      ),
    );
    assert.match(
      imported.rawText,
      new RegExp(`${link.label} \\(${escapeRegExp(link.href)}\\)`),
    );
  }
});

test("preserves unusual approved link destinations through a PDF round trip", async () => {
  const imported = await importExportedResume("pdf");

  assert.equal(imported.format, "pdf");
  assert.equal(isImportedRichDocument(imported.richText ?? ""), true);
  assert.equal(
    imported.rawText,
    "Tailored Resume\nAngle target (https://example.com/path<angle>) Backslash target (https://example.com/path\\segment) Whitespace target (https://example.com/path with spaces)",
  );
  for (const link of unusualRichLinks) {
    assert.match(
      imported.richText ?? "",
      new RegExp(
        `<a href="${escapeRegExp(link.serializedHref)}">${link.label}<\\/a>`,
      ),
    );
    assert.match(
      imported.rawText,
      new RegExp(`${link.label} \\(${escapeRegExp(link.href)}\\)`),
    );
  }
});

test("preserves authored rich hard breaks through PDF and DOCX round trips", async () => {
  const expected = [
    "Tailored Resume",
    "First line",
    "Second line",
    "",
    "Third line (https://example.com/third)",
    "Next paragraph",
  ].join("\n");

  for (const format of ["pdf", "docx"] as const) {
    const imported = await importExportedResume(format, authoredHardBreakSource);

    assert.equal(imported.rawText, expected);
    assert.equal(
      richDocumentToPlainText(imported.richText ?? imported.rawText),
      expected,
    );
    if (format === "docx") {
      assert.match(
        imported.richText ?? "",
        /<p><strong>First line<\/strong><br><em>Second line<\/em><br><br><a href="https:\/\/example\.com\/third">Third line<\/a><\/p>/,
      );
    } else {
      assert.match(
        imported.richText ?? "",
        /<p>Second line<\/p><p><\/p><p><a href="https:\/\/example\.com\/third">Third line<\/a><\/p>/,
      );
    }
  }
});

test("keeps legacy line-oriented content unchanged through PDF and DOCX round trips", async () => {
  const expected = ["Tailored Resume", legacyLineOrientedSource].join("\n");

  for (const format of ["pdf", "docx"] as const) {
    const imported = await importExportedResume(format, legacyLineOrientedSource);

    assert.equal(imported.rawText, expected);
    assert.equal(
      richDocumentToPlainText(imported.richText ?? imported.rawText),
      expected,
    );
  }
});

test("omits unsafe or ambiguous PDF links while retaining visible text", async () => {
  const unsafe = await importResumeFile(
    file(
      "unsafe-link.pdf",
      textPdf("Unsafe destination", "unsafe"),
      "application/pdf",
    ),
  );
  assert.equal(unsafe.rawText, "Unsafe destination");
  assert.equal(unsafe.richText, undefined);

  const unsupported = await importResumeFile(
    file(
      "unsupported-link.pdf",
      textPdf("Unsupported destination", "unsupported"),
      "application/pdf",
    ),
  );
  assert.equal(unsupported.rawText, "Unsupported destination");
  assert.equal(unsupported.richText, undefined);

  const ambiguous = await importResumeFile(
    file(
      "ambiguous-links.pdf",
      textPdf("Ambiguous destination", "ambiguous"),
      "application/pdf",
    ),
  );
  assert.equal(ambiguous.rawText, "Ambiguous destination");
  assert.equal(ambiguous.richText, undefined);
});

test("preserves custom paragraph styles that inherit from Word headings", async () => {
  const imported = await importResumeFile(
    file(
      "custom-headings.docx",
      docxFixture(styledHeadingParagraphs, inheritedHeadingStyles),
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    ),
  );

  assert.equal(imported.rawText, "Experience\nSelected work");
  assert.match(
    imported.richText ?? "",
    /<h2>Experience<\/h2><h2>Selected work<\/h2>/,
  );
});

test("keeps paragraphs with undefined Word styles as normal paragraphs", async () => {
  const imported = await importResumeFile(
    file(
      "unknown-style.docx",
      docxFixture(
        unknownStyleParagraphs,
        '<w:style w:type="paragraph" w:styleId="Normal"/>',
      ),
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    ),
  );

  assert.equal(imported.rawText, "Plain paragraph");
  assert.match(imported.richText ?? "", /<p>Plain paragraph<\/p>/);
  assert.doesNotMatch(imported.richText ?? "", /<h[1-6]>/);
});

test("keeps undefined Word style fallbacks plain through a DOCX round trip", async () => {
  const imported = await importResumeFile(
    file(
      "unknown-style.docx",
      docxFixture(
        unknownStyleParagraphs,
        '<w:style w:type="paragraph" w:styleId="Normal"/>',
      ),
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    ),
  );
  const exported = createExportFile(
    "resume",
    "docx",
    imported.richText ?? imported.rawText,
  );
  const roundTripped = await importResumeFile({
    name: exported.filename,
    type: exported.mimeType,
    size: exported.blob.size,
    arrayBuffer: () => exported.blob.arrayBuffer(),
  });

  assert.equal(roundTripped.rawText, "Tailored Resume\nPlain paragraph");
  assert.match(
    roundTripped.richText ?? "",
    /<p>Tailored Resume<\/p><p>Plain paragraph<\/p>/,
  );
  assert.doesNotMatch(roundTripped.richText ?? "", /<h[1-6]>/);
});

test("rejects paragraphs that reference non-paragraph Word styles", async () => {
  await assert.rejects(
    () =>
      importResumeFile(
        file(
          "non-paragraph-styles.docx",
          docxFixture(nonParagraphStyleParagraphs, nonParagraphStyles),
          "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        ),
      ),
    (error: unknown) =>
      error instanceof ResumeImportError &&
      error.code === "unreadable" &&
      /DOCX could not be read reliably/.test(error.message),
  );
});

test("ignores unrelated non-paragraph Word styles for normal paragraphs", async () => {
  const imported = await importResumeFile(
    file(
      "unrelated-non-paragraph-styles.docx",
      docxFixture(
        '<w:p><w:r><w:t>Plain paragraph</w:t></w:r></w:p>',
        nonParagraphStyles,
      ),
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    ),
  );

  assert.equal(imported.rawText, "Plain paragraph");
  assert.match(imported.richText ?? "", /<p>Plain paragraph<\/p>/);
});

test("rejects malformed or cyclic paragraph style inheritance", async () => {
  const malformedStyles =
    '<w:style w:type="paragraph" w:styleId="ResumeSection"><w:basedOn/></w:style>';
  await assert.rejects(
    () =>
      importResumeFile(
        file(
          "malformed-styles.docx",
          docxFixture(styledHeadingParagraphs, malformedStyles),
          "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        ),
      ),
    (error: unknown) =>
      error instanceof ResumeImportError &&
      error.code === "unreadable" &&
      /DOCX could not be read reliably/.test(error.message),
  );

  const cyclicStyles = [
    '<w:style w:type="paragraph" w:styleId="ResumeSection"><w:basedOn w:val="ResumeSubsection"/></w:style>',
    '<w:style w:type="paragraph" w:styleId="ResumeSubsection"><w:basedOn w:val="ResumeSection"/></w:style>',
  ].join("");
  await assert.rejects(
    () =>
      importResumeFile(
        file(
          "cyclic-styles.docx",
          docxFixture(styledHeadingParagraphs, cyclicStyles),
          "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        ),
      ),
    (error: unknown) =>
      error instanceof ResumeImportError &&
      error.code === "unreadable" &&
      /DOCX could not be read reliably/.test(error.message),
  );
});

test("rejects malformed and empty DOCX files with a clear limitation", async () => {
  await assert.rejects(
    () => importResumeFile(file("resume.docx", new Uint8Array([0x50, 0x4b]))),
    (error: unknown) =>
      error instanceof ResumeImportError &&
      error.code === "unreadable" &&
      /DOCX could not be read reliably/.test(error.message),
  );

  await assert.rejects(
    () =>
      importResumeFile(
        file(
          "empty.docx",
          emptyDocx(),
          "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        ),
      ),
    /DOCX has no readable editable text/,
  );
});
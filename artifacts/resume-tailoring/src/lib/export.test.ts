import assert from 'node:assert/strict';
import test from 'node:test';
import MarkdownIt from 'markdown-it';
import {
  createExportFile,
  downloadBlob,
  isExportCancelled,
  markdownFilename,
  sanitizeFilename,
  serializeMarkdown,
} from './export';
import {
  normalizeGeneratedContent,
  serializeRichDocument,
} from './rich-document';
import {
  exportedCoverLetterBlankParagraphAtPdfPageBoundary,
  exportedResumeBlankParagraphAtPdfPageBoundary,
  flattenedGeneratedResumeContent,
  longFlattenedGeneratedResumeContent,
  repeatedBlankPdfContent,
  repeatedBlankParagraphContent,
} from './resume-import.fixtures';

const nestedListContent = serializeRichDocument(
  '<ul><li>Primary bullet<ul><li>Nested bullet</li></ul></li></ul><ol><li>Primary number<ol><li>Nested number</li></ol></li></ol>',
);
const formattedNestedListContent = serializeRichDocument(
  '<ul><li>Primary <strong>bullet</strong><ul><li><a href="https://example.com/nested">Nested link</a> with <em>emphasis</em><br><strong>continued</strong></li></ul></li></ul><ol><li>Primary <em>number</em><ol><li><strong>Nested number</strong> with <a href="https://example.com/step">step link</a></li></ol></li></ol>',
);
const mixedNestedListContent = serializeRichDocument(
  '<ul><li>Primary bullet<ol><li>Nested number<ul><li>Deep bullet</li></ul></li></ol></li></ul><ol><li>Primary number<ul><li>Nested bullet<ol><li>Deep number</li></ol></li></ul></li></ol>',
);
const separateOrderedListContent = serializeRichDocument(
  '<ol><li>First list, first item</li><li>First list, second item</li></ol><p>Separate section</p><ol><li>Second list, first item</li><li>Second list, second item</li></ol>',
);
const customOrderedListContent = serializeRichDocument(
  '<ol start="4"><li>Fourth step</li><li>Fifth step</li></ol>',
);
const customNestedAndSeparateOrderedListContent = serializeRichDocument(
  '<ol start="4"><li>Fourth step<ol start="8"><li>Eighth nested step</li><li>Ninth nested step</li></ol></li><li>Fifth step</li></ol><p>Separate section</p><ol start="12"><li>Twelfth step</li><li>Thirteenth step</li></ol>',
);
const unusualLinkContent = serializeRichDocument(
  '<p><a href="https://example.com/path&lt;angle&gt;">Angle target</a> <a href="https://example.com/path\\segment">Backslash target</a> <a href="https://example.com/path with spaces">Whitespace target</a></p>',
);
const repeatedLinkContent = serializeRichDocument(
  '<p><a href="https://example.com/repeated">First</a><a href="https://example.com/repeated">Adjacent</a> <a href="https://example.com/repeated">Repeated</a></p>',
);
const richHardBreakContent = serializeRichDocument(
  '<p><strong>First line</strong><br><em>Second line</em><br><br><a href="https://example.com/third">Third line</a></p><p>Next paragraph</p>',
);
const importedHtmlBlankParagraphContent = serializeRichDocument(
  '<p>Before the imported gap</p><p><br></p><p><br></p><p>After the imported gap with <a href="https://example.com/after">a link</a></p>',
  { provenance: 'imported' },
);
const importedHtmlMixedBlankParagraphContent = serializeRichDocument(
  '<h2>Experience</h2><p>Before the mixed gap</p><p> \t </p><p><br></p><p>After the gap<br>Continued on a hard break</p><h3>Next section</h3>',
  { provenance: 'imported' },
);
const generatedMarkdownContent = normalizeGeneratedContent(
  [
    '## Selected impact',
    '',
    '**Built** *reliable* systems with a [portfolio](https://example.com/portfolio).',
    '',
    '- Improved delivery',
    '  - Reduced cycle time',
    '- Automated **quality** checks',
    '',
    '1. Led launch',
    '   1. Coordinated release',
    '2. Mentored team',
  ].join('\n'),
);

const multiPageGeneratedMarkdownContent = normalizeGeneratedContent(
  [
    '## Multi-page impact',
    '',
    '**Built** *reliable* systems with a [portfolio](https://example.com/portfolio) and visible punctuation: (alpha), 100%, and end.',
    '',
    ...Array.from({ length: 50 }, (_, index) => [
      `Milestone ${index + 1}: **built** systems; see [details](https://example.com/m${index + 1}) (v${index + 1}).`,
      '',
    ]).flat(),
    '',
    '## Closing impact',
    '',
    'Published a case study safely: done.',
    '',
    '[case study](https://example.com/case-study)',
  ].join('\n'),
);

function assertTextInOrder(text: string, expected: string[]): void {
  let previousIndex = -1;
  for (const value of expected) {
    const index = text.indexOf(value);
    assert.ok(index > previousIndex, `expected "${value}" after prior content`);
    previousIndex = index;
  }
}

test('sanitizes unsafe names deterministically', () => {
  assert.equal(
    sanitizeFilename('  Résumé: Senior/Staff? 2026  '),
    'resume-senior-staff-2026',
  );
  assert.equal(sanitizeFilename('...'), 'document');
  assert.equal(markdownFilename('coverLetter'), 'cover-letter.md');
});

test('serializes Markdown with a stable title and normalized line endings', () => {
  assert.equal(
    serializeMarkdown('resume', '  Summary\r\n\r\n\r\nExperience  '),
    '# Tailored Resume\n\nSummary\n\nExperience\n',
  );
});

test('keeps nested list hierarchy in downloadable Markdown', () => {
  assert.equal(
    serializeMarkdown('resume', nestedListContent),
    '# Tailored Resume\n\n- Primary bullet\n  - Nested bullet\n\n1. Primary number\n  1. Nested number\n',
  );
});

test('keeps mixed nested list types and indentation in downloadable Markdown', () => {
  assert.equal(
    serializeMarkdown('resume', mixedNestedListContent),
    '# Tailored Resume\n\n- Primary bullet\n  1. Nested number\n    - Deep bullet\n\n1. Primary number\n  - Nested bullet\n    1. Deep number\n',
  );
});

test('keeps nested inline formatting and line breaks in downloadable Markdown', () => {
  assert.equal(
    serializeMarkdown('resume', formattedNestedListContent),
    '# Tailored Resume\n\n- Primary **bullet**\n  - [Nested link](https://example.com/nested) with *emphasis*  \n    **continued**\n\n1. Primary *number*\n  1. **Nested number** with [step link](https://example.com/step)\n',
  );
});

test('keeps authored rich hard breaks in downloadable Markdown', () => {
  assert.equal(
    serializeMarkdown('resume', richHardBreakContent),
    '# Tailored Resume\n\n**First line**  \n*Second line*\n\n[Third line](https://example.com/third)\n\nNext paragraph\n',
  );
});

test('keeps imported HTML empty paragraphs in downloadable Markdown', () => {
  const markdown = serializeMarkdown(
    'resume',
    importedHtmlBlankParagraphContent,
  );
  const body = markdown
    .replace(/^# Tailored Resume\n\n/, '')
    .trimEnd();

  assert.deepEqual(body.split('\n'), [
    'Before the imported gap',
    '',
    '',
    '',
    'After the imported gap with [a link](https://example.com/after)',
  ]);
});

test('renders authored rich hard breaks as separate Markdown lines', () => {
  const rendered = new MarkdownIt().render(
    serializeMarkdown('resume', richHardBreakContent),
  );

  assert.equal(
    rendered,
    '<h1>Tailored Resume</h1>\n<p><strong>First line</strong><br>\n<em>Second line</em></p>\n<p><a href="https://example.com/third">Third line</a></p>\n<p>Next paragraph</p>\n',
  );
});

test('keeps custom ordered-list numbering in downloadable Markdown', () => {
  assert.equal(
    serializeMarkdown('resume', customOrderedListContent),
    '# Tailored Resume\n\n4. Fourth step\n5. Fifth step\n',
  );
});

test('creates readable, multi-page PDF output without network access', async () => {
  const content = Array.from(
    { length: 130 },
    (_, index) => `Experience ${index + 1}: built durable systems for customers`,
  ).join('\n');
  const file = createExportFile('resume', 'pdf', content);
  const bytes = new Uint8Array(await file.blob.arrayBuffer());
  const text = new TextDecoder().decode(bytes);

  assert.equal(file.filename, 'tailored-resume.pdf');
  assert.equal(file.mimeType, 'application/pdf');
  assert.ok(text.startsWith('%PDF-1.4'));
  assert.ok((text.match(/\/Type \/Page\b/g) ?? []).length >= 3);
  assert.ok(text.includes('Experience 1'));
  assert.ok(text.includes('Experience 130'));
});

test(
  'preserves accented Latin characters in short and long PDF drafts',
  async () => {
    const content = [
      'José García — ingénieur logiciel à Montréal',
      ...Array.from(
        { length: 120 },
        (_, index) => `Experience ${index + 1}: supported Zoë and her team`,
      ),
      'São Paulo résumé review for François',
    ].join('\n');
    const file = createExportFile('coverLetter', 'pdf', content);
    const text = new TextDecoder().decode(await file.blob.arrayBuffer());

    assert.match(text, /\/Encoding \/WinAnsiEncoding/);
    assert.ok(text.includes('Jos\\351 Garc\\355a'));
    assert.ok(text.includes('ing\\351nieur logiciel \\340 Montr\\351al'));
    assert.ok(text.includes('Zo\\353'));
    assert.ok(
      text.includes('S\\343o Paulo r\\351sum\\351 review for Fran\\347ois'),
    );
  },
);

test('creates a DOCX zip with escaped long-document content', async () => {
  const file = createExportFile(
    'coverLetter',
    'docx',
    'Hello & welcome\nA <strong>fit</strong> for the role',
  );
  const bytes = new Uint8Array(await file.blob.arrayBuffer());
  const text = new TextDecoder().decode(bytes);

  assert.equal(file.filename, 'cover-letter.docx');
  assert.ok(bytes[0] === 0x50 && bytes[1] === 0x4b);
  assert.ok(text.includes('word/document.xml'));
  assert.ok(text.includes('Hello &amp; welcome'));
  assert.ok(text.includes('A &lt;strong&gt;fit&lt;/strong&gt;'));
});

test('keeps rich formatting in PDF downloads for resumes and cover letters', async () => {
  const content = serializeRichDocument(
    '<h2>Experience</h2><p><strong>Built</strong> <em>reliable</em> products with <a href="https://example.com">measurable results</a>.</p><ul><li>Improved delivery</li></ul><ol><li>Reduced incidents</li></ol>',
  );

  for (const type of ['resume', 'coverLetter'] as const) {
    const file = createExportFile(type, 'pdf', content);
    const text = new TextDecoder().decode(await file.blob.arrayBuffer());

    assert.equal(file.filename, type === 'resume' ? 'tailored-resume.pdf' : 'cover-letter.pdf');
    assert.ok(text.includes('/Helvetica-Bold'));
    assert.ok(text.includes('/Helvetica-Oblique'));
    assert.ok(text.includes('/Helvetica-BoldOblique'));
    assert.ok(text.includes('\\225 '));
    assert.ok(text.includes('Improved delivery'));
    assert.ok(text.includes('1. '));
    assert.ok(text.includes('Reduced incidents'));
    assert.ok(text.includes('/URI (https://example.com)'));
  }
});

test('keeps authored rich hard breaks as readable PDF lines', async () => {
  for (const type of ['resume', 'coverLetter'] as const) {
    const file = createExportFile(type, 'pdf', richHardBreakContent);
    const text = new TextDecoder().decode(await file.blob.arrayBuffer());

    const lineY = (font: string, label: string): number => {
      const match = text.match(
        new RegExp(
          `${font} 10 Tf 1 0 0 1 54\\.0 ([\\d.]+) Tm \\(${label}\\) Tj`,
        ),
      );
      assert.ok(match, `expected ${label} to be rendered in the PDF`);
      return Number(match[1]);
    };

    const firstY = lineY('F2', 'First line');
    const secondY = lineY('F3', 'Second line');
    const thirdY = lineY('F1', 'Third line');
    const nextY = lineY('F1', 'Next paragraph');
    assert.equal(firstY - secondY, 14);
    assert.equal(secondY - thirdY, 28);
    assert.equal(thirdY - nextY, 14);
  }
});

test('keeps rich formatting in DOCX downloads for resumes and cover letters', async () => {
  const content = serializeRichDocument(
    '<h2>Experience</h2><p><strong>Built</strong> <em>reliable</em> products with <a href="https://example.com">measurable results</a>.</p><ul><li>Improved delivery</li></ul><ol><li>Reduced incidents</li></ol>',
  );

  for (const type of ['resume', 'coverLetter'] as const) {
    const file = createExportFile(type, 'docx', content);
    const text = new TextDecoder().decode(await file.blob.arrayBuffer());

    assert.equal(file.filename, type === 'resume' ? 'tailored-resume.docx' : 'cover-letter.docx');
    assert.ok(text.includes('word/numbering.xml'));
    assert.ok(text.includes('<w:pStyle w:val="Heading2"/>'));
    assert.ok(text.includes('<w:b/>'));
    assert.ok(text.includes('<w:i/>'));
    assert.ok(text.includes('<w:numPr>'));
    assert.ok(text.includes('<w:hyperlink r:id="rId2">'));
    assert.ok(text.includes('Target="https://example.com"'));
  }
});

test('keeps generated Markdown styling in PDF downloads', async () => {
  for (const type of ['resume', 'coverLetter'] as const) {
    const file = createExportFile(type, 'pdf', generatedMarkdownContent);
    const text = new TextDecoder().decode(await file.blob.arrayBuffer());

    assert.match(text, /F2 16 Tf [\s\S]*\(Selected impact\) Tj/);
    assert.match(text, /F2 10 Tf [\s\S]*\(Built\) Tj/);
    assert.match(text, /F3 10 Tf [\s\S]*\(reliable\) Tj/);
    assert.match(text, /\/URI \(https:\/\/example\.com\/portfolio\)/);
    assert.deepEqual(
      [
        ...text.matchAll(
          /1 0 0 1 (70|84)\.0 [\d.]+ Tm \((\\225 |\d+\. )\) Tj/g,
        ),
      ].map((match) => [Number(match[1]), match[2]]),
      [
        [70, '\\225 '],
        [84, '\\225 '],
        [70, '\\225 '],
        [70, '1. '],
        [84, '1. '],
        [70, '2. '],
      ],
    );
    assert.match(text, /Improved delivery/);
    assert.match(text, /Reduced cycle time/);
    assert.match(text, /Automated/);
    assert.match(text, /Led launch/);
    assert.match(text, /Coordinated release/);
    assert.match(text, /Mentored team/);
    assert.doesNotMatch(text, /\*\*Built\*\*/);
    assert.doesNotMatch(text, /\*reliable\*/);
    assert.doesNotMatch(text, /\[portfolio\]\(https:\/\/example\.com\/portfolio\)/);
    assert.doesNotMatch(text, /- Improved delivery/);
    assert.doesNotMatch(text, /1\. Led launch/);
  }
});

test('keeps generated Markdown styling in DOCX downloads', async () => {
  for (const type of ['resume', 'coverLetter'] as const) {
    const file = createExportFile(type, 'docx', generatedMarkdownContent);
    const text = new TextDecoder().decode(await file.blob.arrayBuffer());
    const documentXmlStart = text.indexOf('<w:document ');
    const documentXmlEnd = text.indexOf('</w:document>', documentXmlStart);
    const documentXml = text.slice(documentXmlStart, documentXmlEnd);

    assert.match(documentXml, /<w:pStyle w:val="Heading2"\/>[\s\S]*?Selected impact/);
    assert.match(documentXml, /<w:b\/>[\s\S]*?Built/);
    assert.match(documentXml, /<w:i\/>[\s\S]*?reliable/);
    assert.match(
      documentXml,
      /<w:hyperlink r:id="rId2">[\s\S]*?portfolio[\s\S]*?<\/w:hyperlink>/,
    );
    assert.match(
      documentXml,
      /<w:numPr><w:ilvl w:val="0"\/><w:numId w:val="\d+"\/><\/w:numPr>[\s\S]*?Improved delivery/,
    );
    assert.match(
      documentXml,
      /<w:numPr><w:ilvl w:val="1"\/><w:numId w:val="\d+"\/><\/w:numPr>[\s\S]*?Reduced cycle time/,
    );
    assert.match(
      documentXml,
      /<w:numPr><w:ilvl w:val="0"\/><w:numId w:val="\d+"\/><\/w:numPr>[\s\S]*?Led launch/,
    );
    assert.match(
      documentXml,
      /<w:numPr><w:ilvl w:val="1"\/><w:numId w:val="\d+"\/><\/w:numPr>[\s\S]*?Coordinated release/,
    );
    assert.match(text, /<w:numFmt w:val="bullet"\/>/);
    assert.match(text, /<w:numFmt w:val="decimal"\/>/);
    assert.doesNotMatch(text, /\*\*Built\*\*/);
    assert.doesNotMatch(text, /\*reliable\*/);
    assert.doesNotMatch(text, /\[portfolio\]\(https:\/\/example\.com\/portfolio\)/);
    assert.doesNotMatch(text, /- Improved delivery/);
    assert.doesNotMatch(text, /1\. Led launch/);
  }
});

test('keeps flattened generated resume structure in PDF downloads', async () => {
  const file = createExportFile(
    'resume',
    'pdf',
    flattenedGeneratedResumeContent,
  );
  const text = new TextDecoder().decode(await file.blob.arrayBuffer());

  assert.match(
    text,
    /F2 16 Tf 1 0 0 1 54\.0 [\d.]+ Tm \(Professional Summary\) Tj/,
  );
  assert.match(
    text,
    /F2 14 Tf 1 0 0 1 54\.0 [\d.]+ Tm \(Acme /,
  );
  assert.match(
    text,
    /F2 14 Tf 1 0 0 1 54\.0 [\d.]+ Tm \(Senior Engineer \| January 2024 /,
  );
  assert.match(text, /F2 10 Tf 1 0 0 1 70\.0 [\d.]+ Tm \(\\225 /);
  assertTextInOrder(text, [
    'Professional Summary',
    'Results-driven engineer',
    'Technical Skills',
    'Programming Languages:',
    'Professional Experience',
    'Acme ',
    'Senior Engineer | January 2024 ',
    'Built resilient services',
    'Projects',
    'Portfolio App | March 2023 ',
    'Shipped an accessible product',
    'Education',
    'State University',
    'M.S. in Computer Science',
    'Certifications',
    'Cloud Developer Certificate ',
  ]);
});

test('keeps long flattened generated resume order across PDF pages', async () => {
  const file = createExportFile(
    'resume',
    'pdf',
    longFlattenedGeneratedResumeContent,
  );
  const text = new TextDecoder().decode(await file.blob.arrayBuffer());

  assert.ok((text.match(/\/Type \/Page\b/g) ?? []).length >= 2);
  assert.ok((text.match(/\(\\225 /g) ?? []).length >= 20);
  assertTextInOrder(text, [
    'Jordan Candidate | Austin, Texas | jordan@example.com',
    'Professional Summary',
    'Results-driven engineer with a focus on reliable systems',
    'Technical Skills',
    'Programming Languages:',
    'Professional Experience',
    'Acme ',
    'Senior Engineer | January 2024 ',
    'Built resilient services',
    'Globex ',
    'Staff Engineer | March 2021 ',
    'Led the migration from a monolith',
    'Northwind ',
    'Software Engineer | June 2018 ',
    'Launched a self-service analytics workspace',
    'Projects',
    'Portfolio App | March 2023 ',
    'Shipped an accessible product experience',
    'Open Source Toolkit | January 2022 ',
    'Maintained a validation toolkit',
    'Education',
    'State University',
    'M.S. in Computer Science | Graduated: May 2023',
    'Westlake College',
    'B.S. in Software Engineering | Graduated: May 2018',
    'Certifications',
    'Cloud Developer Certificate ',
    'Kubernetes Administrator Certificate ',
  ]);
});

test('keeps flattened generated resume structure in DOCX downloads', async () => {
  const file = createExportFile(
    'resume',
    'docx',
    flattenedGeneratedResumeContent,
  );
  const text = new TextDecoder().decode(await file.blob.arrayBuffer());
  const documentXmlStart = text.indexOf('<w:document ');
  const documentXmlEnd = text.indexOf('</w:document>', documentXmlStart);
  const documentXml = text.slice(documentXmlStart, documentXmlEnd);

  assert.match(
    documentXml,
    /<w:p><w:pPr><w:pStyle w:val="Heading2"\/><\/w:pPr>[\s\S]*?Professional Summary/,
  );
  assert.match(
    documentXml,
    /<w:p><w:pPr><w:pStyle w:val="Heading3"\/><\/w:pPr>[\s\S]*?Acme – Austin, Texas \(Hybrid\)/,
  );
  assert.match(
    documentXml,
    /<w:p><w:pPr><w:pStyle w:val="Heading3"\/><\/w:pPr>[\s\S]*?Senior Engineer \| January 2024 – Present/,
  );
  assert.match(
    documentXml,
    /<w:p><w:pPr><w:numPr><w:ilvl w:val="0"\/><w:numId w:val="\d+"\/><\/w:numPr><\/w:pPr>[\s\S]*?Built resilient services/,
  );
  assertTextInOrder(documentXml, [
    'Professional Summary',
    'Results-driven engineer',
    'Technical Skills',
    'Programming Languages:',
    'Professional Experience',
    'Acme – Austin, Texas (Hybrid)',
    'Senior Engineer | January 2024 – Present',
    'Built resilient services',
    'Projects',
    'Portfolio App | March 2023 – December 2023',
    'Shipped an accessible product',
    'Education',
    'State University',
    'M.S. in Computer Science',
    'Certifications',
    'Cloud Developer Certificate – 2024',
  ]);
});

test('keeps long flattened generated resume order in DOCX downloads', async () => {
  const file = createExportFile(
    'resume',
    'docx',
    longFlattenedGeneratedResumeContent,
  );
  const text = new TextDecoder().decode(await file.blob.arrayBuffer());
  const documentXmlStart = text.indexOf('<w:document ');
  const documentXmlEnd = text.indexOf('</w:document>', documentXmlStart);
  const documentXml = text.slice(documentXmlStart, documentXmlEnd);

  assert.equal((documentXml.match(/<w:numPr>/g) ?? []).length, 22);
  assert.equal(
    (documentXml.match(/<w:p><w:r><w:t><\/w:t><\/w:r><\/w:p>/g) ?? []).length,
    6,
  );
  assertTextInOrder(documentXml, [
    'Jordan Candidate | Austin, Texas | jordan@example.com',
    'Professional Summary',
    'Results-driven engineer with a focus on reliable systems and measurable customer outcomes.',
    'Technical Skills',
    'Programming Languages:',
    'TypeScript, Python, SQL',
    'Frameworks:',
    'React, Node.js, Express',
    'Infrastructure:',
    'AWS, Docker, Kubernetes',
    'Professional Experience',
    'Acme – Austin, Texas (Hybrid)',
    'Senior Engineer | January 2024 – Present',
    'Built resilient services for a high-volume platform.',
    'Reduced processing time by 42% through targeted caching.',
    'Mentored four engineers through their first production launches.',
    'Improved observability with actionable service-level dashboards.',
    'Globex – Denver, Colorado (Remote)',
    'Staff Engineer | March 2021 – December 2023',
    'Led the migration from a monolith to independently deployable services.',
    'Established contract tests that prevented breaking API changes.',
    'Coordinated incident response across three engineering teams.',
    'Delivered a zero-downtime database migration for customer records.',
    'Northwind – Chicago, Illinois (Hybrid)',
    'Software Engineer | June 2018 – February 2021',
    'Launched a self-service analytics workspace used by 12,000 customers.',
    'Replaced manual release steps with a documented deployment pipeline.',
    'Partnered with support to remove the most common onboarding failures.',
    'Presented reliability improvements at the annual engineering summit.',
    'Projects',
    'Portfolio App | March 2023 – December 2023',
    'Shipped an accessible product experience for independent creators.',
    'Added offline support so users could continue drafting without a connection.',
    'Published a reusable component library for future product teams.',
    'Open Source Toolkit | January 2022 – August 2022',
    'Maintained a validation toolkit adopted by 30 community projects.',
    'Reviewed contributions and documented the release process.',
    'Education',
    'State University',
    'M.S. in Computer Science | Graduated: May 2023',
    'Westlake College',
    'B.S. in Software Engineering | Graduated: May 2018',
    'Certifications',
    'Cloud Developer Certificate – 2024',
    'Kubernetes Administrator Certificate – 2023',
  ]);
});

test('keeps generated Markdown content across multiple PDF pages', async () => {
  const file = createExportFile(
    'resume',
    'pdf',
    multiPageGeneratedMarkdownContent,
  );
  const text = new TextDecoder().decode(await file.blob.arrayBuffer());

  assert.ok((text.match(/\/Type \/Page\b/g) ?? []).length >= 2);
  assert.match(text, /Milestone 1:/);
  assert.match(text, /Milestone 50:/);
  assert.ok(text.includes('/URI (https://example.com/portfolio)'));
  assert.ok(text.includes('/URI (https://example.com/case-study)'));
  assert.doesNotMatch(text, /\*\*built\*\*|\*reliable\*|\[details\]\(/);
});

test('keeps authored rich hard breaks as line breaks in DOCX downloads', async () => {
  for (const type of ['resume', 'coverLetter'] as const) {
    const file = createExportFile(type, 'docx', richHardBreakContent);
    const text = new TextDecoder().decode(await file.blob.arrayBuffer());
    const documentXmlStart = text.indexOf('<w:document ');
    const documentXmlEnd = text.indexOf('</w:document>', documentXmlStart);
    const documentXml = text.slice(documentXmlStart, documentXmlEnd);

    assert.match(
      documentXml,
      /<w:b\/>[\s\S]*?First line[\s\S]*?<w:br\/>[\s\S]*?<w:i\/>[\s\S]*?Second line[\s\S]*?<w:br\/><w:br\/>[\s\S]*?Third line/,
    );
    assert.ok(documentXml.includes('<w:p><w:r><w:t>Next paragraph</w:t>'));
  }
});

test('keeps consecutive intentional empty paragraphs in DOCX downloads', async () => {
  const file = createExportFile(
    'resume',
    'docx',
    repeatedBlankParagraphContent,
  );
  const text = new TextDecoder().decode(await file.blob.arrayBuffer());
  const documentXmlStart = text.indexOf('<w:document ');
  const documentXmlEnd = text.indexOf('</w:document>', documentXmlStart);
  const documentXml = text.slice(documentXmlStart, documentXmlEnd);

  assert.match(
    documentXml,
    /Before the intentional gap<\/w:t><\/w:r><\/w:p><w:p><w:r><w:t><\/w:t><\/w:r><\/w:p><w:p><w:r><w:t><\/w:t><\/w:r><\/w:p><w:p><w:r><w:t>After the intentional gap/,
  );
});

test('keeps consecutive intentional empty paragraphs in PDF downloads', async () => {
  const file = createExportFile(
    'resume',
    'pdf',
    repeatedBlankPdfContent,
  );
  const text = new TextDecoder().decode(await file.blob.arrayBuffer());

  assert.match(
    text,
    /F2 16 Tf 1 0 0 1 54\.0 756\.0 Tm \(Tailored Resume\) Tj\nF1 10 Tf 1 0 0 1 54\.0 720\.0 Tm \(Before the intentional gap\) Tj\nF1 10 Tf 1 0 0 1 54\.0 678\.0 Tm \(After the intentional gap with \) Tj/,
  );
});

test('exports an authored blank paragraph at a real PDF page boundary', async () => {
  const file = createExportFile(
    'resume',
    'pdf',
    exportedResumeBlankParagraphAtPdfPageBoundary,
  );
  const text = new TextDecoder().decode(await file.blob.arrayBuffer());

  assert.equal((text.match(/\/Type \/Page\b/g) ?? []).length, 2);
  assert.match(text, /Boundary achievement/);
  assert.match(text, /After the page boundary/);
});

test('exports a cover letter blank paragraph at a real PDF page boundary', async () => {
  const file = createExportFile(
    'coverLetter',
    'pdf',
    exportedCoverLetterBlankParagraphAtPdfPageBoundary,
  );
  const text = new TextDecoder().decode(await file.blob.arrayBuffer());

  assert.equal((text.match(/\/Type \/Page\b/g) ?? []).length, 2);
  assert.match(text, /Boundary paragraph/);
  assert.match(text, /After the page boundary/);
});

test('keeps imported HTML empty paragraphs in PDF and DOCX downloads', async () => {
  for (const format of ['pdf', 'docx'] as const) {
    const file = createExportFile(
      'resume',
      format,
      importedHtmlBlankParagraphContent,
    );
    const text = new TextDecoder().decode(await file.blob.arrayBuffer());

    if (format === 'docx') {
      const documentXmlStart = text.indexOf('<w:document ');
      const documentXmlEnd = text.indexOf('</w:document>', documentXmlStart);
      const documentXml = text.slice(documentXmlStart, documentXmlEnd);
      assert.match(
        documentXml,
        /Before the imported gap<\/w:t><\/w:r><\/w:p><w:p><w:r><w:t><\/w:t><\/w:r><\/w:p><w:p><w:r><w:t><\/w:t><\/w:r><\/w:p><w:p><w:r><w:t(?: xml:space="preserve")?>After the imported gap/,
      );
    } else {
      assert.match(
        text,
        /Before the imported gap\) Tj\nF1 10 Tf 1 0 0 1 54\.0 678\.0 Tm \(After the imported gap with \) Tj/,
      );
    }
  }
});

test('keeps mixed imported HTML blank paragraphs ordered in PDF and DOCX downloads', async () => {
  const expectedParagraphs = [
    'Tailored Resume',
    'Experience',
    'Before the mixed gap',
    '',
    '',
    'After the gap',
    'Continued on a hard break',
    'Next section',
  ];

  for (const format of ['pdf', 'docx'] as const) {
    const file = createExportFile(
      'resume',
      format,
      importedHtmlMixedBlankParagraphContent,
    );
    const text = new TextDecoder().decode(await file.blob.arrayBuffer());

    if (format === 'docx') {
      const documentXmlStart = text.indexOf('<w:document ');
      const documentXmlEnd = text.indexOf('</w:document>', documentXmlStart);
      const documentXml = text.slice(documentXmlStart, documentXmlEnd);
      assert.match(
        documentXml,
        /Experience[\s\S]*?Before the mixed gap<\/w:t><\/w:r><\/w:p><w:p><w:r><w:t><\/w:t><\/w:r><\/w:p><w:p><w:r><w:t><\/w:t><\/w:r><\/w:p><w:p><w:r><w:t(?: xml:space="preserve")?>After the gap<\/w:t><\/w:r><\/w:p><w:p><w:r><w:t>Continued on a hard break<\/w:t><\/w:r><\/w:p>[\s\S]*?Next section/,
      );
    } else {
      assert.match(
        text,
        /Experience\) Tj\nF1 10 Tf 1 0 0 1 54\.0 700\.0 Tm \(Before the mixed gap\) Tj\nF1 10 Tf 1 0 0 1 54\.0 658\.0 Tm \(After the gap\) Tj\nF1 10 Tf 1 0 0 1 54\.0 644\.0 Tm \(Continued on a hard break\) Tj\nF2 14 Tf 1 0 0 1 54\.0 630\.0 Tm \(Next section\) Tj/,
      );
    }

    assert.deepEqual(
      expectedParagraphs.filter((paragraph) => paragraph === '').length,
      2,
    );
  }
});

test('keeps legacy line-oriented text block structure in every download format', async () => {
  const legacyContent = 'First line\nSecond line\n\nNext paragraph';

  assert.equal(
    serializeMarkdown('resume', legacyContent),
    '# Tailored Resume\n\nFirst line\nSecond line\n\nNext paragraph\n',
  );

  const pdf = new TextDecoder().decode(
    await createExportFile('resume', 'pdf', legacyContent).blob.arrayBuffer(),
  );
  assert.match(pdf, /\(First line\) Tj\n0 -14 Td \(Second line\) Tj\n0 -14 Td \(\) Tj\n0 -14 Td \(Next paragraph\) Tj/);

  const docx = new TextDecoder().decode(
    await createExportFile('resume', 'docx', legacyContent).blob.arrayBuffer(),
  );
  const documentXmlStart = docx.indexOf('<w:document ');
  const documentXmlEnd = docx.indexOf('</w:document>', documentXmlStart);
  const documentXml = docx.slice(documentXmlStart, documentXmlEnd);
  assert.match(
    documentXml,
    /<w:p><w:r><w:t>First line<\/w:t><\/w:r><\/w:p><w:p><w:r><w:t>Second line<\/w:t><\/w:r><\/w:p><w:p\/><w:p><w:r><w:t>Next paragraph/,
  );
});

test('keeps unusual rich link targets in PDF downloads', async () => {
  for (const type of ['resume', 'coverLetter'] as const) {
    const file = createExportFile(type, 'pdf', unusualLinkContent);
    const text = new TextDecoder().decode(await file.blob.arrayBuffer());

    assert.ok(text.includes('Angle target'));
    assert.ok(text.includes('Backslash target'));
    assert.ok(text.includes('Whitespace target'));
    assert.ok(text.includes('/URI (https://example.com/path<angle>)'));
    assert.ok(text.includes('/URI (https://example.com/path\\\\segment)'));
    assert.ok(text.includes('/URI (https://example.com/path with spaces)'));
  }
});

test('keeps unusual rich link targets in DOCX downloads', async () => {
  for (const type of ['resume', 'coverLetter'] as const) {
    const file = createExportFile(type, 'docx', unusualLinkContent);
    const text = new TextDecoder().decode(await file.blob.arrayBuffer());

    assert.ok(text.includes('Angle target'));
    assert.ok(text.includes('Backslash target'));
    assert.ok(text.includes('Whitespace target'));
    assert.ok(text.includes('Target="https://example.com/path&lt;angle&gt;"'));
    assert.ok(text.includes('Target="https://example.com/path\\segment"'));
    assert.ok(text.includes('Target="https://example.com/path with spaces"'));
  }
});

test('keeps repeated adjacent rich links independently clickable in PDF downloads', async () => {
  for (const type of ['resume', 'coverLetter'] as const) {
    const file = createExportFile(type, 'pdf', repeatedLinkContent);
    const text = new TextDecoder().decode(await file.blob.arrayBuffer());

    assert.equal(
      (text.match(/\/Type \/Annot \/Subtype \/Link\b/g) ?? []).length,
      3,
    );
    assert.equal(
      (text.match(/\/URI \(https:\/\/example\.com\/repeated\)/g) ?? []).length,
      3,
    );
    assert.ok(text.includes('First'));
    assert.ok(text.includes('Adjacent'));
    assert.ok(text.includes('Repeated'));
  }
});

test('keeps repeated rich links in separate DOCX runs with one relationship target', async () => {
  for (const type of ['resume', 'coverLetter'] as const) {
    const file = createExportFile(type, 'docx', repeatedLinkContent);
    const text = new TextDecoder().decode(await file.blob.arrayBuffer());
    const documentXmlStart = text.indexOf('<w:document ');
    const documentXmlEnd = text.indexOf('</w:document>', documentXmlStart);
    const documentXml = text.slice(documentXmlStart, documentXmlEnd);
    const repeatedHyperlinks = [
      ...documentXml.matchAll(
        /<w:hyperlink r:id="rId2">([\s\S]*?)<\/w:hyperlink>/g,
      ),
    ];

    assert.deepEqual(
      repeatedHyperlinks.map((match) => match[1].replace(/<[^>]*>/g, '')),
      ['First', 'Adjacent', 'Repeated'],
    );
    assert.equal(
      (text.match(/<Relationship Id="rId2"[^>]*Target="https:\/\/example\.com\/repeated"/g) ?? []).length,
      1,
    );
  }
});

test('keeps nested list levels and indentation in PDF downloads', async () => {
  for (const type of ['resume', 'coverLetter'] as const) {
    const file = createExportFile(type, 'pdf', nestedListContent);
    const text = new TextDecoder().decode(await file.blob.arrayBuffer());

    assert.match(text, /1 0 0 1 70\.0 [\d.]+ Tm \(\\225 /);
    assert.match(text, /1 0 0 1 84\.0 [\d.]+ Tm \(\\225 /);
    assert.match(text, /1 0 0 1 70\.0 [\d.]+ Tm \(1\. \) Tj/);
    assert.match(text, /1 0 0 1 84\.0 [\d.]+ Tm \(1\. \) Tj/);
    assert.ok(text.includes('Primary bullet'));
    assert.ok(text.includes('Nested bullet'));
    assert.ok(text.includes('Primary number'));
    assert.ok(text.includes('Nested number'));
  }
});

test('keeps nested list levels and indentation in DOCX downloads', async () => {
  for (const type of ['resume', 'coverLetter'] as const) {
    const file = createExportFile(type, 'docx', nestedListContent);
    const text = new TextDecoder().decode(await file.blob.arrayBuffer());

    assert.ok(text.includes('<w:ilvl w:val="0"/>'));
    assert.ok((text.match(/<w:ilvl w:val="1"\/>/g) ?? []).length >= 2);
    assert.ok(text.includes('<w:abstractNum w:abstractNumId="0">'));
    assert.ok(text.includes('<w:abstractNum w:abstractNumId="1">'));
    assert.ok(text.includes('<w:lvl w:ilvl="1"><w:numFmt w:val="bullet"/>'));
    assert.ok(text.includes('<w:lvl w:ilvl="1"><w:numFmt w:val="decimal"/>'));
    assert.ok(text.includes('<w:ind w:left="1440" w:hanging="360"/>'));
    assert.ok(text.includes('Primary bullet'));
    assert.ok(text.includes('Nested bullet'));
    assert.ok(text.includes('Primary number'));
    assert.ok(text.includes('Nested number'));
  }
});

test('keeps rich nested list formatting and line breaks in PDF downloads', async () => {
  for (const type of ['resume', 'coverLetter'] as const) {
    const file = createExportFile(type, 'pdf', formattedNestedListContent);
    const text = new TextDecoder().decode(await file.blob.arrayBuffer());

    assert.match(text, /1 0 0 1 84\.0 [\d.]+ Tm \(\\225 /);
    assert.match(text, /1 0 0 1 94\.0 [\d.]+ Tm \(Nested link\) Tj/);
    assert.match(text, /F3 10 Tf 1 0 0 1 179\.0 [\d.]+ Tm \(emphasis\) Tj/);
    assert.match(text, /F2 10 Tf 1 0 0 1 84\.0 [\d.]+ Tm \(continued\) Tj/);
    assert.match(text, /\/URI \(https:\/\/example\.com\/nested\)/);
    assert.match(text, /F2 10 Tf 1 0 0 1 84\.0 [\d.]+ Tm \(1\. Nested number\) Tj/);
    assert.match(text, /\/URI \(https:\/\/example\.com\/step\)/);
    assert.ok(!text.includes('<strong>'));
    assert.ok(!text.includes('<em>'));
    assert.ok(!text.includes('<a '));
    assert.ok(!text.includes('<br>'));
  }
});

test('keeps rich nested list formatting and line breaks in DOCX downloads', async () => {
  for (const type of ['resume', 'coverLetter'] as const) {
    const file = createExportFile(type, 'docx', formattedNestedListContent);
    const text = new TextDecoder().decode(await file.blob.arrayBuffer());
    const documentXmlStart = text.indexOf('<w:document ');
    const documentXmlEnd = text.indexOf('</w:document>', documentXmlStart);
    const documentXml = text.slice(documentXmlStart, documentXmlEnd);

    assert.match(
      documentXml,
      /<w:p><w:pPr><w:numPr><w:ilvl w:val="1"\/><w:numId w:val="\d+"\/><\/w:numPr><\/w:pPr>[\s\S]*?Nested link[\s\S]*?<w:br\/>[\s\S]*?<w:b\/>[\s\S]*?continued[\s\S]*?<\/w:p>/,
    );
    assert.match(documentXml, /<w:ilvl w:val="0"\/>/);
    assert.match(documentXml, /<w:ilvl w:val="1"\/>/);
    assert.match(documentXml, /<w:hyperlink r:id="rId2">[\s\S]*?Nested link/);
    assert.match(documentXml, /<w:color w:val="0563C1"\/><w:u w:val="single"\/>/);
    assert.match(documentXml, /<w:i\/>[\s\S]*?emphasis/);
    assert.match(documentXml, /<w:b\/>[\s\S]*?Nested number/);
    assert.match(text, /Target="https:\/\/example\.com\/nested"/);
    assert.match(text, /Target="https:\/\/example\.com\/step"/);
    assert.ok(!text.includes('<strong>'));
    assert.ok(!text.includes('<em>'));
    assert.ok(!text.includes('<a '));
    assert.ok(!text.includes('<br>'));
  }
});

test('keeps mixed nested list types and indentation in PDF downloads', async () => {
  for (const type of ['resume', 'coverLetter'] as const) {
    const file = createExportFile(type, 'pdf', mixedNestedListContent);
    const text = new TextDecoder().decode(await file.blob.arrayBuffer());
    const markers = [...text.matchAll(
      /1 0 0 1 (70|84|98)\.0 [\d.]+ Tm \((\\225 |1\. )\) Tj/g,
    )].map((match) => [Number(match[1]), match[2]]);

    assert.deepEqual(markers, [
      [70, '\\225 '],
      [84, '1. '],
      [98, '\\225 '],
      [70, '1. '],
      [84, '\\225 '],
      [98, '1. '],
    ]);
    assert.ok(text.includes('Primary bullet'));
    assert.ok(text.includes('Nested number'));
    assert.ok(text.includes('Deep bullet'));
    assert.ok(text.includes('Primary number'));
    assert.ok(text.includes('Nested bullet'));
    assert.ok(text.includes('Deep number'));
  }
});

test('keeps mixed nested list types and indentation in DOCX downloads', async () => {
  for (const type of ['resume', 'coverLetter'] as const) {
    const file = createExportFile(type, 'docx', mixedNestedListContent);
    const text = new TextDecoder().decode(await file.blob.arrayBuffer());
    const documentXmlStart = text.indexOf('<w:document ');
    const documentXmlEnd = text.indexOf('</w:document>', documentXmlStart);
    const documentXml = text.slice(documentXmlStart, documentXmlEnd);
    const numberingXmlStart = text.indexOf('<w:numbering ');
    const numberingXmlEnd = text.indexOf('</w:numbering>', numberingXmlStart);
    const numberingXml = text.slice(numberingXmlStart, numberingXmlEnd);
    const listParagraphs = [...documentXml.matchAll(
      /<w:p><w:pPr><w:numPr><w:ilvl w:val="(\d+)"\/><w:numId w:val="(\d+)"\/><\/w:numPr><\/w:pPr>([\s\S]*?)<\/w:p>/g,
    )].map((match) => ({
      level: Number(match[1]),
      numId: match[2],
      text: match[3].replace(/<[^>]*>/g, ''),
    }));
    const listType = (numId: string): 'bullet' | 'decimal' => {
      const definition = numberingXml.match(
        new RegExp(
          `<w:num w:numId="${numId}"><w:abstractNumId w:val="(\\d+)"/>`,
        ),
      );
      assert.ok(definition);
      const abstractNumbering = numberingXml.match(
        new RegExp(
          `<w:abstractNum w:abstractNumId="${definition[1]}">([\\s\\S]*?)</w:abstractNum>`,
        ),
      );
      assert.ok(abstractNumbering);
      return abstractNumbering[1].includes(
        '<w:lvl w:ilvl="0"><w:numFmt w:val="bullet"/>',
      )
        ? 'bullet'
        : 'decimal';
    };

    assert.deepEqual(
      listParagraphs.map((paragraph) => [
        paragraph.level,
        listType(paragraph.numId),
        paragraph.text,
      ]),
      [
        [0, 'bullet', 'Primary bullet'],
        [1, 'decimal', 'Nested number'],
        [2, 'bullet', 'Deep bullet'],
        [0, 'decimal', 'Primary number'],
        [1, 'bullet', 'Nested bullet'],
        [2, 'decimal', 'Deep number'],
      ],
    );
  }
});

test('keeps custom ordered-list starts and increments in PDF downloads', async () => {
  for (const type of ['resume', 'coverLetter'] as const) {
    const file = createExportFile(
      type,
      'pdf',
      customNestedAndSeparateOrderedListContent,
    );
    const text = new TextDecoder().decode(await file.blob.arrayBuffer());

    assert.deepEqual(
      [...text.matchAll(/\((\d+)\. \) Tj/g)].map((match) => Number(match[1])),
      [4, 8, 9, 5, 12, 13],
    );
    assert.ok(text.includes('Fourth step'));
    assert.ok(text.includes('Eighth nested step'));
    assert.ok(text.includes('Twelfth step'));
  }
});

test('keeps custom ordered-list starts and increments in DOCX downloads', async () => {
  for (const type of ['resume', 'coverLetter'] as const) {
    const file = createExportFile(
      type,
      'docx',
      customNestedAndSeparateOrderedListContent,
    );
    const text = new TextDecoder().decode(await file.blob.arrayBuffer());
    const documentXmlStart = text.indexOf('<w:document ');
    const documentXmlEnd = text.indexOf('</w:document>', documentXmlStart);
    const documentXml = text.slice(documentXmlStart, documentXmlEnd);
    const numberingXmlStart = text.indexOf('<w:numbering ');
    const numberingXmlEnd = text.indexOf('</w:numbering>', numberingXmlStart);
    const numberingXml = text.slice(numberingXmlStart, numberingXmlEnd);

    assert.deepEqual(
      [
        ...documentXml.matchAll(
          /<w:numPr><w:ilvl w:val="(\d+)"\/><w:numId w:val="(\d+)"\/><\/w:numPr>/g,
        ),
      ].map((match) => [Number(match[1]), Number(match[2])]),
      [
        [0, 2],
        [1, 3],
        [1, 3],
        [0, 2],
        [0, 4],
        [0, 4],
      ],
    );
    assert.ok(
      numberingXml.includes(
        '<w:num w:numId="2"><w:abstractNumId w:val="1"/><w:lvlOverride w:ilvl="0"><w:startOverride w:val="4"/></w:lvlOverride></w:num>',
      ),
    );
    assert.ok(
      numberingXml.includes(
        '<w:num w:numId="3"><w:abstractNumId w:val="1"/><w:lvlOverride w:ilvl="1"><w:startOverride w:val="8"/></w:lvlOverride></w:num>',
      ),
    );
    assert.ok(
      numberingXml.includes(
        '<w:num w:numId="4"><w:abstractNumId w:val="1"/><w:lvlOverride w:ilvl="0"><w:startOverride w:val="12"/></w:lvlOverride></w:num>',
      ),
    );
    assert.ok(text.includes('Fourth step'));
    assert.ok(text.includes('Eighth nested step'));
    assert.ok(text.includes('Twelfth step'));
  }
});

test('restarts separate ordered lists at one in PDF downloads', async () => {
  for (const type of ['resume', 'coverLetter'] as const) {
    const file = createExportFile(type, 'pdf', separateOrderedListContent);
    const text = new TextDecoder().decode(await file.blob.arrayBuffer());

    assert.equal((text.match(/\(1\. \) Tj/g) ?? []).length, 2);
    assert.equal((text.match(/\(2\. \) Tj/g) ?? []).length, 2);
    assert.ok(text.includes('First list, first item'));
    assert.ok(text.includes('Second list, first item'));
  }
});

test('keeps separate ordered lists independent in DOCX downloads', async () => {
  for (const type of ['resume', 'coverLetter'] as const) {
    const file = createExportFile(type, 'docx', separateOrderedListContent);
    const text = new TextDecoder().decode(await file.blob.arrayBuffer());
    const orderedListIds = [
      ...text.matchAll(
        /<w:numPr><w:ilvl w:val="0"\/><w:numId w:val="(\d+)"\/><\/w:numPr>/g,
      ),
    ].map((match) => match[1]);

    assert.deepEqual(orderedListIds, ['2', '2', '3', '3']);
    assert.ok(text.includes('First list, first item'));
    assert.ok(text.includes('Second list, first item'));
  }
});

test('downloadBlob fails explicitly outside a browser', async () => {
  await assert.rejects(
    () => downloadBlob(new Blob(['draft']), 'draft.md'),
    /only available in a browser/,
  );
});

test('recognizes picker cancellation without treating it as a generation error', () => {
  assert.equal(isExportCancelled({ name: 'AbortError' }), true);
  assert.equal(isExportCancelled(new Error('not canceled')), false);
});
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import MarkdownIt from 'markdown-it';
import {
  RICH_DOCUMENT_PREFIX,
  isRichDocument,
  isImportedRichDocument,
  markdownToEditorHtml,
  normalizeGeneratedContent,
  normalizeGeneratedResumeMarkdown,
  plainTextToEditorHtml,
  richDocumentToEditorHtml,
  richDocumentProvenance,
  richDocumentToMarkdown,
  richDocumentToPlainText,
  sanitizeRichDocument,
  sanitizeRichHtml,
  serializeRichDocument,
} from './rich-document';

describe('rich document conversion', () => {
  test('hydrates legacy plain text into editable paragraphs', () => {
    const html = plainTextToEditorHtml('First line\nSecond line\n\nNext paragraph');
    assert.equal(
      html,
      '<p>First line<br>Second line</p><p>Next paragraph</p>',
    );
    assert.equal(richDocumentToEditorHtml('Legacy draft'), '<p>Legacy draft</p>');
    assert.equal(isRichDocument('Legacy draft'), false);
  });

  test('renders generated Markdown as safe rich editor content', () => {
    const markdown = [
      '**Professional Summary**',
      '',
      'Results-driven **engineer** with a [portfolio](https://example.com).',
      '',
      '- Built resilient systems',
      '- Improved **reliability**',
    ].join('\n');
    const html = markdownToEditorHtml(markdown);

    assert.equal(
      html,
      '<p><strong>Professional Summary</strong></p>\n<p>Results-driven <strong>engineer</strong> with a <a href="https://example.com">portfolio</a>.</p>\n<ul>\n<li>Built resilient systems</li>\n<li>Improved <strong>reliability</strong></li>\n</ul>',
    );
    assert.equal(
      richDocumentToEditorHtml(normalizeGeneratedContent(markdown)),
      html,
    );
    assert.match(richDocumentToMarkdown(normalizeGeneratedContent(markdown)), /\*\*Professional Summary\*\*/);
    assert.doesNotMatch(normalizeGeneratedContent(markdown), /draftline-rich-document:v1[\s\S]*\*\*/);
  });

  test('organizes a clearly flattened generated resume without rewriting its content', () => {
    const flattened = [
      'Jordan Candidate | Austin, Texas | jordan@example.com',
      '',
      'Professional Summary Results-driven engineer with a focus on reliable systems.',
      '',
      'Technical Skills',
      '',
      'Programming Languages: TypeScript, Python',
      '',
      'Professional ExperienceAcme – Austin, Texas (Hybrid)Senior Engineer | January 2024 – Present',
      '',
      'Built resilient services for a high-volume platform.',
      '',
      'ProjectsPortfolio App | March 2023 – December 2023',
      '',
      'Shipped an accessible product experience.',
      '',
      'EducationState UniversityM.S. in Computer Science | Graduated: May 2023',
      '',
      'Certifications',
      '',
      'Cloud Developer Certificate – 2024',
    ].join('\n');

    const markdown = normalizeGeneratedResumeMarkdown(flattened);
    assert.match(markdown, /## Professional Summary\n\nResults-driven engineer/);
    assert.match(markdown, /## Professional Experience\n\n### Acme – Austin, Texas \(Hybrid\)/);
    assert.match(markdown, /### Senior Engineer \| January 2024 – Present\n- Built resilient services/);
    assert.match(markdown, /## Projects\n\n### Portfolio App \| March 2023 – December 2023/);
    assert.match(markdown, /## Education\n\n### State University\nM\.S\. in Computer Science/);
    assert.match(markdown, /## Certifications\n\n- Cloud Developer Certificate – 2024/);

    const html = richDocumentToEditorHtml(
      normalizeGeneratedContent(flattened, { type: 'resume' }),
    );
    assert.match(html, /<h2>Professional Experience<\/h2>/);
    assert.match(html, /<ul>\n<li>Built resilient services/);
    assert.match(html, /<h2>Education<\/h2>/);
    assert.equal(
      richDocumentToPlainText(
        normalizeGeneratedContent(flattened, { type: 'resume' }),
      ),
      [
        'Jordan Candidate | Austin, Texas | jordan@example.com',
        'Professional Summary',
        'Results-driven engineer with a focus on reliable systems.',
        'Technical Skills',
        '- Programming Languages: TypeScript, Python',
        'Professional Experience',
        'Acme – Austin, Texas (Hybrid)',
        'Senior Engineer | January 2024 – Present',
        '- Built resilient services for a high-volume platform.',
        'Projects',
        'Portfolio App | March 2023 – December 2023',
        '- Shipped an accessible product experience.',
        'Education',
        'State University',
        'M.S. in Computer Science | Graduated: May 2023',
        'Certifications',
        '- Cloud Developer Certificate – 2024',
      ].join('\n'),
    );
  });

  test('does not apply resume section inference to cover letters', () => {
    const coverLetter =
      'Professional Experience has prepared me for this role.\n\n' +
      'I would welcome the opportunity to discuss my background.';
    const normalized = normalizeGeneratedContent(coverLetter, {
      type: 'coverLetter',
    });
    assert.doesNotMatch(normalized, /<h2>Professional Experience<\/h2>/);
    assert.match(normalized, /Professional Experience has prepared me/);
  });

  test('preserves already-marked-up resume content', () => {
    const markdown = [
      '**Professional Summary**',
      '',
      'A focused engineer.',
      '',
      '- Built reliable services',
      '',
      '**Projects**',
      '',
      '- Shipped an accessible product.',
    ].join('\n');

    assert.equal(
      richDocumentToEditorHtml(
        normalizeGeneratedContent(markdown, { type: 'resume' }),
      ),
      markdownToEditorHtml(markdown),
    );
  });

  test('stores formatted HTML behind a backwards-compatible marker', () => {
    const stored = serializeRichDocument(
      '<h2>Experience</h2><p><strong>Built</strong> products</p>',
    );
    assert.equal(isRichDocument(stored), true);
    assert.equal(
      richDocumentToEditorHtml(stored),
      '<h2>Experience</h2><p><strong>Built</strong> products</p>',
    );
  });

  test('splits legacy line-oriented text and imported visual lines without splitting authored hard breaks', () => {
    assert.equal(
      richDocumentToEditorHtml(
        'First resume line\nSecond resume line\nThird resume line',
        { splitParagraphBreaks: true },
      ),
      '<p>First resume line</p><p>Second resume line</p><p>Third resume line</p>',
    );
    const stored = serializeRichDocument(
      '<p>First rich line<br>Second rich line<br>Third rich line</p>',
    );
    assert.equal(
      richDocumentToEditorHtml(stored, { splitParagraphBreaks: true }),
      '<p>First rich line<br>Second rich line<br>Third rich line</p>',
    );
    const imported = serializeRichDocument(
      '<p>First imported line<br>Second imported line<br>Third imported line</p>',
      { provenance: 'imported' },
    );
    assert.equal(isImportedRichDocument(imported), true);
    assert.equal(richDocumentProvenance(imported), 'imported');
    assert.equal(
      richDocumentToEditorHtml(imported, { splitParagraphBreaks: true }),
      '<p>First imported line</p><p>Second imported line</p><p>Third imported line</p>',
    );
  });

  test('preserves imported provenance when sanitizing stored rich HTML', () => {
    const imported = serializeRichDocument('<p>Imported<br>line</p>', {
      provenance: 'imported',
    });
    const sanitized = sanitizeRichDocument(imported);
    assert.equal(isImportedRichDocument(sanitized ?? ''), true);
    assert.equal(
      richDocumentToEditorHtml(sanitized ?? '', {
        splitParagraphBreaks: true,
      }),
      '<p>Imported</p><p>line</p>',
    );
  });

  test('keeps HTML empty paragraph placeholders as single imported paragraphs', () => {
    const imported = serializeRichDocument(
      '<p>Before</p><p><br></p><p><br></p><p>After</p>',
      { provenance: 'imported' },
    );
    assert.equal(
      richDocumentToEditorHtml(imported, { splitParagraphBreaks: true }),
      '<p>Before</p><p></p><p></p><p>After</p>',
    );
  });

  test('keeps mixed imported blank paragraphs, headings, and hard breaks ordered', () => {
    const imported = serializeRichDocument(
      '<h2>Experience</h2><p>Before the mixed gap</p><p> \t </p><p><br></p><p>After the gap<br>Continued on a hard break</p><h3>Next section</h3>',
      { provenance: 'imported' },
    );

    assert.equal(
      richDocumentToEditorHtml(imported, { splitParagraphBreaks: true }),
      '<h2>Experience</h2><p>Before the mixed gap</p><p></p><p></p><p>After the gap</p><p>Continued on a hard break</p><h3>Next section</h3>',
    );
    const normalized = serializeRichDocument(
      richDocumentToEditorHtml(imported, { splitParagraphBreaks: true }),
      { provenance: 'imported' },
    );
    assert.deepEqual(richDocumentToPlainText(normalized).split('\n'), [
      'Experience',
      'Before the mixed gap',
      '',
      '',
      'After the gap',
      'Continued on a hard break',
      'Next section',
    ]);
  });

  test('migrates legacy marked uploads without splitting authored legacy documents by default', () => {
    const legacyImported = `${RICH_DOCUMENT_PREFIX}
<p>Imported line one<br>Imported line two</p>`;
    assert.equal(
      richDocumentToEditorHtml(legacyImported, {
        splitParagraphBreaks: true,
      }),
      '<p>Imported line one<br>Imported line two</p>',
    );
    assert.equal(
      richDocumentToEditorHtml(legacyImported, {
        splitParagraphBreaks: true,
        legacyImported: true,
      }),
      '<p>Imported line one</p><p>Imported line two</p>',
    );
  });

  test('converts formatted content to ATS-safe visible text', () => {
    const stored = serializeRichDocument(
      '<h2>Experience</h2><p><strong>Built</strong> products<br>with <a href="https://example.com">measurable results</a>.</p><ul><li>Improved reliability</li></ul>',
    );
    assert.equal(
      richDocumentToPlainText(stored),
      'Experience\nBuilt products\nwith measurable results (https://example.com).\n- Improved reliability',
    );
  });

  test('preserves basic formatting in Markdown exports', () => {
    const stored = serializeRichDocument(
      '<h2>Experience</h2><p><strong>Built</strong> <em>reliable</em> products</p><ol><li>Improved <a href="https://example.com">delivery</a></li></ol>',
    );
    assert.equal(
      richDocumentToMarkdown(stored),
      '## Experience\n\n**Built** *reliable* products\n\n1. Improved [delivery](https://example.com)',
    );
  });

  test('preserves authored hard-break line structure in source conversions', () => {
    const stored = serializeRichDocument(
      '<p><strong>First line</strong><br><em>Second line</em><br><br>Third line</p><p>Next paragraph</p>',
    );

    assert.equal(
      richDocumentToPlainText(stored),
      'First line\nSecond line\n\nThird line\nNext paragraph',
    );
    assert.equal(
      richDocumentToMarkdown(stored),
      '**First line**\n*Second line*\n\nThird line\n\nNext paragraph',
    );
  });

  test('preserves nested list markers and indentation in Markdown exports', () => {
    const stored = serializeRichDocument(
      '<ul><li>Primary bullet<ul><li>Nested bullet</li></ul></li></ul><ol><li>Primary number<ol><li>Nested number</li></ol></li></ol>',
    );
    assert.equal(
      richDocumentToMarkdown(stored),
      '- Primary bullet\n  - Nested bullet\n\n1. Primary number\n  1. Nested number',
    );
  });

  test('preserves inline formatting and line-break indentation in nested Markdown items', () => {
    const stored = serializeRichDocument(
      '<ul><li>Primary <strong>bullet</strong><ul><li><a href="https://example.com/nested">Nested link</a> with <em>emphasis</em><br><strong>continued</strong></li></ul></li></ul><ol><li>Primary <em>number</em><ol><li><strong>Nested number</strong> with <a href="https://example.com/step">step link</a></li></ol></li></ol>',
    );
    assert.equal(
      richDocumentToMarkdown(stored),
      '- Primary **bullet**\n  - [Nested link](https://example.com/nested) with *emphasis*\n    **continued**\n\n1. Primary *number*\n  1. **Nested number** with [step link](https://example.com/step)',
    );
  });

  test('keeps rich formatting readable through three levels of mixed Markdown lists', () => {
    const stored = serializeRichDocument(
      '<ul><li>Level one <strong>bullet</strong><ol start="3"><li>Level two <a href="https://example.com/two">link</a> with <em>emphasis</em><br>Level two continuation<ul><li>Level three <strong>marker</strong> with <a href="https://example.com/three">link</a><br><em>Level three continuation</em></li><li>Another level three</li></ul></li><li>Another level two</li></ol></li></ul>',
    );
    assert.equal(
      richDocumentToMarkdown(stored),
      '- Level one **bullet**\n  3. Level two [link](https://example.com/two) with *emphasis*\n     Level two continuation\n    - Level three **marker** with [link](https://example.com/three)\n      *Level three continuation*\n    - Another level three\n  4. Another level two',
    );
  });

  test('escapes Markdown punctuation in deeply nested items and continuations', () => {
    const stored = serializeRichDocument(
      '<ul><li>Root<ul><li>Nested <strong>bold *marker*</strong> and [plain] _plain_ with <s>struck</s> and <a href="https://example.com/nested_(item)">linked [label]</a><br>Continuation `code` and #hash: <a href="https://example.com/continuation_(item)">read more</a><ul><li>Deep (value) !alert! +plus -dash 1. item<br><em>Deep _continuation_</em> <a href="https://example.com/deep_(item)">details</a></li></ul></li></ul></li></ul>',
    );
    assert.equal(
      richDocumentToMarkdown(stored),
      '- Root\n  - Nested **bold \\*marker\\*** and \\[plain\\] \\_plain\\_ with ~~struck~~ and [linked \\[label\\]](<https://example.com/nested_(item)>)\n    Continuation \\`code\\` and \\#hash\\: [read more](<https://example.com/continuation_(item)>)\n    - Deep \\(value\\) \\!alert\\! \\+plus \\-dash 1\\. item\n      *Deep \\_continuation\\_* [details](<https://example.com/deep_(item)>)',
    );
  });

  test('keeps nested punctuation-heavy link targets through a Markdown parser', () => {
    const stored = serializeRichDocument(
      '<ul><li>Root<ul><li>Nested <a href="https://example.com/nested_(item)">linked [label]</a><br>Continuation <a href="https://example.com/continuation_(item)">read more</a><ul><li>Deep <a href="https://example.com/deep_(item)">details</a></li></ul></li></ul></li></ul>',
    );
    const markdown = richDocumentToMarkdown(stored);
    const tokens = new MarkdownIt().parse(markdown, {});
    const links = tokens
      .flatMap((token) => token.children ?? [])
      .reduce<Array<{ href: string; label: string }>>(
        (found, token, index, children) => {
          if (token.type !== 'link_open') return found;
          const href = token.attrGet('href');
          const label = children[index + 1];
          if (href && label?.type === 'text') {
            found.push({ href, label: label.content });
          }
          return found;
        },
        [],
      );

    assert.deepEqual(links, [
      {
        href: 'https://example.com/nested_(item)',
        label: 'linked [label]',
      },
      {
        href: 'https://example.com/continuation_(item)',
        label: 'read more',
      },
      {
        href: 'https://example.com/deep_(item)',
        label: 'details',
      },
    ]);
  });

  test('preserves unusual URL delimiters in Markdown link destinations', () => {
    const stored = serializeRichDocument(
      '<p><a href="https://example.com/path&lt;angle&gt;">Angle target</a> <a href="https://example.com/path\\segment">Backslash target</a> <a href="https://example.com/path with spaces">Whitespace target</a></p>',
    );
    assert.equal(
      richDocumentToMarkdown(stored),
      '[Angle target](<https://example.com/path\\<angle\\>>) [Backslash target](<https://example.com/path\\\\segment>) [Whitespace target](<https://example.com/path with spaces>)',
    );
  });

  test('preserves custom ordered-list numbering in Markdown exports', () => {
    const stored = serializeRichDocument(
      '<ol start="4"><li>Fourth step</li><li>Fifth step</li></ol>',
    );
    assert.equal(
      richDocumentToMarkdown(stored),
      '4. Fourth step\n5. Fifth step',
    );
  });

  test('sanitizes unsafe markup and unsupported link schemes', () => {
    const stored = serializeRichDocument(
      '<h2 onclick="alert(1)">Profile</h2><script>steal()</script><p><a href="javascript:alert(1)">email</a> <a href="https://example.com">safe</a></p><iframe src="https://evil.test"></iframe>',
    );
    assert.equal(
      richDocumentToEditorHtml(stored),
      '<h2>Profile</h2><p>email <a href="https://example.com">safe</a></p>',
    );
    assert.equal(
      richDocumentToPlainText(stored),
      'Profile\nemail safe (https://example.com)',
    );
  });

  test('escapes malformed rich input without returning executable markup', () => {
    const html = sanitizeRichHtml(
      '<p>Consulting &amp; product</p><unknown><img src=x onerror=alert(1)>text</unknown>',
    );
    assert.equal(html, '<p>Consulting &amp; product</p>text');
    assert.equal(richDocumentToPlainText(serializeRichDocument('<p>one')), 'one');
  });
});
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createExportFile,
  downloadBlob,
  isExportCancelled,
  markdownFilename,
  sanitizeFilename,
  serializeMarkdown,
} from './export';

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
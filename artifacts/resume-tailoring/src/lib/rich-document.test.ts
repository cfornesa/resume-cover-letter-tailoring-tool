import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import {
  isRichDocument,
  plainTextToEditorHtml,
  richDocumentToEditorHtml,
  richDocumentToMarkdown,
  richDocumentToPlainText,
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

  test('preserves nested list markers and indentation in Markdown exports', () => {
    const stored = serializeRichDocument(
      '<ul><li>Primary bullet<ul><li>Nested bullet</li></ul></li></ul><ol><li>Primary number<ol><li>Nested number</li></ol></li></ol>',
    );
    assert.equal(
      richDocumentToMarkdown(stored),
      '- Primary bullet\n  - Nested bullet\n\n1. Primary number\n  1. Nested number',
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
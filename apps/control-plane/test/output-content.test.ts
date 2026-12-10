import { describe, expect, it } from 'vitest';
import { extractHtmlDocument } from '../src/lib/outputContent.js';

describe('extractHtmlDocument', () => {
  it('抽出带闭合围栏的 html 代码块', () => {
    const content = '## 结论\n\n已生成。\n\n```html\n<!DOCTYPE html>\n<html></html>\n```';
    expect(extractHtmlDocument(content)).toBe('<!DOCTYPE html>\n<html></html>');
  });

  it('抽出缺少闭合围栏的 html 代码块（真实模型常见）', () => {
    const content = '## 结论\n\n```html\n<!DOCTYPE html>\n<html><body>ok</body></html>';
    expect(extractHtmlDocument(content)).toBe('<!DOCTYPE html>\n<html><body>ok</body></html>');
  });

  it('没有围栏时原样返回', () => {
    expect(extractHtmlDocument('<!DOCTYPE html><html></html>')).toBe('<!DOCTYPE html><html></html>');
  });
});

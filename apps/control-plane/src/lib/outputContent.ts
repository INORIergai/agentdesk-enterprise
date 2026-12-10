/**
 * 模型常把 HTML 包在 Markdown 说明与 ```html 代码块里。写 .html 沙箱文件前抽出真正的文档，
 * 避免交付物面板打开是「一段 Markdown + HTML」；抽不到时原样返回，不丢内容。
 */
export function extractHtmlDocument(content: string): string {
  const open = content.match(/```(?:html)?[ \t]*\r?\n([\s\S]*)$/i);
  let body = open?.[1] ?? content;
  const close = body.lastIndexOf('```');
  if (close >= 0) body = body.slice(0, close);
  const trimmed = body.trim();
  return trimmed || content;
}

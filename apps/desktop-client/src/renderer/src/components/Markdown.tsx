import React from 'react';

/**
 * 极简 Markdown 渲染（交付物预览用）。只支持意见书/简报会用到的语法：
 * # / ## / ### 标题、- 无序列表、> 引用、**加粗**、`行内代码`、段落。
 * 通过 React 节点渲染，不使用 dangerouslySetInnerHTML。
 */

function renderInline(text: string, keyBase: string): React.ReactNode[] {
  const out: React.ReactNode[] = [];
  const re = /(\*\*[^*]+\*\*|`[^`]+`)/g;
  let last = 0;
  let m: RegExpExecArray | null;
  let i = 0;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index));
    const token = m[0];
    if (token.startsWith('**')) {
      out.push(
        <strong key={`${keyBase}-b${i}`} style={{ color: 'var(--text-primary)', fontWeight: 600 }}>
          {token.slice(2, -2)}
        </strong>,
      );
    } else {
      out.push(
        <code
          key={`${keyBase}-c${i}`}
          className="mono"
          style={{ background: 'var(--bg-subtle)', padding: '1px 4px', borderRadius: 4, fontSize: '0.92em' }}
        >
          {token.slice(1, -1)}
        </code>,
      );
    }
    last = m.index + token.length;
    i += 1;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

export function Markdown({ text }: { text: string }) {
  const lines = text.split('\n');
  const blocks: React.ReactNode[] = [];
  let list: string[] = [];

  const flushList = () => {
    if (!list.length) return;
    blocks.push(
      <ul key={`ul-${blocks.length}`} style={{ margin: '6px 0', paddingLeft: 20, listStyle: 'disc' }}>
        {list.map((li, idx) => (
          <li key={idx} style={{ margin: '3px 0' }}>
            {renderInline(li, `li-${blocks.length}-${idx}`)}
          </li>
        ))}
      </ul>,
    );
    list = [];
  };

  lines.forEach((raw, idx) => {
    const line = raw.replace(/\s+$/, '');
    if (/^- /.test(line)) {
      list.push(line.slice(2));
      return;
    }
    flushList();
    if (!line.trim()) return;
    if (/^### /.test(line)) {
      blocks.push(
        <h4 key={`h4-${idx}`} className="text-[13px] font-semibold" style={{ margin: '10px 0 4px', color: 'var(--text-primary)' }}>
          {renderInline(line.slice(4), `h4-${idx}`)}
        </h4>,
      );
    } else if (/^## /.test(line)) {
      blocks.push(
        <h3
          key={`h3-${idx}`}
          className="text-[14px] font-semibold"
          style={{ margin: '14px 0 6px', paddingTop: 10, borderTop: '1px solid var(--border)', color: 'var(--text-primary)' }}
        >
          {renderInline(line.slice(3), `h3-${idx}`)}
        </h3>,
      );
    } else if (/^# /.test(line)) {
      blocks.push(
        <h2 key={`h2-${idx}`} className="text-[17px] font-semibold" style={{ margin: '0 0 8px', color: 'var(--text-primary)' }}>
          {renderInline(line.slice(2), `h2-${idx}`)}
        </h2>,
      );
    } else if (/^> /.test(line)) {
      blocks.push(
        <p
          key={`q-${idx}`}
          className="text-[12px]"
          style={{ margin: '10px 0 0', paddingTop: 8, borderTop: '1px solid var(--border)', color: 'var(--text-muted)' }}
        >
          {renderInline(line.slice(2), `q-${idx}`)}
        </p>,
      );
    } else if (/^\*\*[^*]+\*\*$/.test(line)) {
      blocks.push(
        <p
          key={`lead-${idx}`}
          className="text-[13.5px] font-semibold"
          style={{ margin: '8px 0', paddingLeft: 12, borderLeft: '2px solid var(--accent)', color: 'var(--text-primary)' }}
        >
          {renderInline(line.slice(2, -2), `lead-${idx}`)}
        </p>,
      );
    } else {
      blocks.push(
        <p key={`p-${idx}`} style={{ margin: '6px 0' }}>
          {renderInline(line, `p-${idx}`)}
        </p>,
      );
    }
  });
  flushList();

  return (
    <div className="md-view text-[13px]" style={{ color: 'var(--text-secondary)', lineHeight: 1.7 }}>
      {blocks}
    </div>
  );
}

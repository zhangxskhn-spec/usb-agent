import { Check, Copy } from '@phosphor-icons/react';
import { Fragment, useState } from 'react';

function CodeBlock({ lang, code }: { lang: string; code: string }) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch { /* ignore */ }
  };

  return (
    <div className="my-2.5 overflow-hidden rounded-xl border border-border/70 bg-muted/40 xz-selectable">
      <div className="flex items-center justify-between border-b border-border/60 px-3 py-1.5 text-[11px] text-muted-foreground">
        <span className="font-mono">{lang || 'text'}</span>
        <button
          type="button"
          onClick={handleCopy}
          className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-muted-foreground hover:bg-muted hover:text-foreground transition-colors cursor-pointer bg-transparent border-0"
        >
          {copied ? <Check size={12} className="text-status-success" /> : <Copy size={12} />}
          <span>{copied ? '已复制' : '复制'}</span>
        </button>
      </div>
      <pre className="m-0 overflow-x-auto p-3 font-mono text-[12.5px] leading-relaxed text-foreground/90 xz-selectable">
        <code>{code}</code>
      </pre>
    </div>
  );
}

function renderInline(text: string): React.ReactNode[] {
  const nodes: React.ReactNode[] = [];
  const re = /(`[^`\n]+`|\*\*[^*\n]+\*\*|~~[^~\n]+~~|\*[^*\n]+\*|\[[^\]]+\]\(https?:\/\/[^)\s]+\))/g;
  let last = 0;
  let m: RegExpExecArray | null;
  let key = 0;

  while ((m = re.exec(text)) !== null) {
    if (m.index > last) nodes.push(<Fragment key={key++}>{text.slice(last, m.index)}</Fragment>);
    const tok = m[0];
    if (tok.startsWith('`')) {
      nodes.push(
        <code
          key={key++}
          className="rounded-md border border-border/60 bg-muted/60 px-1.5 py-0.5 font-mono text-[12.5px]"
        >
          {tok.slice(1, -1)}
        </code>,
      );
    } else if (tok.startsWith('**')) {
      nodes.push(<strong key={key++} className="font-semibold text-foreground">{tok.slice(2, -2)}</strong>);
    } else if (tok.startsWith('~~')) {
      nodes.push(<del key={key++} className="text-muted-foreground">{tok.slice(2, -2)}</del>);
    } else if (tok.startsWith('*')) {
      nodes.push(<em key={key++} className="italic">{tok.slice(1, -1)}</em>);
    } else if (tok.startsWith('[')) {
      const lm = tok.match(/^\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)$/);
      if (lm) {
        nodes.push(
          <a
            key={key++}
            href={lm[2]}
            target="_blank"
            rel="noopener noreferrer"
            className="underline underline-offset-2 text-foreground hover:opacity-75"
          >
            {lm[1]}
          </a>,
        );
      } else {
        nodes.push(<Fragment key={key++}>{tok}</Fragment>);
      }
    }
    last = re.lastIndex;
  }
  if (last < text.length) nodes.push(<Fragment key={key++}>{text.slice(last)}</Fragment>);
  return nodes;
}

function splitTableRow(line: string): string[] {
  const trimmed = line.trim().replace(/^\|/, '').replace(/\|$/, '');
  return trimmed.split('|').map((cell) => cell.trim());
}

function isTableSeparator(line: string): boolean {
  const t = line.trim();
  if (!t.includes('-')) return false;
  const cells = splitTableRow(t);
  return cells.length > 0 && cells.every((c) => /^:?-{2,}:?$/.test(c));
}

function parseTableAlign(line: string): Array<'left' | 'center' | 'right'> {
  return splitTableRow(line).map((c) => {
    if (c.startsWith(':') && c.endsWith(':')) return 'center';
    if (c.endsWith(':')) return 'right';
    return 'left';
  });
}

function renderTextSegment(body: string, segKey: number): React.ReactNode[] {
  const lines = body.split(/\r?\n/);
  const out: React.ReactNode[] = [];
  let i = 0;

  while (i < lines.length) {
    const raw = lines[i];
    const trimmed = raw.trim();

    if (!trimmed) {
      i++;
      continue;
    }

    // 标题 # / ## / ### / ####（无需强制双空行）
    const hm = trimmed.match(/^(#{1,4})\s+(.+)$/);
    if (hm) {
      const level = hm[1].length;
      const cls =
        level === 1
          ? 'text-[17px] font-semibold mt-4 mb-1 text-foreground'
          : level === 2
            ? 'text-[15.5px] font-semibold mt-3.5 mb-1 text-foreground'
            : level === 3
              ? 'text-[14.5px] font-semibold mt-2.5 mb-0.5 text-foreground'
              : 'text-[13.5px] font-semibold mt-2 mb-0.5 text-foreground/90';
      out.push(<div key={`${segKey}-h-${i}`} className={cls}>{renderInline(hm[2])}</div>);
      i++;
      continue;
    }

    // 分割线
    if (/^(?:---+|\*\*\*+)$/.test(trimmed)) {
      out.push(<hr key={`${segKey}-hr-${i}`} className="my-3 border-0 border-t border-border" />);
      i++;
      continue;
    }

    // GFM 表格（表头行 + 分隔行 + 数据行）
    if (trimmed.includes('|') && i + 1 < lines.length && isTableSeparator(lines[i + 1])) {
      const headers = splitTableRow(trimmed);
      const aligns = parseTableAlign(lines[i + 1]);
      const rows: string[][] = [];
      let j = i + 2;
      while (j < lines.length && lines[j].trim() && lines[j].includes('|')) {
        rows.push(splitTableRow(lines[j]));
        j++;
      }
      out.push(
        <div
          key={`${segKey}-tbl-${i}`}
          className="my-2.5 overflow-x-auto rounded-xl border border-border/75 bg-background"
        >
          <table className="w-full border-collapse text-[13px]">
            <thead>
              <tr className="border-b border-border/75 bg-muted/45">
                {headers.map((h, ci) => (
                  <th
                    key={ci}
                    style={{ textAlign: aligns[ci] || 'left' }}
                    className="px-3 py-2 font-medium text-foreground/90 whitespace-nowrap"
                  >
                    {renderInline(h)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row, ri) => (
                <tr key={ri} className="border-b border-border/50 last:border-b-0 hover:bg-muted/20 transition-colors">
                  {headers.map((_, ci) => (
                    <td
                      key={ci}
                      style={{ textAlign: aligns[ci] || 'left' }}
                      className="px-3 py-2 text-foreground/85 align-top"
                    >
                      {renderInline(row[ci] ?? '')}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>,
      );
      i = j;
      continue;
    }

    // 引用块
    if (trimmed.startsWith('>')) {
      const quoteLines: string[] = [];
      const start = i;
      while (i < lines.length && lines[i].trim().startsWith('>')) {
        quoteLines.push(lines[i].trim().replace(/^>\s?/, ''));
        i++;
      }
      out.push(
        <blockquote
          key={`${segKey}-q-${start}`}
          className="m-0 border-l-2 border-border pl-3 py-0.5 text-[13.5px] text-muted-foreground space-y-0.5"
        >
          {quoteLines.map((ql, qi) => <div key={qi}>{renderInline(ql)}</div>)}
        </blockquote>,
      );
      continue;
    }

    // 无序列表
    if (/^[-*•]\s+/.test(trimmed)) {
      const items: string[] = [];
      const start = i;
      while (i < lines.length && /^[-*•]\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^[-*•]\s+/, ''));
        i++;
      }
      out.push(
        <ul key={`${segKey}-ul-${start}`} className="my-1 pl-5 list-disc space-y-1">
          {items.map((it, li) => <li key={li}>{renderInline(it)}</li>)}
        </ul>,
      );
      continue;
    }

    // 有序列表
    if (/^\d+\.\s+/.test(trimmed)) {
      const items: string[] = [];
      const start = i;
      while (i < lines.length && /^\d+\.\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^\d+\.\s+/, ''));
        i++;
      }
      out.push(
        <ol key={`${segKey}-ol-${start}`} className="my-1 pl-5 list-decimal space-y-1">
          {items.map((it, li) => <li key={li}>{renderInline(it)}</li>)}
        </ol>,
      );
      continue;
    }

    // 普通段落（遇到空行、标题、表格、列表、引用或分割线即收口）
    const paraLines: string[] = [];
    const start = i;
    while (i < lines.length) {
      const cur = lines[i].trim();
      if (!cur) break;
      if (
        /^(#{1,4})\s+/.test(cur) ||
        /^(?:---+|\*\*\*+)$/.test(cur) ||
        cur.startsWith('>') ||
        /^[-*•]\s+/.test(cur) ||
        /^\d+\.\s+/.test(cur) ||
        (cur.includes('|') && i + 1 < lines.length && isTableSeparator(lines[i + 1]))
      ) {
        break;
      }
      paraLines.push(lines[i]);
      i++;
    }
    if (paraLines.length) {
      out.push(
        <p key={`${segKey}-p-${start}`} className="m-0 whitespace-pre-wrap">
          {paraLines.map((pl, pi) => (
            <Fragment key={pi}>
              {pi > 0 && <br />}
              {renderInline(pl)}
            </Fragment>
          ))}
        </p>,
      );
    } else {
      i++;
    }
  }

  return out;
}

export function MarkdownView({ text }: { text: string }) {
  if (!text) return null;

  const segments: Array<{ kind: 'text' | 'code'; lang?: string; body: string }> = [];
  const fenceRe = /```([a-zA-Z0-9_-]*)\r?\n([\s\S]*?)```/g;
  let cursor = 0;
  let match: RegExpExecArray | null;

  while ((match = fenceRe.exec(text)) !== null) {
    if (match.index > cursor) segments.push({ kind: 'text', body: text.slice(cursor, match.index) });
    segments.push({ kind: 'code', lang: match[1] || '', body: match[2].replace(/\n$/, '') });
    cursor = fenceRe.lastIndex;
  }
  if (cursor < text.length) segments.push({ kind: 'text', body: text.slice(cursor) });

  return (
    <div className="space-y-2.5 xz-selectable break-words text-[14px] leading-[1.72] text-foreground/95">
      {segments.map((seg, sIdx) => {
        if (seg.kind === 'code') return <CodeBlock key={sIdx} lang={seg.lang || ''} code={seg.body} />;
        return <Fragment key={sIdx}>{renderTextSegment(seg.body, sIdx)}</Fragment>;
      })}
    </div>
  );
}

// Minimal, safe Markdown for Claude's answers: headings, lists, code fences,
// inline code and bold. No HTML injection: everything renders as React text.

import { Fragment, type ReactNode } from "react";

function inline(text: string, key: string): ReactNode[] {
  const out: ReactNode[] = [];
  const re = /(`[^`\n]+`|\*\*[^*\n]+\*\*)/g;
  let last = 0;
  let m: RegExpExecArray | null;
  let i = 0;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index));
    const tok = m[0];
    out.push(tok.startsWith("`") ? <code key={`${key}-${i++}`}>{tok.slice(1, -1)}</code> : <strong key={`${key}-${i++}`}>{tok.slice(2, -2)}</strong>);
    last = m.index + tok.length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

export function Markdown({ text }: { text: string }) {
  const parts = text.split(/```[\w-]*\n?/);
  return (
    <>
      {parts.map((part, pi) =>
        pi % 2 === 1 ? (
          <pre key={pi}>{part.replace(/\n$/, "")}</pre>
        ) : (
          <Fragment key={pi}>
            {part.split("\n").map((line, li) => {
              const k = `${pi}-${li}`;
              const h = /^(#{1,4})\s+(.*)$/.exec(line);
              if (h) return h[1].length <= 2 ? <h3 key={k}>{inline(h[2], k)}</h3> : <h4 key={k}>{inline(h[2], k)}</h4>;
              const li_ = /^\s*[-*]\s+(.*)$/.exec(line);
              if (li_) return <div key={k}>• {inline(li_[1], k)}</div>;
              return <div key={k}>{line === "" ? " " : inline(line, k)}</div>;
            })}
          </Fragment>
        ),
      )}
    </>
  );
}

import { Fragment, type ReactNode } from 'react';

// **vet**, also when the model forgets one closing star (**vet*), and *schuin*.
const INLINE = /\*\*([^*\n]+?)\*{1,2}|\*([^*\s][^*\n]*?)\*/g;

/** Soipie's light Markdown as React: bold, italic and "* " / "- " bullets. Stray stars are dropped. */
export function richText(content: string): ReactNode {
  const lines = content.split('\n').map((line) => line.replace(/^(\s*)[*-]\s+/, '$1• '));
  return lines.map((line, i) => (
    <Fragment key={i}>
      {i > 0 && '\n'}
      {inline(line)}
    </Fragment>
  ));
}

function inline(line: string): ReactNode[] {
  const out: ReactNode[] = [];
  let last = 0;
  for (const m of line.matchAll(INLINE)) {
    out.push(clean(line.slice(last, m.index)));
    out.push(m[1] !== undefined ? <strong key={m.index}>{m[1]}</strong> : <em key={m.index}>{m[2]}</em>);
    last = m.index! + m[0].length;
  }
  out.push(clean(line.slice(last)));
  return out.filter((n) => n !== '');
}

const clean = (s: string) => s.replace(/\*{2,}/g, '');

import Link from 'next/link';
import { Fragment } from 'react';
import type { Source } from '@/lib/ask/agent';
import { previewParts, type SourceFocus, sourceHref } from '@/lib/ask/focus';
import { episodeLabel, groupBlocks, type LabeledBlock } from '@/lib/ask/render';
import { formatTimestamp } from '@/lib/summary';

// An answer and its passages as /ask shows them, shared with a shared answer's page (/a/<code>)

export function Preview({ s, f }: { s: Source; f: SourceFocus | undefined }) {
  const p = previewParts(s.text, f);
  return (
    <span className="x">
      {s.label && `${s.label}：`}
      {p.before}
      {p.words && <mark>{p.words}</mark>}
      {p.after}
    </span>
  );
}

export function AnswerBlocks({ blocks, sources, focus }: { blocks: LabeledBlock[]; sources: Record<number, Source>; focus: Map<number, SourceFocus> }) {
  const groups = groupBlocks(blocks);
  // Each line that cites something opens with its sources' episodes (labelBlocks)
  const parts = (b: LabeledBlock) => [
    b.eps.length > 0 && (
      <span key="ep" className="eplabel">
        {episodeLabel(b.eps)}
      </span>
    ),
    ...b.parts.map((p, i) => {
      if (p.kind === 'text') return <Fragment key={i}>{p.text}</Fragment>;
      if (p.kind === 'bold') return <b key={i}>{p.text}</b>;
      const s = sources[p.n]!;
      return (
        <Link key={i} className="cite" href={sourceHref(s, focus.get(p.n))} aria-label={`出處 ${p.n}：EP${s.ep} ${formatTimestamp(s.t)}`}>
          {p.n}
        </Link>
      );
    }),
  ];
  return groups.map((g, i) =>
    g.kind === 'ul' ? (
      <ul key={i}>
        {g.items.map((b, j) => (
          <li key={j}>{parts(b)}</li>
        ))}
      </ul>
    ) : (
      <p key={i}>{parts(g.items[0]!)}</p>
    ),
  );
}

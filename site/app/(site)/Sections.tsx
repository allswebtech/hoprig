// The rest of the landing page, from site/content/index.md as it stands: each "## " part is a band of its own (what
// Hoprig does, who it is for, how it works, the comparison, questions and answers, start now), rendered by the
// site's own Markdown code (lib/markdown.mjs, whose raw-HTML rules hold here too). Its parts `<!-- install -->` and
// `<!-- usecases -->` become the install line and the use-case cards, `<!-- proof -->` the proof line
// (lib/proof.mjs: the stars read at build time, each fact dated), and `<!-- chain -->` the steps of Why Hoprig's
// second reason as numbered chips (lib/why.mjs, the list /why/ shows in full).
import type { ReactNode } from 'react';
import { InstallLines } from '../../design';
import { escapeHtml, renderMarkdown } from '../../lib/markdown.mjs';
import { INSTALLS } from '../../lib/seo.mjs';
import { linkItems } from '../../lib/pages.mjs';
import { proofParts } from '../../lib/proof.mjs';
import { CHAIN, chainNote } from '../../lib/why.mjs';
import { useCaseGroups } from './content';

// The landing page shows each group's first cards; /use-cases/ shows them all.
const SHOWN = 3;

type Band = { id: string; title: string; md: string };

/** The body's "## " parts, in order (what comes before the first is the first screen's, above). */
export function bands(body: string): Band[] {
  return body.split(/^(?=## )/m).slice(1).map((part) => {
    const title = /^## (.*)$/m.exec(part)![1].trim();
    const { headings } = renderMarkdown(`## ${title}`);
    return { id: headings[0]?.id || title.toLowerCase().replace(/[^a-z0-9]+/g, '-'), title, md: part.replace(/^## .*\n/, '') };
  });
}

function UseCaseCards() {
  return (
    <div className="usecase-groups">
      {useCaseGroups().map((g) => (
        <section key={g.id} className="usecase-group" aria-labelledby={`group-${g.id}`}>
          <h3 id={`group-${g.id}`} className="group-title">{g.name}</h3>
          <ul className="cards cards-3 usecases">
            {g.cases.slice(0, SHOWN).map((u) => (
              <li key={u.url}>
                <a className="card" href={u.url}>
                  <p className="who">{u.who}{u.coming ? <span className="badge">Coming</span> : null}</p>
                  <h4>{u.title}</h4>
                  <p>{u.short}</p>
                </a>
              </li>
            ))}
          </ul>
          <p className="group-all"><a href={`/use-cases/#${g.id}`}>{`All ${g.cases.length}: ${g.name.toLowerCase()}`}</a></p>
        </section>
      ))}
    </div>
  );
}

function Proof({ data }: { data: Record<string, unknown> }) {
  const parts = proofParts(data);
  return (
    <p className="proof" aria-label="Facts about Hoprig">
      {parts.map((p, i) => (
        <span key={p.text}>
          {i ? <span className="proof-dot" aria-hidden="true"> · </span> : null}
          {p.href ? <a href={p.href}>{p.text}</a> : p.text}
        </span>
      ))}
    </p>
  );
}

function Html({ html }: { html: string }) {
  return html.trim() ? <div className="prose" dangerouslySetInnerHTML={{ __html: linkItems(html) }} /> : null;
}

// The chain sits inside the reasons' cards, so it is HTML in their HTML (a part of its own would cut their markup).
const chainHtml = () => `<p class="chain-note">${escapeHtml(chainNote())}</p><ol class="chain" aria-label="The steps, in order">${CHAIN.map((s, i) => `<li><span class="chain-n" aria-hidden="true">${i + 1}</span><span>${escapeHtml(s.short)}</span></li>`).join('')}</ol>`;

function bandBody(md: string, n: number, data: Record<string, unknown>): ReactNode[] {
  const marked = md.replace(/^<!--[ \t]*(install|usecases|proof|chain)[ \t]*-->[ \t]*$/gm, (_, name) => `@@${name}@@`);
  const { html: rendered } = renderMarkdown(marked, { copy: 'site' });
  const raw = rendered.replace(/<p>@@chain@@<\/p>/g, chainHtml);
  // The renderer gives a question and its answer as siblings: each pair becomes one card.
  const html = raw.replace(/<div class="faq">([\s\S]*?)<\/div>/, (_, inner: string) => `<div class="faq">${inner.split(/(?=<h3\b)/).filter((q) => q.trim()).map((q) => `<div class="faq-item">${q}</div>`).join('')}</div>`);
  return html.split(/<p>@@(install|usecases|proof)@@<\/p>/).map((part, i) => {
    if (i % 2 === 0) return <Html key={i} html={part} />;
    if (part === 'proof') return <Proof key={i} data={data} />;
    return part === 'install' ? <InstallLines key={i} systems={INSTALLS} id={`install-${n}`} /> : <UseCaseCards key={i} />;
  });
}

export function Sections({ body, data, after }: { body: string; data: Record<string, unknown>; after: Record<string, ReactNode> }) {
  return (
    <>
      {bands(body).map((b, n) => (
        <div key={b.id}>
          <section className={`band band-${b.id}`} aria-labelledby={b.id}>
            <div className="wrap">
              <h2 id={b.id} className="t-h2 band-title">{b.title}</h2>
              {bandBody(b.md, n, data)}
            </div>
          </section>
          {after[b.id] ?? null}
        </div>
      ))}
    </>
  );
}

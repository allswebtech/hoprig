// Why Hoprig: the three reasons' lines and the chain of the second, from an idea or a product you admire to a product
// live on your own domain. One list for the landing page (its chips, Sections.tsx) and for /why/ and the Markdown
// twins (the part `<!-- chain -->`, pages.mjs), so the two cannot name other steps. Its steps are the new-project
// skill's, in its order (test/site/why.test.mjs holds them to its use-case page).

/** The reasons' lines, as the headings of the landing page's Why Hoprig and of /why/ say them. */
export const PILLARS = [
  'Coding done right, and proven',
  'From an idea to a product live on your own domain',
  'The right model and effort for each part of the work',
];

/**
 * Each step: `lead` (its bold start, the skill's own words), `short` (the chip on the landing page; starts with the
 * lead), `rest` (what follows the lead on /why/), `named` (runs only when the brief names a product to learn from).
 */
export const CHAIN = [
  { lead: 'Studies products like yours', named: true, short: 'Studies products like yours', rest: ', from public sources only: their public pages, screenshots, store listings and docs. It maps their screens, flows, components and data model.' },
  { lead: 'Plans', short: 'Plans the stack, schema and API', rest: ' the stack, the database schema and the API.' },
  { lead: 'Sets the design', short: 'Sets the design as tokens', rest: ': colours, type, spacing and components, as tokens, with your own assets.' },
  { lead: 'Builds your app screen by screen', short: 'Builds your app screen by screen', rest: ' from that map.' },
  { lead: 'Adds', short: 'Adds sign-in, data and payments', rest: ' sign-in, the database, payments and integrations.' },
  { lead: 'Clicks through every flow', short: 'Clicks through every flow', rest: ' in a browser and fixes the bugs it finds.' },
  { lead: 'Compares', named: true, short: 'Compares, with a parity score', rest: ' your version with the product it studied: a parity score, and what is still missing.' },
  { lead: "Reads what that product's users complain about", named: true, short: "Reads what that product's users complain about", rest: ' in real public reviews, and turns it into fixes and an angle for your version.' },
  { lead: 'Names and brands your version', short: 'Names and brands your version', rest: ' so it is yours: its own name, words and look, nothing copied.' },
  { lead: 'Writes the launch pages', short: 'Writes the launch pages', rest: ': a landing page, a page with the prices, and the App Store and Google Play listing.' },
  { lead: 'Ships it live on your own domain', short: 'Ships it live on your own domain', rest: ', with HTTPS, on the hosting you name.' },
];

const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

/** The one line said before the chain wherever it is shown: which steps need a named product, from the steps. */
export const chainNote = () => {
  const n = CHAIN.flatMap((s, i) => (s.named ? [i + 1] : []));
  return `Steps ${n.slice(0, -1).join(', ')} and ${n.at(-1)} run only when you name a product to learn from.`;
};

/** The chain in full, for /why/ (HTML) and every Markdown twin. */
export const chainPart = () => ({
  html: `<p class="chain-note">${esc(chainNote())}</p><ol class="chain-full" data-chain>${CHAIN.map((s) => `<li><strong>${esc(s.lead)}</strong>${esc(s.rest)}</li>`).join('')}</ol>`,
  md: `${chainNote()}\n\n` + CHAIN.map((s, i) => `${i + 1}. **${s.lead}**${s.rest}`).join('\n'),
});

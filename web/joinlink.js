// Linking computers that cannot reach each other (a computer at home behind a router): the other computer connects
// out to the main one and stays connected (src/machines/link.mjs). On the main one: the one line to paste (its
// address from anywhere and a one-time code, src/machines/joinline.mjs). On the other one: "Link to my main", one
// paste field, and once it is linked, to which computer, whether it is connected, and Leave. Part of Computers.
import { APP_NAME, COMMAND } from './brand.js';
import { icon } from './icons.js';
import { api, btn, confirmSheet, copyText, fill, h, link, openSheet, toast } from './lib.js';
import { errorBox, field, okBox, panel, steps } from './shell.js';
import { store } from './store.js';

export const busy = (text) => h('div.inline-busy', h('div.spinner.small', { 'aria-hidden': 'true' }), h('span', text));
export const cmdLine = (cmd) => h('div.cmdline', h('code', cmd), btn('icon ghost', { icon: 'copy', title: 'Copy', onclick: async () => toast((await copyText(cmd)) ? 'Copied' : 'Select and copy it by hand') }));
const since = (t) => (t ? `connected since ${new Date(t).toLocaleString([], { dateStyle: 'short', timeStyle: 'short' })}` : 'connected');

/**
 * How one link to a main computer is, in words: the line under its name, the mark, its colour, and whether the step is
 * to link again. A link the main computer's new certificate stopped never comes back by itself (MACHINESREST-10):
 * it says Stopped and the step, never Reconnecting. A new line from there replaces this link on both sides.
 */
export function joinState(j) {
  const way = j.via === 'link' ? 'Direct link' : 'SSH';
  if (j.state === 'up') return { sub: `${way} · ${since(j.upSince)} · shown there as "${j.name}"`, pill: 'Connected', kind: 'ok', again: false, leave: null };
  // `leave`: what the Leave sheet adds. A stopped link cannot tell the main computer it leaves (MACHINESREST-15).
  if (j.stopped === 'certificate') return { sub: `${way} · Stopped: the main computer's certificate changed, so nothing is sent to it. Show the line to paste there again, then press Link again here and paste it.`, pill: 'Stopped', kind: 'bad', again: true, leave: 'The main computer cannot be told now: it keeps this computer in its list until it is removed there. Link again instead keeps one entry there.' };
  if (j.state === 'starting') return { sub: `${way} · Connecting…`, pill: 'Reconnecting', kind: 'off', again: false, leave: null };
  return { sub: `${way} · Reconnecting…${j.error ? ` (${j.error})` : ''}`, pill: 'Reconnecting', kind: 'off', again: false, leave: null };
}

/**
 * What a Leave says once done (`r`: the answer of ~/api/joins/<id>/leave). The main computer told: a toast. Not told:
 * a sheet that stays until read, with the step there, since it still lists this computer (MACHINESREST-15).
 */
export function leftWords(r) {
  if (r.hubForgot) return { sheet: false, text: `Left ${r.hub}.` };
  const as = r.name ? ` as "${r.name}"` : '';
  return { sheet: true, text: `This computer no longer connects to ${r.hub}, and ${r.hub} can no longer reach it. ${r.hub} could not be told, so it still lists this computer${as}. On ${r.hub}: Computers → ${r.name || 'this computer'} → Advanced → Remove from this list.` };
}

/** The computers this one is linked to (GET ~/api/joins), each with its state and Leave; `changed()` after a Leave. */
function joinRows(joined, changed) {
  // The main one's name and the line with this computer's name there wrap and keep the row's width: the state and
  // Leave go under them (style.css .mrow), so on a phone the text is never squeezed to a word a line.
  return h('div.rows.cp-tap', joined.map((j) => { const st = joinState(j); return h('div.row.static.col.mrow',
    h('div.mrow-top',
      h('span.row-icon', icon('cpu')),
      h('span.row-main.cp-wrap',
        h('span.row-title', j.hub),
        h('span.row-sub', st.sub))),
    h('div.mrow-actions',
    h(`span.pill.ms-${st.kind}`, h('span.dot'), st.pill),
    st.again ? btn('small primary', { icon: 'swap', label: 'Link again', onclick: async () => {
      if (await linkToMainSheet()) changed();
    } }) : null,
    btn('small ghost', { icon: 'trash', label: 'Leave', onclick: async () => {
      if (!(await confirmSheet({ title: `Leave ${j.hub}?`, text: st.leave || `${j.hub} stops showing this computer and can no longer reach it.`, ok: 'Leave', danger: true }))) return;
      try {
        const said = leftWords({ hub: j.hub, ...(await api(`~/api/joins/${j.id}/leave`, {})) });
        changed();
        if (said.sheet) await openSheet({ title: `Left ${j.hub}` }, (close) => [h('p.sheet-text', said.text), h('div.sheet-actions', h('button.btn.primary', { type: 'button', autofocus: true, onclick: () => close(true) }, 'OK'))]);
        else toast(said.text);
      } catch (e) {
        toast(e, { kind: 'error' });
      }
    } }))); }));
}

/**
 * Computers, while the list holds only this computer: linked to a main one already (to which, connected or not, Leave),
 * or the button that links it. `joined`: GET ~/api/joins's list; `changed()` after a Leave or a new link.
 */
export function mainLinkCard(joined, changed) {
  if (joined.length) {
    return panel({ icon: 'swap', title: `Linked to your main ${APP_NAME}`, desc: 'That computer shows this one and its sessions. Leave ends it.' }, joinRows(joined, changed));
  }
  return panel({ icon: 'swap', title: `Is your main ${APP_NAME} on another computer?`, desc: 'Link this one to it: the main one then shows this computer and its sessions. Nothing to open on any router.' },
    h('div.savebar.start.cp-tap', btn('secondary', { icon: 'swap', label: `Link to my main ${APP_NAME}`, onclick: async () => {
      if (await linkToMainSheet()) changed();
    } })));
}

// Where Hoprig is installed from (the site's install page): the other computer needs Hoprig before it can link.
// The dashboard's page cannot read site/lib/sources.mjs: test/server/web-joinlink.test.mjs holds it to its SITE.
export const INSTALL_PAGE = 'https://www.hoprig.com/docs/install/';

// A line whose text can change (a fingerprint added on the page): the copy button copies what is shown.
function liveLine(text) {
  const code = h('code', text);
  const el = h('div.cmdline', code, btn('icon ghost', { icon: 'copy', title: 'Copy', onclick: async () => toast((await copyText(code.textContent)) ? 'Copied' : 'Select and copy it by hand') }));
  return { el, set: (t) => fill(code, t) };
}
const PIN_RE = /^sha256:[A-Za-z0-9_-]{43}$/;

/**
 * The steps beside the line to paste: Hoprig on the other computer first (with the install page), then its page way
 * and the line, then wait. The fingerprint's note and the terminal command are under a closed "For the terminal":
 * the page way is the one a person follows. `c`: the code's answer (line, note), `cmd` the whole command, `until` the time.
 * A line at this computer's own address whose certificate it could not check (`c.certificate` 'unknown') says so beside
 * the line, with a field that adds the fingerprint to both lines (MACHINESREST-11).
 */
export function pasteSteps(c, cmd, until) {
  const line = liveLine(c.line);
  const term = liveLine(cmd);
  const unsure = c.certificate === 'unknown' && c.via === 'set' && !c.fingerprint;
  let check = null;
  if (unsure) {
    const said = h('span.hint', { role: 'status' });
    const pinIn = h('input.field.mono', { placeholder: 'sha256:…', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', maxlength: 80, 'aria-label': 'Fingerprint of this computer\'s certificate authority',
      oninput: () => {
        const pin = String(pinIn.value || '').trim();
        const ok = PIN_RE.test(pin);
        line.set(ok ? `${c.line}&fingerprint=${pin}` : c.line);
        term.set(ok ? `${cmd} --fingerprint ${pin}` : cmd);
        fill(said, ok ? 'Added to the line above.' : pin ? 'A fingerprint is sha256: followed by 43 letters, digits, - or _.' : '');
      } });
    check = h('div.stack',
      h('p.banner.warn', icon('alert', { size: 18 }), h('span', `This computer could not check its own certificate (${c.why || 'no reason given'}). If the other computer refuses the line because the certificate is not trusted, add the fingerprint of this computer's certificate authority here; it is shown in a terminal here by: ${COMMAND} machines fingerprint`)),
      field('Fingerprint (if needed)', pinIn), said);
  }
  return [
    [h('strong', `Install ${APP_NAME} on the other computer first, if it is not there yet.`),
      h('span.hint', 'It takes one line: ', h('a', { href: INSTALL_PAGE, target: '_blank', rel: 'noopener noreferrer' }, `how to install ${APP_NAME}`), '.')],
    [h('strong', `On the other computer, open its ${APP_NAME}: Computers → Link to my main ${APP_NAME}, and paste this line:`), line.el, ...(check ? [check] : []),
      h('details.adv.cp-fold', h('summary', 'For the terminal'),
        c.note ? h('p.hint', c.note) : null,
        h('p.hint', 'Or type this in a terminal there:'), term.el)],
    [h('strong', 'Wait here.'), h('span.hint', `This page shows when it is connected. The line works once, until ${until}.`)],
  ];
}

// The line shown last in this tab, while it still works: its code's id and when it ends (never the code itself), so a
// reload comes back to the waiting state instead of an empty page and a second code.
const WAITING_KEY = 'hoprig:link-wait';
export function waitingCode(now = Date.now()) {
  try {
    const w = JSON.parse(sessionStorage.getItem(WAITING_KEY) || 'null');
    if (w && typeof w.id === 'string' && Number(w.expires) > now) return w;
    sessionStorage.removeItem(WAITING_KEY);
  } catch {
    /* no storage: nothing kept */
  }
  return null;
}
function keepWaiting(c) {
  try {
    if (c) sessionStorage.setItem(WAITING_KEY, JSON.stringify({ id: c.id, expires: c.expires }));
    else sessionStorage.removeItem(WAITING_KEY);
  } catch {
    /* no storage: a reload forgets it */
  }
}

// ---- (b) it connects by itself: a one-time code to type there (link.mjs) ----
export function byCode(isAlive) {
  const box = h('div', { role: 'status' });
  let timer = null;
  const untilOf = (c) => new Date(c.expires).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  // Asks until the other computer used the code or it expired; `again` draws the line once more (a new code).
  const watch = (c) => {
    const poll = async () => {
      if (!isAlive()) return;
      try {
        const st = await api(`~/api/links/code?id=${c.id}`);
        if (st.status === 'claimed') {
          keepWaiting(null);
          store.refresh();
          return fill(box, okBox(`${st.by} is connected. Its sessions show on Home and in the list of computers.`), h('div.savebar.start', h('a.btn.primary', { href: '#/computers' }, 'All computers')));
        }
        if (st.status === 'expired') {
          keepWaiting(null);
          return fill(box, errorBox('The code expired before the other computer used it.'), h('div.savebar.start', btn('primary', { icon: 'refresh', label: 'Show a new code', onclick: show })));
        }
      } catch {
        /* try again */
      }
      timer = setTimeout(poll, 2000);
    };
    clearTimeout(timer);
    timer = setTimeout(poll, 2000);
  };
  const loopback = () => ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);
  const plainHttp = () => location.protocol === 'http:' && !loopback();
  async function show() {
    clearTimeout(timer);
    fill(box, busy('Making a code…'));
    let c;
    try {
      c = await api('~/api/links/code', {});
    } catch (e) {
      return fill(box, errorBox(e), h('p.hint', 'Try again in a moment.'));
    }
    // The server makes the line from how this computer is reached from anywhere (reach.mjs): the address with the
    // code (and a fingerprint for a hub with its own certificate). With none, the public link is the way to get one.
    const cmd = c.command || `${COMMAND} join ${location.origin} ${c.code}${plainHttp() ? ' --insecure' : ''}`;
    const until = untilOf(c);
    const waiting = h('p.cp-wait', h('span.spinner.small', { 'aria-hidden': 'true' }), h('span', 'Waiting for the other computer…'));
    fill(box,
      c.line
        ? steps(
          ...pasteSteps(c, cmd, until))
        // No address from anywhere. This page's own address helps only when another computer can reach it: never a
        // loopback one (127.0.0.1 is the other computer itself there).
        : loopback()
          ? [h('p.banner.info', icon('info', { size: 18 }), h('span', 'The other computer needs an address of this one that it can reach. ', h('a', { href: link('#/settings/public-link') }, 'Turn on the public link'), ', then show the line again here.'))]
          : [h('div.bigcode', { 'aria-label': `Code ${c.code.split('').join(' ')}` }, c.code),
            h('p.banner.info', icon('info', { size: 18 }), h('span', 'The other computer needs an address of this one that it can reach. ', h('a', { href: link('#/settings/public-link') }, 'Turn on the public link'), ' and show a new line; or, on the same network, type this there:')),
            cmdLine(cmd)],
      c.via === 'temporary' ? h('p.banner.warn', icon('alert', { size: 18 }), h('span', 'This computer\'s public link is Temporary: its address changes whenever Hoprig or this computer restarts (an update too), and then the other computer must be linked again. Use Custom, or a server as the main one, to keep computers linked.')) : null,
      plainHttp() && !c.line ? h('p.banner.warn', icon('lock', { size: 18 }), h('span', 'This page is not encrypted (http://). What the other computer sends, and everything typed into its sessions, would cross the network readable on the way. Use the public link, or this only on a network you trust.')) : null,
      c.line || !loopback() ? waiting : null);
    if (!c.line && loopback()) return keepWaiting(null); // nothing to wait for: no line was shown
    keepWaiting(c);
    watch(c);
  }
  const shown = waitingCode();
  if (shown) {
    // Back after a reload: the line shown before still works; this page waits for it again.
    fill(box,
      h('p.cp-wait', h('span.spinner.small', { 'aria-hidden': 'true' }), h('span', `Waiting for the other computer… The line shown before works until ${untilOf(shown)}.`)),
      h('div.savebar.start.cp-tap', btn('secondary', { icon: 'key', label: 'Show a new line instead', onclick: show })));
    watch(shown);
  } else fill(box, h('div.savebar.start.cp-tap', btn('primary', { icon: 'key', label: 'Show the line to paste', onclick: show })));
  return h('section.card.panel', h('p.hint', 'The other computer connects out to this one: only this dashboard\'s address has to be reachable, nothing is opened on the other one.'), box);
}

/**
 * The one paste field of "Link to my main Hoprig": the line the main one shows (address#join=CODE, or its whole
 * `hoprig join …` command), split by the server (joinline.mjs). Plain http to another computer is said and asked for.
 * `done(joined)` runs once it is linked.
 */
function pasteForm(done, { autofocus = false } = {}) {
  const lineIn = h('textarea.field.mono', { rows: 2, placeholder: 'https://pc.example.com#join=K7QM-4XP2', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', maxlength: 2048, 'aria-label': 'The line from your main computer', autofocus });
  // One line: Enter links (a textarea only so that a long line wraps where it can be read).
  lineIn.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      lineIn.form.requestSubmit();
    }
  });
  const insecure = h('input', { type: 'checkbox' });
  const insecureRow = h('label.toggle-line.hidden', insecure, h('span', 'Connect without encryption. The token and everything typed into this computer\'s sessions would cross the network readable on the way; only on a network you trust.'));
  lineIn.addEventListener('input', () => {
    let plain = false;
    try {
      const u = new URL(lineIn.value.trim().split(/[\s#]/)[0]);
      plain = u.protocol === 'http:' && !/^(127\.|localhost$|\[::1\]$)/.test(u.hostname);
    } catch {
      /* not a full address yet */
    }
    insecureRow.classList.toggle('hidden', !plain);
  });
  const msg = h('div', { role: 'status' });
  const go = h('button.btn.primary', { type: 'submit' }, icon('swap', { size: 18 }), h('span', 'Link'));
  async function submit() {
    if (!lineIn.value.trim()) return fill(msg, h('p.form-error', `Paste the line your main ${APP_NAME} shows.`));
    go.disabled = true;
    fill(msg, busy('Linking…'));
    try {
      const r = await api('~/api/joins', { line: lineIn.value.trim(), insecure: insecure.checked });
      lineIn.value = '';
      insecure.checked = false;
      insecureRow.classList.add('hidden');
      fill(msg);
      toast(`${r.joined.hub} now shows this computer`);
      done(r.joined);
    } catch (e) {
      fill(msg, h('p.form-error', e.message));
    }
    go.disabled = false;
  }
  return h('form.stack', { onsubmit: (e) => { e.preventDefault(); submit(); } },
    field('The line from your main computer', lineIn, `On the main one: Settings → Public link → Link another computer, or Computers → Add a computer → "It is at home or behind a router". It works once, for 10 minutes.`),
    insecureRow,
    h('div.savebar.cp-tap', go),
    msg);
}

/** Computers → "Link to my main Hoprig": the paste field in a sheet. */
export function linkToMainSheet() {
  return openSheet({ title: `Link to my main ${APP_NAME}` }, (close) => [
    h('p.sheet-text', `This computer connects out to your main ${APP_NAME} and stays connected, also after a restart. The main one can then see and drive this computer; this one gets no access to it.`),
    pasteForm(() => {
      store.refresh();
      close(true);
    }, { autofocus: true }),
    h('p.hint', 'When the main one\'s public link is Temporary, the link ends when its address changes (whenever Hoprig or that computer restarts), and this computer must be linked again. To stay linked, the main one needs Custom, or is a server.'),
  ]);
}

/**
 * Add a computer → Advanced → "Show this computer on another dashboard" (hoprig join): for a computer the other one
 * cannot reach, such as a computer at home behind a router. It connects out and stays connected; Leave undoes it. The
 * pasted line first; SSH as the alternative.
 */
export function joinOther({ isAlive }) {
  const list = h('div');
  const input = h('input.field', { placeholder: 'user@server, or a name from ~/.ssh/config', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', 'aria-label': 'SSH address of the other dashboard\'s computer' });
  const msg = h('div', { role: 'status' });
  const connectBtn = h('button.btn.primary', { type: 'submit' }, icon('plus', { size: 18 }), h('span', 'Connect'));
  let timer = null;
  async function paint() {
    clearTimeout(timer);
    let d;
    try {
      d = await api('~/api/joins');
    } catch (e) {
      return fill(list, h('p.form-error', e.message));
    }
    if (!isAlive()) return;
    fill(list, d.joined.length ? joinRows(d.joined, paint) : null);
    // Keep the state fresh while the section is open (a dropped connection comes back by itself).
    if (d.joined.length) timer = setTimeout(paint, 5000);
  }
  async function connect() {
    const target = input.value.trim();
    if (!target) return fill(msg, h('p.form-error', 'Type the SSH address of the computer whose dashboard should show this one.'));
    // One connect at a time: a second press (or Enter) while it connects would make a second entry there.
    if (connectBtn.disabled) return;
    connectBtn.disabled = true;
    fill(msg, busy(`Connecting to ${target} by SSH…`));
    try {
      const r = await api('~/api/joins', { target });
      input.value = '';
      fill(msg);
      toast(`${r.joined.hub} now shows this computer`);
      paint();
    } catch (e) {
      fill(msg, h('p.form-error', e.message));
    }
    connectBtn.disabled = false;
  }
  paint();
  return [
    list,
    h('p.hint', 'Use this on a computer the other one cannot reach (a computer at home behind a router): it connects out and stays connected, also after a restart. The other dashboard can then see and drive this computer; this one gets no access to it.'),
    pasteForm(() => paint()),
    h('details.more.inner',
      h('summary.more-summary', h('span.more-text', h('strong', 'Connect by SSH instead'), h('span.hint', 'When this computer can log in to the other one by SSH')), icon('chevronDown', { size: 18 })),
      h('form.inlineform', { onsubmit: (e) => { e.preventDefault(); connect(); } }, input, connectBtn),
      msg),
  ];
}


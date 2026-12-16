// The landing page's pictures and their words: the short sequence under the first screen ("See it work", six frames
// of one example, the demo's "Fix the cart total") and the story's four steps, each a heading, one sentence and one
// pair of pictures of the built-in demo (a large desktop one and a phone one, with one label). Plain data, read by the
// page and by the script that takes the pictures (scripts/story-shots.mjs). The words are frame words (no content file
// has them yet): each was checked against the docs and the demo.

/**
 * Every screen the landing page shows, in the order they are taken (the first run before Home closes it). A shot with
 * `stand` is new: until scripts/story-shots.mjs has taken it, the page shows the named shot's pictures in its place.
 * `home` is the first screen's own picture (Hero.tsx): it is taken only on the owner's word (story-shots.mjs --hero).
 */
export const SHOTS = [
  { name: 'first-run', label: 'First run', hash: '&firstrun=1#/', alt: 'Home on a new install: one card, Welcome to Hoprig, with Signed in to Claude and Start your first session, New project or My own folder' },
  { name: 'home', label: 'Home', hash: '#/', alt: 'Home: the sessions of every computer on one page, the ones that need you first' },
  { name: 'computers', label: 'Computers', hash: '#/computers', alt: 'Computers: the Workstation and the Laptop, each with its state and its sessions' },
  { name: 'projects', label: 'Workspace', hash: '#/workspace', wait: 4000, alt: 'Workspace: every project, each with its sessions under it' },
  { name: 'limit-reached', label: 'At the limit', hash: '#/s/docs-site', wait: 3500, alt: 'A session at its usage limit: one button to go on with the same conversation on another plan, the other ways folded under it' },
  { name: 'providers', label: 'Providers', hash: '#/providers', alt: 'Providers: the Claude accounts, API keys and the gateway this computer can use, who can work now and who is at a limit, and the choice of what happens at a limit' },
  { name: 'session-phone', label: 'A session', hash: '#/s/api-server', phone: true, alt: 'A session on a phone: its messages and the box to answer it' },
  { name: 'chat-phone', label: 'An OK to give', hash: '#/chat/{chat}', wait: 3500, phone: true, alt: 'A chat on a phone, waiting for an OK to run the tests' },
  { name: 'phones', label: 'Phones', hash: '#/settings/phones', press: 'Connect a phone', phone: true, stand: 'new-session-phone', alt: 'Settings, Phones on a phone: the QR code that opens the dashboard on this phone' },
  { name: 'new-session-phone', label: 'A new session', hash: '#/new', phone: true, alt: 'Starting a new session on a phone: one tap on a project' },
];

export const STEPS = [
  {
    id: 'ready',
    tag: 'One command',
    title: 'It looks, lists what is missing, and installs it',
    text: 'Hoprig looks at what the computer has for coding, shows what is missing, and installs it with one button. It asks a few questions, each once.',
    desktop: 'first-run',
    phone: 'first-run',
    label: 'The first run, on a desktop and on a phone',
  },
  {
    id: 'workspace',
    tag: 'One workspace',
    title: 'Every project with its rules and memory, from git',
    text: 'Your projects, their rules and an AI memory per project come back from git on every computer, each with its sessions (your conversations with the AI) under it.',
    desktop: 'projects',
    phone: 'projects',
    label: 'Workspace: every project and its sessions',
  },
  {
    id: 'limit',
    tag: 'Going on at a usage limit',
    title: 'At a limit, the same session goes on',
    text: 'At a usage limit, say in the middle of "Fix the cart total", one tap continues the same conversation on another plan or account of yours: your own plans and keys, while Hoprig itself stays free. A way that costs money per use says so. Auto mode, a choice on the Providers page, can also do it by itself.',
    desktop: 'providers',
    phone: 'limit-reached',
    label: 'Providers, and a session at its limit on a phone',
  },
  {
    id: 'phone',
    tag: 'Every computer, also the phone',
    title: 'Desktop, laptop and server on one page, and in your pocket',
    text: 'Every computer shows up on one page with its sessions. Open the dashboard on your phone to answer a question, give an OK or start a session, in the browser. There is no app to install.',
    desktop: 'computers',
    phone: 'new-session-phone',
    label: 'Computers, and a new session on a phone',
  },
];

/** "See it work": one example from the install to the session going on after a limit, one device in front each time. */
export const SEE = [
  { device: 'desktop', shot: 'first-run', caption: 'One line installs Hoprig, and your browser opens on its first page.' },
  { device: 'phone', shot: 'phones', caption: 'Scan the QR code it shows: the same dashboard opens on your phone.' },
  { device: 'desktop', shot: 'home', caption: 'A chat works on "Fix the cart total", beside every other session.' },
  { device: 'phone', shot: 'chat-phone', caption: 'It asks for an OK to run the tests: you give it on your phone.' },
  { device: 'desktop', shot: 'limit-reached', caption: 'Your plan reaches its usage limit in the middle of the task.' },
  { device: 'phone', shot: 'session-phone', caption: 'One tap, and the same session goes on with another provider of yours.' },
];

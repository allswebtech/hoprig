// Kits: small named sets of things a coding computer needs, and how to install each one per OS and package
// manager. This file is data plus pure functions: nothing here runs a command, so tests check every array.
//
// `sys` (see sysFacts in detect.mjs): { platform, pm, root, user, arch, tmp, home, dnf5 }
//   pm  apt | dnf | yum | pacman | zypper | apk | brew | winget | null
//
// Where each install command comes from (checked against the tool's own documentation, November 2026):
//   distro packages      the distro's own package names (packages.ubuntu.com, packages.debian.org, packages.fedoraproject.org,
//                        archlinux.org/packages, software.opensuse.org, pkgs.alpinelinux.org, formulae.brew.sh)
//   build tools          https://github.com/nodejs/node-gyp#installation (make, a C/C++ compiler, a supported Python;
//                        macOS: `xcode-select --install`; Windows: the Visual Studio C++ workload)
//   Node.js (nvm)        https://nodejs.org/en/download and https://github.com/nvm-sh/nvm#installing-and-updating:
//                        curl -o- https://raw.githubusercontent.com/nvm-sh/nvm/<version>/install.sh | bash
//                        then `nvm install --lts`. Pinned to the same release as install.sh (a few weeks old).
//   Node.js (Alpine)     `apk add nodejs npm` (nvm has no ready-made Node for musl)
//   GitHub CLI           https://github.com/cli/cli/blob/trunk/docs/install_linux.md (apt keyring + list, dnf4/dnf5
//                        config-manager, zypper addrepo; pacman github-cli and apk github-cli are community packages),
//                        https://cli.github.com (brew install gh; winget install --id GitHub.cli)
//   Docker               https://docs.docker.com/engine/install/ubuntu/#install-using-the-convenience-script
//                        (curl -fsSL https://get.docker.com -o get-docker.sh; sudo sh get-docker.sh) and
//                        https://docs.docker.com/engine/install/linux-postinstall/ (usermod -aG docker; log out and in);
//                        macOS: the docker-desktop cask (formulae.brew.sh/cask/docker-desktop); Windows: Docker.DockerDesktop
//   Homebrew             https://brew.sh: /bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)"
//   Python on Windows    https://docs.python.org/3/using/windows.html: winget install 9NQ7512CXL7T -e (the Python install manager)
//   PHP + database       the distros' package pages (checked 18 Nov 2026): Debian/Ubuntu php-cli, composer, mariadb-server
//                        (Ubuntu 26.04: php-cli 8.5, composer 2.9, mariadb-server 11.8, no other PHP series); Fedora php-cli,
//                        composer, mariadb-server; Arch php, composer, mariadb; openSUSE php8, php-composer2, mariadb;
//                        Alpine (edge) php85 (it holds /usr/bin/php), composer, mariadb + mariadb-client; Homebrew php,
//                        composer, mariadb. Where the package does not start MariaDB itself, the start commands are SHOWN
//                        (wiki.archlinux.org/title/MariaDB, wiki.alpinelinux.org/wiki/MariaDB, Fedora's and openSUSE's
//                        `systemctl enable --now mariadb`, `brew services start mariadb`), never run.
//   fvm                  https://fvm.app/documentation/getting-started/installation: `dart pub global activate fvm`, for the
//                        user (no administrator rights; it lands in ~/.pub-cache/bin). Its Homebrew tap is a package source
//                        of its own, so it is not used.
//   Flutter              https://docs.flutter.dev/install/archive links Flutter's own release lists
//                        (releases_linux.json, releases_macos.json): the current stable release (`current_release.stable`),
//                        its archive and sha256. The lists give no size: the Linux 3.50.1 archive was 1,518,418,752 bytes
//                        (a HEAD request, 24 Nov 2026). The Linux packages Flutter needs: https://docs.flutter.dev/install/manual
//                        ("curl git unzip xz-utils zip libglu1-mesa", read 24 Nov 2026), shown for the owner to install.
//   Android SDK          the list sdkmanager itself reads, https://dl.google.com/android/repository/repository2-3.xml
//                        (https://developer.android.com/tools/sdkmanager): the package "cmdline-tools;latest" on the
//                        stable channel, its archive per host-os (and host-arch on macOS), with its size and sha1 (the
//                        only checksum the list gives), relative to https://dl.google.com/android/repository/. Read 25 Nov
//                        2026: the Linux archive 181,052,239 bytes, served from that host (200, no redirect), one
//                        cmdline-tools/ folder that goes to <sdk>/cmdline-tools/latest/ (the sdkmanager page says so).
//                        The licence and the packages (platform-tools, platforms, build-tools) stay the owner's: the
//                        plan shows `sdkmanager --licenses` and `sdkmanager --install …` for him to type.
//   Android Studio       not downloaded (its own installer, and Google's update list gives no checksum):
//                        https://developer.android.com/studio; one that is here is found and used where it is.
//   Headless shell       Chrome for Testing (https://googlechromelabs.github.io/chrome-for-testing/): Stable's
//                        chrome-headless-shell zip per platform on storage.googleapis.com. Google publishes no sha256
//                        for it: the pin (shellpin.mjs, headless-shell.json) is made at each release by
//                        tools/headless-shell-pin.mjs, each zip checked against the md5 Google's storage sends.
//                        159.0.8154.59 linux64: 131,910,365 bytes, 294,117,097 unpacked (12 Dec 2026).
//   winget ids           https://github.com/microsoft/winget-pkgs (manifests/<letter>/<Publisher>/<Name>)
//   VS Build Tools       winget id Microsoft.VisualStudio.BuildTools (2026); workload id Microsoft.VisualStudio.Workload.VCTools
//                        https://learn.microsoft.com/visualstudio/install/workload-component-id-vs-build-tools
//   Windows without a    each kit's own official installer page (WIN_INSTALLERS below), named instead of a winget step:
//   working winget       https://git-scm.com/downloads/win, https://visualstudio.microsoft.com/visual-cpp-build-tools/,
//                        https://nodejs.org/en/download, https://www.python.org/downloads/windows/, https://cli.github.com,
//                        https://github.com/BurntSushi/ripgrep/releases, https://jqlang.org/download/,
//                        https://docs.docker.com/desktop/setup/install/windows-install/

export const NVM_VERSION = 'v0.40.8'; // the same pinned release as install.sh
export const NVM_INSTALL = `https://raw.githubusercontent.com/nvm-sh/nvm/${NVM_VERSION}/install.sh`;
export const BREW_INSTALL = '/bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)"';
import { DEV_PLACES } from '../workspace/layout.mjs';
import { shellValue } from '../setup/localbin.mjs';
import { stateDir } from '../paths.mjs';
import { xcodeAppOf } from '../ios/mackit.mjs';
import { SHELL, loadPin, shellPlace, shellPlatform } from './shellpin.mjs';

const GH_KEYRING = '/etc/apt/keyrings/githubcli-archive-keyring.gpg';

/** Windows: the official installer page of each item a winget step installs, named when winget does not start. */
export const WIN_INSTALLERS = Object.freeze({
  git: 'https://git-scm.com/downloads/win',
  build: 'https://visualstudio.microsoft.com/visual-cpp-build-tools/',
  node: 'https://nodejs.org/en/download',
  npm: 'https://nodejs.org/en/download',
  python: 'https://www.python.org/downloads/windows/',
  pip: 'https://www.python.org/downloads/windows/',
  venv: 'https://www.python.org/downloads/windows/',
  gh: 'https://cli.github.com',
  ripgrep: 'https://github.com/BurntSushi/ripgrep/releases',
  jq: 'https://jqlang.org/download/',
  docker: 'https://docs.docker.com/desktop/setup/install/windows-install/',
});

/** Windows, winget known not to start (sysFacts: `winget`): no winget step, the item's own installer is named. */
const noWinget = (sys) => sys.platform === 'win32' && !!sys.winget && !sys.winget.starts;
const viaInstaller = (item) => ({ ...item, cannot: () => `winget does not work here, so Hoprig cannot install it: get it from its official installer, ${WIN_INSTALLERS[item.id] || 'its own website'}` });

/**
 * Flutter's checked download (fetchkit.mjs): ONLY this data names its addresses. `list` has `<os>` for linux or macos;
 * the archive is taken from the list, on `host` over https. `ceiling` is the most a download may be (the list gives no
 * size); `download` and `disk` are what the page and the plan say, as "about".
 */
export const FLUTTER = Object.freeze({
  host: 'storage.googleapis.com',
  prefix: '/flutter_infra_release/releases/', // every address and every redirect stays under this folder of the host
  list: 'https://storage.googleapis.com/flutter_infra_release/releases/releases_<os>.json', // https://docs.flutter.dev/install/archive
  listCeiling: 8_000_000, // the Linux list was 273,704 bytes on 24 Nov 2026
  ceiling: 3_000_000_000,
  download: 1_600_000_000, // Linux 3.50.1: 1,518,418,752 bytes
  disk: 3_000_000_000, // an estimate (Flutter publishes none): the unpacked SDK, before its first run fills bin/cache
  unpackCeiling: 6_000_000_000, // the most an archive may unpack to (the sum of its entries' sizes): twice `disk`
  packages: ['curl', 'git', 'unzip', 'xz-utils', 'zip', 'libglu1-mesa'], // https://docs.flutter.dev/install/manual (apt)
});
/**
 * The Android SDK command-line tools' checked download: ONLY this data names its addresses. The list gives each
 * archive's exact size and its sha1; the archive's name in it is relative to `base`.
 */
export const ANDROID = Object.freeze({
  host: 'dl.google.com',
  prefix: '/android/repository/', // every address and every redirect stays under this folder of the host
  list: 'https://dl.google.com/android/repository/repository2-3.xml', // what sdkmanager reads
  base: 'https://dl.google.com/android/repository/',
  listCeiling: 8_000_000, // the list was 435,058 bytes on 25 Nov 2026
  ceiling: 600_000_000,
  download: 185_000_000, // Linux, 25 Nov 2026: 181,052,239 bytes
  disk: 185_000_000, // the archive is stored, not compressed: it unpacks to about its own size
  unpackCeiling: 1_500_000_000,
  studio: 'https://developer.android.com/studio',
});
const GH_REPO_RPM = 'https://cli.github.com/packages/rpm/gh-cli.repo';

/** End of life per major, from the projects' own schedules. A version past its date is "old". */
// https://github.com/nodejs/Release/blob/main/schedule.json
export const NODE_EOL = { 16: '2023-09-11', 18: '2025-04-30', 19: '2023-06-01', 20: '2026-04-30', 21: '2024-06-01', 22: '2027-04-30', 23: '2025-06-01', 24: '2028-04-30', 25: '2026-06-01', 26: '2029-04-30' };
// https://devguide.python.org/versions/
export const PYTHON_EOL = { '3.7': '2023-06-27', '3.8': '2024-10-07', '3.9': '2025-10-31', '3.10': '2026-10-01', '3.11': '2027-10-31', '3.12': '2028-10-31', '3.13': '2029-10-31', '3.14': '2030-10-31', '3.15': '2031-10-31' };

const same = (pkgs, pms = ['apt', 'dnf', 'yum', 'pacman', 'zypper', 'apk', 'brew']) => Object.fromEntries(pms.map((p) => [p, pkgs]));

/**
 * An item: { id, name, bins (all must be on PATH), version (argv), platforms?, packages: { pm: [names] },
 * winget (id), steps (sys) => argv steps instead of packages, eol (version → 'old'?), detect (sys) => result (its own
 * way to look, detect.mjs), cannot (sys) => why it cannot be installed here, in words }.
 * A kit: { id, title, summary, defaultOn, items, after (one sentence, or (sys) => one: what needs a new login/shell),
 * windows (false: Hoprig does not set it up on Windows, and says so), start (sys) => argv lines SHOWN to run by hand }.
 */
export const KITS = [
  {
    id: 'basics',
    title: 'Basics',
    summary: 'git, curl, unzip and the C/C++ build tools that Claude Code and node modules need to compile.',
    defaultOn: true,
    items: [
      { id: 'git', name: 'git', bins: ['git'], version: ['git', '--version'], packages: same(['git']), winget: 'Git.Git', needsClt: true },
      { id: 'curl', name: 'curl', bins: ['curl'], version: ['curl', '--version'], platforms: ['linux'], packages: { apt: ['curl', 'ca-certificates'], dnf: ['curl'], yum: ['curl'], pacman: ['curl'], zypper: ['curl'], apk: ['curl', 'ca-certificates'] } },
      { id: 'unzip', name: 'unzip', bins: ['unzip'], version: ['unzip', '-v'], platforms: ['linux'], packages: same(['unzip'], ['apt', 'dnf', 'yum', 'pacman', 'zypper', 'apk']) },
      {
        id: 'build', name: 'C/C++ build tools', version: null,
        // node-gyp needs make, a C/C++ compiler and Python (https://github.com/nodejs/node-gyp#on-unix)
        bins: ['make', 'cc', 'c++', 'python3'],
        packages: { apt: ['build-essential', 'python3'], dnf: ['gcc', 'gcc-c++', 'make', 'python3'], yum: ['gcc', 'gcc-c++', 'make', 'python3'], pacman: ['base-devel', 'python'], zypper: ['gcc', 'gcc-c++', 'make', 'python3'], apk: ['build-base', 'python3', 'linux-headers'] },
        steps: (sys) => {
          if (sys.platform === 'darwin') return [{ argv: ['xcode-select', '--install'], admin: false, interactive: true, why: 'Apple opens a window: click Install' }];
          if (sys.platform === 'win32') {
            return [{ argv: ['winget', 'install', '-e', '--id', 'Microsoft.VisualStudio.BuildTools', '--accept-package-agreements', '--accept-source-agreements', '--override', '--wait --passive --add Microsoft.VisualStudio.Workload.VCTools --includeRecommended'], admin: false, interactive: true, why: 'Windows asks for permission itself' }];
          }
          return null;
        },
      },
    ],
  },
  {
    id: 'node',
    title: 'Node.js',
    summary: 'Node.js LTS and npm, installed for you only with nvm (no administrator rights).',
    defaultOn: true,
    after: 'Open a new terminal so it finds the new node (nvm adds itself to your shell start file).',
    items: [
      { id: 'node', name: 'Node.js', bins: ['node'], version: ['node', '--version'], eol: (v) => pastEol(NODE_EOL[majorOf(v)]), steps: nodeSteps, winget: 'OpenJS.NodeJS.LTS', packages: { apk: ['nodejs', 'npm'] } },
      { id: 'npm', name: 'npm', bins: ['npm'], version: ['npm', '--version'], steps: nodeSteps, winget: 'OpenJS.NodeJS.LTS', packages: { apk: ['npm'] } },
    ],
  },
  {
    id: 'python',
    title: 'Python',
    summary: 'python3 with pip and venv, for scripts and Python projects.',
    get defaultOn() { return process.platform !== 'win32'; }, // Windows: one tick away, not on by itself
    items: [
      { id: 'python', name: 'python3', bins: ['python3'], version: ['python3', '--version'], eol: (v) => pastEol(PYTHON_EOL[minorOf(v)]), needsClt: true, packages: { ...same(['python3'], ['apt', 'dnf', 'yum', 'zypper', 'apk']), pacman: ['python'], brew: ['python'] }, steps: pyWin },
      { id: 'pip', name: 'pip', bins: ['python3'], version: ['python3', '-m', 'pip', '--version'], needsClt: true, packages: { apt: ['python3-pip'], dnf: ['python3-pip'], yum: ['python3-pip'], pacman: ['python-pip'], zypper: ['python3-pip'], apk: ['py3-pip'], brew: ['python'] }, steps: pyWin },
      // Debian and Ubuntu split venv's pip bootstrap (ensurepip) into python3-venv; elsewhere it comes with python3.
      { id: 'venv', name: 'venv', bins: ['python3'], version: ['python3', '-c', 'import venv, ensurepip; print("venv ok")'], needsClt: true, packages: { apt: ['python3-venv'], dnf: ['python3'], yum: ['python3'], pacman: ['python'], zypper: ['python3'], apk: ['python3'], brew: ['python'] }, steps: pyWin },
    ],
  },
  {
    id: 'github',
    title: 'GitHub',
    summary: 'The gh command, your commit name and e-mail, and signing in so clone and push work.',
    defaultOn: true,
    items: [
      { id: 'gh', name: 'GitHub CLI (gh)', bins: ['gh'], version: ['gh', '--version'], packages: { pacman: ['github-cli'], apk: ['github-cli'], brew: ['gh'] }, winget: 'GitHub.cli', steps: ghSteps },
      // These two are set up by asking (setup.mjs), never installed: detect.mjs reads them.
      { id: 'identity', name: 'Commit name and e-mail', kind: 'identity' },
      { id: 'signin', name: 'GitHub sign-in', kind: 'signin' },
    ],
  },
  {
    id: 'extras',
    title: 'Terminal extras',
    summary: 'tmux (sessions that survive), ripgrep (fast search) and jq (JSON on the command line).',
    get defaultOn() { return process.platform !== 'win32'; }, // Windows: one tick away, not on by itself
    items: [
      { id: 'tmux', name: 'tmux', bins: ['tmux'], version: ['tmux', '-V'], platforms: ['linux', 'darwin'], packages: same(['tmux']) },
      { id: 'ripgrep', name: 'ripgrep', bins: ['rg'], version: ['rg', '--version'], packages: same(['ripgrep']), winget: 'BurntSushi.ripgrep.MSVC' },
      { id: 'jq', name: 'jq', bins: ['jq'], version: ['jq', '--version'], packages: same(['jq']), winget: 'jqlang.jq' },
    ],
  },
  {
    id: 'docker',
    title: 'Docker',
    summary: 'Containers. Optional: needs administrator rights, and you must log out and in again before it works without sudo.',
    defaultOn: false,
    after: 'Log out and back in (or restart) so your account may use Docker without sudo.',
    items: [
      { id: 'docker', name: 'Docker', bins: ['docker'], version: ['docker', '--version'], packages: { pacman: ['docker'], zypper: ['docker'], apk: ['docker'] }, winget: 'Docker.DockerDesktop', steps: dockerSteps },
    ],
  },
  {
    id: 'php',
    title: 'PHP + database',
    summary: 'PHP\'s command line, Composer and the MariaDB database server, for PHP projects. Optional: needs administrator rights. Hoprig never removes or downgrades a PHP, adds a package source or changes which PHP the php command runs.',
    defaultOn: false,
    windows: false,
    after: (sys) => (mariadbStart(sys).length
      ? 'MariaDB is a database that runs in the background. Hoprig does not start it; to start it now and with the computer, run:'
      : 'MariaDB is a service: it starts now and with the computer, and keeps running in the background.'),
    start: mariadbStart,
    folder: 'database-mysql', // the workspace's folder for MariaDB, made with it (workspace/kitfolder.mjs)
    items: [
      { id: 'php', name: 'PHP (command line)', bins: ['php'], detect: (sys) => import('./detect.mjs').then((d) => d.detectPhp(sys)), packages: { apt: ['php-cli'], dnf: ['php-cli'], yum: ['php-cli'], pacman: ['php'], zypper: ['php8'], apk: ['php85'], brew: ['php'] } },
      // Composer runs `sudo -K` before any command, its version too, and so would end the person's sudo sign-in on
      // every status; COMPOSER_ALLOW_SUPERUSER leaves that check out.
      { id: 'composer', name: 'Composer', bins: ['composer'], version: ['composer', '--version', '--no-interaction'], versionEnv: { COMPOSER_ALLOW_SUPERUSER: '1' }, packages: { ...same(['composer']), zypper: ['php-composer2'] } },
      // A MySQL or MariaDB server already here counts (detect.mjs): MariaDB is never put beside MySQL, a package
      // manager would replace it.
      { id: 'mariadb', name: 'MariaDB (server)', detect: (sys) => import('./detect.mjs').then((d) => d.detectDbServer(sys)), packages: { apt: ['mariadb-server'], dnf: ['mariadb-server'], yum: ['mariadb-server'], pacman: ['mariadb'], zypper: ['mariadb'], apk: ['mariadb', 'mariadb-client'], brew: ['mariadb'] } },
    ],
  },
  {
    id: 'fvm',
    title: 'Flutter versions (fvm)',
    summary: 'Only for work on several Flutter versions at once: fvm keeps one Flutter per project. Needs Flutter first.',
    defaultOn: false,
    windows: false,
    after: 'fvm is in ~/.pub-cache/bin: add that folder to your PATH (Dart says how at the end of the install), then open a new terminal.',
    items: [
      {
        id: 'fvm', name: 'fvm', bins: ['fvm'], version: ['fvm', '--version'],
        detect: (sys) => import('./detect.mjs').then((d) => d.detectFvm(sys)),
        steps: (sys) => (sys.has && sys.has('dart') ? [{ argv: ['dart', 'pub', 'global', 'activate', 'fvm'], admin: false, why: 'fvm with Dart, for you only' }] : null),
        cannot: () => 'Install Flutter first; fvm comes with Flutter\'s dart command.',
      },
    ],
  },
  {
    id: 'flutter',
    title: 'Flutter',
    summary: 'Google\'s Flutter SDK (the stable release) for apps on phones, the web and desktops, in the workspace\'s development/flutter/flutter. A Flutter that is here already is used where it is. Optional.',
    defaultOn: false,
    windows: false,
    after: 'Open a new terminal so it finds flutter (its bin folder is on PATH in your shell start files).',
    items: [
      {
        id: 'flutter', name: 'Flutter', bins: ['flutter'],
        detect: (sys) => import('./devplaces.mjs').then((d) => d.detectFlutter(sys)),
        steps: flutterSteps,
        cannot: (sys) => (!sys.ws ? 'Set up the workspace first (hoprig workspace setup): Flutter goes into its development/ folder.' : `Flutter publishes no archive for this computer's CPU (${sys.arch}): see https://docs.flutter.dev/install for other ways.`),
      },
    ],
  },
  {
    id: 'android',
    title: 'Android',
    summary: 'Google\'s Android SDK command-line tools, in the workspace\'s development/sdk/android-sdk. An Android SDK or an Android Studio that is here already is used where it is; Android Studio itself is not downloaded. Optional.',
    defaultOn: false,
    windows: false,
    after: 'Open a new terminal before you use the SDK\'s tools, so it reads your shell start files. Google\'s licence and the SDK\'s packages stay yours: Hoprig shows the commands when they are due and runs none of them.',
    items: [
      {
        id: 'android-sdk', name: 'Android SDK', bins: ['sdkmanager'],
        detect: (sys) => import('./devplaces.mjs').then((d) => d.detectAndroidSdk(sys)),
        steps: androidSteps,
        cannot: () => 'Set up the workspace first (hoprig workspace setup): the Android SDK goes into its development/ folder.',
      },
      {
        // Found, never installed: a missing one is said with where to get it, never offered as something to set up.
        id: 'android-studio', name: 'Android Studio', foundOnly: true,
        detect: (sys) => import('./devplaces.mjs').then((d) => d.detectStudio(sys)),
        cannot: () => `Hoprig does not download Android Studio (it is large and has its own installer): get it from ${ANDROID.studio}, and Hoprig finds it afterwards.`,
      },
    ],
  },
  {
    // A Mac's iPhone work (src/ios/mackit.mjs finds each part): one yes for what Hoprig may set up, and the one step
    // that stays his named. Xcode is found, never downloaded: Apple's download needs an Apple ID, and no step of Hoprig
    // asks for one. Its command line tools are Xcode's own, chosen with xcode-select, its licence accepted and its first
    // start done (one password for sudo); the iOS simulator comes from Apple without a sign-in (xcodebuild
    // -downloadPlatform iOS); CocoaPods from Homebrew. idb (Meta's, MIT) is only found: it comes from Meta's own
    // Homebrew source, which Hoprig does not add.
    id: 'ios',
    title: 'iPhone (Mac)',
    summary: 'What this Mac needs to build, run and test an iPhone app: Xcode (found, never downloaded: no step asks for your Apple ID), its command line tools, licence and first start, the iOS simulator and CocoaPods. Optional.',
    defaultOn: false,
    windows: false,
    platforms: ['darwin'],
    after: 'Open the app\'s Preview and choose the iPhone simulator. For publish, give the App Store Connect API key once: hoprig ios key.',
    items: [
      {
        id: 'xcode', name: 'Xcode', foundOnly: true,
        detect: (sys) => import('../ios/mackit.mjs').then((d) => d.detectXcode(sys)),
        cannot: () => XCODE_GET,
      },
      {
        id: 'xcode-ready', name: 'Xcode\'s command line tools, licence and first start',
        detect: (sys) => import('../ios/mackit.mjs').then((d) => d.detectXcodeReady(sys)),
        steps: (sys) => [
          { argv: ['sudo', 'xcode-select', '-s', XCODE_DEVELOPER(sys)], admin: true, why: 'Xcode\'s own command line tools' },
          { argv: ['sudo', 'xcodebuild', '-license', 'accept'], admin: true, why: 'Xcode\'s licence (read it in Xcode, About Xcode, or at the end of Xcode\'s own install)' },
          { argv: ['sudo', 'xcodebuild', '-runFirstLaunch'], admin: true, why: 'what Xcode installs at its first start' },
        ],
      },
      {
        id: 'ios-runtime', name: 'iOS simulator',
        detect: (sys) => import('../ios/mackit.mjs').then((d) => d.detectIosRuntime(sys)),
        steps: () => [{ argv: ['xcodebuild', '-downloadPlatform', 'iOS'], admin: false, why: 'about 8 GB from Apple, no sign-in' }],
      },
      { id: 'cocoapods', name: 'CocoaPods', bins: ['pod'], version: ['pod', '--version'], packages: { brew: ['cocoapods'] } },
      {
        id: 'idb', name: 'idb (taps and typing in the simulator)', foundOnly: true, bins: ['idb'],
        detect: (sys) => import('../ios/mackit.mjs').then((d) => d.detectIdb(sys)),
        cannot: () => IDB_GET,
      },
    ],
  },
  {
    id: 'browser',
    title: 'Light browser',
    summary: 'Chrome\'s headless shell (Chrome for Testing), where Playwright has not put one: the Check\'s look uses it where no full Chrome, Chromium or Edge is installed, and the Playwright connector on a Linux without a display and without Google Chrome, with its sandbox on. Everywhere else both keep the full browser, since on some pages the shell gives other results, and Set up suggests the kit only where one of them would use it. It goes into Hoprig\'s own folder, never the workspace. Optional.',
    defaultOn: false,
    items: [
      {
        id: 'headless-shell', name: 'Chrome\'s headless shell',
        detect: (sys) => import('./browserkit.mjs').then((d) => d.detectShell(sys)),
        steps: browserSteps,
        cannot: (sys) => `Chrome for Testing builds no headless shell for this computer (${sys.platform}, ${sys.arch}).`,
      },
    ],
  },
];

export const KIT_IDS = KITS.map((k) => k.id);
export const XCODE_GET = 'Hoprig does not download Xcode (Apple\'s download needs your Apple ID, which Hoprig never asks for): install it from the App Store, or download Xcode.xip in your browser from https://developer.apple.com/download/ and open it; Hoprig finds it in Applications.';
export const IDB_GET = 'idb comes from Meta\'s own Homebrew source, which Hoprig does not add: brew tap facebook/fb, brew trust facebook/fb, brew install idb-companion, then pipx install fb-idb. Without it the simulator still shows its screen; taps and typing need it.';
/** Where Xcode's command line tools are: the Xcode found in Applications (mackit.mjs xcodeAppOf), else the usual place. */
export const XCODE_DEVELOPER = (sys) => `${(sys && sys.exists && xcodeAppOf(sys)) || '/Applications/Xcode.app'}/Contents/Developer`;
export const kitById = (id) => KITS.find((k) => k.id === id) || null;

export const majorOf = (v) => (/(\d+)\./.exec(String(v || '')) || [])[1] || null;
export const minorOf = (v) => {
  const m = /(\d+)\.(\d+)/.exec(String(v || ''));
  return m ? `${m[1]}.${m[2]}` : null;
};
/** True when `date` (YYYY-MM-DD) has passed. */
export const pastEol = (date, now = Date.now()) => Boolean(date) && Date.parse(`${date}T00:00:00Z`) < now;

/** Prefix sudo unless we already are root. brew and winget never run under sudo. */
const su = (sys, argv) => (sys.root || sys.platform !== 'linux' ? argv : ['sudo', ...argv]);

/** The command that installs distro `packages` with `sys.pm` (one argv), or null. */
export function pmInstall(sys, packages) {
  const pk = [...new Set(packages)];
  if (!pk.length) return null;
  switch (sys.pm) {
    case 'apt': return su(sys, ['env', 'DEBIAN_FRONTEND=noninteractive', 'apt-get', 'install', '-y', ...pk]);
    case 'dnf': return su(sys, ['dnf', 'install', '-y', ...pk]);
    case 'yum': return su(sys, ['yum', 'install', '-y', ...pk]);
    case 'pacman': return su(sys, ['pacman', '-S', '--needed', '--noconfirm', ...pk]);
    case 'zypper': return su(sys, ['zypper', '--non-interactive', 'install', ...pk]);
    case 'apk': return su(sys, ['apk', 'add', ...pk]);
    case 'brew': return ['brew', 'install', ...pk];
    default: return null;
  }
}

/** pmInstall without the flags that answer yes for the person (one argv, or null): the package manager lists what it
 * would change, and asks first. Shown, never run. */
export function askingInstall(sys, packages) {
  const argv = pmInstall(sys, packages);
  if (!argv) return null;
  return argv.filter((a, i) => !['-y', '--noconfirm', '--non-interactive', 'DEBIAN_FRONTEND=noninteractive'].includes(a) && !(a === 'env' && argv[i + 1] === 'DEBIAN_FRONTEND=noninteractive'));
}

const aptUpdate = (sys) => su(sys, ['env', 'DEBIAN_FRONTEND=noninteractive', 'apt-get', 'update']);
const wingetInstall = (id) => ['winget', 'install', '-e', '--id', id, '--accept-package-agreements', '--accept-source-agreements'];

function nodeSteps(sys) {
  if (sys.platform === 'win32' || sys.pm === 'apk') return null; // winget id / apk packages
  // A workspace and no nvm anywhere: the new nvm goes to its place in development/ (NVM_DIR set for these steps only;
  // nvm's install.sh wants the folder to exist). The place comes in as an argument ($1), never inside the script.
  if (sys.nvm && sys.nvm.newAt) {
    return [
      { argv: ['bash', '-c', `mkdir -p "$1" && export NVM_DIR="$1" && { [ -s "$NVM_DIR/nvm.sh" ] || curl -o- ${NVM_INSTALL} | bash; }`, 'bash', sys.nvm.newAt], admin: false, nvmDir: sys.nvm.newAt, why: `nvm ${NVM_VERSION}, for you only, into ${DEV_PLACES.nvm.rel}` },
      { argv: ['bash', '-c', 'export NVM_DIR="$1"; . "$NVM_DIR/nvm.sh" && nvm install --lts', 'bash', sys.nvm.newAt], admin: false, nvmDir: sys.nvm.newAt, why: 'Node.js LTS with nvm' },
    ];
  }
  const nvmDir = '"${NVM_DIR:-$HOME/.nvm}"';
  return [
    { argv: ['bash', '-c', `[ -s ${nvmDir}/nvm.sh ] || curl -o- ${NVM_INSTALL} | bash`], admin: false, why: `nvm ${NVM_VERSION}, for you only` },
    { argv: ['bash', '-c', `export NVM_DIR=${nvmDir}; . "$NVM_DIR/nvm.sh" && nvm install --lts`], admin: false, why: 'Node.js LTS with nvm' },
  ];
}

/** A path for people: the home folder as "~". */
const tildeAt = (p, home) => (home && (p === home || p.startsWith(`${home}/`)) ? `~${p.slice(home.length)}` : p);
const sizeAbout = (n) => (n >= 1e9 ? `about ${Math.round(n / 1e8) / 10} GB` : `about ${Math.round(n / 1e6)} MB`);

/**
 * The Flutter kit's install: one step that is not a command (`do`, run inside Hoprig by devinstall.mjs). Only with a
 * workspace (it goes into development/), and only where Flutter publishes an archive for this CPU.
 */
function flutterSteps(sys) {
  if (sys.platform === 'win32' || !sys.ws) return null;
  if (!(sys.arch === 'x64' || (sys.platform === 'darwin' && sys.arch === 'arm64'))) return null;
  const place = `${sys.ws}/${DEV_PLACES.flutter.rel}`;
  const os = sys.platform === 'darwin' ? 'macos' : 'linux';
  return [{
    do: 'flutter', admin: false, why: 'Flutter, the stable release',
    words: `download Flutter's current stable release (the one ${FLUTTER.list.replace('<os>', os)} names) from ${FLUTTER.host} over https, ${sizeAbout(FLUTTER.download)} (${sizeAbout(FLUTTER.disk)} on disk), check its sha256, unpack it into ${tildeAt(place, sys.home)}`,
    download: { what: 'Flutter\'s current stable release', host: FLUTTER.host, list: FLUTTER.list.replace('<os>', os), download: FLUTTER.download, disk: FLUTTER.disk, checksum: 'sha256' },
    place, ws: sys.ws, home: sys.home, platform: sys.platform, arch: sys.arch, data: FLUTTER, tools: { platform: sys.platform, has: sys.has },
  }];
}

/**
 * The Android kit's install: one step that is not a command (devinstall.mjs). Only with a workspace; the list says
 * which archive fits this computer.
 */
function androidSteps(sys) {
  if (sys.platform === 'win32' || !sys.ws) return null;
  const place = `${sys.ws}/${DEV_PLACES.androidSdk.rel}`;
  return [{
    do: 'android-sdk', admin: false, why: 'the Android SDK command-line tools',
    words: `download the Android SDK command-line tools (the ones ${ANDROID.list} names) from ${ANDROID.host} over https, ${sizeAbout(ANDROID.download)}, check their sha1 (the only checksum Google's list gives), unpack them into ${tildeAt(place, sys.home)}/cmdline-tools/latest`,
    download: { what: 'the Android SDK command-line tools', host: ANDROID.host, list: ANDROID.list, download: ANDROID.download, disk: ANDROID.disk, checksum: 'sha1' },
    place, ws: sys.ws, home: sys.home, platform: sys.platform, arch: sys.arch, data: ANDROID, tools: { platform: sys.platform, has: sys.has },
  }];
}

/**
 * The browser kit's install: one step that is not a command (browserkit.mjs, run by devinstall.mjs), into Hoprig's
 * own state folder. Only where the pin has a zip for this computer.
 */
function browserSteps(sys) {
  const pin = loadPin();
  const p = shellPlatform(sys.platform, sys.arch);
  if (!pin || !p) return null;
  const e = pin.platforms[p];
  const state = sys.stateDir || stateDir();
  const place = shellPlace(state, pin.version);
  return [{
    do: 'browser', admin: false, why: `Chrome's headless shell ${pin.version}`,
    words: `download Chrome's headless shell ${pin.version} (Chrome for Testing, Stable) from ${SHELL.host} over https, ${sizeAbout(e.size)} (${sizeAbout(e.unpacked)} on disk), check its sha256 against Hoprig's pin, start it once, then put it in ${tildeAt(place, sys.home)}`,
    download: { what: `Chrome's headless shell ${pin.version}`, host: SHELL.host, list: pin.list, download: e.size, disk: e.unpacked, checksum: 'sha256' },
    place, state, version: pin.version, home: sys.home, platform: sys.platform, arch: sys.arch, tools: { platform: sys.platform, has: sys.has, env: sys.env },
  }];
}

/** Titles as one list in words: "A", "A and B", "A, B and C". */
export const listWords = (xs) => (xs.length > 1 ? `${xs.slice(0, -1).join(', ')} and ${xs.at(-1)}` : xs.join(''));

/** The line a step is shown as: its command, or for a step Hoprig runs itself, its words. */
export const stepLine = (s, show) => (s.argv ? show(s.argv) : `(Hoprig) ${s.words}`);

/**
 * What a chosen kit adds in development/ beyond its installs: the adoption link of a tool found elsewhere (only where
 * the place does not exist), and the kits block's shell lines that are not in the start files yet (`sys.blockHas`).
 */
// A folder whose path holds a character a shell would read (a quote, `$(`, a backtick, a space) gets no line: it is
// said in `cannot`, with a line in single quotes for the owner to add himself.
function devSteps(id, results, plan, sys, named, cannot = []) {
  if (!sys.ws || sys.platform === 'win32') return [];
  const out = [];
  const lines = [];
  const add = (l, p) => {
    const value = shellValue(p, sys.home);
    if (value !== null) return lines.push({ ...l, value });
    const q = `'${p.replace(/'/g, `'\\''`)}'`;
    const own = l.prepend ? `PATH=${q}:"$PATH"; export PATH` : `export ${l.var}=${q}`;
    cannot.push({ kit: id, item: `${l.key}-line`, name: `the shell line for ${l.prepend ? `${tildeAt(p, sys.home)} on PATH` : l.var}`, why: `${tildeAt(p, sys.home)} holds a character a shell would read (a quote, $, a backtick, a space or another), so Hoprig writes no line for it. Add it to your shell start files yourself if you want it: ${own}` });
  };
  const base = { admin: false, kit: id, ws: sys.ws, home: sys.home, platform: sys.platform, shell: (sys.env || {}).SHELL || '' };
  // A link only for a kit the owner named (a tick, --kits, a recipe), never for one set-up picked by itself.
  const link = (a, name, item) => named.includes(id) && out.push({
    ...base, do: 'link', items: [item], from: a.from, place: a.place, why: `${name} found at ${tildeAt(a.from, sys.home)}: used where it is`,
    words: `make ${a.rel} a link to ${tildeAt(a.from, sys.home)} (nothing of it is moved, copied or changed)`,
  });
  if (id === 'flutter') {
    const r = (results || []).find((x) => x.id === 'flutter') || {};
    if (r.adopt) link(r.adopt, 'Flutter', 'flutter');
    // An adopted Flutter is reached through its link: without the link (a kit not named) no line points at the place.
    const coming = (r.state === 'ok' && (!r.adopt || named.includes(id))) || plan.steps.some((s) => s.do === 'flutter');
    if (coming && r.shellLine) add({ key: 'flutter', var: 'PATH', prepend: true }, `${sys.ws}/${DEV_PLACES.flutter.rel}/bin`);
  }
  if (id === 'android') {
    const r = (results || []).find((x) => x.id === 'android-sdk') || {};
    const s = (results || []).find((x) => x.id === 'android-studio') || {};
    if (r.adopt) link(r.adopt, 'The Android SDK', 'android-sdk');
    if (s.adopt) link(s.adopt, 'Android Studio', 'android-studio');
    // ANDROID_HOME and the SDK's tools on PATH, at the place: only when the SDK is (or will be) there and no
    // ANDROID_HOME of the owner's names another folder.
    const coming = (r.state === 'ok' && (!r.adopt || named.includes(id))) || plan.steps.some((x) => x.do === 'android-sdk');
    if (coming && r.shellLine) {
      const sdk = `${sys.ws}/${DEV_PLACES.androidSdk.rel}`;
      add({ key: 'android-home', var: 'ANDROID_HOME' }, sdk);
      add({ key: 'android-tools', var: 'PATH', prepend: true }, `${sdk}/cmdline-tools/latest/bin`);
      add({ key: 'android-adb', var: 'PATH', prepend: true }, `${sdk}/platform-tools`);
    }
  }
  if (id === 'node' && sys.nvm) {
    // An nvm found elsewhere keeps its own lines (they set NVM_DIR to where it is): only the link is added. A new one
    // at the place, or one that is there already, gets NVM_DIR in the block.
    if (sys.nvm.adopt) link(sys.nvm.adopt, 'nvm', 'node');
    const fresh = sys.nvm.newAt && plan.steps.some((s) => s.nvmDir === sys.nvm.newAt);
    if (fresh || (sys.nvm.from === 'workspace' && sys.nvm.placeKind === 'folder')) add({ key: 'nvm', var: 'NVM_DIR' }, `${sys.ws}/${DEV_PLACES.nvm.rel}`);
  }
  if (id === 'fvm') {
    const r = (results || []).find((x) => x.id === 'fvm') || {};
    if (r.state === 'ok' || plan.steps.length) add({ key: 'fvm', var: 'FVM_CACHE_PATH' }, `${sys.ws}/${DEV_PLACES.fvm.rel}`);
  }
  const due = typeof sys.blockHas === 'function' ? lines.filter((l) => !sys.blockHas(l)) : [];
  if (due.length) {
    out.push({
      ...base, do: 'shell', items: [], lines: due, why: 'the kits block in your shell start files',
      words: `write ${due.map((l) => (l.prepend ? `${l.value} on PATH` : `${l.var}=${l.value}`)).join(', ')} into the hoprig kits block of your shell start files (once, replaced in place)`,
    });
  }
  return out;
}

/** Whether this runs in an SSH session (OpenSSH for Windows sets these as it does elsewhere). */
export const sshSession = (env = {}) => !!(env.SSH_CONNECTION || env.SSH_CLIENT || env.SSH_TTY);

/**
 * Windows: whether this session has no desktop, where the Python install manager installs no Python: an SSH session,
 * and one Windows gives no SESSIONNAME (a service, a scheduled task, a remote shell without SSH's variables) or names
 * "Services". A desktop session has one: "Console" at the computer, "RDP-Tcp#<n>" over Remote Desktop.
 */
export const noDesktop = (env = {}) => sshSession(env) || !env.SESSIONNAME || /^services$/i.test(env.SESSIONNAME);

/** The command a person types in a window of their own to finish the Python kit (see pyWin). */
export const PY_INSTALL = ['pymanager', 'install', 'default'];

// The install manager puts the Pythons it installs, and their python/pip commands, in %LOCALAPPDATA%\Python\bin, and
// that folder is not on Path until it is added. Added to the user's Path in the registry as an expandable entry, once
// (the folder as it is stored, or expanded, already there: nothing is written). Read and written with the registry's own
// calls, not [Environment]::SetEnvironmentVariable: Windows PowerShell 5.1 writes that as plain text, and every
// %USERPROFILE% in the user's Path would stop being expanded.
export const PY_BIN = '%LOCALAPPDATA%\\Python\\bin';
export const PY_PATH_SCRIPT = `$ErrorActionPreference = 'Stop'
$k = [Microsoft.Win32.Registry]::CurrentUser.CreateSubKey('Environment')
$old = [string]$k.GetValue('Path', '', 'DoNotExpandEnvironmentNames')
$dir = '${PY_BIN.replace(/\\\\/g, '\\')}'
$want = [Environment]::ExpandEnvironmentVariables($dir).TrimEnd('\\')
$have = @($old -split ';' | Where-Object { $_ -ne '' })
if (-not ($have | Where-Object { [Environment]::ExpandEnvironmentVariables($_).Trim('"').TrimEnd('\\') -ieq $want })) {
  $k.SetValue('Path', (@($have) + $dir) -join ';', [Microsoft.Win32.RegistryValueKind]::ExpandString)
}`;

function pyWin(sys) {
  if (sys.platform !== 'win32') return null;
  const ps = ['powershell.exe', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', Buffer.from(PY_PATH_SCRIPT, 'utf16le').toString('base64')];
  // The install manager alone gives no Python: its first `python` would install one, but not in a session without a
  // desktop, and its docs advise an explicit install. `pymanager` (not `py`: an older launcher may hold that name). In
  // an SSH session the install manager only updates itself, so that step is left to the person, in a window of their
  // own on that computer (setup.mjs says so at the end); so in any session without a desktop (noDesktop). The Path
  // folder is added either way. An install manager that is here already is not installed again (winget would fail
  // with "already installed", and the kit's later steps would be skipped).
  const here = typeof sys.has === 'function' && sys.has('pymanager');
  return [
    ...(here ? [] : [{ argv: ['winget', 'install', '9NQ7512CXL7T', '-e', '--accept-package-agreements', '--disable-interactivity'], admin: false, why: 'the Python install manager' }]),
    ...(noDesktop(sys.env) ? [] : [{ argv: PY_INSTALL, admin: false, why: 'the newest Python, for you only' }]),
    { argv: ps, admin: false, why: `${PY_BIN.replace(/\\\\/g, '\\')} on your Path` },
  ];
}

/** dpkg's name for this CPU (what `dpkg --print-architecture` prints). */
export const debArch = (arch) => ({ x64: 'amd64', arm64: 'arm64', arm: 'armhf', ia32: 'i386' }[arch] || arch);

function ghSteps(sys) {
  if (sys.platform === 'win32' || ['pacman', 'apk', 'brew'].includes(sys.pm)) return null;
  if (sys.pm === 'apt') {
    const line = `deb [arch=${debArch(sys.arch)} signed-by=${GH_KEYRING}] https://cli.github.com/packages stable main`;
    return [
      { argv: su(sys, ['mkdir', '-p', '-m', '755', '/etc/apt/keyrings']), admin: !sys.root, why: 'make the folder for GitHub\'s signing key' },
      { argv: su(sys, ['curl', '-fsSL', '-o', GH_KEYRING, 'https://cli.github.com/packages/githubcli-archive-keyring.gpg']), admin: !sys.root, why: 'download GitHub\'s package signing key' },
      { argv: su(sys, ['chmod', 'go+r', GH_KEYRING]), admin: !sys.root, why: 'let the package manager read that key' },
      { argv: su(sys, ['sh', '-c', `echo '${line}' > /etc/apt/sources.list.d/github-cli.list`]), admin: !sys.root, why: 'add GitHub\'s package list' },
      { argv: aptUpdate(sys), admin: !sys.root, why: 'refresh the package lists' },
      { argv: pmInstall(sys, ['gh']), admin: !sys.root },
    ];
  }
  if (sys.pm === 'dnf') {
    return sys.dnf5
      ? [
        { argv: su(sys, ['dnf', 'install', '-y', 'dnf5-plugins']), admin: !sys.root, why: 'the dnf plugins that add a package list' },
        { argv: su(sys, ['dnf', 'config-manager', 'addrepo', `--from-repofile=${GH_REPO_RPM}`]), admin: !sys.root, why: 'add GitHub\'s package list' },
        { argv: su(sys, ['dnf', 'install', '-y', 'gh']), admin: !sys.root },
      ]
      : [
        { argv: su(sys, ['dnf', 'install', '-y', 'dnf-command(config-manager)']), admin: !sys.root, why: 'the dnf plugin that adds a package list' },
        { argv: su(sys, ['dnf', 'config-manager', '--add-repo', GH_REPO_RPM]), admin: !sys.root, why: 'add GitHub\'s package list' },
        { argv: su(sys, ['dnf', 'install', '-y', 'gh']), admin: !sys.root },
      ];
  }
  if (sys.pm === 'zypper') {
    return [
      { argv: su(sys, ['zypper', '--non-interactive', 'addrepo', GH_REPO_RPM]), admin: !sys.root, why: 'add GitHub\'s package list' },
      { argv: su(sys, ['zypper', '--non-interactive', '--gpg-auto-import-keys', 'ref']), admin: !sys.root, why: 'refresh the package lists' },
      { argv: su(sys, ['zypper', '--non-interactive', 'install', 'gh']), admin: !sys.root },
    ];
  }
  return null;
}

function dockerSteps(sys) {
  if (sys.platform === 'darwin') return [{ argv: ['brew', 'install', '--cask', 'docker-desktop'], admin: false, why: 'Docker Desktop; open it once to finish' }];
  if (sys.platform === 'win32') return null; // winget id
  if (!['apt', 'dnf', 'yum'].includes(sys.pm)) return null; // distro packages
  // Root downloads the script it runs, into its own home: a fixed name in the shared temporary folder could be made
  // first by another account, kept writable for itself, and changed after the download, before sudo runs it.
  // Root's home is read from the system (detect.mjs sysFacts), /root when it could not be.
  const file = `${(sys.rootHome || '/root').replace(/\/+$/, '') || '/root'}/get-docker.sh`;
  const out = [
    { argv: su(sys, ['curl', '-fsSL', 'https://get.docker.com', '-o', file]), admin: !sys.root, why: 'Docker\'s own install script' },
    { argv: su(sys, ['sh', file]), admin: !sys.root },
  ];
  if (!sys.root && sys.user) out.push({ argv: ['sudo', 'usermod', '-aG', 'docker', sys.user], admin: true, why: 'use Docker without sudo (after you log in again)' });
  return out;
}

/** The commands that start MariaDB where its package does not (shown for the person to run, never run). */
export function mariadbStart(sys) {
  const enable = ['systemctl', 'enable', '--now', 'mariadb'];
  switch (sys.pm) {
    case 'dnf': case 'yum': case 'zypper': return [su(sys, enable)];
    case 'pacman': return [su(sys, ['mariadb-install-db', '--user=mysql', '--basedir=/usr', '--datadir=/var/lib/mysql']), su(sys, enable)];
    case 'apk': return [su(sys, ['rc-service', 'mariadb', 'setup']), su(sys, ['rc-service', 'mariadb', 'start']), su(sys, ['rc-update', 'add', 'mariadb', 'default'])];
    case 'brew': return [['brew', 'services', 'start', 'mariadb']];
    default: return []; // apt: Debian's package starts and enables it itself
  }
}

/** A kit's `after` sentence on this computer (it may depend on the package manager). */
export const afterText = (kit, sys) => (typeof kit.after === 'function' ? kit.after(sys) : kit.after || null);
/** False for a kit of another OS only (the iPhone kit is a Mac's): it is not shown at all there. */
export const kitShown = (kit, platform) => !kit.platforms || kit.platforms.includes(platform);
/** False where Hoprig does not set the kit up (the new optional kits on Windows, a kit of another OS). */
export const kitCovered = (kit, platform) => kitShown(kit, platform) && !(kit.windows === false && platform === 'win32');
/** The kits that are left out on this OS by name ("not covered on Windows"): not those of another OS only. */
export const notCoveredHere = (platform) => KITS.filter((k) => kitShown(k, platform) && !kitCovered(k, platform));

/** True when the item is meant for this OS. */
export const itemHere = (item, platform) => !item.platforms || item.platforms.includes(platform);

/**
 * The steps that install `missing` items of one kit: [{ argv, admin, interactive?, why?, items }]. Items without a
 * way to install here are returned in `cannot`. Pure: the same input always gives the same arrays.
 */
export function kitSteps(kit, missing, sys) {
  const steps = [];
  const cannot = [];
  const pkgs = [];
  const pkgItems = [];
  const seen = new Set();
  for (const item of missing) {
    if (item.kind) continue; // identity and sign-in are asked, not installed
    const custom = item.steps ? item.steps(sys) : null;
    // Windows without a winget that starts: neither a winget step nor one that needs what winget would have installed.
    if (noWinget(sys) && (item.winget || (custom && custom.some((s) => s.argv && s.argv[0] === 'winget')))) {
      cannot.push(viaInstaller(item));
      continue;
    }
    if (custom) {
      const key = JSON.stringify(custom.map((s) => s.argv || s.do));
      if (!seen.has(key)) {
        seen.add(key);
        steps.push(...custom.map((s) => ({ ...s, items: [item.id] })));
      } else for (const s of steps) if (JSON.stringify(s.argv) === JSON.stringify(custom[0].argv)) s.items.push(item.id);
      continue;
    }
    if (sys.platform === 'win32') {
      if (item.winget) {
        const argv = wingetInstall(item.winget);
        const found = steps.find((s) => JSON.stringify(s.argv) === JSON.stringify(argv));
        if (found) found.items.push(item.id);
        else steps.push({ argv, admin: false, interactive: true, items: [item.id] });
      } else cannot.push(item);
      continue;
    }
    const p = item.packages && item.packages[sys.pm];
    if (p && sys.pm) {
      pkgs.push(...p);
      pkgItems.push(item.id);
    } else cannot.push(item);
  }
  if (pkgs.length) steps.unshift({ argv: pmInstall(sys, pkgs), admin: sys.platform === 'linux' && !sys.root, items: pkgItems });
  return { steps, cannot };
}

/**
 * The whole plan for the chosen kits and what detection found ({ kitId: [ { item, state } ] }): apt's package
 * lists are refreshed once at the start (on a fresh machine they are empty); Homebrew is installed first on a Mac
 * without it. Returns { steps, cannot, admin }.
 */
// `named`: the kits the owner named (a tick, --kits, a recipe): only those adopt a tool by a link in development/.
export function buildPlan(kitIds, found, sys, { extra = {}, named = [] } = {}) {
  const steps = [];
  const cannot = [];
  let brewFirst = false;
  for (const id of kitIds) {
    const kit = kitById(id);
    if (!kit || !kitCovered(kit, sys.platform)) continue;
    // A missing item that detection holds back (`hold`: MariaDB where only MySQL's client is here) is never planned:
    // it is said, with its reason, among what cannot be installed.
    const held = (found[id] || []).filter((r) => r.state === 'missing' && r.hold);
    const missing = (found[id] || []).filter((r) => r.state === 'missing' && !r.hold).map((r) => kit.items.find((i) => i.id === r.id)).filter(Boolean);
    cannot.push(...held.map((r) => ({ kit: id, item: r.id, name: (kit.items.find((i) => i.id === r.id) || {}).name || r.id, why: r.hold })));
    // `extra`: steps a kit adds for this computer (another PHP series a project needs, optional.mjs), after its own.
    const more = (extra[id] || []).map((s) => ({ ...s, kit: id }));
    if (!missing.length) {
      steps.push(...more, ...devSteps(id, found[id], { steps: more }, sys, named, cannot));
      continue;
    }
    // Homebrew first on a Mac without it: for an item brew installs from its packages, or whose own step is a brew
    // command (Docker Desktop's cask).
    const byBrew = (i) => !i.kind && ((i.packages && i.packages.brew && !(i.steps && i.steps(sys))) || (i.steps && (i.steps(sys) || []).some((s) => s.argv && s.argv[0] === 'brew')));
    if (sys.platform === 'darwin' && sys.pm !== 'brew' && missing.some(byBrew)) brewFirst = true;
    const plan = kitSteps(kit, missing, { ...sys, pm: sys.platform === 'darwin' && brewFirst ? 'brew' : sys.pm });
    const own = plan.steps.map((s) => ({ ...s, kit: id }));
    steps.push(...own, ...more, ...devSteps(id, found[id], { steps: own }, sys, named, cannot));
    cannot.push(...plan.cannot.map((i) => ({ kit: id, item: i.id, name: i.name, why: i.cannot ? i.cannot(sys) : null })));
  }
  if (sys.pm === 'apt' && steps.some((s) => s.argv && s.argv.includes('apt-get') && s.argv.includes('install'))) {
    steps.unshift({ argv: aptUpdate(sys), admin: !sys.root, kit: null, items: [], why: 'refresh the package lists' });
  }
  if (brewFirst) steps.unshift({ argv: ['/bin/bash', '-c', BREW_INSTALL], admin: false, interactive: true, kit: null, items: ['brew'], why: 'Homebrew (https://brew.sh); it asks for your password itself' });
  return { steps, cannot, admin: steps.some((s) => s.admin) };
}

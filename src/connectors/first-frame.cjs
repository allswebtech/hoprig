// Playwright MCP's init page (--init-page) for the Playwright connector on Chrome's headless shell
// (runfile.mjs lightBrowser). In an empty tab that has drawn no frame yet, the shell draws the first page's top-left
// element hovered; full Chrome does not. One frame of the empty tab clears it (measured with Playwright MCP 0.0.86).
// Playwright MCP runs this for every new tab, popups included, and a tab whose init page throws or never ends is dead
// for the session. So it waits only in an empty tab, at most a second, and never throws: a tab that is already on a
// page, moves on by itself or closes is left as it is. CommonJS: Playwright MCP loads the file with require().
exports.default = async ({ page }) => {
  try {
    if (page.url() !== 'about:blank') return;
    let timer;
    const bound = new Promise((resolve) => { timer = setTimeout(resolve, 1000); });
    await Promise.race([page.evaluate(() => new Promise(requestAnimationFrame)), bound]).finally(() => clearTimeout(timer));
  } catch {
    // the tab went on to another page or closed: nothing to clear
  }
};

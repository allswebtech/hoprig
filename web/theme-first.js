// The colours chosen in Settings (lib.js applyPageTheme, saved as pref:page.theme) on the first paint, before the
// styles and app.js load: a page opening in a desktop window, or on a slow computer, is never white in a dark desktop.
// A classic script of its own, as the page allows no inline script. "System" or no choice: the browser decides.
(function () {
  try {
    var t = JSON.parse(localStorage.getItem('pref:page.theme'));
    if (t === 'dark' || t === 'light') document.documentElement.setAttribute('data-theme', t);
  } catch (e) {
    /* no saved choice, or no storage: the system colours */
  }
})();

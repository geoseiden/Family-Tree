/* ============================================================
   theme.js — the light / dark switch.

   Three states are stored, not two:

     "light" / "dark"  -> an explicit choice, remembered on this
                          device in localStorage
     unset             -> follow the operating system, and keep
                          following it if the system flips

   The <html data-theme> attribute is set by a tiny inline script
   in the <head> of every page (see FT_THEME_BOOT below) so the
   correct colours are painted on the very first frame — without
   it the page would flash white before this file loads.
   ============================================================ */

const FT_THEME_KEY = "ft-theme";

function ftSystemTheme() {
  return window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches
    ? "dark" : "light";
}

function ftStoredTheme() {
  try {
    const v = localStorage.getItem(FT_THEME_KEY);
    return v === "light" || v === "dark" ? v : null;
  } catch (_) { return null; }   // private mode / storage blocked
}

/** the theme actually on screen right now */
function ftCurrentTheme() {
  return document.documentElement.getAttribute("data-theme") || ftSystemTheme();
}

function ftApplyTheme(theme) {
  document.documentElement.setAttribute("data-theme", theme);
  document.querySelectorAll(".theme-toggle").forEach(b => {
    b.setAttribute("title", theme === "dark" ? "Switch to light mode" : "Switch to dark mode");
    b.setAttribute("aria-label", b.getAttribute("title"));
    b.setAttribute("aria-pressed", String(theme === "dark"));
  });
  window.dispatchEvent(new CustomEvent("ft:theme", { detail: { theme } }));
}

/** flip to the other theme and remember the choice */
function ftToggleTheme() {
  const next = ftCurrentTheme() === "dark" ? "light" : "dark";
  try { localStorage.setItem(FT_THEME_KEY, next); } catch (_) {}
  ftApplyTheme(next);
}

/** forget the choice and go back to following the system */
function ftFollowSystem() {
  try { localStorage.removeItem(FT_THEME_KEY); } catch (_) {}
  ftApplyTheme(ftSystemTheme());
}

/* the toggle button, ready to drop into any .top-right */
const FT_THEME_BUTTON =
  '<button class="icon-btn theme-toggle" type="button" title="Switch theme">' +
  '<svg class="i-moon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" ' +
  'stroke-linecap="round" stroke-linejoin="round"><path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/></svg>' +
  '<svg class="i-sun" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" ' +
  'stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="4.2"/>' +
  '<path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>' +
  '</button>';

(function initTheme() {
  // the toggle markup is injected here so no page has to carry it
  document.querySelectorAll(".theme-slot").forEach(slot => {
    slot.outerHTML = FT_THEME_BUTTON;
  });
  document.querySelectorAll(".theme-toggle").forEach(b => {
    b.addEventListener("click", ftToggleTheme);
  });

  // no explicit choice? keep tracking the system as it changes
  if (!ftStoredTheme() && window.matchMedia) {
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const onChange = () => { if (!ftStoredTheme()) ftApplyTheme(ftSystemTheme()); };
    mq.addEventListener ? mq.addEventListener("change", onChange) : mq.addListener(onChange);
  }

  ftApplyTheme(ftCurrentTheme());
})();

/* ============================================================
   branding.js — the family's own name and logo.

   Both live in the site's private storage (not in the repo and
   not in people.json), so they can be changed on the /admin page
   at any moment without re-uploading the tree. The Worker serves
   them from /api/settings; every page asks once and paints the
   result into its top bar.

   Falling back is deliberate at each step:
     admin setting -> title inside people.json -> "Family Tree"
   so the site still reads correctly on a fresh install, and when
   previewing the repo statically with no Worker running.
   ============================================================ */

const BRANDING = { title: "", logo: null };

async function loadBranding() {
  try {
    const res = await fetch("/api/settings", { cache: "no-store" });
    if (res.ok) {
      const s = await res.json();
      BRANDING.title = typeof s.title === "string" ? s.title : "";
      BRANDING.logo = s.logo || null;
    }
  } catch (_) {
    /* no Worker (static preview) — the built-in name and logo stand */
  }
  return BRANDING;
}

/** the name to show: admin setting, else whatever the data carries */
function brandingTitle(fallback) {
  return BRANDING.title || fallback || "Family Tree";
}

/**
 * Paint the name and logo into the page.
 * @param {string} [fallback]  title from people.json, if this page has one
 * @param {string} [pageLabel] e.g. "Members" -> "Members — <family name>"
 */
function applyBranding(fallback, pageLabel) {
  const title = brandingTitle(fallback);

  document.querySelectorAll(".brand-name").forEach(el => { el.textContent = title; });
  document.title = pageLabel ? `${pageLabel} — ${title}` : title;

  if (BRANDING.logo) {
    document.querySelectorAll(".brand .logo").forEach(el => {
      if (el.tagName.toLowerCase() === "img") { el.src = BRANDING.logo; return; }
      const img = document.createElement("img");
      img.className = el.getAttribute("class") || "logo";
      img.src = BRANDING.logo;
      img.alt = "";
      el.replaceWith(img);
    });
    let icon = document.querySelector('link[rel="icon"]');
    if (!icon) {
      icon = document.createElement("link");
      icon.rel = "icon";
      document.head.appendChild(icon);
    }
    icon.href = BRANDING.logo;
  }
}

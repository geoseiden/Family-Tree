/* ============================================================
   config.js — the ONE place that defines the global design of
   the tree. Change a value here and EVERY card / EVERY
   connection line updates at once. Pure data-driven design.

   (Pure colours/fonts for cards also live as CSS variables in
   css/style.css :root — this file controls geometry, which
   fields show, and the connection-line look.)
   ============================================================ */

const CONFIG = {
  // ---- global CARD design ----
  card: {
    width: 168,
    height: 168,
    // which fields appear on every tree card
    // (the full profile page always shows everything)
    showPhoto: true,
    showDates: true,
    showProfession: false,
    showDeceasedMark: false,
  },

  // ---- global LAYOUT spacing ----
  layout: {
    coupleGap: 46,   // gap between spouses inside a couple (room for ring badge)
    siblingGap: 30,  // gap between sibling family blocks
    rowGap: 86,      // vertical gap between generations
  },

  // ---- global CONNECTION-LINE design ----
  // "auto" = take the colour from the light/dark theme in css/style.css.
  // Put a real colour here instead to pin it in both themes.
  connectors: {
    spouse: { color: "auto", width: 2 },      // spouse ↔ spouse
    parent: { color: "auto", width: 2 },      // parent → child
    dot: { color: "auto", r: 3.5 },           // junction dots on the lines
    marriage: { ring: "auto", bg: "auto", r: 13 }, // interlocking-rings badge
  },

  // ---- what the tree shows when the page FIRST opens ----
  openView: {
    // true  -> zoom in on the person at the top of the tree
    // false -> fit the whole tree on screen (the original behaviour)
    focusTop: true,
    zoom: 1,          // scale when focusing; 1 = cards at natural size
    topOffset: 0.28,  // where that person sits vertically:
                      // 0 = hard against the top edge, 0.5 = centred
  },
};

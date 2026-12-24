import localFont from "next/font/local";
import "./fonts.css";

// The site's two typefaces, stored with the site so a build never has to reach Google Fonts.
// Downloading them at build time failed three Vercel builds on 24 Dec 2026, and every change,
// including switching click & collect off, needs a build that works.
//
// The files in src/fonts are the exact ones Google Fonts served for these weights (24 Dec 2026),
// split the way Google splits them: the Latin file loads on every page (preloaded), and the
// files for other accented letters (Polish ł, Romanian ș, Vietnamese ễ...) only download when a
// page shows one, such as in a customer's name. Same files and the same rules as before, so pages
// look the same. Both fonts are under the SIL Open Font License (src/fonts/OFL-*.txt).
//
// The stand-in fonts shown while these load are in fonts.css, with the sizes Google's version used.
// next/font wants every option written out in full, hence the repeated paths and ranges. Each font
// lists its files in Google's order (Vietnamese, other accents, then Latin): where the letter ranges
// overlap, the one listed last wins.

/** Headings: Bricolage Grotesque 600, 700 and 800, as the --font-display variable. */
const displayVietnamese = localFont({
  src: [
    { path: "../fonts/bricolage-grotesque-vietnamese-wght-normal.woff2", weight: "600" },
    { path: "../fonts/bricolage-grotesque-vietnamese-wght-normal.woff2", weight: "700" },
    { path: "../fonts/bricolage-grotesque-vietnamese-wght-normal.woff2", weight: "800" },
  ],
  style: "normal",
  display: "swap",
  preload: false,
  adjustFontFallback: false,
  variable: "--font-display-vietnamese",
  declarations: [
    { prop: "font-family", value: "Bricolage Grotesque" },
    { prop: "font-stretch", value: "100%" },
    { prop: "unicode-range", value: "U+0102-0103, U+0110-0111, U+0128-0129, U+0168-0169, U+01A0-01A1, U+01AF-01B0, U+0300-0301, U+0303-0304, U+0308-0309, U+0323, U+0329, U+1EA0-1EF9, U+20AB" },
  ],
});

const displayLatinExt = localFont({
  src: [
    { path: "../fonts/bricolage-grotesque-latin-ext-wght-normal.woff2", weight: "600" },
    { path: "../fonts/bricolage-grotesque-latin-ext-wght-normal.woff2", weight: "700" },
    { path: "../fonts/bricolage-grotesque-latin-ext-wght-normal.woff2", weight: "800" },
  ],
  style: "normal",
  display: "swap",
  preload: false,
  adjustFontFallback: false,
  variable: "--font-display-latin-ext",
  declarations: [
    { prop: "font-family", value: "Bricolage Grotesque" },
    { prop: "font-stretch", value: "100%" },
    { prop: "unicode-range", value: "U+0100-02BA, U+02BD-02C5, U+02C7-02CC, U+02CE-02D7, U+02DD-02FF, U+0304, U+0308, U+0329, U+1D00-1DBF, U+1E00-1E9F, U+1EF2-1EFF, U+2020, U+20A0-20AB, U+20AD-20C4, U+2113, U+2C60-2C7F, U+A720-A7FF" },
  ],
});

const display = localFont({
  src: [
    { path: "../fonts/bricolage-grotesque-latin-wght-normal.woff2", weight: "600" },
    { path: "../fonts/bricolage-grotesque-latin-wght-normal.woff2", weight: "700" },
    { path: "../fonts/bricolage-grotesque-latin-wght-normal.woff2", weight: "800" },
  ],
  style: "normal",
  display: "swap",
  adjustFontFallback: false,
  fallback: ["Bricolage Grotesque Fallback"],
  variable: "--font-display",
  declarations: [
    { prop: "font-family", value: "Bricolage Grotesque" },
    { prop: "font-stretch", value: "100%" },
    { prop: "unicode-range", value: "U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD" },
  ],
});

/** Body text: Figtree 400 to 700, as the --font-body variable. */
const bodyLatinExt = localFont({
  src: [
    { path: "../fonts/figtree-latin-ext-wght-normal.woff2", weight: "400" },
    { path: "../fonts/figtree-latin-ext-wght-normal.woff2", weight: "500" },
    { path: "../fonts/figtree-latin-ext-wght-normal.woff2", weight: "600" },
    { path: "../fonts/figtree-latin-ext-wght-normal.woff2", weight: "700" },
  ],
  style: "normal",
  display: "swap",
  preload: false,
  adjustFontFallback: false,
  variable: "--font-body-latin-ext",
  declarations: [
    { prop: "font-family", value: "Figtree" },
    { prop: "unicode-range", value: "U+0100-02BA, U+02BD-02C5, U+02C7-02CC, U+02CE-02D7, U+02DD-02FF, U+0304, U+0308, U+0329, U+1D00-1DBF, U+1E00-1E9F, U+1EF2-1EFF, U+2020, U+20A0-20AB, U+20AD-20C4, U+2113, U+2C60-2C7F, U+A720-A7FF" },
  ],
});

const body = localFont({
  src: [
    { path: "../fonts/figtree-latin-wght-normal.woff2", weight: "400" },
    { path: "../fonts/figtree-latin-wght-normal.woff2", weight: "500" },
    { path: "../fonts/figtree-latin-wght-normal.woff2", weight: "600" },
    { path: "../fonts/figtree-latin-wght-normal.woff2", weight: "700" },
  ],
  style: "normal",
  display: "swap",
  adjustFontFallback: false,
  fallback: ["Figtree Fallback"],
  variable: "--font-body",
  declarations: [
    { prop: "font-family", value: "Figtree" },
    { prop: "unicode-range", value: "U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD" },
  ],
});

/**
 * Class names for <html>. They set --font-display and --font-body. The accent files' classes are
 * listed too because the build drops any font that nothing uses, and with it their @font-face rules.
 */
export const fontClassNames = [displayVietnamese, displayLatinExt, display, bodyLatinExt, body].map((font) => font.variable).join(" ");

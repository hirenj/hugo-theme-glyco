// Secret mode (plans/secret-neon-mode.md, plans/theme-takeover-architecture.md): type the Konami
// code anywhere (or, on touch devices, keep tapping the page header for 10s) to toggle a whole-page
// theme takeover - a reskin plus every glycan-drawing widget switched to that theme's renderer.
// Not persisted - a reload, the same trigger again, or Escape all leave it.
//
// This file is only the trigger. It owns no themes: the consuming SITE decides which themes exist
// by passing `secretThemes` (a path to its own module) to webpack.base.conf.js, which aliases it
// to 'secret-themes' below. That module default-exports { name: descriptor }, each descriptor
// being a provider package's own theme export, e.g.
//
//     import * as neon from 'neon-glycan.js/theme';
//     import * as tinsel from 'tinsel-glycan.js/theme';
//     export default { neon, tinsel };
//
// A descriptor's own loadRenderer (see theme-takeover.js) registers its renderer with sviewer, so
// the site needn't. A site that passes nothing gets no-secret-themes.js ({}), and this file does
// nothing at all.
//
// WHICH registered theme a trigger applies comes from the `secretTheme` preference, so it can be
// changed without a redeploy: the logged-in user's own (the same /api/prefs blob as
// `color`/`renderer` - see auth/cloudflare.js) if they have one, else the site-wide default
// (/api/site-prefs, which is all an anonymous user gets). Both are set with ccg-shared-backend's
// `just set-user-pref` / `just set-site-pref`. Neither set, or a name this site didn't register,
// falls back to the site module's FIRST entry.
//
// The preference is fetched once at page load, not on trigger: applyTheme() has to run
// synchronously inside the activating keydown/pointerup so the theme's dynamic import() of its
// music starts within the user gesture (Tone.start() needs one). getLoginStatus()/getPrefs() are
// cached promises shared with ccg-userstatus, so this adds no extra request on a page that already
// shows the header's user widget.

import { registerTheme, applyTheme, revertTheme, isThemeActive } from './theme-takeover.js';
import { getLoginStatus, getPrefs, getSitePrefs } from './auth/cloudflare.js';
import themes from 'secret-themes';

const names = Object.keys(themes);
for (const name of names) registerTheme(name, themes[name]);

let preferred = names[0];
// The theme this trigger actually applied, so a revert targets it even if the preference
// resolved to something else in the meantime.
let applied = null;

function toggle() {
    if (applied && isThemeActive(applied)) {
        revertTheme(applied);
        applied = null;
    } else {
        applied = preferred;
        applyTheme(applied);
    }
}

// document.activeElement is retargeted to the shadow *host* when focus is inside an open shadow
// root - this codebase has real shadow-DOM text inputs a user could legitimately be typing into
// (ccg-search.js's own <input>, ccg-sugarbuilder's own linkage/donor form fields), so this drills
// through to the actual focused element before checking it.
function isTypingTarget() {
    let el = document.activeElement;
    while (el?.shadowRoot?.activeElement) el = el.shadowRoot.activeElement;
    return !!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable);
}

const SEQUENCE = ['ArrowUp', 'ArrowUp', 'ArrowDown', 'ArrowDown',
    'ArrowLeft', 'ArrowRight', 'ArrowLeft', 'ArrowRight', 'b', 'a'];

// Rapid tapping on the page header toggles too, for phones/tablets that have no arrow keys: keep
// tapping the header (header.html's `header.pageheader`: the logo bar and the menubar inside it)
// with no gap longer than MAX_GAP_MS, and once that unbroken streak has lasted TAP_STREAK_MS the
// theme toggles. Taps on a link there (the logo's home link, menu items) navigate instead.
//
// pointerup rather than pointerdown/click: for touch input it's pointerup that counts as a "user
// activation", so toggle() runs inside a real gesture and Tone.start() can unlock audio, same as
// the Konami keydown. Delegated from document so it doesn't matter when the menubar is parsed.
// Cost: one closest() lookup per pointerup anywhere on the page - negligible.
const MAX_GAP_MS = 500;
const TAP_STREAK_MS = 10000;

function installTriggers() {
    let index = 0;

    window.addEventListener('keydown', (ev) => {
        if (isTypingTarget()) return;

        if (ev.key === 'Escape') {
            if (applied && isThemeActive(applied)) { toggle(); ev.preventDefault(); }
            return;
        }

        const want = SEQUENCE[index];
        const got = want.length === 1 ? ev.key.toLowerCase() : ev.key;
        if (got === want) {
            index += 1;
            if (index === SEQUENCE.length) {
                index = 0;
                toggle();
            }
        } else {
            // Rolling restart: a wrong key might itself be a valid *first* key - the only
            // self-overlap this exact sequence has is SEQUENCE[0] ('ArrowUp') repeating at
            // SEQUENCE[1].
            index = (got === SEQUENCE[0]) ? 1 : 0;
        }
    });

    let streakStart = 0;
    let lastTap = 0;

    document.addEventListener('pointerup', (ev) => {
        if (!ev.target.closest?.('header.pageheader')) return;

        const now = ev.timeStamp;
        if (now - lastTap > MAX_GAP_MS) streakStart = now;
        lastTap = now;

        if (now - streakStart >= TAP_STREAK_MS) {
            streakStart = now;
            lastTap = 0;
            toggle();
        }
    });
}

if (names.length) {
    installTriggers();
    const registered = (name) => Object.prototype.hasOwnProperty.call(themes, name);
    Promise.all([
        getSitePrefs(),
        getLoginStatus().then((loggedIn) => (loggedIn ? getPrefs() : {})),
    ]).then(([site, own]) => {
        // The user's own choice wins; an unregistered name in it falls through to the site's.
        const name = [own.secretTheme, site.secretTheme].find(registered);
        if (name) preferred = name;
    });
}

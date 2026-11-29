// Secret mode (plans/secret-neon-mode.md, plans/theme-takeover-architecture.md): type the Konami
// code anywhere (or, on touch devices, keep tapping the page header for 10s) to toggle a whole-page
// theme takeover - a reskin plus every glycan-drawing widget switched to that theme's renderer.
// Not persisted - a reload, the same trigger again, or Escape all leave it.
//
// This file is only the trigger. It owns no themes: they're one separately deployed bundle
// (glyco-themes, plans/theme-decoupling.md in glycome), served at /themes/ on every glyco.me
// environment and loaded here at run time, so a theme change is one deploy of that bundle with no
// site rebuilds. Its fixed-name index (/themes/js/widgets/index.js, a few KB, `no-cache` so
// usually a 304) exports
//
//     export const requires = 1;                   // theme-shared.js API_VERSION it was built for
//     export const themes = { neon, ice, ... };    // provider packages' theme descriptors
//
// and each descriptor's renderer, CSS and music are further dynamic imports inside the bundle,
// only fetched when that theme activates. The bundle's renderers build on the page's own glycan.js
// through theme-shared.js (imported below). A bundle built for another API version is skipped:
// no secret mode on that page rather than themes running against classes they weren't built for.
// A descriptor's own loadRenderer (see theme-takeover.js) registers its renderer with sviewer, so
// the site needn't.
//
// The index is loaded once the page is idle, not on trigger: applyTheme() has to run
// synchronously inside the activating keydown/pointerup so the theme's dynamic import() of its
// music starts within the user gesture (Tone.start() needs one). Triggered before the index has
// arrived (very early, slow network), it loads first and then applies: the takeover works, the
// music may not start. No /themes/ (plain `just dev` without glyco-themes' dev server, a site
// served from elsewhere) just means no secret mode.
//
// WHICH registered theme a trigger applies comes from the `secretTheme` preference, so it can be
// changed without a redeploy: the logged-in user's own (the same /api/prefs blob as
// `color`/`renderer` - see auth/cloudflare.js) if they have one, else the site-wide default
// (/api/site-prefs, which is all an anonymous user gets). Both are set with ccg-shared-backend's
// `just set-user-pref` / `just set-site-pref`. Neither set, or a name the bundle doesn't have,
// falls back to the bundle's FIRST theme. getLoginStatus()/getPrefs() are cached promises shared
// with ccg-userstatus, so this adds no extra request on a page that already shows the header's
// user widget.
//
// Cost per page: one small conditional request for the index, after load. Nothing else until a
// trigger.

import './theme-shared.js';
import { registerTheme, applyTheme, revertTheme, isThemeActive } from './theme-takeover.js';
import { getLoginStatus, getPrefs, getSitePrefs } from './auth/cloudflare.js';

const THEMES_URL = '/themes/js/widgets/index.js';

let names = [];
let loading = null;

// Resolves to the registered theme names ([] when the bundle is missing or for another API
// version). Loads and registers at most once per page.
function loadThemes() {
    if (!loading) {
        // Origin-relative, so glyco.me, test.glyco.me and cf-prod each get their own environment's
        // bundle. webpackIgnore: a real browser import() of a module webpack never sees.
        const url = new URL(THEMES_URL, window.location.origin).href;
        loading = import(/* webpackIgnore: true */ url).then((bundle) => {
            const wanted = globalThis.__glycoShared.apiVersion;
            if (bundle.requires !== wanted) {
                console.info(`secret-mode: themes bundle needs shared API ${bundle.requires}, this page has ${wanted}; no secret mode here`);
                return [];
            }
            for (const [name, descriptor] of Object.entries(bundle.themes)) registerTheme(name, descriptor);
            names = Object.keys(bundle.themes);
            return names;
        }).catch((err) => {
            console.info('secret-mode: no themes bundle on this site', err?.message ?? err);
            return [];
        });
    }
    return loading;
}

let preferred = null;   // set once the bundle and the prefs have both loaded
// The theme this trigger actually applied, so a revert targets it even if the preference
// resolved to something else in the meantime.
let applied = null;

function toggle() {
    if (applied && isThemeActive(applied)) {
        revertTheme(applied);
        applied = null;
    } else if (names.length) {
        applied = preferred ?? names[0];
        applyTheme(applied);
    } else {
        // Triggered before the index arrived: load it (and the prefs, so the right theme is
        // picked), then apply outside the gesture.
        whenReady().then((loaded) => {
            if (!loaded.length || (applied && isThemeActive(applied))) return;
            applied = preferred ?? loaded[0];
            applyTheme(applied);
        });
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

// Triggers go in straight away (two listeners, nothing else); the bundle and the prefs load once
// the page is idle, so they never compete with the page's own first requests.
installTriggers();

function whenIdle(fn) {
    const go = () => (window.requestIdleCallback ? window.requestIdleCallback(fn, { timeout: 3000 }) : setTimeout(fn, 200));
    if (document.readyState === 'complete') go();
    else window.addEventListener('load', go, { once: true });
}

// The bundle and the prefs, both loaded, with `preferred` resolved. Resolves to the registered
// theme names. Memoised: the idle loader and an early trigger share one load.
let ready = null;
function whenReady() {
    if (!ready) {
        ready = Promise.all([
            loadThemes(),
            getSitePrefs(),
            getLoginStatus().then((loggedIn) => (loggedIn ? getPrefs() : {})),
        ]).then(([loaded, site, own]) => {
            // The user's own choice wins; a name the bundle doesn't have falls through to the site's.
            preferred = [own?.secretTheme, site?.secretTheme].find((name) => loaded.includes(name)) ?? loaded[0] ?? null;
            return loaded;
        }).catch(() => loadThemes());
    }
    return ready;
}

whenIdle(whenReady);

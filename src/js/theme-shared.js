// The glycan.js modules a separately deployed theme may build on (glyco-themes, served at
// /themes/ and loaded at run time by secret-mode.js). The themes bundle carries no glycan.js of its
// own: its renderers subclass these very classes, taken from the page through
// globalThis.__glycoShared.load(name), so they are the same class objects the site's sviewer
// uses. That matters: glycan.js's Renderer checks `instanceof Repeat.Monosaccharide` on the
// site's sugars, so a second copy silently breaks repeat rendering.
//
// Lazy thunks: webpack keeps each as a chunk (or reuses the chunk the site already has for it,
// e.g. renderers.js's haworth/chair), so publishing them costs nothing until a theme asks.
// webpack.base.conf.js aliases every glycan.js subpath to the site's own node_modules/glycan.js,
// so these resolve to exactly the modules the site's own code gets.
//
// Must match SHARED in glyco-themes' build.mjs, which refuses to build a theme importing anything
// else. Bump API_VERSION (here and there) whenever this list, or a base class a theme relies on,
// changes incompatibly: secret-mode.js skips a bundle built for another version.

const API_VERSION = 1;

const SHARED = {
    'glycan.js':                             () => import(/* webpackChunkName: "glycan-shared" */ 'glycan.js'),
    'glycan.js/svgcanvas':                   () => import(/* webpackChunkName: "glycan-shared" */ 'glycan.js/svgcanvas'),
    'glycan.js/canvascanvas':                () => import(/* webpackChunkName: "glycan-shared" */ 'glycan.js/canvascanvas'),
    'glycan.js/renderers/hatching':          () => import(/* webpackChunkName: "renderer-hatching" */ 'glycan.js/renderers/hatching'),
    'glycan.js/renderers/hatching/canvas':   () => import(/* webpackChunkName: "renderer-hatching" */ 'glycan.js/renderers/hatching/canvas'),
    'glycan.js/renderers/hatching/textures': () => import(/* webpackChunkName: "renderer-hatching" */ 'glycan.js/renderers/hatching/textures'),
    'glycan.js/renderers/haworth':           () => import(/* webpackChunkName: "renderer-haworth" */ 'glycan.js/renderers/haworth'),
    'glycan.js/renderers/chair':             () => import(/* webpackChunkName: "renderer-chair" */ 'glycan.js/renderers/chair'),
};

globalThis.__glycoShared = {
    apiVersion: API_VERSION,
    load: (name) => (SHARED[name] ? SHARED[name]() : Promise.reject(new Error(`theme-shared: ${name} is not shared`))),
};

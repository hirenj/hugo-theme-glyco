# hugo-theme-glyco

Shared Hugo theme and webpack build for the glyco.me family of sites
(glycome, glycopacity-hugo, workbench, glyco_me-docs).

## Setting up a new site

The theme ships a shared webpack base config (`webpack/webpack.base.conf.js`,
wrapped by `webpack/webpack.dev.conf.js` and `webpack/webpack.prod.conf.js`)
that handles theme entries, the symlink/`managedPaths` fixes needed for
locally-linked sibling repos, and the Hugo manifest writer (`data/webpack.json`,
read by this theme's own layout partials). A new site calls into it rather
than reimplementing any of that.

**glyco_me-docs is the reference minimal site** — no custom JS of its own, so
its setup is as small as this gets. To bootstrap a new site the same way:

1. Add the theme as a git submodule at `themes/hugo-theme-glyco`, and depend
   on it from `package.json` as `"hugo-theme-glyco": "file:themes/hugo-theme-glyco"`
   (so `node_modules/hugo-theme-glyco` resolves to the same checkout).
2. Add these devDependencies (the base config's theme-entry babel rule needs
   the first three): `@babel/preset-env`, `babel-loader`, `core-js`,
   `webpack`, `webpack-cli`, `webpack-merge`.
3. Copy `webpack/webpack.dev.conf.js` and `webpack/webpack.prod.conf.js` from
   glyco_me-docs (`require`s the theme's own `webpack.{dev,prod}.conf.js`
   with no arguments — the base config's defaults already match a
   submodule-based, no-custom-JS site exactly).
4. Copy the `dev`/`build` Justfile recipes from glyco_me-docs (or glycome's,
   for the `dev-combined`/proxy variant): `webpack --watch` + `hugo server`
   together in dev, `webpack` then `hugo` sequentially for a production
   build (Hugo's templates read `data/webpack.json`, which webpack must
   write first). `ROOT_API`/`CLIENT_ID`/etc. come from
   `vendor/ccg-shared-backend/scripts/site-env.sh`, shared across every
   glyco.me site.

If the new site has its own JS entries, or symlinks sibling repos
(`ccg-shared-elements`, `sviewer`, ...) for local cross-repo development
instead of installing them from git, write its own `webpack.config.js`
calling `createBaseConfig(options)` directly (see glycome's,
glycopacity-hugo's, or workbench's for worked examples) rather than the
`webpack.dev.conf`/`webpack.prod.conf` wrappers. Two things matter most:

- **`themeSrc` and `siteRoot` must be passed explicitly** if the theme is
  reached through a symlinked local dependency rather than a plain install
  or git submodule. Node always reports a symlinked file's own `__dirname`
  as its real, de-symlinked location — so the base config's own default
  (relative to its own file) ends up rooted outside the site entirely,
  breaking every theme entry's imports back into the site's own
  `node_modules`. Build `themeSrc` as a literal `node_modules/...` (or
  equivalent) path string from the site's *own* `__dirname`, never resolved
  through the symlink — see the base config's own comment on this, or
  workbench's/glycome's `webpack.config.js`.
- **A site-specific `dedupe` list** (package names) for any locally-linked
  sibling dependency that carries its own nested copy of a singleton
  library (Lit, glycan.js, mascp-jstools, ...) — otherwise it loads twice in
  the bundle. `dedupeAliases` always uses an exact-match alias (safe for any
  package); a site needing a *subpath* of a specific package deduped too
  (as glycome's own `mascp-jstools` alias does) adds that one alias itself,
  having verified the target package is safe for prefix-style aliasing (most
  aren't — see the base config's own comment on why `glycan.js` broke this
  way and `mascp-jstools` didn't).

'use strict';

const path = require('path');
const fs = require('fs');
const { createRequire } = require('module');

// ---- Theme entries, auto-discovered ----
// Every consuming site needs these same theme-owned bundles (the header's
// login widget, searchbox, etc.) built alongside its own. Discovering them
// by directory, rather than each site hand-listing the files, is what this
// function replaces: glycopacity-hugo and workbench's own configs had each
// drifted to list only 3 of the 5 real entries (missing
// theme/partials_full_auth and theme/_default_login_callback) simply from
// manually-kept lists falling out of sync with the theme's own src/ files.
function findJsFiles(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter(f => path.extname(f) === '.js').map(f => path.join(dir, f));
}

function themeEntries(themeSrcDir) {
  const entries = {
    'theme/common_bootstrap': path.join(themeSrcDir, 'common_bootstrap.js'),
  };
  for (const sub of ['partials', '_default']) {
    for (const file of findJsFiles(path.join(themeSrcDir, sub))) {
      entries[`theme/${sub}_${path.parse(file).name}`] = file;
    }
  }
  return entries;
}

// ---- Hugo manifest writer ----
// Writes {chunkName: filename, chunkName + '.css': cssFilename} to
// <dataDir>/webpack.json. The theme's own layout partials (head.html,
// jspage_common.html, searchbox.html, ...) already read this as their
// "manifest format" branch, falling back to a single global `$wp.hash` only
// when it's absent — so every site moving to this writer is a template
// no-op. The payoff over a single global hash (glycopacity-hugo's and
// workbench's current WebpackHashWriter/WorkbenchHashWriter/
// GlycopacityHashWriter) is real: with one hash, EVERY chunk's filename
// changes on EVERY deploy, so every visitor re-downloads every chunk even
// when its content didn't change (vendor, xlsx, vendor-viewer, ...). A
// per-chunk content hash only changes the filename of chunks whose content
// actually changed, so unaffected chunks stay cached across a deploy.
class HugoManifestWriter {
  constructor(dataDir) {
    this.dataDir = dataDir;
  }
  apply(compiler) {
    compiler.hooks.done.tap('HugoManifestWriter', stats => {
      const manifest = {};
      for (const chunk of stats.compilation.chunks) {
        if (!chunk.name) continue;
        const files = Array.from(chunk.files);
        const jsFile = files.find(f => f.endsWith('.js'));
        const cssFile = files.find(f => f.endsWith('.css'));
        if (jsFile) manifest[chunk.name] = jsFile;
        // Normalize "../css/foo.css" (relative to the JS output dir) → "css/foo.css"
        if (cssFile) manifest[chunk.name + '.css'] = cssFile.replace(/^\.\.\//, '');
      }
      fs.mkdirSync(this.dataDir, { recursive: true });
      fs.writeFileSync(
        path.join(this.dataDir, 'webpack.json'),
        JSON.stringify(manifest, null, '  ')
      );
      // Hugo loads every data/webpack.* file into the same .Site.Data.webpack
      // key; a leftover legacy webpack.yml (the old single-hash format) next
      // to this one is ambiguous. Remove it so only the manifest remains.
      for (const legacy of ['webpack.yml', 'webpack.yaml']) {
        const legacyPath = path.join(this.dataDir, legacy);
        if (fs.existsSync(legacyPath)) fs.unlinkSync(legacyPath);
      }
    });
  }
}

// ---- Dedup aliases for locally-symlinked sibling packages ----
// A package reached via a symlinked local dependency (ccg-shared-elements,
// sviewer, mascp-jstools, ...) carries its OWN nested node_modules copy of
// whatever it depends on. Without forcing those back to the site's own
// top-level copy, singleton libraries load twice in the same bundle: Lit
// warns about "multiple versions loaded", mascp-jstools throws
// "Cannot define multiple custom elements with the same tag name", and
// glycan.js's exported constants fail identity checks across the two
// copies. Each site passes the list of package names it actually needs
// deduped (its own `dedupe` option below) rather than this file hardcoding
// one site's specific set.
//
// Exact-match only (the trailing $): a prefix alias (no $) rewrites ANY
// subpath import, e.g. 'glycan.js/sugar', to a raw filesystem path under
// the aliased directory — bypassing that package's own package.json
// "exports" map entirely. glycan.js's real files live under its own js/
// subdirectory, not at its package root, so a prefix alias breaks every
// subpath import of it with "Module not found" (confirmed building
// workbench). mascp-jstools happens to tolerate a prefix alias only
// because it ships deliberate root-level re-export shims for exactly this
// reason (e.g. GatorDataReader.js re-exporting ./js/lib/GatorDataReader.js)
// — not something to assume of an arbitrary deduped package. A site that
// also needs a specific subpath deduped (as glycome's own mascp-jstools
// alias did) adds that one package's prefix alias itself, having verified
// it's safe for that package specifically, rather than this shared helper
// guessing for every package passed to it.
function dedupeAliases(siteRoot, names) {
  const aliases = {};
  for (const name of names) {
    aliases[`${name}$`] = path.join(siteRoot, 'node_modules', name);
  }
  return aliases;
}

// ---- glycan.js subpaths: always the site's own copy ----
// The 'glycan.js$' alias below sends the bare specifier to the site's own
// node_modules/glycan.js; this does the same for every subpath glycan.js
// exports ('glycan.js/svgcanvas', 'glycan.js/renderers/haworth', ...). The
// theme's own src/js/theme-shared.js imports these to hand them to the
// separately deployed themes bundle, and its imports otherwise resolve
// upward from the theme's location, which for a symlinked
// ccg-shared-elements reaches ccg-shared-elements/node_modules/glycan.js
// first: a second copy, whose classes the themes would then subclass instead
// of the ones the site's sviewer draws with.
//
// One exact alias per "exports" key with a plain string target, built from
// the site's own glycan.js package.json, so a subpath still lands on the file
// its exports map names (a prefix alias would bypass the exports map; see
// dedupeAliases above). The paths stay under the site's node_modules, not
// resolved through a symlink, so they match the paths webpack records for the
// site's own imports of the same files (resolve.symlinks is false) and the
// two are one module. Cost: one package.json read per build.
//
// Every glycan.js subpath theme-shared.js imports must be among them: one the
// site's glycan.js doesn't export would quietly resolve to whatever nested
// copy is found instead (or fail with webpack's less obvious message), so
// that's a build error naming the fix. The specifiers are read from
// theme-shared.js itself, so there's no second list to keep in step.
function glycanSubpathAliases(siteRoot, themeSrcDir) {
  const glycanRoot = path.join(siteRoot, 'node_modules', 'glycan.js');
  const pkgFile = path.join(glycanRoot, 'package.json');
  if (!fs.existsSync(pkgFile)) return {};
  const exportsMap = JSON.parse(fs.readFileSync(pkgFile, 'utf8')).exports || {};
  const aliases = {};
  for (const [key, target] of Object.entries(exportsMap)) {
    if (key === '.' || typeof target !== 'string' || !key.startsWith('./')) continue;
    aliases[`glycan.js/${key.slice(2)}$`] = path.join(glycanRoot, target);
  }
  const shared = fs.readFileSync(path.join(themeSrcDir, 'js', 'theme-shared.js'), 'utf8');
  const missing = [...shared.matchAll(/import\([^)]*'(glycan\.js\/[^']+)'\)/g)]
    .map((m) => m[1])
    .filter((spec) => !aliases[`${spec}$`]);
  if (missing.length) {
    throw new Error(`hugo-theme-glyco: this site's glycan.js (${glycanRoot}) doesn't export ${missing.join(', ')}, `
      + 'which theme-shared.js shares with the themes bundle. Bump the site\'s glycan.js pin.');
  }
  return aliases;
}

// cloudflare.js reads process.env.ROOT_API/CLIENT_ID/SKIP_AUTHENTICATION/
// ENABLE_ALL_FLAGS directly; without EnvironmentPlugin supplying them,
// there's no `process` global in the browser at all and referencing any of
// them throws `process is not defined` the moment that code runs. The
// object-with-defaults form (empty string for each) rather than
// EnvironmentPlugin's array form is deliberate: the array form throws a
// build-time error for any listed var that isn't defined in the environment
// at all, which glycome's own build always supplies (via site-env.sh) but
// glycopacity-hugo's and workbench's don't always — both already run their
// own builds today with these left unset, relying on empty-string defaults.
const ENV_DEFAULTS = { ROOT_API: '', CLIENT_ID: '', SKIP_AUTHENTICATION: '', ENABLE_ALL_FLAGS: '' };

// Exported as a factory, not a static object, so each site can supply its
// own entries/dedupe list/output locations. Every option defaults to
// exactly what the simplest current consumer (glyco_me-docs: no entries or
// symlinked deps of its own, Hugo content at its repo root, not under a
// hugo/ subdirectory) needs — so a site requiring this with no options,
// or webpack-cli invoking it directly as a config function `(env, argv) =>
// config` (same calling convention, these just come through as `options`
// and are safely ignored since nothing here reads them), behaves exactly
// as the previous static-object export did.
module.exports = function createBaseConfig(options = {}) {
  const siteRoot    = options.siteRoot    || process.cwd();
  // IMPORTANT for a site reaching this theme through a SYMLINKED local
  // dependency (ccg-shared-elements, as workbench and glycome both do): the
  // default below resolves relative to THIS FILE's own __dirname, which
  // Node always reports as the real, de-symlinked location
  // (/workspaces/ccg-shared-elements/hugo-theme-glyco/webpack, outside the
  // site entirely) — not the site's own node_modules/... path. Every theme
  // entry's webpack module context would then be rooted outside the site's
  // directory tree, breaking every one of its bare-specifier imports back
  // into the site's own node_modules (ccg-shared-elements/styles,
  // @simplewebauthn/browser, glycan.js, ...) — confirmed
  // building workbench. Such a site MUST pass `themeSrc` explicitly, built
  // from ITS OWN __dirname as a literal 'node_modules/...' string (never
  // resolved through the symlink) — see workbench's or glycome's own
  // webpack.config.js for the pattern. A site that reaches the theme any
  // other way (glyco_me-docs's Hugo-submodule layout, or a plain,
  // non-symlinked npm install like glycopacity-hugo's) can rely on this
  // default.
  const themeSrcDir = options.themeSrc    || path.resolve(__dirname, '../src');
  const staticDir   = options.staticDir   || path.resolve(siteRoot, 'static');
  const dataDir     = options.dataDir     || path.resolve(siteRoot, 'data');
  const dedupe      = options.dedupe      || [];

  // Resolved relative to the SITE's own package.json, not this file's own
  // location: when the theme is reached through a symlinked local
  // dependency (ccg-shared-elements, as glycome and workbench both do),
  // this file's real path is outside the site entirely (e.g.
  // /workspaces/ccg-shared-elements/hugo-theme-glyco/webpack/...), so a
  // plain top-level `require('webpack')` here would search upward from
  // THAT real path and never find the site's own node_modules/webpack.
  const webpack = createRequire(path.join(siteRoot, 'package.json'))('webpack');

  const entry = { ...themeEntries(themeSrcDir), ...(options.entry || {}) };

  return {
    entry,

    output: {
      path: path.resolve(staticDir, 'js'),
      filename: '[name].[contenthash:8].js',
      chunkFilename: 'chunks/[id].[contenthash:8].js',
    },

    // This config is invoked with the consuming site's root as `siteRoot`
    // (process.cwd() if not given, e.g. glyco_me-docs), but the theme's own
    // loader devDependencies (babel-loader, css-loader, ...) are declared on
    // the theme's own package.json and npm doesn't always hoist them above
    // this package's own node_modules — resolve loaders from both places.
    resolveLoader: {
      modules: ['node_modules', path.resolve(__dirname, '../node_modules')],
    },

    resolve: {
      // Needed for npm-linked/symlinked local packages (sviewer, glycan.js,
      // zdog-glycan.js, mascp-jstools, ccg-shared-elements, ...): webpack
      // must record their path as given, not resolve through the symlink to
      // their real location, or `snapshot.managedPaths` below (matched
      // against the resolved path) fails to recognise them as outside
      // node_modules and treats their edits as immutable/unwatched.
      symlinks: false,
      alias: {
        'glycan.js$': path.resolve(siteRoot, 'node_modules/glycan.js'),
        ...glycanSubpathAliases(siteRoot, themeSrcDir),
        ...dedupeAliases(siteRoot, dedupe),
      },
    },

    // Without this, edits to a symlinked local dependency that LOOKS like
    // it's inside node_modules (its install path is, even though it's
    // really a live working copy elsewhere) are invisible to webpack's
    // rebuild — this is the actual bug behind mascp-jstools's gradient fix
    // not showing up until a dev-server restart.
    snapshot: {
      managedPaths: [],
    },

    optimization: {
      runtimeChunk: 'single',
      splitChunks: {
        cacheGroups: {
          commons: {
            name: 'commons',
            chunks: 'initial',
            minChunks: 2,
            priority: 5,
          },
          // 'initial', not 'all': with one fixed name, 'all' merged every
          // node_modules module reached only through a dynamic import() into
          // this one vendor.js that every page loads - lazily registered
          // renderers, theme-shared.js's glycan.js thunks - defeating the
          // laziness. Async-only modules now fall through to webpack's own
          // default splitting: one chunk per import() (named by its
          // webpackChunkName, e.g. renderer-fiziko, renderer-haworth), with
          // modules shared between async chunks split into a chunk of their
          // own, fetched once.
          vendor: {
            test: /[\\/]node_modules[\\/]/,
            name: 'vendor',
            chunks: 'initial',
            priority: 10,
          },
        },
      },
    },

    module: {
      rules: [
        // glycosuite.css is imported as plain text by
        // js/components/ccg-styles.js (`glycoStyles.replaceSync(css_data)`)
        // to build a constructable stylesheet adopted into ccg-userstatus's
        // shadow root — asset/source gives it back as a plain string, which
        // is what replaceSync() needs; css-loader would give back whatever
        // module shape it produces instead, silently leaving
        // <ccg-userstatus> unstyled. (webpack 5's built-in Asset Modules
        // replace what raw-loader used to be needed for - no extra
        // dependency or loader step required.)
        { test: /glycosuite\.css$/, type: 'asset/source' },
        // A theme provider's CSS (neon-glycan.js's neon.css,
        // tinsel-glycan.js's tinsel.css, ...) is imported as plain text by
        // that package's own theme.js (loadCss), then injected into a
        // <style> tag by theme-takeover.js once secret mode first
        // activates - same plain-text reasoning as glycosuite.css above,
        // not css-loader's module shape.
        { test: /-glycan\.js[\\/][^\\/]+\.css$/, type: 'asset/source' },
        { test: /sugars\.svg$/, type: 'asset/source' },
        { test: /icons\.svg$/, type: 'asset/source' },
        {
          test: /\.js$/,
          // Scoped to the theme's own source: this rule exists to transpile
          // the theme's src/ files, not a consuming site's own JS or its
          // node_modules. An unscoped version of this rule applying babel +
          // core-js@2 polyfills across an entire site's own source tree
          // (which may ship modern-syntax-only, untranspiled, on purpose —
          // glycopacity-hugo and workbench both do) would be a major,
          // unintended build-time-cost and bundle-size regression. A site
          // that wants its own source/deps babel-transpiled too adds its
          // own separate rule in its own config, same as glycome already
          // does for sviewer/glycan.js/summary-protviewer.
          include: [themeSrcDir],
          exclude: [/logic-solver/],
          use: {
            loader: 'babel-loader',
            options: {
              babelrc: false,
              presets: [
                ['@babel/preset-env', {
                  modules: false,
                  corejs: 'core-js@2',
                  useBuiltIns: 'entry',
                  targets: {
                    browsers: [
                      'Chrome >= 60',
                      'Safari >= 10.1',
                      'iOS >= 10.3',
                      'Firefox >= 54',
                      'Edge >= 15',
                    ],
                  },
                }],
              ],
            },
          },
        },
      ],
    },

    plugins: [
      new HugoManifestWriter(dataDir),
      new webpack.EnvironmentPlugin(ENV_DEFAULTS),
    ],
  };
};

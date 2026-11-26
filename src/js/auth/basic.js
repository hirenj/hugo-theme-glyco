import MASCP from 'mascp-jstools';

MASCP.GatorDataReader.server = process.env.ROOT_API;

MASCP.GATOR_CLIENT_ID=process.env.CLIENT_ID;

// Was a two-step proxy (rewrite to a `/files?path=` endpoint, manual
// Authorization/x-api-key headers, follow the presigned URL it returned) tied to
// the old Gator Lambda. Cloudflare Access's session cookie replaces all of that —
// the browser already carries it on same-origin requests, so this is just a fetch.
// (Checked both current callers, ccg-afstudio.js/ccg-sugarbuilder-page.js — neither
// actually exercises this path today, they only ever pass `/static/...` URLs, which
// take the other branch in `_maybeAuthorisedFetch`. Simplified anyway, since the old
// implementation's `MASCP.GatorDataReader.authenticate()` call depended on the
// Auth0/Gator auth state this whole migration is removing.)
const authorizedFetch = (url) => fetch(url, { credentials: 'include' });

MASCP.GatorDataReader.wrapAuthRetrieve(MASCP.UniprotReader);

export { authorizedFetch };

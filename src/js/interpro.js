// Domains for proteins the curated glycodomain datasets don't cover (they
// are built per organism): the same entries, fetched live from the InterPro
// and UniProt APIs, in the curated format the domains track draws
// ({dom, interpro, start, end, class}, as hirenj/lambda-glycodomain-domains
// builds them):
//   - one item per InterPro entry location, named by its short name;
//   - class: the entry's GlycoDomain categories (glycodomain-classes.js,
//     from the table the curated datasets use), then its InterPro type
//     ('Domain', 'Family', 'Homologous_superfamily', ...);
//   - signal peptides and transmembrane helices (UniProt features) as
//     SIGNAL / TMhelix, class 'topo'.
// Items carry source: 'interpro-api', so they can be told apart.
//
//   const domains = await domainsWithFallback(acc, curatedDomains);
//
// Cost: two requests per protein (InterPro ~0.1s, up to ~2s when EBI's cache
// is cold; UniProt ~0.1s), in parallel, cached for the page's lifetime; the
// category table (~19KB gzipped) loads once, on the first fallback.

const INTERPRO_URL = (acc) =>
    `https://www.ebi.ac.uk/interpro/api/entry/interpro/protein/uniprot/${encodeURIComponent(acc)}/?page_size=200&extra_fields=short_name`;
const UNIPROT_TOPOLOGY_URL = (acc) =>
    `https://rest.uniprot.org/uniprotkb/${encodeURIComponent(acc)}?fields=ft_signal,ft_transmem&format=json`;

const cache = new Map(); // accession -> Promise<domains>
let classesPromise = null;

/** InterPro type -> the curated class name: 'homologous_superfamily' -> 'Homologous_superfamily'. */
const typeClass = (type) => type.charAt(0).toUpperCase() + type.slice(1);

async function fetchJson(url) {
    const response = await fetch(url, { headers: { Accept: 'application/json' } });
    // InterPro answers 204 No Content for a protein with no entries.
    if (response.status === 204) return null;
    if (!response.ok) throw new Error(`${url}: ${response.status}`);
    return response.json();
}

/** Every InterPro entry matching `acc`, following InterPro's pagination. */
async function interproEntries(acc) {
    const entries = [];
    let url = INTERPRO_URL(acc);
    while (url) {
        const page = await fetchJson(url);
        if (!page) break;
        entries.push(...page.results);
        url = page.next;
    }
    return entries;
}

function interproItems(entries, classes) {
    const items = [];
    for (const entry of entries) {
        const { accession, type } = entry.metadata;
        const name = entry.extra_fields?.short_name || accession;
        const clazz = [...new Set([...(classes[accession] || []), typeClass(type)])];
        for (const protein of entry.proteins || []) {
            for (const location of protein.entry_protein_locations || []) {
                for (const fragment of location.fragments || []) {
                    items.push({ dom: name, interpro: accession, start: fragment.start, end: fragment.end, class: clazz, source: 'interpro-api' });
                }
            }
        }
    }
    return items;
}

function topologyItems(entry) {
    const items = [];
    for (const feature of entry?.features || []) {
        const start = feature.location?.start?.value;
        const end = feature.location?.end?.value;
        if (!Number.isInteger(start) || !Number.isInteger(end)) continue;
        if (feature.type === 'Signal') {
            items.push({ dom: 'SIGNAL', interpro: 'SIGNAL', start, end, class: ['topo'], source: 'interpro-api' });
        } else if (feature.type === 'Transmembrane' && (!feature.description || /helical/i.test(feature.description))) {
            items.push({ dom: 'TMhelix', interpro: 'TMhelix', start, end, class: ['topo'], source: 'interpro-api' });
        }
    }
    return items;
}

/**
 * `acc`'s domains from InterPro and UniProt, in the curated glycodomain
 * format; [] if it has none. Rejects if InterPro can't be reached; a failed
 * topology lookup only drops SIGNAL / TMhelix.
 */
export function interproDomains(acc) {
    const key = String(acc).toUpperCase();
    if (!cache.has(key)) {
        classesPromise = classesPromise || import('./glycodomain-classes.js').then((module) => module.default);
        const promise = Promise.all([
            interproEntries(key),
            fetchJson(UNIPROT_TOPOLOGY_URL(key)).catch(() => null),
            classesPromise,
        ]).then(([entries, topology, classes]) => [...topologyItems(topology), ...interproItems(entries, classes)]);
        promise.catch(() => cache.delete(key)); // let a later call retry
        cache.set(key, promise);
    }
    return cache.get(key);
}

/**
 * The curated domains if there are any, otherwise `acc`'s domains from
 * InterPro (interproDomains); [] (logged) if that fails, so missing domains
 * never stop a protein loading.
 */
export async function domainsWithFallback(acc, curated) {
    if (Array.isArray(curated) && curated.length > 0) return curated;
    if (!acc) return curated ?? [];
    try {
        return await interproDomains(acc);
    } catch (err) {
        console.warn(`[interpro] no domains for ${acc}`, err);
        return curated ?? [];
    }
}

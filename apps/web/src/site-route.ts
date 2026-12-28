type SiteName = { id: string; name: string; code: string };

function slugPart(value: string) {
  return value.normalize("NFKD").replace(/[\u0300-\u036f]/g, "")
    .toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 70).replace(/-+$/g, "");
}

function readableSlug(site: SiteName): string {
  const name = slugPart(site.name);
  const code = slugPart(site.code);
  if (!name) return code || site.id;
  return !code || code === name ? name : `${name}-${code}`;
}

export function siteRouteSlug(site: SiteName, sites: readonly SiteName[] = []): string {
  const slug = readableSlug(site);
  // Keep legacy IDs for the exceptional case of indistinguishable site names and codes.
  return sites.filter(item => readableSlug(item) === slug).length > 1 ? site.id : slug;
}

export function resolveSiteRoute<T extends SiteName>(key: string | undefined, sites: readonly T[]): T | undefined {
  if (!key) return undefined;
  const exact = sites.find(site => site.id === key);
  if (exact) return exact;
  const matches = sites.filter(site => readableSlug(site) === key);
  return matches.length === 1 ? matches[0] : undefined;
}

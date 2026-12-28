type SiteName = { id: string; name: string; code: string };

function slugPart(value: string) {
  return value.normalize("NFKD").replace(/[\u0300-\u036f]/g, "")
    .toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 70).replace(/-+$/g, "");
}

function readableSlug(site: SiteName): string {
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const name = uuid.test(site.name) ? "" : slugPart(site.name);
  const code = uuid.test(site.code) ? "" : slugPart(site.code);
  if (!name) return code || "service-centre";
  return !code || code === name ? name : `${name}-${code}`;
}

function siteSuffix(id: string): string {
  let hash = 2166136261;
  for (const character of id) hash = Math.imul(hash ^ character.charCodeAt(0), 16777619);
  return (hash >>> 0).toString(36).padStart(7, "0");
}

export function siteRouteSlug(site: SiteName, sites: readonly SiteName[] = []): string {
  const slug = readableSlug(site);
  // Distinguish sites with the same name and code without exposing a database ID.
  return sites.filter(item => readableSlug(item) === slug).length > 1 ? `${slug}-${siteSuffix(site.id)}` : slug;
}

export function resolveSiteRoute<T extends SiteName>(key: string | undefined, sites: readonly T[]): T | undefined {
  if (!key) return undefined;
  const exact = sites.find(site => site.id === key);
  if (exact) return exact;
  const matches = sites.filter(site => siteRouteSlug(site, sites) === key);
  return matches.length === 1 ? matches[0] : undefined;
}

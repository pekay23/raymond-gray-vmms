import assert from "node:assert/strict";
import test from "node:test";
import { resolveSiteRoute, siteRouteSlug } from "./site-route";

const site = { id: "3b46c7a1-d5d1-43c4-8ccf-4a2e8c4257e9", name: "Raymond Gray Accra", code: "ACC" };

test("site links use a readable name and legacy IDs resolve to the same authorized site", () => {
  assert.equal(siteRouteSlug(site), "raymond-gray-accra-acc");
  assert.equal(resolveSiteRoute(site.id, [site]), site);
  assert.equal(resolveSiteRoute(siteRouteSlug(site), [site]), site);
  assert.equal(resolveSiteRoute("another-site", [site]), undefined);
});

test("ambiguous names and codes cannot select the wrong site", () => {
  const other = { ...site, id: "other-id" };
  assert.equal(resolveSiteRoute(siteRouteSlug(site), [site, other]), undefined);
  assert.equal(siteRouteSlug(site, [site, other]), site.id);
  assert.equal(resolveSiteRoute(other.id, [site, other]), other);
});

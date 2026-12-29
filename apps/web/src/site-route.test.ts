import assert from "node:assert/strict";
import test from "node:test";
import { readableSiteLink, resolveSiteRoute, siteRouteSlug, siteDisplayName } from "./site-route";

const site = { id: "3b46c7a1-d5d1-43c4-8ccf-4a2e8c4257e9", name: "Raymond Gray Accra", code: "ACC" };

test("links use authorized readable site names and preserve query and fragment", () => {
  const path = `/sites/${site.id}/work-orders?queue=held#review`;
  assert.equal(readableSiteLink(path, [site]), "/sites/raymond-gray-accra/work-orders?queue=held#review");
  assert.equal(readableSiteLink(path, []), path);
  assert.equal(readableSiteLink("/owner/vehicles", [site]), "/owner/vehicles");
  const other = { ...site, id: "other-id" };
  assert.equal(readableSiteLink(path, [site, other]), `/sites/${siteRouteSlug(site, [site, other])}/work-orders?queue=held#review`);
});

test("site links use a readable name and legacy IDs resolve to the same authorized site", () => {
  assert.equal(siteRouteSlug(site), "raymond-gray-accra");
  assert.equal(resolveSiteRoute(site.id, [site]), site);
  assert.equal(resolveSiteRoute("raymond-gray-accra-acc", [site]), site);
  assert.equal(resolveSiteRoute(siteRouteSlug(site), [site]), site);
  assert.equal(resolveSiteRoute("another-site", [site]), undefined);
});

test("ambiguous names and codes cannot select the wrong site", () => {
  const other = { ...site, id: "other-id" };
  assert.equal(resolveSiteRoute(siteRouteSlug(site), [site, other]), undefined);
  assert.match(siteRouteSlug(site, [site, other]), /^raymond-gray-accra-[a-z0-9]{7}$/);
  assert.notEqual(siteRouteSlug(site, [site, other]), siteRouteSlug(other, [site, other]));
  assert.equal(resolveSiteRoute(siteRouteSlug(site, [site, other]), [site, other]), site);
  assert.equal(resolveSiteRoute(siteRouteSlug(site, [site, other]), [site]), site);
  assert.equal(resolveSiteRoute(other.id, [site, other]), other);
});

test("missing display names never expose a UUID in a generated link", () => {
  const unnamed = { ...site, name: site.id, code: site.id };
  assert.equal(siteRouteSlug(unnamed), "service-centre");
});

test("site display labels never present database UUIDs", () => {
  assert.equal(siteDisplayName(site), "Raymond Gray Accra");
  assert.equal(siteDisplayName({ name: site.id, code: "ACC" }), "Service centre · ACC");
  assert.equal(siteDisplayName({ name: site.id, code: site.id }), "Service centre");
  assert.equal(siteDisplayName({ name: "  ", code: "" }), "Service centre");
});

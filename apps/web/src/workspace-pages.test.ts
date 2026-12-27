import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { workspacePage, workspacePages } from "./workspace-pages";

test("every workspace route has a unique description and resolves its parameters", () => {
  const source = readFileSync(new URL("./workspace.tsx", import.meta.url), "utf8");
  const routes = [...source.matchAll(/<Route path="([^"]+)" element=/g)]
    .map(match => match[1]!)
    .filter(path => path !== "*" && !path.startsWith("/"));
  assert.deepEqual(new Set(workspacePages.map(([path]) => path)), new Set(routes));
  for (const entry of workspacePages) {
    const path = entry[0].replace(/:[a-zA-Z]+/g, "synthetic-id");
    assert.equal(workspacePage(`/sites/site-1/${path}`, "site-1")?.[0], entry[0]);
    assert.ok(entry[1] && entry[2] && entry[3]);
  }
  assert.equal(workspacePage("/sites/other/intake", "site-1"), undefined);
});

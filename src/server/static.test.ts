import { expect, test } from "bun:test";
import { join } from "node:path";
import { PUBLIC_DIR, staticRoutes } from "./static";
import { dispatch } from "./test-support";

test("every icon the web app manifest names is served", async () => {
  const manifest = (await Bun.file(join(PUBLIC_DIR, "manifest.webmanifest")).json()) as {
    start_url: string;
    display: string;
    icons: { src: string; type: string }[];
  };
  expect(manifest).toMatchObject({ start_url: "/", display: "standalone" });
  expect(manifest.icons.length).toBeGreaterThan(0);
  for (const icon of manifest.icons) {
    const served = await dispatch(staticRoutes, new Request(new URL(icon.src, "http://whiskerfile.test")));
    expect(served.status).toBe(200);
    // Reading the body is what opens the file, so a missing icon fails here.
    expect((await served.arrayBuffer()).byteLength).toBeGreaterThan(0);
    expect(served.headers.get("content-type")).toBe(icon.type);
  }
});

test("the service worker is served from the root, never stale", async () => {
  const served = await dispatch(staticRoutes, new Request("http://whiskerfile.test/sw.js"));
  expect(served.status).toBe(200);
  expect(served.headers.get("content-type")).toBe("text/javascript");
  expect(served.headers.get("cache-control")).toBe("no-cache");
  expect(await served.text()).toContain('addEventListener("push"');
});

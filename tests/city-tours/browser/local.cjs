// SPDX-License-Identifier: Apache-2.0
const { chromium } = require("playwright-core");
const net = require("node:net");
const { once } = require("node:events");

const baseURL = "http://localhost:8080";
const issuer = "http://localhost:3000";

// The apps expect localhost:8080. Forward to this project's own Caddy service.
// In the authenticated test Chromium shares the disposable Pod's network namespace.
async function run(test, withPod = false) {
  const relay = net.createServer((client) => {
    const upstream = net.connect(80, "caddy");
    client.on("error", () => upstream.destroy());
    upstream.on("error", () => client.destroy());
    client.pipe(upstream).pipe(client);
  });
  relay.listen(8080, "127.0.0.1");
  await once(relay, "listening");
  let browser;
  try {
    browser = await chromium.launch({
      args: ["--disable-background-networking", "--disable-component-update"],
    });
    const ctx = await browser.newContext({
      baseURL,
      locale: "en-US",
      viewport: { width: 1366, height: 900 },
      serviceWorkers: "block",
    });
    ctx.setDefaultTimeout(30000);
    await ctx.route("**/*", (route) => {
      const url = new URL(route.request().url());
      if (
        url.origin === baseURL ||
        (withPod && url.origin === issuer) ||
        ["blob:", "data:"].includes(url.protocol)
      )
        return route.continue();
      return route.abort();
    });
    let failures = 0;
    ctx.on("page", (page) =>
      page.on("pageerror", (err) => {
        console.error("Page error", err.name);
        failures++;
      }),
    );
    ctx.on("response", (response) => {
      if (response.status() >= 400) {
        console.error(
          "Local HTTP error",
          response.status(),
          new URL(response.url()).pathname,
        );
        failures++;
      }
    });
    await test(ctx);
    if (failures) throw new Error("Local page or HTTP errors: " + failures);
  } finally {
    relay.close();
    if (browser) await browser.close();
  }
}
module.exports = { run, issuer, baseURL };

// SPDX-License-Identifier: Apache-2.0
const { run } = require("./local.cjs");
const assert = require("node:assert/strict");
const pages = [
  ["home", "/", "Solid Dataspace"],
  ["tours", "/city-tours/", "City Tours"],
  ["tourEmbed", "/web/city-tours", "Solid Dataspace"],
  ["health", "/solid-health-app/", "Health App"],
  ["healthEmbed", "/web/solid-health-app", "Solid Dataspace"],
  ["data", "/solid-data-manager/", "Solid Data Manager"],
  ["catalog", "/catalog/", "Semantic Data Catalog"],
  ["connect", "/data-connection", "Solid Dataspace"],
  ["questionnaire", "/solid-health-questionnaire/", "Health Questionnaire"],
  ["explorer", "/urban-data-explorer/", "Urban Data Explorer"],
];
run(async (ctx) => {
  for (const [name, path, title] of pages) {
    const page = await ctx.newPage();
    const res = await page.goto(path, { waitUntil: "domcontentloaded" });
    assert.equal(res.status(), 200, path);
    await page.waitForFunction(
      (t) => document.title.includes(t) && document.body.innerText.includes(t),
      title,
    );
    await page.screenshot({ path: "/evidence/" + name + ".png" });
    console.log("PASS browser", path, title);
    await page.close();
  }
}).catch((e) => {
  console.error(e.message);
  process.exitCode = 1;
});

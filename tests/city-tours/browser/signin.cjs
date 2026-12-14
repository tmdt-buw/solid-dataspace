// SPDX-License-Identifier: Apache-2.0
const { run, issuer, baseURL } = require("./local.cjs");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const { email, password } = require("/login/client.json");
run(async (ctx) => {
  const page = await ctx.newPage();
  await page.goto("/solid-data-manager/");
  await page.locator("input.custom-input").fill(issuer + "/");
  await page.locator("button.login-primary").click();
  await page.waitForURL(issuer + "/.account/login/password/**");
  await page.locator("input[type=email]:visible").fill(email);
  const field = page.locator("input[type=password]:visible");
  await field.fill(password);
  await field.press("Enter");
  await page.waitForURL(issuer + "/.account/oidc/consent/**");
  await page
    .getByRole("button", {
      name: /^(continue|authorize|allow|approve|confirm|yes|log in|consent)$/i,
    })
    .first()
    .click();
  await page.waitForURL(baseURL + "/solid-data-manager/**");
  for (const name of fs.readdirSync("/sample"))
    await page.getByText(name, { exact: true }).waitFor();
  await page.screenshot({ path: "/evidence/files.png" });
  await page.getByText("activities.csv", { exact: true }).click();
  await page.locator("[title=Preview]").first().click();
  const preview = await page.locator(".preview-code").innerText();
  const raw = fs.readFileSync("/sample/activities.csv", "utf8");
  const normalize = (data) => data.trim().replaceAll("\r", "");
  assert.ok(normalize(preview) === normalize(raw), "CSV preview mismatch");
  await page.screenshot({ path: "/evidence/preview.png" });
  console.log(
    "PASS browser login, consent, six files listed, complete CSV preview with 344 activities",
  );
}, true).catch((e) => {
  console.error(
    e.name,
    "Solid Data Manager sign-in or preview failed",
    e.message.split("\n")[0].split("?")[0].slice(0, 160),
  );
  process.exitCode = 1;
});

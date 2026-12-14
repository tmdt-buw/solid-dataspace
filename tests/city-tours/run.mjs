// SPDX-License-Identifier: Apache-2.0
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { randomBytes, createHash } from "node:crypto";
import { Session } from "@inrupt/solid-client-authn-node";
import { recordsFromDocument } from "./src/publicDataModel.js";

const issuer = "http://localhost:3000/";
const uid = "trial" + randomBytes(6).toString("hex");
let token;
async function account(url, body) {
  assert.equal(new URL(url).origin, new URL(issuer).origin);
  const headers = { Accept: "application/json" };
  if (body) headers["Content-Type"] = "application/json";
  if (token) headers.Authorization = "CSS-Account-Token " + token;
  const r = await fetch(url, {
    headers,
    method: body ? "POST" : "GET",
    body: body ? JSON.stringify(body) : undefined,
    redirect: "error",
  });
  assert.ok(
    r.ok,
    "CSS account API " +
      r.status +
      " " +
      new URL(url).pathname.split("/").slice(0, 3).join("/"),
  );
  const s = await r.text();
  return s ? JSON.parse(s) : {};
}
const controls = async () => (await account(issuer + ".account/")).controls;
token = (await account((await controls()).account.create, {})).authorization;
assert.ok(token);
const c = await controls();
const login = {
  email: uid + "@example.invalid",
  password: randomBytes(30).toString("hex"),
};
await account(c.password.create, login);
if (process.env.LOGIN_FILE)
  writeFileSync(process.env.LOGIN_FILE, JSON.stringify(login), { mode: 0o600 });
await account(c.account.pod, { name: uid });
const [webId] = Object.keys((await account(c.account.webId)).webIdLinks);
const [pod] = Object.keys((await account(c.account.pod)).pods);
assert.ok(webId.startsWith(issuer) && pod.startsWith(issuer));
const creds = await account(c.account.clientCredentials, {
  name: "test-client",
  webId,
});
const session = new Session();
await session.login({
  oidcIssuer: issuer,
  clientId: creds.id,
  clientSecret: creds.secret,
});
assert.equal(session.info.webId, webId);
console.error("PASS new local CSS account, Pod, WebID and OIDC login");
const tables = {};
for (const name of [
  "activities.csv",
  "participants.csv",
  "saved-routes.csv",
  "route-aggregates.csv",
  "routes.geojson",
  "activities.geojson",
]) {
  const src = readFileSync("/sample/" + name);
  const url = pod + name,
    mime = name.endsWith(".csv") ? "text/csv" : "application/geo+json";
  const put = await session.fetch(url, {
    method: "PUT",
    body: src,
    headers: { "Content-Type": mime, "If-None-Match": "*" },
  });
  assert.ok(put.ok, name + " PUT " + put.status);
  const get = await session.fetch(url, { headers: { Accept: mime } });
  assert.equal(get.status, 200);
  const bytes = Buffer.from(await get.arrayBuffer());
  const hash = (v) => createHash("sha256").update(v).digest("hex");
  assert.equal(hash(src), hash(bytes));
  const anon = await fetch(url, { headers: { Accept: mime } });
  assert.ok(
    [401, 403, 404].includes(anon.status),
    "anonymous read " + anon.status,
  );
  tables[name] = recordsFromDocument(bytes.toString("utf8"), mime);
  console.error(
    "PASS",
    name,
    "PUT",
    put.status,
    "GET",
    get.status,
    "anonymous",
    anon.status,
    "rows",
    tables[name].length,
    "SHA256",
    hash(bytes),
  );
}
await session.logout();
process.stdout.write(JSON.stringify(tables), () => process.exit(0));

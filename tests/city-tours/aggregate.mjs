// SPDX-License-Identifier: Apache-2.0
// Runs in the original Compose worker. The only input is the data read from the Pod.
import {
  aggregateEnvironmentalContributions,
  canonicalizeEnvironmentalTrack,
  haversineMeters,
} from "./src/environmentalScenarioModel.js";
import assert from "node:assert/strict";
let input = "";
for await (const chunk of process.stdin.setEncoding("utf8")) input += chunk;
const data = JSON.parse(input);
function index(file, key, count) {
  const rows = data[file],
    map = new Map(rows.map((row) => [row[key], row]));
  assert.equal(rows.length, count, file);
  assert.equal(map.size, count, file + " duplicates");
  assert.ok([...map.keys()].every(Boolean));
  return map;
}
const people = index("participants.csv", "participant_id", 30);
const saved = index("saved-routes.csv", "saved_route_id", 141);
const activities = index("activities.csv", "activity_id", 344);
const reference = index("route-aggregates.csv", "route_key", 22);
const routes = index("route-aggregates.csv", "route_id", 22);
for (const route of saved.values()) {
  assert.ok(people.has(route.participant_id) && routes.has(route.route_id));
}
assert.equal(data["routes.geojson"].length, 22);
const geo = new Map(
  data["routes.geojson"].map(({ properties: p, geometry }) => {
    assert.equal(
      canonicalizeEnvironmentalTrack(geometry).routeKey,
      p.route_key,
    );
    return [p.route_key, p];
  }),
);
assert.equal(geo.size, 22);
const seen = new Set(),
  types = { cycling: 0, walking: 0 };
const contributions = data["activities.geojson"].map(
  ({ properties: p, geometry }) => {
    const a = activities.get(p.activity_id);
    assert.ok(a && !seen.has(p.activity_id));
    seen.add(p.activity_id);
    for (const [k, v] of Object.entries(a))
      assert.equal(String(p[k] ?? ""), String(v ?? ""), k);
    assert.equal(saved.get(p.saved_route_id).participant_id, p.participant_id);
    assert.equal(saved.get(p.saved_route_id).route_id, p.route_id);
    assert.ok(
      people.has(p.participant_id) &&
        p.active_minutes > 0 &&
        p.distance_m > 0 &&
        Date.parse(p.completed_at_utc) > Date.parse(p.started_at_utc),
    );
    const route = geo.get(routes.get(p.route_id).route_key);
    for (const key of [
      "source_credit",
      "source_license",
      "license_url",
      "source_url",
    ]) {
      assert.ok(route[key]);
      assert.equal(p[key], route[key]);
    }
    assert.equal(
      canonicalizeEnvironmentalTrack(geometry).routeKey,
      route.route_key,
    );
    types[p.activity_type]++;
    assert.equal(geometry.type, "MultiLineString");
    // Reproduce worker geometry precision. The exported distance_m is rounded.
    let distanceMeters = 0;
    const coordinates = geometry.coordinates.map((segment) => {
      const line = segment.map((v) => v.map((n) => Number(n.toFixed(6))));
      for (let i = 1; i < line.length; i++)
        distanceMeters += haversineMeters(line[i - 1], line[i]);
      return line;
    });
    return {
      contributorKey: p.participant_id,
      activities: [
        {
          track: { type: "MultiLineString", coordinates },
          distanceMeters,
          activitySummary: {
            activityType: p.activity_type,
            activeMinutes: p.active_minutes,
            estimatedSteps: p.estimated_steps,
          },
        },
      ],
    };
  },
);
assert.equal(seen.size, 344);
assert.deepEqual(types, { walking: 147, cycling: 197 });
console.log(
  "PASS 30 participants, 141 saved routes, 344 activities (147 walks and 197 rides), 22 routes, valid joins",
);
const result = aggregateEnvironmentalContributions(contributions);
assert.equal(result.length, 22);
let fields = 0;
for (const { routeKey, aggregate: g } of result) {
  const row = reference.get(routeKey);
  assert.ok(row && geo.has(routeKey), "Unknown route " + routeKey);
  assert.equal(row.route_id, geo.get(routeKey).route_id);
  const metrics = {
    activity_count: g.activityCount,
    contributor_count: g.contributorCount,
    mean_distance_km: g.distanceKm,
    walking_activity_count: g.walking?.activityCount,
    mean_walking_minutes: g.walking?.averageActiveMinutes,
    mean_walking_pace_min_per_km: g.walking?.averagePace.value,
    mean_estimated_steps: g.walking?.averageEstimatedSteps,
    cycling_activity_count: g.cycling?.activityCount,
    mean_cycling_minutes: g.cycling?.averageActiveMinutes,
    mean_cycling_speed_kmh: g.cycling?.averageSpeed.value,
  };
  for (const [key, value] of Object.entries(metrics)) {
    const expected = row[key] === "" ? null : Number(row[key]);
    assert.equal(value ?? null, expected, row.route_name + " " + key);
    assert.equal(geo.get(routeKey)[key], expected);
    fields++;
  }
  if (row.route_name.includes("Sambatrasse"))
    console.log(
      row.route_name,
      g.activityCount,
      g.contributorCount,
      g.cycling?.averageActiveMinutes,
    );
  reference.delete(routeKey);
}
assert.equal(reference.size, 0);
console.log(
  "PASS published worker reproduced all",
  result.length,
  "routes,",
  fields,
  "fields including empty values, CSV and GeoJSON match",
);

<!-- SPDX-License-Identifier: Apache-2.0 -->
# City Tours integration test

This test answers two questions. Can a user open the six synthetic mobility files in a private Solid Pod? Can the published Sync Worker reproduce the reference statistics for every route from the individual trips?

## Run from the repository root

```bash
bash tests/city-tours/reproduce.sh
```

Use a writable checkout on Linux x86-64 with Bash, Git, Python 3, a local Docker Engine on a Unix socket and a system-wide Compose plugin (2.24.4 or later). Use standard Linux bind-mount ownership. Rootless Docker and user namespace remapping are unsupported. Leave `127.0.0.1:8080` free. This test starts its own stack and does not require the quickstart.

The first run downloads several container images. Allow anonymous access to GitHub, Docker Hub, Microsoft Container Registry and npm. No host Node.js installation, existing Pod, paid service or personal login is required.

A successful run exits with status 0 and prints `PASS test and cleanup`. A new ignored `results-*` directory next to the script holds logs and browser screenshots. Check `results.log` first on failure. The runner removes its test containers, volumes, network, temporary files and credentials on exit. Docker may keep downloaded images. Each run uses a random test account, so timestamps and account names in screenshots vary.

## What the test checks

| Stage | Expected result |
| --- | --- |
| Local stack | Ten services running, initializer exited successfully, 12 local HTTP checks and ten browser pages |
| Pod access | Six files written and read back with identical SHA-256 digests, anonymous reads denied |
| Solid Data Manager | Sign in with the local issuer, consent, list the six files and compare the complete activity CSV preview with the original |
| Input consistency | 30 participants, 141 saved routes, 147 walks and 197 rides, matching participant, route, geometry and source references |
| Worker results | 22 routes and 220 fields, including empty values, match both the CSV and GeoJSON reference summaries |

For example, the Sambatrasse result is 37 rides by ten participants with a mean active time of 31.8 minutes.

[The runner](reproduce.sh) checks out the [public Compose snapshot](https://github.com/tmdt-buw/solid-dataspace/tree/8f8340d7b2bec49345b1f8fdae9a734aa5623e7e) into a temporary directory. It uses the example local configuration and [image digests](pins.json) recorded on 14 December 2026. Editing the surrounding checkout does not change this reference deployment. The runner also pins Community Solid Server 7.2.0 and the Playwright browser image. The [npm lockfile](browser/package-lock.json) pins the browser client.

[The Pod client](run.mjs) uses the worker image's Solid library and parses the files read from the Pod. [The comparison](aggregate.mjs) runs inside the active worker container. It maps the snapshot fields to the worker's input format and calculates distance along each line segment using the worker's Haversine function. The CSV stores distances rounded to 100 metres. Using the original geometry preserves the precision needed for pace and speed. The worker's own `aggregateEnvironmentalContributions` function groups the trips and computes the statistics.

[The browser](browser/local.cjs) forwards localhost traffic to the test project's Caddy service and blocks third-party page requests. The [sign-in check](browser/signin.cjs) shares the extra Pod server's network namespace. The Pod server has no published host port. No public catalog registry is configured, so the catalog can report unavailable sources. Protected Manager pages are checked up to sign-in. The test covers published images, private file access and aggregation. It does not rebuild images from source or exercise scheduled ingestion, donation or withdrawal.

## Data provenance

The [City Tours snapshot](https://github.com/hoelk-f/city-tours-synthesized-data/tree/4fd8a3f210cf57d788e3a13b599ccaaae647e2ad) contains simulated activity records on real routes in Wuppertal. The runner fetches the original files without bundling them here. The following counts refer to the geometry credits in the two GeoJSON files.

| Geometry source | Routes | Activities | Source licence in the snapshot |
| --- | ---: | ---: | --- |
| Stadt Wuppertal, cycling network | 13 | 193 | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) |
| Bezirksregierung Köln, Geobasis NRW, hiking network | 6 | 101 | [DL-DE Zero 2.0](https://www.govdata.de/dl-de/zero-2-0) |
| © OpenStreetMap contributors | 3 | 50 | [ODbL 1.0](https://www.openstreetmap.org/copyright) |

See the [source credits and geometry descriptions](https://github.com/hoelk-f/city-tours-synthesized-data/blob/4fd8a3f210cf57d788e3a13b599ccaaae647e2ad/README.md#geometry-sources). The snapshot does not state a separate licence for the simulated records or for the combined export. This repository's Apache-2.0 licence covers the test code. It does not grant rights to the external data.

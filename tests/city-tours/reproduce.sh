#!/usr/bin/env bash
# SPDX-License-Identifier: Apache-2.0
# Re-run on Linux amd64 with a local Docker Engine and an unused loopback port 8080.
set -euo pipefail
# Compose inherits exported variables before reading its env file. Run in an
# empty environment and keep the anonymous Docker client on the same socket.
if [[ "${1:-}" != --isolated ]]; then
  socket="$(docker context inspect --format '{{.Endpoints.docker.Host}}')"
  if [[ -z "${DOCKER_CONTEXT:-}" && -n "${DOCKER_HOST:-}" ]]; then socket="$DOCKER_HOST"; fi
  if [[ "$socket" != unix:///* || ! -S "${socket#unix://}" ]]; then
    echo "Select a local Docker Engine on a Unix socket." >&2
    exit 1
  fi
  exec env -i PATH="$PATH" HOME="$HOME" DOCKER_HOST="$socket" bash "$0" --isolated
fi
umask 022
src="$(cd "$(dirname "$0")" && pwd)"
t="$(mktemp -d /tmp/solid-review-XXXXXXXXXX)"
project="$(basename "$t" | tr '[:upper:]' '[:lower:]')"
out=$(mktemp -d "$src/results-XXXXXXXX")
echo "Results $out"
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1 GIT_TERMINAL_PROMPT=0
export DOCKER_CONFIG="$t/docker-anon"
mkdir -m 700 "$DOCKER_CONFIG" "$t/login"
cd "$t"
dc() {
  docker compose -p "$project" --project-directory "$t/app" --env-file "$t/app/.env.local" \
    -f "$t/app/docker-compose.yml" -f "$t/app/docker-compose.local.yml" -f "$src/pins.json" "$@"
}
started=0
cleanup() {
  status=$?
  trap - EXIT
  set +e
  if [ -s "$t/local.id" ]; then
    docker stop -t 5 "$(cat "$t/local.id")" >/dev/null || status=1
  fi
  if [ "$started" = 1 ]; then
    dc down --volumes -t 5 >"$out/cleanup.log" 2>&1 || status=1
  fi
  cd "$src"
  if [[ "$t" == /tmp/solid-review-?????????? ]]; then rm -rf -- "$t"; fi
  if [ "$status" = 0 ]; then echo "PASS test and cleanup"; else echo "FAILED, see $out" >&2; fi
  exit "$status"
}
trap cleanup EXIT
trap 'exit 130' INT TERM
exec > >(tee "$out/results.log") 2>&1
echo "Test $project"
date -u
docker compose version
if docker info --format '{{json .SecurityOptions}}' | grep -Eq 'name=(userns|rootless)'; then
  echo "This test needs standard Linux bind-mount ownership without user namespace remapping." >&2
  exit 1
fi
docker version --format '{{.Server.Version}} {{.Server.Os}}/{{.Server.Arch}}'
checkout() {
  git init -q "$1"
  git -c credential.helper= -C "$1" fetch -q --no-tags --depth=1 "https://github.com/$2.git" "$3"
  git -C "$1" checkout --detach -q FETCH_HEAD
  test "$(git -C "$1" rev-parse HEAD)" = "$3"
  echo "PASS $2 $3"
}
checkout app tmdt-buw/solid-dataspace 8f8340d7b2bec49345b1f8fdae9a734aa5623e7e
checkout data hoelk-f/city-tours-synthesized-data 4fd8a3f210cf57d788e3a13b599ccaaae647e2ad
cp app/.env.local.example app/.env.local
(cd app && python3 -I -B local/verify-compose.py)
dc config --format json > resolved.json
python3 -I - "$src/pins.json" <<'PY'
import json,socket,sys
with socket.socket() as s:
    s.bind(('127.0.0.1',8080))
cfg=json.load(open('resolved.json'))
pins=json.load(open(sys.argv[1]))['services']
assert set(cfg['services'])==set(pins)
assert all(s['image']==pins[name]['image'] and '@sha256:' in s['image'] for name,s in cfg['services'].items())
assert [(p['host_ip'],p['published']) for s in cfg['services'].values() for p in s.get('ports',[])]==[('127.0.0.1','8080')]
PY
get_image(){ python3 -I -c 'import json,sys; print(json.load(open("resolved.json"))["services"][sys.argv[1]]["image"])' "$1"; }
worker=$(get_image solid-data-connection-sync-worker)
cssimg=solidproject/community-server@sha256:73465522db316ec2c7c0417bdf5b1b2eab432c70fab44fb25ba2f2098e21b9e5
browserimg=mcr.microsoft.com/playwright@sha256:f1e7e01021efd65dd1a2c56064be399f3e4de00fd021ac561325f2bfbb2b837a
dc pull >"$out/pull.log" 2>&1 || { tail -12 "$out/pull.log"; exit 1; }
for image in "$cssimg" "$browserimg"; do docker pull --quiet "$image"; done
mkdir browser
cp "$src"/browser/*.cjs "$src"/browser/package*.json browser/
me="$(id -u):$(id -g)"
docker run --rm --pull=never --user "$me" --cap-drop=ALL --security-opt=no-new-privileges -e HOME=/tmp \
  -v "$t/browser:/check" -w /check "$(get_image local-init)" npm ci --no-fund --no-audit --ignore-scripts
started=1
dc up -d >"$out/start.log" 2>&1 || { tail -15 "$out/start.log"; exit 1; }
dc ps -a --format '{{.Service}} {{.State}} {{.Health}} {{.ExitCode}}'
python3 -I - <<'PY'
import json,time,urllib.request
opener=urllib.request.build_opener(urllib.request.ProxyHandler({}))
for p in ['/sync-worker/health','/','/config.js','/web/solid-health-app','/solid-health-app/','/web/city-tours','/city-tours/','/data-connection','/catalog/','/solid-data-manager/','/urban-data-explorer/','/solid-health-questionnaire/']:
    for retry in range(45):
        try:
            with opener.open('http://localhost:8080'+p,timeout=4) as r:
                body=r.read()
                assert r.status==200 and body
                if p.endswith('/health'):
                    h=json.loads(body)
                    assert h['ok'] and h['service']=='solid-data-connection-sync-worker'
                    print('Worker',h['version'])
                elif p!='/config.js':
                    assert r.headers.get_content_type()=='text/html'
                print('PASS HTTP',r.status,p)
            break
        except OSError:
            if retry==44: raise
            time.sleep(1)
PY
# Community Solid Server is an additional fixture, reachable only in the test network.
docker run -d --rm --name "$project-pod" --pull=never --network "${project}_solid-dataspace" \
  --security-opt=no-new-privileges --cap-drop=ALL --tmpfs /tmp:rw,size=80m \
  "$cssimg" -p 3000 -b http://localhost:3000/ > local.id
pod=$(cat local.id)
for n in {1..70}; do
  if docker exec "$pod" node --dns-result-order=ipv4first -e \
    "fetch('http://localhost:3000/.account/',{headers:{accept:'application/json'}}).then(r=>process.exit(r.ok?0:1))" >/dev/null 2>&1; then break; fi
  if [ "$n" = 70 ]; then echo "CSS did not start"; exit 1; fi
  sleep 1
done
# No credentials on the command line. Use the same image as the running worker for the test client.
docker run --rm -i --pull=never --network="container:$pod" --read-only --tmpfs /tmp:rw,size=32m \
  --cap-drop=ALL --security-opt=no-new-privileges --user "$me" -e LOGIN_FILE=/login/client.json \
  -v "$t/login:/login" -v "$t/data/data:/sample:ro" --entrypoint node "$worker" \
  --dns-result-order=ipv4first --input-type=module < "$src/run.mjs" >pod-data.json
dc exec -T solid-data-connection-sync-worker node --input-type=module -e "$(cat "$src/aggregate.mjs")" <pod-data.json
browser(){
  docker run --rm --user "$me" -e HOME=/tmp --pull=never --network "$1" \
    --security-opt=no-new-privileges --cap-drop=ALL --shm-size=512m \
    -v "$t/browser:/check:ro" -v "$out:/evidence" --workdir /check "${@:3}" "$browserimg" node "$2"
}
browser "${project}_solid-dataspace" check.cjs
browser "container:$pod" signin.cjs -v "$t/login:/login:ro" -v "$t/data/data:/sample:ro"
for n in {1..45}; do
  dc ps -a --format json >status.jsonl
  if ! grep -Eq '"Health":[[:space:]]*"(starting|unhealthy)"' status.jsonl; then break; fi
  sleep 2
done
python3 -I - <<'PY'
import json
from pathlib import Path
rows=Path('status.jsonl').read_text().strip()
services=json.loads(rows) if rows.startswith('[') else [json.loads(line) for line in rows.splitlines() if line.strip()]
assert len(services)==11
for s in services:
    if s['Service']=='local-init':
        assert s['State']=='exited' and int(s['ExitCode'])==0
    else:
        assert s['State']=='running' and s['Health'] in ('','healthy'),s['Service']
print('PASS ten services running, local-init exited 0')
PY
test -z "$(git -C app status --porcelain)"
test -z "$(git -C data status --porcelain)"
echo "PASS both public checkouts unchanged"

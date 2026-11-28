#!/bin/sh
# Idempotent broker setup for the AIOps Ticket Portal, via SEMP v2.
#
# Adapted from sam-loan-approval-demo/scripts/setup-broker.sh. Safe to re-run:
# every object is checked before it is created, an "already exists" response
# is treated as success, and the settings that matter are PATCHed so an object
# created by an older run converges to the current desired state.
#
# Runs on the laptop against the local broker container from infra/docker-compose.local.yaml (SEMP on
# localhost:8088). Creates the message VPN (default kdb-portal) if it does not exist, with basic auth, so the
# passwords below are enforced.
#
# Topic taxonomy (Solace best practice: Domain/Noun/Verb/Version/Properties):
#   aiops/ticketing/ticket/created/v1/{category}/{ticketId}          requester -> SAM, store
#   aiops/ticketing/ticket/updated/v1/{category}/{ticketId}          store -> both views
#   aiops/ticketing/reply/drafted/v1/{category}/{ticketId}           SAM -> store, reviewer
#   aiops/ticketing/reply/failed/v1/{category}/{ticketId}            SAM -> store, reviewer
#   aiops/ticketing/reply/revisionRequested/v1/{category}/{ticketId} reviewer -> SAM, store
#   aiops/ticketing/reply/approved/v1/{category}/{ticketId}          reviewer -> store, requester
#   aiops/ticketing/reply/rejected/v1/{category}/{ticketId}          reviewer -> store
#   aiops/ticketing/ticketList/requested/v1/{audience}               browser -> store (request/reply)
#   aiops/ticketing/promptLibrary/requested/v1/{audience}            browser -> store (request/reply, Quick Fill)
#   aiops/ticketing/ticketList/clearRequested/v1/{audience}          browser -> store (request/reply, "Clear all")
#   aiops/ticketing/ticketList/cleared/v1/{audience}                 store -> both views
#
# What this provisions, in dependency order:
#   1. Client profiles: aiops-ticketing-client-profile (browser + store),
#                       aiops-ticketing-sam-profile (entrypoint; creates its own queues)
#   2. ACL profiles (default-deny + topic exceptions), one per identity
#   3. Client usernames: aiops-ticketing-requester, aiops-ticketing-reviewer,
#                        aiops-ticketing-store, aiops-ticketing-sam
#   4. Durable queue aiops-ticketing-store (+ topic subscriptions)
#   5. WebSocket reachability check (the browser and ticket-store use ws://)

set -eu

SCRIPT_DIR=$(cd "$(dirname "$0")" && pwd)
if [ -f "${SCRIPT_DIR}/../.env" ]; then
  set -a
  # shellcheck disable=SC1091
  . "${SCRIPT_DIR}/../.env"
  set +a
fi

BROKER_HOST="${BROKER_HOST:-localhost}"
BROKER_SEMP_PORT="${BROKER_SEMP_PORT:-8088}"
BROKER_WS_PORT="${BROKER_WS_PORT:-8018}"
SEMP_ADMIN_USER="${SEMP_ADMIN_USER:-admin}"
SEMP_ADMIN_PASSWORD="${SEMP_ADMIN_PASSWORD:-admin}"
VPN_NAME="${BROKER_VPN:-kdb-portal}"

REQUESTER_PASSWORD="${REQUESTER_PASSWORD:?set REQUESTER_PASSWORD in ticket-portal/.env}"
REVIEWER_PASSWORD="${REVIEWER_PASSWORD:?set REVIEWER_PASSWORD in ticket-portal/.env}"
STORE_PASSWORD="${STORE_PASSWORD:?set STORE_PASSWORD in ticket-portal/.env}"
SAM_ENTRYPOINT_PASSWORD="${SAM_ENTRYPOINT_PASSWORD:?set SAM_ENTRYPOINT_PASSWORD in ticket-portal/.env}"

STORE_QUEUE="aiops-ticketing-store"
SEMP_BASE="http://${BROKER_HOST}:${BROKER_SEMP_PORT}/SEMP/v2/config"
VPN_PATH="/msgVpns/${VPN_NAME}"
RESP_FILE=$(mktemp)
trap 'rm -f "$RESP_FILE"' EXIT

log() { echo "[setup-broker] $*"; }
fail() { echo "[setup-broker] ERROR: $*" >&2; exit 1; }

semp() { # method path [body] -> prints HTTP code, body in $RESP_FILE
  if [ $# -ge 3 ]; then
    curl -s -o "$RESP_FILE" -w '%{http_code}' -u "${SEMP_ADMIN_USER}:${SEMP_ADMIN_PASSWORD}" \
      -X "$1" -H 'Content-Type: application/json' -d "$3" "${SEMP_BASE}$2"
  else
    curl -s -o "$RESP_FILE" -w '%{http_code}' -u "${SEMP_ADMIN_USER}:${SEMP_ADMIN_PASSWORD}" \
      -X "$1" "${SEMP_BASE}$2"
  fi
}

log "waiting for SEMP at ${SEMP_BASE}/about/api ..."
i=0; code=000
while [ "$i" -lt 30 ]; do
  code=$(semp GET /about/api || echo 000)
  [ "$code" = "200" ] && break
  i=$((i + 1)); sleep 2
done
[ "$code" = "200" ] || fail "SEMP not reachable at ${SEMP_BASE} (HTTP ${code}) - check BROKER_HOST/SEMP_ADMIN_PASSWORD"
if [ "$(semp GET "${VPN_PATH}")" != "200" ]; then
  code=$(semp POST /msgVpns "{\"msgVpnName\":\"${VPN_NAME}\",\"enabled\":true,\"authenticationBasicEnabled\":true,\"authenticationBasicType\":\"internal\",\"maxMsgSpoolUsage\":500}")
  { [ "$code" = "200" ] || grep -q ALREADY_EXISTS "$RESP_FILE"; } || { cat "$RESP_FILE" >&2; fail "creating message VPN ${VPN_NAME} (HTTP ${code})"; }
  log "[created] message VPN ${VPN_NAME}"
fi

# Create the object if missing, then PATCH it so re-runs converge.
ensure() { # desc object_path collection_path create_body [patch_body]
  desc="$1"; obj="$2"; coll="$3"; body="$4"; patch="${5:-}"
  if [ "$(semp GET "$obj")" = "200" ]; then
    log "[exists]  ${desc}"
  else
    code=$(semp POST "$coll" "$body")
    if [ "$code" = "200" ] || [ "$code" = "201" ] || grep -q ALREADY_EXISTS "$RESP_FILE"; then
      log "[created] ${desc}"
    else
      cat "$RESP_FILE" >&2; fail "creating ${desc} (HTTP ${code})"
    fi
  fi
  if [ -n "$patch" ]; then
    code=$(semp PATCH "$obj" "$patch")
    [ "$code" = "200" ] || { cat "$RESP_FILE" >&2; fail "updating ${desc} (HTTP ${code})"; }
  fi
}

# Topic exceptions are keyed by topic strings containing wildcards, so check
# idempotency by listing the collection instead of addressing the key.
exception() { # acl_profile publish|subscribe topic
  acl="$1"; kind="$2"; topic="$3"; field="${kind}TopicException"
  coll="${VPN_PATH}/aclProfiles/${acl}/${field}s"
  semp GET "$coll" >/dev/null
  if grep -qF "\"${topic}\"" "$RESP_FILE"; then
    log "[exists]  ${acl} ${kind} ${topic}"
    return 0
  fi
  body=$(printf '{"aclProfileName":"%s","msgVpnName":"%s","%s":"%s","%sSyntax":"smf"}' \
    "$acl" "$VPN_NAME" "$field" "$topic" "$field")
  code=$(semp POST "$coll" "$body")
  if [ "$code" = "200" ] || grep -q ALREADY_EXISTS "$RESP_FILE"; then
    log "[created] ${acl} ${kind} ${topic}"
  else
    cat "$RESP_FILE" >&2; fail "adding ${kind} exception ${topic} to ${acl} (HTTP ${code})"
  fi
}

# Remove an exception granted by an earlier version of this script (idempotent).
retire_exception() { # acl_profile publish|subscribe topic
  acl="$1"; kind="$2"; topic="$3"
  enc=$(printf '%s' "$topic" | sed -e 's/%/%25/g' -e 's#/#%2F#g' -e 's/#/%23/g' -e 's/>/%3E/g' -e 's/\*/%2A/g' -e 's/,/%2C/g')
  path="${VPN_PATH}/aclProfiles/${acl}/${kind}TopicExceptions/smf,${enc}"
  if [ "$(semp GET "$path")" = "200" ]; then
    code=$(semp DELETE "$path")
    [ "$code" = "200" ] || { cat "$RESP_FILE" >&2; fail "removing ${kind} exception ${topic} from ${acl} (HTTP ${code})"; }
    log "[removed] ${acl} ${kind} ${topic}"
  fi
}

acl_profile() { # name
  ensure "ACL profile '$1'" "${VPN_PATH}/aclProfiles/$1" "${VPN_PATH}/aclProfiles" \
    "$(printf '{"msgVpnName":"%s","aclProfileName":"%s","clientConnectDefaultAction":"allow","publishTopicDefaultAction":"disallow","subscribeTopicDefaultAction":"disallow"}' "$VPN_NAME" "$1")" \
    '{"clientConnectDefaultAction":"allow","publishTopicDefaultAction":"disallow","subscribeTopicDefaultAction":"disallow"}'
}

client_username() { # name password acl_profile client_profile
  ensure "client username '$1'" "${VPN_PATH}/clientUsernames/$1" "${VPN_PATH}/clientUsernames" \
    "$(printf '{"msgVpnName":"%s","clientUsername":"%s","password":"%s","enabled":true,"aclProfileName":"%s","clientProfileName":"%s"}' "$VPN_NAME" "$1" "$2" "$3" "$4")" \
    "$(printf '{"password":"%s","enabled":true,"aclProfileName":"%s","clientProfileName":"%s"}' "$2" "$3" "$4")"
}

# =============================================================================
# 1. Client profiles
# =============================================================================
# Browser personas + ticket-store: guaranteed send (every event that feeds a
# queue must be PERSISTENT - queues ignore Direct messages) and guaranteed
# receive (ticket-store consumes its queue). No endpoint creation.
ensure "client profile 'aiops-ticketing-client-profile'" \
  "${VPN_PATH}/clientProfiles/aiops-ticketing-client-profile" "${VPN_PATH}/clientProfiles" \
  "$(printf '{"msgVpnName":"%s","clientProfileName":"aiops-ticketing-client-profile","allowGuaranteedMsgSendEnabled":true,"allowGuaranteedMsgReceiveEnabled":true}' "$VPN_NAME")" \
  '{"allowGuaranteedMsgSendEnabled":true,"allowGuaranteedMsgReceiveEnabled":true}'

# SAM's event_mesh entrypoint provisions its own durable queue per event rule.
ensure "client profile 'aiops-ticketing-sam-profile'" \
  "${VPN_PATH}/clientProfiles/aiops-ticketing-sam-profile" "${VPN_PATH}/clientProfiles" \
  "$(printf '{"msgVpnName":"%s","clientProfileName":"aiops-ticketing-sam-profile","allowGuaranteedMsgSendEnabled":true,"allowGuaranteedMsgReceiveEnabled":true,"allowGuaranteedEndpointCreateEnabled":true}' "$VPN_NAME")" \
  '{"allowGuaranteedMsgSendEnabled":true,"allowGuaranteedMsgReceiveEnabled":true,"allowGuaranteedEndpointCreateEnabled":true}'

# =============================================================================
# 2. ACL profiles - default deny, explicit topic exceptions only
# =============================================================================
# Requester: raises tickets and reads ticket status + APPROVED replies only.
# The broker itself keeps SAM's unreviewed drafts away from this persona.
acl_profile aiops-ticketing-requester-acl
exception aiops-ticketing-requester-acl publish   "aiops/ticketing/ticket/created/v1/>"
exception aiops-ticketing-requester-acl publish   "aiops/ticketing/ticketList/requested/v1/requester"
exception aiops-ticketing-requester-acl publish   "aiops/ticketing/promptLibrary/requested/v1/requester"
exception aiops-ticketing-requester-acl publish   "aiops/ticketing/ticketList/clearRequested/v1/requester"
exception aiops-ticketing-requester-acl subscribe "aiops/ticketing/ticket/>"
exception aiops-ticketing-requester-acl subscribe "aiops/ticketing/reply/approved/>"
exception aiops-ticketing-requester-acl subscribe "aiops/ticketing/ticketList/cleared/v1/*"

# Reviewer (service desk): sees everything in the domain (also powers the
# event-stream tap) and owns the review decisions.
acl_profile aiops-ticketing-reviewer-acl
exception aiops-ticketing-reviewer-acl publish   "aiops/ticketing/reply/approved/v1/>"
exception aiops-ticketing-reviewer-acl publish   "aiops/ticketing/reply/rejected/v1/>"
exception aiops-ticketing-reviewer-acl publish   "aiops/ticketing/reply/revisionRequested/v1/>"
exception aiops-ticketing-reviewer-acl publish   "aiops/ticketing/ticketList/requested/v1/reviewer"
exception aiops-ticketing-reviewer-acl subscribe "aiops/ticketing/>"

# Ticket store: system of record. Publishes sanitized status events, answers
# snapshot / Quick Fill / clear requests (replies go to the caller's #P2P
# inbox) and announces a "Clear all" reset to every view.
acl_profile aiops-ticketing-store-acl
exception aiops-ticketing-store-acl publish   "aiops/ticketing/ticket/updated/v1/>"
exception aiops-ticketing-store-acl publish   "aiops/ticketing/ticketList/cleared/v1/*"
exception aiops-ticketing-store-acl publish   "#P2P/>"
exception aiops-ticketing-store-acl subscribe "aiops/ticketing/ticketList/requested/v1/*"
exception aiops-ticketing-store-acl subscribe "aiops/ticketing/promptLibrary/requested/v1/*"
exception aiops-ticketing-store-acl subscribe "aiops/ticketing/ticketList/clearRequested/v1/*"

# SAM entrypoint: consumes ticket + revision events, publishes drafts/failures.
acl_profile aiops-ticketing-sam-acl
exception aiops-ticketing-sam-acl subscribe "aiops/ticketing/ticket/created/v1/>"
exception aiops-ticketing-sam-acl subscribe "aiops/ticketing/reply/revisionRequested/v1/>"
exception aiops-ticketing-sam-acl publish   "aiops/ticketing/reply/drafted/v1/>"
exception aiops-ticketing-sam-acl publish   "aiops/ticketing/reply/failed/v1/>"

# Retired: opening tickets from chat (SAM raise_portal_ticket -> ticket intake)
# was removed - chat and the service desk are kept separate.
retire_exception aiops-ticketing-store-acl subscribe "aiops/ticketing/ticket/submitted/v1/>"
retire_exception aiops-ticketing-store-acl publish   "aiops/ticketing/ticket/created/v1/>"
retire_exception aiops-ticketing-sam-acl   publish   "aiops/ticketing/ticket/submitted/v1/>"
retire_exception aiops-ticketing-sam-acl   subscribe "#P2P/>"

# =============================================================================
# 3. Client usernames
# =============================================================================
client_username aiops-ticketing-requester "$REQUESTER_PASSWORD"      aiops-ticketing-requester-acl aiops-ticketing-client-profile
client_username aiops-ticketing-reviewer  "$REVIEWER_PASSWORD"       aiops-ticketing-reviewer-acl  aiops-ticketing-client-profile
client_username aiops-ticketing-store     "$STORE_PASSWORD"          aiops-ticketing-store-acl     aiops-ticketing-client-profile
client_username aiops-ticketing-sam       "$SAM_ENTRYPOINT_PASSWORD" aiops-ticketing-sam-acl       aiops-ticketing-sam-profile

# =============================================================================
# 4. Durable queues
# =============================================================================
durable_queue() { # name owner topic...
  q="$1"; owner="$2"; shift 2
  ensure "queue '${q}'" \
    "${VPN_PATH}/queues/${q}" "${VPN_PATH}/queues" \
    "$(printf '{"msgVpnName":"%s","queueName":"%s","owner":"%s","permission":"consume","accessType":"exclusive","ingressEnabled":true,"egressEnabled":true}' "$VPN_NAME" "$q" "$owner")" \
    "$(printf '{"owner":"%s","permission":"consume","ingressEnabled":true,"egressEnabled":true}' "$owner")"
  for topic in "$@"; do
    coll="${VPN_PATH}/queues/${q}/subscriptions"
    semp GET "$coll" >/dev/null
    if grep -qF "\"${topic}\"" "$RESP_FILE"; then
      log "[exists]  ${q} subscription ${topic}"
      continue
    fi
    code=$(semp POST "$coll" "$(printf '{"msgVpnName":"%s","queueName":"%s","subscriptionTopic":"%s"}' "$VPN_NAME" "$q" "$topic")")
    if [ "$code" = "200" ] || grep -q ALREADY_EXISTS "$RESP_FILE"; then
      log "[created] ${q} subscription ${topic}"
    else
      cat "$RESP_FILE" >&2; fail "adding subscription ${topic} to ${q} (HTTP ${code})"
    fi
  done
}

# ticket-store: everything that changes a ticket is spooled here, so tickets
# and SAM drafts survive the store being down.
durable_queue "$STORE_QUEUE" aiops-ticketing-store \
  "aiops/ticketing/ticket/created/v1/>" "aiops/ticketing/reply/>"


# =============================================================================
# 5. WebSocket transport check (browser + ticket-store connect over ws://)
# =============================================================================
ws_code=$(curl -s -o /dev/null -w '%{http_code}' --http1.1 --max-time 5 \
  -H "Connection: Upgrade" -H "Upgrade: websocket" -H "Sec-WebSocket-Version: 13" \
  -H "Sec-WebSocket-Key: $(head -c 16 /dev/urandom | base64)" \
  "http://${BROKER_HOST}:${BROKER_WS_PORT}/" || true)
if [ "$ws_code" = "101" ]; then
  log "[ok]      WebSocket transport answering on ${BROKER_HOST}:${BROKER_WS_PORT}"
else
  fail "WebSocket upgrade on ${BROKER_HOST}:${BROKER_WS_PORT} returned HTTP ${ws_code}, expected 101"
fi

log "broker setup complete."

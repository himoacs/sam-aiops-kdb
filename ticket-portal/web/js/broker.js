// Browser broker client, adapted from sam-loan-approval-demo/portal/js/solace-client.js.
//
// Differences from that version:
// - one BrokerSession instance per persona (the requester and the reviewer
//   log in as different client usernames, so the broker's ACLs - not the UI -
//   decide who may see SAM's unreviewed drafts);
// - promise-based guaranteed publish (resolves on the broker's ack);
// - request/reply for the ticket-store snapshot;
// - UTF-8 safe payload encoding in both directions.
//
// Relies on the vendored UMD build (vendor/solclient.js) exposing window.solace.
const solace = window.solace;

let factoryReady = false;
function initFactory() {
  if (factoryReady) return;
  const props = new solace.SolclientFactoryProperties();
  props.profile = solace.SolclientFactoryProfiles.version10;
  props.logLevel = solace.LogLevel.WARN;
  solace.SolclientFactory.init(props);
  factoryReady = true;
}

const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8");

export function decodeMessage(message) {
  const dest = message.getDestination();
  const topic = dest ? dest.getName() : "";
  let text = "";
  if (message.getType() === solace.MessageType.TEXT) {
    text = message.getSdtContainer()?.getValue() ?? "";
  } else {
    const att = message.getBinaryAttachment();
    if (typeof att === "string") text = decoder.decode(Uint8Array.from(att, (c) => c.charCodeAt(0) & 0xff));
    else if (att) text = decoder.decode(att);
  }
  let payload = null;
  try {
    payload = text ? JSON.parse(text) : null;
  } catch {
    payload = null;
  }
  const dm = message.getDeliveryMode();
  const deliveryMode = dm === solace.MessageDeliveryModeType.DIRECT ? "direct" : "guaranteed";
  return { topic, text, payload, deliveryMode, receivedAt: new Date() };
}

export class BrokerSession {
  constructor(persona, { url, vpnName, userName, password }) {
    this.persona = persona;
    this.cfg = { url, vpnName, userName, password };
    this.status = "disconnected";
    this.lastError = "";
    this.session = null;
    this.subscriptions = [];
    this.messageListeners = [];
    this.statusListeners = [];
    this.pendingAcks = new Map();
  }

  onMessage(fn) {
    this.messageListeners.push(fn);
  }

  onStatus(fn) {
    this.statusListeners.push(fn);
    fn(this.status, this.lastError);
  }

  setStatus(status, err = "") {
    this.status = status;
    this.lastError = err;
    for (const fn of this.statusListeners) fn(status, err);
  }

  connect() {
    initFactory();
    this.setStatus("connecting");
    return new Promise((resolve, reject) => {
      const s = solace.SolclientFactory.createSession({
        url: this.cfg.url,
        vpnName: this.cfg.vpnName,
        userName: this.cfg.userName,
        password: this.cfg.password,
        clientName: `aiops-ticket-portal/${this.persona}/${Math.random().toString(36).slice(2, 8)}`,
        reconnectRetries: -1,
        connectRetries: 3,
        publisherProperties: { acknowledgeMode: solace.MessagePublisherAcknowledgeMode.PER_MESSAGE },
      });
      this.session = s;
      const E = solace.SessionEventCode;
      s.on(E.UP_NOTICE, () => {
        this.setStatus("connected");
        resolve(this);
      });
      s.on(E.CONNECT_FAILED_ERROR, (e) => {
        this.setStatus("error", e.infoStr || "connect failed");
        reject(new Error(e.infoStr || "connect failed"));
      });
      s.on(E.DISCONNECTED, () => this.setStatus("disconnected"));
      s.on(E.RECONNECTING_NOTICE, () => this.setStatus("reconnecting"));
      s.on(E.RECONNECTED_NOTICE, () => this.setStatus("connected"));
      s.on(E.SUBSCRIPTION_ERROR, (e) => console.error(`[${this.persona}] subscription refused:`, e.correlationKey, e.infoStr));
      s.on(E.ACKNOWLEDGED_MESSAGE, (e) => this.settle(e.correlationKey, null));
      s.on(E.REJECTED_MESSAGE_ERROR, (e) => this.settle(e.correlationKey, new Error(e.infoStr || "rejected by broker")));
      s.on(E.MESSAGE, (message) => {
        const m = decodeMessage(message);
        for (const fn of this.messageListeners) fn(m, message);
      });
      s.connect();
    });
  }

  settle(key, err) {
    const p = this.pendingAcks.get(key);
    if (!p) return;
    this.pendingAcks.delete(key);
    err ? p.reject(err) : p.resolve();
  }

  subscribe(topic) {
    this.session.subscribe(solace.SolclientFactory.createTopicDestination(topic), true, topic, 10000);
    this.subscriptions.push(topic);
  }

  buildMessage(topic, payload) {
    const msg = solace.SolclientFactory.createMessage();
    if (topic) msg.setDestination(solace.SolclientFactory.createTopicDestination(topic));
    msg.setBinaryAttachment(encoder.encode(JSON.stringify(payload)));
    return msg;
  }

  // Guaranteed publish: every event that feeds a queue (SAM's entrypoint, the
  // ticket-store) must be PERSISTENT - queues never capture Direct messages.
  publishPersistent(topic, payload) {
    const msg = this.buildMessage(topic, payload);
    msg.setDeliveryMode(solace.MessageDeliveryModeType.PERSISTENT);
    const key = `${topic}#${Date.now()}#${Math.random()}`;
    msg.setCorrelationKey(key);
    return new Promise((resolve, reject) => {
      this.pendingAcks.set(key, { resolve, reject });
      try {
        this.session.send(msg);
      } catch (e) {
        this.pendingAcks.delete(key);
        reject(e);
      }
    });
  }

  // Request/reply over the broker; the reply arrives on this session's P2P inbox.
  request(topic, payload, timeoutMs = 4000) {
    const msg = this.buildMessage(topic, payload);
    msg.setDeliveryMode(solace.MessageDeliveryModeType.DIRECT);
    return new Promise((resolve, reject) => {
      this.session.sendRequest(
        msg,
        timeoutMs,
        (_s, replyMsg) => resolve(decodeMessage(replyMsg).payload),
        (_s, err) => reject(new Error(err?.infoStr || "request timed out")),
      );
    });
  }
}

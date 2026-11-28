// Thin promise-based wrapper around solclientjs for Node.
//
// solclientjs is WebSocket-only (also in Node), so the broker URL is the
// web-transport listener (ws://...:8008), never SMF tcp://...:55555.
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const solace = require("solclientjs");

let factoryReady = false;
function initFactory() {
  if (factoryReady) return;
  const props = new solace.SolclientFactoryProperties();
  props.profile = solace.SolclientFactoryProfiles.version10;
  props.logLevel = solace.LogLevel.WARN;
  solace.SolclientFactory.init(props);
  factoryReady = true;
}

export { solace };

export function connect({ url, vpnName, userName, password, clientName }) {
  initFactory();
  return new Promise((resolve, reject) => {
    const session = solace.SolclientFactory.createSession({
      url,
      vpnName,
      userName,
      password,
      clientName,
      reconnectRetries: -1,
      connectRetries: 3,
    });
    session.on(solace.SessionEventCode.UP_NOTICE, () => resolve(session));
    session.on(solace.SessionEventCode.CONNECT_FAILED_ERROR, (e) => reject(new Error(e.infoStr || "connect failed")));
    session.connect();
  });
}

export function subscribe(session, topic) {
  return new Promise((resolve, reject) => {
    const onOk = (e) => {
      if (e.correlationKey !== topic) return;
      cleanup();
      resolve();
    };
    const onErr = (e) => {
      if (e.correlationKey !== topic) return;
      cleanup();
      reject(new Error(`subscribe ${topic} refused: ${e.infoStr || e.reason}`));
    };
    const cleanup = () => {
      session.removeListener(solace.SessionEventCode.SUBSCRIPTION_OK, onOk);
      session.removeListener(solace.SessionEventCode.SUBSCRIPTION_ERROR, onErr);
    };
    session.on(solace.SessionEventCode.SUBSCRIPTION_OK, onOk);
    session.on(solace.SessionEventCode.SUBSCRIPTION_ERROR, onErr);
    session.subscribe(solace.SolclientFactory.createTopicDestination(topic), true, topic, 10000);
  });
}

function buildMessage(topic, payload, persistent) {
  const msg = solace.SolclientFactory.createMessage();
  msg.setDestination(solace.SolclientFactory.createTopicDestination(topic));
  msg.setBinaryAttachment(new TextEncoder().encode(JSON.stringify(payload)));
  msg.setDeliveryMode(persistent ? solace.MessageDeliveryModeType.PERSISTENT : solace.MessageDeliveryModeType.DIRECT);
  return msg;
}

// Guaranteed publish; resolves on the broker's acknowledgement.
export function publishPersistent(session, topic, payload) {
  return new Promise((resolve, reject) => {
    const msg = buildMessage(topic, payload, true);
    // A string, not an object: the ack event hands back a copy of the key, so
    // an object key would never compare equal and the promise would hang.
    const key = `${topic}#${Date.now()}#${Math.random().toString(36).slice(2)}`;
    msg.setCorrelationKey(key);
    const onAck = (e) => {
      if (e.correlationKey !== key) return;
      cleanup();
      resolve();
    };
    const onNack = (e) => {
      if (e.correlationKey !== key) return;
      cleanup();
      reject(new Error(`publish to ${topic} rejected: ${e.infoStr || e.reason}`));
    };
    const cleanup = () => {
      session.removeListener(solace.SessionEventCode.ACKNOWLEDGED_MESSAGE, onAck);
      session.removeListener(solace.SessionEventCode.REJECTED_MESSAGE_ERROR, onNack);
    };
    session.on(solace.SessionEventCode.ACKNOWLEDGED_MESSAGE, onAck);
    session.on(solace.SessionEventCode.REJECTED_MESSAGE_ERROR, onNack);
    session.send(msg);
  });
}

export function publishDirect(session, topic, payload) {
  session.send(buildMessage(topic, payload, false));
}

export function reply(session, request, payload) {
  const msg = solace.SolclientFactory.createMessage();
  msg.setBinaryAttachment(new TextEncoder().encode(JSON.stringify(payload)));
  session.sendReply(request, msg);
}

// Decode a received message into { topic, text, payload, deliveryMode }.
// Handles both binary attachments (UTF-8 bytes) and SDT text messages, since
// SAM and solclientjs publishers do not necessarily use the same encoding.
export function decode(message) {
  const dest = message.getDestination();
  const topic = dest ? dest.getName() : "";
  let text = "";
  if (message.getType() === solace.MessageType.TEXT) {
    text = message.getSdtContainer()?.getValue() ?? "";
  } else {
    const att = message.getBinaryAttachment();
    if (typeof att === "string") {
      // solclientjs hands binary attachments back as a "binary string": one
      // char per byte. Re-assemble the bytes before UTF-8 decoding.
      const bytes = Uint8Array.from(att, (c) => c.charCodeAt(0) & 0xff);
      text = new TextDecoder("utf-8").decode(bytes);
    } else if (att) {
      text = new TextDecoder("utf-8").decode(att);
    }
  }
  let payload = null;
  try {
    payload = text ? JSON.parse(text) : null;
  } catch {
    payload = null;
  }
  const dm = message.getDeliveryMode();
  const deliveryMode =
    dm === solace.MessageDeliveryModeType.DIRECT ? "direct" : dm === solace.MessageDeliveryModeType.PERSISTENT ? "persistent" : "nonPersistent";
  return { topic, text, payload, deliveryMode };
}

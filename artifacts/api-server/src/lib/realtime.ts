import type { Server as HttpServer } from "node:http";
import { WebSocket, WebSocketServer } from "ws";
import type { LanceStateOutput } from "@workspace/api-zod";
import { logger } from "./logger";

const WEBSOCKET_PATH = "/api/lance/ws";
const MAX_CLIENTS = 1_000;

export type PublicLanceSnapshot = Pick<
  LanceStateOutput,
  "cfg" | "auction" | "serverTime"
>;

type PublicSnapshotLoader = () => Promise<PublicLanceSnapshot>;

export function refreshPublicSnapshotTiming(
  snapshot: PublicLanceSnapshot,
  now = Date.now(),
): PublicLanceSnapshot {
  const targetAt = snapshot.auction.targetAt;
  if (targetAt === null || !Number.isFinite(targetAt)) {
    return { ...snapshot, serverTime: now };
  }

  const remaining = Math.max(0, Math.ceil((targetAt - now) / 1_000));
  const auction = { ...snapshot.auction };
  if (auction.phase === "live") auction.left = remaining;
  else if (auction.phase === "soon" || auction.phase === "ended") {
    auction.soon = remaining;
  }

  return { ...snapshot, serverTime: now, auction };
}

let realtimeServer: WebSocketServer | null = null;
let revision = 0;
let loadPublicSnapshot: PublicSnapshotLoader | null = null;
let latestSnapshot: PublicLanceSnapshot | null = null;
let latestSnapshotRevision = -1;
let snapshotLoadInFlight = false;
let snapshotLoadQueued = false;

function sendMessage(
  client: WebSocket,
  message: Record<string, unknown>,
): void {
  if (client.readyState !== WebSocket.OPEN) return;
  client.send(JSON.stringify(message), (error) => {
    if (!error) return;
    logger.warn({ err: error }, "Could not publish Lance do Pix update");
    client.terminate();
  });
}

function broadcastSnapshotUnavailable(snapshotRevision: number): void {
  const websocketServer = realtimeServer;
  if (!websocketServer) return;
  for (const client of websocketServer.clients) {
    sendMessage(client, {
      type: "snapshot_unavailable",
      revision: snapshotRevision,
    });
  }
}

function broadcastSnapshot(
  snapshot: PublicLanceSnapshot,
  snapshotRevision: number,
): void {
  const websocketServer = realtimeServer;
  if (!websocketServer) return;
  for (const client of websocketServer.clients) {
    sendMessage(client, {
      type: "state_changed",
      revision: snapshotRevision,
      state: snapshot,
    });
  }
}

function publishLatestSnapshot(): void {
  if (!loadPublicSnapshot) return;
  if (snapshotLoadInFlight) {
    snapshotLoadQueued = true;
    return;
  }

  snapshotLoadInFlight = true;
  const requestedRevision = revision;
  void loadPublicSnapshot()
    .then((snapshot) => {
      if (requestedRevision !== revision) return;
      latestSnapshot = snapshot;
      latestSnapshotRevision = requestedRevision;
      broadcastSnapshot(snapshot, requestedRevision);
    })
    .catch((error: unknown) => {
      logger.error({ err: error }, "Could not load public Lance do Pix state");
      if (requestedRevision === revision) {
        broadcastSnapshotUnavailable(requestedRevision);
      }
    })
    .finally(() => {
      snapshotLoadInFlight = false;
      if (snapshotLoadQueued || latestSnapshotRevision !== revision) {
        snapshotLoadQueued = false;
        publishLatestSnapshot();
      }
    });
}

function sendInitialSnapshot(client: WebSocket, force = false): void {
  if (client.readyState !== WebSocket.OPEN) return;
  if (!force && latestSnapshot && latestSnapshotRevision === revision) {
    sendMessage(client, {
      type: "state_snapshot",
      revision,
      state: refreshPublicSnapshotTiming(latestSnapshot),
    });
    return;
  }
  if (!loadPublicSnapshot) {
    sendMessage(client, { type: "snapshot_unavailable", revision });
    return;
  }

  const requestedRevision = revision;
  void loadPublicSnapshot()
    .then((snapshot) => {
      if (client.readyState !== WebSocket.OPEN) return;
      if (requestedRevision !== revision) {
        return;
      }
      latestSnapshot = snapshot;
      latestSnapshotRevision = requestedRevision;
      sendMessage(client, {
        type: "state_snapshot",
        revision: requestedRevision,
        state: snapshot,
      });
    })
    .catch((error: unknown) => {
      logger.error({ err: error }, "Could not load initial Lance do Pix state");
      if (client.readyState === WebSocket.OPEN) {
        sendMessage(client, {
          type: "snapshot_unavailable",
          revision: requestedRevision,
        });
      }
    });
}

export function attachLanceRealtime(
  server: HttpServer,
  getPublicSnapshot: PublicSnapshotLoader,
): void {
  loadPublicSnapshot = getPublicSnapshot;
  const websocketServer = new WebSocketServer({
    noServer: true,
    maxPayload: 1_024,
    perMessageDeflate: false,
  });
  const alive = new WeakSet<WebSocket>();

  const heartbeat = setInterval(() => {
    for (const client of websocketServer.clients) {
      if (client.readyState !== WebSocket.OPEN) continue;
      if (!alive.has(client)) {
        client.terminate();
        continue;
      }
      alive.delete(client);
      client.ping();
    }
  }, 30_000);
  heartbeat.unref();

  server.on("upgrade", (request, socket, head) => {
    let pathname: string;
    try {
      pathname = new URL(request.url ?? "/", "http://localhost").pathname;
    } catch {
      socket.destroy();
      return;
    }

    if (pathname !== WEBSOCKET_PATH) {
      socket.destroy();
      return;
    }

    if (websocketServer.clients.size >= MAX_CLIENTS) {
      socket.write("HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\n\r\n");
      socket.destroy();
      return;
    }

    websocketServer.handleUpgrade(request, socket, head, (client) => {
      websocketServer.emit("connection", client, request);
    });
  });

  websocketServer.on("connection", (client) => {
    alive.add(client);
    let lastSnapshotRequestAt = 0;
    client.on("pong", () => alive.add(client));
    client.on("message", (data) => {
      let message: unknown;
      try {
        message = JSON.parse(data.toString());
      } catch {
        return;
      }
      if (
        message &&
        typeof message === "object" &&
        "type" in message &&
        message.type === "request_snapshot"
      ) {
        const now = Date.now();
        if (now - lastSnapshotRequestAt < 1_000) return;
        lastSnapshotRequestAt = now;
        sendInitialSnapshot(
          client,
          "force" in message && message.force === true,
        );
      }
    });
    client.on("error", (error) => {
      logger.debug({ err: error }, "Lance do Pix WebSocket client error");
    });
    sendMessage(client, { type: "connected", revision });
    sendInitialSnapshot(client);
  });

  server.once("close", () => {
    clearInterval(heartbeat);
    for (const client of websocketServer.clients) client.close();
    websocketServer.close();
    realtimeServer = null;
    loadPublicSnapshot = null;
  });

  realtimeServer = websocketServer;
}

export function notifyLanceStateChanged(): void {
  if (!realtimeServer) return;

  revision += 1;
  publishLatestSnapshot();
}

export function getLanceActiveConnections(): number {
  const websocketServer = realtimeServer;
  if (!websocketServer) return 0;
  let count = 0;
  for (const client of websocketServer.clients) {
    if (client.readyState === WebSocket.OPEN) count += 1;
  }
  return count;
}

import { useEffect, useRef, useCallback, useState } from "react";

const WS_BASE = import.meta.env.VITE_WS_URL || "";

let globalWs = null;
let globalListeners = new Map();
let globalReconnectTimer = null;

function getWsUrl() {
  const base = WS_BASE || window.location.origin;
  const url = new URL("/ws", base);
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  const token = sessionStorage.getItem("openwhispr_token");
  if (token) url.searchParams.set("token", token);
  return url.toString();
}

function connect() {
  if (globalWs && globalWs.readyState === WebSocket.OPEN) return;
  try {
    const ws = new WebSocket(getWsUrl());
    ws.onopen = () => {
      globalReconnectTimer = null;
      globalListeners.forEach((cb, key) => {
        if (key === "__open") cb();
      });
    };
    ws.onmessage = (event) => {
      try {
        const msg = JSON.parse(event.data);
        globalListeners.forEach((cb, key) => {
          if (key.startsWith(msg.type + ":")) cb(msg);
        });
      } catch {
        // ignore parse errors
      }
    };
    ws.onclose = () => {
      globalWs = null;
      // Auto-reconnect after 3s
      if (!globalReconnectTimer) {
        globalReconnectTimer = setTimeout(() => {
          globalReconnectTimer = null;
          connect();
        }, 3000);
      }
    };
    ws.onerror = () => {
      ws.close();
    };
    globalWs = ws;
  } catch {
    // Connection failed, retry
    if (!globalReconnectTimer) {
      globalReconnectTimer = setTimeout(() => {
        globalReconnectTimer = null;
        connect();
      }, 5000);
    }
  }
}

function send(data) {
  if (globalWs && globalWs.readyState === WebSocket.OPEN) {
    globalWs.send(typeof data === "string" ? data : JSON.stringify(data));
  }
}

function subscribe(type, callback) {
  const key = type + ":" + Date.now() + Math.random();
  globalListeners.set(key, callback);
  return () => globalListeners.delete(key);
}

export function useWebSocket() {
  const [connected, setConnected] = useState(false);

  useEffect(() => {
    const unsub = subscribe("__open", () => setConnected(true));
    const unsubClose = subscribe("__close", () => setConnected(false));
    connect();
    return () => {
      unsub();
      unsubClose();
    };
  }, []);

  return { connected, send, subscribe, connect };
}

export function useWebSocketEvent(type, handler) {
  const handlerRef = useRef(handler);
  handlerRef.current = handler;

  useEffect(() => {
    return subscribe(type, (msg) => handlerRef.current(msg));
  }, [type]);
}

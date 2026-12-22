import { useCallback, useEffect, useRef, useState } from "react";
import { liveUrl, type TableState } from "./lib/table";

type Join = { name?: string; member?: string; seat?: string };
type Events = {
  /** The table gave this phone a place: keep the seat to come back as the same person. */
  onSeat?(seat: string): void;
  /** Someone the host put at the table: their id there, and the id they have on this phone. */
  onGuest?(id: string, ref: string | null): void;
};

/**
 * A live connection to one table: joins it, keeps the latest state, and comes
 * back by itself after a lost signal (as the same person, by the seat). Sends
 * made before it is open wait for it.
 */
export function useTableLive(server: string | null, id: string | null, join: Join | null, events: Events = {}) {
  const [state, setState] = useState<TableState | null>(null);
  const [me, setMe] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [gone, setGone] = useState(false);
  const [connected, setConnected] = useState(false);
  const socket = useRef<WebSocket | null>(null);
  const waiting = useRef<string[]>([]);
  const seat = useRef<string | undefined>(join?.seat);
  const on = useRef(events);
  on.current = events;
  const joinKey = join ? `${join.name ?? ""}|${join.member ?? ""}|${join.seat ?? ""}` : "";

  useEffect(() => {
    if (!server || !id || !join) return;
    let stopped = false, retry: ReturnType<typeof setTimeout> | null = null, tries = 0;
    seat.current = join.seat ?? seat.current;
    const open = () => {
      const ws = new WebSocket(liveUrl(server, id));
      socket.current = ws;
      ws.onopen = () => {
        tries = 0;
        setConnected(true);
        ws.send(JSON.stringify({ t: "join", name: join.name, member: join.member, seat: seat.current }));
        for (const message of waiting.current.splice(0)) ws.send(message);
      };
      ws.onmessage = (event) => {
        let message: Record<string, unknown>;
        try { message = JSON.parse(String(event.data)); } catch { return; }
        if (message.t === "state") {
          const { t: _t, ...rest } = message;
          const next = rest as unknown as TableState;
          // The host's phone keeps who is who while it rejoins after a lost signal.
          setState((before) => next.members || !before?.members ? next : { ...next, members: before.members });
        }
        else if (message.t === "you") {
          setMe(String(message.id)); setError("");
          if (typeof message.seat === "string") { seat.current = message.seat; on.current.onSeat?.(message.seat); }
        } else if (message.t === "guest") on.current.onGuest?.(String(message.id), typeof message.ref === "string" ? message.ref : null);
        else if (message.t === "error") setError(String(message.text ?? "Something went wrong."));
        else if (message.t === "gone") { stopped = true; setGone(true); }
      };
      ws.onclose = () => {
        setConnected(false);
        if (socket.current === ws) socket.current = null;
        if (stopped) return;
        tries += 1;
        retry = setTimeout(open, Math.min(1000 * tries, 8000));
      };
    };
    open();
    return () => { stopped = true; if (retry) clearTimeout(retry); socket.current?.close(); socket.current = null; setConnected(false); };
  }, [server, id, joinKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const send = useCallback((value: Record<string, unknown>) => {
    const message = JSON.stringify(value);
    const ws = socket.current;
    if (ws && ws.readyState === 1) ws.send(message); else waiting.current.push(message);
  }, []);

  return { state, me, error, gone, connected, send };
}

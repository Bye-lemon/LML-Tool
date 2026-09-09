import type { PortMonitorSnapshot, PortObservation } from "@/lib/port-monitor-api";

export type PortChange = {
  id: number;
  at: string;
  kind: "added" | "removed" | "owner_changed";
  endpoint: string;
  before: PortObservation[];
  after: PortObservation[];
};
type Baseline = Map<string, PortObservation[]>;
export interface PortMonitorState {
  running: boolean;
  sampling: boolean;
  baselineReady: boolean;
  lastSample: string | null;
  listenerCount: number;
  unknownIdentities: number;
  events: PortChange[];
  discardedEvents: number;
  error: string | null;
}
const endpointKey = (row: PortObservation) =>
  `${row.protocol} ${row.address.includes(":") ? `[${row.address}]` : row.address}:${row.port}`;

function group(rows: PortObservation[]): Baseline {
  const result: Baseline = new Map();
  for (const row of rows) {
    const key = endpointKey(row);
    const owners = result.get(key) ?? [];
    const old = owners.findIndex((owner) => owner.pid === row.pid);
    if (old === -1) owners.push({ ...row });
    else if (!owners[old]!.owner_id && row.owner_id) owners[old] = { ...row };
    result.set(key, owners);
  }
  for (const owners of result.values()) owners.sort((a, b) => a.pid - b.pid);
  return result;
}

export function comparePortSnapshots(previous: Baseline | null, snapshot: PortMonitorSnapshot) {
  const next = group(snapshot.listeners);
  const events: Omit<PortChange, "id">[] = [];
  if (previous)
    for (const key of new Set([...previous.keys(), ...next.keys()])) {
      const before = previous.get(key) ?? [];
      const after = next.get(key) ?? [];
      let kind: PortChange["kind"] | null = before.length === 0 ? "added" : after.length === 0 ? "removed" : null;
      if (
        !kind &&
        (before.length !== after.length ||
          before.some((old, index) => {
            const current = after[index]!;
            return (
              old.pid !== current.pid || (!!old.owner_id && !!current.owner_id && old.owner_id !== current.owner_id)
            );
          }))
      )
        kind = "owner_changed";
      if (kind)
        events.push({
          at: snapshot.captured_at,
          kind,
          endpoint: key,
          before: before.map((row) => ({ ...row })),
          after: after.map((row) => ({ ...row })),
        });
      // Do not lose the last verified creation identity during a temporary access failure.
      // Metadata enrichment alone is not an ownership change; a later new creation ID is.
      for (const current of after) {
        const known = before.find((old) => old.pid === current.pid);
        if (!current.owner_id && known?.owner_id) current.owner_id = known.owner_id;
      }
    }
  return { next, events: events.sort((a, b) => a.endpoint.localeCompare(b.endpoint)) };
}

export function createPortMonitor(capture: () => Promise<PortMonitorSnapshot>, historyLimit = 200) {
  let state: PortMonitorState = {
    running: false,
    sampling: false,
    baselineReady: false,
    lastSample: null,
    listenerCount: 0,
    unknownIdentities: 0,
    events: [],
    discardedEvents: 0,
    error: null,
  };
  let baseline: Baseline | null = null;
  let generation = 0;
  let sequence = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let interval = 5000;
  let inFlight = false;
  const listeners = new Set<() => void>();
  const publish = (patch: Partial<PortMonitorState>) => {
    state = { ...state, ...patch };
    listeners.forEach((listener) => listener());
  };
  const schedule = (epoch: number) => {
    if (state.running && generation === epoch) timer = setTimeout(() => void sample(epoch), interval);
  };
  async function sample(epoch: number) {
    if (!state.running || epoch !== generation) return;
    if (inFlight) {
      schedule(epoch);
      return;
    }
    inFlight = true;
    publish({ sampling: true });
    try {
      const snapshot = await capture();
      if (!state.running || epoch !== generation) return;
      const changes = comparePortSnapshots(baseline, snapshot);
      baseline = changes.next;
      const newEvents = changes.events.map((event) => ({ ...event, id: ++sequence })).reverse();
      const merged = [...newEvents, ...state.events];
      publish({
        baselineReady: true,
        lastSample: snapshot.captured_at,
        listenerCount: snapshot.listeners.length,
        unknownIdentities: snapshot.listeners.filter((row) => !row.owner_id).length,
        events: merged.slice(0, historyLimit),
        discardedEvents: state.discardedEvents + Math.max(0, merged.length - historyLimit),
        error: null,
      });
    } catch (cause) {
      if (state.running && epoch === generation)
        publish({ error: cause instanceof Error ? cause.message : String(cause) });
    } finally {
      inFlight = false;
      if (state.running && epoch === generation) {
        publish({ sampling: false });
        schedule(epoch);
      }
    }
  }
  return {
    getSnapshot: () => state,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    start(intervalMs = 5000) {
      if (state.running) return;
      interval = Math.max(2000, Math.min(60000, intervalMs));
      baseline = null;
      const epoch = ++generation;
      publish({ running: true, baselineReady: false, error: null });
      void sample(epoch);
    },
    pause() {
      generation++;
      if (timer) clearTimeout(timer);
      timer = null;
      publish({ running: false, sampling: false });
    },
    clear() {
      publish({ events: [], discardedEvents: 0 });
    },
  };
}

// Only current snapshots live here. SQL owns enrollment and one-to-one links;
// after a restart no permissive output is served until a source publishes again.
type Link = {
  id: string;
  device_id: string;
  run_id: string;
  actor_id: string;
  source: string;
  groups: number[];
};
type Frame = {
  group_count: number;
  time: number;
  done: boolean;
  observation: number[];
};
type Live = {
  link: Link;
  phases: number[];
  time: number;
  seq: number;
  received: number;
  done: boolean;
  playing: boolean;
};
const live = new Map<string, Live>();
const credentials = new Map<
  string,
  { hash: string; linkId: string | null; expires: number }
>();
export function cachedMirrorCredential(id: string, hash: string) {
  const entry = credentials.get(id);
  return entry && entry.hash === hash && entry.expires > Date.now()
    ? entry
    : null;
}
export function rememberMirrorCredential(
  id: string,
  hash: string,
  linkId: string | null,
) {
  if (credentials.size >= 10000)
    credentials.delete(credentials.keys().next().value!);
  credentials.set(id, { hash, linkId, expires: Date.now() + 1000 });
}
export function validMirrorFrame(frame: Frame) {
  return (
    frame &&
    Number.isInteger(frame.group_count) &&
    frame.group_count >= 2 &&
    frame.group_count <= 64 &&
    Number.isFinite(frame.time) &&
    frame.time >= 0 &&
    typeof frame.done === "boolean" &&
    Array.isArray(frame.observation) &&
    frame.observation.length === frame.group_count * 14 &&
    frame.observation.every(Number.isFinite) &&
    validPhases(
      Array.from(
        { length: frame.group_count },
        (_, g) => frame.observation[g * 14 + 4],
      ),
    )
  );
}
export function validPhases(phases: number[]) {
  return (
    phases.every((p) => [0, 1, 2].includes(p)) &&
    phases.filter((p) => p === 2).length <= 1 &&
    !(phases.includes(2) && phases.includes(1))
  );
}
export function bindMirror(link: Link) {
  credentials.delete(link.device_id);
  live.set(link.device_id, {
    link,
    phases: [0, 0, 0, 0],
    time: 0,
    seq: 0,
    received: 0,
    done: false,
    playing: false,
  });
}
export function forgetMirror(deviceId: string, expectedLinkId?: string) {
  credentials.delete(deviceId);
  if (expectedLinkId && live.get(deviceId)?.link.id !== expectedLinkId) return;
  live.delete(deviceId);
}
export function publishMirror(
  linkId: string,
  runId: string,
  frame: Frame,
  playing: boolean,
) {
  if (!validMirrorFrame(frame))
    throw new Error("Invalid Native simulation frame.");
  const entry = [...live.values()].find(
    (v) => v.link.id === linkId && v.link.run_id === runId,
  );
  if (!entry)
    throw new Error("Simulation link is no longer active. Re-link the device.");
  if (entry.link.groups.some((g) => g >= frame.group_count))
    throw new Error("Group mapping exceeds the Native simulation groups.");
  const phases = entry.link.groups.map((g) => frame.observation[g * 14 + 4]);
  while (phases.length < 4) phases.push(0);
  if (!validPhases(phases)) throw new Error("Conflicting Native group phases.");
  Object.assign(entry, {
    phases,
    time: frame.time,
    seq: entry.seq + 1,
    received: Date.now(),
    done: frame.done,
    playing,
  });
}
export function publishServerMirror(session: any) {
  for (const entry of live.values()) {
    if (entry.link.source === "server" && entry.link.run_id === session.id) {
      try {
        publishMirror(
          entry.link.id,
          session.id,
          session.state,
          Boolean(session.driver),
        );
      } catch {
        entry.received = 0;
      }
    }
  }
}
export function releaseServerMirror(session: any) {
  for (const [id, entry] of live)
    if (entry.link.source === "server" && entry.link.run_id === session.id)
      forgetMirror(id);
}
export function mirrorPacket(
  deviceId: string,
  linkId: string | null,
  now = Date.now(),
) {
  const entry = live.get(deviceId);
  const fresh =
    entry &&
    entry.link.id === linkId &&
    entry.seq > 0 &&
    now - entry.received < 5000 &&
    !entry.done &&
    entry.playing;
  return {
    protocol: 2,
    pollMs: 100,
    snapshot: fresh
      ? {
          linkId: entry.link.id,
          runId: entry.link.run_id,
          seq: entry.seq,
          phases: entry.phases,
          simulationTime: entry.time,
          playing: entry.playing,
          leaseMs: Math.max(1, 5000 - (now - entry.received)),
        }
      : null,
  };
}

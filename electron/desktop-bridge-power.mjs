import { readFileSync, renameSync, writeFileSync } from "node:fs";

// Keep only unacknowledged sleep edges beside the private activity log.
// The server supplies the app tag and the last sequence it committed.
export function bridgePower(activityFile) {
  const file = activityFile && activityFile + ".power";
  let pending = new Map();
  if (file) {
    try { pending = new Map(JSON.parse(readFileSync(file, "utf8"))); } catch { /* first start */ }
  }
  function save() {
    if (!file) return;
    try {
      writeFileSync(file + ".tmp", JSON.stringify([...pending]), { mode: 0o600, flush: true });
      renameSync(file + ".tmp", file);
    } catch { /* still replay in memory */ }
  }
  function acknowledge(origin, reply) {
    const edge = pending.get(origin);
    if (edge && edge.computerId === reply?.computerId && edge.person === reply.person && edge.sequence <= reply.sleepSequence) {
      pending.delete(origin);
      save();
    }
  }
  return {
    async connect(origin, body, send) {
      const sleepReplay = pending.get(origin);
      if (!sleepReplay) return send(body);
      // A server rolled back to the strict older schema can still connect.
      const reply = await send({ ...body, sleepReplay }).catch(error => {
        if (error?.status === 400) return send(body);
        throw error;
      });
      acknowledge(origin, reply);
      return reply;
    },
    disconnect(origin, registration, sleeping, send) {
      const { person, computerId, sleepSequence } = registration;
      const sequence = Number.isSafeInteger(sleepSequence) ? sleepSequence + 1 : undefined;
      if (sleeping && computerId && person && Number.isSafeInteger(sequence)) {
        pending.set(origin, { person, computerId, sequence });
        save();
      }
      void send(sleeping ? { powerHint: "sleep", sleepSequence: sequence } : {})
        .then(reply => acknowledge(origin, { ...reply, person })).catch(() => {});
    },
  };
}

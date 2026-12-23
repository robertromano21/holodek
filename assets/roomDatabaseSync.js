(function(root) {
  'use strict';
  function entries(json) {
    const value = JSON.parse(json || '{}');
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid room database.');
    return new Map(Object.entries(value).map(([key, room]) => [key, JSON.stringify(room)]));
  }
  function createClient() {
    let token = null, baseline = null, confirmedConsole = null, confirmedRoster = null;
    return {
      prepare(json) {
        const next = entries(json);
        if (!baseline || !token) return { roomNameDatabaseString: json, roomDatabaseSync: { mode: 'full' } };
        const updates = {}, removed = [];
        for (const [key, room] of next) if (baseline.get(key) !== room) updates[key] = JSON.parse(room);
        for (const key of baseline.keys()) if (!next.has(key)) removed.push(key);
        return { roomDatabaseSync: { mode: 'patch', token, updates, removed } };
      },
      acknowledge(json, nextToken) {
        baseline = nextToken ? entries(json) : null;
        token = nextToken || null;
        confirmedConsole = confirmedRoster = null;
      },
      // A server result is already committed. Use it as the comparison base
      // instead of uploading its own changes on the next browser action.
      adopt(json, text, roster) {
        if (!token) return;
        baseline = entries(json);
        confirmedConsole = text ?? null;
        confirmedRoster = roster ?? null;
      },
      matches(payload) {
        if (!baseline || !token || confirmedConsole === null || confirmedRoster === null ||
            payload.updatedGameConsole !== confirmedConsole || payload.combatCharactersString !== confirmedRoster) return false;
        const next = entries(payload.roomNameDatabaseString);
        return next.size === baseline.size && [...next].every(([key, room]) => baseline.get(key) === room);
      },
      reset() { baseline = null; token = null; confirmedConsole = confirmedRoster = null; }
    };
  }
  // Keep optimistic exit changes through stale snapshots and transient network failures.
  function createLocalExitSync({ send, onRejected = () => {} }) {
    const changes = new Map();
    const prune = runId => {
      for (const [key, row] of changes) if (row.event.runId !== runId) changes.delete(key);
    };
    const attempt = row => {
      if (row.acknowledged) return Promise.resolve(true);
      if (row.inFlight) return row.inFlight;
      row.inFlight = Promise.resolve().then(() => send(row.event)).then(receipt => {
        const e = row.event;
        if (receipt?.runId !== e.runId || receipt.roomKey !== e.roomKey || receipt.direction !== e.direction ||
            receipt.targetCoordinates !== e.targetCoordinates || receipt.status !== 'open') throw Error('Invalid exit acknowledgement.');
        row.acknowledged = true;
        return true;
      }).catch(error => {
        if (error.retryable === false && changes.get(row.key) === row) {
          changes.delete(row.key);
          onRejected(row.event, error);
        }
        return false;
      }).finally(() => { row.inFlight = null; });
      return row.inFlight;
    };
    return {
      queue(event) {
        prune(event.runId);
        const key = JSON.stringify([event.runId, event.roomKey, event.direction]);
        const row = { key, event, acknowledged: false, inFlight: null };
        changes.set(key, row);
        return attempt(row);
      },
      async flush(runId) {
        prune(runId);
        const results = await Promise.all([...changes.values()].map(attempt));
        return results.every(Boolean);
      },
      overlay(database, runId) {
        prune(runId);
        let changed = false;
        for (const row of changes.values()) {
          const e = row.event, exit = database.get(e.roomKey)?.exits?.[e.direction];
          if (!exit || (exit.targetCoordinates || null) !== e.targetCoordinates || exit.key !== e.keyName ||
              exit.status !== e.previousStatus) continue;
          exit.status = 'open'; exit.key = null;
          for (const flag of ['locked', 'isLocked', 'blocked']) if (exit[flag]) exit[flag] = false;
          changed = true;
        }
        return changed;
      }
    };
  }
  const api = { createClient, createLocalExitSync };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.RoomDatabaseSync = api;
})(typeof window === 'undefined' ? globalThis : window);

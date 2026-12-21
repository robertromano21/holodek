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
  const api = { createClient };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.RoomDatabaseSync = api;
})(typeof window === 'undefined' ? globalThis : window);

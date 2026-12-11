(function(root) {
  'use strict';
  let serial = 0;
  function section(title, rows) {
    const box = document.createElement('section'), heading = document.createElement('h3');
    heading.textContent = title; box.appendChild(heading);
    for (const value of rows.length ? rows : ['Nothing recorded yet.']) {
      const p = document.createElement('p'); p.textContent = value; box.appendChild(p);
    }
    return box;
  }
  // District agenda (flag-gated on the host): a pixel icon and dithered clock. The only place the count is shown.
  function pressureSection(p) {
    const box = section('District Pressure', [
      `${p.community}: ${p.issue}`,
      `${p.clock.label}: ${p.scarcity.remaining} of ${p.clock.limit} left${p.scarcity.name ? ` (${p.scarcity.name})` : ''}. Stage: ${p.stage}.`,
      ...(p.rival || p.agenda ? [[p.rival, p.agenda].filter(Boolean).join(': ')] : []),
      `Decisive: ${[...p.decisive.levers, ...p.decisive.evidence, ...p.decisive.tools].join('; ')}`,
      `Direct route: ${p.cost.direct}. Safe route: ${p.cost.safe}.${p.cost.lost ? ` If the clock runs out, ${p.cost.lost}.` : ''}`,
      ...(p.rivalAt ? [`${p.rivalAt.name} last seen at ${p.rivalAt.at} (step ${p.rivalAt.step}): ${p.rivalAt.trace}.`] : []),
      ...(p.downtime ? [`Downtime taken: ${p.downtime}`] : []),
      ...(p.outcome ? [p.outcome] : [])]);
    const art = root.DistrictAgendaArt;
    if (art && typeof document.createElement('canvas').getContext === 'function') {
      const scale = 3, size = art.badgeSize(p, scale), canvas = document.createElement('canvas');
      canvas.width = size.width; canvas.height = size.height; canvas.className = 'district-pressure-badge';
      canvas.style.imageRendering = 'pixelated'; canvas.setAttribute('aria-hidden', 'true');
      const ctx = canvas.getContext('2d'); if (ctx) { art.drawBadge(ctx, p, scale); box.insertBefore(canvas, box.children[1] || null); }
    }
    return box;
  }
  // Pressure constraints chosen for a quest or job (flag-gated): shown under that entry, and only for entries that have one.
  function constraintRows(list, kind, id) {
    return (list || []).filter(c => c.subject.kind === kind && (id === undefined || c.subject.id === id)).flatMap(c => [
      `${c.label} (${c.source}): ${c.level} of ${c.length}. ${c.stage}.`,
      ...c.seen.map(t => `Seen: ${t}`), ...(c.consequence ? [`Consequence: ${c.consequence}`] : [])]);
  }
  function loadArt() {
    if (root.DistrictAgendaArt || !document.head) return Promise.resolve();
    return new Promise(resolve => { const s = document.createElement('script'); s.src = '/assets/districtAgendaArt.js';
      s.onload = s.onerror = () => resolve(); document.head.appendChild(s); });
  }
  function render(data) {
    const content = document.getElementById('journal-content'); content.replaceChildren();
    const objective = data.objective;
    content.append(section('Current Adventure', [data.quest, ...(objective ? [objective.title, objective.description, objective.requirements] :
      [data.pendingNextStep?'Preparing the next quest step now.':data.step>1?'No further quest step is pending.':'Explore beyond the entrance to discover the first obligation.']),
      ...constraintRows(data.constraints, 'quest')]));
    content.append(section('Planned Route', data.route.map(r => `${r.status}: ${r.room} (${r.roomKey})${r.actor ? ' - ' + r.actor : ''}`)));
    content.append(section('Confirmed Facts', data.facts.map(f => `${f.title}${f.room ? ' - ' + f.room : ''}\n${f.text}`)));
    content.append(section('Rumors', data.rumors.map(r => `${r.source}: ${r.text}\n${r.status}`)));
    content.append(section('Faction Standing', data.factions.factions.map(f => `${f.name}: ${f.standing} (${f.score > 0 ? '+' : ''}${f.score})`)));
    content.append(section('Remembered Decisions', data.factions.decisions.map(d => d.summary)));
    const recruitment=c=>c.reward?.type==='recruitment';
    const entry=c=>`${c.status}: ${c.description}${c.progress?'\n'+c.progress:''}${c.recruited?'\nJoined the party.':''}${constraintRows(data.constraints,'job',c.id).map(t=>'\n'+t).join('')}`;
    content.append(section('Recruitment Invitations', data.contracts.filter(recruitment).map(entry)));
    content.append(section('Local Contracts', data.contracts.filter(c=>!recruitment(c)).map(entry)));
    // Below every quest, side-quest and job section: district pressure never leads the journal.
    if (data.pressure) content.append(pressureSection(data.pressure));
    content.append(section('Completed Obligations', data.history.map(h => `${h.title}: ${h.description}${h.outcome?'\n'+h.outcome:''}`)));
  }
  function position(popup) {
    if(!Number.isFinite(root.innerWidth)||!Number.isFinite(root.innerHeight))return;
    const zoom=popup.offsetWidth?popup.getBoundingClientRect().width/popup.offsetWidth:1;
    popup.style.width=Math.max(120,Math.min(620,root.innerWidth/zoom-24))+'px';
    popup.style.maxHeight=Math.max(80,root.innerHeight/zoom-24)+'px';
    popup.style.left=root.innerWidth/zoom/2+'px';popup.style.top=root.innerHeight/zoom/2+'px';
  }
  async function toggle(force) {
    const popup = document.getElementById('journal-popup'); if (!popup) return false;
    const show = typeof force === 'boolean' ? force : popup.hidden;
    popup.hidden = !show; const token = ++serial;
    for (const id of ['dungeon-journal-shortcut', 'open-journal-button']) document.getElementById(id)?.setAttribute('aria-expanded', String(show));
    if (!show) { popup.setAttribute('aria-busy', 'false'); return false; }
    position(popup);
    const runId = root.dungeonRunId, content = document.getElementById('journal-content');
    content.textContent = 'Opening the adventurers\' journal...'; popup.setAttribute('aria-busy', 'true');
    try {
      const response = await fetch('/journal/view', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ runId }) });
      const data = await response.json();
      if (token !== serial || runId !== root.dungeonRunId || popup.hidden) return false;
      if (!response.ok) throw Error(data.error || 'The journal is unavailable.');
      if (data.runId !== runId) throw Error('That journal belongs to another game.');
      if (data.pressure) await loadArt();
      if (token !== serial || popup.hidden) return false;
      render(data); return true;
    } catch (error) { if (token === serial) content.textContent = error.message; return false; }
    finally { if (token === serial) popup.setAttribute('aria-busy', 'false'); }
  }
  root.AdventureJournalUi = { toggle };
  document.addEventListener('DOMContentLoaded', () => {
    document.getElementById('journal-close')?.addEventListener('click', () => toggle(false));
    document.addEventListener('keydown', e => { if (e.key === 'Escape') toggle(false); });
    root.addEventListener?.('resize',()=>{const p=document.getElementById('journal-popup');if(p&&!p.hidden)position(p);});
  });
})(window);

'use strict';
const Q = require('./questProgress');
const Factions = require('./factionMemory');
const ResidentFavors = require('./residentFavors');
const { stageReadableName } = require('./readableActions');
const Scenes = () => require('./questScenes');
function factsFor(task, database, history) {
  return history.flatMap(h => {
    const stage=task.story?.stages?.find(s=>s.id===h.from);if(!stage)return [];
    const document=stage.kind==='read'&&[...(database[stage.roomKey]?.inscriptions||[]),...(database[stage.roomKey]?.readables||[])].find(d=>d.id===stage.readableId);
    return [{title:stage.kind==='read'?'Read: '+stageReadableName(database,stage):stage.id,
      text:stage.kind==='read'?document?.chapters?.[0]?.text||stage.text:h.evidence?.action==='recruit'?stage.actor+' joined for the escort.':
        stage.kind==='encounter'?'Verified encounter resolved: '+stage.targets.join(', '):stage.kind==='escort'?
          h.evidence.source==='engine-escort-arrival-v1'?stage.actor+' arrived alive.':'The escort could not be completed; recover the prison testimony.':
          'Recorded quest conversation with '+(stage.actor||'the covenant writing')+'.',
      room:database[stage.roomKey]?.name,roomKey:stage.roomKey}];
  });
}
function archive(database, task) {
  database['0,0,0'] ||= {};
  const records = database['0,0,0'].adventureJournal ||= [];
  const id = task.id || Q.taskBinding(task);
  const runtime=task.story&&Scenes().runtime(task,database), history=runtime?.history||[];
  if (!records.some(r => r.id === id)) records.push({ id, title: task.story?.title || task.type, description: task.desc,
    status: 'Completed', at: Date.now(), source: 'engine-journal-v1',facts:factsFor(task,database,history),
    rumors:task.story?.rumor?[{text:task.story.rumor.text,source:task.story.rumor.source,status:'Checked against the records'}]:[],
    outcome:task.story?.family==='regional-v1'?(history.some(h=>h.evidence.source==='engine-escort-arrival-v1')?
      'Rescued and escorted alive':'Recovered prison testimony; rescue not completed'):null });
  if (records.length > 64) records.shift();
}
function stageAction(stage,database,spoken=false) {
  return stage?.kind === 'read' ? `Read "${stageReadableName(database,stage)}"` :
    stage?.kind === 'encounter' ? `Defeat or recruit ${(stage.targets || []).join(' and ')}` :
    stage?.kind === 'escort' ? `Escort ${stage.actor} alive` :
    stage?.kind === 'objective' ? stage.text :
    stage?.kind === 'complete' ? 'Resolve the story' :
    spoken && stage?.actor ? `${stage.id==='resolution'?'Choose the conclusion':'Choose how to respond'} with ${stage.actor}` :
    stage?.actor ? `Speak with ${stage.actor}` : stage?.name ? `Read "${stageReadableName(database,stage)}"` : null;
}
function project(state) {
  const database = JSON.parse(state.getRoomNameDatabase() || '{}'), tasks = state.getCurrentTasks?.() || [], index = state.getCurrentTaskIndex?.() || 0;
  const task = tasks[index], root = database['0,0,0'] || {}, record = task?.story && Scenes().runtime(task, database);
  const history = record?.history || [], visited = new Set(history.flatMap(h => [h.from, h.to]));
  const known = history.length > 0;
  const archive=(root.adventureJournal||[]).filter(r=>r.source==='engine-journal-v1').slice(-32);
  const facts=[...archive.flatMap(r=>r.facts||[]),...factsFor(task,database,history)].slice(-64);
  const district = root.livingRegion?.district;
  let pressure = null;
  if (district && district.runId === state.getDungeonRunId() && require('./districtPressure').enabled()) {
    const Agenda = require('./districtAgenda'), bound = Agenda.enabled() && require('./districtPressure').binding(root.livingRegion);
    pressure = bound ? Agenda.project(root.livingRegion, bound) : null;
    if (pressure) facts.push({ title: 'District pressure', id: 'district-pressure:' + pressure.stage, icon: pressure.icon,
      text: `${pressure.community}: ${pressure.issue}. ${pressure.clock.label[0].toUpperCase() + pressure.clock.label.slice(1)} ${pressure.scarcity.remaining} of ${pressure.clock.limit} left (${pressure.stage}). ${pressure.agenda}${pressure.outcome ? ' ' + pressure.outcome : ''}`,
      roomKey: bound.home, room: database[bound.home]?.name });
    const discovered = new Set(Object.values(district.facts));
    for (const fact of root.livingRegion.ledger.facts) if (discovered.has(fact.id)) facts.push({ title: 'District shift',
      id: fact.id, text: fact.text, roomKey: fact.roomKey, room: database[fact.roomKey]?.name });
  }
  const rumor = task?.story?.rumor;
  const stage = task?.story?.stages?.find(s => s.id === (record?.stage || 'hook'));
  return { runId: state.getDungeonRunId(), quest: state.getCurrentQuest?.() || 'No main quest yet.', step: index + 1,
    pendingNextStep: index > 0 && index < 3 && !state.getQuestSeeded?.() && tasks[index-1]?.status === 'Completed',
    objective: task ? { title: task.story?.title || task.type, description: task.desc, requirements: Q.describeQuestRequirements(task, database),
      status: task.status || 'Pending', verified: task.progress?.satisfied || 0,
      nextAction: stageAction(stage,database,record?.contactConversation?.stageId===stage?.id), room: stage?.roomKey ? database[stage.roomKey]?.name || null : null,
      roomKey: stage?.roomKey || null } : null,
    route: known ? (task.story?.stages || []).filter(s => s.kind !== 'complete').map(s => ({ stage: s.id,
      room: database[s.roomKey]?.name, roomKey: s.roomKey, actor: s.actor || null,
      action: stageAction(s,database,s.id===record.stage&&record?.contactConversation?.stageId===s.id),
      status: s.id === record.stage ? 'Current' : visited.has(s.id) ? 'Visited' : 'Planned' })) : [],
    facts, rumors: [...archive.flatMap(r=>r.rumors||[]),...(known && rumor ? [{ text: rumor.text, source: rumor.source,
      status: history.some(h => h.from === rumor.resolvedBy) ? 'Checked against the records' : 'Unverified; not a completion requirement' }] : [])].slice(-24),
    factions: Factions.project(database), history: archive, ...(pressure ? { pressure } : {}),
    ...(require('./pressureConstraints').enabled() ? { constraints: require('./pressureConstraints').view(database, state.getDungeonRunId()) } : {}),
    contracts: Object.values(database).flatMap(r => Object.values(r?.minorMissions || {}))
      .filter(m => ['accepted', 'completed'].includes(m.status) || m.source===ResidentFavors.SOURCE && ['offered','failed'].includes(m.status)).slice(-32)
      .map(m => ({ id: m.id, title: m.title || m.arc?.title || null, status: m.status, recipient: m.recipient,
        room: database[m.roomKey]?.name || m.roomName || null, roomKey: m.roomKey || null,
        readyToReport: !!m.readyToReport, source: m.source,
        ...(m.source === ResidentFavors.SOURCE
          ? { ...ResidentFavors.taskPresentation(m), reward: m.reward, recruited: !!m.recruitedAt }
          : { description: m.description, request: m.requestDescription || m.description }) })) };
}
module.exports = { archive, project };

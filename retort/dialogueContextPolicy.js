'use strict';
const compact=()=>require('./graveMasterStoryPrompts').isLocalPlay();
function limits(){return compact()?{memoryChars:6000,recordChars:220,recent:3,outcomes:1,found:2,ledgerChars:3600,people:8,locales:4,radius:12,pathNodes:160,pathHops:6}:
  {memoryChars:24000,recordChars:1600,recent:12,outcomes:6,found:8,ledgerChars:16000,people:32,locales:12,radius:48,pathNodes:1024,pathHops:20};}
function background(profile,name=profile?.name){
  const Profiles=require('../assets/characterProfiles');
  if(profile&&name)profile={...profile,history:Profiles.bindHistoryName(profile.history,name)};
  const summary=Profiles.compact(profile);
  if(!summary||require('./graveMasterStoryPrompts').isHolodek1())return summary;
  const topics=Profiles.conversationTopics(profile.conversationTopics);
  if(compact())return {...Object.fromEntries(Object.entries({personality:180,voice:140,history:520,motivation:240})
    .map(([key,limit])=>[key,String(profile[key]||'').replace(/[\r\n]/g,' ').trim().slice(0,limit)])),...(topics.length?{conversationTopics:topics}:{})};
  return {...Object.fromEntries(['personality','voice','history','motivation'].map(key=>[key,String(profile[key]||'')])),...(topics.length?{conversationTopics:topics}:{})};
}
module.exports={compact,limits,background};

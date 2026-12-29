(function(root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.CharacterProfiles = factory();
})(typeof window === 'object' ? window : globalThis, function() {
  'use strict';
  const clean = value => typeof value === 'string' ? value.replace(/[\r\n]/g, ' ').trim() : '';
  const properName = "[\\p{Lu}][\\p{L}'’–-]*(?: (?:[\\p{Lu}][\\p{L}'’–-]*|of|the|[0-9]+)){0,4}";
  const selfIntroduction = new RegExp("(^|[.!?]\\s+|^\\s*[\"“]|,\\s+)((?:[Mm]y name is|I am called|I['’]m called|I go by|I am|I['’]m)\\s+)("+properName+")(?=\\s*(?:[,.;!?]|$|[\"”]))",'gu');
  function bindSelfIntroduction(value,name) {
    if(typeof value!=='string'||!name)return value;
    return value.replace(selfIntroduction,(whole,prefix,lead,claimed)=>{
      if(claimed===name||claimed===name.split(/\s+/)[0]||/^(?:The|A|An|Sorry|Ready|Glad|Fine|Here|There)\b/.test(claimed))return whole;
      return prefix+lead+name;
    });
  }
  function bindPlayerAddress(value,name) {
    if(typeof value!=='string'||!name)return value;
    const escape=s=>s.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
    const names=[...new Set([name,name.split(/\s+/)[0]])].sort((a,b)=>b.length-a.length).map(escape).join('|');
    // In speech explicitly addressed to the PC, an AI occasionally mistakes
    // the unquoted routing name for the player's name. Remove that vocative;
    // do not presume that a stranger knows the PC's name.
    const leading=new RegExp('^(\\s*["“]?\\s*)(?:'+names+')\\s*,\\s*','iu');
    const trailing=new RegExp(',\\s*(?:'+names+')(?=\\s*[,.;!?"”]|$)','giu');
    return value.replace(leading,'$1').replace(trailing,'');
  }
  const conversationKinds=['opinion','relationship','ambition','pride','regret','pleasure','choice','humor','loyalty','personal memory','other personal matter'];
  function conversationTopics(rows){
    const accepted=[],seen=new Set();
    for(const row of Array.isArray(rows)?rows:[]){
      if(accepted.length>=4)break;
      const subject=clean(row?.subject),key=subject.toLowerCase();
      if(!conversationKinds.includes(row?.topic)||!subject||seen.has(key)||/\[\[|\]\]/.test(subject))continue;
      const detail=clean(row.detail||row.words);
      seen.add(key);accepted.push({topic:row.topic,subject:subject.slice(0,180),...(detail?{detail:detail.slice(0,240)}:{})});
    }
    return accepted;
  }
  // Only identify sensory reports used as spontaneous conversation. A personal
  // memory, relationship or preference may legitimately use sensory detail.
  function atmosphericRemark(value){
    const line=clean(value).toLowerCase();
    const senses=line.match(/\b(?:sounds?|noise|loud(?:er|est)?|quiet|silence|echo(?:es|ing)?|whisper(?:s|ing)?|wind|gale|smell(?:s|ing)?|scent|odo[u]?r|taste(?:s|d)?|hum(?:s|ming)?|hiss(?:es|ing)?|shadows?|ashstorms?|air|sky)\b/g)||[];
    if(!senses.length)return false;
    if(/\b(?:apprentice|mentor|teacher|friend|sister|brother|mother|father|daughter|son|partner|family|child|promise|forgave|betrayal|rival|favorite|favourite|proud|ashamed|embarrass|i (?:miss|prefer|enjoy|love|regret|remember learning|want to learn|used to play))\b/.test(line))return false;
    return senses.length>=2||/\b(?:the (?:sound|noise|silence|wind|air|sky|smell|scent|taste|echo|hum)|i (?:hear|heard|smell|can hear)|sounds? (?:like|different)|(?:too|this|so) loud|listen to)\b/.test(line)||/\b(?:smell|noise|sound|odo[u]?r)(?:['’]s| is)\s/.test(line);
  }
  function dialogueScaffold(value){return /^(?:different thought|encounterid|reply|remark|focus|speaker|line)\s*[:.]?$|^a_[a-z_]+[.!?]?$|^(?:ownLife|differentThought|greeting|reply|remark|speaker|line)\s*:/i.test(clean(value));}
  function needsPersonalTopics(actor){
    const profile=actor?.profile||actor?.background||{};
    if(conversationTopics(profile.conversationTopics||actor?.conversationTopics).length)return false;
    const voice=clean(profile.voice||actor?.voice),name=clean(actor?.name||profile.name);
    const lines=actor?.previous||actor?.dialogue||[];
    return !!name&&(voice.toLowerCase()===name.toLowerCase()||atmosphericRemark(profile.motivation||actor?.motivation)&&lines.some(atmosphericRemark)||lines.filter(atmosphericRemark).length>=2);
  }
  function bindHistoryName(value,name) {
    if(typeof value!=='string'||!name)return value;
    const first=name.split(/\s+/)[0],escape=s=>s.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
    // First-person memories can name all kinds of other people. A third-person
    // autobiography with an inconsistent opening self-name is a distinct case.
    if(new RegExp('(?:^|[^\\p{L}])'+escape(first)+'(?=$|[^\\p{L}])','u').test(value)||/\b(?:I|my|me|mine|myself)\b/i.test(value))return value;
    const direct=new RegExp('^\\s*('+properName+')\\s+(?:was born|grew up|came from|spent (?:his|her|their) (?:life|childhood)|was (?:once )?a(?:n)? )','u');
    const born=new RegExp('^\\s*Born\\b[^.!?]{0,110},\\s*('+properName+")[’']s (?:father|mother|parents?)\\b",'u');
    const match=direct.exec(value)||born.exec(value),claimed=match?.[1];
    if(!claimed||/^(?:The|A|An|Once|In|When|Before|After|During|One|Another|This|That)\b/.test(claimed))return value;
    if(/\b(?:was (?:a|an) (?:friend|mentor|teacher|parent|brother|sister|relative|neighbor|neighbour) (?:of|to)|who taught (?:him|her|them))\b/i.test(value.slice(0,240)))return value;
    return value.replace(new RegExp('(?<![\\p{L}])'+escape(claimed)+'(?![\\p{L}])','gu'),name);
  }
  const canon = {
    mortacia: { personality: 'Commanding, grieving and fiercely protective of the dead; compassion struggles with wounded divine pride.',
      voice: 'Direct judgments, sudden emotional reactions and reluctant admissions of doubt.',
      history: 'Mortacia is the goddess of death. Her throne in Hades was usurped, and she seeks the Sepulchra to reclaim her rule and restore the proper order of death. Her damaged dragon wings reflect her diminished condition. Arithus stands against her return.',
      motivation: 'Reclaim the Sepulchra and her throne without abandoning the souls entrusted to her.' },
    suzerain: { personality: 'Resolute, duty-bound and privately weary; courage is tempered by empathy and dry humor.',
      voice: 'Plain battlefield counsel and concise, occasionally sardonic reassurance.',
      history: 'Suzerain is a Knight of Atinus and the recurring hero of Children of the Grave. He has faced death and returned before. Now dead again, he must gather allies in the underworld to oppose Arithus before his next rebirth.',
      motivation: 'Protect his companions and fulfill his duty without treating the dead as expendable.' }
  };
  function legacyFallback(profile) {
    return !!profile && /That memory still shapes how this individual treats strangers and obligations\.$/.test(profile.history || '') &&
      /^Resolve the regret associated with .+, while avoiding another betrayal\.$/.test(profile.motivation || '');
  }
  function complete(profile) {
    return !!profile && !legacyFallback(profile) && ['personality', 'voice', 'history', 'motivation'].every(field =>
      typeof profile[field] === 'string' && !!profile[field].trim());
  }
  function create(actor = {}, seed = '', supplied = actor.originProfile || actor.profile || {}) {
    const name = clean(actor.name || actor.Name, 100), fixed = Object.hasOwn(canon, name.toLowerCase()) ? canon[name.toLowerCase()] : null;
    if (fixed) return { version: 1, name, canonical: true, ...fixed };
    const provisional = legacyFallback(supplied) || legacyFallback(actor);
    const field = (key, max) => provisional ? '' : clean(supplied[key] || actor[key], max);
    const profile = { version: 1, name, canonical: false,
      personality: field('personality', 220), voice: field('voice', 140), history: bindHistoryName(field('history', Infinity),name), motivation: field('motivation', Infinity) };
    const topics=conversationTopics(supplied.conversationTopics||actor.conversationTopics);
    if(topics.length)profile.conversationTopics=topics;
    const raceDescription = clean(supplied.raceDescription || actor.raceDescription);
    if (raceDescription) profile.raceDescription = raceDescription;
    profile.source = complete(profile) ? supplied.source || 'provided' : 'pending';
    return profile;
  }
  function compact(profile) {
    // Retrieval/context excerpts are bounded; the stored authored profile is not.
    return profile && !legacyFallback(profile) ? { personality: clean(profile.personality).slice(0, 140), voice: clean(profile.voice).slice(0, 80),
      history: clean(profile.history).slice(0, 300), motivation: clean(profile.motivation).slice(0, 120),
      ...(profile.conversationTopics?.length?{conversationTopics:conversationTopics(profile.conversationTopics)}:{}) } : undefined;
  }
  return { create, compact, complete, legacyFallback, bindSelfIntroduction, bindHistoryName, bindPlayerAddress, conversationKinds, conversationTopics, atmosphericRemark, dialogueScaffold, needsPersonalTopics };
});

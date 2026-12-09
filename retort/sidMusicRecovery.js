'use strict';

const Theory = require('./sidMusicTheory');
const Grammar = require('./sidMusicGrammar');
const Episodes = require('./sidMusicEpisodes');

const CELLS = [
  {motifRhythm:[8,4,4,8,4], motifContour:[0,2,4,3,1]},
  {motifRhythm:[4,8,8,4,4], motifContour:[0,-1,2,4,2]},
  {motifRhythm:[8,16,16,8,8,4,4], motifContour:[0,2,1,3,5,4,2]},
  {motifRhythm:[8,8,4,8,8,4], motifContour:[0,3,4,2,1,0]},
  {motifRhythm:[4,8,8,8,8,4], motifContour:[0,1,3,5,4,2]}
];

function directionFor(description, seed) {
  const {p} = Theory.normalizePlan({compositionVersion:3,leitmotif:'none'},description,seed);
  const dark = ['dread','underworld','throne','melancholy'].includes(p.mood);
  const lively = ['battle','heroic','tavern','adventure'].includes(p.mood);
  return {style:dark?'modal_procession':lively?'driving_ostinato':'chamber_counterpoint',
    contrastStyle:dark?'sparse_lament':lively?'shadow_groove':'crystal_arpeggio',
    mood:p.mood,bpm:p.bpm,phraseForm:dark?'processional':'period',bassStyle:p.bassStyle,arpStyle:p.arpStyle,
    texture:dark?'drone':'counterpoint',percussion:'none',arrangementArc:dark?'gradual_reveal':'ebb_and_flow'};
}

function plan({description, context, seed, direction, offered, roles, suiteForm, palette}) {
  const pick = (list,salt) => list[Theory.hash32(seed+'|'+salt)%list.length];
  const shifted = (list,start,count) => Array.from({length:count},(_,i)=>list[(start+i)%list.length]);
  const heading = {
    title:typeof context.roomName==='string'&&context.roomName.trim()?context.roomName.trim():'Room Theme',
    rationale:'A seeded room arrangement using the SID harmonic catalog.',
    ...Object.fromEntries(Object.entries(palette).map(([field,choices])=>[field,pick(choices,field)])),
    bpm:direction.bpm,suiteForm
  };

  function movement(style, mood, part, authored) {
    const planDirection=authored?direction:directionFor(description,seed+'|'+part);
    const {p} = Theory.normalizePlan({compositionVersion:3,style,mood,leitmotif:'none'},description,seed+'|'+part);
    const pool=Object.entries(offered).filter(([,path])=>path.modes.includes(p.scale));
    const ordered=shifted(pool,Theory.hash32(seed+'|'+part)%pool.length,pool.length);
    const paths=new Map();
    for(const [name,path] of ordered)for(const side of ['A','B'])paths.set(path[side].join(','),name+'/'+side);
    const routes=[...paths.values()];
    const count=authored?Episodes.PATHS_PER_EPISODE:Episodes.SIDE_PATHS_PER_EPISODE;
    const home=Theory.hash32(seed+'|'+part+'|motif')%CELLS.length;
    const episodes=Episodes.ROLES.map((role,i)=>({
      role,scale:p.scale,keyShift:[0,3,-2,0][i],weight:[2,3,3,1][i],
      groove:['held_rush','offbeat','motor','straight'][i],
      bassStyle:[planDirection.bassStyle,'walking','gallop','sustained'][i],
      texture:[planDirection.texture,'counterpoint','arpeggios','sparse'][i],
      paths:shifted(routes,i*2,count),...CELLS[(home+i+1)%CELLS.length]
    }));
    return {style,mood,scale:p.scale,key:p.key,progression:ordered[0][0],contrastProgression:ordered[1][0],
      bassStyle:planDirection.bassStyle,arpStyle:planDirection.arpStyle,phraseForm:planDirection.phraseForm,
      texture:planDirection.texture,percussion:planDirection.percussion,arrangementArc:planDirection.arrangementArc,
      register:'middle',sequenceStep:1,frameArp:true,picardy:false,leitmotif:'none',
      ...CELLS[home],answerRhythm:CELLS[1].motifRhythm,contrastRhythm:CELLS[3].motifRhythm,
      contrastContour:CELLS[3].motifContour,answerTransform:'tail_answer',contrastTransform:'invert',
      developmentPath:['transpose_up','fragment_sequence','invert'],performance:Grammar.DEFAULT,episodes};
  }

  return {...heading,...movement(direction.style,direction.mood,'room',true),
    expression:{pace:'breathing',color:'clear_pulse',articulation:'mixed',tuning:'centered'},
    ambience:[{tag:'wind',level:.12}],
    themes:roles.map((role,i)=>({
      ...movement(role==='danger'?'dark_metal':'chamber_counterpoint',role==='danger'?'battle':'melancholy',role,false),
      role,keyShift:i===0?3:-2
    }))};
}

module.exports = { directionFor, plan };

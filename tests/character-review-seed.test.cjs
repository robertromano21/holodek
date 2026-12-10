'use strict';
const test=require('node:test'), assert=require('node:assert/strict');
const Sprites=require('../assets/renderCharacterSprite');

test('review draws a repeatable catalog prop for fractional rerolls and imported negative seeds',()=>{
  const spec={parts:{weapon:'scythe_long'}};
  for (const seed of [.002,.007,-.007,42]) {
    const character={Name:'Rin',Class:'Warden',_rerollSeed:seed};
    const canvas=Sprites.createCharacterSpriteCanvas(character,spec);
    const pixels=canvas.getContext('2d').getImageData(0,0,canvas.width,canvas.height).data;
    assert.ok(pixels.some((value,i)=>i%4===3 && value>0));
    assert.deepEqual(canvas.toBuffer(),Sprites.createCharacterSpriteCanvas(character,spec).toBuffer());
  }
});

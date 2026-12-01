import test from 'node:test';import assert from 'node:assert/strict';
import {displayMapPixels} from './simulation-map.ts';
test('encoded red roads are neutral terrain; divider and map markers remain distinct from live lights',()=>{
  const pixels=new Uint8ClampedArray([255,0,0,255,255,0,255,255,255,255,0,255,0,255,0,255,0,0,255,255,255,0,0,0]);
  displayMapPixels(pixels);assert.deepEqual([...pixels.slice(0,4)],[221,229,219,255]);assert.notDeepEqual([...pixels.slice(4,8)],[...pixels.slice(0,4)]);assert.notDeepEqual([...pixels.slice(8,12)],[...pixels.slice(12,16)]);assert.deepEqual([...pixels.slice(20,24)],[21,46,40,255]);
});

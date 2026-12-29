import test from 'node:test';import assert from 'node:assert/strict';
import {displayMapPixels, prepareConfigurationMap} from './simulation-map.ts';
test('encoded red roads are neutral terrain; divider and map markers remain distinct from live lights',()=>{
  const pixels=new Uint8ClampedArray([255,0,0,255,255,0,255,255,255,255,0,255,0,255,0,255,0,0,255,255,255,0,0,0]);
  displayMapPixels(pixels);assert.deepEqual([...pixels.slice(0,4)],[221,229,219,255]);assert.notDeepEqual([...pixels.slice(4,8)],[...pixels.slice(0,4)]);assert.notDeepEqual([...pixels.slice(8,12)],[...pixels.slice(12,16)]);assert.deepEqual([...pixels.slice(20,24)],[21,46,40,255]);
});

test('a .traffic map keeps the Native palette for PNG export and reuses the canvas for display', async t => {
  const encoded = new Uint8ClampedArray([255, 0, 0, 255, 0, 0, 0, 255]);
  let rendered = new Uint8ClampedArray();
  const canvas = {
    width: 0, height: 0,
    getContext: () => ({
      createImageData: (width: number, height: number) => ({ data: new Uint8ClampedArray(width * height * 4) }),
      putImageData: (image: ImageData) => { rendered = image.data.slice(); },
    }),
    // Capture the pixels handed to the encoder, before display colors are applied.
    toBlob: (done: BlobCallback, type: string) => done(new Blob([rendered], { type })),
  };
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'document');
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, 'document', previous);
    else Reflect.deleteProperty(globalThis, 'document');
  });
  Object.defineProperty(globalThis, 'document', { configurable: true, value: {
    createElement(name: string) { assert.equal(name, 'canvas'); return canvas; },
  } });
  const { png, display } = await prepareConfigurationMap({ width: 2, height: 1, pixels: encoded });
  assert.equal(display, canvas);
  assert.equal(png.type, 'image/png');
  assert.deepEqual(new Uint8ClampedArray(await png.arrayBuffer()), encoded);
  assert.deepEqual([...rendered], [221, 229, 219, 255, 21, 46, 40, 255]);
});

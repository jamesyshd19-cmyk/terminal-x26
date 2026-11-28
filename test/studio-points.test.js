import test from 'node:test';
import assert from 'node:assert/strict';
import {createDefaultSession, legacySnapshot} from '../server/index.js';
import {voiceSlide} from '../studio/voice.mjs';

test('spoken points, marks and undo reach the same Studio slide alongside its lesson and photos', async () => {
  const session=createDefaultSession({findPhoto:null});
  const act=(tool,args={})=>session.dispatch({tool,args,via:'voice'});
  const render=()=>{
    const snapshot=legacySnapshot(session.snapshot());
    const rendered=voiceSlide(snapshot);
    return {slideId:snapshot.slide.slideId, elements:rendered.elements};
  };
  await act('show_slide',{topic:'GPUs',headline:'AMD vs NVIDIA',body:'Both design GPUs.',example:'Games use graphics processors.'});
  const id=render().slideId;
  for(const text of ['GPUs draw frames','Memory stores textures','Drivers schedule work','Displays show frames']) await act('add_point',{text});
  await act('format_text',{phrase:'stores textures',mark:'bold'});
  const {elements,slideId}=render();
  assert.equal(slideId,id);
  const points=elements.filter(e=>e.id.startsWith('voice-point-'));
  assert.deepEqual(points.map(e=>e.text),['GPUs draw frames','Memory stores textures','Drivers schedule work','Displays show frames']);
  const span=points[1].marks[0];
  assert.equal(points[1].text.slice(span.start,span.end),'stores textures');
  assert.equal(span.mark,'bold');
  const s=legacySnapshot(session.snapshot());
  s.slide.images=[{position:'left',url:'data:image/png;base64,AA==',alt:'Photo'}];
  const withPhoto=voiceSlide(s);
  assert.equal(withPhoto.elements.filter(e=>e.id.startsWith('voice-point-')).length,4);
  assert.ok(withPhoto.elements.some(e=>e.text==='Both design GPUs.'));
  assert.ok(withPhoto.elements.some(e=>e.text==='Games use graphics processors.'));
  assert.ok(withPhoto.elements.find(e=>e.type==='image').h>0);
  await act('undo');await act('undo');
  assert.deepEqual(render().elements.filter(e=>e.id.startsWith('voice-point-')).map(e=>e.text),points.slice(0,3).map(e=>e.text));
});

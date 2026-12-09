const {test}=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync,existsSync}=require('node:fs');
const path=require('node:path');
const {SimulationRuntime,settings,asset}=require('../runtime/runtime.cjs');
const fixture=path.resolve(__dirname,'../../../submodule/Traffic_Simulation/tests/fixtures/directional-signals');
function file(name){return {name,data:readFileSync(path.join(fixture,name)).toString('base64')};}
const input=()=>({map:file('custom-map.png'),nodes:file('custom.nodes'),signals:file('custom-map.png.signals'),settings:{duration:20,maxVehicles:20,minRate:1,maxRate:1,maxRed:10,tr:2,yellow:1,minGreen:1,cameraRange:80}});

test('updated four-lane map loads eight physical signals and version-9 camera settings',async()=>{
  const runtime=new SimulationRuntime();try{
    const directory=path.resolve(fixture,'../../../Map');
    const load=name=>({name,data:readFileSync(path.join(directory,name)).toString('base64')});
    const run=await runtime.call('owner','create',{map:load('4_Lanes.png'),nodes:load('4_Lanes.nodes'),signals:load('4_Lanes.png.signals'),settings:{duration:10,maxVehicles:20}});
    assert.equal(run.state.signals.length,8);assert.ok(run.state.group_count>=2);
    const next=await runtime.call('owner','advance',{id:run.id,seconds:1});assert.ok(Math.abs(next.state.time-1)<1e-6);
  }finally{await runtime.close();}
});
test('validates files, timing, rates and group overrides before launching a process',()=>{
  assert.throws(()=>asset({name:'x.nodes',data:Buffer.from('not nodes').toString('base64')},'nodes',1000));
  assert.throws(()=>settings({seed:1.5}));assert.throws(()=>settings({minRate:2,maxRate:1}));assert.throws(()=>settings({groups:'0,--file'}));
  assert.throws(()=>asset({name:'policy.zip',data:'YWJj'},'policy',1000));
  assert.equal(settings({tr:20}).tr,20);
  assert.equal(settings({groups:'0,2,63',maxRed:0}).maxRed,0);
  assert.throws(()=>settings({groups:'64'}));
});

for(const layout of ['grouped','cameras'])for(const extension of ['pt','onnx'])test(`current notebook ${layout} ${extension}: embedded contract, three groups, late selection`,{skip:!existsSync(path.resolve(__dirname,`../.runtime/${layout}/traffic_policy.${extension}`))},async()=>{
  const runtime=new SimulationRuntime();
  try{
    const body=input();body.settings.groups='0,1,2';
    body.policy={name:`traffic_policy.${extension}`,data:readFileSync(path.resolve(__dirname,`../.runtime/${layout}/traffic_policy.${extension}`)).toString('base64')};
    let run=await runtime.call('owner','create',body);
    assert.equal(run.state.group_count,3);assert.equal(run.state.observation.length,42);
    assert.equal(run.state.policyObservation.length,layout==='cameras'?21:18);
    assert.equal(run.settings.tr,1);assert.equal(run.settings.tg,.5);assert.equal(run.settings.maxRed,0);
    assert.equal(run.settings.removeStoppedOpenJunctions,true);
    assert.equal(run.policyContract.config.controller_mode,'late_green_v1');
    const policy=runtime.sessions.get(run.id).policy,original=policy.call.bind(policy);let selections=0;
    policy.call=(message,...args)=>{const state=runtime.sessions.get(run.id).state;if(state.selectingGreen){selections++;assert.equal(state.action_mask.at(-1),0);assert.ok(state.signals.every(s=>s[5]===0));}return original(message,...args);};
    for(let i=0;i<20;i++){
      run=await runtime.call('owner','advance',{id:run.id,seconds:1});
      assert.ok(Math.abs(run.state.time-(i+1))<1e-6);
      assert.ok(new Set(run.state.signals.filter(s=>s[5]===2).map(s=>s[6])).size<=1);
    }
    assert.ok(selections>0,'Real clearance must trigger a separate masked green-selection inference');
    const reset=await runtime.call('owner','reset',{id:run.id});assert.equal(reset.state.time,0);
  }finally{await runtime.close();}
});

test('camera policies reject changed physical signal bindings',{skip:!existsSync(path.resolve(__dirname,'../.runtime/cameras/traffic_policy.pt'))},async()=>{
  const runtime=new SimulationRuntime();try{
    const body=input();body.settings.groups='0,2,1';body.policy={name:'traffic_policy.pt',data:readFileSync(path.resolve(__dirname,'../.runtime/cameras/traffic_policy.pt')).toString('base64')};
    await assert.rejects(runtime.call('owner','create',body),/camera/i);assert.equal(runtime.sessions.size,0);
  }finally{await runtime.close();}
});
test('real submodule engine: map/nodes/signals, vehicle motion, ownership, reset replay and cleanup',async()=>{
  const runtime=new SimulationRuntime();let run;
  try{
    assert.equal(runtime.health().available,true,'Build Simulation first');run=await runtime.call('owner','create',input());
    assert.equal(run.state.time,0);assert.equal(run.state.observation.length,28);assert.ok(run.state.signals.length>=2);assert.ok(run.state.nodes.length>0);
    const initial=run.state;
    await assert.rejects(runtime.call('another-user','advance',{id:run.id,seconds:1}),{status:404});
    const first=await runtime.call('owner','advance',{id:run.id,seconds:5});assert.ok(Math.abs(first.state.time-5)<1e-6);assert.ok(first.state.requested>0);assert.ok(first.state.vehicles.length>0);
    await runtime.call('owner','reset',{id:run.id});const replay=await runtime.call('owner','advance',{id:run.id,seconds:5});assert.deepEqual(replay.state,first.state);
    const exported=await runtime.call('owner','export',{id:run.id});assert.equal(exported.files.map,'custom-map.png');assert.ok(exported.history.length>0);
    const directory=runtime.sessions.get(run.id).directory;await runtime.call('owner','release',{id:run.id});assert.equal(existsSync(directory),false);assert.equal(runtime.sessions.size,0);
  }finally{await runtime.close();}
});
for(const name of ['policy.pt','policy.onnx','notebook.pt','notebook.onnx'])test('notebook export '+name+' uses actual 28-feature policy and signal guards',{skip:!existsSync(path.resolve(__dirname,'../.runtime/'+name))},async()=>{
  const runtime=new SimulationRuntime();
  try{
    const body=input();body.policy={name,data:readFileSync(path.resolve(__dirname,'../.runtime/'+name)).toString('base64')};
    const run=await runtime.call('owner','create',body);assert.match(run.policy,/DuelingDQN|DQN/);
    for(let i=0;i<3;i++){const next=await runtime.call('owner','advance',{id:run.id,seconds:5});const green=new Set(next.state.signals.filter(s=>s[5]===2).map(s=>s[6]));assert.ok(green.size<=1,'Opposing groups cannot be green together');}
  }finally{await runtime.close();}
});
test('raw training checkpoints are rejected with export instructions',{skip:!existsSync(path.resolve(__dirname,'../.runtime/policy.pth'))},async()=>{const runtime=new SimulationRuntime();try{const body=input();body.policy={name:'raw.pth',data:readFileSync(path.resolve(__dirname,'../.runtime/policy.pth')).toString('base64')};await assert.rejects(runtime.call('owner','create',body),/raw state_dict|original architecture/i);assert.equal(runtime.sessions.size,0);}finally{await runtime.close();}});
test('saved-signal mode accepts more physical lights than the two-group policy contract',async()=>{
  const runtime=new SimulationRuntime();try{const body=input();const lines=Buffer.from(body.signals.data,'base64').toString().trim().split(/\r?\n/);const original=lines.slice(1),count=original.length*2;lines[0]=lines[0].replace(/\d+\s*$/,String(count));body.signals.data=Buffer.from([...lines,...original.map(line=>line.replace(/^\d+/,id=>String(+id+100)))].join('\n')+'\n').toString('base64');const run=await runtime.call('owner','create',body);assert.equal(run.state.signals.length,count);assert.ok(count>4);assert.equal(run.controller,'saved signal timings');await runtime.call('owner','advance',{id:run.id,seconds:1});}finally{await runtime.close();}
});
test('render polling does not increase the configured policy decision frequency',{skip:!existsSync(path.resolve(__dirname,'../.runtime/notebook.pt'))},async()=>{
  const runtime=new SimulationRuntime();try{const body=input();body.policy={name:'traffic_policy.pt',data:readFileSync(path.resolve(__dirname,'../.runtime/notebook.pt')).toString('base64')};const run=await runtime.call('owner','create',body),policy=runtime.sessions.get(run.id).policy,original=policy.call.bind(policy);let decisions=0;policy.call=(...args)=>{decisions++;return original(...args);};await runtime.call('owner','advance',{id:run.id,seconds:.5});await runtime.call('owner','advance',{id:run.id,seconds:.5});await runtime.call('owner','advance',{id:run.id,seconds:4});assert.equal(decisions,1);await runtime.call('owner','advance',{id:run.id,seconds:.5});assert.equal(decisions,2);}finally{await runtime.close();}
});

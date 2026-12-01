const {test}=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync,existsSync}=require('node:fs');
const path=require('node:path');
const {SimulationRuntime,settings,asset}=require('../runtime/runtime.cjs');
const fixture=path.resolve(__dirname,'../../../submodule/Traffic_Simulation/tests/fixtures/directional-signals');
function file(name){return {name,data:readFileSync(path.join(fixture,name)).toString('base64')};}
const input=()=>({map:file('custom-map.png'),nodes:file('custom.nodes'),signals:file('custom-map.png.signals'),settings:{duration:20,maxVehicles:20,minRate:1,maxRate:1,maxRed:10,tr:2,yellow:1,minGreen:1,cameraRange:80}});
test('validates files, timing, rates and group overrides before launching a process',()=>{
  assert.throws(()=>asset({name:'x.nodes',data:Buffer.from('not nodes').toString('base64')},'nodes',1000));
  assert.throws(()=>settings({seed:1.5}));assert.throws(()=>settings({minRate:2,maxRate:1}));assert.throws(()=>settings({groups:'0,--file'}));
  assert.throws(()=>asset({name:'policy.zip',data:'YWJj'},'policy',1000));
  assert.equal(settings({tr:20}).tr,20);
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

const {test}=require('node:test');const assert=require('node:assert/strict');
const {companion}=require('../runtime/companion.cjs');
test('loopback companion requires its pairing code and exact allowed browser origin',async()=>{
  const {server,runtime}=companion({token:'test-pairing-code',origins:['http://localhost:5173']});server.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));const url='http://127.0.0.1:'+server.address().port+'/simulation/health';
  try{
    assert.equal((await fetch(url,{method:'POST'})).status,401);
    assert.equal((await fetch(url,{method:'POST',headers:{Origin:'http://untrusted.example',Authorization:'Bearer test-pairing-code'}})).status,403);
    const r=await fetch(url,{method:'POST',headers:{Origin:'http://localhost:5173',Authorization:'Bearer test-pairing-code'}});assert.equal(r.status,200);assert.equal(r.headers.get('Access-Control-Allow-Origin'),'http://localhost:5173');assert.equal((await r.json()).engine,'Traffic_Simulation Native');
    const malformed=await fetch(url,{method:'POST',headers:{Authorization:'Bearer test-pairing-code'},body:'{'});assert.equal(malformed.status,400);
  }finally{server.closeAllConnections();await new Promise(r=>server.close(r));await runtime.close();}
});

test('companion admits one upload at a time and keeps control requests small and available',async()=>{
  let finish,entered;const gate=new Promise(r=>{finish=r;}),started=new Promise(r=>{entered=r;});
  const runtime={close:async()=>{},call:async(_owner,operation)=>{if(operation==='create'){entered();await gate;}return {operation};}};
  const {server}=companion({runtime,token:'code'});server.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));
  const request=(operation,body='{}')=>fetch(`http://127.0.0.1:${server.address().port}/simulation/${operation}`,{method:'POST',headers:{Authorization:'Bearer code'},body});
  try{
    const first=request('create');await started;
    assert.equal((await request('create')).status,429);
    assert.equal((await request('health')).status,200);
    assert.equal((await request('release-client',JSON.stringify({clientId:'x'.repeat(3000)}))).status,413);
    finish();assert.equal((await first).status,200);
    assert.equal((await request('create','{')).status,400);
    assert.equal((await request('create')).status,200);
  }finally{finish();server.closeAllConnections();await new Promise(r=>server.close(r));}
});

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

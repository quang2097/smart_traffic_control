import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {app} from './app.js';
import {pool} from './db.js';
import {digest,newToken} from './security.js';
import {stopSimulationRuntime} from './simulation.js';
test('server simulation imports the real submodule files and isolates authenticated administrators',async()=>{
  const ids:string[]=[];const server=app.listen(0,'127.0.0.1');await new Promise<void>(r=>server.once('listening',r));const address=server.address();assert.ok(address&&typeof address!=='string');
  const call=(operation:string,cookie='',body:unknown={})=>fetch(`http://127.0.0.1:${address.port}/api/simulation/${operation}`,{method:'POST',headers:{Cookie:cookie,'Content-Type':'application/json'},body:JSON.stringify(body)});
  try{
    const cookies:string[]=[];for(const role of ['admin','admin','user']){const id=randomUUID(),token=newToken();ids.push(id);await pool.query("INSERT INTO users(id,email,name,role,password_hash) VALUES($1,$2,'Simulation test',$3,'unused')",[id,id+'@example.com',role]);await pool.query("INSERT INTO sessions(token_hash,user_id,expires_at) VALUES($1,$2,now()+interval '1 hour')",[digest(token),id]);cookies.push('traffic_session='+token);}
    assert.equal((await call('health')).status,401);assert.equal((await call('health',cookies[2])).status,403);
    assert.equal((await(await call('health',cookies[0])).json()).available,true);
    const fixture=new URL('../../../../submodule/Traffic_Simulation/tests/fixtures/directional-signals/',import.meta.url);
    const file=(name:string)=>({name,data:readFileSync(new URL(name,fixture)).toString('base64')});
    const response=await call('create',cookies[0],{map:file('custom-map.png'),nodes:file('custom.nodes'),signals:file('custom-map.png.signals'),settings:{duration:10,minRate:1,maxRate:1}});
    assert.equal(response.status,200,await response.clone().text());const run=await response.json();
    assert.equal((await call('advance',cookies[1],{id:run.id,seconds:1})).status,404);
    const next=await(await call('advance',cookies[0],{id:run.id,seconds:5})).json();assert.ok(next.state.time>4.9);assert.ok(next.state.vehicles.length>0);
    const reset=await(await call('reset',cookies[0],{id:run.id})).json();assert.equal(reset.state.time,0);
    assert.equal((await call('release',cookies[0],{id:run.id})).status,200);
    assert.equal((await call('advance',cookies[0],{id:run.id,seconds:1})).status,404);
    const blocked=await fetch(`http://127.0.0.1:${address.port}/api/simulation/create`,{method:'POST',headers:{Cookie:cookies[0],Origin:'https://untrusted.example','Content-Type':'application/json'},body:'{}'});assert.equal(blocked.status,403);
  }finally{await stopSimulationRuntime();await pool.query('DELETE FROM users WHERE id=ANY($1::uuid[])',[ids]);await new Promise<void>(r=>server.close(()=>r()));await pool.end();}
});

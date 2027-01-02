import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { app } from './app.js';
import { pool } from './db.js';
import { digest, newToken } from './security.js';
import { mirrorPacket } from './simulation-mirror.js';

test('ESP32 provisioning, scoped credentials, immutable queued commands, acknowledgments and reboot recovery', async () => {
  const users: string[] = [], intersectionId=randomUUID();
  const server=app.listen(0,'127.0.0.1');await new Promise<void>(resolve=>server.once('listening',resolve));
  const address=server.address();assert.ok(address&&typeof address!=='string');const base=`http://127.0.0.1:${address.port}/api/embedded`;
  const call=(path:string,cookie='',body?:unknown)=>fetch(base+path,{method:body===undefined?'GET':'POST',headers:{Cookie:cookie,'Content-Type':'application/json'},...(body===undefined?{}:{body:JSON.stringify(body)})});
  try {
    const cookies:Record<string,string>={};
    for(const role of ['admin','user']){const id=randomUUID(),token=newToken();users.push(id);await pool.query("INSERT INTO users(id,email,name,role,password_hash) VALUES($1,$2,'Embedded test',$3,'unused')",[id,`${id}@example.com`,role]);await pool.query("INSERT INTO sessions(token_hash,user_id,expires_at) VALUES($1,$2,now()+interval '1 hour')",[digest(token),id]);cookies[role]=`traffic_session=${token}`;}
    await pool.query("INSERT INTO intersections(id,name,location) VALUES($1,'Wokwi test','Test')",[intersectionId]);
    assert.equal((await call('/devices')).status,401);assert.equal((await call('/devices',cookies.user)).status,403);
    const enroll=await call('/devices',cookies.admin,{intersectionId,name:'ESP32 test'});assert.equal(enroll.status,201);
    const credential=await enroll.json();
    const duplicate=await call('/devices',cookies.admin,{intersectionId,name:'Another ESP32'});
    assert.equal(duplicate.status,409);
    assert.equal((await duplicate.json()).token,undefined);
    const devices=(await (await call('/devices',cookies.admin)).json()).devices;
    assert.deepEqual(devices.filter((d:any)=>d.intersection_id===intersectionId).map((d:any)=>d.id),[credential.deviceId]);
    assert.equal((await pool.query('SELECT token_hash FROM embedded_devices WHERE id=$1',[credential.deviceId])).rows[0].token_hash,digest(credential.token));
    const path=`/devices/${credential.deviceId}/queue`,firstRequest=randomUUID();
    const liveReport = (extra = {}) => fetch(base + '/exchange', {
      method: 'POST', headers: { Authorization: 'Bearer ' + credential.token, 'Content-Type': 'application/json' },
      body: JSON.stringify({ deviceId: credential.deviceId, bootId: 'a'.repeat(32), phase: 'waiting',
        activeId: null, completedId: 0, remainingMs: 0, liveCapable: true, ...extra }),
    });
    const liveFrame = { group_count: 2, time: 10, done: false, observation: Array(28).fill(0) };
    liveFrame.observation[4] = 2;
    const liveIntent = { runId: randomUUID(), source: 'client', groups: [1,0], queueLive: true, playing: true, frame: liveFrame };
    const target = `/devices/${credential.deviceId}`;
    assert.equal((await call(target+'/link',cookies.admin,liveIntent)).status,409, 'require current firmware report');
    assert.equal((await liveReport({livePhases:[2,2]})).status,400);
    assert.equal((await liveReport()).status,200);
    assert.equal((await call(target+'/link',cookies.admin,{...liveIntent,queueLive:false})).status,409);
    const liveLink = await call(target+'/link',cookies.admin,liveIntent);
    assert.equal(liveLink.status,201);
    const liveId = (await liveLink.json()).link.id;
    const output = await (await liveReport()).json();
    assert.equal(output.next,null);
    assert.deepEqual(output.live.snapshot.phases,[0,2,0,0]);
    assert.equal((await call(path,cookies.admin,{redAxis:'north_south',redSeconds:10,requestId:randomUUID()})).status,409);
    assert.equal((await call(target+'/frame',cookies.admin,{linkId:liveId,runId:liveIntent.runId,frame:liveFrame,playing:false})).status,200);
    assert.equal((await (await liveReport({livePhases:[0,2]})).json()).live.snapshot,null);
    assert.equal((await call(target+'/unlink',cookies.admin,{linkId:liveId})).status,200);
    assert.equal((await (await liveReport()).json()).live,undefined);
    const first=await call(path,cookies.admin,{redAxis:'north_south',redSeconds:10,requestId:firstRequest});assert.equal(first.status,201);const a=(await first.json()).command;
    assert.equal((await call(target+'/link',cookies.admin,liveIntent)).status,409, 'manual commands take priority');
    assert.equal((await call(path,cookies.admin,{redAxis:'north_south',redSeconds:10,requestId:firstRequest})).status,200);
    assert.equal((await call(path,cookies.admin,{redAxis:'north_south',redSeconds:180,requestId:firstRequest})).status,409);
    assert.equal((await call(path,cookies.admin,{redAxis:'north_south',redSeconds:20,requestId:randomUUID()})).status,409);
    assert.equal((await call(path,cookies.admin,{redAxis:'east_west',redSeconds:9,requestId:randomUUID()})).status,400);
    const b=(await (await call(path,cookies.admin,{redAxis:'east_west',redSeconds:30,requestId:randomUUID()})).json()).command;
    let report={deviceId:credential.deviceId,bootId:'a'.repeat(32),phase:'waiting',activeId:null as number|null,completedId:0,remainingMs:0};
    const exchange=(token=credential.token, extra={})=>fetch(base+'/exchange',{method:'POST',headers:{Authorization:`Bearer ${token}`,'Content-Type':'application/json'},body:JSON.stringify({...report,...extra})});
    assert.equal((await exchange('0'.repeat(64))).status,401);
    const fallback = {phase:'green',redAxis:'east_west',remainingMs:27000};
    assert.equal((await exchange(credential.token,{fallback,activeId:a.id,phase:'green'})).status,400);
    assert.equal((await exchange(credential.token,{fallback:{...fallback,phase:'yellow'}})).status,400);
    assert.equal((await (await exchange(credential.token,{fallback})).json()).next.id,a.id);
    const localState = (await pool.query('SELECT reported FROM embedded_devices WHERE id=$1',[credential.deviceId])).rows[0].reported;
    assert.deepEqual(localState.fallback, fallback);
    assert.equal(localState.activeId,null);
    assert.equal(localState.completedId,0);
    assert.equal((await pool.query('SELECT status FROM embedded_commands WHERE id=$1',[a.id])).rows[0].status,'offered');
    assert.equal((await (await exchange()).json()).next.id,a.id);
    assert.equal((await (await exchange()).json()).next.id,a.id,'Lost response must resend the same command');
    report={...report,phase:'green',activeId:a.id,remainingMs:9000};
    let response=await exchange();assert.equal(response.status,200);assert.equal((await response.json()).next.id,b.id);
    const c=(await (await call(path,cookies.admin,{redAxis:'north_south',redSeconds:20,requestId:randomUUID()})).json()).command;
    report.remainingMs=4000;const next=(await (await exchange()).json()).next;assert.equal(next.id,b.id);assert.equal(next.redSeconds,30);
    assert.equal((await pool.query('SELECT red_seconds FROM embedded_commands WHERE id=$1',[a.id])).rows[0].red_seconds,10);
    report={...report,activeId:b.id,completedId:a.id,remainingMs:30000};assert.equal((await (await exchange()).json()).next.id,c.id);
    await pool.query("UPDATE embedded_devices SET last_seen=now()-interval '15 seconds' WHERE id=$1",[credential.deviceId]);
    const listed=(await (await call('/devices',cookies.admin)).json()).devices.find((row:any)=>row.id===credential.deviceId);assert.equal(listed.online,false);assert.equal(listed.token,undefined);assert.equal(listed.token_hash,undefined);
    const rotated=await (await call(`/devices/${credential.deviceId}/credential`,cookies.admin,{})).json();assert.equal((await exchange()).status,401);
    report={...report,bootId:'b'.repeat(32),phase:'waiting',activeId:null,completedId:0,remainingMs:0};
    response=await exchange(rotated.token);assert.equal(response.status,200);assert.equal((await response.json()).next,null,'Reboot must not replay an old pending phase');
    assert.equal((await pool.query('SELECT status FROM embedded_commands WHERE id=$1',[b.id])).rows[0].status,'aborted');
    const newPhase=await call(path,cookies.admin,{redAxis:'east_west',redSeconds:25,requestId:randomUUID()});assert.equal(newPhase.status,201);
    const current=(await newPhase.json()).command;
    assert.equal((await(await exchange(rotated.token)).json()).next.id,current.id);
    const tailRequest=randomUUID();
    const tail=(await(await call(path,cookies.admin,{redAxis:'north_south',redSeconds:20,requestId:tailRequest})).json()).command;
    const management=`/devices/${credential.deviceId}`;
    assert.equal((await call(management+'/cancel-queued',cookies.user,{})).status,403);
    assert.equal((await call(management+'/enabled',cookies.admin,{enabled:'false'})).status,400);
    const cancelled=await call(management+'/cancel-queued',cookies.admin,{});
    assert.deepEqual((await cancelled.json()).cancelled,[tail.id]);
    assert.equal((await pool.query('SELECT status FROM embedded_commands WHERE id=$1',[current.id])).rows[0].status,'offered','Buffered commands must not be withdrawn');
    assert.equal((await call(path,cookies.admin,{redAxis:'north_south',redSeconds:20,requestId:tailRequest})).status,409,'Cancelled requests cannot replay');
    report={...report,phase:'green',activeId:current.id,remainingMs:24000};
    assert.equal((await exchange(rotated.token)).status,200);
    const queued=(await(await call(path,cookies.admin,{redAxis:'north_south',redSeconds:30,requestId:randomUUID()})).json()).command;
    assert.equal((await call(management+'/enabled',cookies.admin,{enabled:false})).status,200);
    assert.equal((await exchange(rotated.token)).status,401);
    assert.equal((await call(path,cookies.admin,{redAxis:'east_west',redSeconds:20,requestId:randomUUID()})).status,404);
    const preserved=(await pool.query('SELECT status,red_seconds FROM embedded_commands WHERE id=$1',[current.id])).rows[0];
    assert.equal(preserved.status,'started');assert.equal(preserved.red_seconds,25);
    assert.equal((await pool.query('SELECT status FROM embedded_commands WHERE id=$1',[queued.id])).rows[0].status,'aborted');
    assert.equal((await call(management+'/enabled',cookies.admin,{enabled:true})).status,200);
    assert.equal((await exchange(rotated.token)).status,200,'Re-enabled device resumes reporting its original phase');
    assert.equal((await call(management+'/history',cookies.user)).status,403);
    const history=await(await call(management+'/history',cookies.admin)).json();
    assert.ok(['registered','credential_rotated','queue_cancelled','disabled','enabled'].every(action=>history.events.some((event:any)=>event.action===action)));
    assert.ok(history.events.every((event:any)=>!JSON.stringify(event).includes(rotated.token)));
    const originalQuery=pool.query;let queries=0;
    pool.query=((...args:any[])=>{queries++;return (originalQuery as any).apply(pool,args);}) as typeof pool.query;
    try { assert.equal((await call('/devices',cookies.admin)).status,200); assert.equal(queries,2,'One auth lookup plus one batched device query'); }
    finally {pool.query=originalQuery;}
    assert.equal((await call(path,cookies.user,{redAxis:'north_south',redSeconds:25,requestId:randomUUID()})).status,403);

    const deletion = management + '/delete';
    const confirmation = { deviceId: credential.deviceId };
    const intersection = () => pool.query('SELECT * FROM intersections WHERE id=$1', [intersectionId]);
    const original = (await intersection()).rows;
    assert.equal((await call(deletion, '', confirmation)).status, 401);
    assert.equal((await call(deletion, cookies.user, confirmation)).status, 403);
    assert.equal((await call(deletion, cookies.admin, { deviceId: randomUUID() })).status, 400);
    assert.equal((await exchange(rotated.token)).status, 200);
    const removed = await call(deletion, cookies.admin, confirmation);
    assert.equal(removed.status, 200);
    assert.deepEqual(await removed.json(), { deleted: true, ...confirmation });
    assert.equal((await exchange(rotated.token)).status, 401);
    assert.equal((await call(deletion, cookies.admin, confirmation)).status, 404);
    assert.deepEqual((await intersection()).rows, original);
    assert.equal((await pool.query('SELECT 1 FROM embedded_commands WHERE device_id=$1', [credential.deviceId])).rowCount, 0);
    assert.equal((await pool.query('SELECT 1 FROM embedded_device_events WHERE device_id=$1', [credential.deviceId])).rowCount, 0);

    // Reuse the same intersection and delete a board with an active mirror link.
    const replacement = await call('/devices', cookies.admin, { intersectionId, name: 'Replacement', controllerMode: 'simulation_mirror' });
    assert.equal(replacement.status, 201);
    const mirror = await replacement.json();
    const observation = Array(28).fill(0);
    observation[4] = 2;
    const link = await call(`/devices/${mirror.deviceId}/link`, cookies.admin, {
      source: 'client', groups: [0, 1], runId: randomUUID(), playing: true,
      frame: { group_count: 2, time: 0, done: false, observation },
    });
    assert.equal(link.status, 201);
    const linkId = (await link.json()).link.id;
    const mirrorReport = () => fetch(base + '/mirror/exchange', {
      method: 'POST', headers: { Authorization: 'Bearer ' + mirror.token, 'Content-Type': 'application/json' },
      body: JSON.stringify({ deviceId: mirror.deviceId.toUpperCase(), bootId: 'a'.repeat(32), phases: [0,0,0,0] }),
    });
    assert.equal((await (await mirrorReport()).json()).snapshot.linkId, linkId);
    assert.equal((await call(`/devices/${mirror.deviceId}/delete`, cookies.admin, {deviceId: mirror.deviceId})).status, 200);
    assert.equal((await mirrorReport()).status, 401);
    assert.equal(mirrorPacket(mirror.deviceId, linkId).snapshot, null);
    assert.equal((await pool.query('SELECT 1 FROM embedded_simulation_links WHERE device_id=$1', [mirror.deviceId])).rowCount, 0);
    assert.deepEqual((await intersection()).rows, original);
  } finally {
    await pool.query('DELETE FROM intersections WHERE id=$1',[intersectionId]);await pool.query('DELETE FROM users WHERE id=ANY($1::uuid[])',[users]);
    await new Promise<void>(resolve=>server.close(()=>resolve()));await pool.end();
  }
});

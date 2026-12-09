const {spawn}=require('node:child_process');
const {createInterface}=require('node:readline');
const {existsSync}=require('node:fs');
const fs=require('node:fs/promises');
const path=require('node:path');
const {randomUUID}=require('node:crypto');
const {tmpdir}=require('node:os');
const LIMIT=180*1024*1024;
function fail(message,status=400){throw Object.assign(new Error(message),{status});}
function asset(value,type,max){
  if(!value||typeof value.name!=='string'||!value.name.length||value.name.length>255||typeof value.data!=='string'||!value.data.length||value.data.length>Math.ceil(max/3)*4||!(/^[A-Za-z0-9+/]+={0,2}$/).test(value.data))fail(`Tệp ${type} không hợp lệ hoặc quá lớn.`);
  const data=Buffer.from(value.data,'base64');if(!data.length||data.length>max)fail(`Tệp ${type} quá lớn.`);
  const ext=path.extname(value.name).toLowerCase();
  if(type==='map'){
    if(ext!=='.png'||data.length<24||!data.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])))fail('Bản đồ phải là PNG.');
    const width=data.readUInt32BE(16),height=data.readUInt32BE(20);
    if(!width||!height||width>4096||height>4096)fail('Bản đồ tối đa 4096 × 4096 pixel.');
  }else if(type==='nodes'){
    const match=data.toString('utf8',0,150).match(/^TRAFFIC_NODES\s+\d+\s+(\d+)\s+(\d+)/);
    if(ext!=='.nodes'||!match||+match[1]>20000||+match[2]>50000)fail('Tệp .nodes không hợp lệ hoặc mạng quá lớn.');
  }else if(type==='signals'){
    const match=data.toString('utf8',0,100).match(/^TRAFFIC_SIGNALS\s+\d+\s+(\d+)/);
    if(ext!=='.signals'||!match||+match[1]>1024)fail('Tệp .signals không hợp lệ hoặc quá nhiều tín hiệu.');
  }else if(!['.pt','.pth','.onnx'].includes(ext))fail('Policy phải là TorchScript .pt/.pth hoặc ONNX .onnx.');
  return {data,ext};
}
function settings(input={}){
  const bounds={duration:[10,7200,600],seed:[0,4294967295,42],scale:[.01,100,1],decisionInterval:[.1,60,5],maxVehicles:[1,1000,300],cameraRange:[1,2000,80],shortLimit:[0,2000,20],moderateLimit:[1,2000,60],maxRed:[0,3600,60],tr:[.1,120,20],yellow:[.1,30,3],minGreen:[0,120,5],tg:[0,120,0],minRate:[.001,10,.02],maxRate:[.001,10,1.5],speedFactor:[.1,5,1],roadSpeedLimit:[0,50,0],openJunctionTimeout:[1,3600,3]};
  const result={};for(const [key,[min,max,def]] of Object.entries(bounds)){const v=input[key]??def;if(typeof v!=='number'||!Number.isFinite(v)||v<min||v>max)fail(`Giá trị ${key} phải từ ${min} đến ${max}.`);result[key]=v;}
  if(!Number.isInteger(result.seed)||!Number.isInteger(result.maxVehicles)||result.minRate>result.maxRate||result.shortLimit>=result.moderateLimit||result.moderateLimit>result.cameraRange)fail('Kiểm tra seed, giới hạn xe, tốc độ sinh xe và ngưỡng camera.');
  result.groups=input.groups??'';if(typeof result.groups!=='string'||result.groups.length>4096||(result.groups&&(!/^\d+(,\d+)*$/.test(result.groups)||result.groups.split(',').some(n=>+n>63))))fail('Nhóm đèn dùng 0–63 theo ID tín hiệu.');
  result.groupOrder=input.groupOrder??'free';if(!['free','fixed'].includes(result.groupOrder))fail('Thứ tự nhóm phải là free hoặc fixed.');
  result.removeStoppedOpenJunctions=input.removeStoppedOpenJunctions??false;if(typeof result.removeStoppedOpenJunctions!=='boolean')fail('Cấu hình xóa xe kẹt phải là boolean.');
  return result;
}
class Lines {
  constructor(command,args){
    this.process=spawn(command,args,{windowsHide:true,stdio:['pipe','pipe','pipe']});this.pending=null;this.closed=false;this.error='';
    this.reader=createInterface({input:this.process.stdout});this.reader.on('line',line=>{const p=this.pending;if(p){this.pending=null;clearTimeout(p.timer);p.resolve(line);}else this.first=line;});
    this.process.stderr.on('data',chunk=>{this.error=(this.error+chunk.toString()).slice(-2000);});
    const died=()=>{this.closed=true;if(this.pending){clearTimeout(this.pending.timer);this.pending.reject(new Error('Runtime mô phỏng đã dừng. '+this.error));this.pending=null;}};
    this.process.on('error',died);this.process.on('exit',died);this.process.stdin.on('error',died);
  }
  call(line,timeout=30000){
    if(this.closed)return Promise.reject(new Error('Runtime không hoạt động. '+this.error));
    if(this.pending)return Promise.reject(new Error('Runtime đang xử lý yêu cầu khác.'));
    if(line===null&&this.first!==undefined){const value=this.first;this.first=undefined;return Promise.resolve(value);}
    return new Promise((resolve,reject)=>{const timer=setTimeout(()=>{this.pending=null;this.close();reject(new Error('Runtime quá thời gian xử lý.'));},timeout);this.pending={resolve,reject,timer};if(line!==null)this.process.stdin.write(line+'\n');});
  }
  close(){if(this.pending){clearTimeout(this.pending.timer);this.pending.reject(new Error('Mô phỏng đã đóng.'));this.pending=null;}this.closed=true;this.reader.close();this.process.kill();}
}
class SimulationRuntime {
  constructor(options={}){
    this.directory=options.directory||path.resolve(__dirname,'../dist');
    const root=path.resolve(__dirname,'../..');
    const pythonName=process.platform==='win32'?'Scripts/python.exe':'bin/python';
    this.python=options.python||process.env.TRAFFIC_SIM_PYTHON||['Simulation/.venv','Web/backend/inference/.venv','Train/.venv'].map(directory=>path.join(root,directory,pythonName)).find(existsSync)|| (process.platform==='win32'?'python':'python3');
    this.sessions=new Map();this.creating=new Map();this.pendingCreates=new Set();this.closing=false;this.limit=options.limit||4;
    this.sweeper=setInterval(()=>{for(const [id,s] of this.sessions)if(Date.now()-s.touched>10*60*1000&&!s.busy)void this.release(id);},60000);this.sweeper.unref();
  }
  health(){return {available:existsSync(path.join(this.directory,process.platform==='win32'?'traffic_simulation.exe':'traffic_simulation')),engine:'Traffic_Simulation Native',observation:'versioned traffic policy contracts / 2–64 groups',formats:['PNG','.nodes','.signals','TorchScript .pt/.pth','ONNX .onnx'],sessions:this.sessions.size};}
  async call(owner,operation,body={}){
    if(operation==='health')return this.health();
    if(operation==='create'){
      if(this.closing)fail('Runtime đang đóng.',503);
      const pending=[...this.creating.values()].reduce((sum,n)=>sum+n,0);
      if(this.sessions.size+pending>=this.limit||[...this.sessions.values()].filter(s=>s.owner===owner).length+(this.creating.get(owner)||0)>=2)fail('Đã đạt giới hạn mô phỏng. Đóng một phiên rồi thử lại.',429);
      this.creating.set(owner,(this.creating.get(owner)||0)+1);
      const task=this.create(owner,body);this.pendingCreates.add(task);
      try{return await task;}finally{this.pendingCreates.delete(task);const remaining=this.creating.get(owner)-1;if(remaining)this.creating.set(owner,remaining);else this.creating.delete(owner);}
    }
    const s=this.sessions.get(body.id);if(!s||s.owner!==owner)fail('Phiên mô phỏng không tồn tại hoặc đã hết hạn.',404);
    if(operation==='release'){await this.release(body.id);return {released:true};}
    if(s.busy)fail('Mô phỏng đang xử lý. Vui lòng đợi.',409);
    s.busy=true;s.touched=Date.now();
    try{
      if(operation==='reset'){s.state=await this.engine(s,`RESET ${s.settings.seed} ${s.policy?1:0}`);s.nextDecision=0;s.action=s.state.group_count;s.submitAction=false;s.history=[];this.validatePolicyState(s);return this.result(s);}
      if(operation==='export')return {settings:s.settings,files:s.files,engine:'Traffic_Simulation Native',controller:s.policy?s.contract.schema+' policy':'saved signal timings',policyContract:s.contract??null,history:s.history,state:s.state};
      if(operation!=='advance')fail('Lệnh mô phỏng không hợp lệ.');
      if(typeof body.seconds!=='number'||!Number.isFinite(body.seconds)||body.seconds<=0||body.seconds>5)fail('Mỗi yêu cầu chỉ tiến tối đa 5 giây mô phỏng.');
      const target=Math.min(s.state.time+body.seconds,s.settings.duration);
      while(!s.state.done&&s.state.time<target-1e-8){
        const grouped=Boolean(s.contract?.grouped);
        if(s.policy&&(grouped?s.state.decisionReady&&(s.state.selectingGreen||s.state.time>=s.nextDecision-1e-8):s.state.time>=s.nextDecision-1e-8)){
          const reply=JSON.parse(await s.policy.call(JSON.stringify({observation:s.state.policyObservation,mask:grouped?s.state.action_mask:[1,1]}),30000));
          if(reply.error)throw new Error(reply.error);
          const requests=reply.requests;
          if(!Array.isArray(requests)||requests.length!==s.contract.groups||requests.some(v=>v!==0&&v!==1))throw new Error('Policy trả về nhóm không hợp lệ.');
          const requested=requests.map((v,i)=>v?i:-1).filter(g=>g>=0);
          const red=requested.filter(g=>s.state.observation[g*14+4]!==2);
          s.action=(red.length?red:requested).sort((a,b)=>s.state.observation[b*14+6]-s.state.observation[a*14+6])[0]??s.state.group_count;
          if(grouped&&!s.state.action_mask[s.action])throw new Error('Policy chọn hành động bị khóa bởi bộ điều khiển.');
          s.nextDecision=s.state.time+s.settings.decisionInterval;s.submitAction=true;
        }
        const seconds=Math.min(target-s.state.time,grouped ? .1 : s.policy ?s.nextDecision-s.state.time:5),previousTime=s.state.time;
        s.state=await this.engine(s,`STEP ${s.action} ${seconds} ${s.submitAction?1:0}`);s.submitAction=false;
        if(s.state.time<=previousTime+1e-9&&!s.state.selectingGreen)throw new Error('Runtime không thể tiến thời gian mô phỏng.');
      }
      const sample={time:s.state.time,active:s.state.active,completed:s.state.completed,observation:s.state.observation,action:s.action};
      if(s.history.length&&Math.floor(s.history.at(-1).time)===Math.floor(sample.time))s.history[s.history.length-1]=sample;else s.history.push(sample);
      return this.result(s);
    }catch(error){if(operation==='advance'||operation==='reset')await this.release(s.id);throw error;}
    finally{s.busy=false;}
  }
  async engine(s,message){const text=await s.engine.call(message,60000);const value=JSON.parse(text);if(value.error)throw new Error(value.error);delete value.directory;delete value.runnerInput;return value;}
  result(s){return {id:s.id,settings:s.settings,controller:s.policy?s.contract.schema+' policy':'saved signal timings',policy:s.policyInfo??null,policyContract:s.contract??null,state:s.state};}
  validatePolicyState(s){
    if(!s.contract)return;
    if(s.state.group_count!==s.contract.groups||s.state.policyObservation.length!==s.contract.observationSize)fail('Số nhóm/đặc trưng của bản đồ không khớp policy.');
    if(s.contract.cameraLayout.length&&JSON.stringify(s.contract.cameraLayout.map(c=>[c.signal_id,c.group]))!==JSON.stringify(s.state.cameraLayout))fail('ID/thứ tự/nhóm camera không khớp policy. Chọn đúng bộ .signals hoặc cấu hình nhóm.');
  }
  async create(owner,body){
    if(!this.health().available)fail('Chưa cài runtime. Chạy npm run build trong Simulation.',503);
    if(this.sessions.size>=this.limit||[...this.sessions.values()].filter(s=>s.owner===owner).length>=2)fail('Đã đạt giới hạn mô phỏng. Đóng một phiên rồi thử lại.',429);
    const config=settings(body.settings),map=asset(body.map,'map',12*1024*1024),nodes=asset(body.nodes,'nodes',2*1024*1024),signals=asset(body.signals,'signals',1024*1024);
    const model=body.policy?asset(body.policy,'policy',100*1024*1024):null;
    let sidecar;
    if(body.metadata){if(typeof body.metadata.name!=='string'||body.metadata.name.length>255||!body.metadata.name.toLowerCase().endsWith('.json')||typeof body.metadata.data!=='string'||body.metadata.data.length>100000)fail('Metadata không hợp lệ hoặc quá lớn.');try{sidecar=JSON.parse(Buffer.from(body.metadata.data,'base64').toString('utf8'));}catch{fail('Metadata không phải JSON hợp lệ.');}if(!sidecar||Array.isArray(sidecar)||typeof sidecar!=='object')fail('Metadata phải là JSON object.');}
    const id=randomUUID(),directory=await fs.mkdtemp(path.join(tmpdir(),'smart-traffic-simulation-'));
    const s={id,owner,directory,settings:config,touched:Date.now(),busy:true,history:[],nextDecision:0,action:2,files:Object.fromEntries(['map','nodes','signals','policy','metadata'].filter(k=>body[k]).map(k=>[k,path.basename(body[k].name)]))};this.sessions.set(id,s);
    try{
      if(this.closing)throw new Error('Runtime đang đóng.');
      for(const [name,value] of [['map.png',map],['network.nodes',nodes],['network.signals',signals]])await fs.writeFile(path.join(directory,name),value.data);
      if(model){
        const filename=path.join(directory,'policy'+model.ext);await fs.writeFile(filename,model.data);
        // Old model_meta.json files contain normalization only. New schema-1
        // contracts are authoritative even when users choose that filename.
        if(sidecar&&(sidecar.schema===1||body.metadata.name!=='model_meta.json'))await fs.writeFile(filename+'.json',JSON.stringify(sidecar));
        if(!this.sessions.has(id)||this.closing)throw new Error('Mô phỏng đã đóng.');
        s.policy=new Lines(this.python,[path.join(this.directory,'policy_bridge.py'),filename,'--algorithm',body.algorithm||'Auto']);
        const ready=JSON.parse(await s.policy.call(null,120000));if(ready.error)throw new Error(ready.error);s.contract=ready;s.policyInfo=ready.algorithm+' · '+ready.schema;
        if(ready.grouped){
          const mapping={tg:'tg',min_green:'minGreen',tr:'tr',yellow:'yellow',max_red:'maxRed',decision_interval:'decisionInterval',camera_range:'cameraRange',short_limit:'shortLimit',moderate_limit:'moderateLimit',group_order:'groupOrder'};
          for(const [key,name]of Object.entries(mapping))if(ready.timing[key]!==undefined)config[name]=ready.timing[key];
        }
        config.removeStoppedOpenJunctions=ready.simulation.remove_stopped_open_junctions;config.openJunctionTimeout=ready.simulation.open_junction_timeout_s;
        Object.assign(config,settings(config));
      }
      const args=['--map',path.join(directory,'map.png'),'--nodes',path.join(directory,'network.nodes'),'--signals',path.join(directory,'network.signals'),'--output',path.join(directory,'runs')];
      const keys={duration:'duration',seed:'seed',scale:'meters-per-pixel',decisionInterval:'decision-interval',maxVehicles:'max-vehicles',cameraRange:'camera-range',shortLimit:'short-limit',moderateLimit:'moderate-limit',maxRed:'max-red',tr:'tr',yellow:'yellow',minGreen:'min-green',tg:'tg',minRate:'min-rate',maxRate:'max-rate',groups:'groups',groupOrder:'group-order',speedFactor:'speed-factor',roadSpeedLimit:'road-speed-limit',openJunctionTimeout:'open-junction-timeout-s',removeStoppedOpenJunctions:'remove-stopped-open-junctions'};
      for(const [key,flag]of Object.entries(keys))if(config[key]!==undefined&&config[key]!=='')args.push('--'+flag,String(config[key]));
      const schema=s.contract?.schema||'traffic_v2';
      const nativeSchemas={traffic_v2:'legacy',traffic_v3:'legacy',traffic_practical_v1:'practical-v1',traffic_queue_class_v1:'practical-v1',traffic_queue_class_v2:'practical',traffic_queue_class_v3:'practical',traffic_queue_cameras_v1:'cameras',traffic_queue_cameras_v2:'cameras-v2',traffic_queue_cameras_v3:'cameras-timed',traffic_queue_cameras_v4:'cameras-timed'};
      if(!nativeSchemas[schema])fail('Chưa hỗ trợ hợp đồng policy: '+schema);
      args.push('--app-schema',schema,'--observation-schema',nativeSchemas[schema],'--late-selection',String(Boolean(s.contract?.config.controller_mode==='late_green_v1')),'--max-red-enabled',String(config.maxRed>0),'--reward-profile',s.contract?.config.reward_profile?.reward_version||'legacy');
      if(!this.sessions.has(id)||this.closing)throw new Error('Mô phỏng đã đóng.');
      s.engine=new Lines(path.join(this.directory,process.platform==='win32'?'traffic_simulation.exe':'traffic_simulation'),args);
      s.state=await this.engine(s,`RESET ${config.seed} ${model?1:0}`);
      s.action=s.state.group_count;this.validatePolicyState(s);
      return this.result(s);
    }catch(error){await this.release(id);throw error;}finally{s.busy=false;}
  }
  async release(id){const s=this.sessions.get(id);if(!s)return;this.sessions.delete(id);const exits=[s.engine,s.policy].filter(Boolean).map(p=>{const done=new Promise(resolve=>{if(p.process.exitCode!==null||p.process.signalCode!==null)return resolve();p.process.once('exit',resolve);setTimeout(resolve,3000).unref();});p.close();return done;});await Promise.all(exits);if(path.dirname(s.directory)!==path.resolve(tmpdir())||!path.basename(s.directory).startsWith('smart-traffic-simulation-'))throw new Error('Invalid simulation cleanup directory');await fs.rm(s.directory,{recursive:true,force:true,maxRetries:5,retryDelay:100});}
  async close(){this.closing=true;clearInterval(this.sweeper);await Promise.all([...this.sessions.keys()].map(id=>this.release(id)));await Promise.allSettled([...this.pendingCreates]);await Promise.all([...this.sessions.keys()].map(id=>this.release(id)));}
}
module.exports={SimulationRuntime,settings,asset,LIMIT};

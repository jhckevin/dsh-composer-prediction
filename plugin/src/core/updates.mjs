import {DatabaseSync,backup} from 'node:sqlite';
import {createHash,randomUUID} from 'node:crypto';
import {readFileSync,writeFileSync,renameSync,createReadStream} from 'node:fs';
import {mkdir,lstat,readdir,copyFile,rename,writeFile,chmod} from 'node:fs/promises';
import {join,basename,isAbsolute} from 'node:path';
import pkg from '../../package.json' with {type:'json'};

export const PRODUCT=pkg.name, VERSION=pkg.version;
const stable=/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
const version=v=>typeof v==='string' && v.length<=64 && /^\d+\.\d+\.\d+(?:-[\w.-]+)?(?:\+[\w.-]+)?$/.test(v);
const service=(ctx,key)=>{try{return ctx.get?.(key)}catch{return undefined}};
export function runtime(ctx){
 const p=service(ctx,'profileContext');
 if(version(p?.runtimeVersion))return p.runtimeVersion;
 // Older launchers expose the installation manifest instead of runtimeVersion.
 try{
  if(isAbsolute(p.installAnchor)&&basename(p.installAnchor)==='package.json'){
   const v=JSON.parse(readFileSync(p.installAnchor,'utf8')).version;
   if(version(v))return v;
  }
 }catch{}
 return null;
}
export function assess(ctx){
 const q=service(ctx,'sessionQuery');
 const core=typeof ctx.sessions?.get==='function'&&typeof ctx.agents?.get==='function'&&
  typeof ctx.agents?.turnBoundaryOf==='function'&&typeof ctx.llm?.stream==='function';
 const history=typeof q?.listSessions==='function'&&(typeof q.inspectSession==='function'||
   typeof q.observeSession==='function'&&typeof ctx.sessions?.prepare==='function');
 return {core,history};
}
function newer(a,b){
 const parts=b.split('.').map(Number);
 for(const [i,value] of a.split('.').entries()){
  if(Number(value)!==parts[i])return Number(value)>parts[i];
 }
 return false;
}
export function candidate(list){
 if(list?.status!=='listed'||list.installed!==VERSION||!Array.isArray(list.versions))throw Error('Invalid listing');
 let best=VERSION;
 for(const v of list.versions){
  if(v?.bundle===true&&!v.incompatible&&v.deprecated===undefined&&!v.prerelease&&
     typeof v.version==='string'&&stable.test(v.version)&&v.version.split('.').every(n=>Number.isSafeInteger(Number(n)))&&newer(v.version,best))best=v.version;
 }
 return best===VERSION?null:best;
}

async function digest(file){
 const h=createHash('sha256');
 for await(const bytes of createReadStream(file))h.update(bytes);
 return h.digest('hex');
}
async function stat(path){
 try{return await lstat(path)}catch(e){if(e.code==='ENOENT')return null;throw e}
}
// Each database uses the SQLite online backup API, including committed WAL pages.
// Do not copy provider credentials, owner locks, raw requests, or conversation files.
export async function snapshot(directory,meta){
 const root=join(directory,'update-backups');
 await mkdir(root,{recursive:true,mode:0o700});
 if(!(await lstat(root)).isDirectory())throw Error('Unsafe backup directory');
 const id=randomUUID(),stage=join(root,'.partial-'+id);
 await mkdir(stage,{mode:0o700});
 const files=['settings.json','prediction-blacklist.json','instruction_prediction.md','thread-predictions.json',
  'balance-watchdog.json','accounting-start.json','usage.sqlite','main-usage.sqlite','prediction-results.sqlite'];
 const profiles=join(directory,'profiles');
 if(await stat(profiles)){
  if(!(await lstat(profiles)).isDirectory())throw Error('Unsafe profiles directory');
  await mkdir(join(stage,'profiles'),{mode:0o700});
  for(const name of await readdir(profiles))if(name.endsWith('.json'))files.push('profiles/'+name);
 }
 const sums={};
 for(const name of files){
  const from=join(directory,name),to=join(stage,name),s=await stat(from);
  if(!s)continue;
  if(!s.isFile()||s.nlink!==1)throw Error('Unsafe snapshot input');
  if(name.endsWith('.sqlite')){
   const db=new DatabaseSync(from,{readOnly:true});
   try{await backup(db,to)}finally{db.close()}
   const copy=new DatabaseSync(to,{readOnly:true});
   try{if(copy.prepare('PRAGMA quick_check').get().quick_check!=='ok')throw Error('SQLite integrity')}finally{copy.close()}
  }else{
   await copyFile(from,to);
   if(await digest(to)!==await digest(from))throw Error('Source changed');
  }
  await chmod(to,0o600);
  sums[name]=await digest(to);
 }
 await writeFile(join(stage,'manifest.json'),JSON.stringify({product:PRODUCT,...meta,createdAt:new Date().toISOString(),sums},null,2),{mode:0o600});
 await rename(stage,join(root,id));
 return id;
}

export class UpgradeGuard{
 constructor(ctx,directory,now=Date.now){
  Object.assign(this,{ctx,directory,now});
  this.host=runtime(ctx);
  this.file=join(directory,'update-state.json');
  let prev={};
  try{prev=JSON.parse(readFileSync(this.file,'utf8'))??{}}catch{}
  this.changed=!!this.host&&version(prev.host)&&this.host!==prev.host;
  this.previous=this.changed?prev.host:null;
  this.migrating=prev.plugin!==VERSION;
  this.state={host:this.host??prev.host,plugin:VERSION,auto:prev.auto!==false,notice:prev.notice,
   lastCheck:prev.lastCheck??0,backup:prev.backup,events:Array.isArray(prev.events)?prev.events.slice(-15):[]};
  this.due=this.changed||this.migrating||!prev.lastCheck||now()-prev.lastCheck>=86400000||prev.lastCheck>now();
  const cached=!this.due&&['available','current','noMatch','local','offline'].includes(prev.status);
  this.target=cached&&prev.status==='available'&&typeof prev.target==='string'&&stable.test(prev.target)&&newer(prev.target,VERSION)?prev.target:null;
  this.status=cached&&(prev.status!=='available'||this.target)?prev.status:'idle';
  this.stop=new AbortController();
 }
 save(event){
  if(this.closed)return;
  if(event)this.state.events=[...this.state.events,{event,host:this.host,plugin:VERSION,at:this.now(),target:this.target}].slice(-16);
  try{
   const temp=this.file+'.'+randomUUID();
   writeFileSync(temp,JSON.stringify(this.state),{mode:0o600,flag:'wx'});
   renameSync(temp,this.file);
   this.persistFailed=false;
  }catch{this.persistFailed=true}
 }
 async protectExisting(){
  if(!this.migrating)return;
  for(const f of ['settings.json','usage.sqlite','thread-predictions.json','main-usage.sqlite','prediction-blacklist.json','instruction_prediction.md']){
   if(await stat(join(this.directory,f))){
    this.state.backup=await snapshot(this.directory,{reason:'before-open',to:VERSION,host:this.host});
    break;
   }
  }
 }
 started(){
  this.save(this.changed?'hostChanged':this.migrating?'installed':null);
 }
 get paused(){return !!this.preparing||this.until>this.now()}
 view(){
  return {host:this.host,previous:this.previous,plugin:VERSION,auto:this.state.auto,checks:assess(this.ctx),
   target:this.target,status:this.status,backup:this.state.backup??null,paused:this.paused,events:this.state.events,
   persistFailed:this.persistFailed===true};
 }
 async lookup(){
  const manager=service(this.ctx,'pluginManager');
  if(!manager?.listVersions||!manager.listBundles)return {status:'unsupported'};
  const signal=AbortSignal.any([this.stop.signal,AbortSignal.timeout(20000)]);
  const timeout=new Promise((_,reject)=>signal.addEventListener('abort',()=>reject(Error('timeout')),{once:true}));
  const bundles=await Promise.race([manager.listBundles({names:[PRODUCT]}),timeout]);
  const bundle=bundles.find(x=>x.name===PRODUCT);
  if(!bundle?.installed||bundle.version!==VERSION||bundle.update!=='registry')return {status:'local'};
  const list=await Promise.race([manager.listVersions(PRODUCT,{},signal),timeout]);
  const target=candidate(list);
  return {status:target?'available':list.versions.length||list.omitted?'noMatch':'current',target};
 }
 async check(force=false){
  if(this.closed||this.paused)return this.view();
  if(this.pending)return this.pending;
  if(!force&&(!this.state.auto||!this.due))return this.view();
  this.pending=(async()=>{
   const result=await this.lookup().catch(()=>({status:'offline'}));
   if(this.closed)return this.view();
   this.target=result.target??null;
   this.status=result.status;
   if(this.status!=='unsupported'){
    this.due=false;
    Object.assign(this.state,{status:this.status,target:this.target,lastCheck:this.now()});
    this.save(this.status);
   }
   return this.view();
  })().finally(()=>{this.pending=null});
  return this.pending;
 }
 async startup(){
  await this.check();
  const v=this.view();
  const issue=!v.checks.core?'coreMissing':!v.checks.history?'historyMissing':null;
  const key=[this.host,VERSION,this.target,issue].join('/');
  if(!this.closed&&(issue||this.state.auto&&(this.target||this.changed))&&this.state.notice!==key){
   this.state.notice=key;
   this.save(issue??'notified');
   return {...v,notice:true};
  }
  return v;
 }
 async prepare(target,jobs,flush){
  if(this.pending||this.paused||!target||this.target!==target||this.closed)throw Error('Stale update');
  this.preparing=true;
  try{
   const fresh=await this.lookup();
   if(fresh.target!==target){
    this.target=fresh.target??null;
    this.status=fresh.status;
    Object.assign(this.state,{target:this.target,status:this.status});
    throw Error('Target changed');
   }
   await Promise.allSettled([...jobs.values()].map(x=>x.promise));
   await flush();
   if(this.closed||jobs.size)throw Error('Still busy');
   const backupId=await snapshot(this.directory,{from:VERSION,to:target,host:this.host,reason:'update'});
   if(this.closed)throw Error('Closed');
   this.state.backup=backupId;
   this.until=this.now()+600000;
   this.save('prepared');
   if(this.persistFailed)throw Error('State write failed');
  }catch(e){
   this.until=0;
   this.save('prepareFailed');
   throw e;
  }finally{this.preparing=false}
  return this.view();
 }
 resume(){this.until=0;this.save('resumed');return this.view()}
 close(){this.closed=true;this.stop.abort()}
}

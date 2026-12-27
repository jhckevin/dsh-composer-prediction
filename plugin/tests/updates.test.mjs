import {test} from 'node:test';
import assert from 'node:assert/strict';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {mkdtemp,writeFile,readFile,rm,symlink,mkdir} from 'node:fs/promises';
import {DatabaseSync} from 'node:sqlite';
import {UpgradeGuard,assess,PRODUCT,VERSION,candidate,runtime,snapshot} from '../src/core/updates.mjs';
import {createRpcHandler,validatePayload} from '../src/client/host-rpc.mjs';
const f=()=>{};
function manifest(versions=[]){
 return {status:'listed',installed:VERSION,versions:versions.map(v=>({bundle:true,...v}))};
}
async function fixture(t){
 const dir=await mkdtemp(join(tmpdir(),'cp-updates-'));
 t.after(()=>rm(dir,{recursive:true,force:true}));
 const services={
  profileContext:{runtimeVersion:'0.3.0-rc.5'},
  sessionQuery:{listSessions:f,observeSession:f},
  pluginManager:{
   count:0,
   listBundles:async()=>[{name:PRODUCT,installed:true,version:VERSION,update:'registry'}],
   async listVersions(name){this.count++;assert.equal(name,PRODUCT);return manifest([{version:'0.8.1'}])}
  }
 };
 const ctx={get:key=>services[key],sessions:{get:f,prepare:f},agents:{get:f,turnBoundaryOf:f},llm:{stream:f}};
 const clock={time:1000};
 const create=()=>new UpgradeGuard(ctx,dir,()=>clock.time);
 return {dir,ctx,services,clock,create,m:services.pluginManager};
}
test('only exact newer compatible stable bundles are recommended',()=>{
 const rows=[{version:'0.8.3',deprecated:''},{version:'0.9.0',incompatible:{}},{version:'1.0.0-beta.1'},
  {version:'2.0.0',bundle:false},{version:'0.7.1'},{version:VERSION},{version:'0.9.0;bad'}];
 assert.equal(candidate(manifest(rows)),null);
 assert.equal(candidate(manifest([...rows,{version:'0.8.2'},{version:'0.8.10'}])),'0.8.10');
 assert.throws(()=>candidate({...manifest(),installed:'0.7.0'}));
});
test('0.2/0.3 launcher fallback reads installAnchor and self-check separates history from live',async t=>{
 const {dir,ctx,services}=await fixture(t);
 const installAnchor=join(dir,'package.json');
 services.profileContext={installAnchor};
 await writeFile(installAnchor,'{"version":"0.2.2-rc.1"}');
 assert.equal(runtime(ctx),'0.2.2-rc.1');
 delete services.sessionQuery;
 assert.deepEqual(assess(ctx),{core:true,history:false});
 delete ctx.llm.stream;
 assert.equal(assess(ctx).core,false);
});
test('checks coalesce across clients, no focus or restart spam, host change bypasses cache',async t=>{
 const {create,m,services,clock}=await fixture(t);
 const first=create();first.started();
 const calls=await Promise.all([first.startup(),first.startup()]);
 assert.equal(m.count,1);assert.equal(calls.filter(x=>x.notice).length,1);
 const next=create();next.started();assert.ok(!(await next.startup()).notice);assert.equal(m.count,1);
 services.profileContext.runtimeVersion='0.4.0-rc.1';
 const after=create();after.started();
 assert.equal((await after.startup()).previous,'0.3.0-rc.5');assert.equal(m.count,2);
 clock.time+=86400001;
 const later=create();later.started();assert.ok(!(await later.startup()).notice);assert.equal(m.count,3);
});
test('auto checks can be disabled, offline check is nonfatal and manual retry works',async t=>{
 const {create,m}=await fixture(t);const u=create();
 u.state.auto=false;u.started();await u.startup();assert.equal(m.count,0);
 m.listVersions=async()=>{throw Error('private URL')};
 assert.equal((await u.check(true)).status,'offline');assert.equal(u.paused,false);
 m.listBundles=async()=>[{name:PRODUCT,version:VERSION,installed:true}];
 assert.equal((await u.check(true)).status,'local');
 assert.equal(JSON.stringify(u.view()).includes('private URL'),false);
});
test('prepare drains running jobs, records a verified WAL backup, and never installs',async t=>{
 const {create,dir,m,clock}=await fixture(t);const u=create();u.started();
 const {target}=await u.startup();
 const db=new DatabaseSync(join(dir,'usage.sqlite'));
 t.after(()=>db.close());
 db.exec('pragma journal_mode=WAL;create table requests(x);insert into requests values(42)');
 await writeFile(join(dir,'settings.json'),'{"enabled":true}');
 await writeFile(join(dir,'samples.jsonl'),'private');
 let end;const jobs=new Map([['id',{promise:new Promise(r=>{end=r})}]]);
 const work=u.prepare(target,jobs,async()=>{});
 assert.ok(u.paused);await assert.rejects(u.prepare(target,jobs,f));
 jobs.clear();end();
 const r=await work;
 assert.equal(m.count,2);assert.ok(r.paused);
 const path=join(dir,'update-backups',r.backup);
 const b=new DatabaseSync(join(path,'usage.sqlite'),{readOnly:true});
 assert.equal(b.prepare('select x from requests').get().x,42);b.close();
 const meta=JSON.parse(await readFile(join(path,'manifest.json'),'utf8'));
 assert.equal(meta.to,target);assert.equal(meta.sums['settings.json'].length,64);
 assert.ok(!meta.sums['samples.jsonl']);clock.time+=600001;assert.ok(!u.paused);
});
test('incompatible or changed target and unsafe backup both fail closed',async t=>{
 const {create,dir,m}=await fixture(t);const u=create();const {target}=await u.check(true);
 m.listVersions=async()=>manifest([{version:target,incompatible:{}}]);
 await assert.rejects(u.prepare(target,new Map(),f));assert.ok(!u.paused);
 await symlink(dir,join(dir,'profiles'));
 await assert.rejects(snapshot(dir,{}),/Unsafe/);
});
test('old data backed up exactly once before migration; state changes survive a reload',async t=>{
 const {create,dir}=await fixture(t);
 await mkdir(join(dir,'profiles'));await writeFile(join(dir,'settings.json'),'{}');
 const a=create();await a.protectExisting();a.started();assert.ok(a.view().backup);
 const b=create();await b.protectExisting();assert.equal(b.view().backup,a.view().backup);
});
test('updates require an owner, disallow arbitrary packages, registries and CLI arguments',async()=>{
 const rpc=createRpcHandler({upgrade:()=>assert.fail('non-owner')});
 const res=await rpc('upgrade',{action:'prepare',target:'0.8.1'},new AbortController().signal,{principal:{kind:'guest'}});
 assert.equal(res.error.code,'prediction/forbidden');
 for(const x of [{action:'install'},{action:'prepare',target:'0.9.0;run'},{action:'check',registry:'x'},{action:'auto',enabled:1}])
  assert.throws(()=>validatePayload('upgrade',x));
});

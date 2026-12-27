import {mountHost,completedSession} from './support/mount-host.mjs';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {PRODUCT,VERSION} from '../src/core/updates.mjs';
import {createRpcHandler} from '../src/client/host-rpc.mjs';
import {readFile} from 'node:fs/promises';
import {join} from 'node:path';

test('owner RPC prepares a real plugin snapshot and gates prediction dispatch until resume',async t=>{
 const h=await mountHost(t);
 const {controller,ctx,directory,adapter}=h;
 const {session}=await completedSession(h);
 const manager={
  async listBundles(){return [{name:PRODUCT,version:VERSION,installed:true,update:'registry'}]},
  async listVersions(){return {status:'listed',installed:VERSION,versions:[{version:'0.8.1',bundle:true}]}}
 };
 ctx.provide('pluginManager',manager);
 const rpc=createRpcHandler(controller);
 async function request(action,extra={}){
  const r=await rpc('upgrade',{action,...extra},new AbortController().signal,{principal:{kind:'owner'}});
  assert.ok(r.ok);return r.value;
 }
 const state=await request('check');
 assert.ok(state.checks.core);assert.equal(state.target,'0.8.1');
 const pending=await request('prepare',{target:state.target});
 assert.equal(pending.paused,true);
 const manifest=JSON.parse(await readFile(join(directory,'update-backups',pending.backup,'manifest.json'),'utf8'));
 for(const name of ['usage.sqlite','main-usage.sqlite','prediction-results.sqlite','instruction_prediction.md'])assert.ok(manifest.sums[name]);
 const prompt={sessionId:session.id,expectedTurnId:1,trigger:'live'};
 assert.equal((await controller.sample(prompt)).reason,'upgrade-guard');
 assert.equal(adapter.calls.length,0);
 await request('resume');
 await controller.sample(prompt);
 assert.equal(adapter.calls.length,1);
});

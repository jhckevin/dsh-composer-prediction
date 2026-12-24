import {chooseContext} from '../src/core/context-mapping.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mountHost,completedSession} from './support/mount-host.mjs';
import {DEFAULT_PROMPT,DEFAULT_PROMPT_VERSION,upgradeBuiltin,wrapPrompt} from '../src/core/recovery.mjs';
import {PredictionEngine} from '../src/core/engine.mjs';

test('5.3 matches the recorded Desktop payload, including newlines and nullable schema',async t=>{
 const h=await mountHost(t);
 const {session,config}=await completedSession(h);
 assert.equal(DEFAULT_PROMPT.length,1127);
 assert.equal(DEFAULT_PROMPT_VERSION,'5.3');
 await h.controller.configure({prompt:DEFAULT_PROMPT,promptVersion:DEFAULT_PROMPT_VERSION});
 const request={sessionId:session.id,expectedTurnId:1};
 for(const trigger of ['live','catch_up'])await h.controller.sample({...request,trigger});
 assert.equal(h.adapter.calls.length,1);
 const call=h.adapter.calls[0];
 assert.equal(call.model,config.model);
 assert.equal(call.sessionId,session.id);
 assert.deepEqual(call.messages.slice(0,-1),session.deriveMessages());
 const tail=call.messages.at(-1);
 assert.equal(tail.role,'user');
 const wire=tail.content[0].text;
 assert.equal(wire,wrapPrompt(DEFAULT_PROMPT));
 assert.equal(wire.length,1296);
 assert.equal(createHash('sha256').update(wire).digest('hex'),'9650bc30bd53b3572e970221c1b564f9b153ce0e44f81d61814487adf227605d');
 assert.equal((await h.controller.profiles()).promptEditor.rules,wire.slice(1127).trim());
});

test('inherit each source model and cache null once per turn, without a repair',async t=>{
 const calls=[];
 const e=new PredictionEngine({profiles:{current:()=>null},ledger:{begin:async()=>{},record:async()=>{},close:async()=>{}},
  parentRun:async(_p,s)=>{calls.push(s.options.model);return {text:'{"suggestion":null}'}},config:{enabled:true}});
 t.after(()=>e.dispose());
 for(const [i,model] of ['flash','pro'].entries()){
  e.capture({sessionId:'s',turnId:i+1,revision:'r'+i,options:{provider:'p',model,messages:[]}});
  for(const trigger of ['live','catch_up']){
   const result=await e.sample({sessionId:'s',expectedTurnId:i+1,trigger});
   assert.equal(result.status,'abstained');
   assert.equal(result.canRetry,false);
  }
 }
 assert.deepEqual(calls,['flash','pro']);
});
test('5.3 never overwrites user instructions or another version',()=>{
 const custom={promptVersion:'dsh-local-boundaries-v2',prompt:'My custom preference'};
 assert.equal(upgradeBuiltin(custom),custom);
});

test('prompt costs count against the window without counting as parent cache hits',()=>{
 const s={options:{model:'test',maxTokens:100,messages:[{role:'user',content:'hello'}]},contextWindow:3000};
 const plan=chooseContext(s,{promptText:wrapPrompt(DEFAULT_PROMPT)});
 assert.ok(plan.allowed);
 assert.ok(plan.decision.tokens>1296);
 assert.equal(plan.decision.estimatedCachedTokens,0);
 assert.equal(chooseContext(s,{promptText:'x'.repeat(3000)}).reason,'context-limit');
});

test('no native mapping means no send or billing reservation',async t=>{
 const calls=[];
 const engine=new PredictionEngine({profiles:{current:()=>({id:'codex',model:'native',protocol:'codex-native'})},
  ledger:{begin:async()=>calls.push('begin'),close:async()=>{}},run:async()=>calls.push('sample'),config:{enabled:true}});
 t.after(()=>engine.dispose());
 engine.capture({sessionId:'dsh',turnId:1,revision:'r',options:{messages:[]}});
 const result=await engine.sample({sessionId:'dsh',expectedTurnId:1});
 assert.equal(result.reason,'NATIVE_CAPABILITY_REQUIRED');
 assert.deepEqual(calls,[]);
});

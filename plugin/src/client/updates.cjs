'use strict';
const React=require('react'),h=React.createElement;
const {Button,Switch}=require('@deepseek-ai/dsh-client-ui-primitives');
const PRODUCT='@jhckevin/dsh-composer-prediction';
function attach(ctx,client,t){
 let disposed=false,notice;
 const clear=()=>notice?.remove();
 async function act(action,fields={}){
  const result=await client.call('upgrade',{action,...fields});
  if(disposed||!result)return;
  if(action==='check'||action==='auto')clear();
  if(action==='prepare'){
   if(!result.paused||!result.backup)throw Error('No backup');
   try{
    const nav=ctx.get?.('pluginNavigation')??ctx.pluginNavigation;
    if(typeof nav?.openBundle!=='function')throw Error('No navigation');
    await nav.openBundle(PRODUCT);
   }catch{
    await client.call('upgrade',{action:'resume'});
    throw Error('Open the plugin manager manually');
   }
   clear();
  }
  return result;
 }
 async function start(){

  try{
   const u=await act('startup');
   if(disposed||!u?.notice||!document.body)return;
   clear();
   const box=notice=document.createElement('aside');
   box.className='cp-upgrade-toast';
   box.setAttribute('role','status');
   function add(tag,label){
    const el=document.createElement(tag);el.textContent=label;box.append(el);return el;
   }
   add('strong','Composer Prediction · '+(u.host?'DSH '+u.host:u.plugin));
   if(u.previous)add('p','DSH '+u.previous+' → '+u.host);
   const line=add('p',summary(u,t));
   if(u.target){
    const open=add('button',t('upPrepare'));
    open.type='button';
    open.onclick=async()=>{
     open.disabled=true;later.disabled=true;line.textContent=t('upWait');
     try{await act('prepare',{target:u.target})}
     catch{line.textContent=t('upFailure');open.disabled=false;later.disabled=false}
    };
   }
   const later=add('button',t('upDismiss'));
   later.type='button';later.onclick=clear;
   document.body.append(box);
  }catch{/* A disconnected or non-owner client cannot initiate checks. */}
 }
 const off=ctx.connection.generation.subscribe(()=>{clear();void start()});
 void start();
 client.upgrade=act;
 return ()=>{disposed=true;off();clear()};
}
function summary(u,t){
 const lines=[];
 if(!u.checks.core)lines.push(t('upCore'));
 if(!u.checks.history)lines.push(t('upHistory'));
 if(u.persistFailed)lines.push(t('upWrite'));
 lines.push(t('up_'+u.status)+(u.target?' '+u.plugin+' → '+u.target:''));
 return lines.join(' · ');
}
function UpgradeSection({upgrade,t,Row,Section}){
 const [data,set]=React.useState(null),[busy,lock]=React.useState(''),[error,fail]=React.useState(false);
 const rev=React.useRef(0);
 const run=async(action,fields)=>{
  const id=++rev.current;lock(action);fail(false);
  try{const result=await upgrade(action,fields);if(rev.current===id)set(result)}
  catch{if(rev.current===id)fail(true)}
  finally{if(rev.current===id)lock('')}
 };
 React.useEffect(()=>{void run('status');return()=>{rev.current++}},[upgrade]);
 if(!data&&!error)return null;
 const button=(label,action,fields)=>h(Button,{size:'sm',variant:'outline',disabled:!!busy,onClick:()=>void run(action,fields)},t(label));
 return h(Section,{title:t('upTitle'),id:'prediction-updates'},
  h(Row,{label:'DSH '+(data?.host??'—')+'  ·  Composer Prediction '+(data?.plugin??'—'),
   description:error?t('upFailure'):busy==='prepare'?t('upWait'):data?summary(data,t):null},
   button(busy==='check'?'upWorking':'upCheck','check')),
  data&&h(Row,{label:t('upAuto'),description:t('upHelp')},
   h(Switch,{label:t('upAuto'),checked:data.auto,disabled:!!busy,onChange:enabled=>void run('auto',{enabled})})),
  data?.paused?h(Row,{label:t('upPaused'),description:t('upPausedHelp')},button('upResume','resume')):
   data?.target?h(Row,{label:t('up_'+data.status)+' '+data.target,description:t('upSafety')},
     button('upPrepare','prepare',{target:data.target})):null,
  data&&h('details',{className:'cp-disclosure'},h('summary',null,t('upEvents')),
    data.backup&&h('p',{style:{overflowWrap:'anywhere'}},'update-backups/'+data.backup),
    h('ol',null,data.events.map((e,i)=>h('li',{key:i},new Date(e.at).toLocaleString(),' · ',t('up_'+e.event),e.target?' '+e.target:'',e.host?' · DSH '+e.host:'')))));
}
module.exports={attach,UpgradeSection};

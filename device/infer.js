/* Inference frame has no third-party network access. Only the selected
 * candidate ID leaves this frame. No generated string can become a tool call. */
import {Wllama} from './wllama.js';
const letters='ABCDEFGHIJKLM';
async function step(engine,packet){
  const {kind,choices,request,facts,goal:g}=packet;
  if(!['intent','read','rd_plan','rd_query'].includes(kind)||!Array.isArray(choices)||choices.length<2||choices.length>letters.length)throw Error();
  const labels=choices.map((o,i)=>letters[i]+'. '+o.label+(o.city?' '+o.city+' 最早'+o.earliest+' 低至'+o.minCost+'元':'')).join('\n');
  const isLab=kind==='rd_plan'||kind==='rd_query';
  const instructions=kind==='rd_plan'?'你是研发实验规划助手。为了尽早找到可复测的方案，综合已知记录与推荐分，优先考虑有望同时满足效率和热余量的候选。':
    kind==='rd_query'?'你是研发实验助手，请为用户的提问匹配最相关的只读页面。':
    kind==='intent'?'识别当前的交付任务意图。':'根据上次查询结果，选最有价值的下一项查询，优先有希望的备件。';
  const context=isLab?'700V、40分钟全程80kW，最低效率 ≥ '+g.target+'%，热余量非负，成本 ≤ '+g.cap+'。历史 '+facts.slice(-4).join('。'):kind==='read'?'目标 '+(g.sort==='cheap'?'省钱优先':'最快到达')+'，预算'+(g.limit===null?'不限':g.limit+'元')+'。已查到 '+facts.slice(-4).join(''):'';
  const messages=[{role:'system',content:instructions+'只输出最佳选项的大写字母。'},
    {role:'user',content:context+'\n需求 '+String(request).replace(/[<>]/g,' ').slice(0,200)+'\n'+labels}];
  // Qwen2.5 tokenizer IDs 32..44 are the single capital tokens A..M.
  // Check the output against the actual legal set even after logit bias.
  const bias=Object.fromEntries(choices.map((_,i)=>[32+i,85]));
  const out=await engine.createChatCompletion({messages,temperature:0,max_tokens:1,logit_bias:bias,cache_prompt:true});
  const letter=out.choices[0].message.content.trim();
  const selected=letter.length===1?choices[letters.indexOf(letter)]:null;
  if(!selected)throw Error();
  return selected.key;
}
window.addEventListener('message',async e=>{
  if(e.source!==parent||e.origin!==location.origin||e.data?.type!=='load'||!e.ports[0])return;
  const port=e.ports[0];
  const options={n_threads:1,n_ctx:1536,n_batch:512,warmup:false};
  const make=()=>new Wllama({default:new URL('./wllama.wasm',location.href).href},{suppressNativeLog:true});
  let engine=make();
  try{
    try{await engine.loadModel([e.data.blob],options)}
    catch{
      try{await engine.exit()}catch{}
      engine=make();
      await engine.loadModel([e.data.blob],{...options,n_gpu_layers:0});
    }
    port.onmessage=async({data})=>{
      try{
        const result=await step(engine,data.packet);
        port.postMessage({result,id:data.id});
      }catch{port.postMessage({error:'本轮模型选择未通过校验。',id:data.id})}
    };
    port.postMessage({ready:true});
  }catch{port.postMessage({error:'这台设备无法启动模型，请在新版桌面 Chrome 中打开，或继续用免下载版。'})}
},{once:true});

/* This frame receives only a start command or an explicitly chosen file.
 * It is destroyed before inference and never receives a user prompt. */
'use strict';
const URL_MODEL='https://huggingface.co/Qwen/Qwen2.5-0.5B-Instruct-GGUF/resolve/9217f5db79a29953eb74d5343926648285ec7e67/qwen2.5-0.5b-instruct-q4_0.gguf';
const BYTES=428730208, HASH='7671c0c304e6ce5a7fc577bcb12aba01e2c155cc2efd29b2213c95b18edaf6ed';
// A single 429 MB CacheStorage response can exceed per-entry limits.
// The completion record is written last. Always reverify the combined bytes.
const PART=8*1024*1024,COUNT=Math.ceil(BYTES/PART);
const slot=i=>new URL('weight-'+HASH.slice(0,8)+'-'+i,location.href).href;
async function loadCache(cache){
  if(!await cache.match(slot('complete')))return null;
  const parts=[];
  for(let i=0;i<COUNT;i++){
    const hit=await cache.match(slot(i));
    if(!hit)return null;
    parts.push(await hit.blob());
  }
  return new Blob(parts);
}
async function writeCache(cache,model){
  for(let i=0;i<COUNT;i++){
    await cache.put(slot(i),new Response(model.slice(i*PART,(i+1)*PART)));
  }
  await cache.put(slot('complete'),new Response(HASH));
}
async function verify(blob){
  if(blob?.size!==BYTES)return false;
  const bytes=await crypto.subtle.digest('SHA-256',await blob.arrayBuffer());
  return Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,'0')).join('')===HASH;
}
async function download(port){
  const res=await fetch(URL_MODEL,{credentials:'omit',referrerPolicy:'no-referrer',cache:'no-store'});
  if(!res.ok||!res.body)throw Error();
  const reader=res.body.getReader(),parts=[];
  let size=0,previous=0;
  for(;;){
    const {done,value}=await reader.read();
    if(done)break;
    size+=value.length;
    if(size>BYTES){await reader.cancel();throw Error()}
    parts.push(value);
    const progress=Math.floor(100*size/BYTES);
    if(progress!==previous)port.postMessage({progress,info:'正在下载模型 '+Math.floor(size/1e6)+' / 429 MB'});
    previous=progress;
  }
  return new Blob(parts);
}
window.addEventListener('message',async e=>{
  if(e.source!==parent||e.origin!==location.origin||!e.ports[0]||e.data?.type!=='load')return;
  const port=e.ports[0];
  try{
    const file=e.data.file;
    let model=file,cache,cached=false;
    // Cache the verified model only. No API responses, prompts or conversations.
    if(!file){
      try{
        cache=await caches.open('ensd-qwen-7671c0c3-v2');
        model=await loadCache(cache);
        cached=!!model;
      }catch{}
      if(!model)model=await download(port);
    }
    port.postMessage({progress:100,info:'校验模型完整性…'});
    if(!await verify(model)){
      port.postMessage({error:'文件与指定型号或校验值不符，已停止加载。'});return;
    }
    if(!file&&cache&&!cached){
      try{await writeCache(cache,model);cached=true}catch(e){console.warn('Model cache unavailable',e.name)}
    }
    port.postMessage({blob:model,cached});
  }catch{
    port.postMessage({error:'模型文件没有下载成功。请检查网络，或选择已下载的指定 GGUF 文件。免下载演示仍可用。'});
  }
},{once:true});

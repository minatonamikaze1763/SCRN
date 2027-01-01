'use strict';
const el=id=>document.getElementById(id);
const video=el('preview'),status=el('status'),indicator=el('indicator'),start=el('start'),stop=el('stop');
const exportButtons=['mp4','webm','gif'].map(el);
el('year').textContent=String(new Date().getFullYear());
const mp4Types=['video/mp4;codecs="avc1.42E01E,mp4a.40.2"','video/mp4;codecs="avc1,mp4a.40.2"','video/mp4;codecs="avc1,opus"','video/mp4'];
const webmTypes=['video/webm;codecs=vp8,opus','video/webm;codecs=vp9,opus','video/webm'];
const supported=types=>typeof MediaRecorder!=='undefined'&&typeof MediaRecorder.isTypeSupported==='function'?types.find(type=>MediaRecorder.isTypeSupported(type)):null;
const nativeMP4=supported(mp4Types),preferred=nativeMP4||supported(webmTypes)||'';
el('mode').textContent=nativeMP4?'Native MP4: fast export':'MP4: conversion needed on this browser';
let recorder=null,stream=null,chunks=[],blob=null,blobURL=null,ffmpeg=null,loading=null,busy=false,started=0;
function say(message){status.textContent=message;}
function state(message,active=false){indicator.textContent='● '+message;indicator.classList.toggle('active',active);}
function updateButtons(){const recording=recorder&&recorder.state!=='inactive';start.disabled=!!recording||busy;stop.disabled=!recording;exportButtons.forEach(button=>button.disabled=!blob||!!recording||busy);}
function release(){if(stream){stream.getTracks().forEach(track=>track.stop());stream=null;}}
function setProgress(value){const bar=el('progress');if(value===null){bar.style.display='none';return;}bar.style.display='block';const n=Math.round(Math.max(0,Math.min(100,value)));bar.firstElementChild.style.width=n+'%';bar.setAttribute('aria-valuenow',String(n));}
function save(data,extension){const url=URL.createObjectURL(data),a=document.createElement('a');a.href=url;a.download='ndc-screen-'+new Date().toISOString().replace(/[:.]/g,'-')+'.'+extension;document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),30000);}
function kind(){return /mp4/i.test(blob?.type||'')?'mp4':'webm';}
async function begin(){
 if(!navigator.mediaDevices?.getDisplayMedia||typeof MediaRecorder==='undefined'){say('Screen recording requires a supported desktop browser and HTTPS.');return;}
 try{
  stream=await navigator.mediaDevices.getDisplayMedia({video:{frameRate:30},audio:true});
  blob=null;chunks=[];setProgress(null);if(blobURL){URL.revokeObjectURL(blobURL);blobURL=null;}
  video.removeAttribute('src');video.load();el('previewWrap').classList.remove('has-recording');
  const settings=preferred?{mimeType:preferred,videoBitsPerSecond:3500000}:{};
  recorder=new MediaRecorder(stream,settings);
  const mime=recorder.mimeType||preferred||'video/webm';
  recorder.ondataavailable=event=>{if(event.data?.size)chunks.push(event.data);};
  recorder.onerror=event=>{say('Recording error: '+(event.error?.message||'unknown error'));release();state('Error');};
  recorder.onstop=()=>{
   release();blob=new Blob(chunks,{type:mime});
   if(!blob.size){blob=null;say('No video data was captured. Please try again.');state('Ready');updateButtons();return;}
   blobURL=URL.createObjectURL(blob);video.src=blobURL;el('previewWrap').classList.add('has-recording');
   say('Recording ready ('+kind().toUpperCase()+', '+Math.max(1,Math.round((Date.now()-started)/1000))+' seconds).');
   state('Ready to export');updateButtons();
  };
  stream.getVideoTracks().forEach(track=>track.addEventListener('ended',finish,{once:true}));
  recorder.start(1000);started=Date.now();say('Recording… Stop when finished.');state('Recording',true);updateButtons();
 }catch(error){release();recorder=null;state('Ready');say(error.name==='NotAllowedError'?'Screen sharing cancelled or denied.':'Recording failed: '+error.message);updateButtons();}
}
function finish(){if(recorder&&recorder.state!=='inactive'){say('Finalizing…');recorder.stop();release();updateButtons();}}
start.addEventListener('click',begin);stop.addEventListener('click',finish);
const core='https://unpkg.com/@ffmpeg/core@0.12.6/dist/esm',worker='https://unpkg.com/@ffmpeg/ffmpeg@0.12.10/dist/esm';
async function loadConverter(){
 if(ffmpeg)return ffmpeg;
 if(loading)return loading;
 loading=(async()=>{
  say('Loading local conversion engine (~30 MB on first export)…');
  const [{FFmpeg},{toBlobURL}]=await Promise.all([import('https://esm.sh/@ffmpeg/ffmpeg@0.12.10'),import('https://esm.sh/@ffmpeg/util@0.12.1')]);
  const response=await fetch(worker+'/worker.js');if(!response.ok)throw Error('Conversion worker unavailable');
  const source=(await response.text()).replace(/from\s+["']\.\/([^"']+)["']/g,(_match,file)=>'from "'+worker+'/'+file+'"');
  const workerURL=URL.createObjectURL(new Blob([source],{type:'text/javascript'}));const instance=new FFmpeg();
  try{await instance.load({coreURL:await toBlobURL(core+'/ffmpeg-core.js','text/javascript'),wasmURL:await toBlobURL(core+'/ffmpeg-core.wasm','application/wasm'),classWorkerURL:workerURL});ffmpeg=instance;return instance;}
  finally{URL.revokeObjectURL(workerURL);}
 })();
 try{return await loading;}catch(error){loading=null;throw error;}
}
function argsFor(type,src){
 if(type==='mp4')return ['-i',src,'-c:v','libx264','-preset','ultrafast','-crf','30','-pix_fmt','yuv420p','-c:a','aac','-b:a','96k','-movflags','+faststart','out.mp4'];
 if(type==='webm')return ['-i',src,'-c:v','libvpx','-deadline','realtime','-cpu-used','8','-b:v','2M','-c:a','libopus','out.webm'];
 return ['-i',src,'-vf','fps=10,scale=800:-2:flags=lanczos','-loop','0','out.gif'];
}
async function exportFile(type){
 if(!blob||busy)return;
 busy=true;updateButtons();setProgress(0);
 const source=kind(),input='input.'+source,output='out.'+type;
 let ff=null,listener=null;
 try{
  if(source===type){save(blob,type);say(type.toUpperCase()+' saved without conversion.');setProgress(100);return;}
  ff=await loadConverter();
  let latest=0;
  listener=({progress})=>{if(Number.isFinite(progress)&&progress>=0&&progress<=1){latest=Math.max(latest,progress*100);setProgress(latest);say('Converting '+type.toUpperCase()+'… '+Math.round(latest)+'%');}};
  ff.on('progress',listener);
  say('Converting '+type.toUpperCase()+' locally; keep this tab open…');
  await ff.writeFile(input,new Uint8Array(await blob.arrayBuffer()));
  const exitCode=await ff.exec(argsFor(type,input));if(exitCode!==0)throw Error('Converter returned '+exitCode);
  const data=await ff.readFile(output);
  save(new Blob([data],{type:type==='gif'?'image/gif':'video/'+type}),type);
  say(type.toUpperCase()+' exported successfully.');setProgress(100);
 }catch(error){console.error(error);say(type.toUpperCase()+' export failed: '+(error.message||error)+'. Try the original format.');setProgress(null);}
 finally{if(ff&&listener)ff.off('progress',listener);if(ff){for(const file of [input,output]){try{await ff.deleteFile(file);}catch(_error){}}}busy=false;updateButtons();setTimeout(()=>{if(!busy)setProgress(null);},1600);}
}
for(const type of ['mp4','webm','gif'])el(type).addEventListener('click',()=>exportFile(type));
window.addEventListener('pagehide',()=>{release();if(blobURL)URL.revokeObjectURL(blobURL);});
updateButtons();
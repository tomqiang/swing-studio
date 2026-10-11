const $=id=>document.getElementById(id),token=location.hash.slice(1),headers={Authorization:'Bearer '+token};
let maxBytes=2*1024**3,maxBatchBytes=8*1024**3,maxFiles=20,xhr,busy=false,files=[],completed=new Set(),paused=false,planning;
const status=message=>$('status').textContent=message;
const totalBytes=()=>files.reduce((sum,f)=>sum+f.size,0);
function row(index,message){const el=$('upload-list').children[index]?.querySelector('span');if(el)el.textContent=message;}
async function connect(){
  try{const res=await fetch('/session',{headers}),data=await res.json();if(!res.ok)throw Error(data.error);$('owner').textContent=data.owner;maxBytes=data.maxBytes;maxBatchBytes=data.maxBatchBytes;maxFiles=data.maxFiles;
    if(['uploaded','claimed'].includes(data.phase)){status('视频已传到电脑，请回到电脑继续。');return;}
    $('video').disabled=false;status(data.files?.length?'请重新选择同一批视频，再点击继续上传；已收到的文件会跳过。':'已连接，可一次选择多个视频。');
  }catch(e){$('owner').textContent='暂未连接';status(e.message||'连接失败，请重新扫码。');}
}
$('video').addEventListener('change',()=>{
  files=[...$('video').files];completed=new Set();$('upload-list').replaceChildren();
  files.forEach((file,i)=>{const item=document.createElement('li'),state=document.createElement('span');item.append(`${i+1}. ${file.name}`);state.textContent='等待上传 · '+(file.size/1024**2).toFixed(1)+' MB';item.append(state);$('upload-list').append(item);});
  const invalid=files.length>maxFiles||files.some(f=>!f.size||f.size>maxBytes||! /\.(mp4|mov|webm|m4v)$/i.test(f.name))||totalBytes()>maxBatchBytes;
  $('file-name').textContent=files.length?`已选择 ${files.length} 个视频 · 共 ${(totalBytes()/1024**2).toFixed(1)} MB`:'尚未选择视频';
  $('send').disabled=!files.length||busy||invalid;
  status(invalid?'请选择最多 20 个 MP4/MOV/WebM/M4V 视频，每个不超过 2 GB，合计不超过 8 GB。':'选择完成，正在自动上传…');
  if(files.length&&!busy&&!invalid)void send();
});
function upload(file,index){return new Promise((resolve,reject)=>{
  xhr=new XMLHttpRequest();xhr.open('POST','/upload');xhr.setRequestHeader('Authorization',headers.Authorization);xhr.setRequestHeader('Content-Type','application/octet-stream');xhr.setRequestHeader('X-File-Name',encodeURIComponent(file.name));xhr.setRequestHeader('X-File-Size',String(file.size));xhr.setRequestHeader('X-File-Index',String(index));xhr.timeout=30*60*1000;
  xhr.upload.onprogress=e=>{if(e.lengthComputable){const done=files.reduce((sum,f,i)=>sum+(completed.has(i)?f.size:0),0);$('progress').value=(done+e.loaded)/totalBytes()*100;row(index,Math.round(e.loaded/e.total*100)+'%');status(`正在上传第 ${index+1}/${files.length} 个：${file.name} · 请不要锁屏`);}};
  xhr.onload=()=>{let data;try{data=JSON.parse(xhr.responseText);}catch{}xhr.status===200?resolve():reject(Error(data?.error||'上传失败，请继续重试。'));};
  xhr.onerror=()=>reject(Error('连接中断，请确认电脑接收窗口仍打开。已传完的文件会保留，点击继续上传。'));
  xhr.ontimeout=()=>reject(Error('上传超时，点击继续上传。'));xhr.onabort=()=>reject(Error('已暂停。点击继续上传未完成的视频。'));xhr.send(file);
});}
async function send(){
  if(!files.length||busy)return;busy=true;paused=false;$('send').disabled=true;$('video').disabled=true;$('cancel').hidden=false;$('progress').hidden=false;
  let index=-1;
  try{
    planning=new AbortController();const response=await fetch('/batch',{method:'POST',headers:{...headers,'Content-Type':'application/json'},body:JSON.stringify({files:files.map(({name,size})=>({name,size}))}),signal:planning.signal});const data=await response.json();if(!response.ok)throw Error(data.error);completed=new Set(data.completed);planning=null;
    for(index=0;index<files.length;index++){
      if(paused)throw Error('已暂停，点击继续上传。');if(completed.has(index)){row(index,'已上传');continue;}
      row(index,'正在连接…');await upload(files[index],index);completed.add(index);row(index,'已上传');
    }
    $('progress').value=100;status(`上传成功！${files.length} 个视频已传到电脑，电脑将按所选模式扫描并导入，无需在手机继续操作。`);$('send').textContent='全部上传完成';
  }catch(e){if(index>=0&&index<files.length)row(index,paused?'已暂停':'等待重试');status(paused?'已暂停，已上传的视频保留；点击继续上传。':e.message);$('send').textContent='继续上传未完成的视频';}
  finally{busy=false;planning=null;xhr=null;$('cancel').hidden=true;$('send').disabled=completed.size===files.length;}
}
$('send').addEventListener('click',send);
$('cancel').addEventListener('click',()=>{paused=true;planning?.abort();xhr?.abort();});
window.addEventListener('beforeunload',e=>{if(busy){e.preventDefault();e.returnValue='';}});
connect();

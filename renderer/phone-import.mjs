import qrcode from '../vendor/qrcode.mjs';
const $=id=>document.getElementById(id),api=window.studio;
export async function receivePhone(metadata){
  const info=await api.startPhone(metadata),dialog=$('phone-dialog');let closed=false,polling=false,timer;
  const controller=new AbortController(),signal=controller.signal;
  $('phone-owner').textContent='上传到：'+info.owner;$('phone-status').textContent='等待 iPhone 扫码上传…';$('phone-progress').value=0;$('phone-progress').hidden=true;
  $('phone-network').replaceChildren(...info.urls.map((item,i)=>new Option(item.name+' · '+new URL(item.url).hostname,String(i))));
  function render(){const url=info.urls[+$('phone-network').value].url;const qr=qrcode(0,'M');qr.addData(url);qr.make();$('phone-qr').src=qr.createDataURL(5,20);$('phone-url').value=url;}
  render();$('phone-network').addEventListener('change',render,{signal});dialog.showModal();
  return new Promise((resolve,reject)=>{
    function close(){closed=true;clearInterval(timer);controller.abort();dialog.close();$('phone-qr').removeAttribute('src');$('phone-url').value='';}
    async function cancel(){if(closed)return;close();try{await api.stopPhone();resolve(null);}catch(e){reject(e);}}
    $('phone-cancel').addEventListener('click',cancel,{signal});dialog.addEventListener('cancel',e=>{e.preventDefault();cancel();},{signal});
    timer=setInterval(async()=>{
      if(closed||polling)return;polling=true;
      try{
        const state=await api.phoneStatus();if(closed)return;
        if(state.phase==='receiving'){$('phone-progress').hidden=false;$('phone-progress').value=state.batchTotal?state.batchReceived/state.batchTotal*100:0;$('phone-status').textContent=`正在接收第 ${state.fileIndex}/${state.fileCount} 个：${state.name} · 总进度 ${Math.round($('phone-progress').value)}%`;}
        else if(state.phase==='waiting'){$('phone-status').textContent=state.error||(state.completed?`已收到 ${state.completed}/${state.fileCount} 个视频，等待手机继续上传…`:'等待 iPhone 扫码上传…');}
        else if(state.phase==='uploaded'){$('phone-status').textContent=`已收到 ${state.fileCount} 个视频，正在打开剪辑…`;const source=await api.importPhone();if(closed){await api.endImportQueue().catch(()=>{});return;}close();resolve(source);}
        else if(state.phase==='expired'||state.phase==='closed'){$('phone-status').textContent=state.error||'接收已关闭，请重新打开。';clearInterval(timer);$('phone-qr').removeAttribute('src');}
      }catch(e){if(!closed){close();await api.stopPhone().catch(()=>{});reject(e);}}finally{polling=false;}
    },500);
  });
}

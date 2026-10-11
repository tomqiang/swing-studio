export const isVirtualCamera = label => /\b(obs|virtual|manycam|snap camera|mmhmm)\b|虚拟/i.test(label || '');
export function describeCameraError(error, label = '') {
  if (error.name === 'NotAllowedError' || error.name === 'SecurityError') return '摄像头访问被拒绝。请在 Windows 设置 → 隐私和安全性 → 摄像头中允许桌面应用访问，然后重试。';
  if (error.name === 'NotFoundError') return '没有找到可用摄像头。请连接 USB 摄像头或启用电脑内置摄像头，再点击“刷新设备”。';
  if (error.name === 'TimeoutError') return '摄像头启动超时。请关闭其他占用摄像头的程序，重新连接设备后再试。';
  if (isVirtualCamera(label) && ['NotReadableError','AbortError','OverconstrainedError'].includes(error.name)) return `无法启动 ${label}。如果要用 OBS，请先在 OBS 中配置画面并点击“启动虚拟摄像机”；否则请连接实体摄像头并在设备列表中选择。`;
  if (error.name === 'NotReadableError' || error.name === 'AbortError') return '摄像头未能提供画面。已尝试兼容模式；请关闭可能占用设备的相机、会议软件，检查隐私开关或重新连接摄像头。';
  if (error.name === 'OverconstrainedError') return '这台摄像头不支持请求的参数或已断开。请刷新设备列表，重新选择摄像头。';
  return `无法开启摄像头：${error.message || error.name || '未知错误'}。`;
}
function requestStream(mediaDevices, constraints, signal, timeoutMs) {
  return new Promise((resolve,reject) => {
    let settled=false;
    const finish=(error,stream)=>{
      if(settled){stream?.getTracks().forEach(t=>t.stop());return;}
      settled=true;clearTimeout(timer);signal?.removeEventListener('abort',abort);
      error?reject(error):resolve(stream);
    };
    const abort=()=>finish(new DOMException('摄像头启动已取消','AbortError'));
    const timer=setTimeout(()=>finish(new DOMException('Camera startup timed out','TimeoutError')),timeoutMs);
    if(signal?.aborted){abort();return;}
    signal?.addEventListener('abort',abort,{once:true});
    Promise.resolve().then(()=>mediaDevices.getUserMedia(constraints)).then(s=>finish(null,s),e=>finish(e));
  });
}
export async function openCamera(mediaDevices,{deviceId='',signal,timeoutMs=12000}={}) {
  const device=deviceId?{deviceId:{exact:deviceId}}:{};
  const profiles=[{...device,width:{ideal:1920},height:{ideal:1080},frameRate:{ideal:60}},{...device,width:{ideal:1280},height:{ideal:720},frameRate:{ideal:30}},Object.keys(device).length?device:true];
  for(let i=0;i<profiles.length;i++) {
    try {return await requestStream(mediaDevices,{video:profiles[i],audio:false},signal,timeoutMs);}
    catch(e){if(signal?.aborted||!['NotReadableError','OverconstrainedError','AbortError'].includes(e.name)||i===profiles.length-1)throw e;}
  }
}

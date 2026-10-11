const http=require('node:http'),os=require('node:os'),path=require('node:path'),fs=require('node:fs'),fsp=require('node:fs/promises');
const {randomBytes}=require('node:crypto'),{Transform}=require('node:stream'),{pipeline}=require('node:stream/promises');
const MAX_UPLOAD=2*1024**3;
const validName=name=>typeof name==='string'&&name.length>0&&name.length<=240&&!/[\x00-\x1f<>:"/\\|?*]/.test(name)&&['.mp4','.mov','.webm','.m4v'].includes(path.extname(name).toLowerCase());
const localIP=ip=>/^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.|127\.)/.test(ip||'');
function addresses(){return Object.entries(os.networkInterfaces()).flatMap(([name,items])=>items.filter(i=>i.family==='IPv4'&&!i.internal&&localIP(i.address)).map(i=>({name,address:i.address}))).sort((a,b)=>Number(/virtual|vethernet|vpn|wsl/i.test(a.name))-Number(/virtual|vethernet|vpn|wsl/i.test(b.name)));}
class PhoneTransfer{
  constructor(root,{host='0.0.0.0',networks=addresses,maxBytes=MAX_UPLOAD,maxBatchBytes=8*1024**3,ttl=30*60*1000}={}){this.root=root;this.host=host;this.networks=networks;this.maxBytes=maxBytes;this.maxBatchBytes=maxBatchBytes;this.ttl=ttl;this.current=null;}
  async start(owner,metadata){
    if(this.current)throw Error('手机导入已经开启。');
    const networks=this.networks();if(!networks.length)throw Error('未找到局域网地址。请把电脑连接到与 iPhone 相同的 Wi-Fi 后重试。');
    const s={token:randomBytes(32).toString('hex'),owner:{id:owner.id,name:owner.name},metadata,phase:'waiting',received:0,total:0,name:'',expires:Date.now()+this.ttl,networks};this.current=s;
    try{
      s.dir=await fsp.mkdtemp(path.join(this.root,'.phone-upload-'));
      s.server=http.createServer((req,res)=>{this.route(s,req,res).catch(()=>{if(!res.destroyed&&!res.writableEnded)this.reply(res,500,{error:'接收失败，请重试。'});});});
      s.server.requestTimeout=30*60*1000;s.server.headersTimeout=30000;s.server.maxConnections=8;
      await new Promise((resolve,reject)=>{s.server.once('error',reject);s.server.listen(0,this.host,resolve);});
      s.port=s.server.address().port;s.hosts=new Set(networks.map(n=>`${n.address}:${s.port}`));
      s.timer=setTimeout(()=>{s.phase='expired';s.error='二维码已过期，请关闭后重新打开手机导入。';this.stopServer(s);if(s.upload)s.upload.finally(()=>fsp.rm(s.dir,{recursive:true,force:true})).catch(()=>{});else fsp.rm(s.dir,{recursive:true,force:true}).catch(()=>{});},this.ttl);s.timer.unref();
      return {owner:s.owner.name,expires:s.expires,urls:networks.map(n=>({name:n.name,url:`http://${n.address}:${s.port}/#${s.token}`}))};
    }catch(e){await this.stop();throw e;}
  }
  reply(res,status,data){res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});res.end(JSON.stringify(data));}
  async route(s,req,res){
    res.setHeader('Cache-Control','no-store');res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('Referrer-Policy','no-referrer');res.setHeader('X-Frame-Options','DENY');
    const host=req.headers.host,remote=req.socket.remoteAddress?.replace(/^::ffff:/,'');
    if(!s.hosts?.has(host)||!localIP(remote))return this.reply(res,403,{error:'请使用电脑显示的局域网地址。'});
    if(req.headers.origin&&req.headers.origin!==`http://${host}`)return this.reply(res,403,{error:'无效来源。'});
    if(this.current!==s||Date.now()>s.expires||s.phase==='expired')return this.reply(res,410,{error:'二维码已过期，请在电脑上重新开启。'});
    const assets={'/':['index.html','text/html; charset=utf-8'],'/upload.js':['upload.js','text/javascript; charset=utf-8'],'/style.css':['style.css','text/css; charset=utf-8']};
    if(req.method==='GET'&&assets[req.url]){
      const [file,type]=assets[req.url];res.setHeader('Content-Security-Policy',"default-src 'self'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'");res.writeHead(200,{'Content-Type':type});res.end(await fsp.readFile(path.join(__dirname,'phone',file)));return;
    }
    if(req.headers.authorization!==`Bearer ${s.token}`)return this.reply(res,401,{error:'请用 iPhone 重新扫描电脑上的二维码。'});
    if(req.method==='GET'&&req.url==='/session')return this.reply(res,200,{owner:s.owner.name,phase:s.phase,maxBytes:this.maxBytes,maxFiles:20,maxBatchBytes:this.maxBatchBytes,files:s.items?.map(({name,size,done})=>({name,size,done}))});
    if(req.method==='POST'&&req.url==='/batch'){
      if(s.upload||s.phase!=='waiting')return this.reply(res,409,{error:'请等待当前上传结束。'});
      s.phase='planning';
      try{
        const chunks=[];let size=0;for await(const chunk of req){size+=chunk.length;if(size>32768)throw Error('文件列表过大。');chunks.push(chunk);}
        if(this.current!==s||s.phase==='expired')return this.reply(res,410,{error:'接收已关闭。'});
        const files=JSON.parse(Buffer.concat(chunks).toString('utf8')).files;
        if(!Array.isArray(files)||files.length<1||files.length>20||files.some(f=>!validName(f?.name)||!Number.isSafeInteger(f.size)||f.size<1||f.size>this.maxBytes)||files.reduce((n,f)=>n+f.size,0)>this.maxBatchBytes)throw Error('最多 20 个视频，每个最大 2 GB，合计最大 8 GB。');
        if(s.items){if(JSON.stringify(files)!==JSON.stringify(s.items.map(({name,size})=>({name,size}))))throw Error('请继续当前选择的文件；更换整批视频需要重新扫码。');}
        else s.items=files.map((f,i)=>({...f,index:i,done:false,file:path.join(s.dir,String(i),f.name)}));
        return this.reply(res,200,{ok:true,completed:s.items.filter(f=>f.done).map(f=>f.index)});
      }catch(e){return this.reply(res,400,{error:e.message||'无效的文件列表。'});}
      finally{if(this.current===s&&s.phase==='planning')s.phase='waiting';}
    }
    if(req.method!=='POST'||req.url!=='/upload')return this.reply(res,404,{error:'找不到这个页面。'});
    if(s.phase==='receiving'||s.phase==='planning'||s.upload||s.phase==='uploaded'||s.phase==='claimed')return this.reply(res,409,{error:'这次导入已在进行，请回到电脑继续。'});
    let name;try{name=decodeURIComponent(String(req.headers['x-file-name']||''));}catch{return this.reply(res,400,{error:'文件名无效。'});}
    if(!validName(name))return this.reply(res,400,{error:'请选择 MP4、MOV、WebM 或 M4V 视频。'});
    const total=Number(req.headers['x-file-size']);if(!Number.isSafeInteger(total)||total<1||total>this.maxBytes)return this.reply(res,413,{error:'单个视频不能超过 2 GB。'});
    const declared=req.headers['content-length'];if(declared!==undefined&&Number(declared)!==total)return this.reply(res,400,{error:'文件大小不一致，请重新选择。'});
    const index=Number(req.headers['x-file-index']),item=s.items?.[index];
    if(s.items&&(!Number.isInteger(index)||!item||item.name!==name||item.size!==total))return this.reply(res,400,{error:'文件与本次列表不一致。'});
    if(item?.done){req.resume();return this.reply(res,200,{ok:true,alreadyReceived:true});}
    s.phase='receiving';s.error='';s.name=name;s.total=total;s.received=0;s.file=item?.file||path.join(s.dir,name);s.activeIndex=item?.index??0;
    s.upload=(async()=>{
      const meter=new Transform({transform(chunk,encoding,done){s.received+=chunk.length;if(s.received>total)return done(Error('文件大小超出声明。'));done(null,chunk);}});
      try{
        if(item)await fsp.mkdir(path.dirname(s.file),{recursive:true});
        await pipeline(req,meter,fs.createWriteStream(s.file,{flags:'wx'}));
        if(s.received!==total)throw Error('上传不完整。');
        if(this.current!==s||s.phase==='expired')throw Error('上传已取消。');
        if(item)item.done=true;
        s.phase=!s.items||s.items.every(f=>f.done)?'uploaded':'waiting';this.reply(res,200,{ok:true,message:'已接收这个视频。'});
      }catch{
        await fsp.rm(s.file,{force:true}).catch(()=>{});
        if(this.current===s&&s.phase!=='expired'){s.phase='waiting';s.error='上传中断，请在手机上重试。';s.received=0;}
        if(!res.destroyed&&!res.writableEnded)this.reply(res,400,{error:'上传中断，请重试。'});
      }
    })();
    await s.upload;s.upload=null;
  }
  status(){const s=this.current;if(!s)return {phase:'closed'};return {phase:s.phase,received:s.received,total:s.total,name:s.name,error:s.error||'',owner:s.owner.name,fileIndex:(s.activeIndex??0)+1,fileCount:s.items?.length||1,completed:s.items?.filter(f=>f.done).length||0,batchReceived:s.items?s.items.filter(f=>f.done).reduce((n,f)=>n+f.size,0)+(s.phase==='receiving'?s.received:0):s.received,batchTotal:s.items?.reduce((n,f)=>n+f.size,0)||s.total};}
  take(owner){const s=this.current;if(!s||s.phase!=='uploaded'||s.owner.id!==owner.id)throw Error('尚未收到完整视频，或用户已切换。');s.phase='claimed';clearTimeout(s.timer);this.stopServer(s,false);return {file:s.items?.[0].file||s.file,files:s.items?.map(f=>f.file)||[s.file],metadata:s.metadata};}
  stopServer(s,force=true){clearTimeout(s.timer);s.server?.close();if(force)s.server?.closeAllConnections();else s.server?.closeIdleConnections();}
  async stop(){const s=this.current;if(!s)return;this.current=null;this.stopServer(s);await s.upload?.catch(()=>{});if(s.dir)await fsp.rm(s.dir,{recursive:true,force:true,maxRetries:5,retryDelay:100});}
}
module.exports={PhoneTransfer,addresses,MAX_UPLOAD};

import {createServer} from 'node:https';
import {BlockList} from 'node:net';
import {spawn} from 'node:child_process';
import {randomBytes,timingSafeEqual} from 'node:crypto';
import path from 'node:path';

// Ephemeral certificate. No Windows certificate store or root trust changes.
export async function ephemeralIdentity(){
  const password=randomBytes(32).toString('hex');
  const script=`$ErrorActionPreference='Stop'
    $p=[Console]::In.ReadToEnd().Trim()
    $rsa=[Security.Cryptography.RSACng]::new(2048)
    $req=[Security.Cryptography.X509Certificates.CertificateRequest]::new('CN=ColorLensLocal',$rsa,[Security.Cryptography.HashAlgorithmName]::SHA256,[Security.Cryptography.RSASignaturePadding]::Pkcs1)
    $c=$req.CreateSelfSigned([DateTimeOffset]::Now.AddMinutes(-5),[DateTimeOffset]::Now.AddHours(3))
    $hash=[Security.Cryptography.SHA256]::Create().ComputeHash($c.RawData)
    [Console]::Out.WriteLine([BitConverter]::ToString($hash).Replace('-','').ToLowerInvariant())
    [Console]::Out.Write([Convert]::ToBase64String($c.Export([Security.Cryptography.X509Certificates.X509ContentType]::Pfx,$p)))
    $c.Dispose();$rsa.Dispose()`;
  const child=spawn(path.join(process.env.SystemRoot,'System32/WindowsPowerShell/v1.0/powershell.exe'),['-NoProfile','-NonInteractive','-Command',script],{windowsHide:true,timeout:15000});
  const text=await new Promise((resolve,reject)=>{
    let out='';child.stdout.on('data',c=>out+=c);child.stderr.resume();child.stdin.on('error',()=>{});child.stdin.end(password);
    child.on('error',reject);child.on('close',code=>code===0?resolve(out):reject(Error('无法创建本次配对证书，请检查 Windows 本机加密组件。')));
  });
  const [fingerprint,raw]=text.trim().split(/\s+/);
  if(!/^[0-9a-f]{64}$/.test(fingerprint)||!raw)throw Error('无法验证本次配对证书。');
  return {fingerprint,pfx:Buffer.from(raw,'base64'),passphrase:password};
}
const key=()=>randomBytes(24).toString('hex');
const match=(s,k)=>!!k&&typeof s==='string'&&/^[0-9a-f]{48}$/.test(s)&&timingSafeEqual(Buffer.from(s),Buffer.from(k));
export class Companion{
  constructor(station){this.station=station;}
  async listen(address,scope,test){
    const {fingerprint,...identity}=await ephemeralIdentity();
    const [ip,bits]=scope.split('/');const allow=new BlockList();allow.addSubnet(ip,Number(bits));
    this.server=createServer({...identity,minVersion:'TLSv1.2',maxHeaderSize:2048,handshakeTimeout:4000,requestTimeout:5000,headersTimeout:4000},async(req,res)=>{
      const send=(code,body={})=>{res.writeHead(code,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end(JSON.stringify(body));};
      try{
        if(!allow.check(req.socket.remoteAddress)||req.method!=='POST'||!this.station.active()||!this.station.engine.running||req.headers['transfer-encoding']||Number(req.headers['content-length']||0)!==0)return send(403);
        const token=req.headers['x-lens'];
        if(req.url==='/pair'){
          if(!match(token,this.invitation)||Date.now()>=this.until)return send(403);
          this.invitation=null;this.ticket=key();this.last=Date.now();
          return send(200,{ticket:this.ticket});
        }
        if(!match(token,this.ticket))return send(403);
        this.last=Date.now();
        if(req.url==='/leave'){this.reset();return send(200);}
        if(req.url==='/publish')return send(200,{publish:this.station.publish()});
        if(req.url==='/pin'||req.url==='/getPin')return send(200,this.station.snapshot(req.url==='/pin'));
        if(req.url==='/record'||req.url==='/finish')return send(200,await this.station.byPhone(req.url==='/record'));
        if(req.url==='/screen')return send(200,this.station.screen(req.headers['x-frame']));
        return send(404);
      }catch{return send(503);}
    });
    this.server.maxConnections=6;this.server.setTimeout(5000);
    try{await new Promise((resolve,reject)=>{this.server.once('error',reject);this.server.listen(test?0:45847,address,resolve);});}
    catch{this.close();throw Error('手机配对端口不可用，请检查其他接收程序。电脑仍可独立接收。');}
    this.prefix=`CL1|${address}|${this.server.address().port}|${fingerprint}|`;
  }
  reset(){this.station.pinned=null;this.station.allowRecording=false;this.station.fromPhone=null;this.invitation=null;this.ticket=null;this.last=0;this.until=0;}
  invite(){this.reset();this.invitation=key();this.until=Date.now()+120000;return {code:this.prefix+this.invitation,until:this.until};}
  status(){return {paired:!!this.ticket,here:!!this.ticket&&Date.now()-this.last<6000,inviteUntil:this.invitation?this.until:0};}
  close(){this.reset();this.server?.close();this.server?.closeAllConnections();this.server=null;}
}


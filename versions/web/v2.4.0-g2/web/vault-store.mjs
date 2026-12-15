const databaseName='colorlens-encrypted-offline-v1';
function database(){return new Promise((resolve,reject)=>{const opened=indexedDB.open(databaseName,1);opened.onupgradeneeded=()=>opened.result.createObjectStore('vault');opened.onsuccess=()=>resolve(opened.result);opened.onerror=()=>reject(new Error('无法打开本机加密库；浏览器可能禁用了本地存储。'));});}
export async function readVault(){const db=await database();try{return await new Promise((resolve,reject)=>{const transaction=db.transaction('vault'),request=transaction.objectStore('vault').get('active');request.onsuccess=()=>resolve(request.result??null);request.onerror=()=>reject(new Error('本机加密库读取失败。'));});}finally{db.close();}}
export async function writeVault(envelope,expectedGeneration){const db=await database();try{return await new Promise((resolve,reject)=>{const transaction=db.transaction('vault','readwrite'),store=transaction.objectStore('vault'),request=store.get('active');let mismatch=false;request.onsuccess=()=>{if((request.result?.generation??0)!==expectedGeneration){mismatch=true;transaction.abort();return;}store.put({generation:expectedGeneration+1,envelope},'active');};transaction.oncomplete=()=>resolve(expectedGeneration+1);transaction.onerror=transaction.onabort=()=>reject(new Error(mismatch?'另一离线窗口已写入，未覆盖；请先导出本窗口加密副本，再重新解锁。':'本机保存失败或空间不足，输入仍在当前窗口，请导出加密副本。'));});}finally{db.close();}}
export async function deleteVault(expectedGeneration){
  const db=await database();
  try{
    await new Promise((resolve,reject)=>{
      const transaction=db.transaction('vault','readwrite'),store=transaction.objectStore('vault');
      const request=store.get('active');
      let changed=false;
      request.onsuccess=()=>{
        changed=(request.result?.generation??0)!==expectedGeneration;
        if(changed)transaction.abort();
        else store.delete('active');
      };
      transaction.oncomplete=()=>resolve();
      transaction.onerror=transaction.onabort=()=>reject(new Error(changed?'另一离线窗口已更新加密库。请重新解锁并核对后再清除。':'本机加密库删除失败。'));
    });
  }finally{db.close();}
}

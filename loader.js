// Store only the encrypted file. A changed build or corrupted copy requires a new selection.
async function localNavigation(){
  const id='ground.navigation.v1'
  const feed=document.getElementById('feed'),picker=document.getElementById('bundle-file')
  async function matches(bytes){
    const hash=new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))
    return Array.from(hash,x=>x.toString(16).padStart(2,'0')).join('')===bundleInfo.hash
  }
  try{
    const cached=localStorage.getItem(id)
    if(cached){
      const bytes=Uint8Array.from(atob(cached),c=>c.charCodeAt(0))
      if(await matches(bytes))return bytes
    }
  }catch{} // Storage may be blocked, full or cleared on local pages.
  picker.hidden=false
  feed.textContent='Select navigation.bin once for this version'
  while(true){
    const file=await new Promise(resolve=>picker.onchange=()=>resolve(picker.files[0]))
    picker.value=''
    if(!file)continue
    try{
      const bytes=new Uint8Array(await file.arrayBuffer())
      if(await matches(bytes)){
        try{
          let raw=''
          for(let i=0;i<bytes.length;i+=16384)raw+=String.fromCharCode(...bytes.subarray(i,i+16384))
          localStorage.setItem(id,btoa(raw))
        }catch{}
        picker.hidden=true
        return bytes
      }
    }catch{}
    feed.textContent='Missing or mismatched file. Choose navigation.bin from this version.'
  }
}
// The client has the key. This packaging cannot keep the data secret.
async function loadNavigation(){
  if(!globalThis.crypto?.subtle||!globalThis.DecompressionStream)
    throw Error('Use a current browser over HTTPS or localhost.')
  let bytes
  if(location.protocol==='file:'){
    bytes=await localNavigation()
  }else{
    const response=await fetch('navigation.bin?v='+bundleInfo.hash)
    if(!response.ok)throw Error('Navigation download failed ('+response.status+').')
    bytes=await response.arrayBuffer()
  }
  const key=await crypto.subtle.importKey('raw',Uint8Array.from(atob(bundleInfo.key),c=>c.charCodeAt(0)),'AES-GCM',false,['decrypt'])
  const compressed=await crypto.subtle.decrypt({name:'AES-GCM',iv:bytes.slice(0,12)},key,bytes.slice(12))
  const stream=new Blob([compressed]).stream().pipeThrough(new DecompressionStream('gzip'))
  const data=await new Response(stream).json()
  if(data.db.date!==data.ukMap.date||data.db.date!==data.RAD.start.replaceAll('-',''))throw Error('AIRAC mismatch.')
  Object.assign(window,data)
  for(const file of ['check','levels','rad','app']){
    await new Promise((resolve,reject)=>{
      const script=document.createElement('script')
      script.onload=resolve
      script.onerror=()=>reject(Error('Could not load '+file+'.js'))
      script.src=file+'.js?v='+bundleInfo.hash
      document.head.append(script)
    })
  }
  setupPanels()
}
loadNavigation().catch(e=>{
  const feed=document.getElementById('feed')
  feed.className='bad'
  feed.textContent='Startup failed. '+(e.name==='OperationError'?'Data damaged or wrong version.':e.message)+' Refresh to retry.'
})

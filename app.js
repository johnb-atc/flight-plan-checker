const $=id=>document.getElementById(id)
const esc=x=>String(x??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')
const tone=s=>['Airway gap','Level mismatch','Wrong direction'].includes(s)?'bad':['SRD match','SRD match (Exit)'].includes(s)?'ok':'skip'
let pilots=[],selected='',demo=false,stamp=0,error=false
let ratings=new Map()
const acceptanceKey='ground.accepted.'+db.date
let accepted=new Set(),currentReview=''
const practiceAccepted=new Set()
try{accepted=new Set(JSON.parse(sessionStorage.getItem(acceptanceKey)||'[]'))}catch{}
function saveReviews(){
  try{sessionStorage.setItem(acceptanceKey,JSON.stringify([...accepted]))}catch{}
}
function reviewKey(p,f){
  if(!f?.route?.trim())return ''
  return JSON.stringify([p.cid,p.callsign,p.logon_time,f.departure,f.arrival,f.flight_rules,
    f.aircraft_short||f.aircraft,String(f.altitude??''),f.route.trim().toUpperCase().replace(/\s+/g,' ')])
}
function reviews(){return demo?practiceAccepted:accepted}
function reviewButton(p,f){
  currentReview=reviewKey(p,f)
  if(!currentReview)return ''
  const done=reviews().has(currentReview)
  return '<button class="review-action" title="Local to this tab. No clearance is sent.">'+
    (done?'Undo acceptance':'Accept route')+'</button>'
}
function loadFeed(data){
  const time=Date.parse(data.general.update_timestamp)
  if(!Array.isArray(data.pilots)||!time)throw Error('Feed format')
  ratings=new Map((data.pilot_ratings||[]).map(r=>[r.id,r]))
  pilots=data.pilots
  stamp=time
  if(accepted.size){
    const live=new Set(pilots.map(p=>reviewKey(p,p.flight_plan)))
    for(const key of accepted)if(!live.has(key))accepted.delete(key)
    saveReviews()
  }
}
function pilotInfo(p,verbose=false){
  const rating=ratings.get(p.pilot_rating)
  const name=p.exampleRating||(verbose?rating?.long_name:null)||rating?.short_name||'—'
  const mins=p.exampleMinutes??Math.floor((stamp-Date.parse(p.logon_time))/60000)
  const duration=!Number.isFinite(mins)||mins<0?'—':mins<60?mins+'m':
    Math.floor(mins/60)+'h '+String(mins%60).padStart(2,'0')+'m'
  return '<div class="muted">Pilot rating · '+esc(name)+' · Session '+duration+'</div>'
}
for(const k of Object.keys(airports).sort())$('airport').add(new Option(k+' · '+airports[k][3],k))
const airportKey='ground.lastAirport'
function lastAirport(){
  try{
    const saved=localStorage.getItem(airportKey)
    if(own(airports,saved))return saved
  }catch{} // Browser storage may be disabled for local files.
  return 'EGLL'
}
$('airport').value=lastAirport()
const date=Date.UTC(+db.date.slice(0,4),+db.date.slice(4,6)-1,+db.date.slice(6))
$('cycle').textContent='Effective '+new Date(date).toISOString().slice(0,10)
if(Date.now()<date||Date.now()>=date+28*86400000){
  $('cycle').className='bad'
  $('cycle').textContent+=' · Outside cycle — update data'
}
let overlay=-1,overlayFlight='',previousOptions=[]
function plot({legs,t},proposal){
  const extra=proposal?.legs??[]
  const keys=t.concat(proposal?.t??[]).filter(x=>own(points,x))
  if(!keys.length)return '<p>No UK fixes to plot.</p>'
  const xy=k=>[points[k][1]*.6,-points[k][0]]
  const coords=[...keys,...legs.concat(extra).flatMap(l=>l.line)].map(xy)
  function axis(i){
    const v=coords.map(c=>c[i]),a=Math.min(...v),b=Math.max(...v)
    return [(a+b)/2,b-a]
  }
  const [cx,dx]=axis(0),[cy,dy]=axis(1),scale=Math.min(390/dx,230/dy,500)
  function pos(k){
    const [x,y]=xy(k)
    return [250+(x-cx)*scale,150+(y-cy)*scale]
  }
  const line=arr=>arr.map(k=>pos(k).join(',')).join(' ')
  let svg='<svg viewBox="0 0 500 300" role="img" aria-label="UK airway plot, north up"><defs><clipPath id="box"><rect width="500" height="300"/></clipPath></defs><g clip-path="url(#box)">'
  for(const pair of Object.values(ways).flat()){
    const [x,y]=pos(pair[0])
    if(x>-300&&x<800&&y>-300&&y<600)svg+='<polyline stroke="#21384c" points="'+line(pair)+'"/>'
  }
  for(const l of extra){
    svg+='<polyline fill="none" stroke="#d49aff" stroke-width="6" stroke-linejoin="round" stroke-dasharray="'+(l.state==='ok'?'12 5':'3 5')+'" points="'+line(l.line)+'"/>'
  }
  for(const l of legs)svg+='<polyline fill="none" stroke-width="3" stroke="'+({ok:'#60e4c4',bad:'#ff8686',skip:'#f4c175',fra:'#85bdff'})[l.state]+'" '+(l.state==='ok'?'':'stroke-dasharray="7 5"')+' points="'+line(l.line)+'"/>'
  const labels=[]
  for(const k of new Set(keys)){
    const [x,y]=pos(k),tx=x>430?x-46:x+8
    svg+='<circle fill="white" cx="'+x+'" cy="'+y+'" r="4"/>'
    const ty=[4,-12,20,-28,36].map(d=>d+y).find(v=>v>12&&v<297&&!labels.some(([a,b])=>Math.abs(tx-a)<48&&Math.abs(v-b)<15))
    if(ty){labels.push([tx,ty]);svg+='<text x="'+tx+'" y="'+ty+'">'+esc(k)+'</text>'}
  }
  const legend=proposal?'<div class="proposal">'+(extra.length?'Proposed route · dashed airway, dotted unchecked link':'Too few known fixes to draw this alternative')+'</div>':''
  return svg+'</g></svg>'+legend+'<div class="muted">North up · <span>Connected</span> / <span class="fra">FRA</span> / <span class="bad">Gap</span> / <span class="skip">Unchecked link</span></div>'
}
function standardRoute(s,end){
  return tokens(s).at(-1)===end?s:s.trimEnd()+' '+end
}
function fullRoute(s,end,filed,crossing){
  if(!filed||own(airports,end))return ''
  const parts=filed.trim().split(/\s+/)
  const fixes=parts.map(p=>p.split('/')[0].toUpperCase())
  const at=fixes.indexOf(end)
  const prefix=standardRoute(s,end).trim().replaceAll('<FRA>','DCT')
  if(at<0){
    if(!crossing||crossing.ambiguous)return ''
    // Locate the original airway token before SID/STAR removal and keep all suffixes.
    const joins=fixes.flatMap((w,i)=>w===crossing.w&&fixes[i+1]===crossing.b?[i]:[])
    return joins.length===1?[prefix,...parts.slice(joins[0])].join(' '):''
  }
  if(at!==fixes.lastIndexOf(end))return ''
  const suffix=parts[at].slice(end.length)
  if(!suffix&&at===parts.length-1)return ''
  return [prefix+suffix,...parts.slice(at+1)].join(' ')
}
function standardLine(s,end,index,filed,crossing){
  const full=fullRoute(s,end,filed,crossing)
  const combined=full?'<span class="route-label">Full:</span><code class="full-route">'+esc(full)+'</code><button class="copy" aria-live="polite">Copy Full</button>':''
  const hint=(full&&s.includes('<FRA>')?'<div class="muted">Full copy uses DCT for &lt;FRA&gt; · verify direct routing</div>':'')+
    (full&&crossing?.inferred?'<div class="skip">Inferred join · verify '+esc([end,crossing.w,crossing.b].join(' '))+'</div>':'')
  const active=index===overlay
  const toggle=index===undefined?'':'<button class="proposal" data-index="'+index+'" aria-pressed="'+active+'">'+(active?'Hide route':'Show route')+'</button>'
  return '<div class="standard"><span class="route-label">SRD:</span><code>'+esc(standardRoute(s,end))+'</code><button class="copy" aria-live="polite">Copy SRD</button>'+toggle+combined+'</div>'+hint
}
$('detail').onclick=async ({target})=>{
  if(target.matches('button.review-action')&&currentReview){
    const marks=reviews()
    if(!marks.delete(currentReview))marks.add(currentReview)
    if(!demo)saveReviews()
    render()
    return
  }
  if(target.matches('button.proposal')){
    const index=Number(target.dataset.index)
    overlay=overlay===index?-1:index
    render()
    return
  }
  if(!target.matches('button.copy'))return
  const code=target.previousElementSibling, label=target.textContent
  target.disabled=true
  try{
    await navigator.clipboard.writeText(code.textContent)
    target.textContent='Copied'
  }catch{
    const range=document.createRange()
    range.selectNodeContents(code)
    const selection=window.getSelection()
    selection.removeAllRanges()
    selection.addRange(range)
    target.textContent='Press Ctrl+C'
  }
  setTimeout(()=>{target.textContent=label;target.disabled=false},2500)
}
function remarks(text,index,open=false){
  if(!text)return ''
  const notes=String(text).match(/\d+/g)||[]
  const body=notes.map(n=>'<p>'+esc(db.notes[n]?.join(' ')||'Check the SRD notes for '+n)+'</p>').join('')
  return '<details class="skip" data-row="'+index+'"'+(open?' open':'')+'><summary>Review · '+esc(text)+'</summary>'+body+'</details>'
}
function detail(p,f,c,expanded=new Set()){
  const matched=new Set(c.matches)
  const options=c.options
  const flight=JSON.stringify([p.callsign,p.cid,f.departure,f.arrival,f.route])
  if(overlayFlight!==flight){overlay=-1;expanded=new Set()}
  else if(overlay>=0)overlay=options.indexOf(previousOptions[overlay])
  previousOptions=options
  overlayFlight=flight
  const row=options[overlay]
  const proposal=row?check({route:own(airports,row[0])?row[1]:standardRoute(row[1],row[0])}):null
  return '<h2>'+esc(p.callsign)+' · '+esc(f.departure||'—')+' → '+esc(f.arrival||'—')+'</h2>'+
    esc(p.name)+' · CID '+esc(p.cid)+' · '+esc(f.aircraft_short||f.aircraft||'Unknown type')+' · '+p.groundspeed+' kt'+pilotInfo(p,true)+
    '<div class="review-row"><h3>Filed route · '+esc(f.flight_rules||'—')+' · '+esc(f.altitude||'—')+'</h3>'+
    (reviews().has(reviewKey(p,f))?'<strong class="accepted">✓ Accepted</strong>':'')+
    reviewButton(p,f)+'</div><code>'+esc(f.route||'No filed route')+'</code>'+
    '<b class="'+tone(c.status)+'">'+c.status+'</b> · '+(c.transition?esc(c.transition):c.matches.length?'SRD routing matches to '+esc(c.matches[0][0]):c.deviation?'<span class="skip">'+esc(c.deviation)+'</span>':'No SRD match found')+
    (c.changes.length?'<div class=muted>Level changes · '+c.changes.map(x=>esc(x.fix)+' → '+showLevel(x.level)).join(' · ')+'</div>':'')+plot(c,proposal)+'<h3>UK airway check</h3>'+
    (c.exitNote?'<p class="skip">'+esc(c.exitNote)+'</p>':'')+
    (c.legs.map(l=>'<div class="'+(l.vertical?.state||l.state)+'">'+esc(l.line[0]+' → '+l.line.at(-1)+' ('+l.w+')')+' · Filed '+showLevel(l.level)+' · '+esc(l.vertical?.text||({bad:'No connected path on this airway',skip:'Unchecked',fra:'FRA · verify airspace and level restrictions'})[l.state])+'</div>').join('')||'No testable legs')+
    (c.unknown.length?'<p class="skip">Unresolved or outside coverage · '+esc(c.unknown.join(' '))+'</p>':'')+
    '<h3>Standard routes · '+options.length+'</h3>'+
    (options.map((row,index)=>{
      const [end,s,lo,hi,star]=row
      const band=c.bands.get(row)
      const label=matched.has(row)?(band.state==='ok'?'<span>Filed match</span>':'Filed match (routing only)'):'Alternative'
      return standardLine(s,end,matched.has(row)?undefined:index,f.route,c.exits.get(end))+'<div class="muted">'+label+' · To '+esc(end)+' · '+esc(lo)+'–'+esc(hi)+' · STAR '+esc(star||'—')+' · <span class="'+band.state+'">'+esc(band.text)+'</span></div>'+remarks(row[5],index,expanded.has(row))
    }).join('')||'No matching entry or airport pair')
}
function cruise(value){
  const raw=String(value??'').trim()
  return /^\d+$/.test(raw)?Number(raw).toLocaleString('en-GB')+' ft':raw||'—'
}
function render(){
  // Keep the SRD row itself so a level change can reorder the alternatives.
  const expanded=new Set(Array.from($('detail').querySelectorAll('details[open][data-row]'),
    el=>previousOptions[el.dataset.row]))
  const q=$('search').value.toUpperCase().trim()
  const examples=['UMLAT T418 WELIN T420 ELVOS','UMLAT T418 ELVOS',''].map((route,i)=>({
    cid:i+1,callsign:'TEST'+(i+1),name:'Example pilot',groundspeed:0,
    exampleRating:['PPL','IR','Basic Member'][i],exampleMinutes:[74,18,6][i],
    flight_plan:route?{route,departure:'EGLL',arrival:'EGCC',aircraft_short:'A320',flight_rules:'I',altitude:'18000'}:null
  }))
  const airport=$('airport').value,departures=$('scope').value!=='all'
  const rows=(demo?examples:pilots.filter(p=>onGround(p,airport))).filter(p=>{
    const f=p.flight_plan||{}
    if(departures&&f.departure?.trim().toUpperCase()!==airport)return false
    return [p.callsign,p.name,p.cid,f.departure,f.arrival].join(' ').toUpperCase().includes(q)
  }).sort((a,b)=>a.callsign.localeCompare(b.callsign))
  if(!rows.some(p=>p.callsign===selected))selected=rows[0]?.callsign
  $('count').textContent=rows.length
  $('list').replaceChildren()
  $('detail').textContent=rows.length?'':q?'No matching traffic.':error?'Feed unavailable. Try examples.':!stamp?'Waiting for traffic…':departures?'No filed departures detected on the ground.':'No estimated ground traffic.'
  for(const p of rows){
    const f=p.flight_plan||{},c=check(f),b=document.createElement('button')
    const done=reviews().has(reviewKey(p,f))
    b.innerHTML='<div class="row"><b>'+esc(p.callsign)+'</b>'+esc(f.aircraft_short)+' → '+esc(f.arrival||'—')+'<small class="'+(done?'ok':tone(c.status))+'">'+c.status+(done?' · ✓ Accepted':'')+'</small></div><div class="muted">'+esc(p.name)+' · '+esc(p.cid)+' · Cruise '+esc(cruise(f.altitude))+'</div>'+pilotInfo(p)+'<code>'+esc(f.route||'No filed route')+'</code>'

    if(selected===p.callsign){b.className='active';$('detail').innerHTML=detail(p,f,c,expanded)}
    b.onclick=()=>{selected=p.callsign;render()}
    $('list').append(b)
  }
}
function statusLine(){
  const stale=error||Date.now()-stamp>60000
  $('feed').className=!demo&&stale?'bad':''
  $('feed').textContent=demo?'EXAMPLES · EGLL':(error?'Feed failed · retrying':!stamp?'Connecting…':stale?'Stale feed':'VATSIM live')+(stamp?' · '+new Date(stamp).toISOString().slice(11,19)+' UTC':'')
}
async function poll(){
  try{
    const res=await fetch('https://data.vatsim.net/v3/vatsim-data.json',{signal:AbortSignal.timeout(12000)})
    if(!res.ok)throw Error(res.status)
    loadFeed(await res.json());error=false
  }catch{error=true}
  statusLine();if(!demo)render()
}
let previous
$('mode').onclick=()=>{
  demo=!demo
  if(demo)previous=$('airport').value
  $('airport').value=demo?'EGLL':previous
  $('airport').disabled=demo
  $('mode').textContent=demo?'Return to live':'Try examples'
  $('search').value=''
  statusLine();render()
}
$('airport').onchange=()=>{
  try{localStorage.setItem(airportKey,$('airport').value)}catch{}
  render()
}
$('scope').onchange=render
$('search').oninput=render
render();poll();setInterval(poll,15000)









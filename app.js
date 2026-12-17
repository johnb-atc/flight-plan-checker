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
const notesKey='ground.controllerNotes'
let notes=new Map()
try{notes=new Map(JSON.parse(sessionStorage.getItem(notesKey)||'[]'))}catch{}
const openNotes=new Set()
function noteKey(p){
  return JSON.stringify([p.exampleRating?'example':'live',p.cid,p.callsign,p.logon_time])
}
function saveNotes(){
  try{sessionStorage.setItem(notesKey,JSON.stringify([...notes]))}catch{}
}
function trafficCard(p,button){
  const card=document.createElement('div'),toggle=document.createElement('button')
  const box=document.createElement('textarea'),key=noteKey(p)
  card.className='traffic-card'
  button.className=button.className?'flight active':'flight'
  toggle.innerHTML='<svg viewBox="0 0 20 20" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M3 2h14v11l-5 5H3z M12 18v-5h5 M6 6h8 M6 10h6"/></svg>'
  box.noteKey=key
  box.rows=2
  box.placeholder='Private note for '+p.callsign
  box.ariaLabel=box.placeholder
  box.value=notes.get(key)||''
  box.hidden=!openNotes.has(key)
  function update(){
    toggle.className='note-toggle'+(notes.has(key)?' has-note':'')
    toggle.ariaExpanded=String(!box.hidden)
    toggle.title=toggle.ariaLabel=(box.hidden?(notes.has(key)?'Show':'Add'):'Hide')+' note for '+p.callsign
  }
  toggle.onclick=()=>{
    box.hidden=!box.hidden
    if(box.hidden)openNotes.delete(key)
    else{openNotes.add(key);box.focus()}
    update()
  }
  box.oninput=()=>{
    if(box.value.trim())notes.set(key,box.value)
    else notes.delete(key)
    saveNotes()
    update()
  }
  box.onkeydown=e=>{
    if(e.key==='Escape'){toggle.click();toggle.focus()}
  }
  update()
  card.append(button,toggle,box)
  return card
}
function hasMoved(p){return positions.get(noteKey(p))?.moved===true}
function squawk(p){
  const code=value=>/^[0-7]{1,4}$/.test(String(value))?String(value).padStart(4,'0'):'—'
  const actual=code(p.transponder),assigned=code(p.flight_plan?.assigned_transponder)
  const none=assigned==='0000'||assigned==='—'
  const state=none||actual==='—'?'muted':actual===assigned?'ok':hasMoved(p)?'bad':'skip'
  return {state,label:'SQ '+actual+' / '+(none?'—':assigned),
    report:'Squawk set '+actual+' · Assigned '+assigned+(assigned==='0000'?' (unassigned)':'')}
}
const movementKey='ground.positions.v1',movementMetres=10
let positions=new Map()
try{positions=new Map(JSON.parse(sessionStorage.getItem(movementKey)||'[]'))}catch{}
function trackGround(airport,traffic){
  const active=new Set()
  let changed=false
  for(const p of traffic){
    const key=noteKey(p)
    active.add(key)
    const first=positions.get(key)
    if(!first||first.airport!==airport){
      positions.set(key,{airport,lat:p.latitude,lon:p.longitude,moved:false})
      changed=true
    }else if(!first.moved){
      const rad=Math.PI/180
      const metres=6371000*rad*Math.hypot(p.latitude-first.lat,
        (p.longitude-first.lon)*Math.cos((first.lat+p.latitude)*rad/2))
      if(metres>=movementMetres){first.moved=true;changed=true}
    }
  }
  for(const [key,first] of positions){
    if(first.airport===airport&&!active.has(key)){positions.delete(key);changed=true}
  }
  if(changed)try{sessionStorage.setItem(movementKey,JSON.stringify([...positions]))}catch{}
}
function movement(p){
  const moved=hasMoved(p)
  const stale=!demo&&(error||!stamp||Date.now()-stamp>60000)
  const speed=p.groundspeed
  const label=stale?'Last '+speed+' kt':speed>0?'Moving '+speed+' kt':'Stopped'
  return {label:label+(moved?' · Moved ≥10 m':''),active:!stale&&speed>0}
}
function groundInfo(p){
  const sq=squawk(p),motion=movement(p)
  return '<div class="ground-info"><span class="'+sq.state+'" title="Squawk set / assigned">'+sq.label+'</span>'+
    '<span class="'+(motion.active?'moving':'muted')+'" title="Groundspeed at last update. Moved means at least 10 m from the first position observed here.">'+esc(motion.label)+'</span></div>'
}
function loadFeed(data){
  const time=Date.parse(data.general.update_timestamp)
  if(!Array.isArray(data.pilots)||!time)throw Error('Feed format')
  ratings=new Map((data.pilot_ratings||[]).map(r=>[r.id,r]))
  pilots=data.pilots
  stamp=time
  if(notes.size||openNotes.size){
    const connected=new Set(pilots.map(noteKey))
    for(const key of [...notes.keys(),...openNotes]){
      if(!key.startsWith('["example"')&&!connected.has(key)){
        notes.delete(key)
        openNotes.delete(key)
      }
    }
    saveNotes()
  }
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
const mapData=typeof ukMap==='undefined'?null:ukMap
const currentBorder=mapData?.date===db.date
const boundaryFixes=new Set(currentBorder?mapData.fixes:[])
// Position each name around its own fix, reserving space for every marker first.
function waypointLabels(fixes,tracks){
  const occupied=[],leaders=[]
  let links='',names=''
  function intersects([a,b],[c,d],box){
    let low=0,high=1
    for(const [start,delta,min,max] of [[a,c-a,box.left,box.right],[b,d-b,box.top,box.bottom]]){
      if(!delta){if(start<min||start>max)return false;continue}
      const p=(min-start)/delta,q=(max-start)/delta
      low=Math.max(low,Math.min(p,q))
      high=Math.min(high,Math.max(p,q))
    }
    return low<=high
  }
  for(const {k,x,y,edge} of fixes){
    const half=k.length*4.5+3
    let best
    for(const gap of [15,29,45,63,85]){
      for(const [dx,dy] of [[0,-1],[0,1],[-1,0],[1,0],[-1,-1],[1,-1],[-1,1],[1,1]]){
        const cx=x+dx*(half+gap),cy=y+dy*(10+gap)
        const box={left:cx-half,right:cx+half,top:cy-10,bottom:cy+10}
        if(box.left<2||box.right>498||box.top<2||box.bottom>298)continue
        if(occupied.some(b=>b.left<box.right&&b.right>box.left&&b.top<box.bottom&&b.bottom>box.top))continue
        if(fixes.some(p=>Math.abs(p.x-cx)<half+8&&Math.abs(p.y-cy)<18))continue
        const a=[x,y],b=[x+dx*gap,y+dy*gap]
        if(occupied.some(r=>intersects(a,b,r))||leaders.some(([u,v])=>intersects(u,v,box)))continue
        const score=Math.hypot(cx-x,cy-y)+
          75*tracks.filter(([u,v])=>intersects(u,v,box)).length+
          50*fixes.filter(p=>p.k!==k&&intersects(a,b,{left:p.x-6,right:p.x+6,top:p.y-6,bottom:p.y+6})).length
        if(!best||score<best.score)best={score,box,cx,cy,a,b}
      }
      if(best&&best.score<gap+24)break
    }
    if(!best)continue
    const {box,cx,cy,a,b}=best
    occupied.push(box)
    leaders.push([a,b])
    links+='<line x1="'+x+'" y1="'+y+'" x2="'+b[0]+'" y2="'+b[1]+'" stroke="'+(edge?'#ffce64':'#a9c7e0')+'" stroke-width="1.2"/>'
    names+='<text text-anchor="middle" '+(edge?'style="fill:#ffce64" ':'')+'x="'+cx+'" y="'+(cy+5)+'">'+esc(k)+'</text>'
  }
  return links+names
}
// A DCT can be plotted by coordinates. An airway needs a published relationship.
function onwardLink(end,w,b){
  if(typeof regions==='undefined'||!boundaryFixes.has(end)||own(points,b))return
  const candidates=[]
  for(const [country,region] of Object.entries(regions)){
    const {fixes,chains,reference}=region
    if(!own(fixes,b))continue
    if(w==='DCT'){
      const [lat,lon]=points[end], [y,x]=fixes[b]
      if(Math.hypot(lat-y,(lon-x)*Math.cos(lat*Math.PI/180))<8)
        candidates.push({country,fixes,line:[end,b]})
      continue
    }
    for(const [id,seq] of chains){
      if(id!==w||seq[0]!==end||!seq.includes(b))continue
      const line=seq.slice(0,seq.indexOf(b)+1)
      if(line.slice(1).every(k=>own(fixes,k)&&!boundaryFixes.has(k)))
        candidates.push({country,fixes,line,reference})
    }
  }
  if(candidates.length===1)return candidates[0]
}
function nextForeignFix(t,exits){
  if(typeof regions==='undefined')return
  const choices=[]
  for(const [end,x] of exits||[]){
    if(!x.inferred||x.ambiguous)continue
    const link=onwardLink(end,x.w,x.b)
    const uk=path(t[x.i-1],x.w,end)
    if(link&&uk)choices.push({end,w:x.w,b:x.b,...link,uk})
  }
  for(let i=0;i+2<t.length;i++){
    const [end,w,b]=t.slice(i,i+3)
    const link=onwardLink(end,w,b)
    if(link)choices.push({end,w,b,...link})
  }
  if(choices.length===1)return choices[0]
}
function plot({legs,t,exits},proposal){
  const link=nextForeignFix(t,exits)
  const extension=link?[...(link.uk||[]).slice(0,-1),...link.line]:[]
  const extra=proposal?.legs??[]
  const keys=t.concat(proposal?.t??[]).filter(x=>own(points,x))
  if(!keys.length)return '<p>No UK fixes to plot.</p>'
  // Apply the same local longitude scale to coast, airspace and routes.
  const lonScale=Math.cos(keys.reduce((sum,k)=>sum+points[k][0],0)/keys.length*Math.PI/180)
  if(link)keys.push(link.end,link.b)
  const xy=k=>{
    const [lat,lon]=points[k]??link.fixes[k]
    return [lon*lonScale,-lat]
  }
  const coords=[...keys,...extension,...legs.concat(extra).flatMap(l=>l.line)].map(xy)
  function axis(i){
    const v=coords.map(c=>c[i]),a=Math.min(...v),b=Math.max(...v)
    return [(a+b)/2,b-a]
  }
  const [cx,dx]=axis(0),[cy,dy]=axis(1),scale=Math.min(390/dx,230/dy,100)
  function pos(k){
    const [x,y]=xy(k)
    return [250+(x-cx)*scale,150+(y-cy)*scale]
  }
  const line=arr=>arr.map(k=>pos(k).join(',')).join(' ')
  let svg='<svg viewBox="0 0 500 300" role="img" aria-label="UK airway plot, north up"><defs><clipPath id="box"><rect x="-500" width="1500" height="300"/></clipPath></defs><g clip-path="url(#box)">'
  const layer='translate('+(250-cx*scale)+' '+(150-cy*scale)+') scale('+(lonScale*scale/10000)+' '+(-scale/10000)+')'
  if(mapData)svg+='<path transform="'+layer+'" fill="#1e3641" stroke="#628d98" stroke-width="1" vector-effect="non-scaling-stroke" d="'+mapData.land+'"/>'
  for(const pair of Object.values(ways).flat()){
    const [x,y]=pos(pair[0])
    if(x>-300&&x<800&&y>-300&&y<600)svg+='<polyline stroke="#4d748b" opacity=".32" points="'+line(pair)+'"/>'
  }
  if(currentBorder)svg+='<path transform="'+layer+'" fill="none" stroke="#edb951" stroke-width="1.5" stroke-dasharray="5 4" vector-effect="non-scaling-stroke" d="'+mapData.border+'"/>'
  for(const l of extra){
    svg+='<polyline fill="none" stroke="#d49aff" stroke-width="6" stroke-linejoin="round" stroke-dasharray="'+(l.state==='ok'?'12 5':'3 5')+'" points="'+line(l.line)+'"/>'
  }
  for(const l of legs)svg+='<polyline fill="none" stroke-width="3" stroke="'+(l.published==='FRA'?'#85bdff':l.sectionReview?'#f4c175':l.published==='DCT'?'#60e4c4':({ok:'#60e4c4',bad:'#ff8686',skip:'#f4c175',fra:'#85bdff'})[l.state])+'" '+(l.state==='ok'?'':'stroke-dasharray="7 5"')+' points="'+line(l.line)+'"/>'
  if(link)svg+='<polyline fill="none" stroke="#f4c175" stroke-width="2" stroke-dasharray="3 4" points="'+line(extension)+'"/>'
  const marked=new Set([...keys,...legs.concat(extra).flatMap(l=>l.line)].filter(k=>boundaryFixes.has(k)))
  const fixes=[...new Set([...marked,...keys])].map(k=>{
    const [x,y]=pos(k)
    return {k,x,y,edge:marked.has(k)}
  })
  const tracks=legs.concat(extra).flatMap(l=>l.line.slice(1).map((k,i)=>[pos(l.line[i]),pos(k)]))
  for(let i=1;i<extension.length;i++)tracks.push([pos(extension[i-1]),pos(extension[i])])
  svg+=waypointLabels(fixes,tracks)
  for(const {k,x,y,edge} of fixes){
    svg+=edge?'<path class="boundary-fix" transform="translate('+x+' '+y+')" d="M0 -7 L7 0 0 7 -7 0Z" fill="#ffce64" stroke="#091625" stroke-width="2"><title>'+esc(k)+' · UK FIR boundary</title></path>':
      '<circle fill="white" cx="'+x+'" cy="'+y+'" r="4"/>'
  }
  const legend=proposal?'<div class="proposal">'+(extra.length?'Proposed route · dashed airway, dotted unchecked link':'Too few known fixes to draw this alternative')+'</div>':''
  const borderLegend=currentBorder?'<div class="boundary-key">◆ UK FIR boundary'+(marked.size?' · '+[...marked].map(esc).join(', '):'')+'</div>':'<div class="skip">FIR map unavailable for this cycle</div>'
  const onward=link?'<div class="muted">'+(exits?.get(link.end)?.confirmed?'UK exit on filed airway · ':link.uk?'Inferred UK exit · ':'')+esc(link.w+' · '+link.line.join(' → '))+
    ' · '+esc(link.country)+(link.w==='DCT'?' · Direct leg unchecked':link.reference?' · Route reference only · verify current airway, direction and levels':' · Airway sequence found · direction and levels unchecked')+'</div>':''
  return svg+'</g></svg>'+borderLegend+onward+legend+'<div class="muted">North up · <span>Connected</span> / <span class="fra">FRA</span> / <span class="bad">Gap</span> / <span class="skip">Unchecked link</span></div>'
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
function routeComparison(standard,end,filed,crossing,comparison){
  const {added,removed,differences}=comparison??comparisonTokens(standard,end,filed,crossing)
  function highlight(text,indices){
    let k=0
    return (text||'').split(/(\s+)/).map(word=>{
      if(!word.trim()||!indices.has(k++))return esc(word)
      const base=word.split('/')[0]
      return '<mark>'+esc(base)+'</mark>'+esc(word.slice(base.length))
    }).join('')
  }
  return {standard:highlight(standard,added),filed:highlight(filed,removed),differences}
}
function standardLine(s,end,index,filed,crossing,comparisonResult){
  const diff=routeComparison(standardRoute(s,end),end,filed,crossing,comparisonResult)
  const full=fullRoute(s,end,filed,crossing)
  const count=Number.isFinite(diff.differences)?diff.differences:'—'
  const compare=filed?.trim()?'<button class="compare" title="Hold to compare · blue = SRD only · amber = filed only" aria-pressed="false">Compare ('+count+')</button>':''
  const original=compare?'<span class="route-label filed">Filed:</span><code class="filed">'+diff.filed+'</code>':''
  const combined=full?'<span class="route-label">Full:</span><code class="full-route">'+esc(full)+'</code>':''
  const hint=(full&&s.includes('<FRA>')?'<div class="muted">Full copy uses DCT for &lt;FRA&gt; · verify direct routing</div>':'')+
    (full&&crossing?.inferred?'<div class="skip">Inferred join · verify '+esc([end,crossing.w,crossing.b].join(' '))+'</div>':'')
  const active=index===overlay
  const toggle=index===undefined?'':'<button class="proposal" data-index="'+index+'" aria-pressed="'+active+'">'+(active?'Hide route':'Show route')+'</button>'
  return '<div class="standard"><span class="route-label">SRD:</span><code>'+diff.standard+'</code>'+original+combined+'<div class="route-actions">'+
    '<button class="copy" aria-live="polite">Copy SRD</button>'+(full?'<button class="copy" data-full="true" aria-live="polite">Copy Full</button>':'')+
    compare+toggle+(index===undefined?'':'<button class="try-route" data-index="'+index+'">Test</button>')+'</div></div>'+hint
}
let comparison=null,refreshPending=false
function beginComparison(button,input){
  if(comparison)return
  comparison={button,input}
  button.setAttribute('aria-pressed','true')
  button.closest('.standard').classList.add('comparing')
}
function endComparison(input){
  if(!comparison||comparison.input!==input)return
  const {button}=comparison
  comparison=null
  button.setAttribute('aria-pressed','false')
  button.closest('.standard')?.classList.remove('comparing')
  if(refreshPending)render()
}
const panelEvents=$('detail')
panelEvents.onpointerdown=e=>{
  if(e.button!==0||!e.target.matches('button.compare'))return
  e.target.setPointerCapture(e.pointerId)
  beginComparison(e.target,e.pointerId)
}
panelEvents.onpointerup=panelEvents.onpointercancel=panelEvents.onlostpointercapture=e=>endComparison(e.pointerId)
panelEvents.onkeydown=e=>{
  if(!e.target.matches('button.compare')||![' ','Enter'].includes(e.key))return
  e.preventDefault()
  if(!e.repeat)beginComparison(e.target,e.key)
}
panelEvents.onkeyup=e=>endComparison(e.key)
panelEvents.onfocusout=e=>{
  if(e.target===comparison?.button&&typeof comparison.input==='string')endComparison(comparison.input)
}
globalThis.addEventListener?.('blur',()=>endComparison(comparison?.input))
panelEvents.oncontextmenu=e=>{if(e.target.matches('button.compare'))e.preventDefault()}
$('detail').onclick=async ({target})=>{
  if(target.matches('button.try-route')){openTrial(target.dataset.index);return}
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
  const selector=target.dataset.full?'code.full-route':'code'
  const code=target.closest('.standard').querySelector(selector), label=target.textContent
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
function filterStandards(input){
  const terms=input.value.trim().toUpperCase().split(/\s+/).filter(Boolean)
  const rows=$('detail').querySelectorAll('.srd-entry')
  let count=0
  rows.forEach((entry,i)=>{
    const [end,s,lo,hi,,notes]=previousOptions[i]
    const text=[s,end,entry.dataset.stars,lo,hi,notes].join(' ').toUpperCase()
    entry.hidden=!terms.every(term=>text.includes(term))
    if(!entry.hidden)count++
  })
  input.previousElementSibling.textContent='Standard routes · '+(terms.length?count+' / ':'')+rows.length
  $('srd-empty').hidden=!!count
}
panelEvents.oninput=e=>{
  if(e.target.id==='srd-search')filterStandards(e.target)
}
let profileOpen=false
try{profileOpen=localStorage.getItem('ground.profile')==='on'}catch{}
panelEvents.addEventListener?.('toggle',event=>{
  if(event.target.id!=='flight-profile'||!event.target.isConnected)return
  profileOpen=event.target.open
  try{localStorage.setItem('ground.profile',profileOpen?'on':'off')}catch{}
},true)

const phaseInput=$('phase-miles')
if(phaseInput){
  phaseInput.value=phaseMiles
  phaseInput.onchange=()=>{
    if(!phaseInput.value||!phaseInput.checkValidity()){phaseInput.value=phaseMiles;return}
    phaseMiles=Number(phaseInput.value)
    try{localStorage.setItem('ground.phaseMiles',String(phaseMiles))}catch{}
    render()
  }
}
function verticalProfile(c,f){
  if(!c.legs.length)return ''
  const segments=[]
  for(const leg of c.legs){
    const rules=leg.state==='ok'?airwayRules(leg.w,leg.line):[]
    leg.line.slice(1).forEach((end,i)=>{
      const rule=rules[i]
      const conflict=leg.vertical?.phase?leg.vertical:rule&&assess([rule],leg.level)
      segments.push({start:leg.line[i],end,published:leg.published,routeChange:leg.routeChange,bypass:leg.bypass,sectionReview:leg.sectionReview,
        first:i===0?c.fraPoints?.get(leg.fromIndex):null,
        last:i===leg.line.length-2?c.fraPoints?.get(leg.toIndex):null,airway:rule?leg.w:
        leg.state==='fra'?'FRA':leg.state==='bad'?'Gap':leg.w==='DCT'?'DCT':'Unchecked',
        level:leg.level,bands:rule?.bands||[],conflict})
    })
  }
  const endpoint=c.matches[0]?.[0]
  const rows=c.matches.filter(r=>r[0]===endpoint)
  const common=index=>{
    const value=rows[0]?.[index]
    return Number.isFinite(value)&&rows.every(r=>r[index]===value)?value:null
  }
  const floor=common(2),cap=common(3)

  const left=43,width=Math.max(600,80+segments.length*122),step=(width-left-35)/segments.length
  const top=Math.max(250,...segments.map(s=>s.level||0),...segments.flatMap(s=>s.bands.map(b=>b.hi)))
  const ceiling=Math.ceil((top+20)/50)*50
  const y=fl=>222-190*fl/ceiling
  const x=i=>left+step*i
  const text=(a,b,label,color='#b3c7da',anchor='middle')=>
    '<text x="'+a+'" y="'+b+'" text-anchor="'+anchor+'" style="fill:'+color+'">'+esc(label)+'</text>'
  const line=(a,b,d,e,color,weight=1,dash='')=>
    '<line x1="'+a+'" y1="'+b+'" x2="'+d+'" y2="'+e+'" stroke="'+color+'" stroke-width="'+weight+'" stroke-dasharray="'+dash+'"/>'
  const showFra=segments.some(s=>s.first||s.last)
  let svg='<svg viewBox="0 0 '+width+' '+(showFra?304:273)+'" style="min-width:'+width+'px" role="img" aria-label="Filed level, directional airway bands and distances in nautical miles by waypoint">'+text(21,19,'FL')
  for(let fl=0;fl<=ceiling;fl+=ceiling>550?100:50){
    svg+=text(left-8,y(fl)+4,fl,'#93aabe','end')+line(left,y(fl),x(segments.length),y(fl),'#25394d')
  }
  const endIndex=endpoint===f.arrival?segments.length:segments.findIndex(s=>s.end===endpoint)+1
  const climbFix=c.departureReview?.climbFix
  const floorStart=climbFix?segments.findIndex(s=>s.end===climbFix)+1:0
  const limits=[]
  if(endIndex){
    svg+='<defs><pattern id="outside-srd" width="9" height="9" patternUnits="userSpaceOnUse"><path d="M0 9L9 0" stroke="#ffc570" stroke-opacity=".28"/></pattern></defs>'
    const hatch=(low,high,name,bound,start=0)=>{
      if(high<=low)return
      svg+='<rect x="'+x(start)+'" y="'+y(high)+'" width="'+(x(endIndex)-x(start))+'" height="'+(y(low)-y(high))+'" fill="url(#outside-srd)"/>'
      limits.push({name,bound,start})
    }
    if(floor)hatch(0,Math.min(floor,ceiling),'min',floor,floorStart)
    if(cap)hatch(cap,ceiling,'max',cap)
  }
  const colors={odd:'#82caff',even:'#baabff'}
  segments.forEach((s,i)=>{
    const mid=x(i)+step/2
    const heading=s.published?'SRD '+s.published:s.airway
    svg+=text(mid,19,heading,s.sectionReview?'#ffc570':s.published?'#60e4c4':s.bypass?'#ffc570':'#e4f1ff')
    if(s.routeChange)svg+=text(mid,34,'SRD '+s.routeChange,'#ffc570')
    if(s.bypass)svg+=text(mid,s.level!=null&&y(s.level)<58?85:34,'Bypass '+s.bypass[0]+(s.bypass.length>1?' +'+(s.bypass.length-1):''),'#ffc570')
    svg+=line(x(i),26,x(i),227,'#466177',1,'3 4')
    for(const {lo,hi,series} of s.bands){
      const active=s.level!=null&&s.level>=lo&&s.level<=hi
      const dim=s.level!=null&&!active
      const color=colors[series],h=Math.max(2,y(lo)-y(hi))
      const label=series.toUpperCase()+' '+lo+'–'+hi
      svg+='<rect x="'+(x(i)+3)+'" y="'+y(hi)+'" width="'+(step-6)+'" height="'+h+'" fill="'+color+'" class="band-'+(active?'active':dim?'dim':'neutral')+'" fill-opacity="'+(active ? 0.28:dim ? 0.06:.18)+'" stroke="'+color+'" stroke-width="'+(active?1.8:1)+'" stroke-opacity="'+(active?1:dim ? 0.35:.65)+'"><title>'+esc(s.start+' → '+s.end+' · '+label)+'</title></rect>'
      if(h>15){
        const baseline=y(hi)+13
        const bottom=y(lo)-5
        const pos=s.level!=null&&Math.abs(y(s.level)-baseline)<23?bottom:baseline
        if(s.level==null||Math.abs(y(s.level)-pos)>12)svg+=text(mid,pos,label,dim?'#899bb1':color)
      }
    }
    if(!s.bands.length&&!s.published&&!s.bypass&&!(s.first&&s.last))svg+=text(mid,65,'No band')
    svg+=text(x(i),243,s.start,boundaryFixes.has(s.start)?'#ffce64':'#e4f1ff')
  })
  svg+=line(x(segments.length),26,x(segments.length),227,'#466177',1,'3 4')
  svg+=text(x(segments.length),243,segments.at(-1).end,boundaryFixes.has(segments.at(-1).end)?'#ffce64':'#e4f1ff')
  for(const {bound,start} of limits)if(bound<=ceiling)svg+=line(x(start),y(bound),x(endIndex),y(bound),'#ffc570',1.6,'6 4')
  segments.forEach((s,i)=>{
    if(s.level==null)return
    const bad=(i<endIndex&&((cap&&s.level>cap)||(floor&&i>=floorStart&&s.level<floor)))||s.conflict?.direction||s.conflict?.series
    const color=bad?'#ff8589':i<floorStart||s.sectionReview?'#ffc570':s.published||s.conflict?.state==='ok'?'#60e4c4':'#ffc570'
    const prev=segments[i-1]?.level
    if(prev!=null&&prev!==s.level)svg+=line(x(i),y(prev),x(i),y(s.level),color,2)
    const phase=s.conflict?.phase
    if(phase)svg+='<g><title>'+esc(s.conflict.text)+'</title>'
    svg+=line(x(i),y(s.level),x(i+1),y(s.level),color,3,phase?'8 3':'')
    if(phase)svg+=text(x(i)+step/2,33,phase==='departure climb'?'Climb?':'Descent?','#ffc570')+'</g>'
    svg+='<circle cx="'+x(i)+'" cy="'+y(s.level)+'" r="3.5" fill="'+color+'"/>'
    if(s.level!==prev)svg+=text(x(i)+step/2,y(s.level)-8,showLevel(s.level),color)
  })
  svg+=text(left-8,262,'Leg','#93aabe','end')
  segments.forEach((s,i)=>{
    const known=s.airway!=='Gap'&&s.airway!=='Unchecked'
    const nm=known?distanceNM(s.start,s.end):null
    const color=s.conflict?.phase?'#ffc570':'#bdd8ef'
    svg+=text(x(i)+step/2,262,nm===null?'—':nm.toFixed(1)+' NM',color)
  })
  if(showFra){
    svg+=text(left-8,280,'FRA','#93aabe','end')
    function pointLabel(p,i){
      if(!p)return
      const color={bad:'#ff8589',skip:'#ffc570',ok:'#60e4c4',info:'#a9ceff'}[p.state]
      svg+='<g><title>'+esc(p.fix+' · '+(p.note||p.roles))+'</title>'+
        text(x(i),280,p.role,color)+
        (p.limit?text(x(i),296,p.limit,color):'')+'</g>'
      if(p.level&&p.state!=='ok')svg+='<circle cx="'+x(i)+'" cy="'+y(p.level)+'" r="6" fill="#091625" stroke="'+color+'" stroke-width="2.5"/>'
    }
    pointLabel(segments[0].first,0)
    segments.forEach((s,i)=>pointLabel(s.last,i+1))
  }
  return '<details id="flight-profile"'+(profileOpen?' open':'')+'><summary>Vertical profile</summary>'+
    '<div class="profile-scroll">'+svg+'</svg></div>'+
    '<div class="muted">Filed levels · <span>Checked</span> / <span class="bad">Conflict</span> / <span class="skip">Review</span>'+
    (limits.length?' · <span class="skip">Hatching outside '+limits.map(l=>esc(endpoint)+' SRD '+l.name+' '+showLevel(l.bound)+(l.start?' from '+esc(climbFix)+' · Review departure level before '+esc(climbFix):'')).join(' / ')+'</span>':'')+
    (segments.some(s=>s.published)?'<br>SRD FRA / DCT · Published routing only · No airway level band inferred':'')+
    (segments.some(s=>s.conflict?.phase)?'<br>Dashed amber · Possible climb or descent · Review cruise parity':'')+
    (showFra?'<br>FRA roles · D departure · I intermediate · A arrival · E entry · X exit · Rings mark levels to check':'')+
    '<br>Leg = distance between fixes · — = unknown<br>Bright outline = band containing filed level · Equal spacing by fix · Cruise bands only · No climb or descent model</div></details>'
}
// Test drafts are deliberately separate from live plans and acceptance records.
let displayedFlight,trial
const trialKey=(p,f)=>JSON.stringify([p.callsign,p.cid,p.logon_time,f.departure,f.arrival,f.route,f.altitude,f.flight_rules])
function openTrial(index){
  if(!displayedFlight)return
  const {p,f,c}=displayedFlight
  trial={base:{...f},key:trialKey(p,f)}
  const row=previousOptions[index]
  let route=f.route||'',hint=''
  if(row){
    const [end,s]=row
    const join=c.exits.get(end)
    const full=end===f.arrival?'':fullRoute(s,end,route,join)
    route=full||(end===f.arrival?s:standardRoute(s,end)).replaceAll('<FRA>','DCT')
    hint='SRD proposal · Check procedure names, direct legs and any speed or level changes omitted from the replacement.'
    if(end!==f.arrival&&!full)hint+=' Only the route to '+end+' is included. Add the onward route.'
    if(join?.inferred&&full)hint+=' Verify inferred join at '+end+'.'
  }
  $('trial-copy').textContent='Copy proposed route'
  $('trial-title').textContent='Test changes · '+p.callsign+' · '+f.departure+' → '+f.arrival
  $('trial-original').textContent='Filed · '+cruise(f.altitude,f.flight_rules)+' · '+c.status
  $('trial-source').textContent=f.route||'No filed route'
  $('trial-warning').textContent=''
  $('trial-hint').textContent=hint
  $('trial-route').value=route
  $('trial-level').value=flightLevel(f.altitude,f.flight_rules)??''
  $('trial').showModal()
  $('trial').scrollTop=0
  $('trial-level').select()
  testDraft()
}
function testDraft(){
  if(!trial)return
  const raw=$('trial-level').value.trim().toUpperCase()
  const route=$('trial-route').value.trim().toUpperCase().replace(/\s+/g,' ')
  const level=/^(?:FL|F)?\d{2,3}$/.test(raw)?Number(raw.replace(/^FL?/,'')):/^\d{4,5}$/.test(raw)?Number(raw)/100:NaN
  const result=$('trial-result')
  $('trial-copy').disabled=true
  if(!Number.isInteger(level)||level<10||level>660||!route||route.split(' ').length>250){
    result.textContent='Enter a flight level from 010 to 660 (e.g. 350 or 35000 ft as digits) and a route of up to 250 words.'
    return
  }
  const f={...trial.base,altitude:String(level*100),route}
  const c=check(f)
  trial.route=route
  $('trial-copy').disabled=false
  const html=assessment(c,f,null)
  result.innerHTML='<h3>Proposed · '+showLevel(level)+'</h3>'+html.replaceAll('id="box"','id="trial-box"').replaceAll('url(#box)','url(#trial-box)').replaceAll('outside-srd','trial-outside-srd').replaceAll('id="flight-profile"','id="trial-profile"').replaceAll('id="fra-notes"','id="trial-fra"').replaceAll('id="rad"','id="trial-rad"').replaceAll('Filed FL','Proposed FL').replaceAll('filed FL','proposed FL').replaceAll('Filed levels','Proposed levels')
}
$('trial-inputs').oninput=()=>{
  $('trial-result').textContent='Draft changed · Check again to update the result.'
  $('trial-copy').disabled=true
  $('trial-copy').textContent='Copy proposed route'
}
$('trial-inputs').onsubmit=e=>{e.preventDefault();testDraft()}
$('trial-reset').onclick=()=>{
  $('trial-level').value=flightLevel(trial.base.altitude,trial.base.flight_rules)??''
  $('trial-route').value=trial.base.route||''
  $('trial-hint').textContent=''
  $('trial-copy').textContent='Copy proposed route'
  testDraft()
}
$('trial-copy').onclick=async()=>{
  try{await navigator.clipboard.writeText(trial.route);$('trial-copy').textContent='Copied'}
  catch{$('trial-route').select();$('trial-copy').textContent='Press Ctrl+C'}
}
$('trial').onclose=()=>{trial=null;$('trial-result').textContent=''}

function assessment(c,f,proposal){
  const onward=nextForeignFix(c.t,c.exits)
  const exitMessage=onward?.uk?'UK exit inferred on '+onward.w+' via '+onward.end+' to '+onward.b+' · Review routing and restrictions.':c.exitNote
  return '<b class="'+tone(c.status)+'">'+c.status+'</b> · '+(c.transition?esc(c.transition):c.reasons.length?c.reasons.map(esc).join('<br>'):c.matches.length?'SRD routing matches to '+esc(c.matches[0][0]):c.deviation?'<span class="skip">'+esc(c.deviation)+'</span>':'No SRD match found')+
    (c.changes.length?'<div class=muted>Level changes · '+c.changes.map(x=>esc(x.fix)+' → '+showLevel(x.level)).join(' · ')+'</div>':'')+plot(c,proposal)+verticalProfile(c,f)+'<h3>UK airway check</h3>'+
    (c.fraPoints.size?'<details id="fra-notes"><summary>FRA waypoints · ENR 4.4</summary>'+[...c.fraPoints.values()].map(p=>
      '<div class="'+p.state+'">'+esc(p.fix+' · '+p.roles+' · '+(p.note||'No FRA level remark')+(p.text?' · '+p.text.slice(p.fix.length+3):''))+'</div>').join('')+'</details>':'')+
    (c.legs.some(l=>l.published)?'<div class="muted">Published SRD sections remain subject to RAD restrictions and current airspace availability.</div>':'')+
    (exitMessage?'<p class="skip">'+esc(exitMessage)+'</p>':'')+
    (c.legs.map(l=>'<div class="'+(l.vertical?.state||(l.sectionReview?'skip':l.published?'ok':l.state))+'">'+esc(l.line[0]+' → '+l.line.at(-1)+' ('+l.w+')')+(l.level==null?' · Level unknown':' · Filed '+showLevel(l.level))+(l.vertical?.range?' · '+esc(l.vertical.range):'')+' · '+esc((l.vertical?.text&&l.sectionText?l.sectionText+' · '+l.vertical.text:l.vertical?.text||l.sectionText)||({bad:'No connected path on this airway',skip:l.w==='DCT'?'Verify direct routing eligibility':'Unchecked',fra:'FRA · verify airspace and level restrictions'})[l.state])+'</div>').join('')||'No testable legs')+
    (c.unknown.length?'<p class="skip">Unresolved or outside coverage · '+esc(c.unknown.join(' '))+'</p>':'')+radPanel(f,c)
}
function detail(p,f,c,expanded=new Set()){
  displayedFlight={p,f,c}
  const matched=new Set(c.matches)
  // Keep the first original row for validation, open notes and overlay identity.
  const groups=new Map()
  for(const row of c.displayOptions){
    const [end,route,lo,hi,star,...rest]=row
    const key=JSON.stringify([end,route,lo,hi,...rest])
    if(!groups.has(key))groups.set(key,{row,stars:new Set()})
    if(star)groups.get(key).stars.add(star)
  }
  const entries=[...groups.values()]
  const options=entries.map(entry=>entry.row)
  const flight=JSON.stringify([p.callsign,p.cid,f.departure,f.arrival,f.route])
  if(overlayFlight!==flight){overlay=-1;expanded=new Set()}
  else if(overlay>=0)overlay=options.indexOf(previousOptions[overlay])
  previousOptions=options
  overlayFlight=flight
  const row=options[overlay]
  const proposal=row?check({route:row[0]===f.arrival||own(airports,row[0])?row[1]:standardRoute(row[1],row[0])}):null
  return '<h2>'+esc(p.callsign)+' · '+esc(f.departure||'—')+' → '+esc(f.arrival||'—')+'</h2>'+
    esc(p.name)+' · CID '+esc(p.cid)+' · '+esc(f.aircraft_short||f.aircraft||'Unknown type')+' · '+p.groundspeed+' kt'+pilotInfo(p,true)+
    '<div class="review-row"><h3>Filed route · '+esc(f.flight_rules||'—')+' · '+esc(cruise(f.altitude,f.flight_rules))+'</h3>'+
    (reviews().has(reviewKey(p,f))?'<strong class="accepted">✓ Accepted</strong>':'')+
    '</div><code>'+esc(f.route||'No filed route')+'</code>'+
    '<div class="route-actions">'+reviewButton(p,f)+'<button class="try-route">Test changes</button></div>'+
    assessment(c,f,proposal)+
    '<div class="srd-heading"><h3>Standard routes · '+options.length+'</h3>'+
    (options.length?'<input id="srd-search" type="search" placeholder="Filter routes…" aria-label="Filter standard routes" autocomplete="off">':'')+
    '</div><p id="srd-empty" class="muted" hidden>No standard routes match this search.</p>'+
    (options.map((row,index)=>{
      const [end,s,lo,hi]=row
      const stars=entries[index].stars
      const starText=esc([...stars].join(', ')||'—')
      const range=c.bands.get(row),series=c.seriesIssues.get(row)||c.alternativeIssues.get(row)
      const band=series&&range.state==='bad'&&range.text!==series.text?{state:'bad',text:range.text+' · '+series.text}:series||range
      const label=matched.has(row)?(band.state==='ok'?'<span>Filed match</span>':range.phase&&!series?'Filed match (review)':range.climbFix&&!series?'Filed match (departure review)':'Filed match (routing only)') :row===c.equivalent?'<span class="skip">Equivalent track (DCT)</span>':'Alternative'
      return '<div class="srd-entry" data-stars="'+starText+'">'+standardLine(s,end,matched.has(row)?undefined:index,f.route,c.exits.get(end),c.comparisons.get(row))+'<div class="muted srd-summary">'+label+' · To '+esc(end)+' · '+esc(lo)+'–'+esc(hi)+(stars.size>1?' · STARs ':' · STAR ')+starText+' · <span class="'+band.state+'">'+esc(band.text)+'</span></div>'+remarks(row[5],index,expanded.has(row))+'</div>'
    }).join('')||'No matching entry or airport pair')
}
function cruise(value,rules){
  if(shortLevel(String(value??"").trim(),rules))return showLevel(Number(value))
  const raw=String(value??'').trim()
  return /^\d+$/.test(raw)?Number(raw).toLocaleString('en-GB')+' ft':raw||'—'
}
function render(){
  comparison=null
  refreshPending=false
  // Keep the SRD row itself so a level change can reorder the alternatives.
  const expanded=new Set(Array.from($('detail').querySelectorAll('details[open][data-row]'),
    el=>previousOptions[el.dataset.row]))
  const q=$('search').value.toUpperCase().trim()
  const examples=['UMLAT T418 WELIN T420 ELVOS','UMLAT T418 ELVOS',''].map((route,i)=>({
    cid:i+1,callsign:'TEST'+(i+1),name:'Example pilot',groundspeed:0,
    transponder:['0042','2000','7000'][i],
    exampleRating:['PPL','IR','Basic Member'][i],exampleMinutes:[74,18,6][i],
    flight_plan:route?{route,assigned_transponder:'0042',departure:'EGLL',arrival:'EGCC',aircraft_short:'A320',flight_rules:'I',altitude:'18000'}:null
  }))
  const airport=$('airport').value,departures=$('scope').value!=='all'
  const traffic=demo?examples:pilots.filter(p=>onGround(p,airport))
  if(!demo&&stamp&&!error)trackGround(airport,traffic)
  const unmovedOnly=$('movement-filter').value==='unmoved'
  const counts=[]
  const scoped=departures?traffic.filter(p=>p.flight_plan?.departure?.trim().toUpperCase()===airport):traffic
  if(departures)counts.push('Departures '+scoped.length)
  let eligible=scoped
  if(unmovedOnly){
    let alerts=0
    eligible=scoped.filter(p=>{
      if(!hasMoved(p))return true
      if(squawk(p).state!=='bad')return false
      alerts++
      return true
    })
    counts.push('Not moved '+(eligible.length-alerts)+(alerts?' + '+alerts+' squawk alert'+(alerts===1?'':'s'):''))
  }
  const rows=eligible.filter(p=>{
    const f=p.flight_plan||{}
    return [p.callsign,p.name,p.cid,f.departure,f.arrival].join(' ').toUpperCase().includes(q)
  }).sort((a,b)=>a.callsign.localeCompare(b.callsign))
  if(!rows.some(p=>p.callsign===selected))selected=rows[0]?.callsign
  if(q)counts.push('Search '+rows.length)
  $('count').textContent=rows.length+' of '+traffic.length+' shown'
  $('filter-counts').textContent=counts.join(' · ')
  const editing=document.activeElement
  const oldSearch=$('srd-search')
  const radOpen=new Set(Array.from($('detail').querySelectorAll('.rad details[open]'),d=>d.dataset.rule))
  const fraOpen=$('fra-notes')?.open
  const profileScroll=$('detail').querySelector?.('.profile-scroll')?.scrollLeft
  const oldFlight=overlayFlight
  const detailScroll=$('detail').scrollTop
  const scroll=$('list').scrollTop
  displayedFlight=null
  $('list').replaceChildren()
  $('detail').textContent=rows.length?'':q||unmovedOnly&&traffic.length?'No matching traffic.':error?'Feed unavailable. Examples are in About & help.':!stamp?'Waiting for traffic…':departures?'No filed departures detected on the ground.':'No estimated ground traffic.'
  for(const p of rows){
    const f=p.flight_plan||{},c=check(f),b=document.createElement('button')
    const done=reviews().has(reviewKey(p,f))
    b.innerHTML='<div class="row"><b>'+esc(p.callsign)+'</b>'+esc(f.aircraft_short)+' → '+esc(f.arrival||'—')+'<small class="'+(done?'ok':tone(c.status))+'">'+c.status+(done?' · ✓ Accepted':'')+'</small></div><div class="muted">'+esc(p.name)+' · '+esc(p.cid)+' · Cruise '+esc(cruise(f.altitude,f.flight_rules))+'</div>'+pilotInfo(p)+groundInfo(p)+'<code>'+esc(f.route||'No filed route')+'</code>'

    if(selected===p.callsign){
      b.className='active'
      $('detail').innerHTML=detail(p,f,c,expanded)
      if(oldFlight===overlayFlight){
        for(const d of $('detail').querySelectorAll('.rad details'))d.open=radOpen.has(d.dataset.rule)
        if(fraOpen&&$('fra-notes'))$('fra-notes').open=true
        const profile=$('detail').querySelector?.('.profile-scroll')
        if(profile&&profileScroll)profile.scrollLeft=profileScroll
      }
      const input=$('srd-search')
      if(input&&oldSearch&&oldFlight===overlayFlight){
        input.value=oldSearch.value
        if(input.value)filterStandards(input)
        if(editing===oldSearch){
          input.focus({preventScroll:true})
          input.setSelectionRange(oldSearch.selectionStart,oldSearch.selectionEnd)
        }
        $('detail').scrollTop=detailScroll
      }
    }
    b.onclick=()=>{selected=p.callsign;render()}
    const card=trafficCard(p,b)
    $('list').append(card)
    if(editing?.noteKey===noteKey(p)){
      const box=card.lastElementChild
      box.focus({preventScroll:true})
      box.setSelectionRange(editing.selectionStart,editing.selectionEnd,editing.selectionDirection)
      box.scrollTop=editing.scrollTop
    }
  }
  if(trial){
    const current=rows.find(p=>p.callsign===selected)
    $('trial-warning').textContent=current&&trialKey(current,current.flight_plan||{})===trial.key?'':'Live flight changed or left the list. This preview uses the original snapshot. Close and reopen to refresh.'
  }
  $('report').disabled=!displayedFlight?.f.route?.trim()
  $('list').scrollTop=scroll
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
  statusLine()
  // Keep the captured button in the DOM until the controller releases it.
  if(comparison&&!demo)refreshPending=true
  else if(!demo)render()
}
// Use the same snapshot as the selected card. Never copy pilot identity or private notes.
function resultsReport({p,f,c}){
  const lines=[
    p.callsign+' · '+f.departure+' → '+f.arrival+' · '+(f.aircraft_short||f.aircraft||'—'),
    'Ground '+$('version').textContent+' · '+$('cycle').textContent+' · '+RAD.version,
    (demo?'Example':stamp?'Feed '+new Date(stamp).toISOString():'Feed time unavailable')+
      (error?' · Feed failed':'')+' · Terminal review '+phaseMiles+' NM',
    squawk(p).report+' · '+movement(p).label,
    'Filed '+(f.flight_rules||'—')+' · '+cruise(f.altitude,f.flight_rules)+' · raw altitude '+(f.altitude||'—'),
    f.route,
    'Result · '+c.status+(reviews().has(reviewKey(p,f))?' · Accepted locally':'')
  ]
  // Read the assessment without the identity header, visual labels or controls.
  const view=document.createElement('div')
  view.innerHTML=assessment(c,f,null)
  view.querySelectorAll('svg,#flight-profile,button').forEach(el=>el.remove())
  for(const el of view.querySelectorAll('h3,div,section,details,p'))el.prepend('\n')
  for(const br of view.querySelectorAll('br'))br.replaceWith('\n')
  for(const el of view.querySelectorAll('summary,pre,details,h3,div,p,section'))el.append('\n')
  view.querySelector('b')?.remove()
  const text=view.textContent.replace(/^\s*·\s*/,'').replace(/\n{3,}/g,'\n\n').trim()
  if(text)lines.push(text)
  const rows=$('detail').querySelectorAll('.srd-entry')
  lines.push('','Standard routes · '+rows.length)
  const notes=new Set()
  rows.forEach((entry,i)=>{
    const row=previousOptions[i]
    const count=c.comparisons.get(row)?.differences
    lines.push((i+1)+'. '+entry.querySelector('code').textContent+
      (i===overlay?' [map overlay]':'')+(Number.isFinite(count)?' · Differences '+count:''))
    lines.push(entry.querySelector('.srd-summary').textContent)
    const join=c.exits.get(row[0])
    if(join?.inferred)lines.push('Unverified join · '+[row[0],join.w,join.b].join(' '))
    if(row[5]){
      lines.push(String(row[5]))
      if(c.matches.includes(row)||i===overlay||entry.querySelector('details[open]'))
        for(const id of String(row[5]).match(/\d+/g)||[])notes.add(id)
    }
  })
  for(const id of notes)if(db.notes[id])lines.push('Note '+id+' · '+db.notes[id].join(' '))
  return lines.join('\n')
}
let reportTimer
$('report').onclick=async()=>{
  if(!displayedFlight?.f.route?.trim())return
  const text=resultsReport(displayedFlight)
  try{
    await navigator.clipboard.writeText(text)
    $('report').textContent='Results copied'
    clearTimeout(reportTimer)
    reportTimer=setTimeout(()=>$('report').textContent='Report Results',2000)
  }catch{
    $('report-text').value=text
    $('report-dialog').showModal()
    $('report-text').select()
  }
}
let previous
$('mode').onclick=()=>{
  $('help').close?.()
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
for(const id of ['scope','movement-filter']){
  const control=$(id),key='ground.'+id
  try{
    const saved=localStorage.getItem(key)
    if(saved&&Array.from(control.options).some(option=>option.value===saved))control.value=saved
  }catch{} // Keep the HTML defaults if storage is unavailable.
  control.onchange=()=>{
    try{localStorage.setItem(key,control.value)}catch{}
    render()
  }
}
$('search').oninput=render
render();poll();setInterval(poll,15000)









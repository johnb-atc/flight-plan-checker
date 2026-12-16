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
function plot({legs,t},proposal){
  const extra=proposal?.legs??[]
  const keys=t.concat(proposal?.t??[]).filter(x=>own(points,x))
  if(!keys.length)return '<p>No UK fixes to plot.</p>'
  // Apply the same local longitude scale to coast, airspace and routes.
  const lonScale=Math.cos(keys.reduce((sum,k)=>sum+points[k][0],0)/keys.length*Math.PI/180)
  const xy=k=>[points[k][1]*lonScale,-points[k][0]]
  const coords=[...keys,...legs.concat(extra).flatMap(l=>l.line)].map(xy)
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
  for(const l of legs)svg+='<polyline fill="none" stroke-width="3" stroke="'+({ok:'#60e4c4',bad:'#ff8686',skip:'#f4c175',fra:'#85bdff'})[l.state]+'" '+(l.state==='ok'?'':'stroke-dasharray="7 5"')+' points="'+line(l.line)+'"/>'
  const labels=[]
  const marked=new Set([...keys,...legs.concat(extra).flatMap(l=>l.line)].filter(k=>boundaryFixes.has(k)))
  for(const k of new Set([...marked,...keys])){
    const [x,y]=pos(k),tx=x>430?x-46:x+8
    const edge=marked.has(k)
    svg+=edge?'<path class="boundary-fix" transform="translate('+x+' '+y+')" d="M0 -7 L7 0 0 7 -7 0Z" fill="#ffce64" stroke="#091625" stroke-width="2"><title>'+esc(k)+' · UK FIR boundary</title></path>':
      '<circle fill="white" cx="'+x+'" cy="'+y+'" r="4"/>'
    const ty=[4,-12,20,-28,36].map(d=>d+y).find(v=>v>12&&v<297&&!labels.some(([a,b])=>Math.abs(tx-a)<48&&Math.abs(v-b)<15))
    if(ty){labels.push([tx,ty]);svg+='<text '+(edge?'style="fill:#ffce64" ':'')+'x="'+tx+'" y="'+ty+'">'+esc(k)+'</text>'}
  }
  const legend=proposal?'<div class="proposal">'+(extra.length?'Proposed route · dashed airway, dotted unchecked link':'Too few known fixes to draw this alternative')+'</div>':''
  const borderLegend=currentBorder?'<div class="boundary-key">◆ UK FIR boundary'+(marked.size?' · '+[...marked].map(esc).join(', '):'')+'</div>':'<div class="skip">FIR map unavailable for this cycle</div>'
  return svg+'</g></svg>'+borderLegend+legend+'<div class="muted">North up · <span>Connected</span> / <span class="fra">FRA</span> / <span class="bad">Gap</span> / <span class="skip">Unchecked link</span></div>'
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
function routeComparison(standard,end,filed,crossing){
  const result={standard:esc(standard),filed:esc(filed||''),differences:Infinity}
  if(!filed?.trim())return result
  const raw=tokens(filed),plan=profile(filed).t
  const offset=raw[0]===plan[0]?0:1
  const expected=tokens(standard)
  if(own(airports,end)){
    // Destination and trailing direct link are normally omitted from the flight plan.
    if(plan.at(-1)!==end){
      expected.pop()
      if(expected.at(-1)==='DCT'&&plan.at(-1)!=='DCT')expected.pop()
    }
  }else{
    const exit=plan.indexOf(end)
    if(exit>=0&&exit===plan.lastIndexOf(end))plan.length=exit+1
    else if(exit<0&&crossing?.inferred&&!crossing.ambiguous){
      const joins=plan.flatMap((w,i)=>w===crossing.w&&plan[i+1]===crossing.b?[i]:[])
      if(joins.length!==1)return result
      plan.length=joins[0]+1
      expected.pop()
    }else return result
  }
  // Align shared tokens in order, so a single extra fix doesn't shift the whole comparison.
  const n=expected.length,m=plan.length
  const lengths=Array.from({length:n+1},()=>new Uint16Array(m+1))
  const same=(i,j)=>expected[i]===plan[j]||(expected[i]==='<FRA>'&&plan[j]==='DCT')
  for(let i=n-1;i>=0;i--)for(let j=m-1;j>=0;j--)
    lengths[i][j]=same(i,j)?1+lengths[i+1][j+1]:Math.max(lengths[i+1][j],lengths[i][j+1])
  const added=new Set(),removed=new Set()
  let i=0,j=0
  while(i<n||j<m){
    if(i<n&&j<m&&same(i,j)){i++;j++}
    else if(j===m||(i<n&&lengths[i+1][j]>=lengths[i][j+1]))added.add(i++)
    else removed.add(offset+j++)
  }
  function highlight(text,indices){
    let k=0
    return text.split(/(\s+)/).map(word=>{
      if(!word.trim()||!indices.has(k++))return esc(word)
      const base=word.split('/')[0]
      return '<mark>'+esc(base)+'</mark>'+esc(word.slice(base.length))
    }).join('')
  }
  return {standard:highlight(standard,added),filed:highlight(filed,removed),differences:added.size+removed.size}
}
function standardLine(s,end,index,filed,crossing,comparisonResult){
  const diff=comparisonResult??routeComparison(standardRoute(s,end),end,filed,crossing)
  const full=fullRoute(s,end,filed,crossing)
  const count=Number.isFinite(diff.differences)?diff.differences:'—'
  const compare=filed?.trim()?'<button class="compare" title="Hold to compare · blue = SRD only · amber = filed only" aria-pressed="false">Compare ('+count+')</button>':''
  const original=compare?'<span class="route-label filed">Filed:</span><code class="filed">'+diff.filed+'</code>':''
  const combined=full?'<span class="route-label">Full:</span><code class="full-route">'+esc(full)+'</code><button class="copy" aria-live="polite">Copy Full</button>':''
  const hint=(full&&s.includes('<FRA>')?'<div class="muted">Full copy uses DCT for &lt;FRA&gt; · verify direct routing</div>':'')+
    (full&&crossing?.inferred?'<div class="skip">Inferred join · verify '+esc([end,crossing.w,crossing.b].join(' '))+'</div>':'')
  const active=index===overlay
  const toggle=index===undefined?'':'<button class="proposal" data-index="'+index+'" aria-pressed="'+active+'">'+(active?'Hide route':'Show route')+'</button>'
  return '<div class="standard"><span class="route-label">SRD:</span><code>'+diff.standard+'</code><button class="copy" aria-live="polite">Copy SRD</button><div class="route-actions">'+compare+toggle+'</div>'+original+combined+'</div>'+hint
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

function verticalProfile(c,f){
  if(!c.legs.length)return ''
  const segments=[]
  for(const leg of c.legs){
    const rules=leg.state==='ok'?airwayRules(leg.w,leg.line):[]
    leg.line.slice(1).forEach((end,i)=>{
      const rule=rules[i]
      const conflict=rule&&assess([rule],leg.level)
      segments.push({start:leg.line[i],end,airway:rule?leg.w:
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
  let svg='<svg viewBox="0 0 '+width+' 254" style="min-width:'+width+'px" role="img" aria-label="Filed level and directional airway bands by waypoint">'+text(21,19,'FL')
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
    svg+=text(mid,19,s.airway,'#e4f1ff')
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
    if(!s.bands.length)svg+=text(mid,65,'No band')
    svg+=text(x(i),243,s.start,boundaryFixes.has(s.start)?'#ffce64':'#e4f1ff')
  })
  svg+=line(x(segments.length),26,x(segments.length),227,'#466177',1,'3 4')
  svg+=text(x(segments.length),243,segments.at(-1).end,boundaryFixes.has(segments.at(-1).end)?'#ffce64':'#e4f1ff')
  for(const {bound,start} of limits)if(bound<=ceiling)svg+=line(x(start),y(bound),x(endIndex),y(bound),'#ffc570',1.6,'6 4')
  segments.forEach((s,i)=>{
    if(s.level==null)return
    const bad=(i<endIndex&&((cap&&s.level>cap)||(floor&&i>=floorStart&&s.level<floor)))||s.conflict?.direction||s.conflict?.series
    const color=bad?'#ff8589':i<floorStart?'#ffc570':s.conflict?.state==='ok'?'#60e4c4':'#ffc570'
    const prev=segments[i-1]?.level
    if(prev!=null&&prev!==s.level)svg+=line(x(i),y(prev),x(i),y(s.level),color,2)
    svg+=line(x(i),y(s.level),x(i+1),y(s.level),color,3)
    svg+='<circle cx="'+x(i)+'" cy="'+y(s.level)+'" r="3.5" fill="'+color+'"/>'
    if(s.level!==prev)svg+=text(x(i)+step/2,y(s.level)-8,showLevel(s.level),color)
  })
  return '<details id="flight-profile"'+(profileOpen?' open':'')+'><summary>Vertical profile</summary>'+
    '<div class="profile-scroll">'+svg+'</svg></div>'+
    '<div class="muted">Filed levels · <span>Checked</span> / <span class="bad">Conflict</span> / <span class="skip">Review</span>'+
    (limits.length?' · <span class="skip">Hatching outside '+limits.map(l=>esc(endpoint)+' SRD '+l.name+' '+showLevel(l.bound)+(l.start?' from '+esc(climbFix)+' · Review departure level before '+esc(climbFix):'')).join(' / ')+'</span>':'')+
    '<br>Bright outline = band containing filed level · Equal spacing by fix · Cruise bands only · No climb or descent model</div></details>'
}
function detail(p,f,c,expanded=new Set()){
  const matched=new Set(c.matches)
  // Keep the first original row for validation, open notes and overlay identity.
  const groups=new Map()
  for(const row of c.options){
    const [end,route,lo,hi,star,...rest]=row
    const key=JSON.stringify([end,route,lo,hi,...rest])
    if(!groups.has(key))groups.set(key,{row,stars:new Set()})
    if(star)groups.get(key).stars.add(star)
  }
  const entries=[...groups.values()]
  // Stable sorting preserves level and departure preferences for equal distances.
  if(!matched.size&&entries.length>1){
    for(const entry of entries){
      const [end,s]=entry.row
      entry.diff=routeComparison(standardRoute(s,end),end,f.route,c.exits.get(end))
    }
    entries.sort((a,b)=>a.diff.differences-b.diff.differences)
  }
  const options=entries.map(entry=>entry.row)
  const flight=JSON.stringify([p.callsign,p.cid,f.departure,f.arrival,f.route])
  if(overlayFlight!==flight){overlay=-1;expanded=new Set()}
  else if(overlay>=0)overlay=options.indexOf(previousOptions[overlay])
  previousOptions=options
  overlayFlight=flight
  const row=options[overlay]
  const proposal=row?check({route:own(airports,row[0])?row[1]:standardRoute(row[1],row[0])}):null
  return '<h2>'+esc(p.callsign)+' · '+esc(f.departure||'—')+' → '+esc(f.arrival||'—')+'</h2>'+
    esc(p.name)+' · CID '+esc(p.cid)+' · '+esc(f.aircraft_short||f.aircraft||'Unknown type')+' · '+p.groundspeed+' kt'+pilotInfo(p,true)+
    '<div class="review-row"><h3>Filed route · '+esc(f.flight_rules||'—')+' · '+esc(cruise(f.altitude,f.flight_rules))+'</h3>'+
    (reviews().has(reviewKey(p,f))?'<strong class="accepted">✓ Accepted</strong>':'')+
    reviewButton(p,f)+'</div><code>'+esc(f.route||'No filed route')+'</code>'+
    '<b class="'+tone(c.status)+'">'+c.status+'</b> · '+(c.transition?esc(c.transition):c.reasons.length?c.reasons.map(esc).join('<br>'):c.matches.length?'SRD routing matches to '+esc(c.matches[0][0]):c.deviation?'<span class="skip">'+esc(c.deviation)+'</span>':'No SRD match found')+
    (c.changes.length?'<div class=muted>Level changes · '+c.changes.map(x=>esc(x.fix)+' → '+showLevel(x.level)).join(' · ')+'</div>':'')+plot(c,proposal)+verticalProfile(c,f)+'<h3>UK airway check</h3>'+
    (c.exitNote?'<p class="skip">'+esc(c.exitNote)+'</p>':'')+
    (c.legs.map(l=>'<div class="'+(l.vertical?.state||l.state)+'">'+esc(l.line[0]+' → '+l.line.at(-1)+' ('+l.w+')')+(l.level==null?' · Level unknown':' · Filed '+showLevel(l.level))+(l.vertical?.range?' · '+esc(l.vertical.range):'')+' · '+esc(l.vertical?.text||({bad:'No connected path on this airway',skip:l.w==='DCT'?'Verify direct routing eligibility':'Unchecked',fra:'FRA · verify airspace and level restrictions'})[l.state])+'</div>').join('')||'No testable legs')+
    (c.unknown.length?'<p class="skip">Unresolved or outside coverage · '+esc(c.unknown.join(' '))+'</p>':'')+
    '<div class="srd-heading"><h3>Standard routes · '+options.length+'</h3>'+
    (options.length?'<input id="srd-search" type="search" placeholder="Filter routes…" aria-label="Filter standard routes" autocomplete="off">':'')+
    '</div><p id="srd-empty" class="muted" hidden>No standard routes match this search.</p>'+
    (options.map((row,index)=>{
      const [end,s,lo,hi]=row
      const stars=entries[index].stars
      const starText=esc([...stars].join(', ')||'—')
      const range=c.bands.get(row),series=c.seriesIssues.get(row)
      const band=series&&range.state==='bad'?{state:'bad',text:range.text+' · '+series.text}:series||range
      const label=matched.has(row)?(band.state==='ok'?'<span>Filed match</span>':range.climbFix&&!series?'Filed match (departure review)':'Filed match (routing only)') :row===c.equivalent?'<span class="skip">Equivalent track (DCT)</span>':'Alternative'
      return '<div class="srd-entry" data-stars="'+starText+'">'+standardLine(s,end,matched.has(row)?undefined:index,f.route,c.exits.get(end),entries[index].diff)+'<div class="muted">'+label+' · To '+esc(end)+' · '+esc(lo)+'–'+esc(hi)+(stars.size>1?' · STARs ':' · STAR ')+starText+' · <span class="'+band.state+'">'+esc(band.text)+'</span></div>'+remarks(row[5],index,expanded.has(row))+'</div>'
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
  const editing=document.activeElement
  const oldSearch=$('srd-search')
  const oldFlight=overlayFlight
  const detailScroll=$('detail').scrollTop
  const scroll=$('list').scrollTop
  $('list').replaceChildren()
  $('detail').textContent=rows.length?'':q?'No matching traffic.':error?'Feed unavailable. Try examples.':!stamp?'Waiting for traffic…':departures?'No filed departures detected on the ground.':'No estimated ground traffic.'
  for(const p of rows){
    const f=p.flight_plan||{},c=check(f),b=document.createElement('button')
    const done=reviews().has(reviewKey(p,f))
    b.innerHTML='<div class="row"><b>'+esc(p.callsign)+'</b>'+esc(f.aircraft_short)+' → '+esc(f.arrival||'—')+'<small class="'+(done?'ok':tone(c.status))+'">'+c.status+(done?' · ✓ Accepted':'')+'</small></div><div class="muted">'+esc(p.name)+' · '+esc(p.cid)+' · Cruise '+esc(cruise(f.altitude,f.flight_rules))+'</div>'+pilotInfo(p)+'<code>'+esc(f.route||'No filed route')+'</code>'

    if(selected===p.callsign){
      b.className='active'
      $('detail').innerHTML=detail(p,f,c,expanded)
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









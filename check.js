const {airports,points,ways,standards}=db
const own=(obj,k)=>Object.hasOwn(obj,k)
function onGround(p,icao){
  const [lat,lon,elev]=airports[icao]
  return [p.latitude,p.longitude,p.altitude,p.groundspeed].every(Number.isFinite)
    && Math.hypot(p.latitude-lat,(p.longitude-lon)*Math.cos(lat*Math.PI/180))*60<=3
    && Math.abs(p.altitude-elev)<=220 && p.groundspeed<=65
}
function path(a,w,b){
  const queue=[[a]],seen=new Set([a])
  for(const route of queue){
    const last=route.at(-1)
    for(const pair of ways[w]){
      if(!pair.includes(last)) continue
      const next=pair.find(x=>x!==last)
      if(!next||seen.has(next)) continue
      if(next===b) return [...route,next]
      seen.add(next)
      queue.push([...route,next])
    }
  }
}
const tokens=s=>(s||'').toUpperCase().trim().split(/\s+/).map(x=>x.split('/')[0]).filter(Boolean)
// An explicit intermediate fix can split an airway for a level or speed change.
// Never skip a direct leg, an airway switch, an off-route fix or a reversal.
function airwayEndIndex(t,j,exit){
  const w=t[j-1]
  if(t[j]===exit||!own(ways,w)||t[j+1]!==w)return j
  const line=path(t[j-2],w,exit)
  if(!line)return j
  let last=0,k=j
  while(t[k]!==exit){
    const next=line.indexOf(t[k])
    if(next<=last||t[k+1]!==w)return j
    last=next
    k+=2
  }
  return k
}
// Return filed leg end indices within FRA, or null on a mismatch.
function matchRoute(expected,t,full){
  const fra=[]
  let j=0
  for(let i=0;i<expected.length;i++){
    if(expected[i]!=='<FRA>'){
      if(i>=2&&expected[i]!==t[j]&&expected[i-1]===t[j-1])j=airwayEndIndex(t,j,expected[i])
      if(expected[i]!==t[j++])return null
      continue
    }
    const exit=expected[++i]
    if(!own(points,t[j-1])||!own(points,exit))return null
    while(true){
      if(t[j]==='DCT')j++
      if(!own(points,t[j]))return null
      fra.push(j)
      if(t[j++]===exit)break
    }
  }
  return full&&j!==t.length?null:{fra,length:j}
}
// Controllers may amend an IFR cruise field using a bare FL instead of feet.
function shortLevel(raw,rules){
  return (!rules||rules==='I'||rules==='Y')&&/^\d{2,3}$/.test(raw)&&Number(raw)>=10&&Number(raw)<=660
}
function flightLevel(value,rules){
  if(shortLevel(String(value??'').trim(),rules))return Number(value)
  const raw=String(value??'').trim().toUpperCase()
  const level=raw.match(/^(?:FL?|A)(\d{2,3})$/)
  if(level)return Number(level[1])||null
  return /^\d+$/.test(raw)&&Number(raw)>0?Number(raw)/100:null
}
function profile(route,altitude,rules,departure){
  const t=tokens(route)
  const raw=(route||'').trim().toUpperCase().split(/\s+/)
  let offset=0
  // A departure/runway token is metadata. Do not drop a different airport or a speed/level change.
  if(t.length>1&&t[0]===departure&&/^[A-Z]{4}\/(?:0[1-9]|[12]\d|3[0-6])[LCR]?$/.test(raw[0])){
    t.shift();raw.shift();offset++
  }
  // Ignore boundary procedure names only when the adjacent fix confirms the stem.
  const procedure=(name,fix)=>own(points,fix)&&name===fix+name.slice(-2)&&/\d[A-Z]$/.test(name)
  if(t.length>1&&procedure(t[0],t[1])){t.shift();raw.shift();offset++}
  if(t.length>1&&procedure(t.at(-1),t.at(-2)))t.pop()
  let level=flightLevel(altitude,rules)
  const changes=[]
  const levels=t.map((fix,i)=>{
    const suffix=raw[i].split('/')[1]?.replace(/^(?:[NK]\d{4}|M\d{3})/,'')
    if(suffix&&/^(?:F|A|S|M|VFR)/.test(suffix)){
      level=flightLevel(suffix)
      changes.push({i,fix,level})
    }
    return level
  })
  return {t,levels,changes,offset}
}
const showLevel=n=>n==null?'Level unknown':'FL'+String(n).padStart(3,'0')
// Advisory only. Require a whole, verified departure airway below the SRD floor.
function departureClimb(t,starts,lo,hi){
  const [initial,climb]=starts
  if(!climb||initial.level==null||initial.level>=lo||!Number.isFinite(lo)||
    !starts.slice(1).every(c=>c.level!=null&&c.level>=lo&&c.level<=hi))return
  const w=t[1]
  if(!own(ways,w)||climb.i%2||climb.i<2)return
  for(let i=0;i<climb.i;i+=2){
    if(t[i+1]!==w)return
    const line=path(t[i],w,t[i+2])
    if(!line||line.length<2)return
    const rules=airwayRules(w,line)
    if(assess(rules,initial.level).state!=='ok'||rules.some(r=>r.bands.some(b=>b.hi>=lo)))return
  }
  return {state:'skip',climbFix:climb.fix,text:showLevel(initial.level)+' complies with '+w+
    ' below the SRD minimum '+showLevel(lo)+'. Planned climb to '+showLevel(climb.level)+
    ' at '+climb.fix+' is within the SRD band. Review departure level.'}
}
function bandCheck(row,profile,length,full,matched=false){
  const [,,lo,hi]=row
  // The outgoing leg at an exit belongs to the next route section.
  const stop=full?length:length-1
  const {t,levels,changes}=profile
  if(stop<=0)return {state:'skip',text:'No level coverage'}
  const starts=[{i:0,fix:t[0],level:levels[0]},...changes.filter(c=>c.i>0&&c.i<stop)]
  const errors=starts.filter(({level})=>level!=null&&(level>hi||level<lo))
  if(matched&&errors.length===1&&errors[0]===starts[0]){
    const advisory=departureClimb(t,starts,lo,hi)
    if(advisory)return advisory
  }
  if(errors.length)return {state:'bad',outside:true,text:row[0]+' SRD '+(errors.every(c=>c.level>hi)?'maximum '+showLevel(hi):errors.every(c=>c.level<lo)?'minimum '+showLevel(lo):showLevel(lo)+'–'+showLevel(hi))+' · '+errors.map(c=>showLevel(c.level)+' from '+c.fix).join(', ')}
  if(starts.some(c=>c.level==null))return {state:'skip',text:'Level unknown'}
  if(lo==='MC')return minimumCruise(row,profile,stop,full,matched)
  return {state:'ok',text:'Within level band'}
}
// Compare the filed airway exit with the published one, including intermediate fixes.
function airwayDeviation(t,options){
  for(const [end,s] of options){
    const expected=tokens(s)
    if(expected.at(-1)!==end)expected.push(end)
    for(let i=1;i<expected.length-1&&expected[i-1]===t[i-1]&&expected[i]===t[i];i++){
      const airway=t[i],exit=expected[i+1],left=t[i+1]
      if(!own(ways,airway)||left===exit||!own(points,left))continue
      const route=path(t[i-1],airway,exit)
      if(!route?.includes(left))continue
      if(airwayEndIndex(t,i+1,exit)>i+1)continue
      const via=route.slice(route.indexOf(left)+1,-1)
      const rejoin=t.indexOf(exit,i+2)
      const filed=t.slice(i+1,rejoin<0?i+4:rejoin+1).join(' ')
      return 'Filed '+filed+'. The SRD continues on '+airway+' from '+left+
        (via.length?' via '+via.join(' → '):'')+' to '+exit+'.'
    }
  }
  return ''
}
function standardRoute(s,end){
  return tokens(s).at(-1)===end?s:s.trimEnd()+' '+end
}
function comparisonTokens(standard,end,filed,crossing,arrival,departure){
  const result={added:new Set(),removed:new Set(),differences:Infinity}
  if(!filed?.trim())return result
  const {t:plan,offset}=profile(filed,null,null,departure)
  const expected=tokens(standard)
  if(end===arrival||own(airports,end)){
    // Destination and trailing direct link are normally omitted from the flight plan.
    if(plan.at(-1)!==end){
      expected.pop()
      if(expected.at(-1)==='DCT'&&plan.at(-1)!=='DCT')expected.pop()
    }
  }else{
    const exit=plan.indexOf(end)
    if(exit>=0&&exit===plan.lastIndexOf(end))plan.length=exit+1
    else if(exit<0&&(crossing?.inferred||crossing?.confirmed)&&!crossing.ambiguous){
      const joins=plan.flatMap((w,i)=>w===crossing.w&&plan[i+1]===crossing.b?[i]:[])
      if(joins.length!==1)return result
      plan.length=joins[0]+1
      expected.pop()
    }else return result
  }
  // Compare the route as filed, excluding optional splits on the same airway.
  const originalIndex=plan.map((_,i)=>offset+i)
  for(let i=1;i+1<expected.length;i++){
    if(!own(ways,expected[i]))continue
    const start=plan.findIndex((w,j)=>w===expected[i]&&plan[j-1]===expected[i-1])
    if(start<1)continue
    const extra=airwayEndIndex(plan,start+1,expected[i+1])-start-1
    if(extra){
      plan.splice(start+1,extra)
      originalIndex.splice(start+1,extra)
    }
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
    else removed.add(originalIndex[j++])
  }
  return {added,removed,differences:added.size+removed.size}
}
// Recognise anchored sections of one SRD without promoting a partial match.
function srdSections(t,legs,rows,arrival,fra){
  let best
  for(const row of rows){
    const [end,s]=row,expected=tokens(s)
    if(end!==arrival&&expected.at(-1)!==end)expected.push(end)
    const stop=end===arrival?t.length:t.indexOf(end)+1
    if(!stop)continue
    const sections=new Map()
    let cursor=0,bypass
    for(let i=1;i+1<expected.length;i++){
      const via=expected[i],a=expected[i-1],b=expected[i+1]
      const start=t.indexOf(a,cursor)
      if(start<0||start>=stop||t.lastIndexOf(a,stop-1)!==start)continue
      if(via==='DCT'||via==='<FRA>'){
        const span=matchRoute([a,via,b],t.slice(start,stop),false)
        if(!span)continue
        cursor=start+span.length-1
        if(via==='DCT')sections.set(cursor,'DCT')
        else for(const n of span.fra)sections.set(start+n,'FRA')
      }else if(!bypass&&own(ways,via)&&t[start+1]===via){
        const line=path(a,via,b)
        if(!line)continue
        const rejoin=t.indexOf(b,start+2)
        const left=t[rejoin-2],at=line.indexOf(left)
        if(rejoin<start+4||rejoin>=stop||t[rejoin-1]!=='DCT'||at<1||at>=line.length-1)continue
        if(!matchRoute([a,via,left],t.slice(start,rejoin-1),true))continue
        const skipped=line.slice(at+1,-1)
        const tail=expected.slice(i+1)
        if(end===arrival&&tail.at(-1)==='DCT'&&t.at(-1)!=='DCT')tail.pop()
        const resumes=tail.length>1&&matchRoute(tail,t.slice(rejoin,stop),true)
        if(!skipped.length&&!resumes)continue
        const text=left+' DCT '+b+(skipped.length?' bypasses '+skipped.join(' → ')+' on '+via:' is filed direct. The SRD uses '+via+' between these fixes')+'.'
        const target=end===arrival?tail.at(tail.at(-1)==='DCT'?-2:-1):end
        bypass={rejoin,skipped,via,resumes,text,summary:text+(resumes?' Remaining routing matches the SRD to '+target+'.':'')}
        cursor=rejoin
      }
    }
    const score=sections.size+(bypass?2:0)
    if(!best||score>best.score)best={sections,bypass,score,end,row}
  }
  if(!best)return
  for(const leg of legs){
    const kind=best.sections.get(leg.toIndex)
    if(kind&&(leg.w==='DCT'||leg.w==='Direct'||leg.state==='fra')){
      if(kind==='FRA')fra.add(leg.toIndex)
      const [,,lo,hi]=best.row
      leg.sectionReview=leg.level==null||leg.level<lo||leg.level>hi
      leg.published=kind
      leg.sectionText='Published SRD '+(kind==='FRA'?'FRA':'direct')+' section · To '+best.end+(leg.sectionReview?' · Review SRD level':'')
    }
    if(best.bypass?.resumes&&leg.fromIndex>=best.bypass.rejoin&&leg.state==='ok'){
      leg.sectionText='SRD airway match'
    }
    if(leg.toIndex===best.bypass?.rejoin){
      if(best.bypass.skipped.length)leg.bypass=best.bypass.skipped
      else leg.routeChange=best.bypass.via
      leg.sectionText=best.bypass.text
    }
  }
  return best.bypass?.summary
}
// Record the airway token that crosses an exit without changing filed token indices.
function airwayExits(t,rows){
  const ends=new Set(rows.map(r=>r[0]))
  const exits=new Map()
  for(let i=1;i<t.length-1;i++){
    const w=t[i],a=t[i-1],b=t[i+1]
    if(!own(ways,w)||!own(points,a))continue
    const inferred=!own(points,b)
    let line
    if(!inferred)line=path(a,w,b)?.slice(1,-1)
    else{
      // Outside UK coverage, only suggest a unique directed continuation to a terminal fix.
      if(!/^[A-Z]{3,5}$/.test(b)||b==='DCT')continue
      const visited=new Set([a])
      let current=a
      while(true){
        const adjacent=ways[w].filter(pair=>pair.includes(current))
        if(current!==a&&adjacent.length===1){line=[current];break}
        const next=adjacent.map(pair=>pair.find(k=>k!==current)).filter(k=>
          k&&!visited.has(k)&&segmentRules(w,current,k).permitted)
        if(next.length!==1)break
        current=next[0]
        visited.add(current)
      }
    }
    for(const end of line||[]){
      if(ends.has(end)&&!t.includes(end))exits.set(end,{i,w,b,inferred,ambiguous:exits.has(end)})
    }
  }
  return exits
}
// Expand named airways only. A DCT or unresolved path cannot prove identical routing.
function airwayTrace(route,next){
  if(route.length<3||route.length%2===0)return null
  const fixes=[route[0]],switches=[]
  let previous
  for(let i=1;i<route.length;i+=2){
    const w=route[i]
    if(!own(ways,w))return null
    const line=path(route[i-1],w,route[i+1])
    if(!line)return null
    if(previous!==w)switches.push({w,at:route[i-1]})
    fixes.push(...line.slice(1))
    previous=w
  }
  if(own(ways,next)&&previous!==next)switches.push({w:next,at:fixes.at(-1)})
  return {fixes:fixes.join(' '),switches}
}
function transitionWarning(t,end,length,options,bands){
  if(t[length-1]!==end)return ''
  const filed=airwayTrace(t.slice(0,length),t[length])
  if(!filed)return ''
  const locations=new Set()
  let change
  for(const row of options){
    if(row[0]!==end||bands.get(row).state!=='ok')continue
    const route=tokens(row[1])
    if(route.at(-1)!==end)route.push(end)
    const proposed=airwayTrace(route,t[length])
    if(proposed?.fixes!==filed.fixes)continue
    const a=filed.switches,b=proposed.switches
    if(a.length!==b.length||a.some((x,i)=>x.w!==b[i].w))continue
    const differences=a.map((x,i)=>x.at!==b[i].at?i:0).filter(Boolean)
    if(differences.length!==1)continue
    const i=differences[0]
    if(change!==undefined&&change!==i)continue
    change=i
    locations.add(b[i].at)
  }
  if(!locations.size)return ''
  const current=filed.switches[change]
  return 'Same fixes to '+end+'. Filed '+filed.switches[change-1].w+' → '+current.w+
    ' at '+current.at+'. At the filed level, the SRD places this transition at '+[...locations].join(' or ')+'.'
}
// Test distance to the finite great-circle leg, with fixes in travel order.
function followsDirect(line){
  const rad=Math.PI/180
  const [lat,lon]=points[line[0]].map(x=>x*rad)
  function polar(k){
    const [y,x]=points[k].map(v=>v*rad)
    const east=Math.cos(y)*Math.sin(x-lon)
    const north=Math.cos(lat)*Math.sin(y)-Math.sin(lat)*Math.cos(y)*Math.cos(x-lon)
    const dot=Math.sin(lat)*Math.sin(y)+Math.cos(lat)*Math.cos(y)*Math.cos(x-lon)
    return [Math.atan2(Math.hypot(east,north),dot),Math.atan2(east,north)]
  }
  const [length,course]=polar(line.at(-1))
  if(!length)return false
  let previous=0
  for(const fix of line.slice(1,-1)){
    const [distance,bearing]=polar(fix)
    const cross=Math.asin(Math.sin(distance)*Math.sin(bearing-course))*3440.065
    const along=Math.atan2(Math.sin(distance)*Math.cos(bearing-course),Math.cos(distance))
    if(Math.abs(cross)>0.1||along<=previous||along>=length)return false
    previous=along
  }
  return true
}
function routeEdges(t,levels=[]){
  const edges=[]
  if(t.length%2!==1||!own(points,t[0]))return null
  for(let i=1;i<t.length;i+=2){
    const a=t[i-1],w=t[i],b=t[i+1]
    if(!own(points,b))return null
    const line=own(ways,w)?path(a,w,b):['DCT','<FRA>'].includes(w)?[a,b]:null
    if(!line)return null
    for(let j=1;j<line.length;j++)edges.push({a:line[j-1],b:line[j],w,level:levels[i-1]})
  }
  return edges
}
function compareDirect(expected,submitted,levels){
  const filed=routeEdges(submitted,levels),published=routeEdges(expected)
  if(!filed||!published)return null
  const differences=[]
  let i=0,j=0,review=false
  while(i<filed.length&&j<published.length){
    const f=filed[i],s=published[j]
    if(f.a!==s.a)return null
    if(s.w==='<FRA>'){
      while(filed[i]?.w==='DCT'&&filed[i].b!==s.b)i++
      if(filed[i]?.w!=='DCT'||filed[i].b!==s.b)return null
      i++;j++;continue
    }
    if(f.w===s.w){
      if(f.b!==s.b)return null
      i++;j++;continue
    }
    const directFiled=f.w==='DCT'
    if(!directFiled&&s.w!=='DCT')return null
    const direct=directFiled?f:s,airway=directFiled?s.w:f.w
    const track=[direct.a]
    do{
      const leg=directFiled?published[j++]:filed[i++]
      if(!leg||leg.w!==airway)return null
      const rule=segmentRules(airway,leg.a,leg.b)
      const level=directFiled?direct.level:leg.level
      if(!rule.permitted?.includes(level))return null
      if(rule.review)review=true
      track.push(leg.b)
    }while(track.at(-1)!==direct.b)
    if(!followsDirect(track))return null
    const via=track.length>2?' via '+track.slice(1,-1).join(' → '):''
    differences.push((directFiled?'Filed ':'SRD ')+direct.a+' DCT '+direct.b+' follows '+airway+via)
    if(directFiled)i++;else j++
  }
  if(i!==filed.length||j!==published.length||!differences.length)return null
  return differences.join('. ')+'. Verify DCT eligibility'+(review?' and altitude limits':'')+'.'
}
// ENR 4.4 restrictions attach to a particular role at a fix, not a whole DCT leg.
function fraChecks(f,{t,levels},matches,fraLegs=new Set()){
  const checks=new Map()
  if(!db.fra)return checks
  t.forEach((fix,i)=>{
    if(!own(db.fra,fix))return
    const [roles,note,floor]=db.fra[fix]
    const rules={}
    for(const m of note.matchAll(/FRA \(([IEXAD]+)\):\s*(.*?)(?= FRA \(|$)/g))
      for(const role of m[1])rules[role]=m[2]
    const prev=i-(t[i-1]==='DCT'?2:1),next=i+(t[i+1]==='DCT'?2:1)
    const inbound=t[i-1]==='DCT'||fraLegs.has(i),outbound=t[i+1]==='DCT'||fraLegs.has(next)
    const from=t[prev],to=t[next]
    const before=inbound?levels[prev]:levels[i],after=levels[i]
    if((!inbound&&!outbound)||(f.flight_rules&&f.flight_rules!=='I'))return
    const connects=(role,airport)=>roles.includes(role)&&airport&&rules[role]?.split(/[, ]+/).includes(airport)
    const exit=matches.some(r=>r[0]===fix)||(!own(points,to)&&own(airports,f.departure))
    const entry=outbound&&(!inbound||!own(points,from))&&own(airports,f.arrival)&&!own(airports,f.departure)
    let role
    if(outbound&&connects('D',f.departure))role='D'
    else if(inbound&&connects('A',f.arrival))role='A'
    else if(entry&&roles.includes('E'))role='E'
    else if(inbound&&roles.includes('X')&&(exit||!roles.includes('I')&&!roles.includes('E')))role='X'
    else if(outbound&&roles==='E')role='E'
    else if(inbound&&outbound&&roles.includes('I'))role='I'
    if(!role)return
    const level=role==='E'||role==='D'?after:before
    // Use the local FRA floor and the level on the relevant side of the connection.
    if(level==null||level<(floor??245)||level>660)return
    // An FIR boundary can be an intermediate point in upper FRA.
    const upper=rules.I?.match(/^ABV FL\s*(\d+)/)
    const lower=rules[role]?.match(/^BLW FL\s*(\d+)/)
    if((role==='E'||role==='X')&&upper&&lower&&upper[1]===lower[1]&&
       level>+upper[1]&&inbound&&outbound&&before===after)role='I'
    const rule=rules[role]||''
    const point={fix,roles:role,note:rule?'FRA ('+role+'): '+rule:'',state:'info'}
    checks.set(i,point)
    point.role=role
    const band=rule.match(/^(ABV|BLW) FL\s*(\d+)/)
    if(band){
      point.limit=(band[1]==='ABV'?'>':'<')+band[2]
      if((band[1]==='ABV'?level<=+band[2]:level>=+band[2])){
        point.level=level
        point.state='skip'
        point.text=fix+' · Check FRA role at '+showLevel(level)+' · '+point.note
      }
      return
    }
    const parity=rule.match(/^(ODD|EVEN) FL(.*)$/)
    if(!parity||parity[2]&&!(parity[2]===' to UP16 Only'&&t[i+1]==='UP16'))return
    point.limit=parity[1]
    const change=before!=null&&after!=null&&before!==after&&role!=='E'
    const series=seriesAt(level)
    point.state=change||!floor||!series?'skip':series===parity[1].toLowerCase()?'ok':'bad'
    point.level=level
    point.text=fix+' · FRA '+role+' requires '+parity[1].toLowerCase()+' levels · '+
      (change?showLevel(before)+' → '+showLevel(after)+' at fix, review crossing level':
       showLevel(level)+(point.state==='skip'?' · review FRA applicability':''))
  })
  return checks
}
// Simulation heuristic only. Never infer an arrival from the end of UK coverage.
let phaseMiles=60
try{
  const saved=localStorage.getItem('ground.phaseMiles')
  if(saved!==null&&Number.isInteger(+saved)&&+saved>=0&&+saved<=100)phaseMiles=+saved
}catch{}
function distanceNM(from,to){
  const [a,b]=points[from], [c,d]=points[to],rad=Math.PI/180
  const h=Math.sin((c-a)*rad/2)**2+Math.cos(a*rad)*Math.cos(c*rad)*Math.sin((d-b)*rad/2)**2
  return 2*3440.065*Math.asin(Math.sqrt(Math.min(1,h)))
}
function terminalReviews(f,filed,matches,coverage){
  const reviews=new Map()
  if(!phaseMiles||!matches.length||f.flight_rules&&f.flight_rules!=='I')return reviews
  const {t,levels}=filed
  const full=matches.some(r=>r[0]===f.arrival)
  const rows=matches.filter(r=>r[0]===(full?f.arrival:matches[0][0]))
  const length=coverage.get(rows[0][0])
  let end=length-1
  if(t[end]==='DCT')end--
  function consider(arriving){
    if(end<4||arriving&&(!full||!own(airports,f.arrival)))return
    const edge=arriving?end-1:1,step=arriving?-2:2
    const w=t[edge],level=levels[edge-1]
    if(!own(ways,w)||!seriesAt(level)||!rows.some(r=>level<=r[3]&&(r[2]==='MC'||level>=r[2])))return
    let i=edge,nm=0
    const indices=[],series=new Set()
    // Count the whole terminal airway, even when split by explicitly filed fixes.
    for(;i>0&&i<end&&t[i]===w;i+=step){
      if(levels[i-1]!==level)return
      const line=path(t[i-1],w,t[i+1])
      if(!line)return
      let mismatch=false
      for(const [j,r] of airwayRules(w,line).entries()){
        const problem=assess([r],level)
        if(r.review||problem.state!=='ok'&&!problem.series)return
        if(problem.series){
          mismatch=true
          series.add(problem.series)
        }
        nm+=distanceNM(line[j],line[j+1])
      }
      if(mismatch)indices.push(i)
    }
    if(!indices.length||!(nm>0&&nm<=phaseMiles)||i<1||i>=end||!own(ways,t[i])||levels[i-1]!==level)return
    const next=path(t[i-1],t[i],t[i+1])
    if(!next||assess(airwayRules(t[i],next),level).state!=='ok')return
    const phase=arriving?'arrival descent':'departure climb'
    const first=arriving?i+1:0,last=arriving?end:i-1
    const text=w+' '+t[first]+'–'+t[last]+' · '+nm.toFixed(1)+' NM · '+[...series].join('/')+
      ' levels in cruise · Possible '+phase+' · '+showLevel(level)+' permitted on '+t[i]
    const review={state:'skip',phase,text}
    for(const index of indices)reviews.set(index,review)
  }
  if(own(airports,f.departure))consider(false)
  consider(true)
  return reviews
}
function check(f={}){
  let filed=profile(f.route,f.altitude,f.flight_rules,f.departure)
  const rows=own(standards,f.departure)?standards[f.departure]:[]
  const domestic=rows.filter(r=>r[0]===f.arrival)
  const exits=rows.length&&!domestic.length?airwayExits(filed.t,rows):new Map()
  // Resolve the boundary from both ends, even on bidirectional UK routes.
  // UK direction and level checks still run on the resulting segment.
  if(typeof regions!=='undefined'){
    const t=filed.t, joins=[]
    for(let i=1;i<t.length-1;i++){
      const a=t[i-1],w=t[i],b=t[i+1]
      if(!own(ways,w)||!own(points,a)||own(points,b))continue
      for(const region of Object.values(regions)){
        for(const [id,line] of region.chains){
          const end=line[0]
          if(id!==w||!line.includes(b)||t.includes(end)||!onwardLink(end,w,b))continue
          const uk=path(a,w,end)
          if(!uk||uk.slice(1,-1).some(k=>boundaryFixes.has(k)||t.includes(k)))continue
          joins.push({i,w,b,end})
        }
      }
    }
    if(joins.length===1){
      const {i,w,b,end}=joins[0]
      if(!exits.get(end)?.ambiguous)exits.set(end,{i,w,b,inferred:true})
    }
  }
  // Split a uniquely supported airway at the FIR edge for UK checks only.
  // Keep the original text and indices for comparison and copying.
  if(exits.size===1&&typeof nextForeignFix==='function'){
    const link=nextForeignFix(filed.t,exits)
    if(link?.uk){
      const crossing=exits.get(link.end)
      const raw=f.route.trim().toUpperCase().split(/\s+/)
      const joins=raw.flatMap((v,i)=>v===link.w&&raw[i+1]?.split('/')[0]===link.b?[i]:[])
      if(joins.length===1){
        raw.splice(joins[0]+1,0,link.end,link.w)
        filed=profile(raw.join(' '),f.altitude,f.flight_rules,f.departure)
        crossing.inferred=false
        crossing.confirmed=true
      }
    }
  }
  const {t,levels,changes}=filed, legs=[],unknown=[]
  const directCandidates=new Map()
  const matches=[],fra=new Set(),bands=new Map(),coverage=new Map()
  for(const row of rows){
    const [end,s]=row
    const expected=tokens(s)
    const crossing=exits.get(end)
    if(end!==f.arrival){
      if(own(airports,end)||!own(points,end))continue
      const exitIndex=crossing?crossing.i+1:t.indexOf(end,1)
      if(exitIndex<0)continue
      if(!coverage.has(end))coverage.set(end,exitIndex+1)
      if(crossing?.inferred)continue
      if(expected.at(-1)!==end)expected.push(end)
    }
    if(!expected.length)continue
    let prefix=crossing?[...t.slice(0,crossing.i+1),end]:t
    // The destination is also a separate flight plan field. An SRD's
    // terminal DCT to that airport can be implicit after the last fix.
    if(end===f.arrival){
      if(prefix.at(-1)===end)prefix=prefix.slice(0,-1)
      if(expected.length>1&&expected.at(-1)==='DCT'&&prefix.at(-1)!=='DCT')expected.pop()
    }
    const indices=matchRoute(expected,prefix,end===f.arrival)
    if(!indices&&prefix[0]===expected[0]&&(prefix.includes('DCT')||expected.includes('DCT'))){
      const length=end===f.arrival?prefix.length:coverage.get(end)
      const comparison=compareDirect(expected,prefix.slice(0,length),levels)
      if(comparison)directCandidates.set(row,comparison)
    }
    if(indices){
      matches.push(row)
      coverage.set(end,indices.length)
      for(const index of indices.fra)fra.add(index)
    }
  }
  filed.reviews=terminalReviews(f,filed,matches,coverage)
  const phaseNotes=[...new Set(filed.reviews.values())]
  for(const row of rows){
    const full=row[0]===f.arrival
    if(!full&&!coverage.has(row[0]))continue
    const length=coverage.get(row[0])??t.length
    const missingChange=!matches.includes(row)&&changes.some(c=>c.i<length-(full?0:1)&&!tokens(row[1]).includes(c.fix))
    const band=missingChange?{state:'skip',offRoute:true,text:'Level change off alternative · review'}:bandCheck(row,filed,length,full,matches.includes(row)&&own(airports,f.departure))
    bands.set(row,phaseNotes.length&&matches.includes(row)&&band.state!=='bad'?
      {...band,state:'skip',phase:true,text:phaseNotes.map(p=>p.text).join(' · ')+(band.state==='skip'?' · '+band.text:'')}:band)
  }

  const alternatives=rows.filter(row=>!matches.includes(row)&&
    (row[0]===f.arrival||(!domestic.length&&coverage.has(row[0]))||matches.some(m=>m[0]===row[0])))
  const options=[...matches,...alternatives]
  const inferred=[...exits].filter(([,x])=>x.inferred)
  const exitNote=inferred.map(([end,x])=>'Possible exit '+end+' on '+x.w+' · '+x.b+' is outside UK data. Verify continuation.').join(' ')
  let deviation=!matches.length&&t.length&&options.length&&!inferred.length?
    airwayDeviation(t,options.filter(r=>bands.get(r).state!=='bad'))||'Filed routing differs from the published routes to '+[...new Set(options.map(r=>r[0]))].join(', ')+'.':''
  // Keep matches together and use routing distance to order comparable alternatives.
  const rank={ok:0,skip:1,bad:2}
  const departureFix=token=>{
    const stem=token?.replace(/\d[A-Z]$/,'')
    return own(points,stem)?stem:token
  }
  const first=departureFix(t[0])
  const preference=row=>matches.includes(row)?0:
    first&&departureFix(tokens(row[1])[0])===first?1:2
  // Check the directional series separately from the SRD's numeric range.
  const seriesIssues=new Map(),alternativeIssues=new Map()
  if(!f.flight_rules||f.flight_rules==='I'){
    for(const row of options){
      if(!matches.includes(row)&&(bands.get(row).state==='bad'||bands.get(row).offRoute))continue
      const length=coverage.get(row[0])??t.length
      const full=row[0]===f.arrival
      const route=matches.includes(row)?t.slice(0,full?length:length-1):tokens(row[1])
      if(!full&&route.at(-1)!==row[0])route.push(row[0])
      const steps=changes.filter(c=>c.i<length-(full?0:1))
      let level=levels[0],step=0
      for(let i=0;i+2<route.length;i++){
        if(steps[step]?.fix===route[i])level=steps[step++].level
        const w=route[i+1]
        if(!own(ways,w))continue
        const line=path(route[i],w,route[i+2])
        if(!line){
          if(!matches.includes(row)&&!alternativeIssues.has(row))alternativeIssues.set(row,{state:'skip',text:w+' · No UK path · review'})
          continue
        }
        const rules=airwayRules(w,line)
        if(!matches.includes(row)){
          const result=assess(rules,level)
          if(result.state!=='ok'&&(!alternativeIssues.has(row)||result.state==='bad'))alternativeIssues.set(row,result)
        }
        const mismatch=seriesConflict(rules,level)
        if(mismatch&&!(matches.includes(row)&&filed.reviews.has(i+1))){seriesIssues.set(row,mismatch);break}
      }
    }
  }
  // Count a level conflict once, even when both the SRD and airway flag it.
  const priority=row=>{
    const band=bands.get(row)
    if(band.offRoute)return rank.bad
    if(band.series)return 1.5
    return Math.max(rank[band.state],seriesIssues.has(row)?1.5:0)
  }
  const comparisons=new Map()
  for(const row of options){
    const [end,s]=row
    comparisons.set(row,comparisonTokens(standardRoute(s,end),end,f.route,exits.get(end),f.arrival,f.departure))
  }
  const exact=new Set(matches)
  // Use the furthest equally suitable exit, independent of workbook row order.
  const extent=(a,b)=>coverage.get(b[0])-coverage.get(a[0])
  const byLevel=(a,b)=>priority(a)-priority(b)
  const byDestination=(a,b)=>Number(b[0]===f.arrival)-Number(a[0]===f.arrival)
  matches.sort((a,b)=>byDestination(a,b)||byLevel(a,b)||extent(a,b))
  const alternativeRank=r=>Math.max(rank[bands.get(r).state],rank[alternativeIssues.get(r)?.state]||0)
  options.sort((a,b)=>{
    const group=Number(exact.has(b))-Number(exact.has(a))
    if(group)return group
    const destination=byDestination(a,b)
    if(exact.has(a)){
      const pa=priority(a),pb=priority(b)
      // Numeric and parity failures are both conflicts. Prefer a destination
      // over an exit within the same assessment, then the closest level band.
      return Math.ceil(pa)-Math.ceil(pb)||destination||pa-pb||extent(a,b)
    }
    return alternativeRank(a)-alternativeRank(b)||
      comparisons.get(a).differences-comparisons.get(b).differences||
      destination||preference(a)-preference(b)
  })
  const equivalent=!matches.length&&options.find(row=>directCandidates.has(row)&&
    bands.get(row).state!=='bad'&&!seriesIssues.has(row))
  let last=-1
  t.forEach((x,i)=>{
    if(!own(points,x)){
      if(x!=='DCT'&&!own(ways,x))unknown.push(x)
      return
    }
    if(last>=0){
      const a=t[last],via=t.slice(last+1,i),w=via.join(' ')
      const tested=via.length===1&&own(ways,w)
      const line=tested&&path(a,w,x)
      const rules=line?airwayRules(w,line):[]
      const phase=filed.reviews.get(last+1)
      const vertical=line?(phase?{...phase}:assess(rules,levels[last])):null
      if(vertical)vertical.range=airwayDisplay(line,rules)
      if(vertical?.state==='bad'&&!vertical.direction&&!vertical.series){
        vertical.state='skip'
        const initial=vertical.maximum&&own(airports,f.departure)&&!changes.some(c=>c.i<=last)&&
          legs.every(l=>l.vertical?.initial)
        vertical.initial=Boolean(initial)
        if(vertical.maximum){
          const supported=initial&&matches.some(r=>r[2]!=='MC'&&bands.get(r).state==='ok')
          vertical.text=(supported?'Consistent with departure climb':
            initial?'Possible departure climb':'Review climb or descent')
          if(supported)vertical.state='ok'
        }else vertical.text+=' · review level'
      }
      legs.push({fromIndex:last,toIndex:i,w:w||'Direct',level:levels[last],vertical,line:line||[a,x],state:tested?(line?'ok':'bad'):fra.has(i)?'fra':'skip'})
    }
    last=i
  })
  t.forEach((x,i)=>{
    if(own(ways,x)&&(!own(points,t[i-1])||!own(points,t[i+1])))unknown.push(x)
  })
  // Use the same destination-aware comparison for ordering, labels and the deviation summary.
  const displayOptions=options
  const candidates=matches.length?options.filter(r=>matches.includes(r)&&r[0]===matches[0][0]):
    displayOptions.filter(r=>bands.get(r).state==='ok'&&!seriesIssues.has(r))
      .sort((a,b)=>comparisons.get(a).differences-comparisons.get(b).differences).slice(0,1)
  const bypass=srdSections(t,legs,candidates,f.arrival,fra)
  if(bypass&&deviation&&!equivalent)deviation=bypass
  const status=!t.length?'No route':legs.some(l=>l.state==='bad')?'Airway gap':
    legs.some(l=>l.vertical?.direction)?'Wrong direction':
    equivalent?'SRD equivalent (DCT)':matches.length?(matches.some(r=>r[0]===f.arrival)?'SRD match':'SRD match (Exit)'):deviation?'SRD deviation':'Review'
  const relevant=matches.filter(r=>r[0]===matches[0][0])
  const conflict=relevant.length&&relevant.every(r=>bands.get(r).state==='bad')
  const mcReview=relevant.length&&relevant.every(r=>r[2]==='MC'&&bands.get(r).state!=='ok')
  const transition=conflict&&status==='SRD match (Exit)'?
    transitionWarning(t,relevant[0][0],coverage.get(relevant[0][0]),options,bands):''
  const issue=relevant.map(r=>seriesIssues.get(r)).find(Boolean)
  const departureReview=!issue&&status.startsWith('SRD match')&&relevant.length&&
    relevant.every(r=>bands.get(r).climbFix)?bands.get(relevant[0]):null
  const reasons=new Set()
  if(status==='SRD deviation'&&deviation)reasons.add(deviation)

  if(conflict){
    const within=relevant.filter(r=>!bands.get(r).outside)
    for(const row of within.length?within:relevant)reasons.add(bands.get(row).text)
  }
  if(issue)reasons.add(issue.text)
  const fraPoints=fraChecks(f,filed,matches,fra)
  const warnings=[...fraPoints.values()].filter(p=>p.state==='bad'||p.state==='skip')
  for(const p of warnings.sort((a,b)=>Number(b.state==='bad')-Number(a.state==='bad')))reasons.add(p.text)
  if(departureReview)reasons.add(status+' to '+relevant[0][0]+' · '+departureReview.text)
  const phaseStatus=phaseNotes.length>1?'Review climb and descent':phaseNotes.length?'Review '+phaseNotes[0].phase:null
  for(const p of phaseNotes)reasons.add(p.text)
  const summary=departureReview?'Review departure level':issue&&status.startsWith('SRD match')?'Level mismatch':transition?'Airway transition mismatch':
    status.startsWith('SRD match')?(conflict?'Level mismatch':mcReview?'MC review':status):status
  const fraStatus=warnings.some(p=>p.state==='bad')?'Level mismatch':warnings.length?'Review FRA level':null
  const useFra=fraStatus&&(summary.startsWith('SRD match')||departureReview||summary==='Review'||summary==='SRD equivalent (DCT)')
  const reviewPhase=phaseStatus&&(summary.startsWith('SRD match')||summary==='MC review')
  return {status:useFra?fraStatus:reviewPhase?phaseStatus:summary,fraPoints,departureReview,alternativeIssues,comparisons,displayOptions,reasons:[...reasons],seriesIssues,issue,transition,legs,unknown,matches,options,equivalent,deviation:directCandidates.get(equivalent)||deviation,t,bands,changes,exitNote,exits}
}



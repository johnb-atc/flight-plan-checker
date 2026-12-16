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
// Return filed leg end indices within FRA, or null on a mismatch.
function matchRoute(expected,t,full){
  const fra=[]
  let j=0
  for(let i=0;i<expected.length;i++){
    if(expected[i]!=='<FRA>'){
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
function profile(route,altitude,rules){
  const t=tokens(route)
  const raw=(route||'').trim().toUpperCase().split(/\s+/)
  // Ignore boundary procedure names only when the adjacent fix confirms the stem.
  const procedure=(name,fix)=>own(points,fix)&&name===fix+name.slice(-2)&&/\d[A-Z]$/.test(name)
  if(t.length>1&&procedure(t[0],t[1])){t.shift();raw.shift()}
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
  return {t,levels,changes}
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
  if(errors.length)return {state:'bad',text:row[0]+' SRD '+(errors.every(c=>c.level>hi)?'maximum '+showLevel(hi):errors.every(c=>c.level<lo)?'minimum '+showLevel(lo):showLevel(lo)+'–'+showLevel(hi))+' · '+errors.map(c=>showLevel(c.level)+' from '+c.fix).join(', ')}
  if(starts.some(c=>c.level==null))return {state:'skip',text:'Level unknown'}
  if(lo==='MC')return minimumCruise(row,profile,stop,full)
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
      const via=route.slice(route.indexOf(left)+1,-1)
      const rejoin=t.indexOf(exit,i+2)
      const filed=t.slice(i+1,rejoin<0?i+4:rejoin+1).join(' ')
      return 'Filed '+filed+'. The SRD continues on '+airway+' from '+left+
        (via.length?' via '+via.join(' → '):'')+' to '+exit+'.'
    }
  }
  return ''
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
function check(f={}){
  const filed=profile(f.route,f.altitude,f.flight_rules)
  const {t,levels,changes}=filed, legs=[],unknown=[]
  const rows=own(standards,f.departure)?standards[f.departure]:[]
  const domestic=rows.filter(r=>r[0]===f.arrival)
  const exits=rows.length&&!domestic.length?airwayExits(t,rows):new Map()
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
    if(end===f.arrival&&own(airports,end)){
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
  for(const row of rows){
    const full=row[0]===f.arrival
    if(!full&&!coverage.has(row[0]))continue
    const length=coverage.get(row[0])??t.length
    const missingChange=!matches.includes(row)&&changes.some(c=>c.i<length-(full?0:1)&&!tokens(row[1]).includes(c.fix))
    bands.set(row,missingChange?{state:'skip',text:'Level change off alternative · review'}:bandCheck(row,filed,length,full,matches.includes(row)&&own(airports,f.departure)))
  }
  matches.sort((a,b)=>Number(b[0]===f.arrival)-Number(a[0]===f.arrival))
  const alternatives=rows.filter(row=>!matches.includes(row)&&
    (row[0]===f.arrival||(!domestic.length&&coverage.has(row[0]))||matches.some(m=>m[0]===row[0])))
  const options=[...matches,...alternatives]
  const inferred=[...exits].filter(([,x])=>x.inferred)
  const exitNote=inferred.map(([end,x])=>'Possible exit '+end+' on '+x.w+' · '+x.b+' is outside UK data. Verify continuation.').join(' ')
  const deviation=!matches.length&&t.length&&options.length&&!inferred.length?
    airwayDeviation(t,options.filter(r=>bands.get(r).state!=='bad'))||'Filed routing differs from the published routes to '+[...new Set(options.map(r=>r[0]))].join(', ')+'.':''
  // Preserve level priority, then prefer the filed route and its departure fix.
  const rank={ok:0,skip:1,bad:2}
  const departureFix=token=>{
    const stem=token?.replace(/\d[A-Z]$/,'')
    return own(points,stem)?stem:token
  }
  const first=departureFix(t[0])
  const preference=row=>matches.includes(row)?0:
    first&&departureFix(tokens(row[1])[0])===first?1:2
  // Check the directional series separately from the SRD's numeric range.
  const seriesIssues=new Map()
  if(!f.flight_rules||f.flight_rules==='I'){
    for(const row of options){
      if(!matches.includes(row)&&bands.get(row).state!=='ok')continue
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
        if(!line)continue
        const mismatch=seriesConflict(airwayRules(w,line),level)
        if(mismatch){seriesIssues.set(row,mismatch);break}
      }
    }
  }
  // Count a level conflict once, even when both the SRD and airway flag it.
  const priority=row=>Math.max(rank[bands.get(row).state],seriesIssues.has(row)?1.5:0)
  options.sort((a,b)=>Number(b[0]===f.arrival)-Number(a[0]===f.arrival)||
    priority(a)-priority(b)||
    preference(a)-preference(b))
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
      const vertical=line?assess(rules,levels[last]):null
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
      legs.push({w:w||'Direct',level:levels[last],vertical,line:line||[a,x],state:tested?(line?'ok':'bad'):fra.has(i)?'fra':'skip'})
    }
    last=i
  })
  t.forEach((x,i)=>{
    if(own(ways,x)&&(!own(points,t[i-1])||!own(points,t[i+1])))unknown.push(x)
  })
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
  if(departureReview)reasons.add(status+' to '+relevant[0][0]+' · '+departureReview.text)
  if(conflict)for(const row of relevant)reasons.add(bands.get(row).text)
  if(issue)reasons.add(issue.text)
  const summary=departureReview?'Review departure level':issue&&status.startsWith('SRD match')?'Level mismatch':transition?'Airway transition mismatch':
    status.startsWith('SRD match')?(conflict?'Level mismatch':mcReview?'MC review':status):status
  return {status:summary,departureReview,reasons:[...reasons],seriesIssues,issue,transition,legs,unknown,matches,options,equivalent,deviation:directCandidates.get(equivalent)||deviation,t,bands,changes,exitNote,exits}
}



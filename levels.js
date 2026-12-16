// IFR level series. Above FL410 the two sequences are spaced 4,000 ft apart.
function seriesAt(fl){
  if(fl<10||fl%10)return null
  if(fl<=410)return fl%20?'odd':'even'
  return (fl-410)%40===0?'odd':(fl-430)%40===0?'even':null
}
const cruiseLevels=Array.from({length:66},(_,i)=>(i+1)*10).filter(seriesAt)
const segmentCache=new Map()
function segmentRules(w,a,b){
  const key=w+' '+a+'–'+b
  if(segmentCache.has(key))return segmentCache.get(key)
  const pairs=ways[w], ids=[]
  pairs.forEach((pair,i)=>{if(pair.includes(a)&&pair.includes(b))ids.push(i)})
  const id=ids[0],data=db.limits[w]?.[id]
  const review=text=>({key,review:text})
  if(!data||ids.length!==1||!data.layers.length)return review('Missing or ambiguous segment')
  const dir=pairs[id][0]===a?'FORWARD':'BACKWARD'
  const layers=data.layers.filter(l=>l[0]===dir)
  if(!layers.length)return {key,error:'Wrong direction'}
  // A feet-based airway floor does not invalidate an explicit FL series.
  const [lower,upper]=data.bounds
  const feetFloor=Array.isArray(lower)&&lower[1]==='FT'&&lower[2]==='MSL'
  if(!Number.isFinite(upper)||(!Number.isFinite(lower)&&!feetFloor))
    return review('Unresolved airway limits')
  if(layers.some(([,status,lo,hi,series])=>status!=='OPEN'||!series||!Number.isFinite(lo)||!Number.isFinite(hi)))
    return review('Conditional or incomplete level data')
  const [base,top]=data.bounds.map((v,i)=>Number.isFinite(v)?v:(i?Infinity:0))
  const permitted=cruiseLevels.filter(fl=>fl>=base&&fl<=top&&
    layers.some(([,status,lo,hi,series])=>fl>=lo&&fl<=hi&&seriesAt(fl)===series))
  if(!permitted.length)return review('No resolved level series')
  const bands=layers.map(([,status,lo,hi,series])=>({
    lo:Math.max(base,lo),hi:Math.min(top,hi),series
  })).filter(b=>b.lo<=b.hi).sort((a,b)=>a.lo-b.lo)
  const rule={key,permitted,bands}
  if(data.mea)rule.review='Check separate minimum en-route altitude ('+data.mea.slice(0,2).join(' ')+')'
  segmentCache.set(key,rule)
  return rule
}
function airwayRules(w,line){
  return line.slice(1).map((b,i)=>segmentRules(w,line[i],b))
}
// Preserve breaks in a series and the different spacing above FL410.
function seriesLabel(levels){
  const spans=[]
  for(const series of ['odd','even']){
    let span=null
    for(const fl of cruiseLevels){
      if(seriesAt(fl)!==series)continue
      if(!levels.includes(fl)){span=null;continue}
      if(!span){span={start:fl,end:fl,series};spans.push(span)}
      span.end=fl
    }
  }
  return spans.sort((a,b)=>a.start-b.start).map(({start,end,series})=>
    showLevel(start)+(end===start?'':'–'+showLevel(end).slice(2))+' '+series).join(', ')
}
function airwayDisplay(line,rules){
  const groups=[]
  rules.forEach((rule,i)=>{
    const label=rule.permitted?seriesLabel(rule.permitted):rule.error||'Level data unavailable'
    if(groups.at(-1)?.label===label)groups.at(-1).end=line[i+1]
    else groups.push({start:line[i],end:line[i+1],label})
  })
  return groups.map(g=>(groups.length>1?g.start+'–'+g.end+' ':'')+g.label).join(' · ')
}
function seriesConflict(rules,level){
  const filed=seriesAt(level)
  if(!filed)return null
  for(const r of rules){
    const levels=r.permitted
    if(!levels||level<=levels[0]||level>=levels.at(-1)||levels.includes(level))continue
    const active=r.bands.filter(b=>level>=b.lo&&level<=b.hi)
    if(active.length&&active.every(b=>b.series!==filed)){
      const {series,lo,hi}=active[0]
      return {state:'bad',series,text:r.key+' · '+series+' flight level required ('+
        showLevel(lo)+'–'+showLevel(hi)+'), filed '+showLevel(level)}
    }
  }
  return null
}
function assess(rules,level){
  const wrong=rules.find(r=>r.error)
  if(wrong)return {state:'bad',direction:true,text:wrong.key+' · '+wrong.error}
  const conflict=seriesConflict(rules,level)
  if(conflict)return conflict
  let pending
  for(const r of rules){

    if(r.review||level==null){
      pending??={state:'skip',text:r.key+' · '+(r.review||'Level unknown')}
      if(!r.permitted||level==null)continue
    }
    const levels=r.permitted
    if(!levels.includes(level)){
      const reason=level<levels[0]?'below '+showLevel(levels[0]):level>levels.at(-1)?'above '+showLevel(levels.at(-1)):
        'outside permitted series ('+[...new Set(levels.map(seriesAt))].join('/')+')'
      return {state:'bad',maximum:level>levels.at(-1)?levels.at(-1):null,text:r.key+' · '+showLevel(level)+' '+reason}
    }
  }
  return pending||{state:'ok',text:'Direction and level checked'}
}
function minimumCruise(row,filed,stop,full,matched=false){
  const [end,s,,cap]=row
  // Retain the actual change points on matched airways.
  const route=matched?filed.t.slice(0,stop):tokens(s)
  if(!full&&route.at(-1)!==end)route.push(end)
  const changes=filed.changes.filter(c=>c.i<stop)
  let level=filed.levels[0],common=cruiseLevels.filter(fl=>fl<=cap)
  let pending='',count=0,change=0
  for(let i=0;i<route.length;i++){
    const w=route[i]
    if(changes[change]?.fix===w)level=changes[change++].level
    if(!own(ways,w)){
      if(!own(points,w))pending ||= w==='DCT'||w==='<FRA>'?'Direct or FRA section unchecked':'Unresolved '+w
      else if(own(points,route[i-1]))pending ||= 'Direct section unchecked'
      continue
    }
    const line=path(route[i-1],w,route[i+1])
    if(!line){pending ||= 'Unresolved path on '+w;continue}
    const rules=airwayRules(w,line)
    if(matched&&filed.reviews?.has(i))continue
    const result=assess(rules,level)
    if(result.state==='bad')return result
    if(result.state==='skip')pending=result.text
    for(const r of rules)if(r.permitted){
      count++
      common=common.filter(fl=>r.permitted.includes(fl))
    }
  }
  if(change<changes.length)pending='Review level changes against route'
  if(!count)return {state:'skip',text:pending||'No published airway minimum'}
  const summary=common.length?'Constant airway levels · '+common.map(showLevel).join(', '):'No common constant level'
  return {state:pending?'skip':'ok',text:(pending?pending:'Airway levels permitted')+' · '+summary}
}

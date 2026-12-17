function radCandidates(f,c){
  const results=[]
  if(f.flight_rules==='V')return results
  const {t,levels}=profile(f.route,f.altitude,f.flight_rules,f.departure)
  const includesAirport=(term,airport)=>airport&&(term===airport||RAD.groups[term]?.includes(airport))
  for(const row of RAD.caps||[]){
    if(includesAirport(row.dep,f.departure)&&includesAirport(row.arr,f.arrival))
      results.push({row,pair:row.dep+' → '+row.arr,scope:'Check flight level cap',info:['Initial '+showLevel(levels[0])+' · Verify time and crossing conditions']})
  }
  for(const row of RAD.departures||[]){
    if(includesAirport(row.dep,f.departure)&&row.fix&&row.fix===t[0])
      results.push({row,pair:row.dep+' · '+row.fix,scope:'Check departure conditions',info:['Review the applicable routing and exceptions']})
  }
  for(let i=1;i<t.length-1;i++){
    if(t[i]!=='DCT')continue
    const pair=t.slice(i-1,i+2).join(' ')
    const fl=levels[i-1],prior=levels[i-2]
    for(const row of RAD.direct[pair]||[]){
      const numeric=/^\d+$/.test(row.lo)&&/^\d+$/.test(row.hi)
      const outside=level=>level!=null&&numeric&&(level<+row.lo||level>+row.hi)
      const changed=prior!=null&&fl!=null&&fl!==prior
      const crosses=changed&&numeric&&Math.min(prior,fl)<=+row.hi&&Math.max(prior,fl)>=+row.lo
      const scope=crosses?'Level change overlaps band':outside(fl)?'Outside filed band':fl==null||!numeric?'Check levels':'Check conditions'
      const info=[(changed?showLevel(prior)+' → ':'')+showLevel(fl)+' · RAD '+row.lo+'–'+row.hi]
      const exc=row.rule.match(/^NOT AVBL FOR TFC\s+Except\s+DEP ([^\n]+)\s+Via (\w+)$/i)
      if(exc&&f.departure){
        const terms=exc[1].match(/[A-Z][A-Z_0-9]+/g)||[]
        const term=terms.find(x=>x===f.departure||RAD.groups[x]?.includes(f.departure))
        info.push(term?f.departure+' listed'+(term===f.departure?'':' in '+term)+' · verify via '+exc[2]:'Departure exception unconfirmed')
      }
      results.push({row,pair,scope,info,muted:outside(fl)&&!crosses})
    }
    for(const row of RAD.zones[pair]||[])
      results.push({row,pair,scope:'Activation unknown',info:[row.zone+' · Check activation times and vertical limits']})
  }
  for(const row of RAD.links){
    const [dep,via,start,w,mid,end]=row.parts
    if(f.departure!==dep||!t.includes(end))continue
    let started=false,passed=false,match=false
    for(const leg of c.legs){
      if(!passed){
        if(leg.w!==w||leg.state!=='ok')started=false
        else for(const fix of leg.line){
          if(fix===start)started=true
          if(started&&fix===mid)passed=true
        }
      }
      if(leg.line.at(-1)===end){match=passed;break}
    }
    results.push({row,pair:row.space,scope:'Check airspace',info:[start+' '+w+' '+mid+' then '+end+
      (match?' · Sequence found':' · Sequence unconfirmed'),'Verify passage through '+via]})
  }
  return results.sort((a,b)=>Number(!!a.muted)-Number(!!b.muted))
}
function radPanel(f,c){
  const date=new Date().toISOString().slice(0,10)
  const stale=date<RAD.start||date>=RAD.end||RAD.start.replaceAll('-','')!==String(db.date)
  const refs=radCandidates(f,c)
  const heading='<section class="rad" id="rad"><h3>RAD review · '+refs.length+' · '+esc(RAD.version)+'</h3>'+
    (stale?'<b class="bad">Historical or mismatched cycle · reference only</b>':'')+
    '<div class="muted">EUROCONTROL · '+esc(RAD.start)+' · UK subset · Partial checks only</div>'
  return heading+(refs.map(({row:r,pair,scope,info,muted})=>{
    const source=[r.sheet+' · row '+r.row,r.since+' – '+r.until,r.time,r.availability?'Availability column '+r.availability:'',r.rule,r.series,r.goal,r.note]
    return '<details data-rule="'+esc(r.sheet.replaceAll(' ','-'))+'-'+Number(r.row)+'"><summary><b>'+esc(r.id)+'</b> · '+esc(pair)+' · <span class="'+(muted?'muted':'skip')+'">'+esc(scope)+'</span></summary><pre>'+esc(source.filter(Boolean).join('\n'))+'</pre></details><div class="muted">'+info.map(esc).join(' · ')+'</div>'
  }).join('')||'<div class="muted">No matching references in the UK subset · availability unconfirmed.</div>')+
    '<div class="muted">Check dates, airspace and conditions manually. References do not establish availability.</div></section>'
}

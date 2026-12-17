"""Build the static site bundle from cycle-matched, private AIRAC inputs."""
from pathlib import Path
import datetime as dt, json, re, sys, subprocess
from lxml import html
import openpyxl
root=Path(__file__).resolve().parent
here=root/'AIRAC/rad-local'
src=root/'AIRAC/input'
def raw(file):
    return json.loads((src/file).read_text(encoding='utf8').split('=',1)[1].strip().rstrip(';'))
db,uk=raw('data.js'),raw('map.js')
DAY=dt.datetime.strptime(db['date'],'%Y%m%d').date()
if db['date']!=uk['date']:raise ValueError('Wrong UK map cycle')
book=openpyxl.load_workbook(here/'source.xlsx',read_only=True,data_only=True)
def rows(sheet):
    for number,r in enumerate(book[sheet].values,1):
        yield number,[str(x or '').replace('_x000D_','').strip() for x in r]
cover=' '.join(' '.join(r) for _,r in rows('Cover'))
revision=re.search(r'RAD (\d{4}) (V[\d.]+)',cover).group()
start=dt.datetime.strptime(re.search(r'Valid From\s*(\d\d/\d\d/\d{4})',cover)[1],'%d/%m/%Y').date()
if start!=DAY:raise ValueError('RAD AIRAC mismatch')
data=dict(version=revision,start=str(start),end=str(start+dt.timedelta(days=28)),caps=[],departures=[],groups={},direct={},zones={},links=[])
for sheet in ['Annex 1','Annex 2A','Annex 3A DEP','Annex 2B','Annex 2C','Annex 3B DCT']:
    for number,r in rows(sheet):
        if number==1 or not r[3] or r[0].upper().startswith('DEL'):continue
        ident=r[3]
        base=dict(id=ident,sheet=sheet,row=number,since=r[1],until=r[2])
        if sheet=='Annex 1':
            data['groups'][ident]=re.findall(r'\bEG[A-Z]{2}\b',r[4])
        elif sheet=='Annex 2A' and ident.startswith('EG'):
            data['caps'].append(dict(base,dep=r[4],arr=r[6],rule='Via '+r[5]+' '+r[7]+'\n'+r[8],time=r[9],goal=r[11],note=r[12]))
        elif sheet=='Annex 3A DEP' and ident.startswith('EG'):
            data['departures'].append(dict(base,dep=r[4],fix=r[5] or r[6],rule=r[7],time=r[8],goal=r[9],note=r[10]))
        elif sheet=='Annex 3B DCT' and ident.startswith('EG'):
            key=r[4]+' DCT '+r[5]
            data['direct'].setdefault(key,[]).append(dict(base,lo=r[6],hi=r[7],availability=r[8],rule=r[9],time=r[10],goal=r[11],note=r[12],series=r[13]))
        elif sheet=='Annex 2C' and ident.startswith('EG'):
            for key in set(re.findall(r'\b[A-Z0-9]{2,5} DCT [A-Z0-9]{2,5}\b',r[7])):
                data['zones'].setdefault(key,[]).append(dict(base,rule=r[6],note=r[7],zone=r[4]))
        elif sheet=='Annex 2B' and ident.startswith('EG'):
            # Only recognise the exact simple departure / exception syntax.
            m=re.fullmatch(r'NOT AVBL FOR TFC\s+DEP (EG[A-Z]{2})\s+Via ([^\n]+)\s+Except via\s+(\w+) (\w+) (\w+) and-then (\w+)',r[8],re.I)
            if m:data['links'].append(dict(base,rule=r[8],goal=r[11],time=r[9],space=r[7],parts=m.groups()))
book.close()
assert data['direct'] and data['groups']

def coords(value):
    parts=re.findall(r"""(\d+)°(\d+)'([\d.]+)"([NSEW])""",value)
    if len(parts)!=2 or parts[0][-1] not in 'NS' or parts[1][-1] not in 'EW':return
    return [round((int(d)+int(m)/60+float(s)/3600)*(-1 if side in 'SW' else 1),6) for d,m,s,side in parts]
def cells(tr):
    return [' '.join(a.text_content().split()) for a in tr.xpath('./td')]
def chapter(n):
    doc=html.parse(str(root/f'AIRAC/fr{n}.html'))
    if DAY.strftime('%d %b %Y').upper() not in doc.findtext('.//title','').upper():raise ValueError('French AIRAC mismatch')
    return doc
fixes={}
for tr in chapter('4.4').xpath('//tr'):
    r=cells(tr)
    if len(r)>=2 and re.fullmatch('[A-Z]{5}',r[0]) and coords(r[1]):
        fixes[r[0]]=coords(r[1])
chains=[]
for table in chapter('3.2').xpath('//table[starts-with(@id,"RTE-")]'):
    w=table.get('id')[4:]
    if w not in db['ways']:continue
    for body in table.xpath('./tbody'):
        line=[]
        for tr in body.xpath('./tr'):
            r=cells(tr)
            if len(r)<3 or not coords(r[2]):continue
            k=r[1]
            line.append(k)
            if re.fullmatch('[A-Z]{3,5}',k):fixes[k]=coords(r[2])
        for seq in (line,line[::-1]):
            if len(seq)>1 and seq[0] in uk['fixes'] and seq[0] in db['points'] and seq[0] in fixes and all(abs(a-b)<.01 for a,b in zip(fixes[seq[0]],db['points'][seq[0]])):
                chains.append([w,seq])
if not any(w=='UL612' and seq[0]=='XAMAB' and 'OGULO' in seq for w,seq in chains):raise ValueError('Check French route coverage')
# National coordinates stay separate to avoid overwriting identically named fixes.
import zipfile
regions={'France':dict(fixes=fixes,chains=chains)}
def irishCoord(text):
    m=re.fullmatch(r'(\d\d)(\d\d)(\d\d(?:\.\d+)?)N\s*(\d\d\d)(\d\d)(\d\d(?:\.\d+)?)W',text)
    if not m:return
    a,b,c,x,y,z=map(float,m.groups())
    return [a+b/60+c/3600,-x-y/60-z/3600]
def ireland(n):
    doc=html.parse(str(root/f'AIRAC/ei{n}.html'))
    if DAY.strftime('%d %b %Y').upper() not in doc.findtext('.//title','').upper():raise ValueError('Irish cycle mismatch')
    return doc
ei={}
routes=[]
for tr in ireland('4.4').xpath('//table[@id]/tbody/tr'):
    r=cells(tr)
    if len(r)>=2 and irishCoord(r[1]):ei[r[0]]=irishCoord(r[1])
for table in ireland('3.3').xpath('//table[@id]'):
    w=table.get('id')
    seq=[]
    for tr in table.xpath('./tbody/tr'):
        r=cells(tr)
        if len(r)!=5:continue
        k=re.search(r'\(([A-Z]{3})\)$',r[1])
        k=k[1] if k else r[1].split()[0].rstrip('*')
        if not irishCoord(r[2]) or not re.fullmatch('[A-Z]{3,5}',k):
            seq.append(None)
            continue
        ei[k]=irishCoord(r[2])
        seq.append(k)
    for line in (seq,seq[::-1]):
        if not line or line[0] not in uk['fixes'] or w not in db['ways']:continue
        end=line[0]
        if any(abs(a-b)>.01 for a,b in zip(ei[end],db['points'][end])):continue
        if None in line:line=line[:line.index(None)]
        if len(line)>1:routes.append([w,line])
regions['Ireland']=dict(fixes=ei,chains=routes)
if ['M17',['VATRY','KLY','DUB']] not in routes:raise ValueError('Check Irish M17')
# Selected endpoint pairs from route examples, not a complete ENR sequence.
if DAY.isoformat()!='2026-11-26':raise ValueError('Update sector release and review cross-border examples for this cycle')
def sectorCoord(value):
    degrees,minutes,seconds,ms=map(int,value[1:].split('.'))
    return (-1 if value[0] in 'WS' else 1)*(degrees+minutes/60+(seconds+ms/1000)/3600)
with zipfile.ZipFile(root/'AIRAC/uk2612.zip') as srczip, zipfile.ZipFile(root/'sector-source.zip','w',zipfile.ZIP_DEFLATED) as source:
    def sector(file):
        raw=srczip.read('UK-Sector-File-2026-12/'+file)
        source.writestr(file,raw)
        return raw.decode('utf8',errors='replace').splitlines()
    sector('LICENSE.md')
    source.writestr('README.txt','VATSIM UK Sector File 2026/12 contributors, GPL-3.0. Original source files from https://github.com/VATSIM-UK/UK-Sector-File/releases/tag/2026%2F12 . Decimal conversion and selection in build_bundle.py, December 2026.')
    vors=sector('Navaids/VOR_Non-UK.txt')
    for country,names,pairs in [
        ('Belgium',{'KOK','SPI','CIV','BUB','NIK'},['KONAN L607 KOK','KONAN UL607 KOK','KONAN UL607 SPI','KONAN UL607 REMBA']),
        ('Netherlands',{'AMS','RTM','EEL','SPL','EHV'},['REDFA L620 TACHA','MOLIX L17 PETIK'])]:
        geo={}
        for row in sector('Navaids/Fixes_Non-UK/FIXES_'+country+'.txt')+vors:
            r=row.split(';')[0].split()
            if len(r)==4 and r[0] in names:r.pop(1)
            if len(r)==3 and r[1].startswith('N') and r[2].startswith('E'):
                geo[r[0]]=[sectorCoord(v) for v in r[1:]]
        refs=[]
        for pair in pairs:
            a,w,b=pair.split()
            if a not in uk['fixes'] or b not in geo:raise ValueError(pair)
            refs.append([w,[a,b]])
        regions[country]=dict(fixes=geo,chains=refs,reference=True)
for country,r in regions.items():print(country,len(r['fixes']),r['chains'] if country!='France' else len(r['chains']))
bundle=dict(db=db,ukMap=uk,RAD=data,regions=regions)
subprocess.run(['node','pack.cjs'],cwd=root,input=json.dumps(bundle,separators=(',',':')).encode(),check=True)

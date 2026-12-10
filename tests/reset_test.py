import json,urllib.request,urllib.error,random,sys
B='http://127.0.0.1:8012/api.php?p='; A=json.load(urllib.request.urlopen(urllib.request.Request(B+'login',data=b'{"pin":"1234test"}')))['token']
def c(p,b=None,tok=A):
    try: return json.load(urllib.request.urlopen(urllib.request.Request(B+p,data=None if b is None else json.dumps(b).encode(),headers={'X-Token':tok} if tok else {})))
    except urllib.error.HTTPError as e: return {'_err':e.code,'msg':json.load(e).get('error')}
fails=[]
def ok(cond,*m):
    if not cond: fails.append(m); print('FEHLER',*m)
demo=[x for x in c('courses') if x['id']=='demo'][0]; cid=c('courses',dict(demo,name='Platz'))['id']
F=[('stableford','stableford',{}),('both','mixed',{}),('stroke','stroke',{}),('fourball','stableford',{}),('scramble','stableford',{'teamSize':2}),('match','match',{})]
for fmt,sc,extra in F:
  for multi in (False,True):
    day=dict(course=cid,format=fmt,scoring=sc,allowance=95,time='09:00',gap=10,startTee=1,**extra)
    body=dict(name=f'R {fmt} {multi}',teamCup=2,netClasses=True,**(dict(days=[dict(day,date='2027-05-01'),dict(day,date='2027-05-02')]) if multi else dict(day,date='2027-05-01')))
    r=c('rounds',body)
    if '_err' in r: print('anlegen',fmt,r); fails.append(fmt); continue
    rid=r['id']
    for i in range(8): c(f'rounds/{rid}/squad',dict(first=f'S{i}',last='T',hi=5+i*3,gender='M'))
    g=c('rounds/'+rid); ids=[p['id'] for p in g['squad']]
    fl=[{'players':[{'id':i,'team':(1+k//2 if fmt in('fourball','scramble','match') else None)} for k,i in enumerate(ids[j:j+4])]} for j in range(0,8,4)]
    for f in fl:
        for p in f['players']:
            if p['team'] is None: del p['team']
    x=c(f'rounds/{rid}/flights',{'flights':fl}); ok('_err' not in x,fmt,'flights',x)
    days=[d['id'] for d in g['days']] if multi else [rid]
    for di,did in enumerate(days):
        if di: c(f'rounds/{did}/flights',{'flights':fl})
        ok('_err' not in c(f'rounds/{did}/start',{}),fmt,'start')
        gd=c('rounds/'+did)
        for fx in gd['round']['flights']:
            lv=c('live/'+fx['code']); c(f"live/{fx['code']}/scores",{'items':[dict(unit=u['id'],hole=h,strokes=random.randint(3,6)) for u in lv['units'] for h in range(18)]})
            c(f"live/{fx['code']}/card",{'do':'save'})
        if di==0: c(f'rounds/{did}/finish',{})
    # Tag 1 (beendet) zurücksetzen
    before=c('rounds/'+days[0])
    flights_before=json.dumps(before['round']['flights'],sort_keys=True); squad_before=len(before['squad'])
    x=c(f'rounds/{days[0]}/reset',{}); ok('_err' not in x,fmt,'reset',x)
    a=c('rounds/'+days[0])
    ok(a['state']=='draft',fmt,'state',a['state'])
    ok(json.dumps(a['round']['flights'],sort_keys=True)==flights_before,fmt,'flights gleich')
    ok(len(a['squad'])==squad_before,fmt,'kader gleich')
    ok(all(s.get('card') is None and not s.get('done') for s in a['status']),fmt,'status leer',a['status'][:1])
    lv=c('live/'+a['code'],tok=None); ok(lv.get('state')=='draft',fmt,'live draft')
    if multi:
        b=c('rounds/'+days[1]); ok(b['state']=='live',fmt,'tag2 bleibt live')
        lv2=c('live/'+b['round']['flights'][0]['code']); ok(any(s for s in lv2.get('scores',[]) ) or lv2.get('units'),fmt,'tag2 scores da')
        t=c('total/'+a['code'],tok=None); ok('_err' not in t,fmt,'total',t)
    # zweimal zurücksetzen geht nicht, neu starten geht
    ok(c(f'rounds/{days[0]}/reset',{}).get('_err')==409,fmt,'reset im Entwurf')
    ok('_err' not in c(f'rounds/{days[0]}/start',{}),fmt,'neu starten')
    fx=c('rounds/'+days[0])['round']['flights'][0]
    lv=c('live/'+fx['code']); ok(all(all(v is None for v in (u.get('scores') or [None])) for u in lv['units']) if lv['units'] and 'scores' in lv['units'][0] else True,fmt,'scores leer')
    ok(c(f"live/{fx['code']}/scores",{'items':[dict(unit=lv['units'][0]['id'],hole=0,strokes=4)]}).get('_err') is None,fmt,'wieder eintragen')
    print('ok' if not fails else '..',fmt,multi)
# Fremde dürfen nicht
ok(c(f'rounds/{rid}/reset',{},tok=None).get('_err') in (401,403),'ohne Login')
print('Alle Tests bestanden' if not fails else f'{len(fails)} Fehler')

import os
HUB=os.environ.get('RETUNED_HUB','http://192.168.1.10:4600')
import re,json
p='/etc/wolf/cfg/config.toml'; s=open(p).read(); open(p+'.bak-gen','w').write(s)
lib=[g for g in json.load(open('/srv/games/library.json'))['items'] if 'server' in g.get('hosts',['server'])]
systems=sorted({g['system'] for g in lib})
common=["'/opt/games/bios:/home/retro/bioses:rw'","'/opt/games/retroarch-cores:/home/retro/.config/retroarch/cores:rw'","'/opt/games/startup-app.sh:/opt/gow/startup-app.sh:ro'","'/opt/games/lm-quit.py:/opt/gow/lm-quit.py:ro'"]
roms=[f"'/srv/games/roms/{x}:/ROMs/{x}:ro'" for x in systems]
blocks=re.split(r'(?m)^(?=\s*\[\[profiles(?:\.apps)?\]\]\s*$)',s)

blocks=[b for b in blocks if "name = 'LM-" not in b]
esde=next(b for b in blocks if "title = 'Games (ES-DE)'" in b)
def mounts(lst): return 'mounts = [\n          '+',\n          '.join(lst)+'\n        ]'

blocks=[re.sub(r'mounts = \[.*?\]',mounts(roms+common+["'/opt/games/ES-DE:/home/retro/ES-DE:rw'"]),b,count=1,flags=re.S) if b is esde else b for b in blocks]
esde=next(b for b in blocks if "title = 'Games (ES-DE)'" in b)
apps=[]
for g in lib:
    t=g['title'].replace("'","’").replace(':',' -')
    b=esde.replace("title = 'Games (ES-DE)'",f"title = '{t}'").replace("name = 'WolfES-DE'",f"name = 'LM-{g['id']}'")
    b=re.sub(r"icon_png_path = '[^']*'",f"icon_png_path = '{HUB}/api/games/art/{g['id']}'",b)
    if 'icon_png_path' not in b: b=b.replace(f"title = '{t}'",f"icon_png_path = '{HUB}/api/games/art/{g['id']}'\n    title = '{t}'",1)
    rom='/ROMs/'+g['rom'][len('roms/'):]
    b=re.sub(r"env = \[(.*?)\]",lambda m:"env = ["+m.group(1).rstrip()+f", 'LM_SYSTEM={g['system']}', "+json.dumps('LM_ROM='+rom)+(f", 'LM_CORE={g['core']}'" if g.get('core') else '')+" ]",b,count=1,flags=re.S)
    b=re.sub(r'mounts = \[.*?\]',mounts([f"'/srv/games/roms/{g['system']}:/ROMs/{g['system']}:ro'"]+common),b,count=1,flags=re.S)
    apps.append(b)
out=[];prof=0
for b in blocks:
    if re.match(r'\s*\[\[profiles\]\]',b):
        prof+=1
        if prof==2: out+=apps
    out.append(b)
if prof<2: out+=apps
s=''.join(out); open(p,'w').write(s); print('apps',len(apps), s.count("name = 'LM-"))

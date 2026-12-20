import os



import http.server, socket, json, urllib.parse, http.client, subprocess, time
SOCK='/tmp/sockets/wolf.sock'; ALLOW=set(os.environ.get('BRIDGE_ALLOW','127.0.0.1').split(','))
class U(http.client.HTTPConnection):
    def __init__(s): super().__init__('localhost')
    def connect(s): s.sock=socket.socket(socket.AF_UNIX); s.sock.connect(SOCK)
def wolf(method,path,body=None):
    c=U(); c.request(method,path,body=json.dumps(body) if body is not None else None,headers={'Content-Type':'application/json'})
    return json.loads(c.getresponse().read() or b'{}')
class H(http.server.BaseHTTPRequestHandler):
    def out(s,code,obj):
        b=json.dumps(obj).encode(); s.send_response(code); s.send_header('Content-Type','application/json'); s.send_header('Content-Length',str(len(b))); s.end_headers(); s.wfile.write(b)
    def guard(s):
        if s.client_address[0] not in ALLOW: s.out(403,{'error':'forbidden'}); return False
        return True
    def do_GET(s):
        if not s.guard(): return
        if s.path.startswith('/sessions'): return s.out(200,wolf('GET','/api/v1/sessions'))
        if s.path.startswith('/idle'): return s.out(200,{'idle_s':IDLE_S,'ping_age':{k:round(time.time()-v) for k,v in last_ping.items()}})
        if s.path.startswith('/apps'): return s.out(200,{'apps':[{'id':a.get('id'),'title':a.get('title')} for a in wolf('GET','/api/v1/apps').get('apps',[])]})
        s.out(404,{})
    def do_POST(s):
        if not s.guard(): return
        u=urllib.parse.urlparse(s.path); q=urllib.parse.parse_qs(u.query)
        if u.path=='/wake':

            sent=[]
            for mac in (q.get('mac') or [''])[0].split(','):
                h=mac.replace(':','').replace('-','').strip()
                if len(h)!=12: continue
                pkt=bytes.fromhex('ff'*6+h*16)
                k=socket.socket(socket.AF_INET,socket.SOCK_DGRAM); k.setsockopt(socket.SOL_SOCKET,socket.SO_BROADCAST,1)
                for port in (9,7): k.sendto(pkt,(os.environ.get('WOL_BROADCAST','255.255.255.255'),port))
                k.close(); sent.append(mac)
            return s.out(200,{'ok':True,'sent':sent})
        if u.path=='/stop':
            ip=(q.get('ip') or [''])[0]; stopped=[]
            for x in wolf('GET','/api/v1/sessions').get('sessions',[]):
                if not ip or x.get('client_ip')==ip:
                    wolf('POST','/api/v1/sessions/stop',{'session_id':x['client_id']}); stopped.append(x.get('client_id'))


            t0=time.time()
            while stopped and time.time()-t0<10:
                ps=subprocess.run(['docker','ps','-q']+sum([['--filter','name=_'+str(c)] for c in stopped],[]),capture_output=True,text=True).stdout.strip()
                if not ps: break
                time.sleep(0.5)


            if stopped:
                left=subprocess.run(['docker','ps','-q']+sum([['--filter','name=_'+str(c)] for c in stopped],[]),capture_output=True,text=True).stdout.split()
                if left: subprocess.run(['docker','stop','-t','3']+left,capture_output=True)


                time.sleep(2.5)
            return s.out(200,{'ok':True,'stopped':stopped,'waited':round(time.time()-t0,1)})
        s.out(404,{})
    def log_message(s,*a): pass





import threading
IDLE_S=600; last_ping={}; seen_since={}
def events():
    while True:
        try:
            c=U(); c.request('GET','/api/v1/events'); r=c.getresponse(); ev=None
            while True:
                line=r.readline()
                if not line: break
                line=line.decode(errors='ignore').strip()
                if line.startswith('event:'): ev=line[6:].strip()
                elif line.startswith('data:') and ev and 'Ping' in ev:
                    try: last_ping[json.loads(line[5:]).get('client_ip')]=time.time()
                    except Exception: pass
        except Exception: pass
        time.sleep(5)
def reaper():
    while True:
        time.sleep(60)
        try:
            now=time.time()
            for x in wolf('GET','/api/v1/sessions').get('sessions',[]):
                cid=str(x.get('client_id')); ip=x.get('client_ip')
                seen_since.setdefault(cid,now)
                quiet=now-max(last_ping.get(ip,0),seen_since[cid])
                if quiet<IDLE_S: continue
                cs=subprocess.run(['docker','ps','-q','--filter','name=_'+cid],capture_output=True,text=True).stdout.split()
                for k in cs: subprocess.run(['docker','exec',k,'bash','-c','echo -n QUIT > /dev/udp/127.0.0.1/55355'],capture_output=True,timeout=10)
                if cs: time.sleep(6)
                wolf('POST','/api/v1/sessions/stop',{'session_id':x['client_id']})
                time.sleep(3)
                left=subprocess.run(['docker','ps','-q','--filter','name=_'+cid],capture_output=True,text=True).stdout.split()
                if left: subprocess.run(['docker','stop','-t','5']+left,capture_output=True)
                seen_since.pop(cid,None)
                print(time.strftime('%F %T'),'reaped idle session',cid,ip,'quiet',int(quiet),'s',flush=True)
        except Exception as e: print('reaper error',e,flush=True)
threading.Thread(target=events,daemon=True).start()
threading.Thread(target=reaper,daemon=True).start()
http.server.ThreadingHTTPServer(('0.0.0.0',47990),H).serve_forever()








import os, sys, time, glob, struct, select, socket, signal, subprocess

EMU = sys.argv[1] if len(sys.argv) > 1 else 'retroarch'
HOLD = 1.5
EV_KEY, BTN_MODE = 1, 0x13c
FMT = 'llHHi'; SZ = struct.calcsize(FMT)
fds = {}
down = {}

def log(m):
    try:
        with open('/tmp/lm-quit.log', 'a') as f: f.write(time.strftime('%H:%M:%S ') + m + '\n')
    except Exception: pass

def scan():
    for p in glob.glob('/dev/input/event*'):
        if p in fds.values(): continue
        try:
            name = open('/sys/class/input/' + os.path.basename(p) + '/device/name').read().strip()
        except Exception: continue
        n = name.lower()
        if not any(k in n for k in ('pad', 'controller', 'joystick', 'dualsense', 'xbox', 'gamepad')): continue
        try:
            fd = os.open(p, os.O_RDONLY | os.O_NONBLOCK); fds[fd] = p; log('watching ' + p + ' ' + name)
        except OSError as e: log('cannot open ' + p + ': ' + str(e))

def pids(name):
    out = subprocess.run(['pgrep', '-f', name], capture_output=True, text=True).stdout.split()
    return [int(x) for x in out if int(x) != os.getpid()]

def quit_game():
    log('quit ' + EMU)
    if EMU == 'retroarch':
        try:
            s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM); s.sendto(b'QUIT', ('127.0.0.1', 55355)); s.close()
        except Exception as e: log('udp ' + str(e))
        sig, procs = signal.SIGTERM, 'retroarch'
    else:
        sig, procs = signal.SIGTERM, 'pcsx2'
        for p in pids(procs):
            try: os.kill(p, sig)
            except Exception: pass
    t0 = time.time()
    while time.time() - t0 < 6:
        if not pids(procs): return
        time.sleep(0.3)
    for p in pids(procs):
        try: os.kill(p, signal.SIGTERM if EMU == 'retroarch' else signal.SIGKILL)
        except Exception: pass
    time.sleep(3)
    for p in pids(procs):
        try: os.kill(p, signal.SIGKILL)
        except Exception: pass

last_scan = 0
while True:
    if time.time() - last_scan > 2: scan(); last_scan = time.time()
    r = select.select(list(fds), [], [], 0.25)[0] if fds else (time.sleep(0.25) or [])
    for fd in r:
        try: data = os.read(fd, SZ * 64)
        except BlockingIOError: continue
        except OSError:
            os.close(fd); fds.pop(fd, None); down.pop(fd, None); continue
        for i in range(0, len(data) - SZ + 1, SZ):
            _, _, typ, code, val = struct.unpack(FMT, data[i:i + SZ])
            if typ == EV_KEY and code == BTN_MODE:
                if val == 1: down[fd] = time.time()
                elif val == 0: down.pop(fd, None)
    now = time.time()
    if any(now - t >= HOLD for t in down.values()):
        down.clear(); quit_game(); time.sleep(5)

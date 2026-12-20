import os
import re, glob, sys, json
SETS = sys.argv[1].split()
src = {}
for f in glob.glob(os.environ.get('FBNEO_SRC','./fbneo') + '/src/burn/**/*.cpp', recursive=True) + glob.glob(os.environ.get('FBNEO_SRC','./fbneo') + '/src/burn/**/*.h', recursive=True):
    try: src[f] = open(f, encoding='latin-1').read()
    except Exception: pass
MAC = {}
for t in src.values():
    for m in re.finditer(r'#define\s+(\w+)\(([^)]*)\)\s*\\\n((?:.*\\\n)*.*)', t):
        MAC.setdefault(m.group(1), (m.group(2), m.group(3).replace('\\\n', '\n')))
def expand(body, depth=0):
    if depth > 3: return body
    def rep(m):
        n = m.group(1)
        if n not in MAC: return m.group(0)
        params = [p.strip() for p in MAC[n][0].split(',') if p.strip()]
        args = [a.strip() for a in m.group(2).split(',')]
        b = MAC[n][1]
        for p, a in zip(params, args): b = re.sub(r'\b' + re.escape(p) + r'\b', a, b)
        return b
    nb = re.sub(r'\b([A-Z][A-Z0-9_]+)\(([^()]*)\)', rep, body)
    return nb if nb == body else expand(nb, depth + 1)
def list_body(name, home=None):
    pat = re.compile(r'static\s+struct\s+BurnDIPInfo\s+' + re.escape(name) + r'DIPList\s*\[\s*\]\s*=\s*\{(.*?)\n\};', re.S)
    for t in ([home] if home else []) + list(src.values()):
        m = pat.search(t)
        if m: return expand(m.group(1))
    return ''
def info_lists(name, home=None):
    for t in ([home] if home else []) + list(src.values()):
        if re.search(r'STDDIPINFO\(\s*' + re.escape(name) + r'\s*\)', t): return [name]
        m = re.search(r'STDDIPINFOEXT\(\s*' + re.escape(name) + r'\s*,\s*(\w+)\s*,\s*(\w+)\s*\)', t)
        if m: return [m.group(1), m.group(2)]
    return [name]
def groups(body):
    gs = []; cur = None
    for m in re.finditer(r'\{\s*([^,{}]+?)\s*,\s*([^,{}]+?)\s*,\s*([^,{}]+?)\s*,\s*([^,{}]+?)\s*,\s*(NULL|"[^"]*")\s*\}', body):
        a, b, c, d, s = m.groups()
        if b.strip().lower() == '0xfe':
            cur = [s.strip('"'), []]; gs.append(cur)
        elif cur is not None and s != 'NULL' and b.strip().lower() == '0x01':
            cur[1].append(s.strip('"'))
    return gs
res = {}
for st in SETS:
    drv = None; home = None
    for t in src.values():
        m = re.search(r'struct\s+BurnDriver\w*\s+BurnDrv\w+\s*=\s*\{\s*"' + re.escape(st) + r'"\s*,(.*?)\};', t, re.S)
        if m: drv = m.group(1); home = t; break
    if not drv: res[st] = 'NO DRIVER'; continue
    dn = [mm.group(1) for mm in re.finditer(r'\b(\w+)DIPInfo\b', drv)]
    if not dn: res[st] = 'no dips'; continue
    gs = []
    for L in info_lists(dn[0], home): gs += groups(list_body(L, home))
    seen = {}; out = {}
    for n, opts in gs:
        k = n.replace(' ', '_')
        seen[k] = seen.get(k, 0) + 1
        if seen[k] > 1: k = k + '_' + str(seen[k])
        out[k] = opts
    res[st] = out
print(json.dumps(res))

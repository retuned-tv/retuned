import json, re, subprocess, sys
SETS = "1942 1943 19xx aburner2 altbeast arkanoid baddudes blazstar bombjack bublbobl commando contra ddonpach ddragon dkong dspirit fantzone ffight forgottn frogger galaga galaga88 galaxian garou gberet ghouls gng goldnaxe gradius3a hcastle ikari kof98 loht mk mrheli mslug mslug2 mslug3 mslug4 mslug5 mslugx nemesis ninjaw offroad ordyne outrun pacland parodius pdrift raiden2 rastan renegade robokid rtype s1945 sf sf2hf sfiii3 shangon sharrier shdancer shinobi shocktro sidearms silkworm smashtv starwars strider tfrceac thndrbld tmnt tmnt2 truxton twincobr unsquad vigilant vulcan yieari".split()
d = json.loads(subprocess.run(['python3', 'dips2.py', ' '.join(SETS)], capture_output=True, text=True).stdout)
DIFF = re.compile(r'^(Difficulty(_\d)?|Game_Difficulty|Level|Game_Level|Difficulty_Level|Rank|Game_Rank)$', re.I)
LIVES = re.compile(r'^(Lives(_\d)?|Life|Players|Ships|Fighters|Number_of_fighters|Number_of_Lives|Stock|Heli|Planes|Player_Count|Men|Starting_Shields)$', re.I)
def easiest(opts):
    for key in ('easiest', 'very easy', 'easy', 'easier', 'normal', 'medium', 'moderate'):
        for o in opts:
            if key in o.lower(): return o
    nums = [o for o in opts if re.fullmatch(r'\d+', o)]
    if nums: return min(nums, key=int)
    return None
def most(opts):
    nums = [o for o in opts if re.fullmatch(r'\d+', o) and int(o) < 100]
    return max(nums, key=int) if nums else None
plan = {}; notes = {}
for st in SETS:
    g = d.get(st)
    if not isinstance(g, dict) or not g: notes[st] = 'no difficulty/lives DIPs (%s)' % g; plan[st] = {}; continue
    p = {}
    for k, opts in g.items():
        if DIFF.match(k):
            v = easiest(opts)
            if v: p[k] = v
        elif LIVES.match(k):
            v = most(opts)
            if v: p[k] = v
        elif k in ('Allow_Continue', 'Continue', 'Continues'):
            for v in ('On', 'Yes', 'Allow'):
                if v in opts: p[k] = v; break
        elif k == 'Strength_of_Player' and 'Strong' in opts: p[k] = 'Strong'
    plan[st] = p
    if not any(DIFF.match(k) or LIVES.match(k) for k in p): notes[st] = 'no difficulty/lives DIPs; keys=' + ','.join(g)[:200]
json.dump(plan, open('plan.json', 'w'), indent=0)
for st in SETS: print(st, plan[st], ('  !! ' + notes[st]) if st in notes else '')

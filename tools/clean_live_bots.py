# Removes every test bot (account name bot_...) from a lobby server's data: run ON the lobby machine with the service
# stopped (docs/superpowers/specs/2026-12-17-live-bots-design.md). Backs up first; prints counts only, never names
# or other player data.
#   python3 clean_live_bots.py /var/lib/sc6netplay            (reports dir: <data>/reports)
import json, os, re, shutil, sys, time

data = sys.argv[1]
acc_f, tn_f, rep_d = os.path.join(data, 'accounts.json'), os.path.join(data, 'tournaments.json'), os.path.join(data, 'reports')
stamp = time.strftime('%Y%m%d-%H%M%S')
bak = f'/root/sc6netplay-data-before-botclean-{stamp}'
shutil.copytree(data, bak)
print('backup:', bak)

acc = json.load(open(acc_f, encoding='utf-8-sig'))
bot = lambda p: re.match(r'^bot_', str(p.get('username', '')), re.I)
ids = {p['id'] for p in acc['players'] if bot(p)}
before = len(acc['players'])
acc['players'] = [p for p in acc['players'] if p['id'] not in ids]
links = 0
for p in acc['players']:
    for k in ('friends', 'friendIn', 'friendOut', 'blocked', 'recent'):
        v = p.get(k)
        if isinstance(v, list):
            keep = [x for x in v if not (x in ids or (isinstance(x, dict) and (x.get('id') in ids or x.get('opponent') in ids)))]
            links += len(v) - len(keep); p[k] = keep
        elif isinstance(v, dict):
            for i in [i for i in v if i in ids]: del v[i]; links += 1
s0 = len(acc.get('sessions', {}))
acc['sessions'] = {t: s for t, s in acc.get('sessions', {}).items() if not (set(map(str, s.values())) & ids if isinstance(s, dict) else False)}
def write(f, obj):   # keeps the owner (the service user) and mode of the file it replaces
    st = os.stat(f); tmp = f + '.tmp'
    with open(tmp, 'w', encoding='utf-8') as o: json.dump(obj, o, indent=1, ensure_ascii=False)
    os.chown(tmp, st.st_uid, st.st_gid); os.chmod(tmp, st.st_mode); os.replace(tmp, f)
write(acc_f, acc)
print(f'accounts: removed {len(ids)} bot accounts ({before} -> {len(acc["players"])}), {links} links to them, {s0 - len(acc["sessions"])} sessions')

if os.path.exists(tn_f):
    tn = json.load(open(tn_f, encoding='utf-8-sig'))
    items = tn if isinstance(tn, list) else tn.get('tournaments', tn.get('items', []))
    def botty(t):
        host = t.get('hostId', t.get('host_id', ''))
        ents = [e.get('id') for e in t.get('entrants', [])]
        return host in ids or (ents and all(e in ids for e in ents))
    keep = [t for t in items if not botty(t)]
    for t in keep: t['entrants'] = [e for e in t.get('entrants', []) if e.get('id') not in ids]
    removed = len(items) - len(keep)
    if isinstance(tn, list): tn = keep
    elif 'tournaments' in tn: tn['tournaments'] = keep
    elif 'items' in tn: tn['items'] = keep
    write(tn_f, tn)
    print(f'tournaments: removed {removed} bot tournaments')

n = 0
if os.path.isdir(rep_d):
    for f in os.listdir(rep_d):
        m = re.match(r'^\d{8}-(.+)-[0-9a-f]{6}\.json\.gz$', f)
        if m and m.group(1) in ids: os.remove(os.path.join(rep_d, f)); n += 1
print(f'reports: removed {n} bot reports')

import json, re, sys
d = json.load(open('tree.json'))
F = [t for t in d['tree'] if t['type'] == 'blob' and t['path'].lower().endswith('.wav')]
RULES = {   # inst: (folder, regex the filename must match)
 'violins':  ('Strings/Violin Section/susVib', r'_v2\.wav$'),
 'celli':    ('Strings/Cello Section/susvib', r'_v3_1\.wav$'),
 'basses':   ('Strings/Solo Contrabass/SusVib', r'_v3_rr1\.wav$'),
 'spic':     ('Strings/Cello Section/spic', r'_v2_RR1\.wav$'),
 'pizz':     ('Strings/Violin Section/Pizz', r'_v2_rr1\.wav$'),
 'harp':     ('Strings/Harp', r'_[A-G]#?[2-6]_m?[fp]\.wav$'),
 'horns':    ('Brass/F Horn/sus', r'_v2_1\.wav$|_(D4|F4)_v1_1\.wav$'),
 'brass':    ('Brass/Trumpet/sus', r'_v3_rr1\.wav$'),
 'trombone': ('Brass/Tenor Trombone/sus', r'_v2_1\.wav$'),
 'flute':    ('Woodwinds/Flute/susvib', r'_v1_1\.wav$'),
 'clarinet': ('Woodwinds/Clarinet/susLong', r'_v2_rr1_sum\.wav$'),
 'oboe':     ('Woodwinds/Oboe/Vib', r'_v3_Main\.wav$'),
 'timpani':  ('Percussion/Timpani', r'_v4_rr1_Sum\.wav$'),
 'timproll': ('Percussion/Timpani/Rolls', r'Timpani[135]_Roll_v[45]_rr1'),
 'celesta':  ('Percussion/Glock', r'\.wav$'),
 'piano':    ('Keys/Upright Piano', r'Player_dyn2_rr1_0(1[2-9]|2\d|30)\.wav$'),
}
sel = []
for inst, (folder, rx) in RULES.items():
  fs = [t for t in F if t['path'].rsplit('/', 1)[0] == folder and re.search(rx, t['path'])]
  sel += [(inst, t['path'], t['size']) for t in fs]
  print(f"{inst:9s} {len(fs):3d} files {sum(t['size'] for t in fs)/1e6:6.1f} MB")
print('TOTAL', len(sel), round(sum(s for *_, s in sel)/1e6, 1), 'MB')
json.dump(sel, open('selection.json', 'w'))

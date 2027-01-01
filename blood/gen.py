# Writes exports.blood: a thin export for each function the app calls.
import re
out=['/// The calls the app makes: thin exports over `geo.blood`, `layers.blood`, `mesh.blood`, `turn.blood`, `clear.blood`, `hollow.blood` and `melt.blood`. Made by gen.py.\nnamespace geo\n']
src=open('geo.blood').read()+open('layers.blood').read()+open('mesh.blood').read()+open('turn.blood').read()+open('clear.blood').read()+open('hollow.blood').read()+open('melt.blood').read()
for n in 'weld normals links ridges grid hits inside column_clear bar_clear gap_clear strand_fits sort_order activate cut count_rows sweep encode pixels islands gaps meets weld_at weld_near distinct edges sides tree crossings cast starts spread cubes rod curve pack cells shrink inside_of lattice posts row_starts carve offset both soften gather skin pools pierce melt_room melt_field melt_trim melt_count melt_skin melt_smooth slabs suction'.split():
    m=re.search(r'pub fn '+n+r'\((.*?)\)( -> \w+)? \{',src)
    sig=[];args=[]
    for q in [q.strip() for q in re.split(r', (?![^\[]*\])',m[1])]:
        nm=q.split(':')[0]; wide=q.endswith(': u64')
        sig.append(q.replace(': u64',': u32')); args.append(nm+('.to_u64()' if wide else ''))
    ret=(m[2] or '')[4:]; call=f"{n}({', '.join(args)})"
    body=call+'.to_u32()' if ret=='u64' else f'if {call} {{ 1 }} else {{ 0 }}' if ret=='bool' else call
    out.append(f'@export("geo_{n}")\npub fn geo_{n}({", ".join(sig)}){" -> i32" if ret=="i32" else " -> u32" if ret else ""} {{ {body} }}\n')
open('exports.blood','w').write('\n'.join(out))

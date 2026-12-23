"""Writes public/apartments/demo-furnished.json: the demo apartment with a starter layout."""
import json, math, pathlib
root = pathlib.Path(__file__).resolve().parent.parent / 'public/apartments'
P = math.pi
def item(asset, pos, rot, dims, color=None, lumens=None, kelvin=2700, _n=[0]):
    _n[0] += 1
    i = dict(id=f'demo-{_n[0]}', assetId=asset, position=pos, rotation=round(rot, 4), dims=dims)
    if color: i['color'] = color
    if lumens: i['light'] = dict(on=True, lumens=lumens, temperature=kelvin)
    return i
items = [
 item('rug', [2.0, 0, 5.4], P/2, [2.9, 0.01, 2.1]),
 item('sofa-3', [0.61, 0, 5.4], P/2, [2.28, 0.88, 0.95]),
 item('coffee-table', [1.95, 0, 5.4], P/2, [1.1, 0.4, 0.6]),
 item('book-stack', [1.95, 0.4, 5.15], 0.4, [0.25, 0.11, 0.19]),
 item('vase', [1.9, 0.4, 5.7], 0, [0.18, 0.32, 0.18]),
 item('armchair', [3.5, 0, 6.55], -2.36, [0.86, 0.86, 0.9]),
 item('tv-unit', [4.82, 0, 5.75], -P/2, [1.8, 0.5, 0.42]),
 item('tv', [4.82, 0.5, 5.75], -P/2, [1.23, 0.77, 0.26]),
 item('floor-lamp', [0.42, 0, 3.92], 0, [0.42, 1.6, 0.42], lumens=800),
 item('plant-fiddle', [0.62, 0, 6.88], 0.6, [0.65, 1.5, 0.65]),
 item('round-table', [2.3, 0, 2.55], 0, [1.05, 0.75, 1.05]),
 item('dining-chair', [2.3, 0, 1.92], 0, [0.46, 0.82, 0.52]),
 item('dining-chair', [2.3, 0, 3.18], P, [0.46, 0.82, 0.52]),
 item('dining-chair', [1.67, 0, 2.55], P/2, [0.46, 0.82, 0.52]),
 item('dining-chair', [2.93, 0, 2.55], -P/2, [0.46, 0.82, 0.52]),
 item('pendant', [2.3, 2.7, 2.55], 0, [0.45, 1.0, 0.45], lumens=900, kelvin=2850),
 item('curtains', [0.98, 1.2, 7.275], P, [0.8, 2.4, 0.14]),
 item('curtains', [4.66, 1.2, 7.275], P, [0.7, 2.4, 0.14]),
 item('bed-queen', [6.25, 0, 6.05], P/2, [1.7, 1.1, 2.15]),
 item('nightstand', [5.38, 0, 4.96], P/2, [0.45, 0.55, 0.4]),
 item('table-lamp', [5.38, 0.55, 4.96], 0, [0.32, 0.5, 0.32], lumens=450),
 item('framed-art', [5.16, 1.75, 6.05], P/2, [0.9, 0.7, 0.035]),
 item('downlight', [7.8, 2.7, 1.9], 0, [0.12, 0.03, 0.12], lumens=800, kelvin=3000),
 item('downlight', [5.9, 2.7, 1.9], 0, [0.12, 0.03, 0.12], lumens=700, kelvin=3000),
]
project = dict(format='apartment-visualizer-project', version=1, apartment=json.loads((root/'demo.json').read_text()),
               items=items, imported=[], env=dict(time=16.5, day=172, weather='clear', exposure=0, lampsOn=True))
(root/'demo-furnished.json').write_text(json.dumps(project, indent=1))

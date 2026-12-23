"""1900 Broadway, Oakland: studio T6, modelled from the developer's floor plan.

Everything below is in plan pixels (880 x 2000 image) and converted with one factor. All printed dimensions
agree on it: 21'11" = 1215 px, 14'6" = 804 px, 13'8" = 758 px, 6'8" = 369 px, 9'6" = 527 px -> 181.9 px/m.
Origin: inner corner of the left wall and the window wall.
"""
import json, pathlib
root = pathlib.Path(__file__).resolve().parent.parent / 'public/apartments'
S, X0, Y0 = 181.9, 39, 35
r = lambda v: round(v, 4)
P = lambda x, y: [r((x - X0) / S), r((y - Y0) / S)]
L = lambda px: r(px / S)
FT = lambda f, i=0: r((f * 12 + i) * 0.0254)

HIGH, LOW = 2.74, 2.44
WHITE, DARK = '#f1efea', '#1a1b1e'
FRAME = '#1d1f24'

def wall(id, a, b, px, ext=False, openings=(), **k):
    w = dict(id=id, start=P(*a), end=P(*b), thickness=L(px), **k)
    if ext: w['exterior'] = True
    if openings: w['openings'] = list(openings)
    return w
def opening(id, type, offset, width, height, **k):
    return dict(id=id, type=type, offset=L(offset), width=L(width), height=height, **k)
def fixture(id, type, x0, y0, x1, y1, h, elevation=0, rotation=0, **k):
    """Footprint in plan px; size is given in the fixture's own frame (width across the front)."""
    w, d = L(x1 - x0), L(y1 - y0)
    if rotation in (90, 270): w, d = d, w
    return dict(id=id, type=type, position=P((x0 + x1) / 2, (y0 + y1) / 2), size=[w, h, d], elevation=elevation, rotation=rotation, **k)

LEFT, RIGHT, TOP = 39 - 18.2, 843 + 18.2, 17.5
BATH, CLOSET = 419.5, 1262
walls = [
    wall('window-wall', (LEFT, TOP), (RIGHT, TOP), 35, True, [
        opening('windows', 'window', 393 - LEFT, 430, 2.2, sill=0.2, paneWidths=[1.7, 1.0], paneSplits=[[], [0.42]], frameColor=FRAME)], color=DARK),
    wall('right', (RIGHT, TOP), (RIGHT, 1973.2), 36.4),
    wall('entry-side', (RIGHT, 1973.2), (721, 1973.2), 36.4),
    wall('entry', (721, 1947.5), (BATH, 1947.5), 25, True, [
        opening('entry-door', 'door', 721 - 691, 166, 2.1, hinge='start', swing='right', style='flat')]),
    wall('bath-south', (BATH, 1973.2), (LEFT, 1973.2), 36.4),
    wall('left', (LEFT, 1973.2), (LEFT, TOP), 36.4),
    wall('closet-front', (LEFT, CLOSET), (BATH, CLOSET), 24, openings=[
        opening('closet-doors', 'door', 75 - LEFT, 333, 2.08, style='sliding', panes=2, slideOpen=0.9, hinge='end')]),
    wall('closet-back', (LEFT, 1406.5), (BATH, 1406.5), 43),
    wall('bath-hall', (BATH, CLOSET), (BATH, 1973.2), 23, openings=[
        opening('bath-door', 'door', 1594 - CLOSET, 166, 2.05, hinge='start', swing='right', openAngle=0, style='flat')]),
    wall('laundry-top', (689, 1314.5), (RIGHT, 1314.5), 45),
    wall('laundry-front', (689, 1314.5), (689, 1675.5), 24, openings=[
        opening('laundry-doors', 'door', 1355 - 1314.5, 296, 2.08, style='sliding', panes=2, slideOpen=0.0)]),
    wall('laundry-bottom', (689, 1675.5), (RIGHT, 1675.5), 23),
    wall('mech-front', (721, 1675.5), (721, 1973.2), 24, openings=[
        opening('mech-door', 'door', 1705 - 1675.5, 139, 2.08, style='louver')]),
]

# ---- rooms: the dropped ceiling covers the kitchen and hall (x 431 to 843, from y 530 to the entry) ----
FLOOR = dict(material='light-oak', color='#98754f', direction=90)
SOFFIT = 530
rooms = [
    dict(id='studio', name='Living & sleeping', polygon=[P(LEFT, TOP), P(RIGHT, TOP), P(RIGHT, SOFFIT), P(431, SOFFIT), P(431, CLOSET), P(LEFT, CLOSET)], floor=FLOOR, ceilingHeight=2.7),
    dict(id='kitchen', name='Kitchen', polygon=[P(431, SOFFIT), P(RIGHT, SOFFIT), P(RIGHT, 1314.5), P(431, 1314.5)], floor=FLOOR, ceilingHeight=2.4),
    dict(id='hall', name='Hall', polygon=[P(431, 1314.5), P(689, 1314.5), P(689, 1675.5), P(721, 1675.5), P(721, 1947.5), P(BATH, 1947.5), P(BATH, CLOSET), P(431, CLOSET)], floor=FLOOR, ceilingHeight=2.4),
    dict(id='closet', name='Closet', polygon=[P(LEFT, CLOSET), P(BATH, CLOSET), P(BATH, 1406.5), P(LEFT, 1406.5)], floor=FLOOR, ceilingHeight=2.4),
    dict(id='bath', name='Bathroom', polygon=[P(LEFT, 1406.5), P(BATH, 1406.5), P(BATH, 1973.2), P(LEFT, 1973.2)], floor=dict(material='tile-grey', color='#4a433c'), ceilingHeight=2.4),
    dict(id='laundry', name='Laundry & coats', polygon=[P(689, 1314.5), P(RIGHT, 1314.5), P(RIGHT, 1675.5), P(689, 1675.5)], floor=FLOOR, ceilingHeight=2.4),
    dict(id='mech', name='Mechanical', polygon=[P(721, 1675.5), P(RIGHT, 1675.5), P(RIGHT, 1973.2), P(721, 1973.2)], floor=dict(material='concrete'), ceilingHeight=2.4),
]

BLACKSTEEL, FRONT = '#3f3a39', '#161617'
MARBLE = dict(material='marble', color='#eceae7')
TILE = dict(material='marble', color='#e6e2da')
clad = dict(color=DARK, material='paint')
column = dict(color=WHITE, material='paint')
KW, KF = 843, 733          # kitchen: wall face and counter front (counter 0.605 m deep, 90 = front faces left)
fixtures = [
    # dark cladding round the window, and the two structural columns
    fixture('window-panel', 'box', 45, 35, 393, 80, 2.7, name='Dark panel left of the window', **clad),
    fixture('left-column', 'box', 39, 80, 92, 220, 2.7, name='Dark corner column', **clad),
    fixture('window-ledge', 'box', 393, 35, 823, 62, 0.2, name='Window ledge', **clad),
    fixture('right-column', 'box', 823, 35, 843, 227, 2.7, name='White column', **column),
    fixture('shade-left', 'roller-shade', 397, 35, 577, 53, 0.13, elevation=2.42, color='#b9babb'),
    fixture('shade-right', 'roller-shade', 583, 35, 817, 53, 0.13, elevation=2.42, color='#b9babb'),
    # kitchen, window end first
    fixture('base-drawers', 'base-cabinet', KF, 534, KW, 617, 0.915, rotation=90, color=FRONT, handles='channel'),
    fixture('range', 'range', KF, 617, KW, 756, 0.93, rotation=90, color=BLACKSTEEL),
    fixture('base-sink', 'base-cabinet', KF, 756, KW, 1007, 0.915, rotation=90, color=FRONT, handles='channel'),
    fixture('dishwasher', 'dishwasher', KF, 1007, KW, 1117, 0.915, rotation=90, color=BLACKSTEEL),
    fixture('sink', 'sink', 744, 884, 830, 980, 0.38, elevation=0.915, rotation=90, name='Sink with black tap'),
    fixture('backsplash', 'box', KW - 3, 534, KW, 1117, 0.535, elevation=0.915, name='Marble backsplash', **MARBLE),
    fixture('upper-left', 'wall-cabinet', KW - 60, 534, KW, 617, 0.82, elevation=1.45, rotation=90, color='#f3f3f1', handles='none', gloss=True),
    fixture('upper-micro', 'wall-cabinet', KW - 60, 617, KW, 756, 0.40, elevation=1.87, rotation=90, color='#f3f3f1', handles='none', gloss=True),
    fixture('microwave', 'microwave', KW - 72, 617, KW, 756, 0.42, elevation=1.45, rotation=90, color=BLACKSTEEL),
    fixture('upper-right', 'wall-cabinet', KW - 60, 756, KW, 1117, 0.82, elevation=1.45, rotation=90, color='#f3f3f1', handles='none', gloss=True),
    fixture('undercab-left', 'light-strip', KW - 26, 540, KW - 20, 612, 0.012, elevation=1.436, rotation=90),
    fixture('undercab-right', 'light-strip', KW - 26, 762, KW - 20, 1111, 0.012, elevation=1.436, rotation=90),
    fixture('fridge-panel', 'box', 712, 1117, KW, 1124, 2.27, name='Dark side panel', color=DARK, material='paint'),
    fixture('fridge', 'fridge', 692, 1133, 831, 1283, 1.78, rotation=90, color=BLACKSTEEL),
    fixture('over-fridge', 'wall-cabinet', 723, 1124, KW, 1292, 0.45, elevation=1.82, rotation=90, color=DARK, handles='none'),
    fixture('ac-cassette', 'air-grille', 710 - 46, 935 - 46, 710 + 46, 935 + 46, 0.02, elevation=2.38, color='#f4f3f0'),
    # closet, laundry and coats
    fixture('closet-shelf', 'wire-shelf', 39, 1320, 408, 1385, 0.08, elevation=1.7),
    fixture('laundry', 'stacked-laundry', 713, 1366, 830, 1477, 1.75, rotation=90),
    fixture('laundry-chase', 'box', 811, 1507, 843, 1664, 2.4, name='Chase', **column),
    fixture('coat-shelf', 'wire-shelf', 756, 1507, 811, 1664, 0.08, elevation=1.7, rotation=90),
    # bathroom
    fixture('bath-chase', 'box', 39, 1428, 117, 1622, 2.4, name='Chase', **column),
    fixture('tub-return', 'box', 394, 1428, 408, 1576, 2.4, name='Tub end wall', **TILE),
    fixture('tub', 'bathtub', 117, 1428, 394, 1566, 0.52, name='Alcove tub'),
    fixture('tub-back', 'box', 117, 1428, 394, 1430.5, 1.88, elevation=0.52, name='Marble surround', **TILE),
    fixture('tub-side', 'box', 117, 1430.5, 119.5, 1566, 1.88, elevation=0.52, name='Marble surround', **TILE),
    fixture('rod', 'curtain-rod', 119.5, 1556, 394, 1580, 0.03, elevation=2.0, color='#17181a'),
    fixture('toilet', 'toilet', 76, 1822, 166, 1955, 0.76, rotation=180),
    fixture('vanity', 'vanity', 223, 1853, 408, 1955, 1.03, rotation=180, color='#17161a'),
    fixture('mirror', 'lit-mirror', 316 - 71, 1949, 316 + 71, 1955, 0.9, elevation=1.02, rotation=180),
    fixture('medicine', 'medicine-cabinet', 402, 1790, 408, 1850, 0.65, elevation=1.25, rotation=90),
]
# plan rotation is clockwise with the front facing down (+z) at 0, so 90 faces left and 180 faces the window

viewpoints = [
    dict(id='entry', name='From the door', position=P(560, 1500), eyeHeight=1.5, lookAt=P(600, 35), fov=70),
    dict(id='window', name='Window', position=P(330, 760), eyeHeight=1.5, lookAt=P(600, 35), fov=80),
    dict(id='kitchen', name='Kitchen', position=P(90, 830), eyeHeight=1.5, lookAt=P(843, 850), fov=80),
    dict(id='closet', name='Closet & hall', position=P(330, 420), eyeHeight=1.5, lookAt=P(420, 1500), fov=78),
    dict(id='view', name='The view', position=P(610, 200), eyeHeight=1.55, lookAt=P(620, 35), fov=80),
    dict(id='bath', name='Bathroom', position=P(330, 1610), eyeHeight=1.5, lookAt=P(200, 1955), fov=88),
    dict(id='tub', name='Tub', position=P(250, 1840), eyeHeight=1.5, lookAt=P(262, 1440), fov=80),
]
check = lambda label, a, b, ft: dict(label=label, **{'from': P(*a), 'to': P(*b)}, expected=ft, tolerance=0.05)
scale_checks = [
    check("Living 14'6\" wide", (39, 400), (843, 400), FT(14, 6)),
    check("Living 9'0\" + sleeping 12'11\" long", (300, 35), (300, 1250), FT(21, 11)),
    check("Sleeping area 7'1\" + kitchen 7'5\" wide", (39, 900), (843, 900), FT(14, 6)),
    check("Kitchen 13'8\" long", (780, 534), (780, 1292), FT(13, 8)),
    check("Bath 6'8\" wide", (39, 1700), (408, 1700), FT(6, 8)),
    check("Bath 9'6\" long", (250, 1428), (250, 1955), FT(9, 6)),
    check('Tub 5 ft (standard)', (117, 1500), (394, 1500), FT(5)),
    check('Range 30 in (standard)', (780, 617), (780, 756), FT(0, 30)),
    check('Entry door 36 in (standard)', (525, 1947), (691, 1947), FT(3)),
]
site_file = root.parent.parent / 'scripts/studio-site.json'
site = json.loads(site_file.read_text())
site = site.get('site', site)

studio = dict(
    format='apartment-visualizer', version=1, name='1900 Broadway, studio T6',
    source=dict(notes=[
        'Plan geometry: developer floor plan at 181.9 px/m; all printed dimensions agree within 1%.',
        'Finishes, fixtures and view: walkthrough video. Colours were estimated after white balance.',
        'Ceilings (2.70 m, 2.40 m under the soffit) are estimated from the video, about +/-0.1 m. Measure on site.',
        'Window panes follow the video (wide fixed pane left, narrower split pane right), not the plan mullions.',
        'The video shows the shower fittings at the hall end of the tub; the plan draws the drain at the other end.',
        'The mechanical closet is slightly shallower than drawn (it reaches past the party wall on the plan).']),
    site=site,
    defaults=dict(ceilingHeight=2.7, wallThickness=0.13, wallColor='#edebe6', ceilingColor='#f3f1ed', trimColor='#f3f2ee', baseboardHeight=0.1),
    walls=walls, rooms=rooms, fixtures=fixtures, viewpoints=viewpoints, scaleChecks=scale_checks)
(root / '1900-broadway-studio.json').write_text(json.dumps(studio, indent=1))

# ---- furnishing: the layout of the listing's furnished overhead render ----
PI = 3.14159265
def item(n, asset, x, y, dims, rot=0.0, h=0.0, color=None, lumens=None, kelvin=3000):
    px, pz = P(x, y)
    i = dict(id=n, assetId=asset, position=[px, h, pz], rotation=round(rot, 4), dims=dims)
    if color: i['color'] = color
    if lumens: i['light'] = dict(on=True, lumens=lumens, temperature=kelvin)
    return i
RIGHTWARD, LEFTWARD = PI / 2, -PI / 2
items = [
    item('rug', 'rug', 342, 393, [2.69, 0.012, 3.02], color='#77706a'),
    item('bed', 'bed-queen', 39 + (0.02 + 1.075) * S, 405, [1.7, 1.05, 2.15], RIGHTWARD, color='#727375'),
    item('armchair', 'armchair', 355, 172, [0.8, 0.82, 0.82], -0.61, color='#9a9180'),
    item('floor-lamp', 'floor-lamp', 135, 125, [0.4, 1.55, 0.4], lumens=700, kelvin=2700),
    item('plant-window', 'plant-fiddle', 745, 130, [0.65, 1.55, 0.65], 0.4),
    item('tv-unit', 'tv-unit', 843 - 0.2 * S, 375, [1.45, 0.45, 0.36], LEFTWARD),
    item('tv', 'tv', 843 - 0.2 * S, 375, [1.1, 0.69, 0.24], LEFTWARD, 0.45),
    item('side-table', 'side-table', 105, 640, [0.48, 0.52, 0.48], color='#2c2e31'),
    item('table-lamp', 'table-lamp', 105, 640, [0.3, 0.46, 0.3], 0, 0.52, lumens=400, kelvin=2700),
    item('plant-wall', 'plant-fiddle', 95, 770, [0.5, 1.25, 0.5], 1.2),
    item('console', 'bookcase-low', 39 + 0.17 * S, 980, [0.93, 0.76, 0.3], RIGHTWARD),
    item('art', 'framed-art', 39, 980, [0.75, 0.95, 0.035], RIGHTWARD, 1.62, color='#2b2b2b'),
    item('table', 'round-table', 390, 930, [1.05, 0.75, 1.6], color='#e9e5dc'),
    item('chair-1', 'dining-chair', 262, 865, [0.46, 0.82, 0.52], RIGHTWARD, color='#a09990'),
    item('chair-2', 'dining-chair', 262, 995, [0.46, 0.82, 0.52], RIGHTWARD, color='#a09990'),
    item('chair-3', 'dining-chair', 518, 865, [0.46, 0.82, 0.52], LEFTWARD, color='#a09990'),
    item('chair-4', 'dining-chair', 518, 995, [0.46, 0.82, 0.52], LEFTWARD, color='#a09990'),
    item('vase', 'vase', 390, 930, [0.16, 0.28, 0.16], 0, 0.75),
    item('runner', 'rug', 550, 1575, [0.8, 0.01, 2.39], color='#62594d'),
    item('bath-mat', 'rug', 290, 1765, [0.95, 0.012, 0.52], color='#3c3a38'),
    *[item(f'downlight-{n}', 'downlight', x, y, [0.15, 0.03, 0.15], 0, 2.4, lumens=750, kelvin=4000 if n > 5 else 3000)
      for n, (x, y) in enumerate([(690, 720), (690, 865), (690, 1080), (570, 1370), (570, 1680), (255, 1500), (250, 1770)], 1)],
]
project = dict(format='apartment-visualizer-project', version=1, apartment=studio, items=items, imported=[],
               env=dict(time=15, day=172, weather='clear', exposure=0, lampsOn=True))
(root / '1900-broadway-studio-furnished.json').write_text(json.dumps(project, indent=1))

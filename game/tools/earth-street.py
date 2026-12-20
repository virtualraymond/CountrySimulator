"""Build Indianapolis in metres. Blender 5.3 background script, see maps/earth.md."""
from pathlib import Path
from math import sin, cos, pi
from random import Random
import sys
import bpy
from mathutils import Vector
from mathutils.bvhtree import BVHTree

bpy.ops.wm.read_factory_settings(use_empty=True)
target = Path.cwd() / 'data/earth1836'
rng = Random(1836)
cream, iron, wood, glass = 'ddd1ae', '343534', '79543a', '36515b'
pine, brass, limestone = '34534b', 'cea65a', 'ab9b83'
parts = {}
# Each face owns its UV seam. Blender merges matching corners on glTF export.
def face(points, tint, tile=None):
    name = {None:'Joinery',4:'Foliage',6:'Surfaces',7:'Surfaces'}.get(tile,'Masonry')
    verts, faces, colors, uv = parts.setdefault(name, ([], [], [], []))
    faces.append(tuple(range(len(verts), len(verts)+len(points))))
    verts.extend(points)
    colors.extend([tuple(v / 255 for v in bytes.fromhex(tint))+(1,)] * len(points))
    if tile==4:
        uv.extend([(0,0),(1,0),(1,1),(0,1)])
    elif tile is not None:
        tile %= 4
        u, v = (tile % 2)*.5+.009, (1-tile//2)*.5+.009
        uv.extend([(u,v),(u+.482,v),(u+.482,v+.482),(u,v+.482)][:len(points)])

def prism(bottom, top, tint, tile=None):
    face(bottom[::-1],tint,tile)
    face(top,tint,tile)
    for i in range(4):
        j = (i+1)%4
        face([bottom[i],bottom[j],top[j],top[i]],tint,tile)

def box(x,y,z,w,d,h,tint,tile=None):
    base = [(x+i*w/2,y+j*d/2,z) for i,j in [(-1,-1),(1,-1),(1,1),(-1,1)]]
    prism(base,[(a,b,z+h) for a,b,_ in base],tint,tile)

def roof(x,y,z,w,d,rise,color='dce6ee',across=False):
    def local(u,v,h):
        return (x-v,y+u,z+h) if across else (x+u,y+v,z+h)
    for s in [-1,1]:
        corners=[local(-w/2,s*d/2,0),local(w/2,s*d/2,0),local(w/2,0,rise),local(-w/2,0,rise)]
        if s==1: corners.reverse()
        prism(corners,[(a,b,c+.12) for a,b,c in corners],color,1)
        for k in range(1,12):
            a,b,c=local(0,s*d/2*(1-k/12),rise*k/12+.119)
            box(a,b,c,.036 if across else w,w if across else .036,.022,'535558')
        a,b,c=local(0,s*d/2,-.13)
        box(a,b,c,.16 if across else w,w if across else .16,.16,iron)
        verts=[local(s*(w/2-.24),-d/2,0),local(s*(w/2-.24),d/2,0),local(s*(w/2-.24),0,rise)]
        face(verts if s==1 else verts[::-1], 'a29278',2)
    box(x,y,z+rise+.11,.18 if across else w,w if across else .18,.1,'666565')

def window(x,y,z,width=1.1,h=1.72,shutters=True):
    box(x,y,z,width+.19,.15,h+.17,iron)
    box(x,y-.09,z+.06,width,.06,h,glass)
    for s in [-1,1]:
        box(x+s*width/2,y-.16,z,.087,.16,h+.14,cream)
        if shutters:
            sx=x+s*(width/2+.31)
            box(sx,y-.11,z,.43,.12,h+.1,pine)
            for j in range(9): box(sx,y-.18,z+.16+j*h/10,.36,.034,.038,'628075')
    box(x,y-.14,z+.03,.046,.066,h,cream)
    for fraction in [.25,.5,.75]:
        box(x,y-.145,z+h*fraction,width,.065,.049,cream)
    for k in [0,h+.09]: box(x,y-.16,z+k,width+.41,.32,.12,limestone)

def chimney(x,y,z):
    box(x,y,z,.79,.95,3.15,'d2a18a',0)
    for k in [2.85,3.14]: box(x,y,z+k,.95,1.09,.14,'a17c62')
    for dy in [-.22,.22]:
        box(x,y+dy,z+3.28,.33,.34,.43,'98503a')
        box(x,y+dy,z+3.71,.26,.27,.025,'27211d')

def house(x,front,w,depth,levels,kind):
    y=front+depth/2
    top=.54+3.25*levels
    box(x,y,-.35,w+.34,depth+.34,.9,'ddd6ca',6)
    for j in range(levels):
        for i in [-1,1]:
            box(x+i*w/4,y,.54+j*3.25,w/2,depth,3.25,
                ['eee6dd','e4e9d2','c9b3a9'][kind],2 if kind==1 else 0)
        for offset in [-.35,-.118,.118,.35]:
            if j or abs(offset)>.2:
                window(x+w*offset,front,.54+3.25*j+.79,1.14,1.74,kind!=2)
        for side in [-1,1]:
            for k in [.2,.5,.8]:
                xx=x+side*(w/2+.036)
                zz=1.34+j*3.25
                box(xx,front+k*depth,zz,.11,1.22,1.66,glass)
                for dz in [0,.82,1.66]: box(xx,front+k*depth,zz+dz,.23,1.38,.08,cream)
                box(xx,front+k*depth,zz,.18,.06,1.7,cream)
    box(x,y,top-.18,w+.38,depth+.38,.24,cream)
    box(x,y,top+.05,w+.59,depth+.58,.17,iron)
    if kind==1:
        roof(x,y,top+.22,depth+.78,w+.8,3.3,'cf9270',True)
        window(x,front,top+.34,.86,1.25,False)
        chimney(x-3,y+1,top+1)
    else:
        roof(x,y,top+.22,w+.77,depth+.8,3.08 if kind==0 else 2.48)
        for sign in [-1,1]:
            chimney(x+sign*(w/2-.87),y-.5,top+1.58)
        if kind==0:
            for offset in [-3.75,0,3.75]:
                box(x+offset,front+2.46,top+1.04,1.69,2.1,1.21,'ddd2ba',2)
                roof(x+offset,front+2.43,top+2.25,2.69,2,.78,'afb8bd',True)
                window(x+offset,front+1.4,top+1.14,.74,.86,False)
    # Timber stoop and paired doors
    box(x,front-.06,.53,1.82,.18,2.61,iron)
    for s in [-1,1]:
        box(x+s*.396,front-.19,.59,.74,.086,2.29,'9c806a',7)
        for dz in [.79,1.79]: box(x+s*.396,front-.24,dz,.52,.05,.8,'503023')
        box(x+s*.12,front-.31,1.58,.08,.12,.17,brass)
        box(x+s*.94,front-.18,.55,.14,.31,2.76,cream)
    box(x,front-.23,3.13,2.34,.37,.2,cream)
    span=[6.4,10.2,3.61][kind]
    for j in range(4): box(x,front-1.6-j*.3,.03,span*.55,.42,.49-.119*j,limestone)
    box(x,front-.79,.42,span,1.53,.11,'d6c7ac',7)
    for s in [-1,1]:
        for k in ([.45,.22] if kind==1 else [.43]):
            xx=x+span*s*k
            box(xx,front-1.27,.54,.163,.16,2.56,cream)
            for z in [.54,2.92]: box(xx,front-1.27,z,.29,.27,.21,limestone)
    if kind==2:
        roof(x,front-.91,3.14,2.25,span,.79,'88bfbb',True)
    else:
        ridge=[(x-span/2,front-1.84,3.08),(x+span/2,front-1.84,3.08),
               (x+span/2,front,3.67),(x-span/2,front,3.67)]
        prism(ridge,[(a,b,c+.09) for a,b,c in ridge],'89aaa9',1)

house(-15.1,-4.6,12.65,10.45,2,0)
house(-.63,-3.29,10.48,12.2,1,1)
house(13.82,-5.3,12.88,10.1,3,2)


# Paving courses, irregular kerbs and boardwalks.
for i in range(12):
    x=-22+4*i
    box(x,-10.8,.013,4,4.38,.141,rng.choice(['e0dfd2','e6dfd3','dddaca']),6)
    box(x,-7.86,.09,4,1.86,.11,'d4cbb7',3)
    for j in range(4):
        box(x-1.5+j,-8.78,.14,.975,.23,rng.uniform(.06,.113),limestone)
# Back lots, vegetable beds, yard gates and staggered stone approaches.
for x in [-15.1,-.63,13.82]:
    for j in range(4):
        box(x,-5.8-j*.42,.024,2.35,.435,.105,'c7b597',3)
    for k in range(7):
        box(x+k*1.72-5,17.9,.02,1.7,.23,.72,'988979',3)
    for k in range(5):
        box(x-2+k*.76,13.1,.04,.58,6,.09,'765538')
        for j in range(11):
            box(x-2+k*.76,10.42+j*.5,.128,.45,.37,rng.uniform(.16,.48),
                rng.choice(['73833c','678044','899751']))
for x in [-21.8,-7.77,5.59,21.45]:
    for j in range(54): box(x,-6.4+j*.45,0,.11,.32,rng.uniform(.96,1.16),'967e58')
    for z in [.35,.88]: box(x,5.6,z,.13,24.1,.098,wood)
for x in [-19,6.3,20]:
    box(x,-8.45,.17,.18,.18,3.21,iron)
    box(x,-8.45,.17,.34,.34,.47,iron)
    box(x,-8.45,3.33,.52,.52,.11,iron)
    box(x,-8.45,3.44,.38,.38,.56,'ebc885')
    for i in [-1,1]:
        for j in [-1,1]: box(x+i*.19,-8.45+j*.19,3.4,.055,.055,.65,iron)
    box(x,-8.45,4,.59,.59,.11,iron)
    box(x,-8.45,4.11,.24,.24,.18,iron)

joinery_end=len(parts['Joinery'][0])
# Broken silhouettes at the garden edge. Use small tilted leaf clusters.
for x,y,r in [(-19,13,4.75),(-9,11,3.95),(3,14,5.44),(17,12,4.42),(-22,2,3.65),(-7.3,1.44,3.51),(5.35,5.8,4.01),(21.7,-.86,3.33),
              (-8.36,-6.45,1.52),(5.63,-6.61,1.25),(-21,-6.24,1.64),(19.65,-6.47,1.2)]:
    # Tapered limbs support groups of crossed foliage cards. Vary the
    # direction of each spray independently of the viewer and its neighbours.
    def limb(start,end,girth):
        axis=(end-start).normalized()
        normal=axis.cross(Vector((1,0,0))).normalized()
        other=axis.cross(normal)
        corners=[normal*cos(i*pi/2)+other*sin(i*pi/2) for i in range(4)]
        prism([start+p*girth for p in corners],[end+p*girth*.38 for p in corners],'665543')
    root=Vector((x,y,-.13))
    fork=root+Vector((.09*r,-.075*r,1.26*r))
    limb(root,fork,.105*r)
    for i in range(29):
        t=i*2.4+rng.uniform(-.24,.24)
        dz=rng.uniform(-.52,1.03)
        radius=(1-min(.93,dz*dz))**.5*rng.uniform(.52,.94)
        base=Vector((x+r*radius*cos(t),y+r*radius*sin(t),r*(1.65+dz)))
        elbow=(fork+base)*.5+Vector((0,0,-.19*r))
        limb(fork,elbow,.041*r)
        limb(elbow,base,.024*r)
        for k in range(14):
            p=base+Vector([rng.uniform(-.28,.28)*r for _ in range(3)])
            w=r*rng.uniform(.20,.39)
            c=rng.choice(['95b651','b1bd5a','7c9d3d','779641','8aaf58'] if dz>.17
                         else ['517733','668640','577942','678a37'])
            theta=rng.random()*2*pi
            phi=rng.uniform(.12,1.31)
            u=Vector((cos(theta),sin(theta),0))*w
            v=Vector((-sin(theta)*cos(phi),cos(theta)*cos(phi),sin(phi)))*w
            face([p-u-v,p+u-v,p+u+v,p-u+v],c,4)

for i in range(460):
    x=rng.uniform(-23.2,23.2)
    y=rng.choice([rng.uniform(-13.79,-12.78),rng.uniform(-6.74,-5.61)])
    if y>-10 and min(abs(x-a) for a in [-15.1,-.63,13.82])<3.45: continue
    face([(x-.18,y,0),(x+.19,y,0),(x+.04,y+.17,rng.uniform(.23,.59))],rng.choice(['688245','7b8e4a','999344']))

# Bake short-range ambient occlusion into the static architectural details.
# Separate the planting from the expensive ray sampling.
verts, faces, _, _ = parts['Masonry']
bvh=BVHTree.FromPolygons(verts,faces)
rays=[Vector((cos(t),sin(t),z)).normalized() for t in range(0,36,5) for z in (.28,1.2)]
def occlusion(pos):
    origin=Vector(pos)+Vector((0,0,.035))
    hits=sum(bvh.ray_cast(origin,direction,1.65)[0] is not None for direction in rays)
    return (1-.34*hits/len(rays)) * (.79+.21*min(1,max(0,pos[2])/1.2))

for name,(verts,faces,colors,uv) in parts.items():
    for i in range(0 if name=='Foliage' else len(verts) if uv else min(len(verts),joinery_end)):
        shade=occlusion(verts[i])
        colors[i]=tuple(c*shade for c in colors[i][:3])+(1,)
    mesh=bpy.data.meshes.new(name)
    mesh.from_pydata(verts,[],faces)
    mesh.update()
    obj=bpy.data.objects.new(name,mesh)
    bpy.context.collection.objects.link(obj)
    if uv:
        layer=mesh.uv_layers.new()
        layer.data.foreach_set('uv',[v for pair in uv for v in pair])
    layer=mesh.color_attributes.new(name='Color',type='BYTE_COLOR',domain='POINT')
    layer.data.foreach_set('color_srgb',[v for color in colors for v in color])
    mesh.color_attributes.active_color=layer
    print(name,len(verts),'vertices')
# The engine binds the shared texture sheet to the UV-mapped mesh.
if '--' in sys.argv:
    bpy.ops.wm.save_as_mainfile(filepath=sys.argv[sys.argv.index('--')+1])
bpy.ops.export_scene.gltf(filepath=str(target/'indy.glb'),export_format='GLB',
    export_materials='NONE',export_vertex_color='ACTIVE',export_yup=True)

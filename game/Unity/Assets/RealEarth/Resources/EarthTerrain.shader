Shader "Ledger/EarthTerrain"
{
    SubShader
    {
        Tags { "RenderType"="Opaque" }
        Pass
        {
            Tags { "LightMode"="ForwardBase" }
            Cull Off
            CGPROGRAM
            #pragma multi_compile_fwdbase
            #pragma vertex vert
            #pragma fragment frag
            #pragma target 3.5
            #include "UnityCG.cginc"
            #include "AutoLight.cginc"
            float _ClimateActive, _WaterPreview;
            float4 _Forest, _Landing;
            sampler2D _BankDistance;
            sampler2D _Climate, _Land, _Wash, _Index, _Palette, _Height, _Ground;
            // Height rows 0..127 are full detail, 128..191 are the regional parent.
            Texture2D<float4> _Pages;
            UNITY_DECLARE_TEX2DARRAY(_Elevation);
            float4 _ElevationMix;
            float4 pageAt(int2 tile,int parent)
            {
                if(tile.y<0 || tile.y>=(128>>parent))return 0;
                return _Pages.Load(int3(tile.x&((256>>parent)-1),tile.y+128*parent,0));
            }
            float metres(float2 at,float layer)
            {
                return UNITY_SAMPLE_TEX2DARRAY_LOD(_Elevation,float3(at,layer),0).r*65535-32768;
            }
            float4 ridge(float2 uv,int parent,float4 base,float mixWeight)
            {
                float2 grid=uv*float2(256,128)/(1+parent);
                int2 tile=(int2)floor(grid);
                float4 page=pageAt(tile,parent);
                [branch] if(page.a==0 || page.b==0)return base;
                float2 p=frac(grid)*256;
                float2 edge=min(p,256-p);
                // Match the mesh fade at edges and corners during partial reads.
                int2 dir=(int2)step(128,p)*2-1;
                float2 r=smoothstep(0,12,edge);
                float f=page.b;
                if(edge.x<12)f=min(f,pageAt(tile+int2(dir.x,0),parent).b+r.x);
                if(edge.y<12)f=min(f,pageAt(tile+int2(0,dir.y),parent).b+r.y);
                if(max(edge.x,edge.y)<12)f=min(f,pageAt(tile+dir,parent).b+max(r.x,r.y));
                float layer=round(dot(page.rg,float2(255,65280)));
                float2 at=(p+4.5)/265;
                float2 dx=float2(1./265,0),dy=dx.yx;
                float height=metres(at,layer);
                float2 gradient=float2(metres(at+dx,layer)-metres(at-dx,layer),
                                       metres(at+dy,layer)-metres(at-dy,layer));
                float latitude=(uv.y-.5)*2.96706;
                gradient/=float2(1222*max(.22,cos(latitude)),1154)*(1+parent);
                return lerp(base,float4(height,gradient,1),mixWeight*smoothstep(0,1,f));
            }
            Texture2D<float> _CoastGrid;
            Texture2D<float4> _CoastEdges;
            float _CoastActive;
            float4 coastRecord(int index)
            {
                return _CoastEdges.Load(int3(index&4095,index>>12,0));
            }
            // Each cell stores land/lake parity at its north-west corner.
            // Follow the north edge to the sample's longitude, then turn south.
            float coastline(float2 uv,float2 footprint)
            {
                float2 location=float2(frac(uv.x),uv.y)*float2(2880,1360);
                if(location.y<0 || location.y>=1360)return 0;
                float entry=_CoastGrid.Load(int3((int2)location,0));
                [branch] if(entry>=0)return entry;
                int start=(int)(-entry);
                int3 header=(int3)round(coastRecord(start-1).xyz*65535);
                float2 p=frac(location);
                int flags=header.z;
                float distanceSq=1;
                [loop] for(int j=0;j<header.y;j++)
                {
                    float4 segment=coastRecord(start+j);
                    float2 delta=segment.zw-segment.xy;
                    float2 v=p-segment.xy;
                    bool top=(segment.y==0 && segment.x<p.x)!=(segment.w==0 && segment.z<p.x);
                    bool side=(segment.x<p.x)!=(segment.z<p.x);
                    bool crosses=side && ((v.y*delta.x>v.x*delta.y)==(delta.x>0));
                    if(top!=crosses)flags^=j<header.x?1:2;
                    float2 gap=v-delta*saturate(dot(v,delta)/max(1e-12,dot(delta,delta)));
                    distanceSq=min(distanceSq,dot(gap,gap));
                }
                float radius=max(1e-6,length(footprint*float2(2880,1360))*.7);
                return .5+(flags==1?.5:-.5)*smoothstep(0,radius,sqrt(distanceSq));
            }
            float4 _Block;
            float _Close;
            float4 _Height_TexelSize;
            float _North,_South, _Blend, _Frame, _Hover, _Selected, _Scale, _Overlay;
            struct vertex { float4 vertex:POSITION; float2 uv:TEXCOORD0; float2 band:TEXCOORD1; };
            struct interpolator { float4 pos:SV_POSITION; float2 uv:TEXCOORD0; float3 world:TEXCOORD1; float2 band:TEXCOORD2; SHADOW_COORDS(3) };
            interpolator vert(vertex v)
            {
                interpolator o;
                o.pos = UnityObjectToClipPos(v.vertex);
                o.world = mul(unity_ObjectToWorld,v.vertex).xyz;
                o.uv = v.uv; o.band=v.band;
                TRANSFER_SHADOW(o)
                return o;
            }
            sampler2D _Cells;
            Texture2D<float4> _Edges;
            float4 recordAt(int i) { return _Edges.Load(int3(i%2048,i/2048,0)); }
            float state(float2 uv)
            {
                if(_Scale<24) return round(tex2Dlod(_Index,float4(uv,0,0)).r*65535);
                float2 grid=float2(1440,680);
                float2 position=uv*grid;
                float2 cell=floor(position);
                float id=tex2Dlod(_Cells,float4((cell+.5)/grid,0,0)).r;
                [branch] if(id>=0)return id;
                float2 p=position-cell;
                int at=(int)(-id-1);
                float2 header=recordAt(at++).xy;
                id=header.x;
                [loop] while(at<(int)header.y)
                {
                    float2 ring=recordAt(at++).xy;
                    int last=at+(int)ring.y;
                    bool inside=false;
                    [loop] while(at<last)
                    {
                        float4 e=recordAt(at++);
                        if((e.y>p.y)!=(e.w>p.y))
                        {
                            float x=e.x+(p.y-e.y)*(e.z-e.x)/(e.w-e.y);
                            if(x>p.x)inside=!inside;
                        }
                    }
                    if(inside)id=id==ring.x?0:ring.x;
                }
                return id;
            }
            float4 ink(float n) { return tex2Dlod(_Palette,float4((n+.5)/1024,.5,0,0)); }
            float gridLine(float2 xy)
            {
                float2 dist = abs(frac(xy+.5)-.5)/max(fwidth(xy),.00001);
                return 1-smoothstep(.15,1,min(dist.x,dist.y));
            }
            // Stable value noise in the rotated survey grid. Use the same
            // integer hash in IndianapolisTown to place trees on wooded ground.
            float parcel(int2 p)
            {
                uint h=asuint(p.x)*1597334677u+asuint(p.y)*3812015801u;
                h=(h^(h>>16))*2246822519u;
                return (h^(h>>13))*(1.0/4294967296.0);
            }
            float fieldNoise(float2 p)
            {
                int2 a=(int2)floor(p);
                float2 t=smoothstep(0,1,frac(p));
                return lerp(lerp(parcel(a),parcel(a+int2(1,0)),t.x),
                            lerp(parcel(a+int2(0,1)),parcel(a+int2(1,1)),t.x),t.y);
            }
            // Overlapping crown hemispheres. Each sample selects the upper
            // surface of the same jittered cells at every camera position.
            float3 canopy(float2 q,float roughness,float3 low,float3 high)
            {
                int2 cell=(int2)floor(q);
                float2 f=frac(q);
                float height=-1;
                float3 normal=float3(0,0,1);
                float seed=0;
                [unroll] for(int y=-1;y<=1;y++)
                [unroll] for(int x=-1;x<=1;x++)
                {
                    int2 tile=cell+int2(x,y);
                    float a=parcel(tile),b=parcel(tile+int2(513,-37));
                    float c=parcel(tile+int2(-191,217));
                    float2 offset=f-float2(x,y)-.5-.87*(float2(a,b)-.5);
                    offset/=float2(.46+.36*c,.55+.25*a);
                    float z=1-dot(offset,offset);
                    float top=z+.41*b;
                    if(top>height)
                    {
                        height=top;
                        normal=float3(offset,sqrt(saturate(z)));
                        seed=c;
                    }
                }
                float light=saturate(dot(normal,float3(-.59,-.41,.695))+roughness*.39);
                float3 leaf=lerp(low,high,seed);
                float occlusion=smoothstep(-.17,.92,height+roughness*.24);
                return leaf*(.37+.31*occlusion+.74*light)+float3(.018,.037,.042)*(1-light);
            }

            float3 rainforest(float2 local,float3 land,float wet)
            {
                float2 p=mul(float2x2(.831,.556,-.556,.831),local);
                float broad=fieldNoise(p*3.3);
                float patch=fieldNoise(p*17+2.7*broad);
                float gap=fieldNoise(p*49+patch);
                float leaf=fieldNoise(p*156);
                float micro=lerp(.5,fieldNoise(p*515),smoothstep(610,1640,_Scale));
                float buds=lerp(.5,fieldNoise(p*1630),smoothstep(1900,4950,_Scale));
                float tips=lerp(.5,fieldNoise(p*4520),smoothstep(5000,15000,_Scale));
                float fine=smoothstep(480,1550,_Scale);
                float rough=(gap-.5)*.52+(leaf-.5)+fine*(micro-.5)+.84*(buds-.5)+.7*(tips-.5);
                float density=.39*broad+.32*patch+.2*gap+.09*leaf;
                float bank=tex2Dlod(_BankDistance,float4(local*_Forest.z+.5,0,0)).r;
                float woods=smoothstep(.255,.398,density)*smoothstep(.027,.097+gap*.23,bank+.065*rough);
                woods*=smoothstep(.018,.049+patch*.035,length(local)+rough*.014);
                float3 meadow=lerp(land,float3(.43,.52,.27),.51+.19*rough);
                meadow*=.82+.24*patch+.15*rough;
                float3 low=lerp(float3(.19,.36,.18),float3(.145,.32,.21),wet);
                float3 high=lerp(float3(.44,.56,.235),float3(.36,.51,.23),wet);
                float2 warp=float2(gap,leaf)*.32+float2(micro,buds)*.21;
                float3 crowns=canopy(p*78+warp,rough,low,high);
                [branch] if(fine>.001)
                {
                    float3 smaller=canopy(p.yx*357+float2(micro,buds)*.36+float2(tips,leaf)*.19,rough,low,high);
                    crowns=lerp(crowns,smaller*(.68+crowns.g*.8),fine*.83);
                }
                float3 forest=crowns*(.8+.30*broad+.16*rough+.16*(patch-.5));
                forest=lerp(forest,land,.18)*(.93+.22*(tips+buds-1));
                return lerp(meadow,forest,woods);
            }
            float2 approachRoad(float2 town)
            {
                float2 travel=max(abs(town)-float2(100,80),0);
                float2 v=min(travel,120);
                float2 bend=.16*v*sin(v*.038);
                bend+=smoothstep(120,360,travel)*float2(33,-26);
                return abs(town.yx-bend);
            }
            float3 countryside(float2 p,float3 grass,float3 dirt,float3 land)
            {
                float2 q=p+float2(-24,54);
                float aa=clamp(length(fwidth(q)),.35,26);
                float broad=fieldNoise(q/266+8);
                float grove=fieldNoise(q/92);
                float fine=fieldNoise(q/24);
                float fleck=fieldNoise(q/6);
                float woods=.55*grove+.32*broad+.13*fine;
                float2 road=approachRoad(q);
                float dist=min(road.x,road.y);
                float wood=smoothstep(.49,.62,woods+.065*(fleck-.5))*smoothstep(4,10,dist);
                float2 plot=(q+float2(5,12)+float2(broad*13,grove*7))/float2(112,83);
                float2 edge=abs(frac(plot+.5)-.5)*float2(112,83);
                float seam=min(edge.x,edge.y);
                float variety=parcel((int2)floor(plot));
                float3 pasture=lerp(float3(.62,.82,.70),float3(1.25,1.12,.83),variety);
                pasture=lerp(pasture,float3(1.76,1.30,1.05),smoothstep(.78,.95,variety));
                float3 field=grass*pasture;
                field*=1-.23*(1-smoothstep(.4,1.5+aa,seam));
                float2 furrows=abs(frac(plot/4+.5)-.5)*float2(448,332);
                float lane=min(furrows.x,furrows.y);
                field=lerp(field,dirt*.72,(1-smoothstep(.3,1.4+aa,lane))*.65*saturate(4/aa));
                float3 canopy=grass*float3(.53,.68,.70)*(.68+.50*fleck+.32*fine);
                float3 mixLand=lerp(field,canopy,wood);
                mixLand*=.78+.24*broad+.18*fine+.12*(fleck-.5);
                float outside=smoothstep(105,280+grove*95,length(q));
                float3 result=lerp(grass,mixLand,outside);
                float route=(1-smoothstep(.85,1.75+aa*.55,dist))*saturate(6/aa);
                result=lerp(result,dirt*.82,route*smoothstep(140,180,length(q)));
                return result*lerp(1,clamp(dot(land,float3(.45,.9,.32)),.7,1.18),outside*.63);
            }
            bool insideHover(float2 uv,float2 px,bool detailed)
            {
                if(state(uv)!=_Hover)return false;
                [branch] if(detailed)return coastline(uv,px)>=.5;
                return true;
            }
            float4 frag(interpolator i):SV_Target
            {
                float2 uv=i.uv;
                float2 ll=(uv-.5)*float2(360,170);
                float2 edge=float2(180-abs(ll.x),min(ll.y-_North,_South-ll.y))*_Scale;
                float paperEdge=min(edge.x+_Scale*(1-_Frame)*360,edge.y);
                float2 px=fwidth(uv)*.65;
                float2 subX=ddx(uv)*.34,subY=ddy(uv)*.34;
                float id=state(uv);
                bool highCoast=_CoastActive>.5 && _Blend>.5 && _Overlay<.5;
                float coverageFine=0;
                float scenario=id;
                [branch] if(highCoast)
                {
                    coverageFine=coastline(uv,px);
                    // Render unassigned land with neutral physical material.
                    // Never invent national ownership for a newly visible island.
                    id=coverageFine<.5?0:max(1,id);
                }
                // Survey lines continue through open water to preserve drainage
                // connectivity. Only draw their exposed land segments.
                [branch] if(i.band.y>.5)
                {
                    clip(id-.5);
                    float3 river=lerp(float3(.25,.42,.51),float3(.54,.68,.68),smoothstep(.44,1,abs(i.band.x)));
                    [branch] if(_WaterPreview>.5 && _Overlay<.5 && _Blend>0)
                    {
                        float bank=smoothstep(.54,1,abs(i.band.x));
                        float glint=tex2Dlod(_Wash,float4(frac(uv*float2(94,182)),0,0)).r-.91;
                        float3 stream=lerp(float3(.125,.32,.41),float3(.40,.58,.57),bank);
                        river=lerp(river,stream+.21*glint,_Blend);
                        [branch] if(i.band.y>1)
                        {
                            // Keep gravel anchored to geographic coordinates as the camera pans.
                            float2 q=(ll+float2(84.54,39.092))/.004704;
                            float2 tile=frac(q)*.484+float2(.508,.508);
                            float2 rate=float2(360,170)*(.484/(.34*.004704));
                            float3 dirt=tex2Dgrad(_Ground,tile,subX*rate,subY*rate).rgb;
                            #ifndef UNITY_COLORSPACE_GAMMA
                            dirt=LinearToGammaSpace(dirt);
                            #endif
                            float grain=fieldNoise(q*8);
                            float shore=abs(i.band.x)+.075*(fieldNoise(q*1.2)-.5)+.05*(grain-.5);
                            float3 gravel=lerp(dirt,dot(dirt,float3(.3,.55,.15)).xxx,.42)*(.8+.48*grain);
                            float3 water=river+.036*(fieldNoise(q*float2(2,14))-.5);
                            float3 wetStone=gravel*lerp(.67,1,smoothstep(.81,.96,shore));
                            river=lerp(river,lerp(water,wetStone,smoothstep(.795,.85,shore)),saturate(i.band.y-1));
                        }
                    }
                    river*=lerp(.64,1,SHADOW_ATTENUATION(i));
                    #ifndef UNITY_COLORSPACE_GAMMA
                    river=GammaToLinearSpace(river);
                    #endif
                    return float4(river,1);
                }
                float4 pigment=ink(scenario);
                float a=state(uv+float2(px.x,0)), b=state(uv-float2(px.x,0));
                float c=state(uv+float2(0,px.y)), d=state(uv-float2(0,px.y));
                float outline=max(max(abs(a-id),abs(b-id)),max(abs(c-id),abs(d-id)))>0;
                float nation=step(.002,max(max(abs(ink(a).a-pigment.a),abs(ink(b).a-pigment.a)),
                    max(abs(ink(c).a-pigment.a),abs(ink(d).a-pigment.a))));
                // Water overlapping a coarse scenario land polygon is not a border.
                if(highCoast && (id<.5 || min(scenario,min(min(a,b),min(c,d)))<.5))outline=0;
                float grain=tex2D(_Wash,uv).r;
                float fiber=tex2D(_Wash,frac(uv*9)).r;
                float3 paper=float3(.92,.884,.766)*(.83+.17*grain+.10*(fiber-.9));
                float2 stepUV=_Height_TexelSize.xy;
                float2 sampleUV=uv*float2(1,1-stepUV.y)+stepUV*.5;
                float e=tex2D(_Height,sampleUV).r;
                float h=tex2D(_Height,sampleUV+stepUV).r-tex2D(_Height,sampleUV-stepUV).r;
                float detail=tex2D(_Wash,frac(uv*float2(51,47))).r-.91;
                float3 physical=tex2D(_Land,uv).rgb;
                float wet=0;
                // The map spans 85 N to 85 S. The climate grid includes the poles.
                [branch] if(_ClimateActive>.5 && _Blend>.01 && _Overlay<.5)
                {
                    float4 climate=tex2D(_Climate,float2(uv.x,(uv.y*170+5)/180));
                    wet=saturate((climate.g-climate.r)*5)*climate.a;
                    float3 tint=climate.rgb*clamp(1+1.77*(grain-.91),.58,1.16);
                    physical=lerp(physical,tint,.72*climate.a);
                }
                physical*=1+detail*.52+(fiber-.91)*.34;
                float shade=clamp(1+h*(2+3*e),.50,1.52);
                float lit=0;
                [branch] if(_ElevationMix.x>0 && id>0 && _Blend>.01)
                {
                    float4 terrain=ridge(uv,1,float4(e*e*8294,0,0,0),_ElevationMix.x);
                    if(_ElevationMix.y>0)terrain=ridge(uv,0,terrain,_ElevationMix.y);
                    // Both source pigments already contain broad hillshade. Recover
                    // the base color before lighting the slope with the afternoon sun.
                    lit=terrain.w;
                    float3 pigmentBase=physical/clamp(1+1.77*(grain-.91),.58,1.16);
                    float3 slope=normalize(float3(terrain.yz*1.75,1));
                    float light=dot(slope,normalize(float3(1,.65,1.25)));
                    float rock=smoothstep(1250,3250,terrain.x)*smoothstep(.05,.47,length(terrain.yz));
                    float snow=smoothstep(3800,4700,terrain.x+abs(ll.y)*abs(ll.y)*.77)
                               *(1-.78*smoothstep(.35,1.0,length(terrain.yz)));
                    pigmentBase=lerp(pigmentBase,float3(.43,.417,.392)*(1+detail*.35),rock*.8);
                    pigmentBase=lerp(pigmentBase,float3(.87,.903,.936),snow*.89);
                    float3 direct=pigmentBase*(.5+.64*max(0,light));
                    direct+=float3(.036,.054,.08)*(1-saturate(light));
                    physical=lerp(physical*shade,direct,lit);
                    shade=1;
                }
                physical*=shade;
                physical=lerp(physical,float3(.85,.84,.79),smoothstep(.68,.92,e)*.46*(1-lit));
                float2 local=ll-_Forest.xy;
                [branch] if(_Forest.w>.5 && _Overlay<.5 && id>0 && _Blend>.01 && dot(local,local)<34)
                {
                    float fade=(1-smoothstep(3.5,5.8,length(local)))*smoothstep(190,470,_Scale);
                    physical=lerp(physical,rainforest(local,physical,wet),fade);
                }
                float3 normal=normalize(cross(ddy(i.world),ddx(i.world)));
                if(normal.y<0) normal=-normal;
                float sun=dot(normal,normalize(float3(-.75,1,.48)));
                float mountain=clamp(.62+.55*sun,.42,1.17);
                float3 color;
                if(id>0)
                {
                    float3 wash=pigment.rgb*(.56+.47*grain+.13*(fiber-.85));
                    wash=lerp(wash,paper,.10);
                    // Let ridges show through the ink before switching to land
                    // pigments. Keep the economic overlay legible throughout.
                    float reveal=max(.45*smoothstep(26,170,_Scale),smoothstep(0,.63,_Blend));
                    wash*=lerp(1,clamp((1+3*h)*mountain,.64,1.24),reveal*.77);
                    color=lerp(wash,physical*lerp(mountain,1,lit*.76),smoothstep(.18,1,_Blend)*(1-_Overlay));
                    color*=1-outline*lerp(.13,.32,nation)*lerp(1,saturate(105/_Scale),_Blend);

                }
                else
                {
                    float3 sea=paper*float3(.91,.97,1.025);
                    float marks=gridLine(ll/15);
                    sea*=1-.082*marks;
                    float rings=state(uv+px*4)+state(uv-px*4)+state(uv+float2(px.x,-px.y)*4)+state(uv+float2(-px.x,px.y)*4);
                    sea*=1-(rings>0?.13:0)-outline*.19;
                    float3 deep=float3(.095,.235,.31)*(.92+.17*grain+.20*detail);
                    [branch] if(_ElevationMix.x>0 && _Blend>.01)
                    {
                        float4 bed=ridge(uv,1,float4(0,0,0,0),_ElevationMix.x);
                        if(_ElevationMix.y>0)bed=ridge(uv,0,bed,_ElevationMix.y);
                        // ETOPO inland surface heights are not lake depths.
                        float shelf=1-smoothstep(0,260,max(0,-bed.x));
                        float3 seaTint=lerp(float3(.072,.182,.29),float3(.153,.348,.393),shelf);
                        [branch] if(_WaterPreview>.5 && _Overlay<.5)
                        {
                            // A narrow linear shelf saturates on steep drop-offs.
                            // Spread the transition over both shelf and deep ocean.
                            float depth=max(0,-bed.x);
                            float shoal=rcp(1+depth/125);
                            float basin=rcp(1+depth/1750);
                            seaTint=lerp(float3(.06,.145,.255),float3(.09,.26,.36),basin);
                            seaTint=lerp(seaTint,float3(.18,.405,.435),shoal*.86);
                            seaTint+=float3(.038,.054,.056)*saturate((fiber-.87)*6)*shoal;
                        }
                        deep=lerp(deep,seaTint*(.99+.095*detail+.065*(fiber-.91)),bed.w*.86);
                    }
                    float3 bankWash=highCoast?0:float3(.055,.122,.115)*saturate(rings);
                    color=lerp(sea,deep+bankWash+outline*float3(.11,.20,.17),_Blend);
                }
                if(paperEdge<0){
                    float t=ll.y*3.7+.65*sin(ll.x*.16)+.3*sin(ll.y*3+ll.x*.07);
                    color=float3(.32,.165,.098)*(.94+.052*sin(t)+.024*sin(t*5)+.13*(fiber-.85));
                    if(paperEdge>-9)color=paperEdge>-2||paperEdge<-7?float3(.28,.175,.12):float3(.8,.64,.38);
                }
                if((_Close>0 || _Landing.w>0) && id>0 && _Overlay<.5)
                {
                    float2 delta=(i.world.xz-_Block.xy)*_Block.z*float2(1,-1);
                    float2 p=mul(float2x2(.95233,.30506,-.30506,.95233),delta);
                    if(_Landing.w>0)
                    {
                        delta=(i.world.xz-_Landing.xy)*_Landing.z*float2(1,-1);
                        p=mul(float2x2(.96535,-.26094,.26094,.96535),delta);
                    }
                    float2 coord=p/9.8;
                    float2 uv0=frac(coord)*.484+float2(.008,.508);
                    float2 uv1=frac(mul(float2x2(.82,-.57,.57,.82),coord)*.57)*.484+float2(.008,.508);
                    float3 grass=tex2Dgrad(_Ground,uv0,ddx(coord)*.484,ddy(coord)*.484).rgb;
                    float3 meadow=tex2Dgrad(_Ground,uv1,ddx(coord)*.28,ddy(coord)*.28).rgb;
                    float3 dirt=tex2Dgrad(_Ground,uv0+float2(.5,0),ddx(coord)*.484,ddy(coord)*.484).rgb;
                    #ifndef UNITY_COLORSPACE_GAMMA
                    grass=LinearToGammaSpace(grass);
                    meadow=LinearToGammaSpace(meadow);
                    dirt=LinearToGammaSpace(dirt);
                    #endif
                    float variation=tex2D(_Wash,frac(p/float2(490,275))).r-.91;
                    float rough=(grass.g-.4)*1.4+variation*2;
                    grass=lerp(grass,meadow,.52)*float3(.82,.92,.96);
                    grass=lerp(grass,float3(.29,.41,.22),.28)+variation*.28;
                    float2 road=abs(p-float2(0,10.25))-float2(22,2.83);
                    // Rotated grid centred on the courthouse. Match the seeded town lots.
                    float2 town=p+float2(-24,54);
                    float2 arterial=approachRoad(town)-float2(1.92,1.65);
                    float lanes=min(arterial.x,arterial.y);
                    float crossStreet=abs(abs(town.x)-48)-1.1;
                    float row=min(abs(abs(town.y)-32.5),abs(abs(town.y)-65))-1.12;
                    lanes=min(lanes,min(max(crossStreet,abs(town.y)-65),max(row,abs(town.x)-80)));
                    float edge=min(max(road.x,road.y),lanes)+rough;
                    float steps=min(abs(p.x),abs(abs(p.x)-15.4))-.62;
                    float paths=max(steps,abs(p.y-5.4)-2.5);
                    float worn=(1-smoothstep(-.48,.82,min(edge,paths+rough*.46)))*(1-smoothstep(175,220,length(town)));
                    float3 turf=lerp(countryside(p,grass,dirt,physical),dirt*.84,worn);
                    float occlusion=1-.26*(1-smoothstep(.0,2.1,max(road.x,road.y)));
                    float extent=1-smoothstep(6200,17000,length(p)+1200*fieldNoise(p/970));
                    if(_Landing.w>0)
                    {
                        float2 localRoad=abs(p);
                        float crossPath=min(localRoad.x,abs(localRoad.x-94.2))-2.25;
                        float street=abs(frac((p.y+9.8)/19.4+.5)-.5)*19.4-1.45;
                        float streetEdge=max(street,max(localRoad.x-174,abs(p.y+49)-43));
                        float laneEdge=max(crossPath,abs(p.y+67)-62);
                        float towpath=max(abs(p.y+8)-2.8,localRoad.x-172);
                        float network=min(towpath,min(streetEdge,laneEdge));
                        float use=1-smoothstep(-.65,1.4,network+rough*.83);
                        float meadowEdge=1-smoothstep(170,390,length(p+float2(0,50)));
                        float3 bank=lerp(grass,dirt,.46+.13*rough);
                        float3 foundation=lerp(grass,bank,1-smoothstep(1,14,abs(p.y)));
                        float3 lots=lerp(foundation,dirt*.85,use);
                        color=lerp(color,lots*mountain,meadowEdge*smoothstep(370,1690,_Scale));
                    }
                    else color=lerp(color,turf*occlusion*mountain,_Close*extent*smoothstep(.08,.9,_Blend));
                }
                // Four subpixel coverage samples only on actual shores. Keep
                // political IDs discrete when land meets another state.
                if(highCoast && coverageFine>0 && coverageFine<1)
                    color=lerp(float3(.17,.34,.41),physical*lerp(mountain,1,lit*.76),coverageFine);
                [branch] if(!highCoast && _Scale>=24 && outline>.5 && min(id,min(min(a,b),min(c,d)))<.5)
                {
                    float2 x=subX,y=subY;
                    float4 ids=float4(state(uv+x+y),state(uv+x-y),state(uv-x+y),state(uv-x-y));
                    float coverage=dot(saturate(ids),float4(.25,.25,.25,.25));
                    float3 bank=lerp(ink(max(max(a,b),max(c,d))).rgb,physical*mountain,_Blend*(1-_Overlay));
                    float3 surf=lerp(paper*float3(.8,.85,.92),float3(.19,.39,.46),_Blend);
                    color=lerp(id>0?surf:color,id>0?color:bank,coverage);
                }
                // Trace inward from the true state edge in screen space. Only
                // refine rays that actually cross a boundary, never the whole map.
                [branch] if(scenario>0 && id>0 && scenario==_Hover)
                {
                    float width=clamp(_ScreenParams.y/1080.,.8,2.5)*lerp(21,30,_Blend);
                    width*=smoothstep(0,125,_Scale)*.75+.25;
                    float nearest=1;
                    [loop] for(int ray=0;ray<4;ray++)
                    {
                        float2 dir=(ray<2?subX:subY)*((ray%2==0?1:-1)*width/.34);
                        [branch] if(!insideHover(uv+dir*nearest,px,highCoast))
                        {
                            float lo=0;
                            [loop] for(int n=0;n<5;n++)
                            {
                                float mid=(lo+nearest)*.5;
                                if(insideHover(uv+dir*mid,px,highCoast))lo=mid;
                                else nearest=mid;
                            }
                        }
                    }
                    float rim=1-smoothstep(0,1,nearest);
                    float key=1-smoothstep(1,4,nearest*width);
                    color=lerp(color,float3(1,.985,.965),.02+lerp(.72,.56,_Blend)*rim+.23*max(key,outline));
                    if(_Overlay>.5 || scenario==_Selected)color=lerp(color,float3(1,.77,.29),.94*max(key,outline));
                }
                else if(id>0 && scenario>0 && id==_Selected)
                {
                    float2 stepOut=px*(3+5*_Blend);
                    float4 edges=float4(state(uv+float2(stepOut.x,0)),state(uv-float2(stepOut.x,0)),
                        state(uv+float2(0,stepOut.y)),state(uv-float2(0,stepOut.y)));
                    float rim=saturate(dot(saturate(abs(edges-id)),float4(.6,.6,.6,.6)));
                    float fade=1-smoothstep(380,1500,_Scale);
                    color=lerp(color,float3(1,.81,.4),fade*(.04+.29*rim+.55*outline));
                }
                color*=lerp(.64,1,SHADOW_ATTENUATION(i));
                #ifndef UNITY_COLORSPACE_GAMMA
                color=GammaToLinearSpace(color);
                #endif
                return float4(color,1);
            }
            ENDCG
        }
        UsePass "Legacy Shaders/VertexLit/SHADOWCASTER"
    }
}

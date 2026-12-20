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
            sampler2D _Land, _Wash, _Index, _Palette, _Height, _Ground;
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
            float4 frag(interpolator i):SV_Target
            {
                float2 uv=i.uv;
                float2 ll=(uv-.5)*float2(360,170);
                float2 edge=float2(180-abs(ll.x),min(ll.y-_North,_South-ll.y))*_Scale;
                float paperEdge=min(edge.x+_Scale*(1-_Frame)*360,edge.y);
                float2 px=fwidth(uv)*.65;
                float2 subX=ddx(uv)*.34,subY=ddy(uv)*.34;
                float id=state(uv);
                float4 pigment=ink(id);
                float a=state(uv+float2(px.x,0)), b=state(uv-float2(px.x,0));
                float c=state(uv+float2(0,px.y)), d=state(uv-float2(0,px.y));
                float outline=max(max(abs(a-id),abs(b-id)),max(abs(c-id),abs(d-id)))>0;
                float nation=step(.002,max(max(abs(ink(a).a-pigment.a),abs(ink(b).a-pigment.a)),
                    max(abs(ink(c).a-pigment.a),abs(ink(d).a-pigment.a))));
                float grain=tex2D(_Wash,uv).r;
                float fiber=tex2D(_Wash,frac(uv*9)).r;
                float3 paper=float3(.92,.884,.766)*(.83+.17*grain+.10*(fiber-.9));
                float2 stepUV=_Height_TexelSize.xy;
                float2 sampleUV=uv*float2(1,1-stepUV.y)+stepUV*.5;
                float e=tex2D(_Height,sampleUV).r;
                float h=tex2D(_Height,sampleUV+stepUV).r-tex2D(_Height,sampleUV-stepUV).r;
                float detail=tex2D(_Wash,frac(uv*float2(51,47))).r-.91;
                float3 physical=tex2D(_Land,uv).rgb*(1+detail*.52+(fiber-.91)*.34);
                physical*=clamp(1+h*(2+3*e),.50,1.52);
                physical=lerp(physical,float3(.85,.84,.79),smoothstep(.68,.92,e)*.46);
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
                    color=lerp(wash,physical*mountain,smoothstep(.18,1,_Blend)*(1-_Overlay));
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
                    float3 bankWash=float3(.055,.122,.115)*saturate(rings);
                    color=lerp(sea,deep+bankWash+outline*float3(.11,.20,.17),_Blend);
                }
                if(paperEdge<0){
                    float t=ll.y*3.7+.65*sin(ll.x*.16)+.3*sin(ll.y*3+ll.x*.07);
                    color=float3(.32,.165,.098)*(.94+.052*sin(t)+.024*sin(t*5)+.13*(fiber-.85));
                    if(paperEdge>-9)color=paperEdge>-2||paperEdge<-7?float3(.28,.175,.12):float3(.8,.64,.38);
                }
                if(_Close>0 && id>0 && _Overlay<.5)
                {
                    float2 delta=(i.world.xz-_Block.xy)*_Block.z*float2(1,-1);
                    float2 p=mul(float2x2(.95233,.30506,-.30506,.95233),delta);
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
                    color=lerp(color,turf*occlusion*mountain,_Close*extent*smoothstep(.08,.9,_Blend));
                }
                // Four subpixel coverage samples only on actual shores. Keep
                // political IDs discrete when land meets another state.
                [branch] if(_Scale>=24 && outline>.5 && min(id,min(min(a,b),min(c,d)))<.5)
                {
                    float2 x=subX,y=subY;
                    float4 ids=float4(state(uv+x+y),state(uv+x-y),state(uv-x+y),state(uv-x-y));
                    float coverage=dot(saturate(ids),float4(.25,.25,.25,.25));
                    float3 bank=lerp(ink(max(max(a,b),max(c,d))).rgb,physical*mountain,_Blend*(1-_Overlay));
                    float3 surf=lerp(paper*float3(.8,.85,.92),float3(.19,.39,.46),_Blend);
                    color=lerp(id>0?surf:color,id>0?color:bank,coverage);
                }
                // Keep the same state legible through the change of surface.
                // Spread the inner edge in screen pixels as the camera tilts.
                [branch] if(id>0 && (id==_Hover || id==_Selected))
                {
                    float2 stepOut=px*(3+5*_Blend);
                    float4 edges=float4(state(uv+float2(stepOut.x,0)),state(uv-float2(stepOut.x,0)),
                        state(uv+float2(0,stepOut.y)),state(uv-float2(0,stepOut.y)));
                    float rim=saturate(dot(saturate(abs(edges-id)),float4(.6,.6,.6,.6)));
                    float3 glow=id==_Hover?float3(1,.98,.9):float3(1,.81,.4);
                    float fade=1-smoothstep(380,1500,_Scale);
                    color=lerp(color,glow,fade*(.04+.29*rim+.55*outline));
                }
                if(i.band.y>.5)color=lerp(float3(.25,.42,.51),float3(.54,.68,.68),smoothstep(.44,1,abs(i.band.x)));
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

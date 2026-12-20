Shader "Ledger/EarthTerrain"
{
    SubShader
    {
        Tags { "RenderType"="Opaque" }
        Pass
        {
            Cull Off
            CGPROGRAM
            #pragma vertex vert
            #pragma fragment frag
            #pragma target 3.5
            #include "UnityCG.cginc"
            sampler2D _Land, _Wash, _Index, _Palette, _Height;
            float4 _Height_TexelSize;
            float _PaperCenter, _Blend, _Frame, _Selected, _Scale, _Overlay;
            struct vertex { float4 pos:POSITION; float2 uv:TEXCOORD0; float2 band:TEXCOORD1; };
            struct interpolator { float4 pos:SV_POSITION; float2 uv:TEXCOORD0; float3 world:TEXCOORD1; float2 band:TEXCOORD2; };
            interpolator vert(vertex v)
            {
                interpolator o;
                o.pos = UnityObjectToClipPos(v.pos);
                o.world = mul(unity_ObjectToWorld,v.pos).xyz;
                o.uv = v.uv; o.band=v.band;
                return o;
            }
            float state(float2 uv) { return round(tex2Dlod(_Index,float4(uv,0,0)).r*65535); }
            float4 ink(float n) { return tex2Dlod(_Palette,float4((n+.5)/1024,.5,0,0)); }
            float gridLine(float2 xy)
            {
                float2 dist = abs(frac(xy+.5)-.5)/max(fwidth(xy),.00001);
                return 1-smoothstep(.15,1,min(dist.x,dist.y));
            }
            float4 frag(interpolator i):SV_Target
            {
                float2 uv=i.uv;
                float2 ll=(uv-.5)*float2(360,170);
                float2 edge=(float2(180,85)-abs(ll-float2(0,_PaperCenter)))*_Scale;
                float paperEdge=min(lerp(9999,edge.x,_Frame),edge.y);
                float2 px=max(fwidth(uv)*.78,float2(.00004,.00008));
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
                    color=lerp(wash,physical*mountain,_Blend*(1-_Overlay));
                    color*=1-outline*lerp(.09,.25,nation)*saturate(105/_Scale);
                    if(id==_Selected)color=lerp(color,float3(1,.85,.48),.18+.55*outline);
                }
                else
                {
                    float3 sea=paper*float3(.91,.97,1.025);
                    float marks=gridLine(ll/15);
                    sea*=1-.082*marks;
                    float rings=state(uv+px*4)+state(uv-px*4)+state(uv+float2(px.x,-px.y)*4)+state(uv+float2(-px.x,px.y)*4);
                    sea*=1-(rings>0?.13:0)-outline*.19;
                    color=lerp(sea,float3(.095,.235,.31)*(.92+.17*grain)+outline*float3(.13,.22,.19),_Blend);
                }
                if(paperEdge<0){
                    float t=ll.y*3.7+.65*sin(ll.x*.16)+.3*sin(ll.y*3+ll.x*.07);
                    color=float3(.32,.165,.098)*(.94+.052*sin(t)+.024*sin(t*5)+.13*(fiber-.85));
                    if(paperEdge>-9)color=paperEdge>-2||paperEdge<-7?float3(.28,.175,.12):float3(.8,.64,.38);
                }
                if(i.band.y>.5)color=lerp(float3(.25,.42,.51),float3(.54,.68,.68),smoothstep(.44,1,abs(i.band.x)));
                #ifndef UNITY_COLORSPACE_GAMMA
                color=GammaToLinearSpace(color);
                #endif
                return float4(color,1);
            }
            ENDCG
        }
    }
}

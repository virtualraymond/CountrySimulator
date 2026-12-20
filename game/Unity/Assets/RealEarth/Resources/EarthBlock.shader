Shader "Ledger/EarthBlock"
{
    Properties
    {
        _MainTex ("Approved surface", 2D) = "white" {}
        _Foliage ("Leaf cards", Float) = 0
    }
    SubShader
    {
        Tags { "RenderType"="TransparentCutout" "Queue"="AlphaTest" }
        Cull Off
        CGPROGRAM
        #pragma surface surf Lambert addshadow fullforwardshadows
        #pragma target 3.5
        sampler2D _MainTex;
        float _Foliage, _Visibility;
        struct Input
        {
            float2 uv_MainTex;
            float4 color:COLOR;
            float4 screenPos;
            float3 worldPos;
        };
        float leafHash(float3 p)
        {
            p=frac(p*float3(.1031,.1030,.0973));
            p+=dot(p,p.yzx+33.33);
            return frac((p.x+p.y)*p.z);
        }
        float clump(float3 p)
        {
            float3 i=floor(p),t=smoothstep(0,1,frac(p));
            float4 a=float4(leafHash(i),leafHash(i+float3(1,0,0)),
                leafHash(i+float3(0,1,0)),leafHash(i+float3(1,1,0)));
            i.z++;
            float4 b=float4(leafHash(i),leafHash(i+float3(1,0,0)),
                leafHash(i+float3(0,1,0)),leafHash(i+float3(1,1,0)));
            float4 h=lerp(a,b,t.z);
            return lerp(lerp(h.x,h.y,t.x),lerp(h.z,h.w,t.x),t.y);
        }
        void surf(Input IN, inout SurfaceOutput o)
        {
            if(_Visibility<1)
            {
                float2 pixel=floor(IN.screenPos.xy/IN.screenPos.w*_ScreenParams.xy);
                clip(_Visibility-frac(52.982*frac(dot(pixel,float2(.06711056,.00583715)))));
            }
            float2 p=IN.uv_MainTex;
            float3 tint=IN.color.rgb;
            #ifdef UNITY_COLORSPACE_GAMMA
            tint=LinearToGammaSpace(tint);
            #endif
            float3 base=tex2D(_MainTex,p).rgb*tint;
            if(_Foliage>1.5)
            {
                // The private grove uses the same object-space leaf openings
                // in the light and camera passes, even during camera movement.
                float3 p=mul(unity_WorldToObject,float4(IN.worldPos,1)).xyz*4600;
                float limb=clump(p),leaf=clump(p*3.2+limb),fleck=leafHash(floor(p*7));
                float density=.46*limb+.36*leaf+.18*fleck;
                clip(density-.384);
                base=lerp(base,dot(base,float3(.3,.55,.15)).xxx,.17);
                base*=clamp(.54+1.8*(density-.5)+.39*(leaf-.5)+.48*(fleck-.5),.21,1.35);
                base+=float3(.014,.017,.021);
                // Diffuse light scattered by adjacent foliage fills deep gaps.
                base=lerp(base,base*float3(1.35,1.27,1.04)+float3(.06,.087,.036),.78);
            }
            else if(_Foliage>.5)
            {
                // Cut individual leaves from the existing branch cards in the GLB.
                float2 q=p*2-1;
                float2 cell=q*float2(5,7);
                cell.x+=sin(cell.y*1.4);
                float2 offset=frac(cell)-.5;
                float hash=frac(sin(dot(floor(cell),float2(41.3,73.7)))*137.55);
                float radius=length(q)*.67+length(offset)*.65;
                clip(.83-radius+hash*.19);
                base*=float3(.68,.68,.56)*(.52+hash*.56+saturate(q.y)*.13);
                base=lerp(base,dot(base,float3(.3,.55,.15)).xxx,.09);
            }
            o.Albedo=base*.87;
            o.Emission=base*float3(.23,.26,.31);
            if(_Foliage>1.5)o.Emission+=base*.19;
            o.Alpha=1;
        }
        ENDCG
    }
}

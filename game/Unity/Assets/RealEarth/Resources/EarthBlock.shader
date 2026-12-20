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
        };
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
            if(_Foliage>.5)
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
            o.Alpha=1;
        }
        ENDCG
    }
}

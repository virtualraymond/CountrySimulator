using System;
using System.Collections.Generic;
using UnityEngine;
using static System.Math;

namespace Ledger.RealEarth
{
    internal sealed partial class Indianapolis
    {
        // Match the browser seed and lot order. One mesh per surface, in metres
        // relative to the centre of the imported street, with south along -Z.
        delegate void Part(int type,double x,double z,double y,double w,double h,double d,string tint,double spin=0);
        static Func<double> RandomStream(int seed)
        {
            uint state=unchecked((uint)seed);
            return ()=> (state=unchecked(state*1664525u+1013904223u))/4294967296.0;
        }

        internal sealed class Batch
        {
            readonly List<Vector3> verts=new();
            readonly List<Vector2> uv=new();
            readonly List<Color32> colors=new();
            readonly List<int> triangles=new();
            public void Add(int type,Vector3 center,float angle,Vector3 size,Color32 color)
            {
                var rotation=Quaternion.Euler(0,-angle*Mathf.Rad2Deg,0);
                int tile=type-6;
                var start=new Vector2(.01f+(tile%2)*.5f,.01f+(tile<2?.5f:0));
                Vector3 P(float x,float y,float z)=>center+rotation*Vector3.Scale(size,new Vector3(x,y,-z));
                void Face(Vector3 a,Vector3 b,Vector3 c,Vector3 d)
                {
                    int n=verts.Count;
                    verts.Add(a);verts.Add(b);verts.Add(c);verts.Add(d);
                    for(int k=0;k<4;k++)
                    {
                        colors.Add(color);
                        var p=new Vector2(k==1||k==2?1:0,k>1?1:0);
                        uv.Add(type>=6 && type<=9 ? start+p*.48f : p);
                    }
                    triangles.Add(n);triangles.Add(n+2);triangles.Add(n+1);
                    triangles.Add(n);triangles.Add(n+3);triangles.Add(n+2);
                }
                if(type==10)
                {
                    Face(P(-.5f,0,-.25f),P(.5f,0,-.25f),P(.5f,.86f,.25f),P(-.5f,.86f,.25f));
                    return;
                }
                if(type==5)
                {
                    // Crossed branch cards reuse the street's cutout shading.
                    Face(P(-.55f,0,0),P(.55f,0,0),P(.55f,1,0),P(-.55f,1,0));
                    Face(P(0,0,.55f),P(0,0,-.55f),P(0,1,-.55f),P(0,1,.55f));
                    Face(P(-.5f,.42f,-.5f),P(.5f,.42f,-.5f),P(.5f,.57f,.5f),P(-.5f,.57f,.5f));
                    return;
                }
                float x=type==1?0:.5f,z=type==7||type==1?0:.5f;
                var a=P(-.5f,0,.5f);var b=P(.5f,0,.5f);var c=P(.5f,0,-.5f);var d=P(-.5f,0,-.5f);
                var e=P(-x,1,z);var f=P(x,1,z);var g=P(x,1,-z);var h=P(-x,1,-z);
                Face(a,b,f,e);Face(b,c,g,f);Face(c,d,h,g);Face(d,a,e,h);
                if(z>0)Face(e,f,g,h);
            }
            public Mesh Build(string name)
            {
                var mesh=new Mesh{name=name,indexFormat=UnityEngine.Rendering.IndexFormat.UInt32};
                mesh.SetVertices(verts);mesh.SetUVs(0,uv);mesh.SetColors(colors);
                mesh.SetTriangles(triangles,0);
                mesh.RecalculateNormals();
                mesh.UploadMeshData(true);
                return mesh;
            }
        }

        readonly bool riverfront;

        // Reuse only the approved house and tree meshes. No Indianapolis
        // landmarks, imported street, or simulation state in this layout.
        public Indianapolis(Transform parent,Texture2D masonry,Shader shader)
        {
            riverfront=true;
            model=Own(new GameObject("Cincinnati riverfront preview"));
            model.transform.SetParent(parent,false);
            try {Town(masonry,shader,0);Hide();}
            catch {Dispose();throw;}
        }

        readonly MeshFilter[] layers=new MeshFilter[3];
        int lots;
        public void SetPopulation(double population)
        {
            int next=EarthActivity.IndianapolisLots(population);
            if(lots==next)return;
            Town(null,null,population);
        }

        static Color ParseTint(string tint)
        {
            if(tint==null || tint.Length!=7 || tint[0]!='#')throw new FormatException(tint);
            int Digit(char c)
            {
                if(c>='0' && c<='9')return c-'0';
                if(c>='a' && c<='f')return c-'a'+10;
                if(c>='A' && c<='F')return c-'A'+10;
                throw new FormatException(tint);
            }
            byte Channel(int i)=>(byte)(Digit(tint[i])*16+Digit(tint[i+1]));
            return new Color32(Channel(1),Channel(3),Channel(5),255);
        }

        internal static Batch[] BuildTown(int lots,bool riverfront)
        {
            var batches=new[]{new Batch(),new Batch(),new Batch()};
            var palette=new Dictionary<string,Color32>();
            Part lot(double x,double z,double angle=0)
            {
                double c=Cos(angle),s=Sin(angle);
                return (type,i,j,y,w,h,d,tint,spin)=>{
                    if(!palette.TryGetValue(tint,out var color))
                    {
                        palette[tint]=color=ParseTint(tint).linear;
                    }
                    Vector3 center=new Vector3((float)(x+(riverfront?0:2.4)+i*c+j*s),(float)y,(float)(-z+(riverfront?0:5.4)-j*c+i*s))*10;
                    var size=new Vector3((float)w,(float)h,(float)d)*10;
                    int batch=type==5||type==10?2:type>=6?1:0;
                    batches[batch].Add(type,center,(float)(angle+spin),size,color);
                };
            }
            Layout(lot,riverfront?100:lots,riverfront);
            return batches;
        }

        void Town(Texture2D masonry,Shader shader,double population,Batch[] prepared=null,int preparedLots=-1)
        {
            lots=EarthActivity.IndianapolisLots(population);
            var batches=prepared!=null && preparedLots==lots ? prepared : BuildTown(lots,riverfront);
            string[] names={"Trim","Buildings","Trees"};
            for(int i=0;i<3;i++)
            {
                if(layers[i]!=null)
                {
                    var old=layers[i].sharedMesh;
                    layers[i].sharedMesh=Own(batches[i].Build(names[i]));
                    owned.Remove(old);
                    if(Application.isPlaying)UnityEngine.Object.Destroy(old);
                    else UnityEngine.Object.DestroyImmediate(old);
                    continue;
                }
                var piece=new GameObject(names[i],typeof(MeshFilter),typeof(MeshRenderer));
                piece.transform.SetParent(model.transform,false);
                layers[i]=piece.GetComponent<MeshFilter>();
                layers[i].sharedMesh=Own(batches[i].Build(names[i]));
                var mat=Own(new Material(shader));
                materials.Add(mat);
                if(i==1)mat.mainTexture=masonry;
                if(i==2)mat.SetFloat("_Foliage",1);
                piece.GetComponent<MeshRenderer>().sharedMaterial=mat;
            }
        }

        delegate Part Lot(double x,double z,double angle=0);
        static void Layout(Lot lot,int houseCount,bool riverfront)
        {
            static double Distance(double x,double y)=>Sqrt(x*x+y*y);
            var rng=RandomStream(1836);
            var sides=new[]{-1,1};
            var slate = new[]{"#385065", "#6d4837", "#416269", "#934f34", "#554a4a", "#395363"};
            var leaves = new[]{"#638534", "#57772b", "#a2af40", "#397142", "#799f3f", "#5c873a"};
            void oak(double x,double z,double r,int seed) {
              var tree = lot(x, z);
                var color = leaves[seed % leaves.Length];
              {
                var near = x > -11 && x < 6 && z > 0 && z < 15;
                var leaf = RandomStream(seed * 801 + (int)Floor(x * 1000));
                if (near) tree(0, 0, 0, 0, 0.083 * r, 0.84 * r, 0.087 * r, "#574530");
                for (int i = 0; i < (near ? 95 : 10); i++) {
                  var t = leaf() * 2 * PI;
                    var y = leaf() - 0.5;
                  var radial = Sqrt(0.25 - y * y) * (0.6 + 0.5 * leaf());
                  var w = r * ((near ? 0.27 : 0.52) + 0.23 * leaf());
                  tree(
                    10,
                    r * Cos(t) * radial,
                    r * Sin(t) * radial,
                    r * (0.78 + y),
                    w,
                    w,
                    w,
                    y < 0 ? "#527036" : leaves[(seed + i) % 6],
                    t);
                }
                if (near) return;
              }
              tree(0, 0, 0, 0, 0.118 * r, 0.69 * r, 0.13 * r, "#654731");
              tree(5, 0, 0, 0.34 * r, 0.88 * r, r, 0.87 * r, color);
              tree(5, 0.29 * r, 0.1 * r, 0.38 * r, 0.67 * r, 0.72 * r, 0.71 * r, leaves[(seed + 1) % 6], seed);
              tree(5, -0.22 * r, -0.11 * r, 0.63 * r, 0.68 * r, 0.8 * r, 0.7 * r, leaves[(seed + 2) % 6], seed * 0.3);
            }
            var sites = new List<(double x,double z,double score)>();
            if(riverfront)
            {
                // Frontage follows the north bank. Leave two cross streets,
                // a central lane and gaps behind the shop rows for planting.
                for(int row=0;row<5;row++)
                for(int col=-10;col<=10;col++)
                {
                    if(col==0 || Abs(col)==6 || (row>2 && rng()<.24))continue;
                    double x=col*1.57,z=-1.95-row*1.94;
                    sites.Add((x,z,sites.Count));
                }
                for(int i=0;i<350;i++)
                {
                    double x=(rng()-.5)*51, z=-11.3-rng()*7;
                    if(Abs(x)>17) z+=rng()*8;
                    if(Sin(x*.78)+Cos(z*1.37)+rng()>.35)
                        oak(x,z,.55+rng()*.86,i+103);
                }
            }
            else
            {
                var square = lot(0, 0);
                square(9, 0, 0, 0.05, 3.5, 0.03, 3.1, "#eedec8");
                for (int step = 0; step < 5; step++)
                  square(9, 0, 1.29 - step * 0.105, 0.08 + step * 0.045, 1.64 - step * 0.09, 0.05, 0.21, "#ece5dc");
                foreach(var side in sides) {
                  for (int k = 0; k < 4; k++) {
                    square(0, side * 1.16, -0.6 + k * 0.27, 0.6, 0.035, 0.48, 0.14, "#28373a");
                    square(0, side * 1.16, -0.6 + k * 0.27, 0.56, 0.06, 0.04, 0.19, "#eadfc4");
                  }
                  for (int j = -1; j <= 1; j++) {
                    square(0, j * 0.16, side * 0.326, 2.11, 0.095, 0.29, 0.02, "#304049");
                    square(0, side * 0.326, j * 0.16, 2.11, 0.02, 0.29, 0.095, "#304049");
                  }
                  foreach(var z in new[]{-0.98, 1.04}) {
                    square(0, side * 1.33, z, 0.08, 0.72, 0.1, 0.49, "#88785d");
                    for (int j = 0; j < 6; j++)
                      square(5, side * (1.07 + j * 0.1), z, 0.13, 0.25, 0.19 + (j % 3) * 0.05, 0.31, "#49672d", j);
                  }
                }
                foreach(var level in new[]{0.33, 1.34, 1.41}) square(0, 0, -0.18, level, 2.46, 0.055, 1.31, "#e8dac1");
                square(0, 0, 0.76, 1.31, 2.16, 0.13, 0.21, "#dacbb6");
                square(0, 0, 0, 2.46, 0.73, 0.07, 0.73, "#d9c8af");
                square(0, 0, 0, 0.12, 2.6, 0.19, 1.75, "#b29c7b");
                square(6, 0, -0.19, 0.31, 2.3, 1.13, 1.15, "#ffeada");
                for (int i = -2; i <= 2; i++) square(0, i * 0.45, 0.65, 0.3, 0.118, 1.19, 0.13, "#fff2cc");
                square(7, 0, 0, 1.42, 2.75, 0.66, 1.86, "#8ce3dc");
                square(0, 0, 0, 1.93, 0.64, 0.6, 0.64, "#f8dfab");
                square(1, 0, 0, 2.52, 0.78, 0.68, 0.78, "#386064", PI / 4);
                square(0, 0, 0, 3.15, 0.045, 0.34, 0.045, "#f6c75e");
                square(0, 0, 0.4, 0.32, 0.44, 0.76, 0.04, "#593629");
                foreach(var j in sides) square(0, j * 0.79, 0.405, 0.58, 0.26, 0.49, 0.05, "#344854");
                foreach(var i in sides) foreach(var j in sides) oak(i * 1.44, j * 1.17, 0.72, i + j + 5);
                var chapel = lot(3.4, -4.45);
                chapel(8, 0, 0, 0, 1.23, 1.3, 2, "#ffefd6");
                foreach(var level in new[]{0.12, 1.25, 1.63, 2.27, 2.36})
                  chapel(0, 0, 0.87, level, 0.74, 0.055, 0.71, "#c7b698");
                foreach(var side in sides) {
                  chapel(0, side * 0.34, 0.87, 1.72, 0.027, 0.42, 0.26, "#283842");
                  for (int j = 0; j < 5; j++)
                    chapel(0, side * 0.62, -0.92 + j * 0.42, 0.08, 0.094, 1.22, 0.072, "#d3bc99");
                  chapel(0, side * 0.46, 1.01, 0.32, 0.15, 0.71, 0.03, "#344453");
                }
                chapel(7, 0, 0, 1.29, 2.19, 0.7, 1.41, "#a4bed9", PI / 2);
                chapel(8, 0, 0.87, 0.01, 0.66, 2.41, 0.62, "#fff3d1");
                chapel(0, 0, 1.19, 1.72, 0.28, 0.42, 0.03, "#303a46");
                chapel(1, 0, 0.87, 2.4, 0.83, 1.76, 0.83, "#314357", PI / 4);
                chapel(0, 0, 1.19, 0.04, 0.33, 0.67, 0.03, "#763c2d");
                for (int i = 0; i < 4; i++) chapel(0, 0.62, -0.72 + 0.42 * i, 0.3, 0.045, 0.69, 0.19, "#364558");
                // The two paths flanking the square have space for a narrow verge.
                foreach(var side in sides)
                  for (int row = -3; row <= 3; row++) {
                    if (row == 0 || (side == 1 && row == -2)) continue;
                    oak(side * 5.17, row * 1.63 + 0.68, 0.62 + 0.09 * Cos(row * 3), row + 6);
                  }
                for (int j = -4; j <= 4; j++)
                  for (int i = -6; i <= 6; i++) {
                    var x = i * 1.54 + (i > 0 ? 0.66 : -0.66);
                      var z = j * 1.63 + (j >= 0 ? 0.79 : 0.83);
                    if (
                      (x < 0 && x > -4.8 && z > 3.25) ||
                      (Abs(x) < 1.98 && Abs(z) < 2) ||
                      Distance(x - 3.4, z + 4.45) < 1.65 ||
                      Abs(Abs(x) - 4.8) < 0.5
                    )
                      continue;
                    sites.Add((x,z,x*x+z*z*1.6+rng()*26));
                  }
            }
            sites.Sort((a,b)=>a.score.CompareTo(b.score));
            // Opening population 89.908 gives 50 lots plus 25 in the browser.
            for(int i=0;i<Min(houseCount,sites.Count);i++){
              var (x,z,_)=sites[i];
              // Keep the street plan stable when the town grows or the camera moves.
              var shop = riverfront ? z > -4 && i%5!=1 : Abs(z) < 1 && Abs(x) < 7 && (x * z < 0 || Abs(x) < 3);
              var endGable = !shop && (i % 5 == 1 || i % 5 == 3);
              var house = lot(
                x + (rng() - 0.5) * 0.16,
                z + (rng() - 0.5) * 0.22,
                (rng() - 0.5) * (shop ? 0.04 : 0.19));
              var w = (shop ? 1.06 : endGable ? 0.67 : 0.81) + rng() * (shop ? 0.19 : 0.31);
                var d = 0.61 + rng() * 0.36;
                var h = (shop ? (i % 3 == 0 ? 0.63 : 0.94) : 0.48) + rng() * 0.21 + (!shop && i % 4 == 0 ? 0.46 : 0);
              var roof = slate[(int)Floor(rng() * 6)];
              house(0, 0, 0, 0.04, w + 0.04, 0.12, d + 0.04, "#826548");
              var finish = (int)Floor(rng() * 6);
              var brick = shop || finish == 0 || finish == 3 || finish == 4;
              var rise = shop ? 0.14 : 0.28 + (i % 5) * 0.033;
              house(
                brick ? 6 : 8,
                0,
                0,
                0.16,
                w,
                h,
                d,
                new[]{"#ffdfbd", "#f1dfbf", "#d1e1ea", "#ffd6cd", "#fff5e8", "#fff9ef"}[finish]);
              house(
                7,
                0,
                0,
                0.16 + h,
                (endGable ? d : w) + 0.11,
                rise,
                (endGable ? w : d) + 0.12,
                new[]{"#b1d2fd", "#ffcfb2", "#9fdad6", "#ffad87", "#efded1", "#aac2df"}[Array.IndexOf(slate,roof)],
                endGable ? PI / 2 : 0);
              house(
                0,
                0,
                0,
                0.16 + rise + h,
                (endGable ? d : w) + 0.12,
                0.019,
                0.028,
                "#594f47",
                endGable ? PI / 2 : 0);
              if (shop) {
                var front = d / 2 + 0.035;
                house(6, 0, front, h + 0.12, w, 0.27, 0.085, "#ffeada");
                foreach(var level in new[]{h + 0.16, h + 0.36, 0.58})
                  house(0, 0, front, level, w + 0.05, 0.043, 0.13, "#cab497");
                house(0, 0, front + 0.08, 0.54, w * 0.94, 0.044, 0.23, new[]{"#794133", "#38615d", "#344860"}[i % 3]);
                foreach(var side in sides) {
                  house(0, side * w * 0.29, front, 0.19, w * 0.31, 0.31, 0.032, "#1f3237");
                  for (int j = -1; j <= 1; j++)
                    house(0, side * w * 0.29 + j * 0.13, front + 0.025, 0.19, 0.018, 0.31, 0.02, "#c8a982");
                }
                house(9, 0, front + 0.13, 0.07, w + 0.12, 0.08, 0.34, "#ddc7ae");
              } else if (endGable) {
                house(0, 0, d / 2 + 0.062, h + 0.19, 0.125, 0.105, 0.02, "#233440");
                house(0, 0, d / 2 + 0.062, h + 0.17, 0.16, 0.018, 0.03, "#dbc5a9");
              } else if (i % 3 == 0) {
                foreach(var side in sides) {
                  house(8, side * w * 0.24, d * 0.29, h + 0.18, 0.17, 0.21, 0.23, "#e3dbcb");
                  house(7, side * w * 0.24, d * 0.29, h + 0.39, 0.26, 0.095, 0.2, "#c3cfd8", PI / 2);
                  house(0, side * w * 0.24, d * 0.29 + 0.117, h + 0.245, 0.09, 0.12, 0.01, "#263745");
                }
              }
              house(0, 0.31 * w, -0.13, 0.16 + h, 0.13, 0.52, 0.14, "#8f4634");
              house(0, 0.31 * w, -0.13, 0.66 + h, 0.16, 0.06, 0.16, "#d19a6a");
              house(0, 0, d / 2, 0.16, 0.15, 0.34, 0.025, "#472e28");
              foreach(var side in sides) {
                house(0, w * 0.31 * side, d / 2, 0.31, 0.135, 0.18, 0.03, "#294355");
                house(0, w * 0.31 * side, d / 2, 0.29, 0.18, 0.03, 0.045, "#f8d48f");
                if (h > 0.78) house(0, w * 0.31 * side, d / 2, 0.69, 0.135, 0.17, 0.03, "#304452");
              }
              if (!shop && i % 2 == 0) {
                house(0, 0, d * 0.5 + 0.075, 0.5, w * 0.66, 0.07, 0.24, roof);
                foreach(var side in sides)
                  house(0, side * w * 0.28, d * 0.5 + 0.16, 0.05, 0.035, 0.46, 0.04, "#ead2a2");
              }
              foreach(var side in sides) {
                house(0, w * 0.5, side * d * 0.25, 0.29, 0.028, 0.19, 0.12, "#35424a");
                house(0, w * 0.5, side * d * 0.25, 0.26, 0.034, 0.03, 0.16, "#efca99");
              }
              if (i % 4 == 1) {
                for (int j = -3; j <= 3; j++) house(0, j * 0.18, -0.61, 0, 0.033, 0.25, 0.038, "#ab865d");
                house(0, 0, -0.61, 0.15, 1.23, 0.04, 0.036, "#d6b77f");
              }
              if (!shop) {
                if (i % 3 != 1) oak(x + 0.62, z - 0.43, 0.47 + (i % 7) * 0.065, i);
                if (i % 4 == 2) oak(x - 0.58, z + 0.44, 0.56, i + 5);
                for (int j = 0; j < 4; j++)
                  house(
                    5,
                    -w * 0.48 + j * 0.074,
                    d / 2 + 0.08,
                    0.09,
                    0.17,
                    0.12 + ((j + i) % 3) * 0.045,
                    0.18,
                    leaves[(i + j) % 6],
                    j);
              }
            }
            if(riverfront)return;
            // Continue the existing woodland into uneven groves beyond the
            // street plan. Coordinates here are metres relative to the square.
            static double Parcel(int x,int y)
            {
                unchecked
                {
                    uint h=(uint)x*1597334677u+(uint)y*3812015801u;
                    h=(h^(h>>16))*2246822519u;
                    return (h^(h>>13))/4294967296.0;
                }
            }
            static double Noise(double x,double y)
            {
                int u=(int)Floor(x),v=(int)Floor(y);
                double a=x-u,b=y-v;
                a=a*a*(3-2*a); b=b*b*(3-2*b);
                return ((1-a)*Parcel(u,v)+a*Parcel(u+1,v))*(1-b)
                    + ((1-a)*Parcel(u,v+1)+a*Parcel(u+1,v+1))*b;
            }
            static double Bend(double distance,double drift)
            {
                double t=Min(120,Max(0,distance)),s=Min(1,Max(0,(distance-120)/240));
                return .16*t*Sin(t*.038)+drift*s*s*(3-2*s);
            }
            var more=RandomStream(83965);
            for(int i=0;i<54000;i++)
            {
                double x=more()*1810-905,z=more()*1810-905;
                double radius=Distance(x,z);
                if(radius<155 || radius>960 || Abs(z-Bend(Abs(x)-100,33))<6 ||
                   Abs(x-Bend(Abs(z)-80,-26))<6)continue;
                double density=.55*Noise(x/92,z/92)+.32*Noise(x/266+8,z/266+8)+.13*Noise(x/24,z/24);
                if(density<.49+.12*more() || more()>(960-radius)/280)continue;
                double r=.42+.74*more();
                var tree=lot(x/10,z/10);
                tree(5,0,.02,.12*r,r,1.16*r,r,leaves[i%6],i*.61);
            }
            var forest = RandomStream(4937);
            for (int i = 0; i < 90; i++) {
              var angle = forest() * PI * 2;
                var radius = 10 + forest() * 20;
              var x = Cos(angle) * radius;
                var z = Sin(angle) * radius;
              for (int k = 0; k < 38; k++) {
                var u = x + (forest() + forest() - 1) * 5;
                  var v = z + (forest() + forest() - 1) * 4;
                if (
                  (Abs(u) < 10.5 && Abs(v) < 8.3) ||
                  Abs(u) < 1.4 ||
                  Abs(v) < 1.4 ||
                  (u > 9 && u < 28 && v > -16 && v < 7) ||
                  Distance(u, v) > 31
                )
                  continue;
                oak(u, v, 0.4 + forest() * 0.74, k + i);
              }
            }
        }
    }
}

using System;
using System.IO;
using UnityEngine;
using static System.Math;

namespace Ledger.RealEarth
{
    // Decode the approved 16x8 sheets to one continuous R8 grid. Fetch both
    // neighbours across sheet boundaries; the last column wraps to the first.
    internal sealed class EarthHeight
    {
        internal readonly int Width,Height;
        readonly byte[] cells;

        public EarthHeight(string folder)
        {
            bool detail=SystemInfo.maxTextureSize>=16384 && Directory.Exists(Path.Combine(folder,"heights"));
            if(detail)
            {
                try
                {
                    cells=Decode(folder,true);
                    Width=16384;
                    Height=7736;
                    return;
                }
                catch(Exception error) when(error is IOException || error is InvalidDataException ||
                      error is UnauthorizedAccessException || error is UnityException)
                {
                    Debug.LogWarning("Using compact Earth relief. "+error.Message);
                }
            }
            Width=4096;
            Height=1934;
            cells=Decode(folder,false);
        }

        static byte[] Decode(string folder,bool detail)
        {
            int cols=detail?16:1, rows=detail?8:1, w=detail?1024:4096, h=detail?967:1934;
            int width=cols*w;
            var cells=new byte[width*rows*h];
            var image=new Texture2D(2,2,TextureFormat.RGBA32,false,true);
            try
            {
                for(int j=0;j<rows;j++)
                for(int i=0;i<cols;i++)
                {
                    string path=Path.Combine(folder,detail?$"heights/{i}-{j}.png":"relief.png");
                    if(!image.LoadImage(File.ReadAllBytes(path))||image.width!=w||image.height!=h)
                        throw new InvalidDataException(path);
                    var bytes=image.GetRawTextureData<byte>();
                    int step=bytes.Length/(w*h);
                    if(step!=1&&step!=3&&step!=4)throw new InvalidDataException("Height encoding "+path);
                    for(int y=0;y<h;y++)
                    {
                        int src=(h-1-y)*w*step, dst=(j*h+y)*width+i*w;
                        for(int x=0;x<w;x++)cells[dst+x]=bytes[src+x*step];
                    }
                }
            }
            finally
            {
                if(Application.isPlaying)UnityEngine.Object.Destroy(image);
                else UnityEngine.Object.DestroyImmediate(image);
            }
            return cells;
        }

        public Texture2D Upload()
        {
            var texture=new Texture2D(Width,Height,TextureFormat.R8,true,true);
            texture.SetPixelData(cells,0);
            texture.wrapModeV=TextureWrapMode.Clamp;
            texture.filterMode=FilterMode.Trilinear;
            texture.Apply(true,true);
            return texture;
        }

        public double HeightAt(double x,double south)
        {
            double u=(EarthCamera.Wrap(x)+180)*(Width/360.0);
            double v=Max(0,Min(Height-1.000001,(south+85)*((Height-1)/170.0)));
            int i=(int)u%Width,j=(int)v,next=(i+1)%Width;
            double dx=u-Floor(u),dy=v-j;
            int a=j*Width,b=a+Width;
            double h=((cells[a+i]*(1-dx)+cells[a+next]*dx)*(1-dy)+
                (cells[b+i]*(1-dx)+cells[b+next]*dx)*dy)/255;
            return h*h;
        }
    }
}

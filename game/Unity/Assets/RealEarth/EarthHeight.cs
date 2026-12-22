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

        internal readonly string Fallback;

        public EarthHeight(string folder,bool highResolution,System.Threading.CancellationToken token=default)
        {
            if(highResolution && Directory.Exists(Path.Combine(folder,"heights")))
            {
                try
                {
                    cells=Decode(folder,token);
                    Width=16384;
                    Height=7736;
                    return;
                }
                catch(AggregateException error)
                {
                    Fallback=error.GetBaseException().Message;
                }
            }
            token.ThrowIfCancellationRequested();
            Width=4096;
            Height=1934;
            cells=EarthImages.Decode(Path.Combine(folder,"relief.png"),Width,Height,true);
        }

        static byte[] Decode(string folder,System.Threading.CancellationToken token)
        {
            const int cols=16, rows=8, w=1024, h=967, width=cols*w;
            var cells=new byte[width*rows*h];
            var options=new System.Threading.Tasks.ParallelOptions { MaxDegreeOfParallelism=4,CancellationToken=token };
            System.Threading.Tasks.Parallel.For(0,cols*rows,options,index=>
            {
                int i=index%cols,j=index/cols;
                string path=Path.Combine(folder,$"heights/{i}-{j}.png");
                var bytes=EarthImages.Decode(path,w,h,true);
                for(int y=0;y<h;y++)
                    Buffer.BlockCopy(bytes,y*w,cells,(j*h+y)*width+i*w,w);
            });
            return cells;
        }

        public Texture2D Upload() =>
            EarthImages.Upload(Width,Height,TextureFormat.R8,cells,true,true,true,FilterMode.Trilinear);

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

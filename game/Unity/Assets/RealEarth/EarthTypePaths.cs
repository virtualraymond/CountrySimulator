using System;
using System.Collections.Generic;
using static System.Math;
using Point=Ledger.RealEarth.EarthCamera.Point;

namespace Ledger.RealEarth
{
    // Derive stable type paths from the same water-cut index used by the
    // political layer. Never span a distant concession or an overseas island.
    internal static class EarthTypePaths
    {
        internal readonly struct Path
        {
            public readonly Point Center;
            public readonly double Angle,Span,Bend;
            public readonly string Name;
            public Path(string name,Point center,double angle,double span,double bend)
            {
                Name=name; Center=center; Angle=angle; Span=span; Bend=bend;
            }
        }

        static string Title(string id,string name)
        {
            // Opening map captions only. Match both keys so renamed countries
            // keep their own names. A region caption does not assert sovereignty.
            return (id,name) switch {
                ("aut","Austria")=>"Austrian Empire",
                ("bra","Brazil")=>"Empire of Brazil",
                ("srb","Republic of Serbia")=>"Serbia",
                ("vut","Vanuatu")=>"New Hebrides",
                ("png","Papua New Guinea")=>"New Guinea",
                ("vnm","Dai Nam")=>"Viet Nam",
                ("nam","Namibia")=>"Southwest Africa",
                ("ken","Kenya")=>"East Africa",
                _=>name
            };
        }

        public static List<Path> Build(ushort[] pixels,EarthGeography geography)
        {
            const int w=2048,h=967;
            var names=new List<string>{""};
            var ids=new Dictionary<string,int>();
            foreach(var pair in geography.NationNames)
            {
                ids.Add(pair.Key,names.Count);
                names.Add(Title(pair.Key,pair.Value));
            }
            var paths=new List<Path>();
            // Place state text near the interior, independent of a port or
            // capital on its boundary. Reject a centroid that falls on water.
            var sums=new (long x,long y,long count)[geography.Ids.Count+1];
            for(int y=1;y<h-1;y++)
            for(int x=1;x<w-1;x++)
            {
                int id=pixels[(y*4+2)*8192+x*4+2];
                if(id==0)continue;
                sums[id].x+=x; sums[id].y+=y; sums[id].count++;
            }
            for(int i=1;i<sums.Length;i++)
            {
                var (sx,sy,n)=sums[i];
                if(n<5)continue;
                int x=(int)(sx/n),y=(int)(sy/n);
                if(pixels[(y*4+2)*8192+x*4+2]==i)
                    geography.LabelCenters[i-1]=new Point((x+.5)*360/w-180,(y+.5)*170/h-85);
            }
            if(ids.Count==0)return paths;
            var owner=new int[geography.Ids.Count+1];
            for(int i=1;i<owner.Length;i++)ids.TryGetValue(geography.Owners[i-1],out owner[i]);
            var country=new int[w*h];
            for(int y=1;y<h-1;y++)
            for(int x=1;x<w-1;x++)
                country[y*w+x]=owner[pixels[(y*4+2)*8192+x*4+2]];

            var marks=new int[w*h];
            var queue=new int[w*h];
            var sizes=new double[names.Count];
            var seats=new Point?[names.Count];
            foreach(var seat in geography.Seats)
                if(ids.TryGetValue(seat.Key,out int ownerId))seats[ownerId]=seat.Value;
            var best=new int[names.Count][];
            int[] offsets={-1,1,-w,w};
            for(int root=0;root<country.Length;root++)
            {
                int id=country[root];
                if(id==0 || marks[root]!=0)continue;
                int n=1;
                queue[0]=root;
                marks[root]=1;
                for(int j=0;j<n;j++)
                foreach(int d in offsets)
                {
                    int k=queue[j]+d;
                    if(country[k]!=id || marks[k]!=0)continue;
                    marks[k]=1;
                    queue[n++]=k;
                }
                // A very large overseas possession must not relocate the
                // home caption. Allow capitals on small offshore islands.
                double weight=n;
                if(seats[id] is Point seat)
                {
                    double closest=double.MaxValue;
                    for(int j=0;j<n;j++)
                    {
                        double dx=EarthCamera.Wrap((queue[j]%w+.5)*360/w-180-seat.X);
                        double dy=(queue[j]/w+.5)*170/h-85-seat.Y;
                        closest=Min(closest,dx*dx+dy*dy);
                    }
                    weight=n/((1+closest/9)*(1+closest/9));
                }
                if(weight<=sizes[id])continue;
                best[id]=new int[n];
                Array.Copy(queue,best[id],n);
                sizes[id]=weight;
            }
            double[] insets={.89,.82,.74}, curves={-.045,.045,-.085,.085,0};
            for(int id=1;id<names.Count;id++)
            {
                var body=best[id];
                if(body==null || body.Length<5)continue;
                double mx=0,my=0;
                int tail=0;
                foreach(int i in body)
                {
                    mx+=i%w;my+=i/w;
                    marks[i]=0;
                    foreach(int d in offsets)
                        if(country[i+d]!=id){queue[tail++]=i;marks[i]=1;break;}
                }
                for(int j=0;j<tail;j++)
                foreach(int d in offsets)
                {
                    int k=queue[j]+d;
                    if(country[k]!=id||marks[k]!=0)continue;
                    marks[k]=marks[queue[j]]+1;
                    queue[tail++]=k;
                }
                mx/=body.Length;my/=body.Length;
                double xx=0,xy=0,yy=0,score=double.MinValue;
                int center=body[0];
                foreach(int i in body)
                {
                    double dx=i%w-mx,dy=i/w-my;
                    xx+=dx*dx;xy+=dx*dy;yy+=dy*dy;
                    double s=marks[i]-.29*Sqrt(dx*dx+dy*dy);
                    if(s>score){score=s;center=i;}
                }
                var principal=.5*Atan2(2*xy,xx-yy);
                var name=names[id];
                double bestScore=0;
                Path selected=default;
                int core=center;
                var starts=new List<int>{core};
                for(int k=0;k<body.Length;k+=Max(1,body.Length/32))
                    if(marks[body[k]]>=marks[core]*.43)starts.Add(body[k]);
                foreach(int candidate in starts)
                foreach(double angle in new[]{0,principal,principal+.24,principal-.24,.12,-.12,.35,-.35})
                foreach(double curve in curves)
                {
                    center=candidate;
                    double a=angle>PI/2?angle-PI:angle< -PI/2?angle+PI:angle;
                    double ca=Cos(a),sa=Sin(a);
                    int Reach(int sign)
                    {
                        for(int k=1;k<500;k++)
                        {
                            int x=(int)Round(center%w+sign*k*ca),y=(int)Round(center/w+sign*k*sa);
                            if(x<0||x>=w||y<0||y>=h||country[y*w+x]!=id)return k-1;
                        }
                        return 499;
                    }
                    int l=Reach(-1),r=Reach(1);
                    foreach(double inset in insets)
                    {
                        double span=(l+r)*inset;
                        if(span<2)continue;
                        double cx=center%w+.5+(r-l)*ca*.5,cy=center/w+.5+(r-l)*sa*.5;
                        double room=1000;
                        for(int k=0;k<=24;k++)
                        {
                            double t=k/24.0-.5,shift=curve*span*(1-4*t*t);
                            int x=(int)(cx+t*span*ca-shift*sa),y=(int)(cy+t*span*sa+shift*ca);
                            if(x<0||x>=w||y<0||y>=h||country[y*w+x]!=id){room=0;break;}
                            room=Min(room,marks[y*w+x]);
                        }
                        double usable=Min(span,room*name.Length*1.65);
                        double value=usable*(1-.33*Abs(sa)-Abs(Abs(curve)-.045))+.025*span
                            -.32*Sqrt((cx-mx)*(cx-mx)+(cy-my)*(cy-my));
                        if(usable<=0 || value<=bestScore)continue;
                        bestScore=value;
                        selected=new Path(name,new Point(cx*360/w-180,cy*170/h-85),a,usable*360/w,curve);
                    }
                }
                if(bestScore>0)
                {
                    if(seats[id] is Point capital &&
                       Abs(EarthCamera.Wrap(selected.Center.X-capital.X))>45+selected.Span &&
                       Abs(selected.Center.Y-capital.Y)>12)continue;
                    paths.Add(selected);
                }
            }
            paths.Sort((a,b)=>b.Span.CompareTo(a.Span));
            return paths;
        }
    }
}

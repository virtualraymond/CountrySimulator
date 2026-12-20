using System;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativeMovements
    {
        public static JArray Favourites(NativeWorld w,int n,int[] groups)
        {
            var result=new JArray();
            var p=w.State["politics"];
            for(int lg=0;lg<LawGroups.Length;lg++)
            {
                int[] rows=NativePolitics.Ordered(w,lg);
                double Score(int step)
                {
                    double score=0;
                    foreach(int g in groups) score+=At(w,p["clout"],n*8+g)*NativePolitics.Stance(w,n,g,rows[step]);
                    return score;
                }
                int best=Law(w,n,lg);
                double initial=Score(best),high=initial;
                for(int step=0;step<rows.Length;step++)
                {
                    double value=Score(step);
                    if(value>high+1e-12 && NativePolitics.LawOpen(w,n,lg,step))
                    {
                        high=value;
                        best=step;
                    }
                }
                result.Add(new JObject {["lg"]=lg,["fav"]=best,["gain"]=high-initial});
            }
            return result;
        }

        public static void PushLaws(NativeWorld w,JArray reasons,JObject scratch,int n,int k)
        {
            if(!(w.State["politics"] is JObject p)) return;
            var angry=Enumerable.Range(0,8).Where(g=>At(w,p["mood"],n*8+g)<0).ToArray();
            if(angry.Length==0) angry=new[]{Math.Max(0,(int)At(w,p["lead"],n))};
            var changes=Favourites(w,n,angry).Where(x=>(int)x["fav"]!=Law(w,n,(int)x["lg"]))
                .OrderByDescending(x=>(double)x["gain"]).ThenBy(x=>(int)x["lg"]).Take(k).ToArray();
            foreach(var x in changes) NativePolitics.Enact(w,reasons,scratch,n,(int)x["lg"],(int)x["fav"],"regime");
        }

        public static JObject MovementStep(NativeWorld w,int n,JObject mv)
        {
            JObject best=null;
            var stances=w.Data["movements"]["rows"][(int)mv["type"]]["stances"];
            for(int lg=0;lg<LawGroups.Length;lg++)
            {
                int[] rows=NativePolitics.Ordered(w,lg);
                int current=Law(w,n,lg);
                int Stance(int step)
                {
                    string id=(string)w.Data["laws"]["rows"][rows[step]]["id"];
                    return (int?)stances?[LawGroups[lg]]?[id.Substring(LawGroups[lg].Length+1)]??0;
                }
                for(int step=0;step<rows.Length;step++)
                {
                    int gain=Stance(step)-Stance(current);
                    if(gain>((int?)best?["gain"]??0) && NativePolitics.LawOpen(w,n,lg,step))
                        best=new JObject {["lg"]=lg,["step"]=step,["gain"]=gain};
                }
            }
            return best;
        }

        public static void EndRevolution(NativeWorld w,JArray reasons,int n,int[] rebels,string winner,int? movementId,int[] charter)
        {
            var p=w.State["politics"];
            var m=Ensure(w);
            int week=(int)w.State["week"],np=w.Data["professions"]["rows"].Count();
            var loyal=Enumerable.Range(0,8).Except(rebels).ToArray();
            int[] losers=Array.Empty<int>();
            if(winner=="rulers") losers=rebels;
            else if(charter!=null)
            {
                int row=NativePolitics.LawRow(w,charter[0],Law(w,n,charter[0]));
                losers=loyal.Where(g=>Relevant(w,n,g) && NativePolitics.Stance(w,n,g,row)>0).ToArray();
            }
            var winners=winner=="rebels"?rebels:loyal;
            var rad=w.Column<double>(p["rad"]);
            for(int s=0;s<(int)w.State["dims"]["nStates"];s++)
            {
                if(At(w,w.State["states"]["nation"],s)!=n) continue;
                for(int i=0;i<np;i++)
                {
                    double Share(int[] groups)
                    {
                        double v=0;
                        foreach(int k in groups) v+=At(w,p["lean"],(n*np+i)*8+k)/100;
                        return Math.Max(0,Math.Min(1,v));
                    }
                    int g=s*np+i;
                    double removed=rad[g]*Math.Min(1,.5+.25*Share(losers)+.5*Share(winners));
                    if(p["revAcc"]!=null) w.Column<double>(p["revAcc"])[s]+=removed*At(w,p["headsPrev"],g);
                    rad[g]-=removed;
                }
            }
            var because=new JArray(Line(winner,1));
            foreach(int g in losers)
            {
                ((JArray)p["orgMult"]).Add(new JObject {["nation"]=n,["group"]=g,["mult"]=-1,["until"]=week+1040,["code"]="civil_war_loser"});
                because.Add(new JObject {["factor"]="loser",["value"]=Groups[g]});
            }
            var mv=m["list"].FirstOrDefault(x=>(int)x["id"]==movementId);
            if(mv!=null)
            {
                mv.Remove();
                ((JArray)m["failed"]).Add(new JObject {["nation"]=n,["type"]=mv["type"],["until"]=week+(winner=="rulers"?1040:52)});
            }
            m["rev"][n]=null;
            w.Column<sbyte>(p["rev"])[n]=0;
            ReasonRev(w,reasons,n,"ended",losers.Length,because);
        }
    }
}

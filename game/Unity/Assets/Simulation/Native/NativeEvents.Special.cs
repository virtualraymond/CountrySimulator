using System;
using System.Collections.Generic;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativeEvents
    {
        static void SpecialCard(NativeWorld w,JObject card,ref JArray choices,JArray reasons,JObject scratch,string choice)
        {
            string id=Scalar.Text(card["event"]);
            var s=w.State; var p=s["politics"];
            int n=Scalar.Integer(card["nation"]),week=Scalar.Integer(s["week"]);
            var laws=w.Column<byte>(p["law"]);
            bool TryCampaign(int lg,int step)
            {
                if(p["campaign"][n] is JObject || NativePolitics.RetryWeek(w,n,lg,step)>week ||
                    NativePolitics.CampaignOpen(w,n,lg,step)!=null) return false;
                NativePolitics.NewCampaign(w,n,lg,step);
                return true;
            }
            void Memory(int group,int value,int weeks) => ((JArray)p["memory"]).Add(new JObject {
                ["nation"]=n,["group"]=group,["value"]=value,["until"]=week+weeks,["code"]=id });
            if(id=="L03")
            {
                if(choice=="B")
                {
                    var windows=w.Column<int>(p["window"]);
                    foreach(int group in new[]{5,4}) windows[n*21+group]=Math.Max(windows[n*21+group],week+52);
                    foreach(int group in new[]{5,4})
                    {
                        int target=laws[n*21+group]+1;
                        if(target<NativePolitics.Ordered(w,group).Length && TryCampaign(group,target)) break;
                    }
                }
                else
                {
                    p["strikes"]=new JArray(p["strikes"].Where(x=>Value(w,s["states"],"nation",Scalar.Integer(x["state"]))!=n));
                    int press=laws[n*21+10];
                    if(press>0) NativePolitics.Enact(w,reasons,scratch,n,10,press-1,"decree");
                    Memory(5,-5,104);
                }
                return;
            }
            if(id=="L07")
            {
                choices=new JArray("A","B");
                int row=Scalar.OptionalInteger(card["unit"]?["row"])??-1;
                if(row<0) return;
                int lg=Array.IndexOf(NativePolitics.LawKeys,Scalar.Text(w.Data["laws"]["rows"][row]["group"]));
                int step=Array.IndexOf(NativePolitics.Ordered(w,lg),row);
                if(lg!=0 && lg!=2 && lg!=3 && lg!=13 && NativePolitics.LawOpen(w,n,lg,step)) choices.Add("C");
                if(choice==null) return;
                int g=Scalar.Integer(card["unit"]["g"]);
                if(choice=="A") Memory(g,-2,52);
                else if(choice=="B")
                {
                    if(!TryCampaign(lg,step)) ((JArray)p["promises"]).Add(new JObject {
                        ["nation"]=n,["group"]=g,["lg"]=lg,["step"]=step,["made"]=week,["by"]=week+260 });
                    Memory(g,3,52);
                }
                else
                {
                    var gains=NativePolitics.StanceGains(w,n,lg,step);
                    NativePolitics.Enact(w,reasons,scratch,n,lg,step,"decree");
                    int loser=-1;
                    for(int i=0;i<8;i++) if(gains[i]<0 && (loser<0||gains[i]<gains[loser])) loser=i;
                    if(loser>=0) Memory(loser,-6,104);
                }
                return;
            }
            if(id=="L10")
            {
                int state=Scalar.Integer(card["unit"]),m=NativeDiplomacy.DefectTarget(w,state);
                bool moved=m>=0 && NativeDiplomacy.TransferState(w,reasons,scratch,state,m,"secession");
                if(!moved) NativeMovements.AddUnrest(w,state,-20);
                Alert(w,new JObject { ["kind"]="secession-vote",["nation"]=NationId(w,n),
                    ["state"]=w.Data["states"]["rows"][state]["id"],["to"]=moved?NationId(w,m):null });
                return;
            }
            bool human=Scalar.OptionalInteger(s["setup"]?["player"])==n;
            choices=human?new JArray("A","B","C"):Value(w,p,"ruling",n)==1?new JArray("B"):new JArray("A","B");
            if(choice!=null) Revolution(w,card,reasons,scratch,choice);
        }

        // Target -1 is the highest step. Estates and bimetallism explicitly target step one.
        static readonly (int group,int target)[][] Charter={
            new[]{(1,-1),(5,0),(4,0)},new[]{(7,1),(10,0),(13,0)},new[]{(10,0),(6,-1),(13,0)},
            new[]{(5,-1),(4,-1),(6,-1)},new[]{(2,1),(7,-1),(13,-1)},new[]{(10,-1),(13,-1),(9,-1)},
            new[]{(1,-1),(13,-1),(5,0)},new[]{(13,0),(10,0),(11,-1)}
        };
        static void Revolution(NativeWorld w,JObject card,JArray reasons,JObject scratch,string choice)
        {
            var s=w.State; var p=s["politics"];
            int n=Scalar.Integer(card["nation"]), week=Scalar.Integer(s["week"]);
            var names=NativePolitics.GroupKeys;
            var unit=card["unit"] as JObject;
            int[] rebels=unit?["rebels"]?.Values<int>().ToArray()??Array.Empty<int>();
            int? movement=Scalar.OptionalInteger(unit?["movement"]);
            var laws=w.Column<byte>(p["law"]);
            var clout=w.Column<double>(p["clout"]);
            int[] first=null;
            if(choice=="A")
            {
                var moved=new HashSet<int>();
                var mv=movement.HasValue?p["mov"]?["list"]?.OfType<JObject>().FirstOrDefault(x=>Scalar.Integer(x["id"])==movement):null;
                if(mv!=null && NativeMovements.MovementStep(w,n,mv) is JObject aim)
                {
                    first=new[]{Scalar.Integer(aim["lg"]),Scalar.Integer(aim["step"])};
                    NativePolitics.Enact(w,reasons,scratch,n,first[0],first[1],"charter",new JArray(Factor("movement",mv["typeId"])));
                    moved.Add(first[0]);
                }
                foreach(int g in rebels.OrderByDescending(g=>clout[n*8+g]).ThenBy(g=>g))
                    foreach(var (lg,target) in Charter[g])
                    {
                        if(moved.Count>=3) break;
                        if(moved.Contains(lg)) continue;
                        int steps=NativePolitics.Ordered(w,lg).Length;
                        int step=target<0?steps-1:target;
                        if(step<0 || step>=steps || step==laws[n*21+lg] || !NativePolitics.LawOpen(w,n,lg,step)) continue;
                        NativePolitics.Enact(w,reasons,scratch,n,lg,step,"charter",new JArray(Factor("rebel",names[g])));
                        moved.Add(lg);
                    }
                NativeProgress.Mark(w,reasons,n,"charter");
                Reason(w,reasons,n,"L11","charter",moved.Count);
            }
            else if(choice=="B")
            {
                if(s["banks"]?["conf"] is JObject conf)
                {
                    var confidence=w.Column<double>(conf);
                    double floor=Value(w,s["banks"],"panic",n)==1?0:20;
                    confidence[n]=Math.Max(Math.Min(floor,confidence[n]),confidence[n]-25);
                }
                NativeProgress.Mark(w,reasons,n,"crushed");
                ((JArray)p["mods"]).Add(new JObject { ["nation"]=n,["state"]=-1,["field"]="emigMult",["cls"]=-1,
                    ["mult"]=2,["until"]=week+104,["code"]="L11" });
                foreach(int g in rebels) ((JArray)p["memory"]).Add(new JObject { ["nation"]=n,["group"]=g,["value"]=-6,
                    ["until"]=week+520,["code"]="crushed" });
                Reason(w,reasons,n,"L11","crushed",-25,rebels.Select(g=>Factor("rebel",names[g])).ToArray());
            }
            else
            {
                foreach(var f in NativeMovements.Favourites(w,n,rebels))
                {
                    int lg=Scalar.Integer(f["lg"]),fav=Scalar.Integer(f["fav"]);
                    if(laws[n*21+lg]!=fav) NativePolitics.Enact(w,reasons,scratch,n,lg,fav,"regime");
                }
                int top=rebels[0];
                foreach(int g in rebels) if(clout[n*8+g]>clout[n*8+top]) top=g;
                NativePolitics.SetRuling(w,reasons,scratch,n,top,"regime_fall");
                w.Column<int>(p["retire"])[n*8+top]=week;
                if(scratch["politicsPin"] is JObject) NativePolitics.DrawLeaders(w,reasons,scratch,n,false);
                Alert(w,new JObject { ["kind"]="regime-fall",["nation"]=NationId(w,n),["ruling"]=names[top] });
                Reason(w,reasons,n,"L11","regime_fall",top,Factor("ruling",names[top]));
                NativeProgress.OnRegimeFall(w,reasons,scratch,n,0);
            }
            NativeMovements.EndRevolution(w,reasons,n,rebels,choice=="B"?"rulers":"rebels",movement,first);
        }
    }
}

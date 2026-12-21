using System;
using System.Collections.Generic;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativePolitics
    {
        public static bool LawOpen(NativeWorld w,int n,int lg,int step)
        {
            int row=LawRow(w,lg,step);
            if(row<0||!LawOpen(w,n,Scalar.Text(LawRows(w)[row]["id"])))return false;
            return AdditionalLawConditions(w,n,lg,step);
        }
        static bool AdditionalLawConditions(NativeWorld w,int n,int lg,int step)
        {
            if(lg==20 && step==3 && NativeWorld.IntegerAt(w.Column(w.State["nations"]["press"]), n)<2)return false;
            if(lg==9 && step==0 && w.State["diplo"] is JObject d && d["union"] is JObject union)
            {
                int leader=NativeWorld.IntegerAt(w.Column(union), n);
                if(leader>=0 && d["blocs"].Any(b=>Scalar.Integer(b["leader"])==leader && Scalar.OptionalInteger(b["principles"]?["advanced_research"])>0))return false;
            }
            return true;
        }
        static int Affiliation(NativeWorld w,int n,int g)
        {
            var p=w.State["politics"];int k=8*n+g;
            int Law(int i)=>w.Column<byte>(p["law"])[n*21+i];
            bool alt=w.Column<byte>(p["leader"])[k]==1;
            var scores=new double[12];
            switch(g)
            {
                case 0:scores[1]=5;scores[3]=alt||Law(1)!=0?8:3;break;
                case 1:scores[0]=10;break;
                case 2:scores[0]=5;scores[4]=Law(9)==1?10:3;break;
                case 3:scores[1]=3;scores[6]=Law(5)!=0||alt?10:0;break;
                case 4:scores[2]=10;break;
                case 5:scores[1]=10;scores[7]=alt&&Law(13)==1?12:0;break;
                case 6:scores[0]=5;scores[1]=alt?6:2;break;
                case 7:scores[0]=4;scores[5]=alt?3:6;break;
            }
            foreach(var m in (p["mov"] as JObject)?["list"] as JArray ?? new JArray())
            {
                if(Scalar.Integer(m["nation"])!=n || !m["influences"].Values<int>().Contains(g))continue;
                int a=Scalar.Text(m["typeId"]) switch {
                    "royalist_absolutist"=>0,"royalist_constitutional"=>0,"liberal"=>1,"land_reform"=>2,
                    "corporatist"=>4,"socialist"=>6,"radical"=>7,"communist"=>8,"fascist"=>9,"anarchist"=>10,"nihilist"=>10,_=>-1};
                if(a>=0)
                {
                    var support=m["igSupport"];
                    double influence=support is JArray list ? Scalar.Real(list[g]) : NativeWorld.NumberAt(w.Column(support),g);
                    scores[a]+=10*influence+10*Scalar.Real(m["activism"]);
                }
                if(Scalar.OptionalReal(m["revProgress"])>=1)scores[11]=10000;
            }
            string[] needs={null,"S-PT1",null,"T-31",null,null,"S-PT8","S-PT4","S-PT8","S-PT12","S-PT9",null};
            int best=-1;
            for(int i=0;i<12;i++)
                if(scores[i]>=(w.Column<sbyte>(p["party"])[k]==i?.5:1) && (needs[i]==null||HasTech(w,n,needs[i])) &&
                    (best<0||scores[i]>scores[best]))best=i;
            return best;
        }
        internal static int Coalition(NativeWorld w,int n,int g)
        {
            var party=w.Column<sbyte>(w.State["politics"]["party"]);int id=party[n*8+g],mask=1<<g;
            if(id>=0)for(int i=0;i<8;i++)if(party[n*8+i]==id)mask|=1<<i;
            return mask;
        }
        internal static void ClearElection(NativeWorld w,int n)
        {
            var p=w.State["politics"];
            foreach(string key in new[]{"votes","elected","momentum"})Array.Clear(w.Column(p[key]),8*n,8);
            for(int i=0;i<8;i++)w.Column<sbyte>(p["party"])[8*n+i]=-1;
            w.Column<int>(p["election"])[n]=w.Column<int>(p["freeReform"])[n]=-1;
            w.Column<byte>(p["campaigning"])[n]=0;
        }
        public static bool ElectionStep(NativeWorld w,JArray reasons,JObject scratch,int n,double[] ballots)
        {
            var p=w.State["politics"];int week=Scalar.Integer(w.State["week"]),start=n*8;
            if(w.Column<byte>(p["law"])[21*n+13]==0)
            {
                if(p["confidence"] is JObject)w.Column<double>(p["confidence"])[n]=1;
                ClearElection(w,n);return false;
            }
            var due=w.Column<int>(p["election"]);if(due[n]<0)due[n]=week+26;
            var party=w.Column<sbyte>(p["party"]);var rank=w.Column<byte>(p["rank"]);
            var support=w.Column<double>(p["supporters"]);var momentum=w.Column<double>(p["momentum"]);
            var cabinet=w.Column<byte>(p["cabinet"]);var running=w.Column<byte>(p["campaigning"]);
            for(int k=start;k<start+8;k++)
                if(rank[k]==0&&support[k]<.02&&(cabinet[n]&(1<<(k-start)))==0){party[k]=-1;momentum[k]=0;}
            if(running[n]==0 && week>=due[n]-26)
            {
                running[n]=1;
                var rolls=new Dictionary<int,double>();
                for(int g=0;g<8;g++)
                {
                    int k=start+g,id=Affiliation(w,n,g);
                    bool eligible=rank[k]!=0||(cabinet[n]&(1<<g))!=0||support[k]>=(party[k]==id?.02:.03);
                    party[k]=(sbyte)(eligible?id:-1);
                    if(party[k]<0){momentum[k]=0;continue;}
                    if(!rolls.ContainsKey(id))rolls[id]=.5+w.Random["politics"].Next();
                    momentum[k]=rolls[id];
                }
                for(int g=0;g<8;g++)if((cabinet[n]&(1<<g))!=0)cabinet[n]|=(byte)Coalition(w,n,g);
            }
            if(week<due[n])return false;
            double total=0,available=0;
            var elected=w.Column<double>(p["elected"]);var votes=w.Column<double>(p["votes"]);
            for(int k=start;k<start+8;k++)
            {
                if(party[k]>=0)available+=ballots[k];
                total+=elected[k]=ballots[k]*momentum[k];
            }
            for(int k=start;k<start+8;k++){votes[k]=total!=0?elected[k]/total:0;elected[k]=votes[k]*available;}
            running[n]=0;w.Column<int>(p["freeReform"])[n]=week+26;due[n]+=208;return true;
        }
        static int PoliticalRank(int old,double share)=>share>=.20||old==2&&share>=.18?2:share>=(old!=0?.04:.05)?1:0;
        internal static bool RelevantGroup(NativeWorld w,int n,int g)
        {
            var p=w.State["politics"];int k=n*8+g;
            return (w.Column<byte>(p["cabinet"])[n]&(1<<g))!=0 || w.Column<sbyte>(p["ruling"])[n]==g ||
                w.Column<sbyte>(p["party"])[k]>=0||PoliticalRank(w.Column<byte>(p["rank"])[k],w.Column<double>(p["clout"])[k])>0;
        }
        internal static int CabinetScore(NativeWorld w,int n,JToken nation,int mask,out double incoherence)
        {
            var p=w.State["politics"];nation["mask"]=mask;
            return GovernmentRefresh.Score(nation,null,Scalar.Integer(nation["head"]),p["taxPressure"] is JObject?w.Column<byte>(p["taxPressure"])[n]:2,
                w.Column<double>(p["reliefNow"])[n],w.Column<double>(p["impositionBonus"])[n],out incoherence);
        }
        public static void UpdateGovernment(NativeWorld w,JArray reasons,JObject scratch,int n,bool elected)
        {
            var p=w.State["politics"];var rank=w.Column<byte>(p["rank"]);var clout=w.Column<double>(p["clout"]);
            int Strongest(int mask)
            {
                int best=-1;
                for(int i=0;i<8;i++)if((mask&(1<<i))!=0&&(best<0||clout[8*n+i]>clout[8*n+best]))best=i;
                return best;
            }
            for(int k=n*8;k<n*8+8;k++)rank[k]=(byte)PoliticalRank(rank[k],clout[k]);
            var cabinet=w.Column<byte>(p["cabinet"]);var ruling=w.Column<sbyte>(p["ruling"]);
            if(cabinet[n]==0)
            {
                if(ruling[n]<0)ruling[n]=(sbyte)Strongest(255);
                cabinet[n]=(byte)Coalition(w,n,ruling[n]);
            }
            if(!(p["rulers"] is JArray))InitHead(w);
            int kind=w.Column<byte>(p["governance"])[n];var head=w.Column<sbyte>(p["headGroup"]);
            if(!(p["rulers"][n] is JObject))Appoint(w,n,head[n]<0?ruling[n]:head[n]);
            if(elected && kind==2)
            {
                int winner=-1;double high=0;
                for(int g=0;g<8;g++)
                {
                    int bloc=Coalition(w,n,g);double sum=0;
                    for(int j=0;j<8;j++)if((bloc&(1<<j))!=0)sum+=w.Column<double>(p["votes"])[8*n+j];
                    if(sum>high){winner=Strongest(bloc);high=sum;}
                }
                if(winner>=0)
                {
                    int lt=w.Column<byte>(p["leader"])[8*n+winner];
                    if(head[n]!=winner||lt>1||Scalar.Text(p["rulers"][n]["ideology"])!=LeaderNames[2*winner+lt])Appoint(w,n,winner);
                }
            }
            if(kind==3 && head[n]!=Strongest(cabinet[n]))Appoint(w,n,Strongest(cabinet[n]));
            RefreshGovernment(w,true,n);
            int week=Scalar.Integer(w.State["week"]);
            if(Scalar.OptionalInteger(w.State["setup"]?["player"])!=n && (elected || (w.Column<byte>(p["legitimacy"])[n]<50 &&
                week-w.Column<int>(p["rulingSince"])[n]>=130 && (!(p["nextReview"] is JObject)||week>=w.Column<int>(p["nextReview"])[n]))))
            {
                if(!(p["nextReview"] is JObject))p["nextReview"]=w.AddColumn(new int[cabinet.Length]);
                w.Column<int>(p["nextReview"])[n]=week+130;
                ChooseGovernment(w,reasons,n);
            }
        }
        static void ChooseGovernment(NativeWorld w,JArray reasons,int n)
        {
            var p=w.State["politics"];int current=w.Column<byte>(p["cabinet"])[n];
            int rebels=w.Column<byte>(p["insurrection"])[n];
            var nation=GovernmentInputs(w,false,n)["nations"][0];
            var options=new List<(int mask,int points,double cost)>();
            // The trial mask changes only the score packet. Party membership,
            // relevance and support remain fixed until Reform.
            var requiredBlocs=new int[8];
            for(int g=0;g<8;g++)requiredBlocs[g]=RelevantGroup(w,n,g)?Coalition(w,n,g):256;
            double[] supporters=null;
            for(int mask=1;mask<256;mask++)
            {
                if((mask&~current&rebels)!=0)continue;
                double removed=0;bool valid=true;
                for(int g=0;g<8 && valid;g++)
                {
                    int bit=1<<g;
                    if((mask&bit)!=0)valid=(requiredBlocs[g]&~mask)==0;
                    else if((current&bit)!=0)removed+=(supporters??=w.Column<double>(p["supporters"]))[n*8+g];
                }
                if(valid)options.Add((mask,CabinetScore(w,n,nation,mask,out _),
                    Scalar.Integer(w.State["week"])<w.Column<int>(p["freeReform"])[n]?0:removed*.25));
            }
            var c=p["campaign"][n] as JObject;
            int lg=c?["lg"]?.Type==JTokenType.Integer?Scalar.Integer(c["lg"]):-1;
            int row=lg<0?-1:LawRow(w,lg,Scalar.Integer(c["target"]));
            int best=current;double high=-1;
            var positions=row>=0?new PositionsForNation(w,n):default;
            int source=row>=0?LawRow(w,lg,w.Column<byte>(p["law"])[n*21+lg]):-1;
            foreach(var x in options.OrderByDescending(x=>x.points).ThenBy(x=>x.cost).ThenBy(x=>x.mask).Take(5)
                .Concat(options.Where(x=>x.mask==current)))
            {
                double pro=0,anti=0;
                if(row>=0)for(int g=0;g<8;g++)if((x.mask&(1<<g))!=0)
                {
                    int change=positions.At(g,row)-positions.At(g,source);
                    if(change>0)pro+=w.Column<double>(p["clout"])[n*8+g];
                    if(change<0)anti+=w.Column<double>(p["clout"])[n*8+g];
                }
                double score=x.points*(x.points<25?.1:x.points>=50?1.5:1)*(x.mask==current?1.25:1)*(1+pro)/(1+10*anti)*(1-x.cost);
                if(score>high||score==high&&x.mask==current){best=x.mask;high=score;}
            }
            if(best!=current)Reform(w,reasons,n,best);
        }
        internal static void Reform(NativeWorld w,JArray reasons,int n,int mask)
        {
            var p=w.State["politics"];int old=w.Column<byte>(p["cabinet"])[n],leader=-1,week=Scalar.Integer(w.State["week"]);
            double exposure=0;var clout=w.Column<double>(p["clout"]);
            bool charge=week>=w.Column<int>(p["freeReform"])[n]&&(old&~mask)!=0;
            for(int g=0;g<8;g++)
            {
                if((mask&(1<<g))!=0){if(leader<0||clout[n*8+g]>clout[n*8+leader])leader=g;}
                else if(charge&&(old&(1<<g))!=0)exposure+=w.Column<double>(p["supporters"])[n*8+g]*.25;
            }
            if(charge)
            {
                var lean=w.Column<double>(p["lean"]);int np=lean.Length/clout.Length;
                var shares=p["memberShares"] is JObject?w.Column<double>(p["memberShares"]):null;
                var owners=w.Column(w.State["states"]["nation"]);
                for(int s=0;s<owners.Length;s++)if(NativeWorld.IntegerAt(owners, s)==n)
                {
                    var removed=new double[np];
                    for(int i=0;i<np;i++)for(int g=0;g<8;g++)if((old&~mask&(1<<g))!=0)
                        removed[i]+=shares?[(s*np+i)*8+g]??lean[(n*np+i)*8+g]/100;
                    NativeMovements.AddUnrest(w,s,25,removed);
                }
            }
            if(w.Column<byte>(p["governance"])[n]==3 && w.Column<sbyte>(p["headGroup"])[n]!=leader)Appoint(w,n,leader);
            w.Column<int>(p["freeReform"])[n]=-1;w.Column<byte>(p["cabinet"])[n]=(byte)mask;
            w.Column<sbyte>(p["ruling"])[n]=(sbyte)leader;w.Column<int>(p["rulingSince"])[n]=week;
            int score=CabinetScore(w,n,GovernmentInputs(w,false,n)["nations"][0],mask,out double clash);
            w.Column<byte>(p["legitimacy"])[n]=(byte)score;
            reasons.Add(new JObject { ["week"]=week, ["kind"]="politics", ["actor"]=new JObject { ["type"]="nation",
                ["id"]=Scalar.Text(w.Data["nations"]["rows"][n]["id"]) }, ["act"]="reform_government",
                ["target"]=new JObject { ["type"]="group", ["id"]=GroupKeys[leader] }, ["amount"]=mask,
                ["because"]=new JArray { new JObject { ["factor"]="legitimacy", ["value"]=(double)score },
                new JObject { ["factor"]="population_exposed", ["value"]=exposure }, new JObject { ["factor"]="incoherence",
                ["value"]=clash } } });
        }
    }
}

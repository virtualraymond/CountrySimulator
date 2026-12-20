# ExplanationViewsPoliticsDiplomacy.cs (act)

- C# file: `Unity/Assets/Simulation/Native/ExplanationViewsPoliticsDiplomacy.cs`
- JavaScript reference: `worker/explain/politics.js`
- Model: claude-opus-5-5 (high effort); 16469 tokens in, 13037 out, about $0.33
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

The biggest costs here are repeated JSON lookups inside the inner loops of `Trade` and the population loop. Each `Get(w["…"]…)` call there also re-resolved its parent token. All expected speedups below are estimates and unmeasured.

## 1. Changes

1. **Population loop in `PolPull`** (hot-path restructuring / data access). `w["states"]`, `w["households"]` and the `PolS` property were looked up again on every pass over the states. They are now read once before the loop. Expected about 1.5–3× on that loop, which is the main cost of `PolPull` (unmeasured).
2. **`Trade` loop in `PolDiplo`** (hot-path restructuring / data access). The expression `w["trade"]?["book"]` was looked up twice per inner step, so 4·N·K times per entry. It is now read once and passed to `Trade`. The addition order inside the loop is unchanged. Expected about 1.3–2× on the trade part, which is the main cost of `PolDiplo` (unmeasured).
3. **LINQ removed** (allocations). The `Any`/`Contains` calls on embargo overrides, bonds, wars, commissions, blocs and bloc members are now plain early-exit loops. This removes the lambda closures, LINQ enumerators and the dummy `new JArray()` objects. The original's `ArgumentNullException` on a null source is kept. Expected 5–15% per entry, plus less GC pressure (unmeasured).
4. **`Pair`** (hot-path micro). Each token is cast to `int` once instead of up to twice. Both casts still always happen, x first then y, so any cast exception is the same as before. Expected under 5% (unmeasured).
5. **Small hoists in `PolPull`** (hoisting invariant work). `Excluded(b)` is cached the first time it is evaluated, instead of being recomputed up to N+2 times. `PolC["BLOC"]["COHESION_LEVELS"]` is looked up once, at the same point it was first used before. `Last(...)` is kept as it was, so the matching and exception behaviour of the original stays. Expected under 5% (unmeasured).

## 2. Risks

None.
- Every JSON read, cast and floating-point operation happens in the same order with the same values.
- Lookups that were moved earlier are either pure reads that follow a read which would already have thrown, or are done lazily at their original position.
- Null-source cases still throw `ArgumentNullException("source")`, as LINQ did.

Bigger gains would need changes in other files. One example is a typed `double[]` view of `trade.book.year` cached per tick. That depends on the semantics of `Get`, which lives elsewhere, so it is not done here.

## 3. Optimised file

```csharp
using System;
using System.Globalization;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public sealed partial class ExplanationViews
    {
        static JToken PolSrc(JToken t)=>t??throw new ArgumentNullException("source");
        JObject PolDiplo(string id,string kind,int a,int b)
        {
            var d=w["diplo"];int N=PolN,i=a*N+b,week=(int)w["week"];
            double D(string key,int index)=>Get(d,key,index);
            string na=PolNation(a),nb=PolNation(b),left=PolName("nations",a),right=PolName("nations",b);
            if(kind=="pull")return PolPull(id,a,b,left,right,"relations:"+na+":"+nb);
            if(a==b)throw new ArgumentException("explain relations: the same nation twice");
            var rules=PolC["DIPLO"];int K=(int)w["dims"]["nGoods"];
            double Trade(JToken book,int from,int to)
            {
                double total=0,pair=0;
                for(int m=0;m<N;m++)if(m!=from)
                {
                    double x=0;
                    int fm=(from*N+m)*K,mf=(m*N+from)*K;
                    for(int g=0;g<K;g++)x+=Get(book,"year",fm+g)+Get(book,"year",mf+g);
                    total+=x;if(m==to)pair=x;
                }
                return total>0?pair/total:0;
            }
            bool Pair(JToken x,JToken y){int xi=(int)x,yi=(int)y;return (xi==a&&yi==b)||(yi==a&&xi==b);}
            bool Holds(int holder,int issuer)
            {
                if(w["credit"]?["bonds"] is JArray bonds)
                    foreach(var x in bonds)
                        if((int)x["issuer"]==issuer&&(string)x["holderType"]=="bank"&&(int)x["holder"]==holder&&(double)x["face"]>0)return true;
                return false;
            }
            bool embargo=false;
            if(w["trade"]?["overrides"] is JArray overrides)
                foreach(var o in overrides)
                    if((string)o["kind"]=="embargo"&&(int)o["until"]>week&&
                        (((string)o["nation"]==na&&(string)o["target"]==nb)||((string)o["nation"]==nb&&(string)o["target"]==na))){embargo=true;break;}
            var tradeBook=w["trade"]?["book"];
            double trade=Math.Min((double)rules["TRADE_CAP"],(double)rules["TRADE_MULT"]*(Trade(tradeBook,a,b)+Trade(tradeBook,b,a))/2);
            double agree=(double?)At(rules["AGREE"],(int)D("agree",i))??0;
            double ally=Math.Max(D("ally",i),D("ally",b*N+a));
            double alliance=ally==2?(double)rules["ALLIANCE"]:ally==1?(double)rules["GUARANTEE"]:0;
            bool atWar=false;
            foreach(var x in PolSrc(d["wars"]))if(Pair(x["a"],x["b"])){atWar=true;break;}
            double war=atWar?(double)rules["WAR"]:0;
            double barred=embargo?(double)rules["EMBARGO"]:0;
            double good=NativeDiplomacy.GoodwillOf(world,a,b);
            int hegemon=(int)d["hegemon"];
            double wary=hegemon>=0&&a!=hegemon&&b!=hegemon?(double)rules["HEGEMON"]:0;
            bool commissioned=false;
            foreach(var x in PolSrc(d["commissions"]))if((int)x["until"]>week&&Pair(x["debtor"],x["creditor"])){commissioned=true;break;}
            double commission=commissioned?(double)rules["COMMISSION"]:0;
            double target=trade+agree+alliance;
            if(NativeDiplomacy.Borders(world)[i]!=0)target+=(double)rules["BORDER"];
            target+=war;target+=barred;target+=wary;target+=good;
            if((Get(w["banks"],"controls",a)!=0&&Holds(b,a))||(Get(w["banks"],"controls",b)!=0&&Holds(a,b)))target+=(double)rules["CONTROLS"];
            target+=commission;
            double mem=0;
            foreach(var x in d["memory"])if(Pair(x["a"],x["b"]))
            {
                double age=week-(double)x["start"],fade=(double)x["fade"];
                if(age<fade){double v=(double)x["value"]*(1-age/fade);mem+=v;target+=v;}
            }
            target=Math.Max(-100,Math.Min(100,target));
            var lines=new JArray();double raw=0;
            void Part(string key,string label,string icon,double x)
            {
                raw+=x;if(x!=0)lines.Add(Line(key,label,icon,x));
            }
            Part("trade","Trade between them (12 months)","trade",trade);
            Part("agree","Agreement","scroll",agree);Part("ally","Guarantee or alliance","shield",alliance);
            Part("war","Tariff war","barred-gate",war);Part("embargo","Embargo","barred-gate",barred);
            Part("goodwill","Improve relations (embassies, kept)","diplomacy",good);
            Part("hegemon","Both wary of the leading power","crown",wary);Part("commission","Debt commission","scroll",commission);
            Part("memory","Remembered (defaults, forgiveness, war rounds)","scroll",mem);
            lines.Add(Line("border","Shared border, capital controls and the ±100 limit","state",target-raw));
            double rel=D("rel",i);
            lines=Ledger(rel,lines,PolResidual("gap","Gap still closing (1% a week, at month ends)","timer"));
            lines.Add(PolInfo("target","Where relations are heading (target now)","diplomacy",target));
            lines.Add(PolInfo("target_month","Target set at the last month end","calendar",D("relTarget",i)));
            var entry=PolEntry(id,"Relations: "+left+" and "+right,"diplomacy","qty",rel,true,lines,
                "Targets are recomputed at month ends.","pull:"+nb+":"+na,"pull:"+na+":"+nb);
            entry["extraInfo"]=2;return entry;
        }
        JObject PolPull(string id,int a,int b,string left,string right,string link)
        {
            var d=w["diplo"];var blocs=(JArray)d["blocs"];
            var lines=new JArray();string title="Leverage of "+left+" over "+right;
            if(blocs==null)throw new ArgumentNullException("source");
            bool leads=false;
            foreach(var x in blocs)if((int)x["leader"]==a){leads=true;break;}
            if(!leads)
            {
                lines.Add(PolInfo("none",left+" leads no Power Bloc","crown",null,"word"));
                return PolEntry(id,title,"diplomacy","qty",0,false,lines,"Leverage belongs to the bloc a Trade League leader runs.",link);
            }
            int N=PolN;double sum=0,gen=0,population=0;
            bool Excluded(int n)=>(bool?)Row("nations",n)["playable"]==false||PolNation(n)=="unclaimed";
            int exB=-1;
            bool ExcludedB(){if(exB<0)exB=Excluded(b)?1:0;return exB==1;}
            var dependency=NativeBlocs.Dependency(world);var borders=NativeDiplomacy.Borders(world);
            JToken levels=null;
            foreach(JObject bloc in blocs)
            {
                int leader=(int)bloc["leader"],j=b*N+leader;
                if(leader==b||ExcludedB()||Excluded(leader))continue;
                double cohesion=(double)bloc["cohesion"],depValue=dependency[j];
                bool isMember=false;
                foreach(int m in bloc["members"].Values<int>())if(m==b){isMember=true;break;}
                double member=isMember?300:0,dep=200*depValue*(1+NativeBlocs.DepMult(bloc));
                double border=borders[j]!=0?150:0,agreement=Get(d,"agree",j)>=1?300:0;
                if(levels==null)levels=PolC["BLOC"]["COHESION_LEVELS"];
                double mult=1+(double)levels.Last(x=>(double)x[0]<=cohesion)[1];
                double total=(100+member+dep+border+agreement)*mult;sum+=total;
                if(leader!=a)continue;
                gen=total;
                lines.Add(PolInfo("base","Every bloc over every nation","diplomacy",100));
                lines.Add(PolInfo("member",right+" is a member","flag",member));
                lines.Add(PolInfo("dep","Dependence on "+left+" ("+PolNum(JsRound(depValue*10)/10)+" of 5: share of its buildings the leader's owners hold + share of its imports bought from it) x 200","trade",dep));
                lines.Add(PolInfo("border","Borders the leader","map",border));
                lines.Add(PolInfo("agreement","Has a trade agreement with the leader","scroll",agreement));
                lines.Add(PolInfo("mult","Cohesion level multiplier (cohesion "+JsRound(cohesion)+")","scales",mult));
                lines.Add(PolInfo("gen","Generation","trend",total));
            }
            var states=w["states"];var households=w["households"];int S=PolS;
            for(int s=0;s<S;s++)if(Get(states,"nation",s)==b)population+=Get(households,"pop",s);
            double res=ExcludedB()?0:(25+25*Math.Min(100,population*1000/1e6))*Math.Max(0,1+NativeBlocs.ResistanceLaws(world,b));
            double top=ExcludedB()?0:1000*res/(res+sum);
            foreach(var bloc in blocs)if((int)bloc["leader"]!=a)top=Math.Max(top,Get(d,"leverage",(int)bloc["leader"]*N+b));
            double v=Get(d,"leverage",a*N+b);
            lines.Add(PolInfo("res",right+"'s own resistance (25 + 25 a million people)","people",res));
            lines.Add(PolInfo("target","Leverage it drifts toward (of 1,000)","trend",gen>0?1000*gen/(res+sum):0));
            lines.Add(PolInfo("adv","Advantage over the strongest of its own share and other blocs (an invite needs 200)","scales",v-top));
            return PolEntry(id,title,"diplomacy","qty",v,false,lines,
                "Leverage drifts 2% of the gap a week toward 1,000 x generation / (own resistance + every bloc's generation); set at month ends.",link);
        }
    }
}
```
#if !UNITY_5_3_OR_NEWER
using System;
using System.Collections.Generic;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public sealed partial class ExplanationViews
    {
        public PopulationViews WhyPopulation { get; set; }
        JArray WhyFamine() => PopulationTriage.Read(world,me,WhyPopulation?.Purchases);
        public JObject Problems()
        {
            var groups=new JArray();
            var result=new JObject {["week"]=w["week"],["groups"]=groups};
            if(me<0)return result;
            var items=new List<(double size,Func<JObject> make)>();
            void Finish(string id)
            {
                if(items.Count>0)groups.Add(new JObject {["id"]=id,["more"]=Math.Max(0,items.Count-6),
                    ["rows"]=new JArray(items.OrderByDescending(x=>x.size).Take(6).Select(x=>x.make()))});
                items.Clear();
            }
            JObject Problem(string key,string icon,string title,string text,double size,string unit,string label,string reference,
                string screen,string field,string target,JArray acts=null)
            {
                var trail=(JObject)WhyRaw(reference)["trail"];
                return new JObject {["key"]=key,["icon"]=icon,["title"]=title,["text"]=text,["size"]=size,["unit"]=unit,
                    ["sizeLabel"]=label,["ref"]=reference,["trail"]=trail,["acts"]=acts??trail["acts"],
                    ["open"]=new JObject {["screen"]=screen,["args"]=new JObject{[field]=target}}};
            }
            var hungry=new HashSet<int>();
            foreach(JObject x in WhyFamine())
            {
                string id=(string)x["state"], good=(string)x["good"];
                hungry.Add(Idx("states",id));
                double amount=(double)x["hungry"];
                items.Add((amount,()=>Problem("fed:"+id,"basket",x["name"]+": hungry",(string)x["text"],amount,"heads","hungry",
                    string.IsNullOrEmpty(good)?"explain:fed:"+id:$"explain:price:{id}:{good}","population","tab","famine",
                    new JArray(new[]{x["best"]}.Concat((x["also"] as JArray??new JArray()).Take(2)).OfType<JObject>()))));
            }
            Finish("hunger");
            int ng=(int)w["dims"]["nGoods"], staple=WhyIndex("goods","grain");
            var needs=t["labourParams"]?["needs"];
            if((int?)needs?["staple"]>=0)
            {
                var first=needs["list"][(int)needs["staple"]]["items"].First;
                if((string)first?["kind"]=="good")staple=(int)first["idx"];
            }
            var m=w["markets"];
            var shelves=new List<(int g,int s,double size)>();
            if(m?["band"]!=null)for(int s=0;s<(int)w["dims"]["nStates"];s++)
            {
                if(Get(w["states"],"nation",s)!=me)continue;
                for(int g=0;g<ng;g++)
                {
                    int i=s*ng+g;
                    if(Get(m,"band",i)<=0 || g==staple && hungry.Contains(s))continue;
                    double demand=Get(m,"demand",i);
                    if(demand<=0)continue;
                    double amount=demand*(1-Get(m,"fill",i))*Get(m,"price",i);
                    if(amount>0)shelves.Add((g,s,amount));
                }
            }
            foreach(var group in shelves.GroupBy(x=>x.g))
            {
                var g=Row("goods",group.Key);string id=(string)g["id"], name=(string)g["name"]??id;
                var worst=Row("states",group.OrderByDescending(x=>x.size).First().s);
                string place=group.Count()==1?(string)worst["name"]??(string)worst["id"]:group.Count()+" states";
                double amount=group.Sum(x=>x.size);
                items.Add((amount,()=>Problem("shelves:"+id,"g-"+id,name+" short in "+place,null,amount,"money",
                    "of orders unfilled a week","explain:price:"+worst["id"]+":"+id,"market","good",id)));
            }
            Finish("shelves");
            double Profit(JObject b)=>WeeklyAccount.Optional(b["acct"],WeeklyAccount.Field.Profit)??0;
            foreach(var group in w["buildings"].OfType<JObject>().Where(b=>NativeLabour.IsActive(b) &&
                Get(w["states"],"nation",(int)b["state"])==me).GroupBy(b=>(string)b["type"]))
            {
                var losers=group.Where(b=>Profit(b)<0).ToArray();
                if(losers.Length==0)continue;
                var worst=losers.OrderBy(Profit).First();string id=(string)worst["id"];
                double amount=losers.Sum(b=>-Profit(b));
                string name=WhyName("buildings",group.Key);
                items.Add((amount,()=>Problem("loss:"+group.Key,"b-"+group.Key,$"{name}: {losers.Length} of {group.Count()} lose money",
                    "Largest loss: "+name+" in "+WhyState((int)worst["state"]),amount,"money","lost a week",
                    "explain:bprofit:"+id,"building","building",id)));
            }
            Finish("losses");
            return result;
        }
    }
}
#endif

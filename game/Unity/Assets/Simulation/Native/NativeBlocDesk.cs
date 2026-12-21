using System;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static class NativeBloc
    {
        public static int BlocCost(NativeWorld w,int n) => w.State["diplo"]?["blocs"] is JArray && w.State["politics"] is JObject ? 1+Scalar.Integer(w.State["dims"]["nNations"]):0;
        public static int Bloc(NativeWorld w,JArray reasons,JObject scratch,int n) => NativeBlocs.Decide(w,reasons,n);
    }

    public static partial class NativeBlocs
    {
        static double Weight(NativeWorld w,int n,JObject levels,string group)
        {
            var a=Weights[group];
            double value=Scalar.Real(a["base"]);
            if(a["gov"] is JArray gov && gov.Values<int>().Contains(At(w,w.State["politics"]["ruling"],n))) value+=Scalar.Real(a["govAdd"]);
            if(Scalar.OptionalInteger(a["tariffStep"])==Law(w,n,1)||(Scalar.OptionalFlag(a["planned"])==true&&Law(w,n,0)==3)) value+=Scalar.Real(a["lawAdd"]);
            if(a["halfWith"]!=null&&Scalar.OptionalInteger(levels[Scalar.Text(a["halfWith"])])>0) value*=.5;
            if(Scalar.OptionalInteger(a["halfIfImmigrationStep"])==Law(w,n,8)) value*=.5;
            return value;
        }
        static JObject Pick(NativeWorld w,int n,JObject b,GameTables tables)
        {
            var levels=b["principles"] as JObject??new JObject();
            JObject swap=null,pick=null;
            var held=levels.Properties().Where(p=>Scalar.Integer(p.Value)>0).ToArray();
            if(held.Length>=4&&Scalar.Integer(b["mandates"])>0)
            foreach(var p in held.Where(p=>Scalar.Integer(p.Value)==1))
            {
                double value=Weight(w,n,levels,p.Name);
                foreach(string g in Effects.Properties().Select(x=>x.Name))
                {
                    var args=new JObject{["group"]=p.Name,["into"]=g};
                    if(Check(w,"changePrinciple",n,-1,args,tables)!=null) continue;
                    double weight=Weight(w,n,levels,g);
                    if(weight>2*value&&(swap==null||weight-value>Scalar.Real(swap["weight"])-Scalar.Real(swap["held"])))
                        swap=new JObject{["group"]=p.Name,["into"]=g,["weight"]=weight,["held"]=value};
                }
            }
            if(swap==null)
            foreach(string g in Effects.Properties().Select(x=>x.Name))
            {
                if(Check(w,"adoptPrinciple",n,-1,new JObject{["group"]=g},tables)!=null) continue;
                double weight=Scalar.OptionalInteger(levels[g])>0?1000:Weight(w,n,levels,g);
                if(pick==null||weight>Scalar.Real(pick["weight"])) pick=new JObject{["group"]=g,["weight"]=weight};
            }
            return new JObject{["mode"]="principle",["swap"]=swap,["canSwap"]=true,["pick"]=pick};
        }
        internal static int Decide(NativeWorld w,JArray reasons,int n)
        {
            if(NativeBloc.BlocCost(w,n)==0||!Organized(w,n)) return 0;
            var tables=NativeData.Tables(w.Data);
            var mine=Member(w,n);
            int count=Size(w);
            int Apply(JObject packet)
            {
                var result=BlocDesk.Run(packet);
                foreach(var order in result["orders"])
                {
                    string command=Scalar.Text(order["command"]);
                    var args=order["args"];
                    w.Inbox.Add(new JObject{["kind"]=command,["nation"]=Id(w,n),["args"]=args,["src"]="ai"});
                    var because=(JArray)order["because"];
                    if(command=="adoptPrinciple") because.Add(Factor("mandates",Scalar.Real(mine["mandates"])));
                    string target=command=="leaveBloc"?Id(w,Scalar.Integer(mine["leader"])):Scalar.Text((args["target"]??args["leader"]));
                    var record=new JObject{["week"]=Week(w),["kind"]="ai",["actor"]=Actor(w,n),["desk"]="cabinet",["act"]=order["act"],
                        ["target"]=target==null?null:new JObject{["type"]="nation",["id"]=target},["amount"]=order["amount"],
                        ["because"]=new JArray(because.OrderByDescending(f=>Math.Abs(Scalar.Real(f["value"]))).Take(3)),["passed"]=null,["vis"]="public"};
                    reasons.Add(record);
                    var recent=(JArray)w.State["ai"]["recent"][n];
                    recent.Add(record);
                    while(recent.Count>20) recent.RemoveAt(0);
                }
                return Scalar.Integer(result["units"]);
            }
            var batch=new Decision();
            if(mine!=null&&Scalar.Integer(mine["leader"])!=n)
            {
                var packet=Invite(w,Scalar.Integer(mine["leader"]),n,batch);
                packet["mode"]="member";
                packet["leave"]=Check(w,"leaveBloc",n,-1,new JObject(),tables,batch)==null;
                return Apply(packet);
            }
            if(mine==null&&Check(w,"formBloc",n,-1,new JObject(),tables,batch)==null)
                return Apply(new JObject{["mode"]="form",["cooldown"]=104});
            bool Human(int i)=>Scalar.OptionalInteger(w.State["setup"]?["player"])==i;
            bool ActiveNation(int i)=>At(w,w.State["ai"]["isAI"],i)!=0||Human(i);
            if(mine!=null)
            {
                if(Scalar.OptionalInteger(mine["free"])>0||Scalar.OptionalInteger(mine["mandates"])>0) Apply(Pick(w,n,mine,tables));
                var invites=new JArray();
                var laws=new JArray();
                for(int t=0;t<count;t++)
                {
                    if(!ActiveNation(t)||Check(w,"inviteToBloc",n,t,new JObject{["target"]=Id(w,t)},tables,batch)!=null) continue;
                    var row=Invite(w,n,t,batch);
                    row["t"]=t;
                    row["id"]=Id(w,t);
                    invites.Add(row);
                }
                foreach(int t in mine["members"])
                    if(t!=n&&Law(w,t,9)==0&&NativeImposition.Check(w,n,t)==null)
                        laws.Add(new JObject{["id"]=Id(w,t),["chance"]=NativeImposition.Chance(w,t,9,Law(w,n,9))});
                return Apply(new JObject{["mode"]="leader",["count"]=count,["invites"]=invites,["laws"]=laws,["accept"]=10,["threshold"]=.2});
            }
            var leaders=new JArray();
            for(int t=0;t<count;t++)
                if(t!=n&&ActiveNation(t)&&Led(w,t)!=null&&Check(w,"askToJoin",n,t,new JObject{["leader"]=Id(w,t)},tables,batch)==null)
                    leaders.Add(new JObject{["id"]=Id(w,t),["ask"]=Ask(w,t,n,batch:batch),["invite"]=Invite(w,t,n,batch)["score"],["human"]=Human(t)});
            return Apply(new JObject{["mode"]="outside",["count"]=count,["leaders"]=leaders,["accept"]=10});
        }
    }
}

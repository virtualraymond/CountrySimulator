using System;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    // Migrate the encoded save before filling missing fields. Layout markers
    // distinguish an old group index from a current law with the same number.
    public static class LawMigration
    {
        static Array Read(JToken token) =>
            token is JObject data && data["$ta"]!=null ? SaveArrays.Decode(data) : null;

        static void Store(JObject parent,string key,Array values)
        {
            string type=(string)parent[key]["$ta"];
            parent[key]=SaveArrays.Encode(type,values);
        }

        static Array Create(Array source,int length,int fill=0)
        {
            var type=source.GetType().GetElementType();
            var result=Array.CreateInstance(type,length);
            if (fill==0) return result;
            if (result is sbyte[] stances) Array.Fill(stances,(sbyte)fill);
            else
            {
                object value=Convert.ChangeType(fill,type);
                for (int i=0;i<length;i++) result.SetValue(value,i);
            }
            return result;
        }

        static void Set(Array values,int index,int value)
        {
            values.SetValue(Convert.ChangeType(value,values.GetType().GetElementType()),index);
        }

        // The same step mapping applies to the nation's mirror, its law,
        // live campaigns and unfulfilled promises. Non-law campaigns have
        // string group identifiers and must remain unchanged.
        static int Step(int group,int step) => group switch
        {
            6 when step==2 => 1,
            8 when step==3 => 2,
            10 when step>=0 && step<=2 => step+1,
            15 when step==3 => 2,
            9 when step>=2 => step+1,
            _ => step
        };

        static bool Numeric(JToken token) =>
            token?.Type==JTokenType.Integer || token?.Type==JTokenType.Float;

        static void ChangeStep(JObject p,JObject mirrors,Array law,int nations,int group,string name)
        {
            var mirror=Read(mirrors?[name]);
            double stride=group==9 ? (double)law.Length/nations : 16;
            void Apply(Array values,int index)
            {
                if (values==null || index>=values.Length) return;
                int old=Convert.ToInt32(values.GetValue(index)),next=Step(group,old);
                if (old!=next) Set(values,index,next);
            }
            for (int n=0;n<nations;n++)
            {
                double index=n*stride+group;
                if (index==Math.Truncate(index)) Apply(law,(int)index);
                Apply(mirror,n);
            }
            if (mirror!=null) Store(mirrors,name,mirror);
            void Records(string list,string key)
            {
                if (!(p[list] is JArray records)) return;
                foreach (var record in records)
                {
                    if (!(record is JObject item) || !Numeric(item["lg"]) || (double)item["lg"]!=group ||
                        !Numeric(item[key])) continue;
                    int old=(int)item[key],next=Step(group,old);
                    if (old!=next) item[key]=next;
                }
            }
            Records("campaign","target");
            Records("promises","step");
        }

        static int OldRow(int r)
        {
            if (r>=21 && r<=24) return 21+Step(6,r-21);
            if (r>=29 && r<=32) return 29+Step(8,r-29);
            if (r>=33 && r<=36) return r-1;
            if (r>=37 && r<=39) return 36+Step(10,r-37);
            return r;
        }

        // Before layout 2 the welfare and migration rows merged. Later rows
        // win collisions and gaps retain 127 (use the table stance). Layout 3
        // then drops row 55, redirecting references only, never its stance.
        static void RemapRows(JObject p,bool original)
        {
            int Reference(int row) => row==55 ? 54 : original ? OldRow(row) : row;
            if (p["stanceMods"] is JArray mods)
                foreach (var mod in mods)
                    if (mod is JObject item && Numeric(item["step"]))
                    {
                        int row=(int)item["step"];
                        if (Reference(row)!=row) item["step"]=Reference(row);
                    }
            var demand=Read(p["demand"]);
            if (demand!=null)
            {
                for (int i=0;i<demand.Length;i++)
                {
                    int row=Convert.ToInt32(demand.GetValue(i));
                    if (Reference(row)!=row) Set(demand,i,Reference(row));
                }
                Store(p,"demand",demand);
            }
            var calc=Read(p["calc"]);
            if (calc==null || calc.Length%56!=0) return;
            int blocks=calc.Length/56;
            var shrunk=Create(calc,blocks*55,original?127:0);
            for (int b=0;b<blocks;b++)
            {
                if (!original) Array.Copy(calc,b*56,shrunk,b*55,55);
                else for (int r=0;r<55;r++) shrunk.SetValue(calc.GetValue(b*56+r),b*55+OldRow(r));
            }
            Store(p,"calc",shrunk);
        }

        static Array Restride(Array values,int nations,int from,int to,bool law)
        {
            if (values.Length!=nations*from) return values;
            var expanded=Create(values,checked(nations*to));
            for (int n=0;n<nations;n++)
            {
                Array.Copy(values,n*from,expanded,n*to,from);
                if (law && from==17)
                {
                    Set(expanded,n*to+17,2); // Appointed Bureaucrats
                    Set(expanded,n*to+18,1); // Freedom of Conscience
                }
            }
            return expanded;
        }

        public static void Upgrade(JObject world,JArray filled)
        {
            var p=world["politics"] as JObject;
            int nations=(int?)world["dims"]?["nNations"]??0;
            if (p==null || nations<=0) return;
            int layout=(int?)p["lawLayout"]??0;
            if (layout>=6 && p["eduLayout"]!=null) return;
            var law=Read(p["law"]);
            if (law==null) return;
            var mirrors=world["nations"] as JObject;
            if (layout<6)
            {
                bool original=p["lawLayout"]==null;
                if (original)
                {
                    ChangeStep(p,mirrors,law,nations,6,"poorRelief");
                    ChangeStep(p,mirrors,law,nations,8,"immigration");
                    ChangeStep(p,mirrors,law,nations,10,"press");
                }
                if (layout<3)
                {
                    ChangeStep(p,mirrors,law,nations,15,"housing");
                    RemapRows(p,original);
                }
                foreach (string key in new[]{"law","since","window"})
                {
                    var source=key=="law"?law:Read(p[key]);
                    if (source==null) continue;
                    var values=source;
                    if (layout<4) values=Restride(values,nations,16,17,key=="law");
                    if (layout<5) values=Restride(values,nations,17,19,key=="law");
                    values=Restride(values,nations,19,21,key=="law");
                    if (key=="law") law=values;
                    else if (values!=source) Store(p,key,values);
                }
                p["lawLayout"]=6;
                filled.Add("politics.law");
            }
            if (p["eduLayout"]==null)
            {
                ChangeStep(p,mirrors,law,nations,9,"education");
                p["eduLayout"]=1;
                filled.Add("politics.education");
            }
            Store(p,"law",law);
        }

        // Called after group migration. The fresh game's row count and group
        // count determine the new strides, independent of the historical layout.
        public static void Pad(JObject world,JObject fresh,JArray filled)
        {
            var p=world["politics"] as JObject;
            var template=fresh?["politics"] as JObject;
            int nations=(int?)world["dims"]?["nNations"]??0;
            if (p==null || template==null || nations<=0) return;
            var locks=Read(template["lockUntil"]);
            if (locks==null || locks.Length==0 || locks.Length%nations!=0) return;
            int rows=locks.Length/nations;
            void Widen(string key,int outer,int fill)
            {
                var source=Read(p[key]);
                if (source==null || outer<=0 || source.Length%outer!=0) return;
                int old=source.Length/outer;
                if (old>=rows) return;
                var values=Create(source,checked(outer*rows),fill);
                for (int k=0;k<outer;k++) Array.Copy(source,k*old,values,k*rows,old);
                Store(p,key,values);
                filled.Add("politics."+key);
            }
            var calc=Read(template["calc"]);
            if (calc!=null && calc.Length%rows==0) Widen("calc",calc.Length/rows,127);
            Widen("lockUntil",nations,0);
        }
    }
}

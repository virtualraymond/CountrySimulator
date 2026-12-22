using System;
using System.Collections.Generic;
using Ledger.Simulation;
using Newtonsoft.Json.Linq;

namespace Ledger.Player
{
    // data is never edited after storing.
    internal sealed class StoredReport
    {
        internal readonly long day;
        internal readonly int orders;
        internal readonly JObject data;
        internal StoredReport(long day,int orders,JObject data){this.day=day;this.orders=orders;this.data=data;}
    }

    // Last completed report for each exact request. Unity thread only.
    internal sealed class ReportStore
    {
        const int PerFamily=4,Total=16;
        struct Entry
        {
            internal string key,family;
            internal StoredReport report;
        }
        // Least recently used first.
        readonly List<Entry> entries=new List<Entry>(Total+1);

        int IndexOf(string key)
        {
            for(int i=0;i<entries.Count;i++)if(entries[i].key==key)return i;
            return -1;
        }

        internal StoredReport Find(string key)
        {
            int at=IndexOf(key);
            if(at<0)return null;
            var entry=entries[at];
            entries.RemoveAt(at);
            entries.Add(entry);
            return entry.report;
        }

        internal StoredReport Peek(string key)
        {
            int at=IndexOf(key);
            return at<0?null:entries[at].report;
        }

        internal void Keep(string key,StoredReport report)
        {
            Remove(key);
            // The source leads the key.
            string family=Family(key.Substring(0,key.IndexOf('\n')));
            entries.Add(new Entry{key=key,family=family,report=report});
            int count=0,oldest=-1;
            for(int i=entries.Count-1;i>=0;i--)
                if(entries[i].family==family){count++;oldest=i;}
            if(count>PerFamily)entries.RemoveAt(oldest);
            if(entries.Count>Total)entries.RemoveAt(0);
        }

        internal void Remove(string key)
        {
            int at=IndexOf(key);
            if(at>=0)entries.RemoveAt(at);
        }

        internal static string Family(string source)
        {
            int end=source.IndexOf(source.StartsWith("ui/",StringComparison.Ordinal)?'|':'/');
            return end<0?source:source.Substring(0,end);
        }

        // Lengths keep the free-text parts unambiguous.
        internal static string Key(string source,bool omitHouseholds,GoodsRequest? goods)
        {
            string key=source+"\n"+(omitHouseholds?"1":"0");
            if(!(goods is GoodsRequest g))return key;
            return key+"\n"+g.Good.Length+":"+g.Good+g.State.Length+":"+g.State+g.Tab+(g.Partners?"+":"-");
        }
    }
}

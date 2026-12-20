using System;
using System.Collections.Generic;
using System.Linq;
using Ledger.Simulation.Markets;
using Newtonsoft.Json.Linq;
using UnityEngine;
using UnityEngine.UIElements;

namespace Ledger.Player
{
    public sealed partial class CampaignScreen
    {
        // National quantities combine own states. The displayed price comes
        // from the capital until a local market is chosen.
        void MarketPanel(JObject view)
        {
            var panel=Panel();
            var content=BarBox(panel,422,0,false);
            var states=view["states"]?.Values<string>().ToList() ?? new List<string>();
            var goods=setup.Tables["goods"];
            var data=view["markets"];
            if(states.Count==0 || goods.Count==0)
            {
                Text(content,"There are no local markets to show.");
                return;
            }
            if(!new[]{"price","base","supply","demand","fill","band"}.All(k=>data?[k] is JArray a && a.Count==states.Count*goods.Count))
            {
                Text(content,"Market figures are incomplete. Reopen Markets after settlement.");
                return;
            }
            var nationRow=setup.Tables["nations"][nation];
            var home=Math.Max(0,states.IndexOf((string)nationRow["capital"]));
            string Name(int g)=>(string)goods[g]["name"]??(string)goods[g]["id"];
            string Id(int g)=>(string)goods[g]["id"];
            string Category(int g)=>(string)goods[g]["category"]??"goods";
            string CategoryName(string key)=>key switch {
                "staple"=>"Staple goods","raw"=>"Raw materials","energy"=>"Energy",
                "industrial"=>"Industrial goods","consumer"=>"Consumer goods","luxury"=>"Luxury goods",
                "military"=>"Military goods","service"=>"Services",_=>"Goods"};
            string State(string id)=>(string)setup.Tables.Find("states",id)?["name"]??id;
            string Qty(double x)=>Math.Abs(x)>=1e6?$"{x/1e6:0.#}M":Math.Abs(x)>=1e3?$"{x/1e3:0.#}k":x.ToString("0.#");
            var ids=Enumerable.Range(0,goods.Count).ToArray();
            var title=BarBox(content,422,54);
            title.style.backgroundImage=Lacquer(true);
            title.style.paddingLeft=9;
            var flag=Art(title,"fl-"+nation,44,34);
            if(flag.image==null)flag.style.display=DisplayStyle.None;
            var intro=BarBox(title,0,48,false);
            intro.style.marginLeft=8;
            BarText(intro,((string)nationRow["name"]??nation)+" Market",18,Paper);
            var subtitle=BarText(intro,"",13,BarGold);
            var tabs=BarBox(content,422,34);
            var stats=BarBox(content,422,62);
            var filter=BarBox(content,422,33);
            var names=states.Select(State).ToList();
            var repeats=names.GroupBy(x=>x).Where(g=>g.Count()>1).Select(g=>g.Key).ToHashSet();
            for(int i=0;i<states.Count;i++) if(repeats.Contains(names[i])) names[i]+=" ("+states[i]+")";
            names.Insert(0,"National market");
            var locations=new DropdownField(names,states.IndexOf((string)view["selectedState"])+1);
            locations.style.width=181;
            filter.Add(locations);
            var sort=new DropdownField(new List<string>{"By category","Highest premium","Most unfilled","Lowest price","Name"},0);
            sort.style.width=224;
            filter.Add(sort);
            var tools=BarBox(content,422,33);
            BarText(tools," Search ",14,BarIvory);
            var search=new TextField();
            search.style.width=183;
            tools.Add(search);
            var rows=BarBox(content,422,0,false);
            int mode=0;
            var folded=new HashSet<string>();
            Button Tab(VisualElement parent,string label,int width,Action action)
            {
                var b=new Button(action){text=label};
                Enamel(b);
                b.style.marginLeft=0;b.style.marginRight=2;
                b.style.paddingLeft=b.style.paddingRight=1;
                b.style.width=width;b.style.height=28;b.style.fontSize=13;
                parent.Add(b);
                return b;
            }
            void Switch(int next)
            {
                mode=next;
                search.value="";
                folded.Clear();
                Draw();
            }
            Button all=null,food=null,unmet=null;
            all=Tab(tabs,"Goods",57,()=>Switch(0));
            Tab(tabs,"Trade",54,()=>Open("trade"));
            food=Tab(tabs,"Food",52,()=>Switch(1));
            unmet=Tab(tabs,"Unfilled",70,()=>Switch(2));
            void Orders()=>Open("marketorders",states[locations.index==0?home:locations.index-1]);
            Tab(tabs,"Tariffs",66,Orders);
            Tab(tabs,"Agreements",110,()=>Open("diplomacy"));
            Tab(tools,"Prices and orders",167,Orders);

            void Draw()
            {
                foreach(var b in new[]{all,food,unmet})
                {
                    bool selected=b==all?mode==0:b==food?mode==1:mode==2;
                    Edge(b,selected?BarGold:Brass,selected?2:1);
                    b.style.color=selected?BarGold:Paper;
                }
                rows.Clear();stats.Clear();
                int place=locations.index-1, reference=place<0?home:place;
                subtitle.text=place<0?"National orders  ·  Prices in "+State(states[home]):"Local prices and orders in "+State(states[reference]);
                double At(string field,int g,int s)=>(double)data[field][s*goods.Count+g];
                double Price(int g)=>At("price",g,reference);
                double Base(int g)=>At("base",g,reference);
                double Premium(int g)=>Base(g)>0?Price(g)/Base(g)-1:double.NaN;
                var buy=new double[goods.Count];var sell=new double[goods.Count];var unfilled=new double[goods.Count];
                var shortage=new bool[goods.Count];var glut=new bool[goods.Count];
                double balanceValue=0,numerator=0,denominator=0;
                foreach(int g in ids)
                {
                    for(int s=place<0?0:place;s<(place<0?states.Count:place+1);s++)
                    {
                        var demand=At("demand",g,s);
                        var supply=At("supply",g,s);
                        buy[g]+=demand;sell[g]+=supply;
                        unfilled[g]+=demand*Math.Max(0,1-At("fill",g,s));
                        int band=(int)At("band",g,s);
                        shortage[g]|=MarketState.IsShortage(band);
                        glut[g]|=band<0;
                        balanceValue+=(supply-demand)*At("price",g,s);
                    }
                    if(Base(g)>0 && buy[g]>0) {numerator+=Price(g)*buy[g];denominator+=Base(g)*buy[g];}
                }
                void Tile(string key,string caption,string value,Color color,string tip,int target)
                {
                    var tile=BarBox(stats,101,54,false);
                    tile.style.marginRight=5;tile.style.backgroundImage=Lacquer();
                    tile.style.alignItems=Align.Center;
                    Edge(tile,Brass,1,4);
                    var line=BarBox(tile,0,30);
                    Art(line,key,18,18);
                    BarText(line," "+value,15,color);
                    BarText(tile,caption,12,BarIvory);
                    BarAction(tile,tip,()=>Switch(mode==target?0:target));
                }
                Tile("ui-dock-trade","Balance",(int)view["week"]==0?"Week 1":"£"+Qty(balanceValue),balanceValue<0?BarRed:BarIvory,"Sell orders less buy orders, valued at local prices. Select for unfilled goods.",2);
                Tile("ui-ic-warning","Goods short",shortage.Count(x=>x).ToString(),shortage.Any(x=>x)?BarGold:Paper,"Rationed goods at the ceiling. Select to filter.",3);
                Tile("ui-ic-pallet","Goods in glut",glut.Count(x=>x).ToString(),Paper,"Goods with excessive stock. Select to filter.",4);
                Tile("ui-ic-coin","Price level",denominator>0?(numerator/denominator-1).ToString("+0%;-0%;0%"):"—",Paper,"Buy orders valued at current prices against base prices. Select to clear filters.",0);
                if(mode==1)Tab(rows,"Food security and famine relief",419,()=>Open("population"));
                if(mode>=3)Tab(rows,mode==3?"Showing shortages  ·  Clear filter":"Showing gluts  ·  Clear filter",419,()=>Switch(0));
                var keyword=(search.value??"").Trim();
                var filtered=ids.Where(g=>(Name(g).IndexOf(keyword,StringComparison.OrdinalIgnoreCase)>=0 ||
                    Id(g).IndexOf(keyword,StringComparison.OrdinalIgnoreCase)>=0) && (mode switch{
                        1=>Category(g)=="staple",2=>unfilled[g]>1e-6,3=>shortage[g],4=>glut[g],_=>true})).ToArray();
                if(filtered.Length==0){Text(rows,keyword.Length>0?"No goods match your search.":"No goods in this group.");return;}
                var ranked=sort.index switch{
                    1=>filtered.OrderByDescending(Premium),2=>filtered.OrderByDescending(g=>unfilled[g]),
                    3=>filtered.OrderBy(Price),4=>filtered.OrderBy(Name),_=>filtered.OrderBy(g=>g)};
                void Field(VisualElement line,string value,int width,Color tint,bool left=false)
                {
                    var label=BarText(line,value,13,tint);
                    label.style.width=width;
                    label.style.unityTextAlign=left?TextAnchor.MiddleLeft:TextAnchor.MiddleRight;
                    label.style.overflow=Overflow.Hidden;
                    label.style.textOverflow=TextOverflow.Ellipsis;
                }
                foreach(var group in ranked.GroupBy(g=>sort.index==0?Category(g):"goods"))
                {
                    var key=group.Key;
                    bool shut=folded.Contains(key);
                    var header=BarBox(rows,418,32);
                    header.style.marginTop=4;
                    header.style.backgroundImage=Lacquer();
                    Edge(header,Brass);
                    BarText(header,shut?"  +  ":"  −  ",16,BarGold);
                    var icon=Art(header,"g-"+Id(group.First()),21,21);
                    if(icon.image==null)icon.image=Painting("ui-ic-crate");
                    BarText(header,"  "+CategoryName(key),16,BarIvory).style.flexGrow=1;
                    BarText(header,group.Count()+"   ",14,BarGold);
                    BarAction(header,shut?"Expand":"Fold",()=>{if(!folded.Add(key)) folded.Remove(key); Draw();});
                    if(shut)continue;
                    var head=BarBox(rows,418,23);
                    Field(head,"  Good",139,BarGold,true);
                    Field(head,"Price",64,BarGold);
                    Field(head,"vs base",65,BarGold);
                    Field(head,"Sell",69,BarGold);
                    Field(head,mode==2?"Unfilled":"Buy",72,BarGold);
                    int i=0;
                    foreach(var g in group)
                    {
                        var line=BarBox(rows,418,30);
                        line.style.backgroundColor=(Color)(i++%2==0?new Color32(69,63,53,255):new Color32(52,48,42,255));
                        var art=Art(line,"g-"+Id(g),24,24);
                        if(art.image==null)art.image=Painting("ui-ic-crate");
                        Field(line," "+Name(g),115,shortage[g]?BarGold:Paper,true);
                        Field(line,"£"+Price(g).ToString("0.00"),64,Paper);
                        double diff=Premium(g);
                        Field(line,double.IsNaN(diff)?"—":diff.ToString("+0%;-0%;0%"),65,diff>.005?BarRed:diff<-.005?BarBlue:BarIvory);
                        Field(line,Qty(sell[g]),69,Paper);
                        Field(line,Qty(mode==2?unfilled[g]:buy[g]),72,unfilled[g]>1e-6?BarGold:Paper);
                        string tip=$"{Name(g)} · Base £{Base(g):N2} · {unfilled[g]:N2} unfilled"+(shortage[g]?" · Shortage":"")+(glut[g]?" · Glut":"");
                        BarAction(line,tip,()=>Navigate("good",Id(g)));
                    }
                }
            }
            locations.RegisterValueChangedCallback(_=>Draw());
            search.RegisterValueChangedCallback(_=>Draw());
            sort.RegisterValueChangedCallback(_=>Draw());
            Draw();
            Decorate(panel);
        }
    }
}

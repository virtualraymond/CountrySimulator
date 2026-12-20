using System;
using System.Linq;
using Newtonsoft.Json.Linq;
using UnityEngine;
using UnityEngine.UIElements;

namespace Ledger.Player
{
    public sealed partial class CampaignScreen
    {
        void History(JObject view)
        {
            var panel = Panel();
            bool preview=ReportCapture("history")=="history-trend";
            if(preview){
                view=(JObject)view.DeepClone();
                view["week"]=51;
                foreach(var series in ((JObject)view["history"]).Properties().ToArray()){
                    int offset=series.Name=="treasury"?0:2;
                    series.Value=JArray.FromObject(Enumerable.Range(0,52).Select(i=>100*(offset+Math.Sin(i*.25)+i*.01)));
                }
            }
            int week=(int)view["week"];
            string WeekLabel(int index){
                var date=new Ledger.Simulation.GameDate(index,(int?)view["startYear"]??1836);
                string month=System.Globalization.CultureInfo.InvariantCulture.DateTimeFormat.GetAbbreviatedMonthName(date.Month+1);
                return $"Wk {date.WeekOfMonth+1} {month} {date.Year}";
            }
            var heading=ReportLine(panel,57);
            heading.style.backgroundImage=Lacquer();
            heading.style.paddingLeft=heading.style.paddingRight=13;
            Art(heading,"ui-ic-book",32,32).style.marginRight=10;
            var title=ReportCopy(heading,preview?"National accounts · Layout fixture":"National accounts",23,true);
            title.style.color=BarGold;title.style.flexGrow=1;title.style.unityTextAlign=TextAnchor.MiddleLeft;
            ReportLink(heading,"Campaign",Desk);
            ReportLink(heading,"Budget",()=>Open("budget"));
            ReportLink(heading,"Debt and credit",()=>Open("debt"));
            ReportLink(heading,"Construction",()=>Open("construction"));
            ReportCopy(panel,"Up to 52 weekly observations since starting or loading this campaign.",13).style.marginTop=7;
            var assets=ReportLine(panel);assets.style.justifyContent=Justify.SpaceBetween;
            var works=ReportLine(panel);works.style.justifyContent=Justify.SpaceBetween;
            void Series(VisualElement host,string key,string icon,string label,string target,Color tint)
            {
                var values=view["history"][key].Values<double?>().ToArray();
                if(values.Length==0||!values.Last().HasValue)return;
                var card=new VisualElement();host.Add(card);
                card.style.width=Length.Percent(host==assets?32.7f:49.5f);
                card.style.marginTop=10;card.style.backgroundImage=Binding("summary");
                string scene=key switch{"treasury"=>"bn-market","debt"=>"bn-bank","ownersCash"=>"bn-port","conGov"=>"bn-parliament",_=>"bn-factory"};
                var sceneArt=Art(card,scene,420,76);
                sceneArt.scaleMode=ScaleMode.ScaleAndCrop;
                sceneArt.style.position=Position.Absolute;sceneArt.style.left=0;sceneArt.style.top=0;sceneArt.style.width=Length.Percent(100);
                sceneArt.style.opacity=.26f;
                card.style.paddingLeft=card.style.paddingRight=8;
                card.style.paddingBottom=9;
                Edge(card,FineRule,1,4);
                var line=ReportLine(card,36);line.style.justifyContent=Justify.Center;
                Art(line,icon,21,21).style.marginRight=5;
                ReportCopy(line,label,15,true);
                BarAction(line,"Open "+target,()=>Open(target));
                var amount=ReportLine(card,37);amount.style.justifyContent=Justify.Center;
                double latest=values.Last().Value;
                ReportCopy(amount,$"£{latest:N2}",21,true).style.color=BarGold;
                if(values.Length>1&&values[0].HasValue){
                    double delta=latest-values[0].Value;
                    ReportCopy(amount,$"   {delta:+£#,0.00;−£#,0.00;£0.00}",13).style.color=MutedInk;
                }
                if(values.Length==1){
                    var note=ReportCopy(card,"A trend appears after the first week.",13);
                    note.style.height=104;note.style.color=MutedInk;return;
                }
                double low=values.Min().Value,high=values.Max().Value;
                var chart=new VisualElement();card.Add(chart);
                chart.style.height=97;chart.style.backgroundImage=Binding("inset");
                Edge(chart,FineRule,.6f,2);
                int hover=-1;
                chart.generateVisualContent+=ctx=>{
                    float width=chart.contentRect.width-16,height=chart.contentRect.height-16;
                    if(width<=0||height<=0)return;
                    var p=ctx.painter2D;
                    float Y(double y)=>8+height*(high==low?.5f:(float)((high-y)/(high-low)));
                    p.strokeColor=FineRule;p.lineWidth=.6f;p.BeginPath();
                    for(int j=0;j<=4;j++){float y=8+height*j/4;p.MoveTo(new Vector2(8,y));p.LineTo(new Vector2(width+8,y));}
                    p.Stroke();
                    if(low<0&&high>0){
                        p.strokeColor=BarRed;p.lineWidth=1;p.BeginPath();
                        p.MoveTo(new Vector2(8,Y(0)));p.LineTo(new Vector2(width+8,Y(0)));p.Stroke();
                    }
                    p.strokeColor=tint;p.lineWidth=1.8f;p.BeginPath();
                    bool connected=false;
                    for(int i=0;i<values.Length;i++){
                        if(!values[i].HasValue){connected=false;continue;}
                        var point=new Vector2(8+width*i/(values.Length-1),Y(values[i].Value));
                        if(connected)p.LineTo(point);else p.MoveTo(point);
                        connected=true;
                    }
                    p.Stroke();
                    p.fillColor=BarIvory;p.BeginPath();
                    p.Arc(new Vector2(width+8,Y(latest)),2.8f,Angle.Degrees(0),Angle.Degrees(360));p.Fill();
                    if(hover<0)return;
                    float x=8+width*hover/(values.Length-1);
                    p.strokeColor=BarGold;p.lineWidth=1;p.BeginPath();
                    p.MoveTo(new Vector2(x,8));p.LineTo(new Vector2(x,height+8));p.Stroke();
                    if(values[hover] is double selected){
                        p.fillColor=BarGold;p.BeginPath();
                        p.Arc(new Vector2(x,Y(selected)),3.4f,Angle.Degrees(0),Angle.Degrees(360));p.Fill();
                    }
                };
                var scale=ReportLine(card,23);scale.style.justifyContent=Justify.SpaceBetween;
                ReportCopy(scale,WeekLabel(week-values.Length+1),12);
                ReportCopy(scale,WeekLabel(week),12);
                var pointInfo=ReportCopy(card,$"Low £{low:N2}   ·   High £{high:N2}",13);
                chart.RegisterCallback<PointerMoveEvent>(ev=>{
                    int i=Mathf.RoundToInt(Mathf.Clamp01((ev.localPosition.x-8)/Mathf.Max(1,chart.contentRect.width-16))*(values.Length-1));
                    if(i==hover)return;
                    hover=i;chart.MarkDirtyRepaint();
                    pointInfo.text=WeekLabel(week-values.Length+1+i)+"   ·   "+(values[i].HasValue?$"£{values[i].Value:N2}":"—");
                    pointInfo.style.color=tint;
                });
                chart.RegisterCallback<PointerLeaveEvent>(_=>{hover=-1;chart.MarkDirtyRepaint();pointInfo.text=$"Low £{low:N2}   ·   High £{high:N2}";pointInfo.style.color=Paper;});
            }
            Series(assets,"treasury","ui-treasury","Treasury","budget",BarGold);
            Series(assets,"debt","ui-ic-scroll","Public debt","debt",BarRed);
            Series(assets,"ownersCash","ui-ic-coin","Investment pool","budget",BarGreen);
            Series(works,"conGov","ui-ic-crane","Government construction per week","construction",BarBlue);
            Series(works,"conPriv","ui-rail-building","Private construction per week","construction",BarGold);
        }
    }
}

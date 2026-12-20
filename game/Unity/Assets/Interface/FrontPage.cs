using System;
using System.Linq;
using System.Threading.Tasks;
using Ledger.Simulation;
using UnityEngine;
using UnityEngine.UIElements;

namespace Ledger.Player
{
    public sealed partial class CampaignScreen
    {
        void FrontPage()
        {
            var panel = Panel();
            panel.style.maxWidth = 820;
            panel.style.paddingTop = 78;
            Text(panel,"1836     /     1900",18,true);
            Text(panel,"Ledger of Nations",47,true);
            Text(panel,"Choose a nation and guide its economy through industrialisation.",20);
            var bar = Row(panel);
            var latest = slots.List().OrderByDescending(s => s.SavedAt).FirstOrDefault();
            Control(bar,"Continue",async () =>
            {
                panel.SetEnabled(false);
                try
                {
                    var save = await Task.Run(() => slots.Load(latest.Slot,null));
                    if (this != null) Restore(save,latest.Map);
                }
                catch (Exception error)
                {
                    panel.SetEnabled(true);
                    Text(panel,error.Message);
                }
            }).SetEnabled(latest != null);
            Control(bar,"New game",Draw);
            Control(bar,"Saved games",()=>Saves(null));
            Control(bar,"Tutorials",Tutorials);
            DisplayButton(bar);
            if (latest == null) Text(panel,"No saved campaign yet.");
            else Text(panel,$"Latest save    ·    {latest.Nation}    ·    {latest.Date.Year}    ·    Week {latest.Date.WeekOfYear+1}");
            Text(panel,"The verdict of 1900",23,true);
            Text(panel,"Raise living standards, keep the treasury solvent and compare your progress with other nations.");
        }

        static readonly (string title,string goal,string route)[] Lessons = {
            ("Feed your people","Compare grain prices across states. Open Why? for the costs behind a local price and check stocks after settlement.","good"),
            ("Resources and mines","Find an understaffed mine. Review its inputs and workers before expanding capacity.","buildings"),
            ("Supply chains","Trace a shortage from the good to its producing states. Compare incoming supplies with orders.","good"),
            ("Production methods and professions","Compare the workforce and input costs of two methods before switching production.","buildings"),
            ("Roads and rails","Find goods turned away by transport. Check rail requirements and order capacity where it can help.","freight"),
            ("Laws and Interest Groups","Compare coalition legitimacy and reform risks. Check which laws the largest groups favour.","interests"),
            ("Trade and tariffs","Find an import and check the effect of a tariff on border costs and treasury income.","trade"),
            ("Money and credit","Compare the treasury balance with debt and borrowing costs. Check again after settlement.","debt"),
            ("Weathering a panic","Check credit conditions and bank warnings. Review urgent decisions in Events before advancing.","debt")
        };
        int lesson;
        void LessonCard(VisualElement parent)
        {
            if (lesson == 0) return;
            var item = Lessons[lesson-1];
            Text(parent,$"Chapter {lesson}    ·    {item.title}",20,true);
            Text(parent,item.goal);
            var bar = Row(parent);
            Control(bar,"Open "+item.route,() => {
                if (ExtraPages.Contains(item.route)) Navigate(item.route);
                else Open(item.route);
            });
            Control(bar,"Dismiss guide",()=>{ lesson=0; Desk(); });
        }

        void NotifyDesk()
        {
            var item = feed.LastOrDefault();
            if (item == null || (int?)item["week"] < (int)session.View["week"]-1) return;
            page.Q("ledger-notification")?.RemoveFromHierarchy();
            var toast = new VisualElement { name = "ledger-notification" };
            toast.style.position = Position.Absolute;
            toast.style.right = 24;
            toast.style.bottom = 24;
            toast.style.width = 385;
            toast.style.backgroundColor = (Color)new Color32(36,58,69,255);
            toast.style.paddingLeft = toast.style.paddingRight = 14;
            Text(toast,((string)item["kind"]).Replace('-',' '),18,true);
            Text(toast,Subject(item),15);
            var bar=Row(toast);
            Control(bar,"Review",()=>{ if (!busy) Alerts(0); });
            Control(bar,"Close",toast.RemoveFromHierarchy);
            page.Add(toast);
            toast.schedule.Execute(toast.RemoveFromHierarchy).StartingIn(6500);
        }
    }
}

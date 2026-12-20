using System;
using System.Linq;
using Ledger.Simulation;
using UnityEngine;
using UnityEngine.UIElements;

namespace Ledger.Player
{
    public sealed partial class CampaignScreen
    {
        void FrontPage()
        {
            var panel = WelcomeFrame(true);
            WelcomeCopy(panel,"ui-ic-title","Ledger of Nations",26,32);
            WelcomeCopy(panel,"ui-rail-map","Aurelith, 1836 to 1900: an economy to run, and a Verdict at the end.");
            var bar = Row(panel);
            bar.style.marginTop = 10;
            var latest = slots.List().OrderByDescending(s => s.SavedAt).FirstOrDefault();
            string resume = latest == null ? "no save yet" :
                $"{setup.Tables.Find("nations",latest.Nation)?["name"] ?? latest.Nation}, {SaveScreen.DateCaption(latest.Date)}";
            var play = WelcomeAction(bar,latest == null ? "ui-ic-lock" : "ui-ic-play","Continue   " + resume,() =>
            {
                if (latest != null) ResumeWelcome(panel,()=>slots.Load(latest.Slot,null),latest.Map);
            });
            play.SetEnabled(latest != null);
            WelcomeAction(bar,"ui-rail-setup","New game",Draw);
            WelcomeAction(bar,"ui-rail-saves","Saves",()=>Saves(null));
            if (session != null) WelcomeAction(bar,"ui-rail-map","Back to the game",Desk);

            var body = Row(panel);
            body.style.alignItems = Align.FlexStart;
            var tutorial = new VisualElement();
            body.Add(tutorial);
            tutorial.style.flexGrow = 1;
            tutorial.style.minWidth = 410;
            WelcomeCopy(tutorial,"ui-literacy","Tutorial",16);
            Text(tutorial,"Union of Cascoren, on the Aurelith map. Your own saves are untouched.",13);
            for (int i = 0; i < Lessons.Length; i++)
            {
                int chapter = i+1;
                var line = WelcomeLine(tutorial,null);
                Text(line,chapter + ".",13).style.width = 24;
                var start = WelcomeAction(line,"ui-literacy",Lessons[i].title,() =>
                    ResumeWelcome(panel,()=>new SaveEnvelope(System.IO.File.ReadAllText(System.IO.Path.Combine(directory,"ch"+chapter+".json"))),"aurelith",chapter));
                start.style.width = 370;
                start.style.unityTextAlign = TextAnchor.MiddleLeft;
                start.tooltip = Lessons[i].goal;
            }
            var cover = Art(body,"title",544,306);
            if (cover != null)
            {
                cover.style.marginTop = 18;
                cover.style.maxWidth = Length.Percent(50);
                cover.scaleMode = ScaleMode.ScaleToFit;
                WelcomeBorder(cover,2,new Color32(125,97,40,255));
            }
            Decorate(page);
        }

        static readonly (string title,string goal,string route)[] Lessons = {
            ("Feed your people","Compare grain prices across states. Open Why? for the costs behind a local price and check stocks after settlement.","good"),
            ("Resources and mines","Find an understaffed mine. Review its inputs and workers before expanding capacity.","buildings"),
            ("Supply chains","Trace a shortage from the good to its producing states. Compare incoming supplies with orders.","good"),
            ("Production Methods and professions","Compare the workforce and input costs of two methods before switching production.","buildings"),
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

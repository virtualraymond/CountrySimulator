using System;
using System.Linq;
using System.Threading.Tasks;
using UnityEngine;
using UnityEngine.UIElements;

namespace Ledger.Player
{
    public sealed partial class CampaignScreen
    {
        async Task CheckEarthButtons()
        {
            void Require(bool ok,string reason)
            {
                if(!ok)throw new InvalidOperationException("Earth buttons · "+reason);
            }

            Require(setup.Map=="earth1836" && !busy && speed==0 && openPanel=="desk","Expected a paused Earth desk");
            var original=session;
            var cursor=session.Clock.Next;
            var before=pending;
            var saved=slots.List().Select(s=>(s.Slot,s.SavedAt,s.Bytes)).ToArray();
            var surface=page.Q("earth-surface");
            var cameraObject=atlasCamera;
            var landscape=terrain;

            async Task Layout(string route)
            {
                for(int i=0;i<4;i++)await Task.Yield();
                Require(!busy && openPanel==route && actions.parent==page,"Expected "+route+", found "+openPanel);
                Require(cameraObject!=null && atlasCamera==cameraObject && cameraObject.GetComponent<Camera>().isActiveAndEnabled &&
                    landscape!=null && landscape==terrain && surface!=null && page.Q("earth-surface")==surface,
                    "Lost Earth backdrop on "+route);
                Require((page.Q("atlas-state")!=null)==(route=="desk"),"Wrong map controls on "+route);
                Require(session==original && session.Clock.Next.Week==cursor.Week && session.Clock.Next.DayOfWeek==cursor.DayOfWeek &&
                    pending==before && speed==0 && credit==0 && barRun.text=="(Paused)","Campaign changed on "+route);
            }

            VisualElement Hit(VisualElement target,string label)
            {
                Require(target!=null && target.enabledInHierarchy && target.visible && target.worldBound.width>0 &&
                    target.worldBound.height>0,"Missing or inactive "+label);
                var picked=page.panel.Pick(target.worldBound.center);
                Require(picked!=null && (picked==target || target.Contains(picked)),"Blocked "+label+" by "+picked?.name);
                return picked;
            }

            void ClockClick(string label)
            {
                var target=actions.Query<VisualElement>().ToList().FirstOrDefault(e=>e.tooltip==label);
                var picked=Hit(target,label);
                using var click=ClickEvent.GetPooled(new Event {
                    type=EventType.MouseUp,button=0,clickCount=1,mousePosition=target.worldBound.center
                });
                click.target=picked;
                picked.SendEvent(click);
            }

            void Key(KeyCode code)
            {
                using var down=KeyDownEvent.GetPooled((char)0,code,EventModifiers.None);
                down.target=actions;
                actions.SendEvent(down);
                using var up=KeyUpEvent.GetPooled((char)0,code,EventModifiers.None);
                up.target=actions;
                actions.SendEvent(up);
            }

            async Task NavigateButton(string title,string route)
            {
                var previous=actions;
                var button=actions.Query<Button>().ToList().FirstOrDefault(e=>e.tooltip==title);
                Hit(button,title);
                using(var ev=NavigationSubmitEvent.GetPooled())
                {
                    ev.target=button;
                    button.SendEvent(ev);
                }
                float deadline=Time.realtimeSinceStartup+240;
                while(busy)
                {
                    Require(previous.parent==page && surface.panel!=null,"Lost overlay while loading "+route);
                    Require(Time.realtimeSinceStartup<deadline,"Timeout opening "+route);
                    await Task.Yield();
                }
                await Layout(route);
            }

            await Layout("desk");
            // Update must never see a running clock, even if a handler fails.
            int frame=Time.frameCount;
            try
            {
                ClockClick("Run");
                Require(speed>0 && speed==WheelRates[barGear] && barRun.text!="(Paused)","Run failed");
                ClockClick("Pause");
                Require(speed==0 && credit==0 && barRun.text=="(Paused)","Pause failed");
                Key(KeyCode.Space);
                Require(speed>0 && speed==WheelRates[barGear] && !spaceHeld,"Space failed to run");
                Key(KeyCode.Space);
                Require(speed==0 && credit==0 && !spaceHeld && barRun.text=="(Paused)" && frame==Time.frameCount,
                    "Space failed to pause in the same frame");
            }
            finally { Pause(); }
            Debug.Log("Earth buttons checked Run, Pause and Space in one frame");

            await NavigateButton("Market","markets");
            var market=actions;
            Key(KeyCode.H);
            await Layout("markets");
            Require(page.Q("campaign-help")!=null,"H failed to open help");
            Key(KeyCode.Escape);
            await Layout("markets");
            Require(page.Q("campaign-help")==null && actions==market,"Escape failed to restore Market");
            await NavigateButton("Budget","budget");
            await NavigateButton("Back","markets");
            await NavigateButton("Close","desk");
            Require(saved.SequenceEqual(slots.List().Select(s=>(s.Slot,s.SavedAt,s.Bytes))),"Save slots changed");
            Debug.Log("Earth buttons checked Market, H, Escape, Budget, Back and Close without advancing time or changing saves");
        }
    }
}

using System;
using System.IO;
using System.Linq;
using System.Threading.Tasks;
using Ledger.Simulation;
using UnityEngine;
using UnityEngine.UIElements;

namespace Ledger.Player
{
    public sealed partial class CampaignScreen
    {
        static void WelcomeBorder(VisualElement box, int width, Color colour)
        {
            var s = box.style;
            s.borderTopWidth = s.borderBottomWidth = s.borderLeftWidth = s.borderRightWidth = width;
            s.borderTopColor = s.borderBottomColor = s.borderLeftColor = s.borderRightColor = colour;
        }

        static VisualElement WelcomeLine(VisualElement owner, string icon, int size = 16)
        {
            var row = Row(owner);
            row.style.marginBottom = 0;
            row.style.flexWrap = Wrap.NoWrap;
            if (icon != null)
            {
                var image = Art(row,icon,size,size);
                if (image != null) image.style.marginRight = 6;
            }
            return row;
        }

        static Label WelcomeCopy(VisualElement owner, string icon, string copy, int size = 13, int imageSize = 16)
        {
            var label = Text(WelcomeLine(owner,icon,imageSize),copy,size);
            label.style.flexShrink = 1;
            label.style.marginTop = label.style.marginBottom = size > 14 ? 9 : 3;
            if (size > 14) label.style.unityFontStyleAndWeight = FontStyle.Bold;
            return label;
        }

        static Button WelcomeAction(VisualElement owner, string icon, string caption, Action action)
        {
            var button = Control(owner,caption,action);
            Enamel(button);
            button.style.minWidth = Mathf.Max(100,caption.Length*9+55);
            button.style.paddingLeft = 32;
            var image = Art(button,icon,18,18);
            if (image != null)
            {
                image.pickingMode = PickingMode.Ignore;
                image.style.position = Position.Absolute;
                image.style.left = 7;
            }
            return button;
        }

        ScrollView WelcomeFrame(bool title)
        {
            Pause();
            CloseAtlas();
            page.Clear();
            var frame = new VisualElement();
            page.Add(frame);
            frame.style.width = Length.Percent(94);
            frame.style.maxWidth = 1230;
            frame.style.flexGrow = 1;
            frame.style.minHeight = 0;
            frame.style.marginTop = frame.style.marginBottom = 14;
            WelcomeBorder(frame,3,new Color32(216,184,102,255));
            frame.style.backgroundColor = (Color)new Color32(43,44,38,255);
            var head = Row(frame);
            head.style.marginBottom = 0;
            head.style.paddingLeft = head.style.paddingRight = 12;
            head.style.minHeight = 70;
            head.style.backgroundImage = Lacquer();
            head.style.backgroundColor = (Color)new Color32(46,70,92,255);
            head.style.borderBottomColor = (Color)new Color32(125,97,40,255);
            head.style.borderBottomWidth = 2;
            if (!title) WelcomeAction(head,"ui-ic-back","Title",FrontPage);
            var caption = WelcomeLine(head,title ? "ui-ic-title" : "ui-rail-setup",30);
            caption.style.flexGrow = 1;
            caption.style.justifyContent = Justify.Center;
            var heading = Text(caption,title ? "Title" : "New game",26);
            heading.style.letterSpacing = 1.5f;
            heading.style.unityFontStyleAndWeight = FontStyle.Bold;
            DisplayButton(head);
            var scroll = new ScrollView();
            scroll.style.flexGrow = 1;
            scroll.style.minHeight = 0;
            frame.Add(scroll);
            var content = scroll.contentContainer.style;
            content.paddingTop = 12;
            content.paddingLeft = content.paddingRight = 14;
            content.paddingBottom = 16;
            return scroll;
        }

        static VisualElement WelcomeGroup(VisualElement owner, string icon, string caption)
        {
            var box = new GroupBox();
            owner.Add(box);
            WelcomeBorder(box,1,new Color32(169,180,191,180));
            box.style.marginTop = 11;
            box.style.paddingBottom = 6;
            box.style.paddingLeft = box.style.paddingRight = 10;
            var legend = WelcomeLine(box,icon);
            legend.style.alignSelf = Align.FlexStart;
            legend.style.backgroundColor = (Color)new Color32(43,44,38,255);
            legend.style.paddingLeft = legend.style.paddingRight = 5;
            legend.style.marginTop = -13;
            Text(legend,caption,13);
            return box;
        }

        static void WelcomeOption(VisualElement owner,string icon,string caption,bool selected,Action choose)
        {
            var option = new Button();
            owner.Add(option);
            Enamel(option);
            option.style.height = StyleKeyword.Auto;
            option.style.minHeight = 30;
            option.style.flexDirection = FlexDirection.Row;
            option.style.justifyContent = Justify.FlexStart;
            option.style.alignItems = Align.Center;
            Art(option,icon,19,19);
            var label = Text(option,caption,14);
            label.style.marginLeft = 8;
            label.style.marginTop = label.style.marginBottom = 1;
            label.style.unityTextAlign = TextAnchor.MiddleLeft;
            option.style.paddingTop = option.style.paddingBottom = 2;
            label.style.whiteSpace = WhiteSpace.Normal;
            label.style.flexBasis = 0;
            label.style.flexGrow = 1;
            label.pickingMode = PickingMode.Ignore;
            void Mark(Button b,bool active)
            {
                Edge(b,active ? Brass : new Color32(75,76,73,255),active?2:1);
                b.Q<Label>().style.color = active ? (Color)new Color32(255,218,141,255) : Paper;
            }
            Mark(option,selected);
            option.clicked += () => {
                foreach(var b in owner.Children().OfType<Button>()) Mark(b,b==option);
                choose();
            };
        }

        async void ResumeWelcome(ScrollView panel,Func<SaveEnvelope> read,string mapId,int chapter = 0)
        {
            panel.SetEnabled(false);
            try
            {
                var save = await Task.Run(read);
                if (this != null && panel.parent != null) Restore(save,mapId,chapter);
            }
            catch (Exception error)
            {
                panel.SetEnabled(true);
                Text(panel,error.Message);
            }
        }
    }
}

# python -B stage_goods.py <Unity source directory> <fresh campaign-preview directory>
import os,sys,subprocess
from pathlib import Path
unity,stage=map(lambda x:Path(x).resolve(strict=True),sys.argv[1:])
if (Path(os.environ["TEMP"])/os.environ["CODEX_THREAD_ID"]).resolve() not in stage.parents or not stage.name.startswith("Campaign-"):
    raise ValueError("Expected thread TEMP campaign-preview")
desk=stage/"Assets/Player/CampaignDesk.cs"
industry=stage/"Assets/Interface/Industry.cs"
def edit(s,a,b):
    if s.count(a)!=1: raise ValueError(a)
    return s.replace(a,b)
plate='var choose=new DropdownField(choices,index);'
ui=edit(industry.read_text(encoding='utf-8-sig'),plate,plate+' if(route=="good")choose.name="bench-picker-"+key;')
anchor="                    show(body,at);"
ui=edit(ui,anchor,anchor+'\n                    if(route=="good")body.name="bench-tab-"+at;')
subprocess.run([sys.executable,"-B",unity/"Parity/earth_trace.py",stage,"clean","Master"],check=True)
s=desk.read_text(encoding='utf-8-sig')
start=s.index('            if (Environment.GetEnvironmentVariable("CHECK_PLAY") is string folder)')
end=s.index('            if(isolatedEarthSlots && (!fresh ||',start)
s=s[:start]+'''            if(Environment.GetEnvironmentVariable("GOODS_CASE") is string mode){
                try{
                    Application.runInBackground=true;
                    if(!isolatedEarthSlots || !fresh || setup.Map!="earth1836" || nation!="usa" || seed!="1" || network || level!=1 ||
                       Screen.width!=3840 || Screen.height!=2160 || session.AutosaveEnabled)throw new Exception("Goods setup mismatch");
                    string arm=Environment.GetEnvironmentVariable("LEDGER_DISABLE_GOODS_REUSE");
                    if((arm!="0" && arm!="1") || session.ReuseGoods!=(arm=="0"))throw new Exception("Goods reuse arm mismatch");
                    await GoodsRun(mode);
                    Application.Quit(0);
                }catch(Exception ex){Debug.LogException(ex); Application.Quit(1);}
                return;
            }
'''+s[end:]
driver=r'''
        readonly System.Diagnostics.Stopwatch goodsTime=new System.Diagnostics.Stopwatch();
        readonly System.Collections.Generic.List<(double,int,string,long,int,int,bool)> goodsEvents=new System.Collections.Generic.List<(double,int,string,long,int,int,bool)>(32768);
        void GoodsEvent(string tag){
            goodsEvents.Add((goodsTime.Elapsed.TotalMilliseconds,Time.frameCount,tag,session.DisplayDay.Index,session.OrderVersion,session.GoodsHits,stepping));
        }
        long goodsLimit=long.MaxValue;
        int goodsTab,goodsShot;
        bool goodsFeedback;
        System.Collections.IEnumerator GoodsFrames(){
            var end=new WaitForEndOfFrame();
            while(goodsTime.IsRunning){
                yield return end;
                GoodsEvent("frame");
                if(goodsExpected!=null && !goodsFeedback && feedback?.panel!=null && feedback.visible &&
                   feedback.text=="Opening Goods…" && feedback.worldBound.Overlaps(page.worldBound)){
                    GoodsEvent("feedback");
                    goodsFeedback=true;
                }
                if(goodsExpected!=null && GoodsVisible(goodsExpected)){
                    GoodsEvent("visible-"+goodsExpected);
                    goodsExpected=null;
                }
            }
        }
        string goodsExpected;
        DropdownField GoodsChoice(string id)=>activeVisit?.content?.Q<DropdownField>("bench-picker-g-"+id);
        bool GoodsVisible(string id){
            var choice=GoodsChoice(id);
            var body=activeVisit?.content?.Q("bench-tab-"+goodsTab);
            return activeVisit?.route=="good" && activeVisit.selection?.Split('|')[0]==id &&
                body?.panel!=null && body.childCount>0 && body.visible && body.worldBound.Overlaps(page.worldBound) && choice!=null && choice.panel!=null && choice.visible && choice.enabledInHierarchy && choice.value==(id=="grain"?"Grain":"Potatoes") &&
                choice.worldBound.width>0 && choice.worldBound.height>0 && choice.worldBound.Overlaps(page.worldBound);
        }
        async Task GoodsRun(string mode){
            bool capture=mode=="capture",month=mode=="month" || mode=="month-closed";
            if(capture)mode="paused";
            if(month)mode=mode=="month"?"live":"closed";
            if(mode!="live" && mode!="paused" && mode!="closed")throw new Exception("Bad GOODS_CASE");
            for(int i=0;i<15;i++)await Task.Yield();
            goodsTime.Start();
            StartCoroutine(GoodsFrames());
            async Task Until(Func<bool> ready){
                double end=goodsTime.Elapsed.TotalSeconds+180;
                while(!ready()){
                    if(goodsTime.Elapsed.TotalSeconds>end)throw new Exception("Timeout "+mode+" "+goodsExpected+" "+openPanel);
                    await Task.Yield();
                }
            }
            async Task SelectGood(string id,Action action,string tag,int tab=1){
                goodsTab=tab;
                goodsFeedback=false;
                goodsExpected=id;
                GoodsEvent(tag);
                action();
                await Until(()=>goodsExpected==null && !busy && !NeedsReport() && GoodsVisible(id));
                GoodsEvent("settled-"+id);
                if(capture)await CaptureInterface(Path.Combine(Environment.GetEnvironmentVariable("CHECK_PLAY"),$"{++goodsShot:D2}-{tag}-{id}.png"));
            }
            void Tab(string name){
                var button=activeVisit.content.Query<Button>().ToList().First(x=>x.text==name);
                if(!button.enabledInHierarchy)throw new Exception("Disabled "+name);
                using var submit=NavigationSubmitEvent.GetPooled();
                submit.target=button;
                button.SendEvent(submit);
            }
            async Task Sequence(){
                await SelectGood("grain",()=>Navigate("good","grain"),"open");
                await SelectGood("potatoes",()=>GoodsChoice("grain").index=GoodsChoice("grain").choices.IndexOf("Potatoes"),"picker");
                await SelectGood("grain",()=>GoodsChoice("potatoes").index=GoodsChoice("potatoes").choices.IndexOf("Grain"),"picker-return");
                await SelectGood("potatoes",Back,"back");
                Desk();
                await Task.Yield();
                await SelectGood("grain",()=>Navigate("good","grain"),"reopen");
                await SelectGood("grain",()=>Tab("World overview"),"world",0);
                await SelectGood("grain",()=>Tab("Applications"),"applications",3);
                Desk();
                await Task.Yield();
            }
            GoodsEvent("begin-"+mode);
            if(month){
                goodsLimit=21;
                speed=double.PositiveInfinity;
                Refresh();
                await Until(()=>!busy && !stepping && session.DisplayDay.Index==goodsLimit);
                Pause();
                if(!new GameDate(session.DisplayDay.Week).MonthEnd)throw new Exception("Expected month-end");
                GoodsEvent("month-end");
            }
            for(int pass=0;pass<2;pass++){
                if(mode!="paused"){
                    goodsLimit=session.DisplayDay.Index+7;
                    speed=double.PositiveInfinity;
                    Refresh();
                    await Until(()=>stepping || session.DisplayDay.Index>=goodsLimit);
                    if(!stepping && mode!="closed")throw new Exception("Missed live step");
                }
                if(mode!="closed")await Sequence();
                if(mode!="paused"){
                    await Until(()=>!busy && !stepping && session.DisplayDay.Index==goodsLimit);
                    Pause();
                }
                if(pass==0){
                    int prior=session.OrderVersion;
                    GoodsEvent("build");
                    DirectBuild("construction");
                    await Until(()=>!busy && session.OrderVersion>prior);
                    GoodsEvent("ordered");
                }
            }
            GoodsEvent("done");
            goodsTime.Stop();
            if(!session.ReuseGoods && session.GoodsHits!=0)throw new Exception("Unexpected bypass hit");
            if(capture)return;
            var output=new System.Text.StringBuilder("ms,frame,event,day,orders,hits,stepping\n");
            foreach(var e in goodsEvents)output.AppendLine(FormattableString.Invariant($"{e.Item1:F4},{e.Item2},{e.Item3},{e.Item4},{e.Item5},{e.Item6},{e.Item7}"));
            File.WriteAllText(Path.Combine(Environment.GetEnvironmentVariable("CHECK_PLAY"),"goods.csv"),output.ToString());
            Debug.Log("Goods "+mode+" reuse="+session.ReuseGoods+" hash="+Ledger.Simulation.GameTables.HashText(session.Snapshot().Serialize()));
        }
'''
a='        void Update()'
s=edit(s,a,driver+a)
a='            if (speed == 0) return;'
s=edit(s,a,'            if(session.DisplayDay.Index>=goodsLimit)return;\n'+a)
for a,tag in [('view=await reportTask;','returned'),('show(view);','mounted')]:
    s=edit(s,a,a+' if(goodsTime.IsRunning)GoodsEvent("'+tag+'");')
desk.write_text(s,encoding='utf8')
industry.write_text(ui,encoding='utf8')

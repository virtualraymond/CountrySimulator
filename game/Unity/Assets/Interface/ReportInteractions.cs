using System;
using System.IO;
using System.Linq;
using System.Threading.Tasks;
using UnityEngine.UIElements;

namespace Ledger.Player
{
    public sealed partial class CampaignScreen
    {
        async Task CheckReportInteractions(Func<Button,Task> activate,Func<string,Task> pass,Func<string,Task> destination)
        {
            Button Named(string text)=>page.Query<Button>().ToList().FirstOrDefault(b=>b.text==text)
                ??throw new InvalidDataException("Report control missing: "+text);
            void Expect(string text){
                if(!page.Query<Label>().ToList().Any(l=>l.text?.Contains(text)==true))
                    throw new InvalidDataException("Expected report text: "+text);
            }

            Go("paths");
            await destination("paths");
            foreach(string set in new[]{"A","B"}){
                var button=Named("Choose set "+set);
                if(button.enabledInHierarchy||button.worldBound.width<100||button.worldBound.height<20)
                    throw new InvalidDataException("Closed path must have a legible, disabled choice: "+set);
            }
            Expect("The fork opens");
            await pass("reports-locked-choices");

            Go("verdict");
            await destination("verdict");
            await activate(Named("Standings"));
            Expect("Ranks appear after the first assessment");
            await pass("reports-unranked");
            await activate(Named("Scores"));
            await activate(Named("View national goals"));
            Expect("A completed goal is worth 25 points");
            await pass("reports-national-goals");
            await activate(Named("Risks"));
            await activate(Named("Open Assets"));
            await destination("budget");
            Expect("Interest rate");
            await pass("reports-assets");
            Go("verdict");
            await destination("verdict");
            await activate(Named("Open Interest Groups"));
            await destination("laws");

            Go("history");
            await destination("history");
            Expect("A trend appears after the first week");
            await activate(Named("Budget"));
            await destination("budget");
            // Money remembers the last tab across unmounts, including a trip through History.
            Expect("Interest rate");
            await pass("reports-budget-retained-assets");
            await activate(Named("Overview"));
            Expect("National Revenue");
            await pass("reports-budget-overview");
        }
    }
}

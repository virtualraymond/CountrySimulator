using System;
using System.Globalization;
using System.IO;
using Ledger.Simulation;
using Newtonsoft.Json.Linq;

var catalog=JArray.Parse(File.ReadAllText(Path.Combine(args[0],"catalog.json")));
var tables=new GameTables(File.ReadAllText(Path.Combine(args[0],"aurelith.json")),(string)catalog[0]["hash"]);
// Include small negative residuals from a run-down book, without changing the dividend rule.
void CheckSnapshot(double capital,double deposits,double loans,int noFail,bool expected)
{
    var bank=new BankMonth.Bank { Capital=capital,Deposits=deposits,Loans=loans,NoFail=noFail,
        Profit=new double[36],Speed=1,Par=1,Conf=60 };
    bool snapshot=BankMonth.NeedsHolders(bank,884);
    if(snapshot!=expected)throw new InvalidOperationException("Incorrect holder snapshot eligibility.");
    if(snapshot)bank.Holders=new (int,double)[]{(1,10),(2,10)};
    var result=BankMonth.Calculate(884,884,new[]{bank},Array.Empty<(int,int,double)>());
    if((result.Rows[0].Failure!=null)!=snapshot)
        throw new InvalidOperationException("Failure disagrees with holder snapshot.");
}
CheckSnapshot(0,-1e-10,-1e-10,884,true);
CheckSnapshot(0,-1e-10,-1e-10,885,false);
CheckSnapshot(0,0,-1e-10,884,false);
CheckSnapshot(0,-1e-10,0,884,false);
CheckSnapshot(-1,100,10,884,true);
CheckSnapshot(10,100,10,884,false);

string line;
while ((line=Console.ReadLine())!=null)
{
    var packet=GameTables.ReadJson(line);
    var result=BankMonth.Run(packet,tables);
    using var text=new StringWriter(CultureInfo.InvariantCulture);
    using var writer=new SaveWriter(text);
    result.WriteTo(writer);
    Console.WriteLine(text.ToString());
}

using System;
using System.Globalization;
using System.IO;
using Ledger.Simulation;
using Newtonsoft.Json.Linq;

// Exercise the native scratch path separately from the packet adapter below.
var buffers=new NativeClearing.Workspace();
var rows=new JArray(new JObject { ["cash"]=41.5 },new JObject());
buffers.ReadBalances(rows);
var cash=buffers.CurrentCash;
cash[1]=17;
rows[0]["cash"]=-2.75;
buffers.ReadBalances(rows);
if(cash!=buffers.CurrentCash || cash[0]!=-2.75 || cash[1]!=0 ||
   buffers.OpeningCash[0]!=-2.75 || buffers.OpeningCash[1]!=0 || cash==buffers.OpeningCash)
    throw new InvalidDataException("Building balances leaked across passes");
rows.RemoveAt(0);
buffers.ReadBalances(rows);
if(buffers.CurrentCash.Length!=1 || buffers.OpeningCash.Length!=1 || buffers.CurrentCash[0]!=0)
    throw new InvalidDataException("Building balances did not resize");

buffers.BeginConstruction(3);
var offers=buffers.ConstructionOffers;
var inputs=buffers.ConstructionInputs;
Array.Fill(offers,5.0);
buffers.BeginConstruction(1);
if(offers[0]!=0) throw new InvalidDataException("Unowned market inherited an offer");
offers[0]=7;
buffers.BeginConstruction(3);
if(offers!=buffers.ConstructionOffers || inputs!=buffers.ConstructionInputs ||
   offers[0]!=0 || offers[1]!=0 || offers[2]!=0)
    throw new InvalidDataException("National market inherited offers");

string line;
while ((line=Console.ReadLine())!=null)
{
    var packet=GameTables.ReadJson(line);
    var result=ServiceClearing.Run(packet);
    using var text=new StringWriter(CultureInfo.InvariantCulture);
    using var writer=new SaveWriter(text);
    result.WriteTo(writer);
    Console.WriteLine(text.ToString());
}

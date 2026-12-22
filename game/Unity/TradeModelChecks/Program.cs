using System;
using System.IO;
using System.Linq;
using System.Text;
using Ledger.Simulation;
using Ledger.Simulation.Markets;
using Newtonsoft.Json.Linq;

if(args.Length>3 && args[0]=="flat")return FlatCampaign.Run(args);
if(args.Length>1 && args[0]=="vectors")return TradeVectors.Run(args[1]);
if(args.Length>0 && args[0]=="run")return TradeCampaign.Run(args);
if(args.Length>4 && args[0]=="rules")return RuleAudit.Run(args);
if(args.Length>4 && args[0]=="reload")return TradeCampaign.Reload(args);
if(args.Length>4 && args[0]=="state")return SavedState.Run(args);
Console.Error.WriteLine("state CONTENT MAP WEEKS OUTPUT [SAVE] | vectors FILE | run CONTENT MAP SEED WEEKS MODE OUTPUT | rules CONTENT MAP SEED WEEKS | reload CONTENT MAP WEEKS MORE");
return 2;

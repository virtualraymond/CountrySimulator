using System.Collections.Generic;

namespace Ledger.Simulation
{
    // The prices, currencies and trade laws that one pass of merchants reads.
    // Arrays are borrowed from the world. A quote changes no state.
    public sealed class TradeBook
    {
        public const double MinimumMargin=.03;

        public int[] Nation;
        public double[] Expected,Par,OverseasPrice;
        public byte[] Agreements;
        public sbyte[] OverseasSide,Law,ImportLevel,ExportLevel,Union;
        public readonly HashSet<(int nation,int good)> Embargoes=new();
        public readonly HashSet<(int importer,int exporter,int good)> WarPoints=new();
        readonly int goods,nations;

        public TradeBook(int goods,int nations) { this.goods=goods; this.nations=nations; }

        public double SourcePrice(int src,int good)
        {
            if(src>=0)return Expected[src*goods+good];
            int i=(-1-src)*goods+good;
            return OverseasSide!=null && OverseasSide[i]==-1 ? OverseasPrice[i] : double.PositiveInfinity;
        }

        int LawOf(int n) => n<0 || Law==null ? 0 : Law[n];

        // The political tariff hook uses the bloc leader's law for outside
        // trade, and drops retaliation once the per-good order already covers it.
        public double ImportTariff(int importer,int exporter,int good)
        {
            if(importer==exporter || importer<0)return 0;
            if(Embargoes.Count!=0 && Embargoes.Contains((importer,good)))return -1;
            int law=LawOf(importer);
            int level=ImportLevel!=null ? ImportLevel[importer*goods+good] : law==0 ? 0 : 1;
            // Without a positive order or a war increment, every bloc
            // and treaty multiplier applies to zero. Preserve embargo above.
            if(level<=0 && WarPoints.Count==0)return 0;
            int leader=Union?[importer]??-1;
            bool internalTrade=leader>=0 && exporter>=0 && leader==Union[exporter];
            int effective=leader>=0 && !internalTrade ? LawOf(leader) : law;
            int agreement=exporter<0 || Agreements==null ? 0 : Agreements[importer*nations+exporter];
            double factor=internalTrade ? 0 : agreement switch { 1=>.7, 2=>.4, 3=>0, _=>1 };
            double war=level<2 && WarPoints.Count!=0 && WarPoints.Contains((importer,exporter,good)) ? .25 : 0;
            return Tariffs.TariffRate(importer,exporter,law,level,false,effective,factor,war);
        }
    }
}

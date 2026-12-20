using System;
using System.Collections.Generic;

namespace Ledger.RealEarth
{
    // One instance per campaign. Copy published values so reusing a producer's
    // arrays cannot change a displayed week or hide a subsequent difference.
    public sealed class EarthActivity
    {
        public const int Version=2;

        // Only the surrounding homes vary. The approved square and street
        // block remain fixed. Street, chapel and square exclusions leave 85 sites.
        public static int IndianapolisLots(double populationThousands)
        {
            if (double.IsNaN(populationThousands) || double.IsInfinity(populationThousands) || populationThousands<0)
                throw new ArgumentOutOfRangeException(nameof(populationThousands));
            return 25+(int)Math.Min(60,Math.Max(12,Math.Sqrt(populationThousands)*5.3));
        }
        public const int Stride=7;
        readonly float[] landscape,ports,rails;
        readonly List<int> states=new(),legs=new();
        public IReadOnlyList<int> DirtyStates {get;}
        public IReadOnlyList<int> DirtyLegs {get;}
        public int Week {get; private set;}=-1;
        public bool HasPorts {get; private set;}
        public bool HasRails {get; private set;}

        public EarthActivity(int stateCount,int legCount)
        {
            if(stateCount<1 || legCount<0)throw new ArgumentOutOfRangeException();
            landscape=new float[checked(stateCount*Stride)];
            ports=new float[stateCount];
            rails=new float[legCount];
            DirtyStates=states.AsReadOnly();
            DirtyLegs=legs.AsReadOnly();
        }

        public readonly struct State
        {
            // The legacy groups combine timber with farms and fishing with
            // public works. Never use these totals as employment or active traffic.
            public readonly float PopulationThousands,RuralLevels,PortLevels,MineLevels,
                IndustrialLevels,IndustrialOutput,OtherLevels;
            public readonly float? PortUsed;
            internal State(float[] data,int i,float? used)
            {
                PopulationThousands=data[i];
                RuralLevels=data[i+1];
                PortLevels=data[i+2];
                MineLevels=data[i+3];
                IndustrialLevels=data[i+4];
                IndustrialOutput=data[i+5];
                OtherLevels=data[i+6];
                PortUsed=used;
            }
        }

        public State this[int state]
        {
            get
            {
                if(Week<0)throw new InvalidOperationException("No published week");
                if((uint)state>=ports.Length)throw new ArgumentOutOfRangeException(nameof(state));
                return new State(landscape,state*Stride,HasPorts?ports[state]:null);
            }
        }

        public float? RailLevels(int leg)
        {
            if((uint)leg>=rails.Length)throw new ArgumentOutOfRangeException(nameof(leg));
            return HasRails?rails[leg]:null;
        }

        static bool Validate(float[] values,int expected,string name,bool optional)
        {
            if(optional && (values==null || values.Length==0))return false;
            if(values==null || values.Length!=expected)throw new ArgumentException("Wrong dimensions",name);
            foreach(float v in values)
                if(float.IsNaN(v) || float.IsInfinity(v))throw new ArgumentException("Nonfinite sample",name);
            return true;
        }

        public void Publish(int week,float[] stateValues,float[] atlasRails,float[] atlasPorts)
        {
            if(week<0)throw new ArgumentOutOfRangeException(nameof(week));
            Validate(stateValues,landscape.Length,nameof(stateValues),false);
            bool hasRails=Validate(atlasRails,rails.Length,nameof(atlasRails),true);
            bool hasPorts=Validate(atlasPorts,ports.Length,nameof(atlasPorts),true);
            // Validate all streams before changing any visible state. Allow
            // same-week corrections and full invalidation on a save rewind.
            bool reset=Week<0 || week<Week;
            states.Clear();
            legs.Clear();
            for(int s=0;s<ports.Length;s++)
            {
                bool changed=reset || HasPorts!=hasPorts || (hasPorts && ports[s]!=atlasPorts[s]);
                for(int i=s*Stride;i<(s+1)*Stride;i++)
                {
                    changed|=landscape[i]!=stateValues[i];
                    landscape[i]=stateValues[i];
                }
                if(hasPorts)ports[s]=atlasPorts[s];
                if(changed)states.Add(s);
            }
            for(int l=0;l<rails.Length;l++)
            {
                if(reset || HasRails!=hasRails || (hasRails && rails[l]!=atlasRails[l]))legs.Add(l);
                if(hasRails)rails[l]=atlasRails[l];
            }
            Week=week;
            HasPorts=hasPorts;
            HasRails=hasRails;
        }
    }
}

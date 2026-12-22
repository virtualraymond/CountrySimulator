using System;
using static System.Math;

namespace Ledger.RealEarth
{
    // Map coordinates are east and south in degrees. Screen coordinates start
    // at the top left of the unobstructed map viewport, in pixels.
    public sealed class EarthCamera
    {
        public const double FieldOfView = 32;
        // Equal cylindrical coordinates compress the north relative to its width.
        // A bounded meridional scale keeps both poles finite. Blend back to the
        // original settlement grid before streets are visible.
        const double AtlasWeight = .32, K = PI/80;
        static double Meridian(double y,double weight) => y + weight*(y-Sin(K*y)/K);
        static double Inverse(double value,double weight)
        {
            if (weight==0) return value;
            double y=value/(1+weight);
            for(int i=0;i<5;i++)
                y -= (Meridian(y,weight)-value)/(1+weight*(1-Cos(K*y)));
            return y;
        }
        static double Middle => (Meridian(-83.6341,AtlasWeight)+Meridian(58.4524,AtlasWeight))*.5;
        public static double AtlasSouth => Inverse(Middle,AtlasWeight);
        double weight;
        public double Ordinate(double y) => Meridian(y,weight);
        public double LatitudeAt(double ordinate) => Inverse(ordinate,weight);
        public double VerticalOffset(double y) => Ordinate(y)-Ordinate(South);
        double Surround => 1 - Ease(Limit((Zoom - 1)/.6,0,1));
        public double PaperCenter => Middle*Surround;
        public double PaperRadius => 98*Surround + Ordinate(85)*(1-Surround);
        static readonly double[] Angles = { 0, 0, 0, 2, 5, 9, 15, 23, 32, 39, 45 };
        public readonly struct Point
        {
            public readonly double X, Y;
            public Point(double x, double y) { X = x; Y = y; }
        }

        // The cut spans 187.36 W (Aleutians) through 11.40 W (Greenland).
        const double AmericasCenter = -99.4, AmericasRadius = 91;
        internal bool Americas { get; }
        public double X { get; private set; }
        public double South { get; private set; } = AtlasSouth;
        public double Width { get; private set; }
        public double Height { get; private set; }
        public double Zoom => Pow(2, octave);
        public double Scale => Min(Width / 366, Height / 203) * Zoom;
        public double Pitch { get; private set; }
        public double Distance => focal / Scale;
        internal Action<Point?> PointerMoved { get; set; }
        public bool ReducedMotion { get; set; }
        bool physical;
        double phase;
        public double TerrainMix => Ease(phase);
        internal Action<double> SurfaceChanged { get; set; }
        public bool Moving => flight || octave != goal || phase!=(physical?1:0);

        // The wheel moves the view by one eighth of an octave around the
        // transition. The style itself finishes on a clock even after input
        // stops. The small dead band prevents flicker under a resting finger.
        void Surface(double seconds,bool jump)
        {
            if(octave>=5.075)physical=true;
            else if(octave<=5.05)physical=false;
            double next=physical?1:0;
            if(!jump && !ReducedMotion)
                next=Limit(phase+Max(0,seconds)*(physical?7.5:-15),0,1);
            if(next==phase)return;
            phase=next;
            SurfaceChanged?.Invoke(TerrainMix);
        }
        public static double Wrap(double x) => x - 360 * Floor((x + 180) / 360);
        static double Limit(double x, double a, double b) => Max(a, Min(x, b));
        static double Ease(double t) => t * t * (3 - 2 * t);
        double focal, sin, cos, octave, goal, speed;
        bool flight;
        double elapsed, duration, from, routeZoom, dx, dy;
        Point anchor, pixel, origin, target;
        readonly Func<double, double, double> elevation;

        // Elevation is a stable world height in degrees, relative to sea level.
        public EarthCamera(double width, double height, Func<double, double, double> elevation = null, bool americas = false)
        {
            Americas = americas;
            if (americas) X = AmericasCenter;
            this.elevation = elevation ?? ((x, y) => 0);
            Resize(width, height);
        }

        public void Resize(double width, double height)
        {
            if (!(width > 0 && height > 0)) throw new ArgumentOutOfRangeException();
            Width = width;
            Height = height;
            focal = height / (2 * Tan(FieldOfView * PI / 360));
            UpdatePitch();
            Constrain();
            if (!flight && Moving) SetAnchor(new Point(width / 2, height / 2));
        }

        void UpdatePitch()
        {
            weight = AtlasWeight * (1 - Ease(Limit((octave - 3)/3, 0, 1)));
            int i = Min((int)octave, Angles.Length - 2);
            // Preserve pitch velocity across octave boundaries. A separate
            // ease at every stop made the camera hesitate on long zooms.
            double Slope(int j)
            {
                if(j<=0 || j>=Angles.Length-1)return 0;
                double a=Angles[j]-Angles[j-1],b=Angles[j+1]-Angles[j];
                return a*b<=0 ? 0 : 2*a*b/(a+b);
            }
            double t=Min(1,octave-i);
            Pitch=Angles[i]+(Angles[i+1]-Angles[i])*Ease(t)
                +t*(1-t)*((1-t)*Slope(i)-t*Slope(i+1));
            sin = Sin(Pitch * PI / 180);
            cos = Cos(Pitch * PI / 180);
        }

        void Constrain()
        {
            if (Americas)
            {
                double travel = Max(0, AmericasRadius - Width / (2 * Scale));
                X = AmericasCenter + Limit(Wrap(X - AmericasCenter), -travel, travel);
            }
            X = Wrap(X);
            double v = Height / (2 * focal);
            double north = v * Distance / (cos - v * sin);
            double south = v * Distance / (cos + v * sin);
            // At world fit both edges show the deliberate atlas surround.
            double lo=PaperCenter-PaperRadius+north, hi=PaperCenter+PaperRadius-south;
            // Keep the initial desk margin available while zooming. Clamping
            // to the middle of an oversized viewport would move the anchor.
            double margin=Max(0, Height/(2*Scale)-98/Zoom);
            double pos=Ordinate(South);
            if(pos<lo-margin || pos>hi+margin)
                South=LatitudeAt(Limit(pos,lo-margin,hi+margin));
        }

        public Point Project(Point p)
        {
            double h = elevation(p.X, p.Y), z = VerticalOffset(p.Y);
            double k = focal / (Distance - z * sin - h * cos);
            return new Point(Width / 2 + Wrap(p.X - X) * k, Height / 2 + (z * cos - h * sin) * k);
        }

        Point Offset(Point screen, double h)
        {
            double v = (screen.Y - Height / 2) / focal;
            double z = (v * Distance + h * (sin - v * cos)) / (cos + v * sin);
            return new Point((screen.X - Width / 2) * (Distance - z * sin - h * cos) / focal, z);
        }

        public Point Ground(Point screen)
        {
            var d = Offset(screen, 0);
            for (int i = 0; i < 8; i++)
            {
                var next = Offset(screen, elevation(Wrap(X + d.X), LatitudeAt(Ordinate(South) + d.Y)));
                if ((Abs(next.X - d.X) + Abs(next.Y - d.Y)) * Scale < .001) break;
                d = next;
            }
            return new Point(Wrap(X + d.X), LatitudeAt(Ordinate(South) + d.Y));
        }

        void SetAnchor(Point p) { pixel = p; anchor = Ground(p); }

        void Pin()
        {
            var d = Offset(pixel, elevation(anchor.X, anchor.Y));
            X = anchor.X - d.X;
            South = LatitudeAt(Ordinate(anchor.Y) - d.Y);
            Constrain();
        }

        public void Stop() { flight = false; speed = 0; goal = octave; }

        public void Wheel(Point p, double notches)
        {
            if (flight) Stop();
            SetAnchor(p);
            // Map wheel travel through a reversible finer band near 34x.
            double travel=goal+Limit(goal-4.75,0,.5);
            travel+=Limit(notches*.25,-1,1);
            goal=Limit(travel-Limit((travel-4.75)*.5,0,.5),0,14);
            if (speed * (goal - octave) <= 0) speed = 0;
            if (ReducedMotion) Advance(0);
        }

        public void Drag(Point previous, Point current, double pinchRatio = 1)
        {
            if (!(pinchRatio > 0)) throw new ArgumentOutOfRangeException(nameof(pinchRatio));
            Stop();
            SetAnchor(previous);
            pixel = current;
            octave = goal = Limit(octave + Log(pinchRatio, 2), 0, 14);
            UpdatePitch();
            Pin();
            Surface(0,false);
        }

        public void Focus(Point destination, double zoom, double seconds)
        {
            Stop();
            origin = new Point(X, South);
            target=destination;
            dx = Wrap(destination.X - X);
            dy = destination.Y - South;
            from = octave;
            goal = Log(Limit(zoom, 1, 16384), 2);
            double span = Max(Abs(dx), 2 * Abs(dy));
            routeZoom = Limit(Log(240 / Max(.001, span), 2), 0, Min(from, goal));
            duration = Max(.001, seconds);
            elapsed = 0;
            flight = true;
            if (ReducedMotion || seconds <= 0) { elapsed = duration; Advance(0); }
        }

        public void World() => Focus(new Point(Americas ? AmericasCenter : 0, AtlasSouth), 1, .9);

        public void Advance(double seconds)
        {
            if (!Moving) return;
            if(!flight && octave==goal){ Surface(seconds,false); return; }
            double dt = Limit(seconds, 0, .033);
            if (flight)
            {
                elapsed += dt;
                double t = ReducedMotion ? 1 : Min(1, elapsed / duration);
                double u = Ease(t);
                // Pull back only for journeys spanning more than one close-up.
                bool distant = routeZoom < Min(from, goal) - .5;
                octave = distant ? (t < .5 ? from + (routeZoom - from) * Ease(t * 2)
                    : routeZoom + (goal - routeZoom) * Ease(2 * t - 1)) : from + (goal - from) * u;
                double fraction = distant ? Ease(Limit((t - .24) / .52, 0, 1)) :
                    Abs(goal - from) < 1e-8 ? u : (1 - Pow(2, from - octave)) / (1 - Pow(2, from - goal));
                X = origin.X + dx * fraction;
                South = origin.Y + dy * fraction;
                if (t >= 1) { flight = false; octave = goal; X = target.X; South = target.Y; }
                UpdatePitch();
                Constrain();
                Surface(seconds,seconds==0 && !flight);
                return;
            }

            double error = octave - goal;
            bool fast = Abs(error) > .55;
            double omega = fast ? 30 : 40, limit = (fast ? 10 : 6) * dt;
            double b = speed + omega * error, decay = Exp(-omega * dt);
            double step = Limit((error + b * dt) * decay - error, -limit, limit);
            speed = (speed - omega * b * dt) * decay;
            if (ReducedMotion || Abs(error) < .0001 || (error + step) * error <= 0)
            {
                octave = goal;
                speed = 0;
            }
            else octave += step;
            UpdatePitch();
            Pin();
            Surface(seconds,false);
        }
    }
}

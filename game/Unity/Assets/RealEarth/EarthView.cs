using UnityEngine;

namespace Ledger.RealEarth
{
    // Bound explicitly by the Real Earth screen. Never change another map's camera.
    public sealed class EarthView : MonoBehaviour
    {
        // Keep terrain and the active street inside the normal real-time shadow distance.
        public const float UnitsPerPixel=.01f;
        Camera map;
        internal System.Action<double> Refresh;
        void LateUpdate()=>Refresh?.Invoke(Time.unscaledDeltaTime);
        public EarthCamera State { get; private set; }

        public void Bind(Camera target, EarthCamera state)
        {
            map = target;
            State = state;
            Apply();
        }

        public Vector3 Local(double east, double south, double elevation)
        {
            // Unity's forward axis points north when the camera looks down.
            double k = State.Scale * UnitsPerPixel;
            return new Vector3((float)(EarthCamera.Wrap(east - State.X) * k),
                (float)(elevation * k), (float)(-State.VerticalOffset(south) * k));
        }

        // Call after handling UI Toolkit pointer events and before placing the scene.
        public void Apply()
        {
            map.orthographic = false;
            map.fieldOfView = (float)EarthCamera.FieldOfView;
            map.aspect = (float)(State.Width / State.Height);
            float distance = (float)(State.Distance * State.Scale * UnitsPerPixel);
            map.nearClipPlane = distance * .01f;
            map.farClipPlane = distance * 4;
            var rotation = Quaternion.Euler(90 - (float)State.Pitch, 0, 0);
            map.transform.SetPositionAndRotation(rotation * Vector3.back * distance, rotation);
        }
    }
}

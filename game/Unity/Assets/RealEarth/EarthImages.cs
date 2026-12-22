using System;
using System.IO;
using System.Runtime.InteropServices;
using UnityEngine;

namespace Ledger.RealEarth
{
    // Read the same files as the browser. No re-encoding, downloads or package-specific copies.
    public static class EarthImages
    {
        public static Texture2D Png(string path, bool linear=false)
        {
            var tex = new Texture2D(2,2,TextureFormat.RGBA32,!linear,linear);
            if (tex.LoadImage(File.ReadAllBytes(path))) return tex;
            UnityEngine.Object.DestroyImmediate(tex);
            throw new InvalidDataException(path);
        }

#if UNITY_EDITOR_WIN || UNITY_STANDALONE_WIN
        [DllImport("ole32.dll")] static extern int CoInitializeEx(IntPtr reserved,uint flags);
        [DllImport("ole32.dll")] static extern void CoUninitialize();
        const string Wic = "WindowsCodecs.dll";
        [DllImport(Wic)] static extern int WICCreateImagingFactory_Proxy(uint version,out IntPtr factory);
        // Call the documented IWICImagingFactory, IWICBitmapDecoder and IWICBitmapSource
        // interfaces directly. The Unity Mono player does not provide COM activation.
        static T Method<T>(IntPtr obj,int slot) where T:Delegate =>
            Marshal.GetDelegateForFunctionPointer<T>(Marshal.ReadIntPtr(Marshal.ReadIntPtr(obj),slot*IntPtr.Size));
        [UnmanagedFunctionPointer(CallingConvention.StdCall,CharSet=CharSet.Unicode)]
        delegate int Open(IntPtr factory,[MarshalAs(UnmanagedType.LPWStr)] string file,IntPtr vendor,
            uint access,uint cache,out IntPtr decoder);
        delegate int Frame(IntPtr decoder,uint index,out IntPtr frame);
        [DllImport(Wic)] static extern int WICConvertBitmapSource(ref Guid format,IntPtr frame,out IntPtr source);
        delegate int Size(IntPtr source,out uint width,out uint height);
        delegate int Copy(IntPtr source,IntPtr rect,uint stride,
            uint length,[Out] byte[] data);
#endif
        internal static void Release(Texture2D texture)
        {
            if(!texture)return;
            if(Application.isPlaying)UnityEngine.Object.Destroy(texture);
            else UnityEngine.Object.DestroyImmediate(texture);
        }

        internal static Texture2D Upload<T>(int width,int height,TextureFormat format,
            T[] pixels,bool mipmaps,bool linear,bool clampV,FilterMode filter) where T:struct
        {
            // The createUninitialized overload skips initialization and the initial upload.
            var texture=new Texture2D(width,height,format,mipmaps?-1:1,linear,true);
            try
            {
                texture.SetPixelData(pixels,0);
                texture.filterMode=filter;
                if(clampV)texture.wrapModeV=TextureWrapMode.Clamp;
                texture.Apply(mipmaps,true);
                return texture;
            }
            catch
            {
                Release(texture);
                throw;
            }
        }

        internal static Texture2D Surface(byte[] pixels) =>
            Upload(4096,1934,TextureFormat.RGBA32,pixels,true,true,true,FilterMode.Bilinear);

        internal sealed class StreetImage
        {
            internal readonly int Width,Height;
            internal readonly byte[] Pixels;

            internal StreetImage(int width,int height,byte[] pixels)
            {
                Width=width;
                Height=height;
                Pixels=pixels;
            }

            internal Texture2D Upload() =>
                EarthImages.Upload(Width,Height,TextureFormat.RGBA32,Pixels,true,false,false,FilterMode.Bilinear);
        }

        internal static StreetImage ReadStreet(string path)
        {
            var header=new byte[24];
            using(var stream=File.OpenRead(path))
            {
                int offset=0;
                while(offset<header.Length)
                {
                    int count=stream.Read(header,offset,header.Length-offset);
                    if(count==0)throw new InvalidDataException(path);
                    offset+=count;
                }
            }
            int BigEndian(int p)=>(header[p]<<24)|(header[p+1]<<16)|(header[p+2]<<8)|header[p+3];
            if(BigEndian(0)!=unchecked((int)0x89504e47) || BigEndian(4)!=0x0d0a1a0a ||
                BigEndian(8)!=13 || BigEndian(12)!=0x49484452)
                throw new InvalidDataException(path);
            int width=BigEndian(16),height=BigEndian(20);
            if(width<=0 || height<=0 || (long)width*height>int.MaxValue/4)
                throw new InvalidDataException(path);
            var pixels=Decode(path,width,height);
            int stride=width*4;
            var row=new byte[stride];
            for(int y=0;y<height/2;y++)
            {
                int top=y*stride,bottom=(height-1-y)*stride;
                Buffer.BlockCopy(pixels,top,row,0,stride);
                Buffer.BlockCopy(pixels,bottom,pixels,top,stride);
                Buffer.BlockCopy(row,0,pixels,bottom,stride);
            }
            return new StreetImage(width,height,pixels);
        }

        // WIC can decode both formats on workers. Keep Unity API calls and
        // texture uploads on the main thread.
        internal static byte[] Decode(string path,int width=4096,int height=1934,bool gray=false)
        {
#if UNITY_EDITOR_WIN || UNITY_STANDALONE_WIN
            // Windows Imaging Component supplies the installed WebP decoder.
            IntPtr factory=IntPtr.Zero,decoder=IntPtr.Zero,frame=IntPtr.Zero,source=IntPtr.Zero;
            int hr=CoInitializeEx(IntPtr.Zero,0);
            if(hr<0 && hr!=unchecked((int)0x80010106))Marshal.ThrowExceptionForHR(hr);
            try
            {
                var format=new Guid(gray?"6fddc324-4e03-4bfe-b185-3d77768dc908":"f5c7ad2d-6a8d-43dd-a7a8-a29935261ae9");
                Marshal.ThrowExceptionForHR(WICCreateImagingFactory_Proxy(0x236,out factory));
                Marshal.ThrowExceptionForHR(Method<Open>(factory,3)(factory,
                    Path.GetFullPath(path),IntPtr.Zero,0x80000000,0,out decoder));
                Marshal.ThrowExceptionForHR(Method<Frame>(decoder,13)(decoder,0,out frame));
                Marshal.ThrowExceptionForHR(WICConvertBitmapSource(ref format,frame,out source));
                Marshal.ThrowExceptionForHR(Method<Size>(source,3)(source,out var w,out var h));
                if(w!=width || h!=height)throw new InvalidDataException(path);
                uint stride=gray?w:w*4;
                var pixels=new byte[stride*h];
                Marshal.ThrowExceptionForHR(Method<Copy>(source,7)(source,IntPtr.Zero,stride,
                    (uint)pixels.Length,pixels));
                return pixels;
            }
            finally
            {
                if(source!=IntPtr.Zero)Marshal.Release(source);
                if(frame!=IntPtr.Zero)Marshal.Release(frame);
                if(decoder!=IntPtr.Zero)Marshal.Release(decoder);
                if(factory!=IntPtr.Zero)Marshal.Release(factory);
                if(hr>=0)CoUninitialize();
            }
#else
            throw new PlatformNotSupportedException("Real Earth requires Windows WebP decoding.");
#endif
        }
    }
}

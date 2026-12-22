using System;
using System.Collections.Generic;
using System.IO;
using System.Text;
using Newtonsoft.Json.Linq;
using UnityEngine;
using Object = UnityEngine.Object;

namespace Ledger.RealEarth
{
    // Reader for the four packed meshes exported by tools/earth-street.py.
    // It intentionally accepts neither external buffers nor arbitrary scenes.
    internal sealed partial class Indianapolis : IDisposable
    {
        readonly List<Object> owned = new List<Object>();
        readonly GameObject model;
        readonly List<Material> materials=new List<Material>();
        public Texture2D Ground { get; }
        public Texture2D Masonry { get; }
        const string Digest="0244B7835D08D075D7E440F00D6C97128913BE2B83756AFEB737915B53F9A534";
        T Own<T>(T item) where T:Object { owned.Add(item); return item; }

        internal sealed class Piece
        {
            internal string Name;
            internal Vector3[] Points,Normals;
            internal Color[] Colors;
            internal Vector2[] UV;
            internal int[] Indices;
        }

        internal static List<Piece> Read(string folder)
        {
            var pieces=new List<Piece>();
            {
                var bytes=File.ReadAllBytes(Path.Combine(folder,"indy.glb"));
                using var sha=System.Security.Cryptography.SHA256.Create();
                if(BitConverter.ToString(sha.ComputeHash(bytes)).Replace("-","")!=Digest)
                    throw new InvalidDataException("Unrecognized Indianapolis model version");
                int size=BitConverter.ToInt32(bytes,12), start=28+size;
                var gltf=JObject.Parse(Encoding.UTF8.GetString(bytes,20,size));
                foreach(var mesh in gltf["meshes"])
                {
                    string name=(string)mesh["name"];
                    var primitive=mesh["primitives"][0];
                    var attrs=primitive["attributes"];
                    JToken Access(JToken id)=>gltf["accessors"][(int)id];
                    int Count(JToken id)=>(int)Access(id)["count"];
                    int Offset(JToken id)=>start+(int)gltf["bufferViews"][(int)Access(id)["bufferView"]]["byteOffset"];
                    float Float(int p)=>BitConverter.ToSingle(bytes,p);
                    float Channel(int p)=>BitConverter.ToUInt16(bytes,p)/65535f;
                    Vector3 Vector(int p)=>new Vector3(Float(p),Float(p+4),-Float(p+8));
                    int n=Count(attrs["POSITION"]);
                    var points=new Vector3[n];
                    var normals=new Vector3[n];
                    var colors=new Color[n];
                    var uv=new Vector2[n];
                    int position=Offset(attrs["POSITION"]),normal=Offset(attrs["NORMAL"]),color=Offset(attrs["COLOR_0"]);
                    int tex=attrs["TEXCOORD_0"]==null?0:Offset(attrs["TEXCOORD_0"]);
                    for(int i=0;i<n;i++,position+=12,normal+=12,color+=8)
                    {
                        points[i]=Vector(position);
                        normals[i]=Vector(normal);
                        colors[i]=new Color(Channel(color),Channel(color+2),Channel(color+4),1);
                        if(tex!=0)uv[i]=new Vector2(Float(tex+8*i),1-Float(tex+8*i+4));
                    }
                    int offset=Offset(primitive["indices"]);
                    int[] indices=new int[Count(primitive["indices"])];
                    for(int j=0;j<indices.Length;j+=3,offset+=6)
                    {
                        indices[j]=BitConverter.ToUInt16(bytes,offset);
                        indices[j+1]=BitConverter.ToUInt16(bytes,offset+4);
                        indices[j+2]=BitConverter.ToUInt16(bytes,offset+2);
                    }
                    pieces.Add(new Piece {
                        Name=name,Points=points,Normals=normals,Colors=colors,UV=uv,Indices=indices
                    });
                }
            }
            return pieces;
        }

        internal Indianapolis(EarthPackage package,Transform parent,double population)
        {
            model=Own(new GameObject("Indianapolis street"));
            model.transform.SetParent(parent,false);
            try
            {
                if(package.StreetError!=null)throw new InvalidDataException(package.StreetError);
                var masonry=Masonry=Own(package.Take("masonry"));
                var surfaces=Ground=Own(package.Take("ground"));
                var shader=Resources.Load<Shader>("EarthBlock");
                Town(masonry,shader,population,package.Town,package.Lots);
                package.Town=null;
                foreach(var data in package.Pieces)
                {
                    string name=data.Name;
                    var geometry=Own(new Mesh {name=name});
                    geometry.vertices=data.Points;
                    geometry.normals=data.Normals;
                    geometry.colors=data.Colors;
                    geometry.uv=data.UV;
                    geometry.triangles=data.Indices;
                    geometry.UploadMeshData(true);
                    var piece=new GameObject(name,typeof(MeshFilter),typeof(MeshRenderer));
                    piece.transform.SetParent(model.transform,false);
                    piece.GetComponent<MeshFilter>().sharedMesh=geometry;
                    var mat=Own(new Material(shader));
                    materials.Add(mat);
                    if(name=="Masonry")mat.mainTexture=masonry;
                    if(name=="Surfaces")mat.mainTexture=surfaces;
                    if(name=="Foliage")mat.SetFloat("_Foliage",1);
                    piece.GetComponent<MeshRenderer>().sharedMaterial=mat;
                }
            }
            catch { Dispose();throw; }
        }

        public void Position(Vector3 center,float scale,float visibility)
        {
            model.SetActive(true);
            foreach(var material in materials)material.SetFloat("_Visibility",visibility);
            model.transform.localPosition=center;
            model.transform.localRotation=Quaternion.Euler(0,(riverfront?-.264f:.31f)*Mathf.Rad2Deg,0);
            model.transform.localScale=Vector3.one*scale;
        }
        public bool Visible=>model.activeSelf;
        public void Hide()=>model.SetActive(false);
        public void Dispose()
        {
            foreach(var value in owned)
                if(value)
                {
                    if(Application.isPlaying)Object.Destroy(value);
                    else Object.DestroyImmediate(value);
                }
            owned.Clear();
        }
    }
}

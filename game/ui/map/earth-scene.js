import * as T from './earth-engine.js';
import { height, random, wrap, clamp } from './earth-paint.js';

// Orthographic camera. A world unit is one projected degree, with south along +Z.
export function sceneFor(canvas, world, schedule, signal) {
  const renderer = new T.WebGLRenderer({
    canvas,
    antialias: true,
    alpha: true,
    powerPreference: 'high-performance',
  });
  const scene = new T.Scene(),
    cam = new T.OrthographicCamera(-1, 1, 1, -1, 0.1, 1000);
  const sun = new T.DirectionalLight(0xffedc9, 2.2);
  sun.position.set(-5, 9, -4);
  const bounce = new T.DirectionalLight(0xfff0da, 0);
  bounce.position.set(3, 2, 6);
  scene.add(sun, bounce, new T.AmbientLight(0xdce9ff, 1.65));
  const grid = new T.PlaneGeometry(1, 1, 128, 96);
  grid.rotateX(-Math.PI / 2);
  const texture = new T.CanvasTexture(world.sheet);
  // Keep rapidly changing canvas uploads in native RGBA. Decode in the
  // fragment shader so ANGLE need not convert a full sRGB texture on refresh.
  texture.minFilter = T.LinearFilter;
  texture.generateMipmaps = false;
  const ground = new T.Mesh(grid, new T.MeshBasicMaterial({ map: texture }));
  // Blend the co-registered sheets in linear light while the camera keeps moving.
  const terrain = new T.CanvasTexture(world.terrain);
  terrain.minFilter = T.LinearFilter;
  terrain.generateMipmaps = false;
  const surface = { value: texture },
    mix = { value: 0 };
  ground.material.onBeforeCompile = (shader) => {
    shader.uniforms.reliefSheet = surface;
    shader.uniforms.reliefWeight = mix;
    shader.fragmentShader =
      'uniform sampler2D reliefSheet; uniform float reliefWeight;\n' +
      shader.fragmentShader.replace(
        '#include <map_fragment>',
        `#include <map_fragment>
        diffuseColor=sRGBTransferEOTF(diffuseColor);
        if(reliefWeight>0.0) diffuseColor=mix(diffuseColor,sRGBTransferEOTF(texture2D(reliefSheet,vMapUv)),reliefWeight);`,
      );
  };
  const atlasMaterial = ground.material;
  const meadow = new T.MeshLambertMaterial({ map: texture });
  // Sample at fixed ground positions so grass doesn't slide as tiles are replaced.
  const noise = new T.CanvasTexture(world.grain);
  const origin = { value: [0, 0] };
  const townCenter = { value: [0, 0] },
    hasSurfaces = { value: 0 };
  const surfaces = new T.CanvasTexture(document.createElement('canvas'));
  surfaces.flipY = false;
  surfaces.colorSpace = T.SRGBColorSpace;
  meadow.onBeforeCompile = (shader) => {
    shader.uniforms.soil = { value: noise };
    shader.uniforms.grassOrigin = origin;
    shader.uniforms.townCenter = townCenter;
    shader.uniforms.hasSurfaces = hasSurfaces;
    shader.uniforms.surfaces = { value: surfaces };
    shader.vertexShader =
      'varying vec2 offsetXZ;\n' +
      shader.vertexShader.replace(
        '#include <begin_vertex>',
        '#include <begin_vertex>\n offsetXZ=position.xz;',
      );
    shader.fragmentShader =
      'varying vec2 offsetXZ; uniform vec2 grassOrigin,townCenter; uniform sampler2D soil,surfaces; uniform float hasSurfaces;\n' +
      shader.fragmentShader.replace(
        '#include <map_fragment>',
        `#include <map_fragment>
      diffuseColor=sRGBTransferEOTF(diffuseColor);
      vec2 p=grassOrigin+offsetXZ;
      float broad = texture2D(soil,fract(p*.37)).r-.5;
      float tufts = texture2D(soil,fract(p*4.44)).r-.5;
      float grit = texture2D(soil,fract(p*43.0)).r-.5;
      float groundCover=smoothstep(.0,.05,diffuseColor.g-diffuseColor.r);
      vec3 grass=diffuseColor.rgb*(1.+.32*broad+.46*tufts+.42*grit);
      grass+=vec3(.055,.019,-.005)*smoothstep(.13,.5,broad+tufts*.42);
      diffuseColor.rgb=mix(diffuseColor.rgb,grass,groundCover);
      if(hasSurfaces>.5){
        // Inverse rotation of the street grid, in 10 metre units.
        vec2 q=mat2(.952334,-.305059,.305059,.952334)*(offsetXZ-townCenter)/.0048;
        vec2 uv=abs(fract(q/1.34)*2.-1.)*.48+.01;
        vec3 sod=texture2D(surfaces,uv).rgb;
        vec3 track=texture2D(surfaces,uv+vec2(.5,0.)).rgb;
        vec2 r=abs(q);
        float crossStreet=max(abs(abs(r.y-4.875)-1.625),r.x-8.);
        float lane=max(abs(r.x-4.8),r.y-6.5);
        float avenue=min(max(r.x-.06,r.y-8.),max(r.y-.08,r.x-10.));
        float verge=min(avenue,min(lane,crossStreet));
        float wheel=1.-smoothstep(.009,.03,abs(verge-.058));
        float broken=verge+grit*.033+tufts*.053+broad*.036;
        float path=1.-smoothstep(.086,.214,broken);
        vec3 turf=grass*(.67+1.8*sod.g)+sod*vec3(.23,.11,.14);
        float blend=1.-smoothstep(10.,17.,length(q));
        diffuseColor.rgb=mix(diffuseColor.rgb,turf,groundCover*blend);
        diffuseColor.rgb=mix(diffuseColor.rgb,track*(.81-.14*wheel+.19*grit),path);
      }`,
      );
  };
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.autoUpdate = false;
  sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, {
    left: -0.18,
    right: 0.18,
    top: 0.18,
    bottom: -0.18,
    near: 0.1,
    far: 20,
  });
  sun.shadow.camera.updateProjectionMatrix();
  sun.shadow.bias = -0.000012;
  sun.shadow.normalBias = 0.00006;
  scene.add(ground);
  // Break the spherical silhouettes into sunlit clusters of leaves.
  const crown = new T.IcosahedronGeometry(0.55, 3);
  const branches = crown.attributes.position;
  for (let i = 0; i < branches.count; i++) {
    const x = branches.getX(i),
      y = branches.getY(i),
      z = branches.getZ(i);
    const r =
      1 + 0.14 * Math.sin(x * 34 + y * 16) * Math.cos(y * 21 + z * 27) + 0.07 * Math.sin(y * 56 + z * 18);
    branches.setXYZ(i, x * r, y * r, z * r);
  }
  crown.computeVertexNormals();
  // Collapse the upper four corners into a ridge for a pitched roof.
  const gable = new T.BoxGeometry();
  const vertices = gable.attributes.position;
  for (let i = 0; i < vertices.count; i++) if (vertices.getY(i) > 0) vertices.setZ(i, 0);
  gable.computeVertexNormals();
  // UV islands inset to avoid bleeding between the four surface samples.
  const swatch = document.createElement('canvas');
  const atlas = new T.CanvasTexture(swatch);
  let loadedBlock;
  atlas.colorSpace = T.SRGBColorSpace;
  function textured(geometry, index) {
    const uv = geometry.attributes.uv;
    for (let i = 0; i < uv.count; i++)
      uv.setXY(
        i,
        (index % 2) * 0.5 + 0.01 + 0.48 * uv.getX(i),
        (index < 2 ? 0.5 : 0) + 0.01 + 0.48 * uv.getY(i),
      );
    return geometry;
  }
  const shapes = [
    new T.BoxGeometry(),
    new T.ConeGeometry(0.73, 1, 4),
    new T.IcosahedronGeometry(0.55, 0),
    new T.ConeGeometry(0.52, 1, 7),
    gable,
    crown,
    textured(new T.BoxGeometry(), 0),
    textured(gable.clone(), 1),
    textured(new T.BoxGeometry(), 2),
    textured(new T.BoxGeometry(), 3),
  ];
  const groups = shapes.map((geo, i) => {
    const mesh = new T.InstancedMesh(geo, new T.MeshLambertMaterial(), i >= 6 ? 512 : 18000);
    mesh.frustumCulled = false;
    scene.add(mesh);
    return mesh;
  });
  const obj = new T.Object3D(),
    col = new T.Color();
  function box(kind, x, z, y, w, h, d, color, angle = 0) {
    const m = groups[kind];
    if (m.count >= m.instanceMatrix.count) return;
    obj.position.set(x, y + h / 2, z);
    obj.scale.set(w, h, d);
    obj.rotation.set(0, angle, 0);
    obj.updateMatrix();
    m.setMatrixAt(m.count, obj.matrix);
    m.setColorAt(m.count++, col.set(color));
  }
  // Each facade has its own foundation, window reveals, trim and roof furniture.
  function streetBlock(lot, oak) {
    const rand = random(183612);
    const wood = '#8a5d39',
      cream = '#f5deb2',
      iron = '#343739',
      pine = '#37524a';
    function opening(build, x, z, y, w, h, door = false) {
      const trim = door ? wood : cream;
      // Project the casing beyond the glazing to leave the glass in shade.
      build(0, x, z + 0.005, y, w, h, 0.018, door ? '#51312a' : '#20303b');
      build(0, x, z + 0.016, y + 0.014, w - 0.028, h - 0.028, 0.008, door ? '#754531' : '#486577');
      for (const sign of [-1, 1]) {
        build(0, x + (sign * w) / 2, z + 0.027, y - 0.012, 0.022, h + 0.04, 0.057, trim);
        if (!door) {
          build(0, x + sign * (w / 2 + 0.055), z + 0.014, y, 0.076, h, 0.029, pine);
          for (let k = 0; k < 4; k++)
            build(
              0,
              x + sign * (w / 2 + 0.055),
              z + 0.031,
              y + 0.045 + k * h * 0.235,
              0.069,
              0.009,
              0.009,
              '#597461',
            );
        }
      }
      build(0, x, z + 0.03, y + h, w + 0.089, 0.036, 0.075, cream);
      build(0, x, z + 0.035, y - 0.018, w + 0.06, 0.025, 0.082, '#d3bc97');
      if (door) {
        for (const j of [0, 1])
          build(0, x, z + 0.023, y + 0.042 + 0.192 * j, w * 0.73, 0.144, 0.018, '#492e27');
        build(2, x + w * 0.32, z + 0.046, y + h * 0.47, 0.021, 0.021, 0.025, '#f7bd62');
      } else {
        build(0, x, z + 0.023, y, 0.012, h, 0.018, cream);
        for (const frac of [0.33, 0.66]) build(0, x, z + 0.023, y + h * frac, w, 0.012, 0.018, cream);
      }
    }
    // Three different lots fronting the south side of the square.
    for (const [i, x, width, depth, stories] of [
      [0, -3.95, 1.28, 1.08, 2],
      [1, -2.42, 1.24, 0.92, 1],
      [2, -0.91, 1.12, 1.02, 2],
    ]) {
      const z = i === 1 ? 2.0 : 2.11,
        build = lot(x, z),
        front = depth / 2;
      const floor = 0.135,
        eaves = floor + 0.595 * stories,
        roof = i === 1 ? '#f4b585' : '#f1f6ff';
      build(9, 0, 0, 0.038, width + 0.09, 0.109, depth + 0.09, '#a39c8d');
      build(i === 1 ? 8 : 6, 0, 0, floor, width, eaves - floor, depth, i === 2 ? '#d49c89' : '#fff8ec');
      for (let j = 0; j < stories; j++) {
        const base = floor + 0.595 * j;
        for (const side of [-1, 1]) opening(build, side * width * 0.32, front, base + 0.113, 0.148, 0.312);
        opening(build, 0, front, base + (j ? 0.113 : 0), j ? 0.146 : 0.22, j ? 0.312 : 0.47, !j);
        for (const side of [-1, 1])
          for (const dz of [-0.24, 0.18]) {
            build(0, side * (width / 2 + 0.012), dz, base + 0.126, 0.023, 0.29, 0.157, '#243945');
            build(0, side * (width / 2 + 0.026), dz, base + 0.109, 0.04, 0.021, 0.205, cream);
            build(0, side * (width / 2 + 0.026), dz, base + 0.42, 0.04, 0.038, 0.205, cream);
            build(0, side * (width / 2 + 0.029), dz, base + 0.12, 0.016, 0.3, 0.012, cream);
          }
      }
      build(0, 0, 0, eaves - 0.065, width + 0.055, 0.058, depth + 0.05, cream);
      build(7, 0, 0, eaves, width + 0.143, 0.44, depth + 0.144, roof);
      build(0, 0, 0, eaves + 0.425, width + 0.155, 0.039, 0.05, '#504f4b');
      for (const sign of [-1, 1]) {
        build(0, 0, sign * (front + 0.056), eaves - 0.026, width + 0.16, 0.036, 0.043, iron);
        build(0, sign * (width * 0.5 - 0.028), front + 0.027, floor, 0.028, eaves - floor, 0.037, iron);
        if (i !== 1 || sign === -1) {
          const cx = sign * (width / 2 - 0.134);
          build(6, cx, -0.08, eaves + 0.11, 0.152, 0.53, 0.163, '#dc997b');
          build(0, cx, -0.08, eaves + 0.63, 0.19, 0.047, 0.197, '#b78f70');
          build(0, cx, -0.08, eaves + 0.675, 0.109, 0.074, 0.118, '#643e34');
          build(0, cx, -0.08, eaves + 0.75, 0.068, 0.006, 0.073, '#282326');
        }
      }
      if (i !== 2) {
        // Dormers project out from the main slate slopes.
        for (const side of [-1, 1]) {
          const dx = side * width * 0.205;
          build(8, dx, front * 0.48, eaves + 0.075, 0.205, 0.245, 0.276, '#ecdab6');
          build(7, dx, front * 0.48, eaves + 0.32, 0.32, 0.115, 0.25, '#c4d6dd', Math.PI / 2);
          build(0, dx, front * 0.48 + 0.14, eaves + 0.155, 0.121, 0.14, 0.015, '#344e5c');
          build(0, dx, front * 0.48 + 0.152, eaves + 0.15, 0.013, 0.15, 0.01, cream);
        }
      }
      const span = i === 1 ? width + 0.08 : width * 0.67;
      for (let j = 0; j < 7; j++)
        build(0, 0, front + 0.029 + j * 0.048, 0.092, span, 0.045, 0.046, j % 2 ? wood : '#a47b58');
      for (const sign of [-1, 1]) {
        const cx = sign * (span / 2 - 0.047);
        build(0, cx, front + 0.278, 0.137, 0.045, 0.495, 0.047, cream);
        build(0, cx, front + 0.278, 0.132, 0.081, 0.112, 0.084, '#cbab80');
        build(0, cx, front + 0.278, 0.561, 0.085, 0.066, 0.087, cream);
      }
      build(0, 0, front + 0.15, 0.606, span + 0.09, 0.048, 0.402, wood);
      build(7, 0, front + 0.15, 0.65, span + 0.15, 0.117, 0.452, i === 2 ? '#69aead' : roof);
      for (let j = 0; j < 3; j++)
        build(0, 0, front + 0.35 + j * 0.053, 0.046, 0.38, 0.071 - 0.021 * j, 0.07, '#ae8964');
      // Walled back gardens.
      for (let k = 0; k < 15; k++)
        build(0, -width / 2 + (k * width) / 14, -1.56, 0.017, 0.046, 0.212 + rand() * 0.04, 0.036, wood);
      build(0, 0, -1.55, 0.162, width + 0.04, 0.032, 0.036, '#ba925d');
      for (const side of [-1, 1])
        for (let k = 0; k < 6; k++) {
          const r = 0.066 + rand() * 0.061;
          build(
            5,
            side * (0.25 + rand() * 0.34),
            front + 0.31 + rand() * 0.13,
            0.045,
            r,
            r * 1.3,
            r,
            '#638243',
          );
        }
    }
    for (let i = 0; i < 8; i++) {
      const pave = lot(-4.5 + i * 0.6, 3.25);
      pave(9, 0, 0, 0.054, 0.601, 0.018, 0.394, '#eee3c8');
      for (const sign of [-1, 1])
        for (let k = 0; k < 18; k++) {
          const r = 0.012 + rand() * 0.039;
          pave(
            2,
            rand() * 0.59 - 0.295,
            sign * (0.196 + rand() * 0.06),
            0.049,
            r,
            0.025,
            r * 0.88,
            k % 4 ? '#ae946c' : '#6c803e',
          );
        }
    }
    // Tufts break up the outer verge.
    for (let j = 0; j < 370; j++) {
      const u = -4.8 + rand() * 4.8,
        v = 3.47 + rand() * 0.45;
      const tuft = lot(u, v),
        h = 0.014 + rand() * 0.065;
      tuft(2, 0, 0, 0.008, 0.043, h, 0.039, j % 2 ? '#7e903d' : '#acaf51', rand() * 6);
      if (j % 15 === 0) tuft(2, 0, 0, h, 0.014, 0.014, 0.014, '#ffe7a3');
    }
    for (const [x, z, r] of [
      [-4.48, 1.19, 0.95],
      [-3.25, 0.97, 1.3],
      [-1.7, 1.32, 0.94],
      [-0.47, 1.23, 1.08],
      [-3.19, 2.93, 0.42],
      [-1.64, 2.91, 0.43],
    ])
      oak(x, z, r, Math.floor(rand() * 10));
  }
  // Use the small instanced block until the near-camera model is available.
  let requesting = false,
    street;
  const masonryMap = atlas.clone();
  masonryMap.flipY = false;
  // A cutout follows the branch geometry in the glTF. The shadow pass
  // uses the same alpha test so gaps between leaves also transmit sunlight.
  function leafTexture() {
    const image = document.createElement('canvas');
    image.width = image.height = 256;
    const brush = image.getContext('2d'),
      rng = random(40183);
    brush.translate(128, 128);
    for (let i = 0; i < 17; i++) {
      const angle = i * 2.4,
        length = 65 + rng() * 48;
      brush.save();
      brush.rotate(angle);
      brush.strokeStyle = '#615842';
      brush.lineWidth = 1.8;
      brush.beginPath();
      brush.moveTo(0, 0);
      brush.quadraticCurveTo(length * 0.48, -9, length, 0);
      brush.stroke();
      for (let k = 0; k < 34; k++) {
        const t = 0.16 + rng() * 0.86;
        const y = (rng() - 0.5) * Math.sin(t * Math.PI) * 55;
        brush.save();
        brush.translate(t * length, y - 4);
        brush.rotate(Math.sign(y) * (0.28 + rng() * 1.25));
        const r = 4 + rng() * 9;
        const light = Math.floor(125 + t * 69 + rng() * 60);
        brush.fillStyle = 'rgb(' + light + ',' + (light + 3) + ',' + (light - 12) + ')';
        brush.beginPath();
        brush.moveTo(-r, 0);
        brush.quadraticCurveTo(-r * 0.27, -r * 0.84, r, 0);
        brush.quadraticCurveTo(0, r * 0.91, -r, 0);
        brush.fill();
        brush.restore();
      }
      brush.restore();
    }
    const texture = new T.CanvasTexture(image);
    texture.flipY = false;
    texture.colorSpace = T.SRGBColorSpace;
    return texture;
  }
  let leaves;

  function releaseBlock(root) {
    root?.traverse((m) => {
      if (!m.isMesh) return;
      m.geometry.dispose();
      m.material.dispose();
    });
  }
  async function requestBlock() {
    requesting = true;
    try {
      const [response, material] = await Promise.all(
        ['indy.glb', 'indy-surfaces.png'].map((name) =>
          fetch(new URL('../../data/earth1836/' + name, import.meta.url), { signal }),
        ),
      );
      if (!response.ok || !material.ok) throw new Error('Missing block model or surface sheet');
      const bitmap = await createImageBitmap(await material.blob());
      if (signal.aborted) {
        bitmap.close();
        return;
      }
      surfaces.dispose();
      surfaces.image.width = bitmap.width;
      surfaces.image.height = bitmap.height;
      surfaces.image.getContext('2d').drawImage(bitmap, 0, 0);
      bitmap.close();
      surfaces.needsUpdate = true;

      const { scene: model } = await new T.GLTFLoader().parseAsync(await response.arrayBuffer(), '');
      if (signal.aborted) {
        releaseBlock(model);
        return;
      }
      model.traverse((m) => {
        if (!m.isMesh) return;
        m.castShadow = m.receiveShadow = true;
        if (m.name === 'Masonry' || m.name === 'Surfaces') {
          const material = m.material.clone();
          m.material.dispose();
          m.material = material;
          material.vertexColors = true;
          material.map = m.name === 'Masonry' ? masonryMap : surfaces;
          material.bumpMap = material.map;
          material.bumpScale = 0.000033;
          material.roughness = 0.82;
          material.metalness = 0;
          return;
        }
        m.material.dispose();
        const foliage = m.name === 'Foliage';
        m.material = new T.MeshLambertMaterial({
          vertexColors: true,
          ...(foliage
            ? { map: (leaves ??= leafTexture()), side: 2, alphaTest: 0.38, alphaToCoverage: true }
            : { map: m.geometry.attributes.uv ? masonryMap : null }),
        });
      });
      if (leaves) {
        // Reuse the same leaves on trees framing the street.
        const sprigs = new T.InstancedMesh(
          new T.PlaneGeometry().rotateX(-1.03),
          new T.MeshLambertMaterial({ map: leaves, side: 2, alphaTest: 0.38, alphaToCoverage: true }),
          48000,
        );
        sprigs.frustumCulled = false;
        sprigs.count = 0;
        groups.push(sprigs);
        scene.add(sprigs);
      }
      hasSurfaces.value = 1;
      model.visible = false;
      scene.add(model);
      street = model;
      region = null;
      schedule();
    } catch (error) {
      if (!signal.aborted) console.warn('Indianapolis is using the distant model.', error);
    }
  }
  let study = false;
  // Single-town art study. The public square is the simulation's town anchor.
  function indianapolis(a, b, count, elev, scale, width, depth) {
    townCenter.value = [a, b];
    study = scale > 1700 && Math.hypot(a, b) < 0.21;
    const unit = 0.0048,
      rng = random(1836),
      yaw = -0.31,
      cos = Math.cos(yaw),
      sin = Math.sin(yaw);
    const wall = ['#c77b50', '#f1d39a', '#e6d6ac', '#b4583e', '#c99066', '#f3e1b5'];
    const slate = ['#385065', '#6d4837', '#416269', '#934f34', '#554a4a', '#395363'];
    const leaves = ['#638534', '#57772b', '#a2af40', '#397142', '#799f3f', '#5c873a'];
    function lot(x, z, angle = yaw) {
      const u = a + (x * cos + z * sin) * unit,
        v = b + (z * cos - x * sin) * unit;
      const base = elev(u, v),
        c = Math.cos(angle),
        s = Math.sin(angle);
      return (type, i, j, y, w, h, d, color, spin = 0) =>
        box(
          type,
          u + (i * c + j * s) * unit,
          v + (j * c - i * s) * unit,
          base + y * unit,
          w * unit,
          h * unit,
          d * unit,
          color,
          angle + spin,
        );
    }
    function oak(x, z, r, seed) {
      // Include crowns and projected shadows that can reach the cached sheet.
      const east = a + (x * cos + z * sin) * unit;
      const south = b + (z * cos - x * sin) * unit;
      if (Math.abs(east) > width / 2 + 0.02 || Math.abs(south) > depth / 2 + 0.02) return;
      const tree = lot(x, z),
        color = leaves[seed % leaves.length];
      if (study && groups[10]) {
        const near = x > -11 && x < 6 && z > 0 && z < 15;
        const leaf = random(seed * 801 + Math.floor(x * 1000));
        if (near) tree(0, 0, 0, 0, 0.083 * r, 0.84 * r, 0.087 * r, '#574530');
        for (let i = 0; i < (near ? 95 : 10); i++) {
          const t = leaf() * 2 * Math.PI,
            y = leaf() - 0.5;
          const radial = Math.sqrt(0.25 - y * y) * (0.6 + 0.5 * leaf());
          const w = r * ((near ? 0.27 : 0.52) + 0.23 * leaf());
          tree(
            10,
            r * Math.cos(t) * radial,
            r * Math.sin(t) * radial,
            r * (0.78 + y),
            w,
            w,
            w,
            y < 0 ? '#527036' : leaves[(seed + i) % 6],
            t,
          );
        }
        if (near) return;
      }
      if (!study) tree(2, 0.38 * r, 0.28 * r, 0.018, 1.52 * r, 0.035, 1.05 * r, '#35492b');
      tree(0, 0, 0, 0, 0.118 * r, 0.69 * r, 0.13 * r, '#654731');
      tree(5, 0, 0, 0.34 * r, 0.88 * r, r, 0.87 * r, color);
      tree(5, 0.29 * r, 0.1 * r, 0.38 * r, 0.67 * r, 0.72 * r, 0.71 * r, leaves[(seed + 1) % 6], seed);
      tree(5, -0.22 * r, -0.11 * r, 0.63 * r, 0.68 * r, 0.8 * r, 0.7 * r, leaves[(seed + 2) % 6], seed * 0.3);
    }
    function lane(x1, z1, x2, z2, width) {
      if (
        street &&
        study &&
        Math.max(Math.abs(x1), Math.abs(x2)) <= 10 &&
        Math.max(Math.abs(z1), Math.abs(z2)) <= 8
      )
        return;
      const angle = Math.atan2(z2 - z1, x2 - x1);
      const road = lot((x1 + x2) / 2, (z1 + z2) / 2, yaw - angle);
      const len = Math.hypot(x2 - x1, z2 - z1);
      road(0, 0, 0, 0.012, len + 0.1, 0.012, width + 0.09, '#a48055');
      road(0, 0, 0, 0.025, len + 0.08, 0.012, width, '#d6b581');
      for (const side of [-1, 1]) road(0, 0, side * width * 0.27, 0.038, len, 0.01, 0.024, '#b39166');
    }
    for (const side of [-1, 1]) {
      lane(0, 0, side * 10, 0, 0.37);
      lane(0, 0, 0, side * 8, 0.32);
      for (let j = 1; j <= 2; j++) lane(-8, j * side * 3.25, 8, j * side * 3.25, 0.19);
      lane(side * 4.8, -6.5, side * 4.8, 6.5, 0.2);
      for (let k = 0; k < 12; k++) {
        const drift = (t) => Math.sin(t * 0.38) * (0.16 * t);
        lane(side * (10 + k), drift(k), side * (11 + k), drift(k + 1), 0.29);
        lane(drift(k), side * (8 + k), drift(k + 1), side * (9 + k), 0.24);
      }
    }
    const square = lot(0, 0);
    square(9, 0, 0, 0.05, 3.5, 0.03, 3.1, '#eedec8');
    for (let step = 0; step < 5; step++)
      square(9, 0, 1.29 - step * 0.105, 0.08 + step * 0.045, 1.64 - step * 0.09, 0.05, 0.21, '#ece5dc');
    for (const side of [-1, 1]) {
      for (let k = 0; k < 4; k++) {
        square(0, side * 1.16, -0.6 + k * 0.27, 0.6, 0.035, 0.48, 0.14, '#28373a');
        square(0, side * 1.16, -0.6 + k * 0.27, 0.56, 0.06, 0.04, 0.19, '#eadfc4');
      }

      for (let j = -1; j <= 1; j++) {
        square(0, j * 0.16, side * 0.326, 2.11, 0.095, 0.29, 0.02, '#304049');
        square(0, side * 0.326, j * 0.16, 2.11, 0.02, 0.29, 0.095, '#304049');
      }
      for (const z of [-0.98, 1.04]) {
        square(0, side * 1.33, z, 0.08, 0.72, 0.1, 0.49, '#88785d');
        for (let j = 0; j < 6; j++)
          square(5, side * (1.07 + j * 0.1), z, 0.13, 0.25, 0.19 + (j % 3) * 0.05, 0.31, '#49672d', j);
      }
    }
    for (const level of [0.33, 1.34, 1.41]) square(0, 0, -0.18, level, 2.46, 0.055, 1.31, '#e8dac1');
    square(0, 0, 0.76, 1.31, 2.16, 0.13, 0.21, '#dacbb6');
    square(0, 0, 0, 2.46, 0.73, 0.07, 0.73, '#d9c8af');
    square(0, 0, 0, 0.12, 2.6, 0.19, 1.75, '#b29c7b');
    square(6, 0, -0.19, 0.31, 2.3, 1.13, 1.15, '#ffeada');
    for (let i = -2; i <= 2; i++) square(0, i * 0.45, 0.65, 0.3, 0.118, 1.19, 0.13, '#fff2cc');
    square(7, 0, 0, 1.42, 2.75, 0.66, 1.86, '#8ce3dc');
    square(0, 0, 0, 1.93, 0.64, 0.6, 0.64, '#f8dfab');
    square(1, 0, 0, 2.52, 0.78, 0.68, 0.78, '#386064', Math.PI / 4);
    square(0, 0, 0, 3.15, 0.045, 0.34, 0.045, '#f6c75e');
    square(0, 0, 0.4, 0.32, 0.44, 0.76, 0.04, '#593629');
    for (const j of [-1, 1]) square(0, j * 0.79, 0.405, 0.58, 0.26, 0.49, 0.05, '#344854');
    for (const i of [-1, 1]) for (const j of [-1, 1]) oak(i * 1.44, j * 1.17, 0.72, i + j + 5);
    const chapel = lot(3.4, -4.45);
    chapel(8, 0, 0, 0, 1.23, 1.3, 2, '#ffefd6');
    for (const level of [0.12, 1.25, 1.63, 2.27, 2.36])
      chapel(0, 0, 0.87, level, 0.74, 0.055, 0.71, '#c7b698');
    for (const side of [-1, 1]) {
      chapel(0, side * 0.34, 0.87, 1.72, 0.027, 0.42, 0.26, '#283842');
      for (let j = 0; j < 5; j++)
        chapel(0, side * 0.62, -0.92 + j * 0.42, 0.08, 0.094, 1.22, 0.072, '#d3bc99');
      chapel(0, side * 0.46, 1.01, 0.32, 0.15, 0.71, 0.03, '#344453');
    }
    chapel(7, 0, 0, 1.29, 2.19, 0.7, 1.41, '#a4bed9', Math.PI / 2);
    chapel(8, 0, 0.87, 0.01, 0.66, 2.41, 0.62, '#fff3d1');
    chapel(0, 0, 1.19, 1.72, 0.28, 0.42, 0.03, '#303a46');
    chapel(1, 0, 0.87, 2.4, 0.83, 1.76, 0.83, '#314357', Math.PI / 4);
    chapel(0, 0, 1.19, 0.04, 0.33, 0.67, 0.03, '#763c2d');
    for (let i = 0; i < 4; i++) chapel(0, 0.62, -0.72 + 0.42 * i, 0.3, 0.045, 0.69, 0.19, '#364558');
    if (study && world.block && !requesting) void requestBlock();
    if (study && street && world.block) {
      const u = a + (-2.4 * cos + 5.4 * sin) * unit,
        v = b + (5.4 * cos + 2.4 * sin) * unit;
      street.position.set(u, elev(u, v) + unit * 0.006, v);
      street.rotation.y = yaw;
      street.scale.setScalar(unit / 10);
      street.visible = true;
    } else
      streetBlock(
        (x, z) => lot(x, z + 3.25),
        (x, z, r, seed) => oak(x, z + 3.25, r, seed),
      );
    // The two paths flanking the square have space for a narrow verge.
    for (const side of [-1, 1])
      for (let row = -3; row <= 3; row++) {
        if (row === 0 || (side === 1 && row === -2)) continue;
        oak(side * 5.17, row * 1.63 + 0.68, 0.62 + 0.09 * Math.cos(row * 3), row + 6);
      }
    const sites = [];
    for (let j = -4; j <= 4; j++)
      for (let i = -6; i <= 6; i++) {
        const x = i * 1.54 + (i > 0 ? 0.66 : -0.66),
          z = j * 1.63 + (j >= 0 ? 0.79 : 0.83);
        if (
          (x < 0 && x > -4.8 && z > 3.25) ||
          (Math.abs(x) < 1.98 && Math.abs(z) < 2) ||
          Math.hypot(x - 3.4, z + 4.45) < 1.65 ||
          Math.abs(Math.abs(x) - 4.8) < 0.5
        )
          continue;
        sites.push({ x, z, score: x * x + z * z * 1.6 + rng() * 26 });
      }
    sites.sort((a, b) => a.score - b.score);
    for (const [i, { x, z }] of sites.slice(0, Math.min(90, count + 25)).entries()) {
      // Keep the street plan stable when the town grows or the camera moves.
      const shop = Math.abs(z) < 1 && Math.abs(x) < 7 && (x * z < 0 || Math.abs(x) < 3);
      const endGable = !shop && (i % 5 === 1 || i % 5 === 3);
      const house = lot(
        x + (rng() - 0.5) * 0.16,
        z + (rng() - 0.5) * 0.22,
        yaw + (rng() - 0.5) * (shop ? 0.04 : 0.19),
      );
      const w = (shop ? 1.06 : endGable ? 0.67 : 0.81) + rng() * (shop ? 0.19 : 0.31),
        d = 0.61 + rng() * 0.36,
        h = (shop ? (i % 3 === 0 ? 0.63 : 0.94) : 0.48) + rng() * 0.21 + (!shop && i % 4 === 0 ? 0.46 : 0);
      const roof = slate[Math.floor(rng() * 6)];
      if (!study) house(0, 0.34, 0.19, 0.049, w + 0.32, 0.018, d + 0.22, '#535337');
      house(0, 0, 0, 0.04, w + 0.04, 0.12, d + 0.04, '#826548');
      const finish = Math.floor(rng() * 6);
      const brick = shop || finish === 0 || finish === 3 || finish === 4;
      const rise = shop ? 0.14 : 0.28 + (i % 5) * 0.033;
      house(
        world.block ? (brick ? 6 : 8) : 0,
        0,
        0,
        0.16,
        w,
        h,
        d,
        world.block
          ? ['#ffdfbd', '#f1dfbf', '#d1e1ea', '#ffd6cd', '#fff5e8', '#fff9ef'][finish]
          : wall[finish],
      );
      house(
        world.block ? 7 : 4,
        0,
        0,
        0.16 + h,
        (endGable ? d : w) + 0.11,
        rise,
        (endGable ? w : d) + 0.12,
        world.block
          ? ['#b1d2fd', '#ffcfb2', '#9fdad6', '#ffad87', '#efded1', '#aac2df'][slate.indexOf(roof)]
          : roof,
        endGable ? Math.PI / 2 : 0,
      );
      house(
        0,
        0,
        0,
        0.16 + rise + h,
        (endGable ? d : w) + 0.12,
        0.019,
        0.028,
        '#594f47',
        endGable ? Math.PI / 2 : 0,
      );
      if (shop) {
        const front = d / 2 + 0.035;
        house(6, 0, front, h + 0.12, w, 0.27, 0.085, '#ffeada');
        for (const level of [h + 0.16, h + 0.36, 0.58])
          house(0, 0, front, level, w + 0.05, 0.043, 0.13, '#cab497');
        house(0, 0, front + 0.08, 0.54, w * 0.94, 0.044, 0.23, ['#794133', '#38615d', '#344860'][i % 3]);
        for (const side of [-1, 1]) {
          house(0, side * w * 0.29, front, 0.19, w * 0.31, 0.31, 0.032, '#1f3237');
          for (let j = -1; j <= 1; j++)
            house(0, side * w * 0.29 + j * 0.13, front + 0.025, 0.19, 0.018, 0.31, 0.02, '#c8a982');
        }
        house(9, 0, front + 0.13, 0.07, w + 0.12, 0.08, 0.34, '#ddc7ae');
      } else if (endGable) {
        house(0, 0, d / 2 + 0.062, h + 0.19, 0.125, 0.105, 0.02, '#233440');
        house(0, 0, d / 2 + 0.062, h + 0.17, 0.16, 0.018, 0.03, '#dbc5a9');
      } else if (i % 3 === 0) {
        for (const side of [-1, 1]) {
          house(8, side * w * 0.24, d * 0.29, h + 0.18, 0.17, 0.21, 0.23, '#e3dbcb');
          house(7, side * w * 0.24, d * 0.29, h + 0.39, 0.26, 0.095, 0.2, '#c3cfd8', Math.PI / 2);
          house(0, side * w * 0.24, d * 0.29 + 0.117, h + 0.245, 0.09, 0.12, 0.01, '#263745');
        }
      }
      house(0, 0.31 * w, -0.13, 0.16 + h, 0.13, 0.52, 0.14, '#8f4634');
      house(0, 0.31 * w, -0.13, 0.66 + h, 0.16, 0.06, 0.16, '#d19a6a');
      house(0, 0, d / 2, 0.16, 0.15, 0.34, 0.025, '#472e28');
      for (const side of [-1, 1]) {
        house(0, w * 0.31 * side, d / 2, 0.31, 0.135, 0.18, 0.03, '#294355');
        house(0, w * 0.31 * side, d / 2, 0.29, 0.18, 0.03, 0.045, '#f8d48f');
        if (h > 0.78) house(0, w * 0.31 * side, d / 2, 0.69, 0.135, 0.17, 0.03, '#304452');
      }
      if (!shop && i % 2 === 0) {
        house(0, 0, d * 0.5 + 0.075, 0.5, w * 0.66, 0.07, 0.24, roof);
        for (const side of [-1, 1])
          house(0, side * w * 0.28, d * 0.5 + 0.16, 0.05, 0.035, 0.46, 0.04, '#ead2a2');
      }
      for (const side of [-1, 1]) {
        house(0, w * 0.5, side * d * 0.25, 0.29, 0.028, 0.19, 0.12, '#35424a');
        house(0, w * 0.5, side * d * 0.25, 0.26, 0.034, 0.03, 0.16, '#efca99');
      }
      if (i % 4 === 1) {
        for (let j = -3; j <= 3; j++) house(0, j * 0.18, -0.61, 0, 0.033, 0.25, 0.038, '#ab865d');
        house(0, 0, -0.61, 0.15, 1.23, 0.04, 0.036, '#d6b77f');
      }
      if (!shop) {
        if (i % 3 !== 1) oak(x + 0.62, z - 0.43, 0.47 + (i % 7) * 0.065, i);
        if (i % 4 === 2) oak(x - 0.58, z + 0.44, 0.56, i + 5);
        for (let j = 0; j < 4; j++)
          house(
            5,
            -w * 0.48 + j * 0.074,
            d / 2 + 0.08,
            0.09,
            0.17,
            0.12 + ((j + i) % 3) * 0.045,
            0.18,
            leaves[(i + j) % 6],
            j,
          );
      }
    }
    if (scale < 850) return;
    const forest = random(4937);
    for (let i = 0; i < 90; i++) {
      const angle = forest() * Math.PI * 2,
        radius = 10 + forest() * 20;
      const x = Math.cos(angle) * radius,
        z = Math.sin(angle) * radius;
      for (let k = 0; k < 38; k++) {
        const u = x + (forest() + forest() - 1) * 5,
          v = z + (forest() + forest() - 1) * 4;
        if (
          (Math.abs(u) < 10.5 && Math.abs(v) < 8.3) ||
          Math.abs(u) < 1.4 ||
          Math.abs(v) < 1.4 ||
          (u > 9 && u < 28 && v > -16 && v < 7) ||
          Math.hypot(u, v) > 31
        )
          continue;
        oak(u, v, 0.4 + forest() * 0.74, k + i);
      }
    }
  }
  let region, textureWidth, textureHeight;
  function draw(v) {
    const { x, y, w, h, scale, tilt, amplitude, cache } = v;
    const W = w / scale,
      H = h / scale;
    if (canvas.width !== w || canvas.height !== h) renderer.setSize(w, h, false);
    Object.assign(cam, { left: -W / 2, right: W / 2, top: H / 2, bottom: -H / 2 });
    cam.near = scale > 1000 ? 95 : 0.1;
    cam.far = scale > 1000 ? 105 : 1000;
    cam.updateProjectionMatrix();
    const dx = wrap(x - cache.x),
      dy = y - cache.y;
    cam.position.set(dx, Math.cos(tilt) * 100, dy + Math.sin(tilt) * 100);
    cam.lookAt(dx, 0, dy);
    if (region !== cache) {
      region = cache;
      origin.value = [cache.x + 86, cache.y + 40];
      const pos = grid.attributes.position;
      for (let i = 0; i < pos.count; i++) {
        const a = ((i % 129) / 128 - 0.5) * cache.width,
          b = (Math.floor(i / 129) / 96 - 0.5) * cache.height;
        pos.setXYZ(i, a, height(world, cache.x + a, cache.y + b), b);
      }
      pos.needsUpdate = true;
      ground.frustumCulled = false;
      if (textureWidth !== world.sheet.width || textureHeight !== world.sheet.height) {
        texture.dispose();
        terrain.dispose();
        textureWidth = world.sheet.width;
        textureHeight = world.sheet.height;
      }
      texture.needsUpdate = true;
      if (cache.dual) terrain.needsUpdate = true;
      if (world.block && loadedBlock !== world.block) {
        loadedBlock = world.block;
        swatch.width = world.block.width;
        swatch.height = world.block.height;
        swatch.getContext('2d').drawImage(world.block, 0, 0);
        atlas.needsUpdate = true;
        masonryMap.needsUpdate = true;
      }
      if (world.block && !groups[6].material.map)
        for (const m of groups.slice(6, 10)) {
          m.material.map = atlas;
          m.material.needsUpdate = true;
        }
      study = false;
      if (street) street.visible = false;
      populate(cache);
      ground.material = study ? meadow : atlasMaterial;
      ground.receiveShadow = study;
      sun.castShadow = study;
      const extent = study ? clamp(Math.max(cache.width, cache.height) * 0.8, 0.044, 0.35) : 0.18;
      Object.assign(sun.shadow.camera, { left: -extent, right: extent, top: extent, bottom: -extent });
      sun.shadow.camera.updateProjectionMatrix();
      sun.shadow.radius = study ? 2.7 : 1;
      sun.position.set(study ? -9 : -5, 9, study ? -5 : -4);
      sun.intensity = study ? 3.05 : 2.2;
      bounce.intensity = study ? 0.87 : 0;
      for (const m of groups) m.castShadow = m.receiveShadow = study;
      renderer.shadowMap.needsUpdate = study;
    }
    mix.value = cache.dual ? v.blend : 0;
    surface.value = cache.dual ? terrain : texture;
    ground.scale.y = amplitude || 1e-8;
    for (const group of groups) {
      group.scale.y = amplitude / Math.min(0.55, 110 / cache.scale) || 1e-8;
      group.visible = scale > 200;
    }
    renderer.render(scene, cam);
  }
  function populate({ x, y, width: W, height: H, scale }) {
    const elev = (a, b) => height(world, x + a, y + b) * Math.min(0.55, 110 / scale);
    for (const m of groups) m.count = 0;
    if (scale > 200 && world.mode === 'political') {
      const data = world.ctx.store.get('landscape');
      const unit = 0.006;
      for (const s of world.states) {
        const a = wrap(s.x - x),
          b = s.y - y;
        if (s.dock && data?.[s.i * 7 + 2]) {
          const u = wrap(s.dock[0] - x),
            t = s.dock[1] - y;
          if (Math.abs(u) < W / 2 + 0.1 && Math.abs(t) < H * 0.5 + 0.1) {
            const base = elev(u, t);
            for (let i = 0; i < Math.min(7, data[s.i * 7 + 2]); i++) {
              box(0, u + i * unit * 2, t, base, unit * 0.8, unit * 0.26, unit * 6, '#987247');
              box(0, u + i * unit * 2, t - unit * 2, base, unit * 1.7, unit * 1.5, unit * 2, '#cbad85');
              box(
                1,
                u + i * unit * 2,
                t - unit * 2,
                base + unit * 1.5,
                unit * 1.9,
                unit * 0.8,
                unit * 2.2,
                '#785141',
                0.785,
              );
            }
          }
        }
        if (Math.abs(a) > W / 2 + 0.22 || Math.abs(b) > H * 0.5 + 0.22) continue;
        const rng = random(1850 + s.i),
          read = (j) => data?.[s.i * 7 + j] || 0;
        const count = clamp(Math.floor(Math.sqrt(read(0) || s.pop) * 5.3), 12, 144);
        const style =
          s.x > 85 && Math.abs(s.y) < 48
            ? ['#e9dab1', '#374953']
            : Math.abs(s.y) < 30
              ? ['#dfbd8f', '#ac6346']
              : ['#dbc8a5', '#535a65'];
        if (s.town === 'Indianapolis') {
          indianapolis(a, b, count, elev, scale, W, H);
        } else {
          // Lots grow outward in order. Existing houses stay put when a settlement expands.
          const lots = [];
          for (let row = -8; row <= 8; row++)
            for (let side = -8; side <= 8; side++) {
              const score = side * side + row * row * 1.45 + rng() * 16;
              if ((side || row) && rng() > 0.12) lots.push({ row, side, score });
            }
          lots.sort((l, r) => l.score - r.score);
          for (let i = 0; i < count; i++) {
            const { row, side } = lots[i];
            const u = a + (side * 1.54 + Math.sin(row * 0.63) * 0.65 + rng() * 0.37) * unit,
              t = b + (row * 1.48 + Math.sin(side * 0.5) * 0.63 + rng() * 0.39) * unit;
            const base = elev(u, t),
              size = unit * (0.54 + rng() * 0.53 + Math.max(0, 0.25 - i * 0.014));
            if (world.pickPoint(wrap(x + u), y + t) !== s.i) continue;
            box(0, u + size * 0.28, t + size * 0.23, base, size * 1.35, 0.04 * unit, size * 1.1, '#485038');
            box(0, u, t + unit * 0.66, base, unit * 1.54, 0.045 * unit, unit * 0.24, '#b09a78');
            box(0, u + unit * 0.685, t, base, unit * 0.17, unit * 0.05, unit * 1.48, '#ab9775');
            box(0, u, t, base, size, size, size * 0.8, i % 4 ? style[0] : '#a8674d');
            box(
              1,
              u,
              t,
              base + size,
              size * 1.15,
              size * 0.62,
              size,
              i % 3 ? style[1] : '#984932',
              Math.PI / 4,
            );
            box(0, u, t + size * 0.405, base + size * 0.28, size * 0.22, size * 0.4, size * 0.06, '#373339');
            for (const side of [-0.32, 0.32]) {
              box(
                0,
                u + size * side,
                t + size * 0.408,
                base + size * 0.54,
                size * 0.16,
                size * 0.22,
                size * 0.04,
                i % 5 ? '#435160' : '#f7d188',
              );
            }
            if (i % 4 === 0)
              box(0, u + 0.25 * size, t, base + size, size * 0.16, size * 0.76, size * 0.16, '#795443');
          }
          // The central public building and bell tower mark the town centre.
          const level = elev(a, b);
          box(0, a + unit * 0.74, b, level, unit * 1.2, unit * 0.92, unit * 0.76, '#d6c29f');
          box(1, a + unit * 0.74, b, level + unit * 0.92, unit * 1.5, unit * 0.77, unit, '#567072', 0.785);
          box(0, a, b, level, unit * 0.81, unit * 2, unit * 0.8, '#e8d8b0');
          box(1, a, b, level + unit * 2, unit, unit * 1.6, unit, '#395854', 0.785);
          box(0, a, b, level + unit * 3.6, unit * 0.08, unit * 0.38, unit * 0.08, '#fac473');
        }
        for (let i = 0; i < Math.min(9, read(4)); i++) {
          const u = a + (i - 4) * unit * 2.6,
            t = b - 8 * unit,
            base = elev(u, t);
          box(0, u, t, base, 2.3 * unit, unit, 1.4 * unit, '#9f513b');
          box(0, u, t, base + unit, 2.45 * unit, 0.22 * unit, 1.6 * unit, '#474950');
          box(0, u + unit * 0.7, t, base, unit * 0.34, unit * 3.5, unit * 0.34, '#833e29');
          if (read(5) > 0)
            for (let j = 0; j < 4; j++)
              box(
                2,
                u + unit * (0.7 + j * 0.4),
                t,
                base + unit * (3.5 + j * 0.63),
                unit * 0.86,
                unit * 0.88,
                unit * 0.8,
                '#aba59a',
              );
        }
        if (read(3) > 0) {
          const u = a - unit * 9,
            base = elev(u, b);
          box(0, u, b, base, unit * 2, unit * 2, unit * 2, '#624e39');
          box(1, u, b, base + unit * 2, unit * 2, unit * 2, unit * 2, '#3d3934', 0.78);
        }
        if (read(1) > 0)
          for (let i = 0; i < Math.min(32, read(1) * 6); i++) {
            const band = Math.floor(i / 4),
              lane = i % 4;
            const u = a + unit * (10 + lane * 3.4 + (band % 2) * 1.45),
              t = b + unit * (band * 2.8 - 6 + lane * 0.3);
            const angle = band % 2 ? 0.14 : -0.1;
            if (world.pickPoint(wrap(x + u), y + t) !== s.i) continue;
            box(
              0,
              u,
              t,
              elev(u, t),
              unit * 3.03,
              unit * 0.06,
              unit * 2.16,
              ['#b19553', '#8e954e', '#8e7542', '#999456', '#798641'][i % 5],
              angle,
            );
            for (let furrow = -5; furrow <= 5; furrow++)
              box(
                0,
                u + unit * furrow * 0.26,
                t - unit * furrow * 0.26 * angle,
                elev(u, t) + unit * 0.06,
                unit * 0.045,
                unit * 0.02,
                unit * 2.13,
                '#796439',
                angle,
              );
          }
      }
      // Stations on completed rail links only.
      const rails = world.ctx.store.get('atlasRails');
      if (rails)
        world.ctx.store.static.legs.forEach(({ from, to }, i) => {
          if (!(rails[i] > 0)) return;
          for (const j of [from, to]) {
            const s = world.states[j],
              u = wrap(s.x - x),
              t = s.y - y;
            if (Math.abs(u) > W / 2 + 0.1 || Math.abs(t) > H * 0.5 + 0.1) continue;
            const base = elev(u, t);
            box(0, u, t, base, unit * 4, unit * 0.4, unit * 1.5, '#7e6c5c');
            box(0, u, t + unit * 0.62, base + unit * 0.4, unit * 3, unit, unit, '#ac7158');
            box(
              1,
              u,
              t + unit * 0.62,
              base + unit * 1.4,
              unit * 3.4,
              unit * 0.6,
              unit * 1.3,
              '#434456',
              0.785,
            );
          }
        });
      // Stable tree clusters indexed by geographic cell, independent of the camera.
      const step = 360 / 6400;
      if (scale > 650) {
        for (let i = Math.floor((x - W / 2) / step) - 1; i <= (x + W / 2) / step + 1; i++)
          for (let j = Math.floor((y - H * 0.5) / step) - 1; j <= (y + H * 0.5) / step + 1; j++) {
            const rng = random(Math.imul((i + 6400) % 6400, 3734731) ^ Math.imul(j, 95713));
            if (rng() > 0.72) continue;
            const a = i * step - x,
              b = j * step - y,
              s = world.states[world.pickPoint(wrap(x + a), y + b)];
            if (
              !s ||
              (s.town === 'Indianapolis' && Math.hypot(wrap(s.x - x - a), s.y - y - b) < 0.155) ||
              s.terrain === 'Steppe' ||
              Math.abs(y + b) > 69 ||
              Math.hypot(wrap(s.x - x - a), s.y - y - b) < 0.078
            )
              continue;
            const n = Math.min(s.terrain === 'Forest' ? 96 : 58, Math.ceil((9500 * step * step) / (W * H)));
            for (let k = 0; k < n; k++) {
              const u = a + (rng() - 0.5) * step,
                t = b + (rng() - 0.5) * step,
                r = unit * (0.21 + rng() * 0.52);
              const localX = wrap(x + u - s.x),
                localY = y + t - s.y;
              if (
                localX > unit * 8 &&
                localX < unit * 29 &&
                localY > -unit * 12 &&
                localY < unit * 10 &&
                data?.[s.i * 7 + 1]
              )
                continue;
              if (world.pickPoint(wrap(x + u), y + t) < 0) continue;
              const base = elev(u, t);
              box(2, u + r * 0.3, t + r * 0.32, base, r * 0.95, r * 0.065, r * 0.9, '#425134');
              box(0, u, t, base, r * 0.19, r * 0.6, r * 0.19, '#56452e');
              box(
                k % 3 ? 3 : 2,
                u,
                t,
                base + r * 0.35,
                r,
                r * 1.55,
                r,
                ['#456335', '#608443', '#87994b', '#3f664c'][k % 4],
              );
            }
          }
      }
    }
    for (const m of groups) {
      m.instanceMatrix.needsUpdate = true;
      if (m.instanceColor) m.instanceColor.needsUpdate = true;
    }
  }
  return {
    draw,
    dispose() {
      for (const m of [...groups, ground]) {
        m.dispose?.();
        m.material.dispose();
        m.geometry.dispose();
      }
      if (ground.material === meadow) atlasMaterial.dispose();
      else meadow.dispose();
      sun.shadow.dispose();
      releaseBlock(street);
      leaves?.dispose();
      surfaces.dispose();
      noise.dispose();
      masonryMap.dispose();
      atlas.dispose();
      texture.dispose();
      terrain.dispose();
      renderer.dispose();
    },
  };
}

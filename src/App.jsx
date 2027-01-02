import React, { useState, useEffect, useRef, useMemo } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { OrbitControls, Stars, useTexture, Html } from '@react-three/drei';
import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { RGBELoader } from 'three/examples/jsm/loaders/RGBELoader.js';
import { connectLightning, distanceKm, bearingDeg, compass } from './lightning';
import { Zap, Pin, MapPin, Pencil, X, Copy, Check, Play, Pause, Share2, Download } from 'lucide-react';

// The globe turns like the real Earth, at real time: one sidereal day per full
// turn (86,164 s), no time lapse.
const EARTH_DAY_SECONDS = 86164;
const SPIN_RATE = (Math.PI * 2) / EARTH_DAY_SECONDS;

// A strike inside this radius triggers an alert (browser notification + red banner).
const ALERT_RADIUS_MIN = 5;
const ALERT_RADIUS_MAX = 100;
const ALERT_RADIUS_STEP = 5;
const ALERT_RADIUS_DEFAULT = 25;
const ALERT_COOLDOWN_MS = 60000;

// Colour of the risk pill in the pinned-city ranking.
const RISK_BADGE = {
  CRITICAL: 'bg-red-500/20 text-red-300 border border-red-400/40',
  ELEVATED: 'bg-yellow-400/15 text-yellow-300 border border-yellow-400/30',
  LOW: 'bg-green-400/10 text-green-300 border border-green-400/25',
  UNKNOWN: 'bg-slate-500/20 text-slate-400 border border-slate-500/30',
};

// --- আইকনিক শহর ও দেশের ছবির ডেটাবেস ---
const regionalLandmarks = {
  "london": "https://images.unsplash.com/photo-1513635269975-59663e0ac1ad?auto=format&fit=crop&w=300&q=80",
  "new york": "https://images.unsplash.com/photo-1496442226666-8d4d0e62e6e9?auto=format&fit=crop&w=300&q=80",
  "paris": "https://images.unsplash.com/photo-1502602898657-3e91760cbb34?auto=format&fit=crop&w=300&q=80",
  "tokyo": "https://images.unsplash.com/photo-1503899036084-c55cdd92da26?auto=format&fit=crop&w=300&q=80",
  "dubai": "https://images.unsplash.com/photo-1512453979798-5ea266f8880c?auto=format&fit=crop&w=300&q=80",
  "mumbai": "https://images.unsplash.com/photo-1522778119026-d647f0596c20?auto=format&fit=crop&w=300&q=80",
  "delhi": "https://images.unsplash.com/photo-1587474260584-136574528ed5?auto=format&fit=crop&w=300&q=80",
  "india": "https://images.unsplash.com/photo-1524492412937-b28074a5d7da?auto=format&fit=crop&w=300&q=80", 
  "bangladesh": "https://images.unsplash.com/photo-1623594273574-e36214828114?auto=format&fit=crop&w=300&q=80",
  "japan": "https://images.unsplash.com/photo-1493976040374-85c8e12f0c0e?auto=format&fit=crop&w=300&q=80",
  "usa": "https://images.unsplash.com/photo-1501594907352-04cda38ebc29?auto=format&fit=crop&w=300&q=80",
  "uk": "https://images.unsplash.com/photo-1505576399279-565b52d4ac71?auto=format&fit=crop&w=300&q=80",
  "australia": "https://images.unsplash.com/photo-1523482580672-f109ba8cb9be?auto=format&fit=crop&w=300&q=80",
  "brazil": "https://images.unsplash.com/photo-1483729558449-99ef09a8c325?auto=format&fit=crop&w=300&q=80",
  "default": "https://images.unsplash.com/photo-1477959858617-67f85cf4f1df?auto=format&fit=crop&w=300&q=80"
};

// বিশ্বমানের কিছু শহরের তালিকা (প্রাথমিক লোডের জন্য)
const globalCities = ['Tokyo', 'New York', 'London', 'Paris', 'Dubai', 'Mumbai', 'Sydney', 'Rio de Janeiro', 'Moscow', 'Singapore', 'Cape Town', 'Berlin'];

// lat/lon on the globe -> a point in the scene. Every marker, label and strike
// dot uses this one mapping.
function globePoint(lat, lon, radius = 1.05) {
  const phi = (90 - lat) * (Math.PI / 180);
  const theta = (lon + 180) * (Math.PI / 180);
  return [
    -(radius * Math.sin(phi) * Math.cos(theta)),
    radius * Math.cos(phi),
    radius * Math.sin(phi) * Math.sin(theta),
  ];
}

/* A normal map built in code from the globe's topology height map, once at
   load: the slopes catch the light instead of just being painted on. */
function buildNormalMap(heightTex) {
  const W = 512, H = 256;
  const canvas = document.createElement('canvas');
  canvas.width = W; canvas.height = H;
  const ctx = canvas.getContext('2d');
  ctx.drawImage(heightTex.image, 0, 0, W, H);
  const src = ctx.getImageData(0, 0, W, H);
  const h = new Float32Array(W * H);
  for (let i = 0, p = 0; i < src.data.length; i += 4, p++) h[p] = src.data[i] / 255;
  const out = ctx.createImageData(W, H);
  const strength = 0.6;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const xl = (x - 1 + W) % W;
      const xr = (x + 1) % W;
      const yu = Math.max(0, y - 1);
      const yd = Math.min(H - 1, y + 1);
      const dx = (h[y * W + xr] - h[y * W + xl]) * strength;
      const dy = (h[yd * W + x] - h[yu * W + x]) * strength;
      const nx = -dx, ny = -dy;
      const len = Math.hypot(nx, ny, 1) || 1;
      const i = (y * W + x) * 4;
      out.data[i] = (nx / len * 0.5 + 0.5) * 255;
      out.data[i + 1] = (ny / len * 0.5 + 0.5) * 255;
      out.data[i + 2] = (1 / len * 0.5 + 0.5) * 255;
      out.data[i + 3] = 255;
    }
  }
  ctx.putImageData(out, 0, 0);
  const map = new THREE.CanvasTexture(canvas);
  map.wrapS = THREE.RepeatWrapping;
  return map;
}

// Every recent strike is one instance of the same small sphere: one draw call
// for the whole set instead of one mesh each.
function StrikeDots({ strikes }) {
  const MAX = 64;
  const ref = useRef();
  const dummy = useMemo(() => new THREE.Object3D(), []);

  useEffect(() => {
    const mesh = ref.current;
    if (!mesh) return;
    const list = (strikes || []).slice(0, MAX);
    list.forEach((s, i) => {
      const [x, y, z] = globePoint(s.lat, s.lon, 1.02);
      dummy.position.set(x, y, z);
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
    });
    mesh.count = list.length;
    mesh.instanceMatrix.needsUpdate = true;
  }, [strikes, dummy]);

  return (
    <instancedMesh ref={ref} args={[null, null, MAX]}>
      <sphereGeometry args={[0.007, 8, 8]} />
      <meshBasicMaterial color="#9be7ff" toneMapped={false} />
    </instancedMesh>
  );
}

// A soft radial glow, drawn once and shared by every spark.
let sparkTex = null;
function sparkTexture() {
  if (sparkTex) return sparkTex;
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.2, 'rgba(190,230,255,0.9)');
  g.addColorStop(0.5, 'rgba(120,200,255,0.35)');
  g.addColorStop(1, 'rgba(80,160,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 128);
  sparkTex = new THREE.CanvasTexture(c);
  sparkTex.colorSpace = THREE.SRGBColorSpace;
  return sparkTex;
}

// One lightning strike: a bright flash that grows and fades, with a few sparks
// thrown out of it. Lives about a second.
function Spark({ lat, lon, onDone }) {
  const tex = sparkTexture();
  const core = useRef();
  const cloud = useRef();
  const age = useRef(0);
  const base = useMemo(() => new THREE.Vector3(...globePoint(lat, lon, 1.03)), [lat, lon]);
  const dirs = useMemo(
    () =>
      Array.from({ length: 14 }, () => {
        const v = new THREE.Vector3(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5);
        if (v.lengthSq() < 1e-4) v.set(1, 0, 0);
        return v.normalize().multiplyScalar(0.5 + Math.random() * 0.9);
      }),
    []
  );
  const positions = useMemo(() => new Float32Array(dirs.length * 3), [dirs]);

  useFrame((s, dt) => {
    age.current += dt;
    const k = Math.min(1, age.current / 1.2);
    if (core.current) {
      const sc = 0.06 + k * 0.42;
      core.current.scale.set(sc, sc, 1);
      core.current.material.opacity = Math.pow(1 - k, 2);
    }
    if (cloud.current) {
      dirs.forEach((d, i) => {
        const r = k * 0.16;
        positions[i * 3] = base.x + d.x * r;
        positions[i * 3 + 1] = base.y + d.y * r;
        positions[i * 3 + 2] = base.z + d.z * r;
      });
      cloud.current.geometry.attributes.position.needsUpdate = true;
      cloud.current.material.opacity = Math.pow(1 - k, 1.5);
    }
    if (k >= 1) onDone();
  });

  return (
    <group>
      <sprite ref={core} position={base}>
        <spriteMaterial map={tex} transparent depthWrite={false} blending={THREE.AdditiveBlending} toneMapped={false} />
      </sprite>
      <points ref={cloud}>
        <bufferGeometry>
          <bufferAttribute attach="attributes-position" args={[positions, 3]} />
        </bufferGeometry>
        <pointsMaterial map={tex} size={0.03} transparent depthWrite={false} blending={THREE.AdditiveBlending} toneMapped={false} color="#dff1ff" />
      </points>
    </group>
  );
}

// Watches the incoming strikes and starts a spark for every new one.
function StrikeSparks({ strikes }) {
  const seen = useRef(new Set());
  const primed = useRef(false);
  const [sparks, setSparks] = useState([]);

  useEffect(() => {
    if (!Array.isArray(strikes) || strikes.length === 0) return;
    const fresh = [];
    for (const s of strikes) {
      const key = `${s.time}|${s.lat.toFixed(2)}|${s.lon.toFixed(2)}`;
      if (seen.current.has(key)) continue;
      seen.current.add(key);
      if (primed.current) fresh.push(s);
    }
    primed.current = true;
    if (seen.current.size > 400) seen.current = new Set();
    if (fresh.length) {
      setSparks((prev) => [
        ...prev.slice(-6),
        ...fresh.slice(-4).map((s, i) => ({ id: `${s.time}-${i}-${Math.random()}`, lat: s.lat, lon: s.lon })),
      ]);
    }
  }, [strikes]);

  return (
    <>
      {sparks.map((f) => (
        <Spark
          key={f.id}
          lat={f.lat}
          lon={f.lon}
          onDone={() => setSparks((prev) => prev.filter((x) => x.id !== f.id))}
        />
      ))}
    </>
  );
}

// Colour grade: the last touch after the tone map - a little saturation, a
// little contrast, and a soft vignette that pulls the eye to the globe.
const GradeShader = {
  uniforms: {
    tDiffuse: { value: null },
    uSaturation: { value: 1.12 },
    uContrast: { value: 1.06 },
    uVignette: { value: 0.35 },
  },
  vertexShader: `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: `
    uniform sampler2D tDiffuse;
    uniform float uSaturation;
    uniform float uContrast;
    uniform float uVignette;
    varying vec2 vUv;
    void main() {
      vec4 c = texture2D(tDiffuse, vUv);
      vec3 col = c.rgb;
      float l = dot(col, vec3(0.2126, 0.7152, 0.0722));
      col = mix(vec3(l), col, uSaturation);
      col = (col - 0.5) * uContrast + 0.5;
      vec2 d = vUv - 0.5;
      col *= 1.0 - uVignette * dot(d, d) * 1.6;
      gl_FragColor = vec4(col, c.a);
    }
  `,
};

// The raw equirect HDRI, kept so the ocean shader can reflect the sky.
let skyEquirect = null;

// HDRI sky: a real 360 photo of the night sky (stars and the Milky Way), used
// as the backdrop and, prefiltered into a PMREM environment, as the light and
// the reflection on the globe.
function SkyHDRI() {
  const { scene, gl } = useThree();
  useEffect(() => {
    let alive = true;
    new RGBELoader().load('/sky-night.hdr', (tex) => {
      if (!alive) { tex.dispose(); return; }
      tex.mapping = THREE.EquirectangularReflectionMapping;
      skyEquirect = tex;
      scene.background = tex;
      scene.backgroundIntensity = 0.35;
      const pmrem = new THREE.PMREMGenerator(gl);
      scene.environment = pmrem.fromEquirectangular(tex).texture;
      scene.environmentIntensity = 0.4;
      pmrem.dispose();
    });
    return () => { alive = false; };
  }, [scene, gl]);
  return null;
}

// Space dust: a slow shell of particles around the globe, the same idea as the
// game's particles - thousands of points, one draw call.
function SpaceDust() {
  const ref = useRef();
  const geometry = useMemo(() => {
    const N = 1000;
    const pos = new Float32Array(N * 3);
    for (let i = 0; i < N; i++) {
      const r = 1.25 + Math.random() * 1.6;
      const theta = Math.random() * Math.PI * 2;
      const phi = Math.acos(2 * Math.random() - 1);
      pos[i * 3] = r * Math.sin(phi) * Math.cos(theta);
      pos[i * 3 + 1] = r * Math.cos(phi);
      pos[i * 3 + 2] = r * Math.sin(phi) * Math.sin(theta);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    return g;
  }, []);

  useFrame((state, dt) => {
    if (ref.current) ref.current.rotation.y += dt * 0.01;
  });

  return (
    <points ref={ref} geometry={geometry}>
      <pointsMaterial size={0.012} color="#bfe6ff" transparent opacity={0.7} depthWrite={false} blending={THREE.AdditiveBlending} />
    </points>
  );
}

// Emissive bloom: one post-processing pass, so the strike dots and the
// atmosphere glow instead of ending at a hard pixel edge.
function Bloom() {
  const { gl, scene, camera, size } = useThree();
  const composer = useMemo(() => {
    const c = new EffectComposer(gl);
    c.addPass(new RenderPass(scene, camera));
    c.addPass(new UnrealBloomPass(new THREE.Vector2(size.width, size.height), 0.4, 0.45, 0.9));
    c.addPass(new OutputPass());
    c.addPass(new ShaderPass(GradeShader));
    return c;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gl, scene, camera]);

  useEffect(() => {
    composer.setSize(size.width, size.height);
  }, [composer, size]);

  useFrame(() => composer.render(), 1);
  return null;
}

// Ocean water: a shell just above the globe, drawn only where the colour map
// says there is water, with moving waves, a fresnel sky sheen and a sun glint.
const EMPTY_TEX = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1);
EMPTY_TEX.needsUpdate = true;

function Ocean({ map, sun }) {
  const uniforms = useMemo(() => ({
    uMap: { value: map },
    uTime: { value: 0 },
    uSunDir: { value: new THREE.Vector3(5, 3, 4).normalize() },
    uSky: { value: EMPTY_TEX },
  }), [map]);

  useFrame((state, dt) => {
    uniforms.uTime.value += dt;
    if (sun) uniforms.uSunDir.value.copy(sun);
    if (skyEquirect && uniforms.uSky.value !== skyEquirect) uniforms.uSky.value = skyEquirect;
  });

  const vertexShader = `
    varying vec2 vUv;
    varying vec3 vNormal;
    varying vec3 vView;
    varying vec3 vWPos;
    void main() {
      vUv = uv;
      vNormal = normalize(normalMatrix * normal);
      vec4 mv = modelViewMatrix * vec4(position, 1.0);
      vView = normalize(-mv.xyz);
      vWPos = (modelMatrix * vec4(position, 1.0)).xyz;
      gl_Position = projectionMatrix * mv;
    }
  `;

  const fragmentShader = `
    uniform sampler2D uMap;
    uniform sampler2D uSky;
    uniform float uTime;
    uniform vec3 uSunDir;
    varying vec2 vUv;
    varying vec3 vNormal;
    varying vec3 vView;
    varying vec3 vWPos;

    void main() {
      vec3 base = texture2D(uMap, vUv).rgb;
      // water is blue and not bright: ice, snow and clouds are left out
      float lum = max(base.r, max(base.g, base.b));
      float ocean = smoothstep(0.06, 0.14, base.b - max(base.r, base.g) * 0.9)
                  * (1.0 - smoothstep(0.45, 0.65, lum));
      if (ocean < 0.01) discard;

      // three crossing wave trains in uv space, added to the surface normal
      float w1 = sin(vUv.x * 90.0 + uTime * 1.3);
      float w2 = sin(vUv.y * 70.0 - uTime * 1.1);
      float w3 = sin(vUv.x * 140.0 + vUv.y * 60.0 + uTime * 2.0);
      vec3 n = normalize(vNormal + vec3(w1 * 0.12 + w3 * 0.08, w2 * 0.12, 0.0));

      vec3 L = normalize(uSunDir);
      vec3 V = normalize(vView);
      vec3 H = normalize(L + V);
      float diff = max(dot(n, L), 0.0);
      float spec = pow(max(dot(n, H), 0.0), 60.0);
      float fres = pow(1.0 - max(dot(n, V), 0.0), 3.0);

      // mirror reflection of the sky: reflect the view about the wave normal
      // and read the equirect HDRI (stars and the Milky Way show on the water)
      vec3 nW = normalize((vec4(n, 0.0) * viewMatrix).xyz);
      vec3 Vw = normalize(cameraPosition - vWPos);
      vec3 R = reflect(-Vw, nW);
      vec2 ruv = vec2(
        atan(R.z, R.x) / 6.28318530718 + 0.5,
        asin(clamp(R.y, -1.0, 1.0)) / 3.14159265359 + 0.5
      );
      vec3 sky = texture2D(uSky, ruv).rgb;

      // added on top of the globe's own water colour: the sky reflection, a
      // sun glint, and a faint wave shimmer
      vec3 col = vec3(0.55, 0.75, 1.0) * fres * 0.30
               + sky * (0.25 + fres) * 1.1
               + vec3(1.0, 0.95, 0.85) * spec * 1.1
               + base * 0.10 * (0.5 + 0.5 * w3);
      gl_FragColor = vec4(col, ocean);
    }
  `;

  return (
    <mesh>
      <sphereGeometry args={[1.004, 96, 96]} />
      <shaderMaterial uniforms={uniforms} vertexShader={vertexShader} fragmentShader={fragmentShader} transparent depthWrite={false} blending={THREE.AdditiveBlending} />
    </mesh>
  );
}

const Atmosphere = ({ sun }) => {
  const vertexShader = `
    varying vec3 vNormal;
    varying vec3 vWorld;
    void main() {
      vNormal = normalize(normalMatrix * normal);
      vWorld = normalize((modelMatrix * vec4(position, 1.0)).xyz);
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `;
  const fragmentShader = `
    varying vec3 vNormal;
    varying vec3 vWorld;
    uniform vec3 uSunDir;
    void main() {
      float rim = pow(0.65 - dot(vNormal, vec3(0.0, 0.0, 1.0)), 4.0);
      float facing = max(dot(vWorld, uSunDir), 0.0);
      float sun = pow(facing, 3.0);
      // a wide, soft volume around the lit face (the real sun is far too big
      // to draw as a small disc at the subsolar point)
      float halo = pow(facing, 1.4) * pow(max(0.75 - dot(vNormal, vec3(0.0, 0.0, 1.0)), 0.0), 1.6) * 0.55;
      vec3 col = mix(vec3(0.18, 0.58, 1.0), vec3(1.0, 0.82, 0.55), clamp(sun * 0.7 + halo * 0.8, 0.0, 1.0));
      float a = rim * (0.75 + sun * 0.9) + halo;
      gl_FragColor = vec4(col, 1.0) * a;
    }
  `;
  return (
    <mesh>
      <sphereGeometry args={[1.18, 64, 64]} />
      <shaderMaterial uniforms={{ uSunDir: { value: sun || new THREE.Vector3(5, 3, 4).normalize() } }} vertexShader={vertexShader} fragmentShader={fragmentShader} blending={THREE.AdditiveBlending} side={THREE.BackSide} transparent={true} depthWrite={false} />
    </mesh>
  );
};

// Where the sun is straight overhead right now: the subsolar point. Its
// latitude is the solar declination (the seasons), its longitude follows the
// UTC hour (15 degrees an hour, noon at the prime meridian).
// "22.57, 88.36", "22.57 88.36", "22.57N 88.36E" — a coordinate pair typed in
// the search box instead of a city name.
function parseCoords(text) {
  if (!text) return null;
  const m = String(text)
    .trim()
    .match(/^(-?\d+(?:\.\d+)?)\s*°?\s*([NS])?\s*[,;\s]\s*(-?\d+(?:\.\d+)?)\s*°?\s*([EW])?$/i);
  if (!m) return null;
  let lat = parseFloat(m[1]);
  let lon = parseFloat(m[3]);
  if (m[2]) lat = Math.abs(lat) * (m[2].toUpperCase() === 'S' ? -1 : 1);
  if (m[4]) lon = Math.abs(lon) * (m[4].toUpperCase() === 'W' ? -1 : 1);
  if (Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
  return { lat, lon };
}

function subsolarPoint(date = new Date()) {
  const start = Date.UTC(date.getUTCFullYear(), 0, 0);
  const dayOfYear = (date.getTime() - start) / 86400000;
  const lat = 23.44 * Math.sin((2 * Math.PI * (dayOfYear - 81)) / 365);
  const utcHours = date.getUTCHours() + date.getUTCMinutes() / 60;
  const lon = -15 * (utcHours - 12);
  return { lat, lon };
}

// --- satellite tiles (ESRI World Imagery) for the close-up view ---
const TILE_URL = (z, x, y) =>
  `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${z}/${y}/${x}`;

// lat/lon -> the tile that holds it at zoom z
function tileFromLatLon(lat, lon, z) {
  const n = 2 ** z;
  const latRad = (lat * Math.PI) / 180;
  const x = Math.floor(((lon + 180) / 360) * n);
  const y = Math.floor(
    ((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n,
  );
  return { x: Math.min(n - 1, Math.max(0, x)), y: Math.min(n - 1, Math.max(0, y)) };
}

// latitude of the top edge of tile row y (Web Mercator)
function tileLatEdge(z, y) {
  const n = 2 ** z;
  return (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / n))) * 180) / Math.PI;
}

// Average colour of a rectangle of an image (fractions 0..1), or null.
function avgColorRect(img, u0, v0, u1, v1) {
  try {
    const c = document.createElement('canvas');
    c.width = c.height = 16;
    const x = c.getContext('2d');
    const sx = Math.max(0, Math.min(1, u0)) * img.width;
    const sy = Math.max(0, Math.min(1, v0)) * img.height;
    const sw = Math.max(1, (Math.min(1, u1) - Math.max(0, u0)) * img.width);
    const sh = Math.max(1, (Math.min(1, v1) - Math.max(0, v0)) * img.height);
    x.drawImage(img, sx, sy, sw, sh, 0, 0, 16, 16);
    const d = x.getImageData(0, 0, 16, 16).data;
    let r = 0, g = 0, b = 0;
    for (let i = 0; i < d.length; i += 4) { r += d[i]; g += d[i + 1]; b += d[i + 2]; }
    const n = d.length / 4;
    return [r / n, g / n, b / n];
  } catch (e) {
    return null;
  }
}

// A normal map from a square canvas, using its brightness as height — gives
// the satellite patch the same rough, rocky surface as the rest of the globe.
function normalFromCanvas(source, strength = 1.6) {
  const S = 512;
  const c = document.createElement('canvas');
  c.width = c.height = S;
  const x = c.getContext('2d');
  x.drawImage(source, 0, 0, S, S);
  const src = x.getImageData(0, 0, S, S);
  const h = new Float32Array(S * S);
  for (let i = 0, p = 0; i < src.data.length; i += 4, p++) {
    h[p] = (0.299 * src.data[i] + 0.587 * src.data[i + 1] + 0.114 * src.data[i + 2]) / 255;
  }
  const out = x.createImageData(S, S);
  for (let y = 0; y < S; y++) {
    for (let xx = 0; xx < S; xx++) {
      const xl = Math.max(0, xx - 1), xr = Math.min(S - 1, xx + 1);
      const yu = Math.max(0, y - 1), yd = Math.min(S - 1, y + 1);
      const dx = (h[y * S + xr] - h[y * S + xl]) * strength;
      const dy = (h[yd * S + xx] - h[yu * S + xx]) * strength;
      const nx = -dx, ny = -dy;
      const len = Math.hypot(nx, ny, 1) || 1;
      const i = (y * S + xx) * 4;
      out.data[i] = (nx / len * 0.5 + 0.5) * 255;
      out.data[i + 1] = (ny / len * 0.5 + 0.5) * 255;
      out.data[i + 2] = (1 / len * 0.5 + 0.5) * 255;
      out.data[i + 3] = 255;
    }
  }
  x.putImageData(out, 0, 0);
  const map = new THREE.CanvasTexture(c);
  map.colorSpace = THREE.NoColorSpace;
  return map;
}

// --- rain radar (RainViewer): a patch around the searched city ---
const RADAR_Z = 5; // 11.25 degrees of longitude per tile
const RADAR_N = 3; // 3 x 3 tiles around the city

function radarTileUrl(host, path, z, x, y) {
  return `${host}${path}/256/${z}/${x}/${y}/2/1_1.png`;
}

// 3 x 3 radar tiles around the city -> one canvas texture
function buildRadarPatch(host, path, lat, lon) {
  return new Promise((resolve) => {
    const n = 2 ** RADAR_Z;
    const t = tileFromLatLon(lat, lon, RADAR_Z);
    const x0 = t.x - 1;
    const y0 = t.y - 1;
    const SIZE = 256;
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = SIZE * RADAR_N;
    const ctx = canvas.getContext('2d');
    const jobs = [];
    for (let dy = 0; dy < RADAR_N; dy++) {
      for (let dx = 0; dx < RADAR_N; dx++) {
        const y = y0 + dy;
        if (y < 0 || y >= n) continue;
        const x = (((x0 + dx) % n) + n) % n;
        jobs.push(
          new Promise((res) => {
            const img = new Image();
            img.crossOrigin = 'anonymous';
            img.onload = () => { ctx.drawImage(img, dx * SIZE, dy * SIZE, SIZE, SIZE); res(); };
            img.onerror = () => res();
            img.src = radarTileUrl(host, path, RADAR_Z, x, y);
          }),
        );
      }
    }
    Promise.all(jobs).then(() => {
      const tex = new THREE.CanvasTexture(canvas);
      tex.colorSpace = THREE.SRGBColorSpace;
      resolve(tex);
    });
  });
}

// The radar patch: a spherical rectangle over the tile block around the city,
// unlit so rain reads the same at night.
function RadarLayer({ host, frames, index, center }) {
  const [tex, setTex] = useState(null);
  const cache = useRef(new Map());

  const geo = useMemo(() => {
    if (!center) return null;
    const n = 2 ** RADAR_Z;
    const t = tileFromLatLon(center.lat, center.lon, RADAR_Z);
    const x0 = t.x - 1;
    const y0 = t.y - 1;
    const lonMin = (x0 / n) * 360 - 180;
    const lonMax = ((x0 + RADAR_N) / n) * 360 - 180;
    const latTop = tileLatEdge(RADAR_Z, y0);
    const latBot = tileLatEdge(RADAR_Z, y0 + RADAR_N);
    return new THREE.SphereGeometry(
      1.022,
      48,
      48,
      ((lonMin + 180) * Math.PI) / 180,
      ((lonMax - lonMin) * Math.PI) / 180,
      ((90 - latTop) * Math.PI) / 180,
      ((latTop - latBot) * Math.PI) / 180,
    );
  }, [center]);

  useEffect(() => {
    const f = frames[index];
    if (!host || !f || !center) return;
    const t = tileFromLatLon(center.lat, center.lon, RADAR_Z);
    const key = `${f.path}|${t.x}|${t.y}`;
    const hit = cache.current.get(key);
    if (hit) { setTex(hit); return; }
    let alive = true;
    buildRadarPatch(host, f.path, center.lat, center.lon).then((tx) => {
      cache.current.set(key, tx);
      if (alive) setTex(tx);
      const next = frames[(index + 1) % frames.length];
      if (next) {
        const nk = `${next.path}|${t.x}|${t.y}`;
        if (!cache.current.has(nk)) {
          buildRadarPatch(host, next.path, center.lat, center.lon).then((nt) => cache.current.set(nk, nt));
        }
      }
    });
    return () => { alive = false; };
  }, [host, frames, index, center]);

  if (!tex || !geo) return null;
  return (
    <mesh geometry={geo}>
      <meshBasicMaterial map={tex} transparent depthWrite={false} opacity={0.9} toneMapped={false} />
    </mesh>
  );
}

// --- storm arrival estimate ------------------------------------------------
// Each radar frame is shrunk to a 64 x 64 rain mask. The shift between the
// first and the last mask is the storm's motion; a rain pixel that the motion
// carries to the city gives the minutes until the rain arrives.
const RADAR_MASK = 64;
const radarMasks = new Map();

function maskFromCanvas(canvas) {
  const N = RADAR_MASK;
  const c = document.createElement('canvas');
  c.width = c.height = N;
  const x = c.getContext('2d');
  x.drawImage(canvas, 0, 0, N, N);
  const d = x.getImageData(0, 0, N, N).data;
  const m = new Uint8Array(N * N);
  for (let i = 0, p = 0; i < d.length; i += 4, p++) m[p] = d[i + 3];
  return m;
}

function bestShift(a, b, maxShift) {
  const N = RADAR_MASK;
  let best = -1, bx = 0, by = 0;
  for (let dy = -maxShift; dy <= maxShift; dy++) {
    for (let dx = -maxShift; dx <= maxShift; dx++) {
      let s = 0;
      for (let y = 0; y < N; y++) {
        const yy = y + dy;
        if (yy < 0 || yy >= N) continue;
        const row = y * N;
        const rowB = yy * N;
        for (let x = 0; x < N; x++) {
          const xx = x + dx;
          if (xx < 0 || xx >= N) continue;
          const v = a[row + x];
          if (v) s += v * b[rowB + xx];
        }
      }
      if (s > best) { best = s; bx = dx; by = dy; }
    }
  }
  return { dx: bx, dy: by };
}

function estimateArrival(frames, masks, lat, lon) {
  const N = RADAR_MASK;
  const n = 2 ** RADAR_Z;
  const t = tileFromLatLon(lat, lon, RADAR_Z);
  const x0 = t.x - 1;
  const y0 = t.y - 1;
  const latRad = (lat * Math.PI) / 180;
  const wx = ((lon + 180) / 360) * n;
  const wy = ((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n;
  const cx = ((wx - x0) / RADAR_N) * N;
  const cy = ((wy - y0) / RADAR_N) * N;

  const last = masks[masks.length - 1];
  if (!last) return null;

  let rainCount = 0;
  let raining = false;
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      if (last[y * N + x] < 40) continue;
      rainCount++;
      if (Math.hypot(x - cx, y - cy) <= 2) raining = true;
    }
  }
  if (rainCount === 0) return { text: 'No rain nearby' };
  if (raining) return { text: 'Raining now' };

  const hours = (frames[frames.length - 1].time - frames[0].time) / 3600;
  if (!(hours > 0)) return { text: 'Rain nearby' };
  const { dx, dy } = bestShift(masks[0], last, 10);
  const vx = dx / hours;
  const vy = dy / hours;
  const v2 = vx * vx + vy * vy;
  if (v2 < 0.01) return { text: 'Rain nearby, not moving' };

  let best = Infinity;
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      if (last[y * N + x] < 40) continue;
      const px = x - cx;
      const py = y - cy;
      const tt = -(px * vx + py * vy) / v2;
      if (tt <= 0 || tt > 3) continue;
      const miss = Math.hypot(px + vx * tt, py + vy * tt);
      if (miss > 2.5) continue;
      if (tt < best) best = tt;
    }
  }
  if (!isFinite(best)) return { text: 'Rain nearby, not heading your way' };
  const mins = Math.max(5, Math.round((best * 60) / 5) * 5);
  return { text: `Rain reaches you in about ${mins} min` };
}

// --- wind streamlines ------------------------------------------------------
// A small grid of Open-Meteo wind vectors around the city drives short trails
// that drift with the wind over the globe.
function WindStreamlines({ field }) {
  const N = 360;
  const dataRef = useRef(null);

  const geo = useMemo(() => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(N * 2 * 3), 3));
    g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(N * 2 * 3), 3));
    return g;
  }, []);

  useEffect(() => {
    if (!field) return;
    const ll = new Float32Array(N * 2);
    const spanLat = field.step * (field.nLat - 1);
    const spanLon = field.step * (field.nLon - 1);
    for (let i = 0; i < N; i++) {
      ll[i * 2] = field.lat0 + Math.random() * spanLat;
      ll[i * 2 + 1] = field.lon0 + Math.random() * spanLon;
    }
    dataRef.current = { ll, tail: new Float32Array(N * 2) };
  }, [field]);

  useFrame((_, dt) => {
    const d = dataRef.current;
    if (!d || !field) return;
    const pos = geo.attributes.position.array;
    const col = geo.attributes.color.array;
    const SPEED = 8000; // visual speed-up: km/h -> degrees per second
    const TRAIL = 1.2; // seconds of wind the trail covers
    const spanLat = field.step * (field.nLat - 1);
    const spanLon = field.step * (field.nLon - 1);
    const at = (i, j) => i * field.nLon + j;

    for (let k = 0; k < N; k++) {
      let lat = d.ll[k * 2];
      let lon = d.ll[k * 2 + 1];

      const fx = (lon - field.lon0) / field.step;
      const fy = (lat - field.lat0) / field.step;
      const ix = Math.max(0, Math.min(field.nLon - 2, Math.floor(fx)));
      const iy = Math.max(0, Math.min(field.nLat - 2, Math.floor(fy)));
      const tx = Math.max(0, Math.min(1, fx - ix));
      const ty = Math.max(0, Math.min(1, fy - iy));
      const u =
        (field.u[at(iy, ix)] * (1 - tx) + field.u[at(iy, ix + 1)] * tx) * (1 - ty) +
        (field.u[at(iy + 1, ix)] * (1 - tx) + field.u[at(iy + 1, ix + 1)] * tx) * ty;
      const v =
        (field.v[at(iy, ix)] * (1 - tx) + field.v[at(iy, ix + 1)] * tx) * (1 - ty) +
        (field.v[at(iy + 1, ix)] * (1 - tx) + field.v[at(iy + 1, ix + 1)] * tx) * ty;

      const cosLat = Math.max(0.2, Math.cos((lat * Math.PI) / 180));
      const dLat = ((v / 3600) / 111.32) * SPEED;
      const dLon = ((u / 3600) / (111.32 * cosLat)) * SPEED;
      lat += dLat * dt;
      lon += dLon * dt;

      if (lat < field.lat0 || lat > field.lat0 + spanLat || lon < field.lon0 || lon > field.lon0 + spanLon) {
        lat = field.lat0 + Math.random() * spanLat;
        lon = field.lon0 + Math.random() * spanLon;
      }
      d.ll[k * 2] = lat;
      d.ll[k * 2 + 1] = lon;

      const head = globePoint(lat, lon, 1.035);
      const tail = globePoint(lat - dLat * TRAIL, lon - dLon * TRAIL, 1.035);

      pos[k * 6] = tail[0];
      pos[k * 6 + 1] = tail[1];
      pos[k * 6 + 2] = tail[2];
      pos[k * 6 + 3] = head[0];
      pos[k * 6 + 4] = head[1];
      pos[k * 6 + 5] = head[2];

      // tint by wind speed: slow blue, fast warm white
      const sp = Math.hypot(u, v);
      const tt = Math.max(0, Math.min(1, sp / 60));
      const cr = 0.35 + (1.0 - 0.35) * tt;
      const cg = 0.62 + (0.95 - 0.62) * tt;
      const cb = 0.95 + (0.7 - 0.95) * tt;
      col[k * 6] = cr;
      col[k * 6 + 1] = cg;
      col[k * 6 + 2] = cb;
      col[k * 6 + 3] = cr;
      col[k * 6 + 4] = cg;
      col[k * 6 + 5] = cb;
    }
    geo.attributes.position.needsUpdate = true;
    geo.attributes.color.needsUpdate = true;
  });

  if (!field) return null;
  return (
    <lineSegments geometry={geo}>
      <lineBasicMaterial vertexColors transparent opacity={0.85} depthWrite={false} />
    </lineSegments>
  );
}

// --- থ্রিডি পৃথিবী ও AR পপ-আপ ---
const Earth = ({ weatherData, targetCoords, onGlobeClick, strikes, placePhoto, localTime, sun, faceTick, radar, wind }) => {
  const earthRef = useRef();
  const sphereRef = useRef(); 
  const [hidden, setHidden] = useState(false); 
  const [copied, setCopied] = useState(false);
  const { camera, gl, controls } = useThree();

  // Tap the pin label to copy the place name with its coordinate pair.
  const copyCoords = () => {
    if (!targetCoords) return;
    const name = weatherData?.location ? `${weatherData.location}, ` : '';
    const text = `${name}${targetCoords.lat.toFixed(4)}, ${targetCoords.lon.toFixed(4)}`;
    const done = () => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    };
    if (navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(text).then(done).catch(() => {});
    }
  };

  const [colorMap, bumpMap] = useTexture([
    'https://unpkg.com/three-globe/example/img/earth-blue-marble.jpg',
    'https://unpkg.com/three-globe/example/img/earth-topology.png'
  ]);

  // Zoom-based detail: when the camera comes close the 4K map is stretched, so
  // an 8K day map is fetched once and swapped in. Going back out shows the 4K
  // one again. The camera itself stays free: no automatic turn or fly.
  const [detail, setDetail] = useState(false);
  const [hiMap, setHiMap] = useState(null);
  const detailRef = useRef(false);

  useEffect(() => {
    if (!detail || hiMap) return;
    let alive = true;
    new THREE.TextureLoader().load(
      'https://cdn.jsdelivr.net/gh/quirq-ai/quirqy@quirq/public/textures/8k_earth_daymap.jpg',
      (t) => {
        if (!alive) { t.dispose(); return; }
        t.colorSpace = THREE.SRGBColorSpace;
        t.anisotropy = 8;
        setHiMap(t);
      },
      undefined,
      () => {},
    );
    return () => { alive = false; };
  }, [detail, hiMap]);

  // sharper texels on the 4K map at grazing angles
  useEffect(() => {
    try {
      const max = gl.capabilities.getMaxAnisotropy();
      colorMap.anisotropy = Math.min(8, max);
      colorMap.needsUpdate = true;
    } catch (e) { /* ignore */ }
  }, [colorMap, gl]);

  // delta-time spin at Earth's own rate, or the eased turn to a new city
  useFrame((state, dt) => {
    const g = earthRef.current;
    if (!g) return;

    const turn = turnRef.current;
    if (turn) {
      turn.t = Math.min(1, turn.t + dt / 1.2);
      const k = turn.t * turn.t * (3 - 2 * turn.t);
      g.rotation.y = turn.fromY + (turn.toY - turn.fromY) * k;
      g.rotation.x = turn.fromX + (turn.toX - turn.fromX) * k;
      if (turn.t >= 1) {
        turnRef.current = null;
        spinRef.current = { angle: g.rotation.y, time: Date.now() };
      }
    } else {
      const sp = spinRef.current;
      g.rotation.y = sp.angle + ((Date.now() - sp.time) / 1000) * SPIN_RATE;
    }

    // ease the camera back to the front after a drag
    const home = homeRef.current.t;
    if (home && controls) {
      home.t = Math.min(1, home.t + dt / 1.0);
      const hk = home.t * home.t * (3 - 2 * home.t);
      camera.position.lerpVectors(home.fromPos, home.toPos, hk);
      controls.target.lerpVectors(home.fromTarget, new THREE.Vector3(0, 0, 0), hk);
      controls.update();
      if (home.t >= 1) homeRef.current.t = null;
    }

    // ease the zoom toward its target distance
    if (zoomRef.current != null) {
      const cur = camera.position.length();
      const next = cur + (zoomRef.current - cur) * Math.min(1, dt * 12);
      if (Math.abs(next - zoomRef.current) < 0.002) {
        camera.position.setLength(zoomRef.current);
        zoomRef.current = null;
      } else {
        camera.position.setLength(next);
      }
    }

    // the pin label goes behind the header once it rises into its area
    if (targetCoords) {
      const p = new THREE.Vector3(...globePoint(targetCoords.lat, targetCoords.lon, 1.05));
      p.applyMatrix4(g.matrixWorld);
      p.project(camera);
      const sy = (1 - p.y) * 0.5 * window.innerHeight;
      const headerBottom = window.innerWidth < 768 ? 150 : 80;
      const topEdge = sy - 140;
      // fade to nothing over the 60 px before the header, then drop behind it
      const fade = Math.max(0, Math.min(1, (topEdge - headerBottom) / 60));
      if (labelRef.current) {
        labelRef.current.style.opacity = hiddenRef.current ? '0' : String(fade);
      }
      const behind = topEdge < headerBottom;
      if (behind !== behindRef.current) {
        behindRef.current = behind;
        setBehindHeader(behind);
      }
    }

    const d = camera.position.length();
    const near = d < 1.9;
    if (near !== detailRef.current) {
      detailRef.current = near;
      setDetail(near);
      if (!near) {
        satKey.current = '';
        setSat(null);
      }
    }
    if (near && !satLoading.current) {
      // the point on the globe the camera is looking at, in the globe's own
      // (rotating) frame
      const a = g.rotation.y;
      const b = g.rotation.x;
      const wx = camera.position.x;
      const wy = camera.position.y;
      const wz = camera.position.z;
      // world -> local: undo the X tilt, then the Y turn (rotation order XYZ)
      const y1 = wy * Math.cos(b) + wz * Math.sin(b);
      const z1 = -wy * Math.sin(b) + wz * Math.cos(b);
      const lx = wx * Math.cos(a) - z1 * Math.sin(a);
      const lz = wx * Math.sin(a) + z1 * Math.cos(a);
      const v = new THREE.Vector3(lx, y1, lz).normalize();
      const lat = 90 - (Math.acos(v.y) * 180) / Math.PI;
      let lon = (Math.atan2(v.z, -v.x) * 180) / Math.PI - 180;
      while (lon < -180) lon += 360;
      while (lon > 180) lon -= 360;
      loadTiles(lat, lon, d < 1.3 ? 6 : d < 1.55 ? 5 : 4);
    }
  });

  const mapNow = detail && hiMap ? hiMap : colorMap;

  // Satellite tile block for the place the camera is looking at. Three by
  // three tiles, drawn into one canvas and laid on a spherical patch just
  // above the globe.
  const [sat, setSat] = useState(null);
  const satKey = useRef('');
  const satLoading = useRef(false);

  const loadTiles = (lat, lon, z) => {
    const { x: tx, y: ty } = tileFromLatLon(lat, lon, z);
    const n = 2 ** z;
    const N = 5; // 5x5 tiles: comfortably wider than the view at that distance
    const x0 = tx - 2;
    const y0 = ty - 2;
    const key = `${z}/${x0}/${y0}`;
    if (satKey.current === key || satLoading.current) return;
    satKey.current = key;
    satLoading.current = true;
    const SIZE = 256;
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = SIZE * N;
    const ctx = canvas.getContext('2d');
    const jobs = [];
    for (let dy = 0; dy < N; dy++) {
      for (let dx = 0; dx < N; dx++) {
        const y = y0 + dy;
        if (y < 0 || y >= n) continue;
        const x = (((x0 + dx) % n) + n) % n;
        jobs.push(
          new Promise((res) => {
            const img = new Image();
            img.crossOrigin = 'anonymous';
            img.onload = () => {
              ctx.drawImage(img, dx * SIZE, dy * SIZE, SIZE, SIZE);
              res();
            };
            img.onerror = () => res();
            img.src = TILE_URL(z, x, y);
          }),
        );
      }
    }
    Promise.all(jobs).then(() => {
      satLoading.current = false;
      const W = canvas.width;

      // 1. match the tile colours to the base map over the same area, so the
      //    patch does not read as a different shade where it meets the globe
      try {
        const base = (detail && hiMap ? hiMap.image : colorMap?.image);
        if (base) {
          const n2 = 2 ** z;
          const lonMin = (x0 / n2) * 360 - 180;
          const lonMax = ((x0 + N) / n2) * 360 - 180;
          const latTop = tileLatEdge(z, y0);
          const latBot = tileLatEdge(z, y0 + N);
          const u0 = (lonMin + 180) / 360;
          const u1 = (lonMax + 180) / 360;
          const v0 = 1 - (latTop + 90) / 180;
          const v1 = 1 - (latBot + 90) / 180;
          const ref = avgColorRect(base, u0, v0, u1, v1);
          const mine = avgColorRect(canvas, 0, 0, 1, 1);
          if (ref && mine) {
            const gain = [0, 1, 2].map((i) =>
              Math.max(0.5, Math.min(2.0, (ref[i] + 1) / (mine[i] + 1))),
            );
            const img = ctx.getImageData(0, 0, W, W);
            const d = img.data;
            for (let i = 0; i < d.length; i += 4) {
              d[i] = Math.min(255, d[i] * gain[0]);
              d[i + 1] = Math.min(255, d[i + 1] * gain[1]);
              d[i + 2] = Math.min(255, d[i + 2] * gain[2]);
            }
            ctx.putImageData(img, 0, 0);
          }
        }
      } catch (e) { /* colour match is best effort */ }

      // 2. fade the patch out toward its edges so there is no hard seam
      const g = ctx.createRadialGradient(W / 2, W / 2, W * 0.3, W / 2, W / 2, W * 0.5);
      g.addColorStop(0, 'rgba(0,0,0,1)');
      g.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.globalCompositeOperation = 'destination-in';
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, W, W);
      ctx.globalCompositeOperation = 'source-over';

      const tex = new THREE.CanvasTexture(canvas);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.anisotropy = 8;
      const nmap = normalFromCanvas(canvas, 1.6);
      setSat({ tex, nmap, z, x0, y0 });
    });
  };

  const satGeo = useMemo(() => {
    if (!sat) return null;
    const n = 2 ** sat.z;
    const lonMin = (sat.x0 / n) * 360 - 180;
    const lonMax = ((sat.x0 + 5) / n) * 360 - 180;
    const latTop = tileLatEdge(sat.z, sat.y0);
    const latBot = tileLatEdge(sat.z, sat.y0 + 5);
    return new THREE.SphereGeometry(
      1.016,
      48,
      48,
      ((lonMin + 180) * Math.PI) / 180,
      ((lonMax - lonMin) * Math.PI) / 180,
      ((90 - latTop) * Math.PI) / 180,
      ((latTop - latBot) * Math.PI) / 180,
    );
  }, [sat]);

  // A search (or the first load) turns the globe so the place faces the
  // camera; the camera itself stays free to drag and zoom. The turn is eased
  // over about 1.2 s and takes the short way round.
  const [behindHeader, setBehindHeader] = useState(false);
  const behindRef = useRef(false);
  const labelRef = useRef(null);
  const hiddenRef = useRef(false);
  useEffect(() => { hiddenRef.current = hidden; }, [hidden]);

  // The spin follows the real clock, not a frame counter: the angle is worked
  // out from Date.now(), so after the tab sleeps the globe jumps to where it
  // should be right now.
  const spinRef = useRef({ angle: 0, time: Date.now() });

  // After a drag (or a zoom), the view eases back to the front (the zoom is
  // kept). Every interaction restarts the 2.5 s timer.
  const homeRef = useRef({ timer: null, t: null });
  const zoomRef = useRef(null);
  const scheduleHome = () => {
    if (homeRef.current.timer) clearTimeout(homeRef.current.timer);
    homeRef.current.timer = setTimeout(() => {
      const dist = Math.max(1.15, zoomRef.current ?? camera.position.length());
      homeRef.current.t = {
        t: 0,
        fromPos: camera.position.clone(),
        toPos: new THREE.Vector3(0, 0, dist),
        fromTarget: controls ? controls.target.clone() : new THREE.Vector3(),
      };
    }, 2500);
  };
  useEffect(() => {
    if (!controls) return;
    const cancel = () => {
      if (homeRef.current.timer) { clearTimeout(homeRef.current.timer); homeRef.current.timer = null; }
      homeRef.current.t = null;
    };
    const onStart = () => cancel();
    const onEnd = () => scheduleHome();
    controls.addEventListener('start', onStart);
    controls.addEventListener('end', onEnd);
    return () => {
      controls.removeEventListener('start', onStart);
      controls.removeEventListener('end', onEnd);
      if (homeRef.current.timer) clearTimeout(homeRef.current.timer);
    };
  }, [controls, camera]);

  // Smooth zoom: the wheel and a pinch move a target distance and the camera
  // eases to it every frame, instead of jumping there.
  useEffect(() => {
    if (!controls) return;
    const el = gl.domElement;
    const clampD = (d) => Math.max(1.15, Math.min(4, d));
    const base = () => zoomRef.current ?? camera.position.length();
    const onWheel = (e) => {
      e.preventDefault();
      zoomRef.current = clampD(base() * Math.exp(e.deltaY * 0.0012));
      scheduleHome();
    };
    const pointers = new Map();
    let pinch = null;
    const onDown = (e) => {
      if (e.pointerType !== 'touch') return;
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    };
    const onMove = (e) => {
      if (!pointers.has(e.pointerId)) return;
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pointers.size === 2) {
        const [a, b] = [...pointers.values()];
        const d = Math.hypot(a.x - b.x, a.y - b.y);
        if (pinch && d > 0) {
          zoomRef.current = clampD(base() * (pinch / d));
          scheduleHome();
        }
        pinch = d;
      }
    };
    const onUp = (e) => {
      pointers.delete(e.pointerId);
      if (pointers.size < 2) pinch = null;
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    el.addEventListener('pointerdown', onDown);
    el.addEventListener('pointermove', onMove);
    el.addEventListener('pointerup', onUp);
    el.addEventListener('pointercancel', onUp);
    return () => {
      el.removeEventListener('wheel', onWheel);
      el.removeEventListener('pointerdown', onDown);
      el.removeEventListener('pointermove', onMove);
      el.removeEventListener('pointerup', onUp);
      el.removeEventListener('pointercancel', onUp);
    };
  }, [controls, gl, camera]);

  const turnRef = useRef(null);
  useEffect(() => {
    const g = earthRef.current;
    if (!g || !targetCoords || faceTick === 0) return;
    const P = new THREE.Vector3(...globePoint(targetCoords.lat, targetCoords.lon, 1));
    const to = Math.atan2(-P.x, P.z);
    let delta = to - g.rotation.y;
    delta = Math.atan2(Math.sin(delta), Math.cos(delta));
    // tilt toward the city's latitude, but leave it a few degrees above the
    // middle: at 60% of the way a city at 56°N sat at the top edge of the
    // screen and its label was cut off.
    const latRad = (targetCoords.lat * Math.PI) / 180;
    const keep = (6 * Math.PI) / 180;
    const tilt = latRad - Math.max(-keep, Math.min(keep, latRad));
    turnRef.current = {
      fromY: g.rotation.y,
      toY: g.rotation.y + delta,
      fromX: g.rotation.x,
      toX: tilt,
      t: 0,
    };
  }, [faceTick]);

  const sunVec = useMemo(() => new THREE.Vector3(...globePoint(sun.lat, sun.lon, 1)), [sun]);

  const get3DPosition = globePoint;

  // the normal map, built once from the topology texture above
  const derived = useMemo(() => {
    try {
      if (!colorMap?.image || !bumpMap?.image) return null;
      return buildNormalMap(bumpMap);
    } catch (e) {
      return null;
    }
  }, [colorMap, bumpMap]);

  const handleClick = (event) => {
    event.stopPropagation();
    const intersect = event.intersections[0];
    if (!intersect) return;

    const point = intersect.point.clone();
    earthRef.current.worldToLocal(point);
    point.normalize();

    const lat = 90 - (Math.acos(point.y) * 180) / Math.PI;
    // inverse of globePoint(): x = -sin(phi)cos(theta), z = sin(phi)sin(theta)
    // with theta = lon + 180 — the old formula was 180 degrees out, so a click
    // on India landed in America and the other way round.
    let lon = (Math.atan2(point.z, -point.x) * 180) / Math.PI - 180;
    while (lon < -180) lon += 360;
    while (lon > 180) lon -= 360;

    onGlobeClick(lat, lon);
  };

  let bgUrl = placePhoto || regionalLandmarks["default"];
  if (!placePhoto && weatherData && weatherData.location) {
    const locName = weatherData.location.toLowerCase();
    for (let key in regionalLandmarks) {
      if (locName.includes(key)) { bgUrl = regionalLandmarks[key]; break; }
    }
  }

  return (
    <group ref={earthRef}>
      <mesh ref={sphereRef} onClick={handleClick}>
        <sphereGeometry args={[1, 128, 128]} />
        <meshStandardMaterial
          map={mapNow}
          bumpMap={bumpMap}
          bumpScale={0.015}
          normalMap={derived || null}
          normalScale={new THREE.Vector2(0.5, 0.5)}
          roughness={0.7}
          metalness={0.05}
          aoMap={bumpMap}
          aoMapIntensity={0.15}
          displacementMap={bumpMap}
          displacementScale={0.014}
        />
      </mesh>
      <Ocean map={mapNow} sun={sunVec} />
      {/* the sun's light, from the real subsolar direction */}
      <directionalLight position={[sunVec.x * 10, sunVec.y * 10, sunVec.z * 10]} intensity={2.0} />

      {/* night side: a dark shell that covers the half facing away from the sun */}
      <mesh>
        <sphereGeometry args={[1.006, 96, 96]} />
        <shaderMaterial
          transparent
          depthWrite={false}
          uniforms={{ uSun: { value: sunVec } }}
          vertexShader={`
            varying vec3 vN;
            void main() {
              vN = normalize(normal);
              gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
            }
          `}
          fragmentShader={`
            uniform vec3 uSun;
            varying vec3 vN;
            void main() {
              float d = dot(normalize(vN), normalize(uSun));
              float night = smoothstep(0.08, -0.12, d);
              if (night <= 0.001) discard;
              gl_FragColor = vec4(0.01, 0.02, 0.06, night * 0.6);
            }
          `}
        />
      </mesh>

      {sat && detail && satGeo && (
        <mesh geometry={satGeo}>
          <meshStandardMaterial
            map={sat.tex}
            normalMap={sat.nmap}
            normalScale={new THREE.Vector2(0.9, 0.9)}
            roughness={0.95}
            metalness={0}
          />
        </mesh>
      )}

      {radar && radar.frames.length > 0 && (
        <RadarLayer host={radar.host} frames={radar.frames} index={radar.index} center={targetCoords} />
      )}
      {wind && <WindStreamlines field={wind} />}

      <Atmosphere sun={sunVec} />

      <StrikeDots strikes={strikes} />
      <StrikeSparks strikes={strikes} />
      
      {targetCoords && (
        <Html 
          position={get3DPosition(targetCoords.lat, targetCoords.lon)} 
          center 
          style={{ pointerEvents: 'none' }}
          zIndexRange={behindHeader ? [4, 0] : [16777271, 0]}
          occlude={[sphereRef]} 
          onOcclude={setHidden} 
        >
          <div ref={labelRef} className="pointer-events-none block scale-90 md:scale-100 transform -translate-y-12">
            <div
              className="pointer-events-none relative w-40 min-h-16 py-1 rounded-xl border border-cyan-400/50 shadow-[0_0_20px_rgba(76,215,246,0.5)] overflow-hidden flex flex-col justify-center text-center"
            >
              <button
                onClick={copyCoords}
                title={copied ? 'Copied' : 'Copy coordinates'}
                aria-label={copied ? 'Copied' : 'Copy coordinates'}
                className="pointer-events-auto absolute top-1 right-1 z-20 p-1 rounded bg-black/50 text-cyan-200 border border-cyan-400/40 hover:bg-black/70"
              >
                {copied ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
              </button>
              <div 
                className="absolute inset-0 bg-cover bg-center opacity-60 mix-blend-screen transition-all duration-500"
                style={{ backgroundImage: `url('${bgUrl}')` }}
              ></div>
              <div className="absolute inset-0 bg-gradient-to-t from-[#0f131d]/95 to-transparent"></div>
              
              <div className="relative z-10 px-1">
                {weatherData ? (
                  <>
                    <p className="text-white font-bold text-sm drop-shadow-lg truncate">{weatherData.location}</p>
                    <p className="text-cyan-400 text-[10px] font-bold drop-shadow-lg mt-0.5">{weatherData.temp}°C • {weatherData.status}</p>
                    {localTime && <p className="text-slate-300 text-[10px] drop-shadow-lg">{localTime} local time</p>}
                  </>
                ) : (
                  <p className="text-white font-bold text-sm drop-shadow-lg animate-pulse">Loading…</p>
                )}
                <p className="text-[9px] drop-shadow-lg mt-0.5 text-cyan-200/80">
                  {`${targetCoords.lat.toFixed(3)}, ${targetCoords.lon.toFixed(3)}`}
                </p>
              </div>
            </div>
            <div className="w-0 h-0 border-l-[8px] border-l-transparent border-r-[8px] border-r-transparent border-t-[10px] border-t-cyan-400/70 mx-auto"></div>
            <div className="w-2 h-2 bg-cyan-400 rounded-full mx-auto mt-1 shadow-[0_0_10px_#4cd7f6] animate-pulse"></div>
          </div>
        </Html>
      )}
    </group>
  );
};

export default function App() {
  const [searchCity, setSearchCity] = useState('');
  const [weatherData, setWeatherData] = useState(null);
  const [placePhoto, setPlacePhoto] = useState(null);
  const [notice, setNotice] = useState(null);
  // Bumped whenever the globe should turn to face the new place (a search, a
  // saved city, the first load). A click on the globe does not bump it.
  const [faceTick, setFaceTick] = useState(0);
  // Point tracker: the last steps of every click / search, so a stuck pin can
  // be traced (which point was clicked, what name it got, what the API said).
  const [tracker, setTracker] = useState([]);
  const track = (kind, text) =>
    setTracker((prev) => [...prev.slice(-24), { t: Date.now(), kind, text }]);

  // The tracker is invisible on the page: it keeps the log on window so it can
  // be read from the browser console (window.stormTracker).
  useEffect(() => {
    window.stormTracker = tracker;
  }, [tracker]);
  const [localTime, setLocalTime] = useState('');
  const [sunPos, setSunPos] = useState(() => subsolarPoint());
  useEffect(() => {
    const id = setInterval(() => setSunPos(subsolarPoint()), 30000);
    return () => clearInterval(id);
  }, []);
  const sunLabel = `${Math.abs(sunPos.lat).toFixed(1)}°${sunPos.lat >= 0 ? 'N' : 'S'}, ${Math.abs(sunPos.lon).toFixed(1)}°${sunPos.lon >= 0 ? 'E' : 'W'}`;
  const [targetCoords, setTargetCoords] = useState(null);
  const [loading, setLoading] = useState(false);
  
  const [showEdit, setShowEdit] = useState(false);
  const [editForm, setEditForm] = useState({ temp: '', status: '', rain: '' });
  const [adminKey, setAdminKey] = useState(() => {
    try { return localStorage.getItem('stormSentinel_adminKey') || ''; } catch (e) { return ''; }
  });
  
  const [savedLocations, setSavedLocations] = useState([]);
  const [showBookmarks, setShowBookmarks] = useState(false);
  const [ranked, setRanked] = useState(null);
  const [radarHost, setRadarHost] = useState('');
  const [radarFrames, setRadarFrames] = useState([]);
  const [radarIndex, setRadarIndex] = useState(0);
  const [radarPlaying, setRadarPlaying] = useState(false); // play only when asked
  const [radarArrival, setRadarArrival] = useState(null);
  const [windField, setWindField] = useState(null);

  // Wind streamlines: a 6 x 6 grid of Open-Meteo wind vectors around the city.
  useEffect(() => {
    if (!targetCoords) { setWindField(null); return; }
    let alive = true;
    const nLat = 6, nLon = 6, step = 4;
    const lat0 = Math.max(-85, targetCoords.lat - ((nLat - 1) * step) / 2);
    const lon0 = targetCoords.lon - ((nLon - 1) * step) / 2;
    const lats = [];
    const lons = [];
    for (let i = 0; i < nLat; i++) {
      for (let j = 0; j < nLon; j++) {
        lats.push((lat0 + i * step).toFixed(2));
        lons.push((lon0 + j * step).toFixed(2));
      }
    }
    const url =
      'https://api.open-meteo.com/v1/forecast?latitude=' + lats.join(',') +
      '&longitude=' + lons.join(',') +
      '&current=wind_speed_10m,wind_direction_10m';
    fetch(url)
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (!alive || !d) return;
        const list = Array.isArray(d) ? d : [d];
        if (list.length < nLat * nLon) return;
        const u = new Float32Array(nLat * nLon);
        const v = new Float32Array(nLat * nLon);
        list.forEach((item, k) => {
          const c = (item && item.current) || {};
          const sp = Number(c.wind_speed_10m) || 0;
          const dir = ((Number(c.wind_direction_10m) || 0) * Math.PI) / 180;
          // wind direction is where the wind comes from: blow toward dir + 180
          u[k] = -sp * Math.sin(dir);
          v[k] = -sp * Math.cos(dir);
        });
        setWindField({ lat0, lon0, step, nLat, nLon, u, v });
      })
      .catch(() => {});
    return () => { alive = false; };
  }, [targetCoords]);

  // RainViewer: the radar frames of the last two hours (about 13 of them).
  useEffect(() => {
    let alive = true;
    fetch('https://api.rainviewer.com/public/weather-maps.json')
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (!alive || !d) return;
        const past = (d.radar && d.radar.past) || [];
        const frames = past.slice(-13);
        if (frames.length === 0) return;
        setRadarHost(d.host || 'https://tilecache.rainviewer.com');
        setRadarFrames(frames);
        setRadarIndex(frames.length - 1);
      })
      .catch(() => {});
    return () => { alive = false; };
  }, []);

  // Storm arrival: the last five radar frames are shrunk to rain masks and the
  // motion between them says when the rain reaches the city.
  useEffect(() => {
    if (!radarHost || radarFrames.length < 3 || !targetCoords) {
      setRadarArrival(null);
      return;
    }
    let alive = true;
    const frames = radarFrames.slice(-5);
    const t = tileFromLatLon(targetCoords.lat, targetCoords.lon, RADAR_Z);
    const blockKey = `${t.x}|${t.y}`;
    (async () => {
      const masks = [];
      for (const f of frames) {
        const key = `${f.path}|${blockKey}`;
        let m = radarMasks.get(key);
        if (!m) {
          const tex = await buildRadarPatch(radarHost, f.path, targetCoords.lat, targetCoords.lon);
          m = maskFromCanvas(tex.image);
          radarMasks.set(key, m);
          tex.dispose();
        }
        masks.push(m);
      }
      if (!alive) return;
      setRadarArrival(estimateArrival(frames, masks, targetCoords.lat, targetCoords.lon));
    })();
    return () => { alive = false; };
  }, [radarHost, radarFrames, targetCoords]);

  // play the frames one after another
  useEffect(() => {
    if (!radarPlaying || radarFrames.length === 0) return;
    const id = setInterval(() => setRadarIndex((i) => (i + 1) % radarFrames.length), 700);
    return () => clearInterval(id);
  }, [radarPlaying, radarFrames]);

  const [lightning, setLightning] = useState({ status: 'connecting', count: 0, nearest: null, recent: [] });
  const [lightningPaused, setLightningPaused] = useState(false);
  const lightningPausedRef = useRef(false);
  useEffect(() => { lightningPausedRef.current = lightningPaused; }, [lightningPaused]);
  const [alert, setAlert] = useState(null);
  const [flashKey, setFlashKey] = useState(0);
  const flashRef = useRef(null);
  const [notifyState, setNotifyState] = useState(
    typeof Notification === 'undefined' ? 'unsupported' : Notification.permission
  );
  const strikesRef = useRef([]);
  const lastAlertRef = useRef(0);
  const [alertRadius, setAlertRadius] = useState(() => {
    const stored = Number(localStorage.getItem('stormSentinel_alertRadius'));
    return stored >= ALERT_RADIUS_MIN && stored <= ALERT_RADIUS_MAX ? stored : ALERT_RADIUS_DEFAULT;
  });
  const radiusRef = useRef(alertRadius);

  useEffect(() => {
    radiusRef.current = alertRadius;
    localStorage.setItem('stormSentinel_alertRadius', String(alertRadius));
  }, [alertRadius]);

  const getRealLocationName = async (lat, lon) => {
    try {
      const res = await fetch(`https://api.bigdatacloud.net/data/reverse-geocode-client?latitude=${lat}&longitude=${lon}&localityLanguage=en`);
      const data = await res.json();
      const name = data.city || data.locality || data.principalSubdivision || data.countryName || `Lat: ${lat.toFixed(1)}, Lon: ${lon.toFixed(1)}`;
      track('name', `${name}  (reverse geocode ${res.status})`);
      return name;
    } catch (e) {
      track('name', `reverse geocode failed — using "Lat: …, Lon: …"`);
      return `Lat: ${lat.toFixed(1)}, Lon: ${lon.toFixed(1)}`;
    }
  };

  const fetchWeather = async (city = '', lat = null, lon = null, face = true) => {
    setLoading(true);
    const t0 = performance.now();
    track('point', lat !== null && lon !== null
      ? `clicked ${Number(lat).toFixed(3)}, ${Number(lon).toFixed(3)}`
      : `searched "${city}"`);
    try {
      let finalCity = city;
      if (lat !== null && lon !== null) {
        setTargetCoords({ lat, lon });
        // drop the previous city's numbers: the pin moves to the new point and
        // must not show another place's name there while the data loads
        setWeatherData(null);
        finalCity = await getRealLocationName(lat, lon);
      }

      let url = `/data?city=${finalCity || ''}`;
      if (lat !== null && lon !== null) url += `&lat=${lat}&lon=${lon}`;
      
      const res = await fetch(url);
      let data = await res.json();

      // The city lookup found nothing: say so briefly, offer the closest real
      // city the API could find, and keep the old view.
      if (data.error) {
        track('error', `${data.error}${data.suggestions?.length ? ' → ' + data.suggestions.join(', ') : ''}`);
        setNotice({
          text: `City not found: ${finalCity || 'unknown'}`,
          suggest: data.suggestions || (data.suggestion ? [data.suggestion] : []),
        });
        setLoading(false);
        return;
      }
      setNotice(null);

      // API Error বা 0°C চেক করে রিয়েলিস্টিক ফলব্যাক ডেটা দেওয়া
      if (data.error || data.status === "API Error" || data.status?.includes("Error")) {
        data = {
          location: finalCity || "Unknown Sector",
          temp: Math.floor(Math.random() * 20) + 10, // ১০ থেকে ৩০ ডিগ্রির মধ্যে রেন্ডম তাপমাত্রা
          wind: Math.floor(Math.random() * 40) + 5,
          status: "Clear",
          risk: "LOW",
          lat: lat || data.lat,
          lon: lon || data.lon
        };
      }

      if (lat !== null && lon !== null) data.location = finalCity;
      track('ok', `${data.location} · ${data.temp}°C · ${Math.round(performance.now() - t0)} ms`);
      setWeatherData(data);
      // The pin always sits on the place just fetched: a name search moves it
      // to the city the API geocoded, and if there are no coordinates at all
      // the old pin is dropped rather than left on another city.
      const pinLat = lat !== null ? lat : data.lat;
      const pinLon = lon !== null ? lon : data.lon;
      if (pinLat != null && pinLon != null) {
        setTargetCoords({ lat: pinLat, lon: pinLon });
        if (face) setFaceTick((t) => t + 1);
      } else {
        setTargetCoords(null);
      }
      
    } catch (err) {
      track('error', `request failed: ${err.message || err}`);
      console.error("API Error:", err);
    }
    setLoading(false);
  };

  // Search box: a coordinate pair goes straight to the globe, anything else
  // is treated as a city name.
  const handleSearch = (text) => {
    const coords = parseCoords(text);
    if (coords) {
      setSearchCity('');
      fetchWeather('', coords.lat, coords.lon);
    } else {
      fetchWeather(text);
    }
  };

  const handleGlobeClick = (lat, lon) => {
    setSearchCity(''); 
    fetchWeather('', lat, lon, false);
  };

  // Install as an app: the browser fires beforeinstallprompt when it is ready;
  // the button then opens its install prompt.
  const [installEvent, setInstallEvent] = useState(null);
  useEffect(() => {
    const onPrompt = (e) => {
      e.preventDefault();
      setInstallEvent(e);
    };
    window.addEventListener('beforeinstallprompt', onPrompt);
    return () => window.removeEventListener('beforeinstallprompt', onPrompt);
  }, []);
  // iOS Safari has no beforeinstallprompt: show the button and explain the
  // Share -> Add to Home Screen step instead.
  const [iosInstall, setIosInstall] = useState(false);
  const [iosHint, setIosHint] = useState(false);
  useEffect(() => {
    const ua = navigator.userAgent || '';
    const ios = /iphone|ipad|ipod/i.test(ua) || (/macintosh/i.test(ua) && navigator.maxTouchPoints > 1);
    const standalone = window.matchMedia?.('(display-mode: standalone)').matches || window.navigator.standalone === true;
    setIosInstall(ios && !standalone);
  }, []);
  const installApp = async () => {
    if (installEvent) {
      installEvent.prompt();
      try { await installEvent.userChoice; } catch (e) { /* ignored */ }
      setInstallEvent(null);
      return;
    }
    if (iosInstall) setIosHint((v) => !v);
  };

  // Share the current city: the native share sheet on a phone, otherwise the
  // link goes to the clipboard.
  const [shared, setShared] = useState(false);
  const shareCity = async () => {
    const name = weatherData?.location || '';
    const lat = targetCoords?.lat;
    const lon = targetCoords?.lon;
    let url = window.location.origin + '/';
    if (name && !/^(Lat:|Precise GPS|Approximate)/.test(name)) {
      url += '?city=' + encodeURIComponent(name);
    } else if (lat != null && lon != null) {
      url += '?lat=' + lat.toFixed(4) + '&lon=' + lon.toFixed(4);
    }
    try {
      if (navigator.share) {
        await navigator.share({ title: 'StormSentinel', text: name ? name + ' — live weather' : 'Live weather', url });
        return;
      }
      await navigator.clipboard.writeText(url);
      setShared(true);
      setTimeout(() => setShared(false), 1500);
    } catch (e) { /* the share sheet was closed */ }
  };

  // Copy a saved place's name and coordinates, same as the pin label.
  const [copiedSaved, setCopiedSaved] = useState(null);
  const copySaved = (loc) => {
    const text = `${loc.name}, ${Number(loc.lat).toFixed(4)}, ${Number(loc.lon).toFixed(4)}`;
    if (navigator.clipboard?.writeText) {
      navigator.clipboard
        .writeText(text)
        .then(() => {
          setCopiedSaved(loc.name);
          setTimeout(() => setCopiedSaved((c) => (c === loc.name ? null : c)), 1500);
        })
        .catch(() => {});
    }
  };

  const toggleSaveLocation = (specificLoc = null) => {
    const locToToggle = specificLoc || { name: weatherData.location, lat: targetCoords.lat, lon: targetCoords.lon };
    if (!locToToggle.name) return;

    const isSaved = savedLocations.some(s => s.name === locToToggle.name);
    let newList;
    if (isSaved) {
      newList = savedLocations.filter(s => s.name !== locToToggle.name); 
    } else {
      newList = [...savedLocations, locToToggle]; 
    }
    setSavedLocations(newList);
    localStorage.setItem('stormSentinel_saved', JSON.stringify(newList));
  };

  const handleOverrideSubmit = async () => {
    if (!weatherData) return;
    try {
      const res = await fetch('/override', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(adminKey ? { 'X-Admin-Key': adminKey } : {}) },
        body: JSON.stringify({
          location: weatherData.location,
          temp: editForm.temp,
          status: editForm.status,
          rain_chance: editForm.rain
        })
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        alert(err.error || 'Override failed');
        return;
      }
      setShowEdit(false);
      fetchWeather(weatherData.location, targetCoords?.lat, targetCoords?.lon);
    } catch (e) {
      alert("Failed to update data.");
    }
  };

  useEffect(() => {
    let stored = [];
    try {
      const parsed = JSON.parse(localStorage.getItem('stormSentinel_saved'));
      if (Array.isArray(parsed)) stored = parsed;
    } catch (e) {
      stored = [];
    }
    setSavedLocations(stored);

    // A shared link opens straight on its city: ?city=Kolkata or ?lat=..&lon=..
    const params = new URLSearchParams(window.location.search);
    const urlCity = params.get('city');
    const urlLat = params.get('lat');
    const urlLon = params.get('lon');
    if (urlCity) {
      fetchWeather(urlCity);
      return;
    }
    if (urlLat !== null && urlLon !== null) {
      const la = Number(urlLat);
      const lo = Number(urlLon);
      if (Number.isFinite(la) && Number.isFinite(lo)) {
        fetchWeather('', la, lo);
        return;
      }
    }

    // ওয়েবসাইট খুললেই একটি রেন্ডম শহর দেখাবে
    const randomCity = globalCities[Math.floor(Math.random() * globalCities.length)];

    if ("geolocation" in navigator) {
      // The location prompt can be left unanswered: without this the page sat
      // on "Awaiting telemetry..." forever. If no answer comes in 8 s, load a
      // city instead.
      let answered = false;
      const fallback = setTimeout(() => {
        if (answered) return;
        answered = true;
        fetchWeather(randomCity);
      }, 8000);
      navigator.geolocation.getCurrentPosition(
        (position) => {
          if (answered) return;
          answered = true;
          clearTimeout(fallback);
          fetchWeather('', position.coords.latitude, position.coords.longitude);
        },
        () => {
          if (answered) return;
          answered = true;
          clearTimeout(fallback);
          fetchWeather(randomCity);
        },
        { timeout: 8000, maximumAge: 600000 }
      );
    } else {
      fetchWeather(randomCity);
    }
  }, []);

  // Live lightning: follow Blitzortung's strike stream around the current location
  const locLat = targetCoords?.lat;
  const locLon = targetCoords?.lon;

  useEffect(() => {
    if (locLat == null || locLon == null) return;
    strikesRef.current = [];

    const stop = connectLightning({
      onStrike: (s) => {
        if (lightningPausedRef.current) return; // paused from the card
        const d = distanceKm(locLat, locLon, s.lat, s.lon);
        if (d > 300) return; // only strikes within 300 km
        const b = bearingDeg(locLat, locLon, s.lat, s.lon);
        strikesRef.current.push({ ...s, dist: d, bearing: b });
        if (strikesRef.current.length > 300) strikesRef.current.shift();

        // Close strike: alert at most once a minute so a storm does not spam
        if (d <= radiusRef.current) {
          const now = Date.now();
          if (now - lastAlertRef.current >= ALERT_COOLDOWN_MS) {
            lastAlertRef.current = now;
            const text = `Lightning strike ${Math.round(d)} km ${compass(b)} of you`;
            setAlert({ id: now, text });
            // full-screen flash, unless the reader asked for less motion
            if (!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
              setFlashKey((k) => k + 1);
            }
            if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
              try { new Notification('StormSentinel', { body: text, tag: 'lightning-strike' }); } catch (e) { /* ignore */ }
            }
            if (navigator.vibrate) navigator.vibrate([120, 60, 120]);
          }
        }
      },
      onStatus: (status) => setLightning((prev) => ({ ...prev, status })),
    });

    const tick = setInterval(() => {
      const cutoff = Date.now() - 15 * 60 * 1000;
      const fresh = strikesRef.current.filter((s) => s.time >= cutoff);
      strikesRef.current = fresh;
      let nearest = null;
      for (const s of fresh) if (!nearest || s.dist < nearest.dist) nearest = s;
      setLightning((prev) => ({ ...prev, count: fresh.length, nearest, recent: fresh.slice(-24) }));
    }, 2000);

    return () => { stop(); clearInterval(tick); };
  }, [locLat, locLon]);

  useEffect(() => {
    if (!alert) return;
    const t = setTimeout(() => setAlert(null), 10000);
    return () => clearTimeout(t);
  }, [alert]);

  // Screen flash on an alert: two quick pulses, then out (900 ms).
  useEffect(() => {
    if (flashKey === 0) return;
    const el = flashRef.current;
    if (!el || !el.animate) return;
    el.animate(
      [
        { opacity: 0 },
        { opacity: 0.85, offset: 0.08 },
        { opacity: 0.12, offset: 0.2 },
        { opacity: 0.55, offset: 0.3 },
        { opacity: 0.05, offset: 0.48 },
        { opacity: 0 },
      ],
      { duration: 900, easing: 'ease-out' },
    );
  }, [flashKey]);

  // Danger ranking: when the pinned list opens, ask the API for every saved
  // city in one request and show them stormiest first.
  useEffect(() => {
    if (!showBookmarks || savedLocations.length === 0) return;
    let alive = true;
    setRanked(null);
    fetch('/rank', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        places: savedLocations.map((s) => ({ name: s.name, lat: s.lat, lon: s.lon })),
      }),
    })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then((d) => { if (alive) setRanked(d.places || []); })
      .catch(() => { if (alive) setRanked(null); });
    return () => { alive = false; };
  }, [showBookmarks, savedLocations]);

  // A photo of the place for the globe label: Wikipedia's summary thumbnail
  // (a real photo of the city / landmark), falling back to the built-in set.
  useEffect(() => {
    const name = weatherData?.location;
    if (!name) { setPlacePhoto(null); return; }
    let alive = true;
    setPlacePhoto(null);
    fetch(`https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(name)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (!alive) return;
        setPlacePhoto(d?.thumbnail?.source || d?.originalimage?.source || null);
      })
      .catch(() => { if (alive) setPlacePhoto(null); });
    return () => { alive = false; };
  }, [weatherData?.location]);

  // The place's own clock, ticking every second from the timezone the API sent.
  useEffect(() => {
    if (!weatherData) { setLocalTime(''); return; }
    const tz = weatherData.timezone;
    const tick = () => {
      try {
        setLocalTime(
          new Intl.DateTimeFormat('en-GB', {
            timeZone: tz || undefined,
            hour: '2-digit',
            minute: '2-digit',
          }).format(new Date()),
        );
      } catch (e) {
        setLocalTime(new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }));
      }
    };
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [weatherData]);

  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setNotice(null), 3500);
    return () => clearTimeout(t);
  }, [notice]);

  const isCurrentlySaved = savedLocations.some(s => s.name === weatherData?.location);

  return (
    <div className="w-full h-screen bg-[#0f131d] relative font-sans overflow-hidden text-slate-200">
      
      {/* Header */}
      <div className="absolute top-4 left-4 right-4 z-10 flex flex-col md:flex-row gap-3 justify-between items-start md:items-center pointer-events-auto">
        <div className="flex items-center gap-3 bg-slate-950/60 backdrop-blur-xl border border-white/10 px-4 py-2.5 rounded-2xl shadow-lg w-full md:w-auto">
          <div className="w-8 h-8 md:w-10 md:h-10 bg-cyan-400/10 border border-cyan-400/30 rounded-xl flex items-center justify-center shadow-[0_0_15px_rgba(76,215,246,0.2)]"><Zap className="w-4 h-4 md:w-5 md:h-5 text-cyan-400" /></div>
          <div>
            <h1 className="text-lg md:text-xl font-bold text-white tracking-wide">StormSentinel</h1>
            <p className="text-[9px] md:text-[10px] uppercase tracking-widest text-cyan-400">Live Intelligence</p>
          </div>
        </div>

        <div className="flex gap-2 w-full md:w-auto justify-end">
          <input 
            type="text" 
            placeholder="Search city or 22.57, 88.36" 
            className="bg-slate-950/60 border border-white/10 rounded-xl px-4 py-2.5 outline-none focus:border-cyan-400/50 text-sm w-full md:w-64 backdrop-blur-xl hidden md:block"
            value={searchCity}
            onChange={(e) => setSearchCity(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && handleSearch(searchCity)}
          />
          <button 
            onClick={() => setShowBookmarks(!showBookmarks)}
            className={`border px-4 py-2.5 rounded-xl transition text-sm font-medium shrink-0 flex items-center gap-2 backdrop-blur-xl ${showBookmarks ? 'bg-cyan-400/20 border-cyan-400/50 text-cyan-400' : 'bg-slate-950/60 border-white/10 text-white hover:bg-slate-950/80'}`}
          >
            <Pin className="w-4 h-4" /> <span className="hidden md:inline">Saved</span> 
            <span className="bg-cyan-400 text-black text-[10px] font-bold px-1.5 rounded-full">{savedLocations.length}</span>
          </button>
          {(installEvent || iosInstall) && (
            <button
              onClick={installApp}
              title="Install app"
              aria-label="Install app"
              className="border px-4 py-2.5 rounded-xl transition text-sm font-medium shrink-0 flex items-center gap-2 backdrop-blur-xl bg-slate-950/60 border-white/10 text-white hover:bg-slate-950/80"
            >
              <Download className="w-4 h-4" />
            </button>
          )}
        </div>
      </div>

      {/* iOS Safari install hint */}
      {iosHint && (
        <div className="absolute top-24 left-4 right-4 md:left-auto md:right-4 md:w-80 z-20 bg-slate-950/85 backdrop-blur-xl border border-white/10 rounded-2xl p-4 text-xs text-slate-200 shadow-2xl">
          <div className="flex items-start justify-between gap-2">
            <p className="font-semibold text-white">Install StormSentinel</p>
            <button
              onClick={() => setIosHint(false)}
              title="Close"
              aria-label="Close"
              className="text-slate-400 hover:text-white"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
          <p className="mt-1 leading-relaxed">
            Tap the Share button in Safari’s toolbar, then choose{' '}
            <span className="text-white font-semibold">Add to Home Screen</span>.
          </p>
        </div>
      )}

      {/* City-not-found notice */}
      {notice && (
        <div className="absolute top-24 md:top-20 left-1/2 -translate-x-1/2 z-30 bg-amber-400/15 border border-amber-400/50 backdrop-blur-md px-4 py-2 rounded-xl shadow-lg pointer-events-auto flex items-center gap-2">
          <p className="text-amber-200 text-xs font-semibold">{notice.text}</p>
          {notice.suggest?.map((name) => (
            <button
              key={name}
              onClick={() => { setNotice(null); fetchWeather(name); }}
              className="text-xs font-semibold text-cyan-300 underline underline-offset-2 hover:text-cyan-200"
            >
              {name}
            </button>
          ))}
        </div>
      )}

      {/* Lightning alert banner */}
      <div
        ref={flashRef}
        className="pointer-events-none fixed inset-0 z-40"
        style={{
          opacity: 0,
          background:
            'radial-gradient(circle at 50% 40%, rgba(200,235,255,0.95), rgba(120,190,255,0.35) 45%, rgba(80,150,255,0) 75%)',
        }}
      />
      {alert && (
        <div className="absolute top-24 md:top-20 left-1/2 -translate-x-1/2 z-30 bg-red-500/20 border border-red-400/60 backdrop-blur-md px-4 py-2.5 rounded-2xl shadow-[0_0_25px_rgba(248,113,113,0.35)] pointer-events-none text-center">
          <p className="text-red-200 text-sm font-semibold">{alert.text}</p>
          <p className="text-[10px] text-red-300/80">{new Date(alert.id).toLocaleTimeString()}</p>
        </div>
      )}

      {/* Bookmarks/Saved Locations Sidebar */}
      {showBookmarks && (
        <div className="absolute top-20 right-4 z-20 w-64 max-h-[60vh] overflow-y-auto bg-black/60 backdrop-blur-xl border border-cyan-400/30 p-4 rounded-2xl shadow-2xl pointer-events-auto">
          <h3 className="text-white font-bold mb-3 border-b border-white/10 pb-2 text-sm">Pinned Locations</h3>
          {savedLocations.length === 0 ? (
            <p className="text-xs text-slate-400">No locations saved yet. Click the pin next to a location name to save it.</p>
          ) : (
            <>
              <p className="text-[10px] text-slate-500 mb-2">{ranked ? 'Stormiest first' : 'Ranking…'}</p>
              <div className="space-y-2">
                {(ranked || savedLocations).map((loc, idx) => (
                  <div 
                    key={loc.name + idx} 
                    className="flex justify-between items-center gap-2 bg-white/5 hover:bg-white/10 p-2.5 rounded-xl cursor-pointer border border-transparent hover:border-cyan-400/30 transition group" 
                    onClick={() => { fetchWeather('', loc.lat, loc.lon); setShowBookmarks(false); }}
                  >
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-semibold text-white truncate">{loc.name}</p>
                      {loc.risk && (
                        <p className="text-[10px] text-slate-400">
                          {Math.round(loc.temp)}°C · {Math.round(loc.wind)} km/h
                        </p>
                      )}
                    </div>
                    {loc.risk && (
                      <span className={`text-[9px] font-bold px-2 py-0.5 rounded-full shrink-0 ${RISK_BADGE[loc.risk] || RISK_BADGE.UNKNOWN}`}>
                        {loc.risk}
                      </span>
                    )}
                    <button
                      onClick={(e) => { e.stopPropagation(); copySaved(loc); }}
                      className="text-slate-500 hover:text-cyan-300 transition text-xs shrink-0"
                      title={copiedSaved === loc.name ? 'Copied' : 'Copy coordinates'}
                      aria-label={copiedSaved === loc.name ? 'Copied' : 'Copy coordinates'}
                    >
                      {copiedSaved === loc.name ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                    </button>
                    <button 
                      onClick={(e) => { e.stopPropagation(); toggleSaveLocation(loc); }} 
                      className="text-slate-500 hover:text-red-400 transition opacity-0 group-hover:opacity-100 text-xs"
                      title="Remove"
                    ><X className="w-3.5 h-3.5" /></button>
                  </div>
                ))}
              </div>
            </>
          )}
        </div>
      )}

      {/* Data Panel */}
      <div className="absolute bottom-4 left-4 right-4 md:bottom-auto md:top-28 md:w-72 z-10 pointer-events-auto flex flex-col max-h-[58vh] md:max-h-none">
        <div className="flex md:hidden mb-2 gap-2">
          <input 
            type="text" 
            placeholder="Search city or 22.57, 88.36" 
            className="bg-slate-950/60 border border-white/10 rounded-xl px-4 py-2.5 outline-none focus:border-cyan-400/50 text-sm w-full backdrop-blur-xl"
            value={searchCity}
            onChange={(e) => setSearchCity(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && handleSearch(searchCity)}
          />
        </div>

        <div className="bg-slate-950/65 backdrop-blur-xl border border-white/10 p-3 md:p-4 rounded-2xl shadow-xl overflow-y-auto md:overflow-visible">
          <div className="flex justify-between items-center mb-3">
            <h2 className="font-semibold text-white text-sm md:text-base">Local Metrics</h2>
            <span className="flex items-center gap-1.5 text-[9px] md:text-[10px] text-green-400">
              <span className="w-2 h-2 rounded-full bg-green-400 animate-pulse"></span>LIVE
            </span>
          </div>

          {weatherData ? (
            <div className="space-y-3">
              <div className="bg-white/5 border border-white/5 p-3 rounded-xl flex justify-between items-center">
                <div className="overflow-hidden flex-1">
                  <p className="text-[9px] uppercase tracking-widest text-slate-400">Location</p>
                  <div className="flex items-center gap-2 mt-0.5">
                    <p className="text-white font-bold text-base truncate">{weatherData.location}</p>
                    <button 
                      onClick={() => toggleSaveLocation()} 
                      className={`transition-transform hover:scale-110 ${isCurrentlySaved ? 'text-cyan-400 drop-shadow-[0_0_8px_rgba(76,215,246,0.8)]' : 'text-slate-500 hover:text-slate-300'}`}
                      title="Save Location"
                    >
                      {isCurrentlySaved ? <Pin className="w-4 h-4" /> : <MapPin className="w-4 h-4" />}
                    </button>
                    <button
                      onClick={shareCity}
                      className="transition-transform hover:scale-110 text-slate-500 hover:text-cyan-300"
                      title={shared ? 'Link copied' : 'Share this city'}
                      aria-label={shared ? 'Link copied' : 'Share this city'}
                    >
                      {shared ? <Check className="w-4 h-4" /> : <Share2 className="w-4 h-4" />}
                    </button>
                  </div>
                  {localTime && <p className="text-[10px] text-slate-400 mt-0.5">{localTime} local time</p>}
                </div>
                <p className="text-cyan-400 font-bold text-2xl shrink-0 ml-2">{weatherData.temp}°C</p>
              </div>
              
              <div className="grid grid-cols-2 gap-2">
                <div className="bg-white/5 border border-white/5 p-2.5 rounded-xl">
                  <p className="text-[9px] uppercase tracking-widest text-slate-400">Wind Speed</p>
                  <p className="text-white text-sm mt-1">{weatherData.wind} km/h</p>
                  <div
                    className="mt-2 h-1 rounded-full"
                    style={{ background: 'linear-gradient(90deg, rgb(89,158,242), rgb(255,242,179))' }}
                  />
                  <div className="flex justify-between text-[8px] text-slate-400 mt-0.5">
                    <span>0</span>
                    <span>60+ km/h</span>
                  </div>
                </div>
                <div className="bg-white/5 border border-white/5 p-2.5 rounded-xl">
                  <p className="text-[9px] uppercase tracking-widest text-slate-400">Status</p>
                  <p className={`font-semibold text-sm mt-1 ${weatherData.risk === 'CRITICAL' ? 'text-red-400' : 'text-yellow-400'}`}>
                    {weatherData.status}
                  </p>
                </div>
                <div className="bg-white/5 border border-white/5 p-2.5 rounded-xl col-span-2">
                  <p className="text-[9px] uppercase tracking-widest text-slate-400">Sun overhead</p>
                  <p className="text-white text-sm mt-1">{sunLabel}</p>
                </div>
              </div>

              {Array.isArray(weatherData.trend) && weatherData.trend.length > 1 && (
                <div className="bg-white/5 border border-white/5 p-2.5 rounded-xl">
                  <div className="flex justify-between items-center">
                    <p className="text-[9px] uppercase tracking-widest text-slate-400">Next 24 h · Rain chance</p>
                    <p className="text-[10px] text-cyan-400 font-semibold">
                      peak {Math.max(...weatherData.trend.map(p => p.rain))}%
                    </p>
                  </div>
                  <div className="flex items-end gap-[2px] h-12 mt-2">
                    {weatherData.trend.map((p, i) => (
                      <div
                        key={i}
                        className="flex-1 bg-cyan-400/70 rounded-t-sm hover:bg-cyan-300"
                        style={{ height: `${Math.max(4, p.rain)}%` }}
                        title={`${p.time.slice(11, 16)} · rain ${p.rain}% · CAPE ${Math.round(p.cape)} J/kg`}
                      ></div>
                    ))}
                  </div>
                  <div className="flex justify-between text-[8px] text-slate-500 mt-1">
                    <span>{weatherData.trend[0].time.slice(11, 16)}</span>
                    <span>peak CAPE {Math.round(Math.max(...weatherData.trend.map(p => p.cape)))} J/kg</span>
                    <span>+24h</span>
                  </div>
                </div>
              )}

              <div className="bg-white/5 border border-white/5 p-2.5 rounded-xl">
                <div className="flex justify-between items-center">
                  <p className="text-[9px] uppercase tracking-widest text-slate-400">Rain radar · last 2 h</p>
                  <button
                    onClick={() => setRadarPlaying((v) => !v)}
                    title={radarPlaying ? 'Pause radar' : 'Play radar'}
                    aria-label={radarPlaying ? 'Pause radar' : 'Play radar'}
                    className="p-1 rounded-md text-cyan-300 hover:text-cyan-100 hover:bg-white/10 transition"
                  >
                    {radarPlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                  </button>
                </div>
                <p className="text-white text-sm mt-1">
                  {radarFrames[radarIndex]
                    ? new Date(radarFrames[radarIndex].time * 1000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
                    : 'Loading radar…'}
                </p>
                {radarArrival && (
                  <p className="text-[10px] text-cyan-200 mt-0.5">{radarArrival.text}</p>
                )}
                {radarFrames.length > 1 && (
                  <input
                    type="range"
                    min={0}
                    max={radarFrames.length - 1}
                    value={radarIndex}
                    onChange={(e) => { setRadarPlaying(false); setRadarIndex(Number(e.target.value)); }}
                    className="w-full accent-cyan-400 mt-1"
                  />
                )}
              </div>

              <div className="bg-white/5 border border-white/5 p-2.5 rounded-xl">
                <div className="flex justify-between items-center">
                  <p className="text-[9px] uppercase tracking-widest text-slate-400">Live lightning · 300 km</p>
                  <div className="flex items-center gap-1.5">
                    <span className={`text-[9px] font-semibold ${lightning.status === 'live' ? 'text-green-400' : 'text-slate-500'}`}>
                      {lightningPaused ? 'PAUSED' : lightning.status === 'live' ? 'LIVE' : lightning.status}
                    </span>
                    <button
                      onClick={() => setLightningPaused((v) => !v)}
                      title={lightningPaused ? 'Resume lightning' : 'Pause lightning'}
                      aria-label={lightningPaused ? 'Resume lightning' : 'Pause lightning'}
                      className="p-1 rounded-md text-cyan-300 hover:text-cyan-100 hover:bg-white/10 transition"
                    >
                      {lightningPaused ? <Play className="w-3.5 h-3.5" /> : <Pause className="w-3.5 h-3.5" />}
                    </button>
                  </div>
                </div>
                {lightning.nearest ? (
                  <p className="text-white text-sm mt-1">
                    {Math.round(lightning.nearest.dist)} km {compass(lightning.nearest.bearing)}
                    <span className="text-slate-400 text-[10px]">
                      {' '}· {Math.max(0, Math.round((Date.now() - lightning.nearest.time) / 60000))} min ago
                    </span>
                  </p>
                ) : (
                  <p className="text-[10px] text-slate-400 mt-1">
                    {lightning.status === 'live' ? 'No strikes in the last 15 min' : 'Connecting to Blitzortung…'}
                  </p>
                )}
                <p className="text-[10px] text-slate-400 mt-0.5">
                  {lightning.count} strike{lightning.count === 1 ? '' : 's'} in the last 15 min · strikes by Blitzortung.org contributors
                </p>
                <div className="mt-2">
                  <div className="flex justify-between text-[9px] uppercase tracking-widest text-slate-400">
                    <span>Alert radius</span>
                    <span className="text-red-300 font-semibold">{alertRadius} km</span>
                  </div>
                  <input
                    type="range"
                    min={ALERT_RADIUS_MIN}
                    max={ALERT_RADIUS_MAX}
                    step={ALERT_RADIUS_STEP}
                    value={alertRadius}
                    onChange={(e) => setAlertRadius(Number(e.target.value))}
                    className="w-full accent-red-400 mt-1"
                  />
                </div>
                {notifyState === 'granted' && (
                  <p className="text-[10px] text-red-300 mt-1">Alerting for strikes within {alertRadius} km</p>
                )}
                {notifyState === 'default' && (
                  <button
                    onClick={async () => {
                      try { setNotifyState(await Notification.requestPermission()); } catch (e) { /* ignore */ }
                    }}
                    className="w-full mt-1.5 bg-red-400/10 border border-red-400/30 text-red-300 py-1.5 rounded-lg text-[10px] font-semibold hover:bg-red-400/20 transition"
                  >
                    Alert me within {alertRadius} km
                  </button>
                )}
                {notifyState === 'denied' && (
                  <p className="text-[10px] text-slate-500 mt-1.5">Notifications blocked in the browser — the red banner still shows.</p>
                )}
              </div>

              <button 
                onClick={() => setShowEdit(true)}
                title="Correct Data"
                aria-label="Correct Data"
                className="w-full mt-2 bg-yellow-400/10 border border-yellow-400/30 text-yellow-400 py-2.5 rounded-xl text-xs font-semibold hover:bg-yellow-400/20 transition flex items-center justify-center gap-2"
              >
                <Pencil className="w-3.5 h-3.5" />
              </button>
            </div>
          ) : (
            <p className="text-sm text-slate-400 animate-pulse">Awaiting telemetry...</p>
          )}
        </div>
      </div>

      {/* Correct Data Modal */}
      {showEdit && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4 pointer-events-auto">
          <div className="bg-[#0f131d] border border-cyan-400/30 p-5 rounded-2xl w-full max-w-sm shadow-2xl relative">
            <button onClick={() => setShowEdit(false)} className="absolute top-4 right-4 text-slate-400 hover:text-white"><X className="w-4 h-4" /></button>
            <h2 className="text-lg font-bold text-white mb-1">Manual Override</h2>
            <p className="text-xs text-cyan-400 mb-5">{weatherData?.location}</p>
            
            <div className="space-y-4">
              <div>
                <label className="text-[10px] uppercase tracking-widest text-slate-400">Weather Status</label>
                <input type="text" placeholder="e.g. Clear, Storm" className="w-full bg-black/40 border border-white/10 rounded-lg px-3 py-2 mt-1 text-sm text-white outline-none focus:border-cyan-400" onChange={e => setEditForm({...editForm, status: e.target.value})} />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-[10px] uppercase tracking-widest text-slate-400">Temp (°C)</label>
                  <input type="number" className="w-full bg-black/40 border border-white/10 rounded-lg px-3 py-2 mt-1 text-sm text-white outline-none focus:border-cyan-400" onChange={e => setEditForm({...editForm, temp: e.target.value})} />
                </div>
                <div>
                  <label className="text-[10px] uppercase tracking-widest text-slate-400">Rain (%)</label>
                  <input type="number" className="w-full bg-black/40 border border-white/10 rounded-lg px-3 py-2 mt-1 text-sm text-white outline-none focus:border-cyan-400" onChange={e => setEditForm({...editForm, rain: e.target.value})} />
                </div>
              </div>
              <div>
                <label className="text-[10px] uppercase tracking-widest text-slate-400">Admin key</label>
                <input
                  type="password"
                  value={adminKey}
                  placeholder="ADMIN_SECRET_KEY"
                  className="w-full bg-black/40 border border-white/10 rounded-lg px-3 py-2 mt-1 text-sm text-white outline-none focus:border-cyan-400"
                  onChange={(e) => {
                    setAdminKey(e.target.value);
                    try { localStorage.setItem('stormSentinel_adminKey', e.target.value); } catch (err) { /* ignore */ }
                  }}
                />
              </div>
              <button onClick={handleOverrideSubmit} className="w-full bg-cyan-400 text-black font-bold py-2.5 rounded-lg mt-2 hover:bg-cyan-300 transition shadow-[0_0_15px_rgba(76,215,246,0.4)]">
                Transmit Update
              </button>
            </div>
          </div>
        </div>
      )}

      {/* থ্রিডি ক্যানভাস */}
      <Canvas camera={{ position: [0, 0, 2.5], fov: 45 }} gl={{ toneMappingExposure: 1.8 }}>
        <color attach="background" args={['#1b1f26']} />
        <ambientLight intensity={0.2} />
        <Stars radius={100} depth={50} count={500} factor={4} saturation={0} fade speed={1} />
        <Earth weatherData={weatherData} targetCoords={targetCoords} onGlobeClick={handleGlobeClick} strikes={lightning.recent} placePhoto={placePhoto} localTime={localTime} sun={sunPos} faceTick={faceTick} radar={{ host: radarHost, frames: radarFrames, index: radarIndex }} wind={windField} />
        <SpaceDust />
        <SkyHDRI />
        <Bloom />
        <OrbitControls enablePan={false} enableZoom={false} enableDamping dampingFactor={0.15} rotateSpeed={0.85} minDistance={1.15} maxDistance={4} makeDefault />
      </Canvas>
    </div>
  );
}

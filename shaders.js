// WebGL2 GLSL ES 3.00 Shaders for 2.5D PBR Relighting + Depth-Map Shadow Raymarching

window.PBR_SHADERS = {
  vertex: `#version 300 es
precision highp float;
const vec2 POS[3] = vec2[3](
  vec2(-1.0, -1.0),
  vec2( 3.0, -1.0),
  vec2(-1.0,  3.0)
);
out vec2 vUv;
void main() {
  vec2 p = POS[gl_VertexID];
  vUv = p * 0.5 + 0.5;
  gl_Position = vec4(p, 0.0, 1.0);
}
`,

  fragment: `#version 300 es
precision highp float;

in vec2 vUv;
out vec4 fragColor;

uniform sampler2D uAlbedo;
uniform sampler2D uNormal;
uniform sampler2D uDepth;
uniform sampler2D uRoughness;
uniform sampler2D uMetallic;

uniform vec2  uResolution;
uniform vec3  uLightPosUVZ;     // xy in [0,1] UV, z in normalized depth units (0=wall, 1+=in front of desk)
uniform vec3  uLightColor;      // linear RGB light color
uniform float uLightIntensity;
uniform float uLightFalloff;
uniform float uAmbient;
uniform float uShadowStrength;
uniform float uShadowSoftness;
uniform float uNormalStrength;
uniform float uSpecularBoost;
uniform float uRoughnessScale;
uniform float uDepthScale;
uniform float uParallax;
uniform vec2  uCameraOffset;    // [-1, 1] subtle parallax offset
uniform int   uViewMode;        // 0=PBR, 1=Albedo, 2=Normal, 3=Depth, 4=Rough, 5=Metal, 6=Shadow, 7=Split
uniform float uSplitX;          // [0, 1]
uniform float uDeskLamp;        // 0 or 1 practical brass desk lamp spotlight
uniform float uShowLightOrb;    // 0 or 1

const float PI = 3.14159265359;

// Interleaved Gradient Noise (Jorge Jimenez) for silky zero-banding raymarching
float ign(vec2 p) {
  vec3 magic = vec3(0.06711056, 0.00583715, 52.9829189);
  return fract(magic.z * fract(dot(p, magic.xy)));
}

// Steep Parallax Occlusion Mapping for optional 2.5D camera shift
vec2 applyParallax(vec2 uv) {
  if (uParallax <= 0.001) return uv;
  vec2 shift = uCameraOffset * (0.024 * uParallax);
  const int LAYERS = 16;
  float layerDepth = 1.0 / float(LAYERS);
  float curLayer = 1.0;
  vec2 deltaUV = shift / float(LAYERS);
  vec2 curUV = uv + shift * 0.45; // pivot around midground (~0.45 depth)
  float curDepth = texture(uDepth, clamp(curUV, 0.001, 0.999)).r;

  for (int i = 0; i < LAYERS; i++) {
    if (curLayer <= curDepth) break;
    curUV -= deltaUV;
    curDepth = texture(uDepth, clamp(curUV, 0.001, 0.999)).r;
    curLayer -= layerDepth;
  }

  // Linear interpolation with previous step for smooth edges
  vec2 prevUV = curUV + deltaUV;
  float afterD = curDepth - curLayer;
  float beforeD = texture(uDepth, clamp(prevUV, 0.001, 0.999)).r - (curLayer + layerDepth);
  float weight = clamp(afterD / (afterD - beforeD + 1e-5), 0.0, 1.0);
  return clamp(mix(curUV, prevUV, weight), 0.001, 0.999);
}

// GGX / Trowbridge-Reitz Normal Distribution
float distributionGGX(float NdotH, float roughness) {
  float a = roughness * roughness;
  float a2 = a * a;
  float denom = (NdotH * NdotH) * (a2 - 1.0) + 1.0;
  return a2 / max(PI * denom * denom, 1e-5);
}

// Schlick-GGX Geometry Term
float geometrySchlickGGX(float NdotV, float roughness) {
  float r = roughness + 1.0;
  float k = (r * r) / 8.0;
  return NdotV / max(NdotV * (1.0 - k) + k, 1e-5);
}

float geometrySmith(float NdotV, float NdotL, float roughness) {
  return geometrySchlickGGX(NdotV, roughness) * geometrySchlickGGX(NdotL, roughness);
}

// Fresnel-Schlick
vec3 fresnelSchlick(float cosTheta, vec3 F0) {
  return F0 + (1.0 - F0) * pow(clamp(1.0 - cosTheta, 0.0, 1.0), 5.0);
}

// Screen-space depth-map cavity / micro-AO for grounded crevices
float computeDepthAO(vec2 uv, float centerDepth) {
  vec2 texel = 1.0 / uResolution;
  float occ = 0.0;
  const vec2 OFF[8] = vec2[8](
    vec2( 1.0,  0.0), vec2(-1.0,  0.0),
    vec2( 0.0,  1.0), vec2( 0.0, -1.0),
    vec2( 0.7,  0.7), vec2(-0.7,  0.7),
    vec2( 0.7, -0.7), vec2(-0.7, -0.7)
  );
  for (int i = 0; i < 8; i++) {
    float d1 = texture(uDepth, uv + OFF[i] * texel * 5.0).r;
    float d2 = texture(uDepth, uv + OFF[i] * texel * 13.0).r;
    float diff1 = d1 - centerDepth;
    float diff2 = d2 - centerDepth;
    occ += smoothstep(0.008, 0.075, diff1) * (1.0 - smoothstep(0.18, 0.42, diff1));
    occ += smoothstep(0.015, 0.11, diff2) * (1.0 - smoothstep(0.25, 0.55, diff2)) * 0.65;
  }
  return clamp(1.0 - (occ / 10.5) * 0.65, 0.35, 1.0);
}

// Single ray heightfield occlusion test with contact-hardening penumbra
float traceShadowRay(vec3 origin, vec3 target, float baseBias, float jitter) {
  vec3 delta = target - origin;
  float distUV = length(delta.xy);
  if (distUV < 0.004) return 0.0;

  const int STEPS = 44;
  float maxRayFrac = min(1.0, 0.88 / max(distUV, 0.001));
  float shadowAcc = 0.0;

  for (int i = 1; i <= STEPS; i++) {
    float frac = (float(i) - 0.5 + jitter) / float(STEPS);
    float t = pow(frac, 1.24) * maxRayFrac;
    if (t >= 0.98) break;

    vec3 samplePos = origin + delta * t;
    if (samplePos.x < 0.0 || samplePos.x > 1.0 || samplePos.y < 0.0 || samplePos.y > 1.0) {
      break;
    }

    float mapDepth = texture(uDepth, samplePos.xy).r;
    float diff = mapDepth - samplePos.z;

    // Contact-hardening soft penumbra: sharp near contact, smoothly diffused on distant wall
    float penumbra = (0.018 + 0.135 * t) * uShadowSoftness;
    float thicknessFade = 1.0 - smoothstep(0.45, 0.86, diff);
    float distFade = 1.0 - smoothstep(0.60, 1.0, t);

    float hit = smoothstep(baseBias, baseBias + penumbra, diff) * thicknessFade * distFade;
    shadowAcc = max(shadowAcc, hit);
    if (shadowAcc > 0.995) break;
  }
  return shadowAcc;
}

// Multi-ray area-light soft shadow raymarching (3-tap cone for buttery penumbrae, zero banding)
float computeRayShadow(vec2 uv, float depth, vec3 N, vec3 Ldir, vec3 lightUVZ) {
  if (uShadowStrength <= 0.001) return 1.0;

  vec3 origin = vec3(uv, depth);
  vec2 toL = lightUVZ.xy - uv;
  float distUV = length(toL);
  if (distUV < 0.004) return 1.0;

  float ndotl = max(dot(N, Ldir), 0.0);
  float baseBias = 0.015 + 0.022 * (1.0 - ndotl);

  vec2 perp = vec2(-toL.y, toL.x) / max(distUV, 1e-4);
  float coneSpread = 0.013 * uShadowSoftness;

  float j0 = ign(gl_FragCoord.xy);
  float j1 = ign(gl_FragCoord.xy + vec2(17.3, 31.7));
  float j2 = ign(gl_FragCoord.xy + vec2(43.1, 11.9));

  float s0 = traceShadowRay(origin, lightUVZ, baseBias, j0);
  float s1 = traceShadowRay(origin, lightUVZ + vec3( perp * coneSpread, 0.018 * uShadowSoftness), baseBias, j1);
  float s2 = traceShadowRay(origin, lightUVZ + vec3(-perp * coneSpread, -0.012 * uShadowSoftness), baseBias, j2);

  float shadowAcc = (s0 * 0.44 + s1 * 0.28 + s2 * 0.28);
  return 1.0 - shadowAcc * uShadowStrength;
}

// Cook-Torrance PBR evaluation for a single light contribution
vec3 evalPBR(
  vec3 albedo, vec3 N, vec3 V, vec3 L,
  float roughness, float metallic,
  vec3 radiance, float shadow
) {
  float NdotL = max(dot(N, L), 0.0);
  if (NdotL <= 0.0001) return vec3(0.0);

  float NdotV = max(dot(N, V), 0.001);
  vec3 H = normalize(V + L);
  float NdotH = max(dot(N, H), 0.0);
  float HdotV = max(dot(H, V), 0.0);

  vec3 F0 = mix(vec3(0.045), albedo, metallic);

  // Primary GGX specular lobe
  float D = distributionGGX(NdotH, roughness);
  float G = geometrySmith(NdotV, NdotL, roughness);
  vec3  F = fresnelSchlick(HdotV, F0);

  vec3 spec = (D * G * F) / max(4.0 * NdotV * NdotL, 0.001);

  // Subtle broad secondary metallic sheen (simulates warm workshop environment bounce on brass/copper)
  float broadRough = clamp(roughness + 0.34, 0.28, 0.95);
  float Db = distributionGGX(NdotH, broadRough);
  vec3 metalBounce = albedo * metallic * Db * 0.38;

  // Extra crisp dielectric clearcoat gleam on smooth glass/enamel surfaces (bell cloche, vials, clock glass)
  float isGlossyGlass = smoothstep(0.30, 0.08, roughness) * (1.0 - metallic);
  float Dcoat = distributionGGX(NdotH, max(roughness * 0.65, 0.035));
  float Fcoat = 0.05 + 0.95 * pow(1.0 - HdotV, 5.0);
  vec3 glassCoat = vec3(Dcoat * Fcoat * 0.36 * isGlossyGlass);

  vec3 kS = F;
  vec3 kD = (vec3(1.0) - kS) * (1.0 - metallic * 0.78);

  // Gentle wrap diffuse for micro-rough organic surfaces (bricks, leather, wood)
  float diffuseTerm = NdotL;
  vec3 diffuse = kD * albedo / PI;

  vec3 direct = (diffuse + (spec * uSpecularBoost) + metalBounce + glassCoat) * radiance * diffuseTerm;

  // Subtle warm indirect bounce inside shadows & recessed intricate brass (e.g. inside glass cloche)
  vec3 shadowBounce = (diffuse + albedo * metallic * 0.14) * radiance * (0.065 * (1.0 - shadow)) * (0.35 + 0.65 * NdotL);

  return direct * shadow + shadowBounce;
}

// ACES Filmic Tone Mapping (Narkowicz 2015)
vec3 acesFilm(vec3 x) {
  const float a = 2.51;
  const float b = 0.03;
  const float c = 2.43;
  const float d = 0.59;
  const float e = 0.14;
  return clamp((x * (a * x + b)) / (x * (c * x + d) + e), 0.0, 1.0);
}

void main() {
  vec2 uv = applyParallax(vUv);
  float aspect = uResolution.x / uResolution.y;

  // Sample PBR maps
  vec3 albedoSRGB = texture(uAlbedo, uv).rgb;
  vec3 albedo = pow(albedoSRGB, vec3(2.2));
  vec3 normRaw = texture(uNormal, uv).rgb;
  float depth = texture(uDepth, uv).r;
  float roughRaw = texture(uRoughness, uv).r;
  float metalRaw = texture(uMetallic, uv).r;

  // Decode tangent-space normal (+X right, +Y up, +Z out)
  vec3 N = normRaw * 2.0 - 1.0;
  N.xy *= uNormalStrength;
  N.z = max(N.z, 0.06);
  N = normalize(N);

  float roughness = clamp(roughRaw * uRoughnessScale, 0.045, 0.98);
  float metallic = smoothstep(0.15, 0.75, metalRaw);

  // Reconstruct 3D world positions
  vec3 worldPos = vec3((uv.x - 0.5) * aspect, uv.y - 0.5, depth * uDepthScale);
  vec3 camPos = vec3(uCameraOffset.x * 0.25 * uParallax, uCameraOffset.y * 0.16 * uParallax, 2.25);
  vec3 V = normalize(camPos - worldPos);

  // Primary movable point light
  vec3 lightWorld = vec3(
    (uLightPosUVZ.x - 0.5) * aspect,
    uLightPosUVZ.y - 0.5,
    uLightPosUVZ.z * uDepthScale
  );
  vec3 toLight = lightWorld - worldPos;
  float dist = length(toLight);
  vec3 L = toLight / max(dist, 1e-4);

  // Smooth physically inspired pool falloff
  float att = 1.0 / (1.0 + (0.65 * uLightFalloff) * dist + (2.35 * uLightFalloff * uLightFalloff) * dist * dist);
  vec3 radiance = uLightColor * uLightIntensity * att;

  // Depth-map raymarched soft cast shadow
  float shadow = computeRayShadow(uv, depth, N, L, uLightPosUVZ);

  // Map inspection modes
  if (uViewMode == 1) { fragColor = vec4(albedoSRGB, 1.0); return; }
  if (uViewMode == 2) { fragColor = vec4(normRaw, 1.0); return; }
  if (uViewMode == 3) { fragColor = vec4(vec3(depth), 1.0); return; }
  if (uViewMode == 4) { fragColor = vec4(vec3(roughRaw), 1.0); return; }
  if (uViewMode == 5) { fragColor = vec4(vec3(metalRaw), 1.0); return; }
  if (uViewMode == 6) { fragColor = vec4(vec3(shadow), 1.0); return; }

  // Direct primary point light PBR
  vec3 color = evalPBR(albedo, N, V, L, roughness, metallic, radiance, shadow);

  // Optional Practical Brass Desk Lamp (located under the shade at uv ≈ 0.658, 0.545)
  if (uDeskLamp > 0.5) {
    vec3 lampUVZ = vec3(0.656, 0.550, 0.72);
    vec3 lampWorld = vec3((lampUVZ.x - 0.5) * aspect, lampUVZ.y - 0.5, lampUVZ.z * uDepthScale);
    vec3 toLamp = lampWorld - worldPos;
    float dLamp = length(toLamp);
    vec3 Llamp = toLamp / max(dLamp, 1e-4);

    // Lamp shade points down-left (-0.42, -0.88, -0.18)
    vec3 spotDir = normalize(vec3(-0.38, -0.89, -0.22));
    float cosAng = dot(-Llamp, spotDir);
    float cone = smoothstep(0.32, 0.80, cosAng);

    float lampAtt = cone / (1.0 + 1.2 * dLamp + 4.8 * dLamp * dLamp);
    vec3 lampColor = vec3(1.0, 0.68, 0.32) * 5.2 * lampAtt;
    float lampShadow = computeRayShadow(uv, depth, N, Llamp, lampUVZ);
    color += evalPBR(albedo, N, V, Llamp, roughness, metallic, lampColor, lampShadow);

    // Recessed warm glow masked strictly to the downward-facing inner lining of the brass hood
    vec2 bulbDelta = (uv - vec2(0.655, 0.556)) * vec2(aspect * 1.15, 2.2);
    float innerShadeMask = smoothstep(-0.12, -0.52, N.y) * smoothstep(0.55, 0.72, depth);
    float bulbGlow = exp(-dot(bulbDelta, bulbDelta) * 1400.0) * innerShadeMask;
    color += vec3(1.0, 0.78, 0.44) * bulbGlow * 2.2;
  }

  // Ambient hemisphere + subtle metallic environment reflection + depth cavity AO
  float ao = computeDepthAO(uv, depth);
  vec3 skyCol = vec3(0.32, 0.40, 0.56);     // cool dusk ceiling tint
  vec3 groundCol = vec3(0.36, 0.25, 0.16);  // warm walnut workbench bounce
  vec3 hemi = mix(groundCol, skyCol, N.y * 0.5 + 0.5);
  vec3 ambientDiff = albedo * hemi * uAmbient * ao * (1.0 - metallic * 0.55);

  // Soft IBL-style Fresnel reflection so glass & brass retain dimensional form in dark areas
  vec3 R = reflect(-V, N);
  vec3 envRefl = mix(groundCol, skyCol * 1.35, clamp(R.y * 0.5 + 0.5, 0.0, 1.0));
  vec3 Fenv = fresnelSchlick(max(dot(N, V), 0.0), mix(vec3(0.04), albedo, metallic));
  vec3 ambientSpec = envRefl * Fenv * (1.0 - roughness * 0.72) * (uAmbient * 1.35) * ao;

  color += ambientDiff + ambientSpec;

  // Optional subtle light position marker (disabled by default for clean cinematic output)
  if (uShowLightOrb > 0.5) {
    vec2 lp = (uv - uLightPosUVZ.xy) * vec2(aspect, 1.0);
    float d2 = dot(lp, lp);
    float core = exp(-d2 * 6500.0);
    float halo = exp(-d2 * 380.0) * 0.22;
    color += uLightColor * (core * 2.2 + halo);
  }

  // Gentle cinematic vignette
  vec2 vigUV = vUv * 2.0 - 1.0;
  float vig = 1.0 - dot(vigUV * vec2(0.45, 0.52), vigUV * vec2(0.45, 0.52));
  color *= clamp(vig, 0.55, 1.0);

  // ACES Filmic Tone Mapping + sRGB gamma encode
  vec3 mapped = acesFilm(color);
  vec3 finalSRGB = pow(mapped, vec3(1.0 / 2.2));

  // Split Compare mode: Left = flat Albedo, Right = PBR Relight
  if (uViewMode == 7) {
    finalSRGB = (vUv.x < uSplitX) ? albedoSRGB : finalSRGB;
  }

  fragColor = vec4(finalSRGB, 1.0);
}
`
};

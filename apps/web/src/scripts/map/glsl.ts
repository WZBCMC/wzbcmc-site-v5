/** 3D 地图的着色器。高清块、斜面、轻壳共用同一套光（LIGHT），所以换来换去看不出接缝 */
const HEAD = 'precision highp float; precision highp int; precision highp sampler2DArray; precision highp usampler2D;\n';
export const LIGHT = `
uniform vec3 way, sun, sky, bounce, lamp, zenith, horizon, halo, eye, table, rim;
uniform float tight, haze, windows, glowing, wet, stars, time, cloud, dew;
float dice(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(.06711056, .00583715)))); }
float lot(float n) { return fract(sin(n * 78.233 + 4.1) * 43758.5453); }
/** 一批一批亮起来：每组窗有自己的先后 */
float awake(float group) { float turn = lot(group); return smoothstep(turn, turn + .05, windows * 1.05); }
vec3 heaven(vec3 to) {
  float up = max(to.y, 0.), near = max(dot(to, way), 0.); vec3 c = mix(horizon, zenith, 1. - exp(-up * 3.4));
  return c + halo * (pow(near, 5.) * .32 + pow(near, 90.) * .9);
}
vec3 far(vec3 to) { return horizon + halo * pow(max(dot(normalize(to.xz + 1e-4), normalize(way.xz)), 0.), 4.) * .22; }
vec3 lit(vec3 own, vec3 n, float open, float lamps, float ao, float shine, float glow, vec3 at) {
  vec3 c = own * own * (own * .305306011 + .682171111) + own * .012522878; // 网页色转线性
  float up = n.y * .5 + .5, damp = wet * step(.97, open) * smoothstep(.6, .95, n.y); // 只有真正露天、朝上的面才湿：阳台、走廊、屋檐下是干的
  c *= 1. - .4 * damp;
  vec3 light = sun * max(dot(n, way), 0.) * shine + mix(bounce, sky, up) * mix(.26, 1., pow(open, 1.6));
  light = light * mix(.48, 1., ao) + lamp * pow(lamps, tight) * mix(.7, 1., ao);
  vec3 o = c * light + c * lamp * glow * glowing;
  if (damp > .01) { vec3 v = normalize(eye - at); float skim = pow(1. - max(dot(n, v), 0.), 4.), pool = .55 + .45 * sin(at.x * .21 + sin(at.z * .17) * 2.) * sin(at.z * .19 + at.x * .05); o = mix(o, heaven(reflect(-v, n)) * .92, damp * (.08 + .62 * skim) * pool); }
  return o;
}
vec4 film(vec3 c, float a) { c = clamp((c * (2.35 * c + .03)) / (c * (2.25 * c + .55) + .12), 0., 1.); c = pow(c, vec3(1. / 2.2)); return vec4(clamp(mix(vec3(dot(c, vec3(.2126, .7152, .0722))), c, 1.1), 0., 1.), a); }
vec4 air(vec3 c, vec3 at, float mist, float a) {
  vec3 to = at - eye; float d = length(to), f = min(1. - exp(-pow(d * haze, 1.4)), .92); f = 1. - (1. - f) * (1. - mist * smoothstep(60., 420., d));
  f = 1. - (1. - f) * (1. - dew * .42 * exp(-max(at.y + 60., 0.) / 15.) * smoothstep(160., 1100., d)); // 贴着地面的一层薄雾，楼越高露出来越多
  return film(mix(c, far(to / d), f), a);
}`;
const MASK = `
uniform sampler2D mask; uniform vec2 gridAt; uniform ivec2 gridSize;
vec2 cellOf(vec2 p) { ivec2 c = ivec2(floor((p - gridAt) / 32.)); return any(lessThan(c, ivec2(0))) || any(greaterThanEqual(c, gridSize)) ? vec2(0.) : texelFetch(mask, c, 0).rg; }`;
const OUT = `out vec2 uv; out vec3 vN, vW; out vec4 vL; out vec2 vAo, vAt; flat out vec4 vC, vS; flat out vec3 tint; flat out uvec2 tile_; flat out vec2 cell;`;

/** 矩形：一个实例 16 字节，四个角在这里展开 */
export const quadVertex = `${HEAD}in uvec4 a; uniform mat4 modelMatrix, viewMatrix, projectionMatrix; uniform vec3 tints[16]; ${MASK} ${OUT}
void main() {
  uint dir = a.y >> 20 & 7u, axis = dir >> 1, way = a.y >> 23 & 7u; vec2 k = vec2(gl_VertexID & 1, gl_VertexID >> 1); if ((dir < 4u) == ((dir & 1u) > 0u)) k.x = 1. - k.x;
  vec2 size = vec2((a.y & 1023u) + 1u, (a.y >> 10 & 1023u) + 1u) / 16., p = k * size + (k * 2. - 1.) * .002; // 往外扩一点点，相邻两面之间才不会漏光
  vec3 at = (vec3(a.x & 1023u, a.x >> 10 & 2047u, a.x >> 21 & 1023u) - vec3(16., 640., 16.)) / 16.; vec3 w = modelMatrix[3].xyz + at + (axis == 0u ? vec3(0., p.y, p.x) : axis == 1u ? vec3(p.x, 0., p.y) : vec3(p.x, p.y, 0.));
  vec2 q = k * size * vec2((way & 2u) > 0u ? -1. : 1., (way & 4u) > 0u ? -1. : 1.); uv = vec2(a.z >> 17 & 15u, a.z >> 21 & 15u) / 16. + ((way & 1u) > 0u ? q.yx : q);
  vN = (axis == 0u ? vec3(1., 0., 0.) : axis == 1u ? vec3(0., 1., 0.) : vec3(0., 0., 1.)) * ((dir & 1u) > 0u ? 1. : -1.);
  vL = vec4(float(a.y >> 26 & 15u), float(a.z >> 9 & 15u), float(a.z >> 13 & 15u), 0.) / 15.; vAo = vec2(1.); vAt = k;
  vC = vec4(uvec4(a.w, a.w >> 2, a.w >> 4, a.w >> 6) & 3u) * (64. / 255.) + 63. / 255.; vS = vec4(uvec4(a.w >> 14, a.w >> 18, a.w >> 22, a.w >> 26) & 15u) / 15.;
  tint = tints[a.z >> 25 & 15u]; tile_ = uvec2(a.z & 511u, a.w >> 8 & 63u); cell = cellOf(modelMatrix[3].xz + .5); vW = w; gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.);
}`;
/** 斜面、花草：普通顶点 */
export const slantVertex = `${HEAD}in vec4 place, normal, light, tone; in vec2 tuv; in uvec2 tile; uniform mat4 modelMatrix, viewMatrix, projectionMatrix; ${MASK} ${OUT}
void main() {
  uv = tuv / 512.; vN = normal.xyz; vL = vec4(light.xyz / 15., 0.); vAo = vec2(light.w / 255., clamp(mod(place.w, 256.) / 15., 0., 1.)); vAt = vec2(0.); vC = vS = vec4(-1.); tint = tone.rgb / 255.; tile_ = tile;
  vec3 w = modelMatrix[3].xyz + place.xyz / 256.; cell = cellOf(modelMatrix[3].xz + .5); vW = w; gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.);
}`;
export const blockFragment = (kind: number): string => `${HEAD}in vec2 uv; in vec3 vN, vW; in vec4 vL; in vec2 vAo, vAt; flat in vec4 vC, vS; flat in vec3 tint; flat in uvec2 tile_; flat in vec2 cell;
uniform sampler2DArray t16, t64, t32; uniform usampler2D ids; out vec4 pixel; ${LIGHT}
void main() {
  if (cell.x < 1. && dice(gl_FragCoord.xy) > cell.x) discard; // 和轻壳用同一张骰子：这边露出来的，正好是那边让开的
  uvec4 m = texelFetch(ids, ivec2(int(tile_.x), 0), 0); vec2 dx = dFdx(uv), dy = dFdy(uv); float layer = float(m.y);
  vec4 t = m.x == 0u ? textureGrad(t16, vec3(uv, layer), dx, dy) : m.x == 1u ? textureGrad(t64, vec3(uv, layer), dx, dy) : textureGrad(t32, vec3(uv, layer), dx, dy);
  ${kind === 1 ? 'if (t.a < .5 || (m.z == 2u && length(vW - eye) < 1.6 + 3. * dice(gl_FragCoord.xy + 7.))) discard; // 贴到镜头前的树叶化开，不挡视线' : ''}
  vec3 n = normalize(vN); if (!gl_FrontFacing) n = -n;
  float ao = vC.x < 0. ? vAo.x : mix(mix(vC.x, vC.y, vAt.x), mix(vC.z, vC.w, vAt.x), vAt.y), shine = vS.x < 0. ? vAo.y : mix(mix(vS.x, vS.y, vAt.x), mix(vS.z, vS.w, vAt.x), vAt.y);
  float glass = m.z == 1u ? 1. : 0., on = glass * vL.z * awake(float(tile_.y)) * (1. - cell.y), glow = m.z == 4u ? 1. : on * .32;
  vec3 c = lit(t.rgb * tint, n, vL.x, max(vL.y, on * .85), ao, shine, glow, vW);
  ${kind === 2 ? 'vec3 v = normalize(eye - vW); float f = pow(1. - max(dot(n, v), 0.), 4.); c = mix(c * vec3(.62, .84, 1.), heaven(reflect(-v, n)), .06 + f * .7); pixel = air(c, vW, cell.y * .12, mix(.74, .96, f)); return;' : ''}
  pixel = air(c, vW, cell.y * .12, ${kind === 3 ? 't.a' : '1.'});
}`;
/** 轻壳：全校一份，一个矩形一次；颜色和光从图集里按格取 */
export const shellVertex = `${HEAD}in uvec4 a, b; uniform mat4 viewMatrix, projectionMatrix; uniform vec3 origin; out vec2 uv; out vec3 vW; flat out vec4 rect; flat out vec3 vN;
void main() {
  int side = int(a.x >> 12u); float s = float(side & 1), plane = float(a.x & 4095u) + s; vec2 k = vec2(gl_VertexID & 1, gl_VertexID >> 1), size = vec2(b.xy), p = vec2(a.yz) + k * size + (k * 2. - 1.) * .012;
  vW = origin + (side < 2 ? vec3(plane, p.y, p.x) : side < 4 ? vec3(p.x, plane, p.y) : vec3(p.x, p.y, plane)); vN = (side < 2 ? vec3(1., 0., 0.) : side < 4 ? vec3(0., 1., 0.) : vec3(0., 0., 1.)) * (s * 2. - 1.);
  uv = vec2(b.zw) + k * size; rect = vec4(vec2(b.zw) + .5, vec2(b.zw) + size - .5); gl_Position = projectionMatrix * viewMatrix * vec4(vW, 1.);
}`;
export const shellFragment = `${HEAD}in vec2 uv; in vec3 vW; flat in vec4 rect; flat in vec3 vN; uniform usampler2D atlas, ids; uniform sampler2D paint; uniform vec3 tints[16]; out vec4 pixel; ${MASK} ${LIGHT}
vec3 own, more; vec4 seen; float kind; // seen：天空、灯、阳光、明暗；more：窗光、是不是玻璃、会不会发光
void take(vec2 p) {
  uvec4 t = texelFetch(atlas, ivec2(clamp(p, rect.xy, rect.zw)), 0); uint k = texelFetch(ids, ivec2(int(t.r), 0), 0).z; kind = float(k);
  own += texelFetch(paint, ivec2(int(t.r), 0), 0).rgb * tints[t.a >> 4]; seen += vec4(float(t.g >> 4), float(t.g & 15u), float(t.b >> 4), float(t.a & 15u)) / 15.; more += vec3(k == 1u ? float(t.b & 15u) / 15. : 0., k == 1u ? 1. : 0., k == 4u ? 1. : 0.);
}
void main() {
  vec3 inside = vW - vN * .02; vec2 cell = cellOf(inside.xz); if (cell.x > 0. && dice(gl_FragCoord.xy) <= cell.x) discard;
  vec2 dx = dFdx(uv), dy = dFdy(uv); own = more = vec3(0.); seen = vec4(0.);
  if (max(dot(dx, dx), dot(dy, dy)) > 1.2) { take(uv + dx * .125 + dy * .375); take(uv - dx * .125 - dy * .375); take(uv + dx * .375 - dy * .125); take(uv - dx * .375 + dy * .125); own *= .25; more *= .25; seen *= .25; } else take(uv); // 离远了一个像素里有好几格，多取几下才不闪
  if (kind == 2. && length(vW - eye) < 1.6 + 3. * dice(gl_FragCoord.xy + 7.)) discard;
  vec3 group = floor(inside / vec3(5., 4., 5.)); float on = more.x * awake(dot(group, vec3(3., 17., 7.))) * (1. - cell.y);
  vec3 n = vN, c = lit(own, n, seen.x, max(seen.y, on * .85), seen.w, seen.z, more.z + on * .85, vW);
  if (kind == 3.) { vec3 v = normalize(eye - vW); float f = pow(1. - max(dot(n, v), 0.), 4.); c = mix(c * vec3(.62, .84, 1.), heaven(reflect(-v, n)), .06 + f * .7); }
  pixel = air(c, vW, cell.y * .12, 1.);
}`;
/** 天：整幅底色 */
export const skyVertex = `${HEAD}uniform vec3 right, up, ahead; out vec3 to; void main() { vec2 p = vec2(gl_VertexID == 1 ? 3. : -1., gl_VertexID == 2 ? 3. : -1.); to = ahead + right * p.x + up * p.y; gl_Position = vec4(p, 1., 1.); }`;
export const skyFragment = `${HEAD}in vec3 to; out vec4 pixel; ${LIGHT}
float grain(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f); vec2 e = vec2(1., 0.); return mix(mix(lot(dot(i, vec2(1.7, 41.3))), lot(dot(i + e, vec2(1.7, 41.3))), f.x), mix(lot(dot(i + e.yx, vec2(1.7, 41.3))), lot(dot(i + 1., vec2(1.7, 41.3))), f.x), f.y); }
void main() {
  vec3 d = normalize(to), c = d.y < 0. ? far(d) : mix(far(d), heaven(d), smoothstep(0., .1, d.y));
  if (stars > .01 && d.y > .02) { vec2 g = d.xz / (d.y + .35) * 90., i = floor(g); float s = lot(dot(i, vec2(1.7, 41.3))); vec2 o = fract(g) - vec2(lot(s * 91.), lot(s * 47.)); c += vec3(.8, .85, 1.) * stars * step(.955, s) * smoothstep(.1, .0, length(o)) * smoothstep(.02, .3, d.y) * (.35 + 1.4 * lot(s * 13.)); }
  if (d.y > .015) { // 云：三层起伏叠在一起，靠近太阳的一面亮，底下沾一点天边的颜色
    vec2 g = d.xz / (d.y + .16) * 1.7; float n = grain(g) * .56 + grain(g * 2.3 + 7.) * .29 + grain(g * 5.1 + 3.) * .15, k = smoothstep(1.02 - cloud, 1.3 - cloud * .72, n + .28) * smoothstep(.015, .16, d.y);
    vec3 puff = mix(horizon * 1.12, sky + sun * .34, smoothstep(.3, .75, n)) + halo * pow(max(dot(d, way), 0.), 6.) * .5; c = mix(c, puff, k * (.42 + cloud * .34));
  }
  pixel = film(c, 1.);
}`;
/** 沙盘底下的桌面：细格线、校园压在上面的影子、边上透出来的一圈光，远处化进天边 */
export const landVertex = `${HEAD}in vec3 position; uniform mat4 viewMatrix, projectionMatrix; out vec3 vW; void main() { vW = position; gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.); }`;
export const landFragment = `${HEAD}in vec3 vW; out vec4 pixel; uniform sampler2D shade; uniform vec4 shadeBox; ${LIGHT}
float line(vec2 p, float every, float wide) { vec2 q = p / every, w = max(fwidth(q), 1e-5), g = abs(fract(q - .5) - .5); vec2 t = smoothstep(w * 1.4 + wide / every, w * .2 + wide / every * .4, g); return max(t.x, t.y) * clamp(1.4 - max(w.x, w.y) * 5., 0., 1.); } // 缩得太密就淡掉，不闪
void main() {
  vec2 p = vW.xz; float d = length(p - vec2(412., -470.)); vec3 to = normalize(vW - eye);
  float near = texture(shade, (p - shadeBox.xy) / shadeBox.zw).g, fall = texture(shade, (p + way.xz / way.y * 15. - shadeBox.xy) / shadeBox.zw).r;
  vec3 c = table * (1.12 - .2 * smoothstep(100., 900., d));
  c += rim * (near * 1.5 + .22 * smoothstep(1100., 200., d));
  c *= 1. - .58 * fall - .16 * near;
  float g = max(line(p, 32., .35) * .42, line(p, 128., .7)) * smoothstep(1500., 420., d);
  c = mix(c, c * 1.35 + rim * .55 + .012, g * .5);
  c = mix(c, far(to), smoothstep(560., 2100., d)); c += halo * pow(max(dot(reflect(to, vec3(0., 1., 0.)), way), 0.), 9.) * .06;
  pixel = air(c, vW, 0., 1.);
}`;
/** 灯周围的一团光 */
export const lampVertex = `${HEAD}in vec3 position; uniform mat4 viewMatrix, projectionMatrix; uniform float grow, amount; out float shown; ${LIGHT}
void main() { vec4 v = viewMatrix * vec4(position, 1.); gl_Position = projectionMatrix * v; float d = -v.z; gl_PointSize = clamp(grow * 2.8 / max(d, 1.), 2.6, 96.); shown = amount * mix(.34, 1., smoothstep(460., 70., d)) * smoothstep(1500., 700., d) * smoothstep(2., 9., d); }`;
export const lampFragment = `${HEAD}in float shown; out vec4 pixel; ${LIGHT} void main() { float r = length(gl_PointCoord * 2. - 1.); if (r > 1. || shown < .01) discard; float f = pow(1. - r, 2.6); pixel = vec4(pow(lamp / max(lamp.r, .01), vec3(.6)) * f * shown * .42, 0.); }`;
/** 游览路线：贴着地面的一条带子 */
export const pathVertex = `${HEAD}in vec3 position; in vec2 along; uniform mat4 viewMatrix, projectionMatrix; out vec2 vA; void main() { vA = along; vec4 v = viewMatrix * vec4(position, 1.); gl_Position = projectionMatrix * v; gl_Position.z -= .0004 * gl_Position.w; }`;
export const pathFragment = `${HEAD}in vec2 vA; uniform vec3 colour; uniform float walked, time; out vec4 pixel;
void main() { float edge = 1. - smoothstep(.72, 1., abs(vA.y)), done = step(vA.x, walked), flow = .5 + .5 * sin(vA.x * .55 - time * 3.); pixel = vec4(mix(colour, vec3(1.), .25 * flow * done + (1. - done) * .45), edge * mix(.5, .92, done)); }`;

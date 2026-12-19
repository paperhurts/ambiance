// Across the Lake: the castle and its grounds at night, built as a place and then looked at.
//
// It is made the way the waterfall is (waterfall3d.js): you stand still, and almost nothing moves,
// so the place is worked out once, slowly and at the screen's full sharpness (the "survey"), and
// thirty times a second a much lighter pass makes a picture from what the survey kept.
//
// What is different here is the light. The waterfall's sun stays where it is, so its survey could
// keep each pixel already lit. Here the moon climbs for three quarters of an hour, the twilight
// drains away and the windows go out one at a time, so the survey keeps what light is made *from*:
// for every pixel its own colour, which way it faces, how open it is to the sky, how far off it
// is, and, where there's a window, which window (each has a number of its own). The picture is lit
// afresh each frame from those.
//
// A pixel of the lake keeps none of that for itself: still water is a flat plane, and everything
// about its surface (swell, ripples, rings of rain) is put in each frame. So its place in the
// survey holds instead what the water would mirror there, found by sending a second ray up off the
// lake. Ripples then only change which neighbouring pixel's mirror is read, and that is what draws
// every lit window down the water in a wobbling streak.
//
// The place (metres; you stand at 0, 0 on the south shore looking north, +x to your right):
// a castle on a crag across 450 m of water, a many-arched viaduct coming to it from the hills on
// the left, lawns and then the forest to the right with a hut at its edge, hills and mountains
// behind. It is the view from the castle's tower rooms, turned round.

import { store } from './store.js';
import { World, Pacer, clamp, lerp, sstep, rand, norm, cross, f, query, nzv, VS, NOISE_GLSL } from './world.js';

const RAD = Math.PI / 180;
const FAR = 12000; // the furthest distance the survey can write down
const CASTLE = [-35, 500]; // the middle of the crag's top (x, z)
// Round towers: where each stands from the castle's middle (x, z), its radius, the top of its
// wall and the tip of its roof (metres above the lake). The first is the great keep.
export const TOWERS = [
  [38, 4, 9.0, 118, 142],
  [47.5, -3, 3.0, 128, 139],
  [-80, -14, 7.0, 88, 104],
  [-66, 14, 5.0, 96, 110],
  [-30, 10, 6.5, 100, 119],
  [-8, 20, 5.0, 108, 124],
  [14, -24, 6.0, 84, 100],
  [60, -20, 7.5, 92, 110],
  [72, 8, 5.5, 102, 118],
  [90, -8, 6.5, 80, 95],
  [24, 26, 4.0, 126, 141],
  [-44, -26, 4.5, 80, 93],
  [104, 10, 5.0, 74, 88],
  [0, -6, 3.5, 112, 126],
];
export const HALL = [-12, -17]; // the great hall's middle; it is 66 m long and 21 m deep, its eaves at 77 m and its ridge at 92
export const CLOCK = [-54, -8]; // the clock tower: 13 m square, walls to 104 m, the spire to 130
// Curtain walls along the lake side, from one tower's middle to the next (x, z, x, z)
const WALLS = [
  [-80, -14, -44, -26],
  [14, -24, 60, -20],
  [60, -20, 90, -8],
  [90, -8, 104, 10],
];
const HUT = [128, 2.4, 424]; // the hut at the forest's edge: the middle of its floor
const CHIMNEY = [HUT[0] - 1.6, HUT[1] + 7.9, HUT[2] + 1.0]; // where its smoke begins
const JETTY = { from: [0.95, 3.6], to: [3.45, 13.3], y: 0.55 }; // the jetty's deck, from the shore out
const JD = norm([JETTY.to[0] - JETTY.from[0], 0, JETTY.to[1] - JETTY.from[1]]);
const JL = Math.hypot(JETTY.to[0] - JETTY.from[0], JETTY.to[1] - JETTY.from[1]);
// the rowing boat, swinging on its rope off the jetty's end: where its bow is, which way it lies, and so its middle
const POST = [JETTY.to[0] - JD[0] * 0.35 - JD[2] * 0.78, JETTY.to[1] - JD[2] * 0.35 + JD[0] * 0.78]; // the tall post it's tied to
const BD = [Math.sin(-46 * RAD), Math.cos(-46 * RAD)];
const BOW = [POST[0] - 0.5, POST[1] + 1.5];
const BOAT = [BOW[0] + BD[0] * 1.75, 0.2, BOW[1] + BD[1] * 1.75];
// Reeds: sheets of blades across the view at the water's edge, nearest first (how far off)
const REEDS = [2.9, 3.5, 4.2, 5.0, 5.9, 6.9];

export const PLACE = { castle: CASTLE, hut: HUT, jetty: JETTY, post: POST, bow: BOW, boat: BOAT, viaduct: { from: [-124, 484], dir: [-0.5871, -0.8095], len: 351, deck: 58 } };
// The moon: up from the hills on the left, climbing and drifting right as the night goes on (0 dusk, 1 deep night)
export function moonAt(night) {
  const az = lerp(-19, -10, night) * RAD;
  const el = lerp(8, 27, night) * RAD;
  return { dir: [Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el)], low: clamp(1 - (el / RAD - 8) / 14, 0, 1) };
}
// Is the window with this number (1 to 255) lit, this far into the night? The hall's go out first,
// tower rooms one by one after, and the highest numbers never do. (The shader's litOf is the same rule.)
export function litAt(num, night) {
  const id = num / 255;
  const out = id > 0.985 ? 2 : id < 0.16 ? 0.03 + id * 1.1 : 0.19 + 0.77 * ((id - 0.16) / 0.82) ** 1.5;
  return clamp((out - night) / 0.0016 + 0.5, 0, 1);
}

const vec = (a) => `vec${a.length}(${a.map(f).join(',')})`;
const list = (type, rows) => `${type}[${rows.length}](${rows.join(',')})`;

// What both passes need to agree on
const SHARED = `
const float FAR=${f(FAR)};
const vec2 CC=${vec(CASTLE)};
vec2 octEnc(vec3 n){n=n.xzy;n/=abs(n.x)+abs(n.y)+abs(n.z);
  vec2 e=n.z>=0.0?n.xy:(1.0-abs(n.yx))*vec2(n.x>=0.0?1.0:-1.0,n.y>=0.0?1.0:-1.0);return e*0.5+0.5;}
vec3 octDec(vec2 e){e=e*2.0-1.0;vec3 v=vec3(e.x,e.y,1.0-abs(e.x)-abs(e.y));float t=max(-v.z,0.0);
  v.xy+=vec2(v.x>=0.0?-t:t,v.y>=0.0?-t:t);return normalize(v).xzy;}
`;

// ---------------------------------------------------------------------------------------------
// The survey: everything about the place that doesn't change, for one pixel.
const NT = TOWERS.length;
const FS_SURVEY = `varying vec2 vP;
uniform vec3 uCam,uR,uU,uF;
uniform vec2 uAsp,uTexel;
uniform float uFl,uPix,uTop;          // uTop: no land stands steeper than this above the eye, from here
uniform int uZ,uSS;                   // uZ: always 0 (it keeps the compiler from unrolling loops, as in the waterfall). uSS: rays to a pixel where there are edges
${NOISE_GLSL}
${SHARED}
const int NT=${NT};
const vec4 TW_A[${NT}]=${list('vec4', TOWERS.map((t) => vec(t.slice(0, 4))))};     // x, z, radius, top of the wall
const float TW_R[${NT}]=${list('float', TOWERS.map((t) => f(t[4])))};              // tip of the roof
const vec2 HALLC=${vec(HALL)};
const vec2 CLK=${vec(CLOCK)};
const vec4 WALL[${WALLS.length}]=${list('vec4', WALLS.map(vec))};
const vec3 HUT=${vec(HUT)};
const vec3 BH=vec3(-23.0,0.0,439.0);                          // the boathouse, at the foot of the crag
const vec2 VA=vec2(-124.0,484.0),VD=vec2(-0.5871,-0.8095);   // the viaduct: where it meets the castle, and which way it runs
const float VL=351.0,DECK=58.0;
const vec2 J0=${vec(JETTY.from)},JDIR=${vec([JD[0], JD[2]])};
const float JLEN=${f(JL)},JY=${f(JETTY.y)};
const vec3 BOAT=${vec(BOAT)};
const vec2 BDIR=${vec(BD)};
const float REED[${REEDS.length}]=${list('float', REEDS.map(f))};
const vec2 SUB[4]=vec2[4](vec2(0.125,0.375),vec2(-0.375,0.125),vec2(0.375,-0.125),vec2(-0.125,-0.375));
const vec2 NEAR[8]=vec2[8](vec2(0.0),vec2(1.0,0.0),vec2(0.0,1.0),vec2(0.0),vec2(1.0,0.0),vec2(-1.0,0.0),vec2(0.0,1.0),vec2(0.0,-1.0));
const vec3 TET[6]=vec3[6](vec3(1.0,-1.0,-1.0),vec3(-1.0,-1.0,1.0),vec3(-1.0,1.0,-1.0),vec3(1.0,1.0,1.0),vec3(0.0),vec3(0.0));

struct Hit{vec3 alb;vec3 n;float ao;float dist;float id;float glass;float gloss;float solid;float mat;};

float sdBox(vec3 p,vec3 b){vec3 q=abs(p)-b;return length(max(q,0.0))+min(max(q.x,max(q.y,q.z)),0.0);}
vec3 un(vec3 a,vec3 b){return a.x<b.x?a:b;}

// ---------------- the lie of the land
// how far out into the lake a place is (metres; negative on land)
float lakeIn(vec2 p){
  vec2 q=abs(p-vec2(-10.0,240.0))/vec2(270.0,236.0);
  float w=(1.0-pow(pow(q.x,2.6)+pow(q.y,2.6),0.3846))*236.0;            // the lake itself: a rounded box
  vec2 a=p-vec2(-215.0,430.0);                                           // an arm of it goes off north-west behind the viaduct, narrowing
  float al=dot(a,vec2(-0.5,0.866)),ac=abs(dot(a,vec2(0.866,0.5)));
  w=max(w,min(95.0-ac-0.02*max(al,0.0),al+80.0));
  w=min(w,(length((p-vec2(160.0,465.0))/vec2(115.0,70.0))-1.0)*70.0);   // the lawns east of the castle push out into it
  return w+1.4*(nv(p*0.13)-0.5)+0.5*(nv(p*0.47+3.0)-0.5);              // no shore is ruled
}
// how high the land stands, d metres in from the water
float rise(vec2 p,float d){
  float west=smoothstep(-230.0,-290.0,p.x)*(1.0-smoothstep(330.0,420.0,p.y));     // the steep bank the viaduct lands on
  float east=smoothstep(150.0,230.0,p.x);                                          // the forest's side
  float ours=(1.0-smoothstep(30.0,90.0,p.y))*(1.0-west)*(1.0-east);                // the shore we stand on
  float s=mix(mix(mix(0.075,0.30,east),1.15,west),0.105,ours);
  float h=d*s+smoothstep(25.0,260.0,d)*(18.0+70.0*nv(p*0.0045+2.0));               // the shore's slope, then hills
  vec2 k=p-vec2(215.0,452.0);h+=30.0*exp(-dot(k,k)/2300.0)*smoothstep(0.0,14.0,d);  // a knoll above the hut
  h=h*(0.85+0.3*nv(p*0.03))+0.25*(nv(p*0.9)-0.5)*smoothstep(1.0,6.0,d);
  return mix(h,HUT.y,smoothstep(13.0,7.0,length(p-HUT.xz)));                       // the hut's yard is levelled
}
// the crag the castle stands on: flat on top, sheer toward the lake, easing down to the lawns behind
float crag(vec2 p){
  vec2 c=p-CC-vec2(-5.0,2.0);
  vec2 e=abs(c)-vec2(118.0,40.0);
  float d=length(max(e,0.0))+min(max(e.x,e.y),0.0)-14.0;
  if(d>100.0)return -99.0;
  d+=5.0*(nv(p*0.085+7.0)-0.5)+1.6*(nv(p*0.37)-0.5);                    // gullies and spurs
  float w=mix(11.0,85.0,max(smoothstep(-12.0,34.0,c.y),smoothstep(70.0,125.0,c.x)*0.55));
  float k=1.0-smoothstep(0.0,1.0,d/w);
  if(k<=0.0)return -99.0;
  float h=(58.0+7.0*(nv(p*0.045+1.0)-0.5)+3.0*(nv(p*0.17)-0.5))*k-3.0;
  float v=h/4.5,fl=floor(v),fr=v-fl;                                     // the rock lies in beds: ledges on the way down
  return mix(h,4.5*(fl+smoothstep(0.55,0.95,fr)),smoothstep(0.02,0.2,1.0-k)*0.7*(1.0-smoothstep(0.3,0.9,w/85.0)));
}
// the forest: pines, each a cone in tiers. How high the trees stand over a place.
float trees(vec2 p){
  if(p.x<118.0)return 0.0;
  float m=smoothstep(148.0,182.0,p.x-62.0*smoothstep(476.0,440.0,p.y)+0.22*(p.y-430.0)+24.0*(nv(p*0.02)-0.5));     // east of a ragged line, standing back from the knoll's lake side
  m*=smoothstep(12.0,20.0,length(p-HUT.xz))*smoothstep(27.0,41.0,length(p-vec2(213.0,449.0)));     // (the hut has its clearing, and the knoll above it a bare top)
  if(m<=0.01)return 0.0;
  vec2 q=p/9.0,id=floor(q-0.5);
  float h=0.0;
  for(int k=0;k<4+uZ;k++){
    vec2 c=id+vec2(float(k&1),float(k>>1));
    vec4 r=tx(c+71.0);
    if(r.z>m*1.15)continue;                                              // thinner at the forest's edge
    vec2 o=p-(c+0.22+0.56*r.xy)*9.0;
    float th=13.0+12.0*r.w,d=length(o)*(1.0+0.20*sin(atan(o.y,o.x)*7.0+r.x*20.0));
    float hh=th*(1.0-d/(2.8+1.8*r.w));
    h=max(h,hh-1.1*abs(sin(hh*1.3+r.y*6.0)));
  }
  return max(h,0.0);
}
// a place's height (with whatever grows there), its bare ground, and how far out in the lake it is
vec3 lie(vec2 p){
  float w=lakeIn(p);
  float g=max(w>0.0?-min(w*0.14,26.0):rise(p,-w),crag(p));
  return vec3(g+(g>1.2?trees(p):0.0),g,w);
}
// follow a ray over the land; how far it gets before going in, or -1. gz: how nearly it grazed something (as an angle)
float marchLand(vec3 ro,vec3 rd,float tmax,inout float gz){
  float t=0.02,lo=0.02,hi=0.0;
  int closing=0;
  for(int i=0;i<300+uZ;i++){
    float tt=closing>0?0.5*(lo+hi):t;
    vec3 p=ro+rd*tt;
    float h=p.y-lie(p.xz).x;
    if(closing>0){
      if(h<0.0)hi=tt;else lo=tt;
      if(++closing>8)return lo;
    }else{
      if(h<0.0){if(i==0)return t;hi=t;closing=1;continue;}
      gz=min(gz,h/t);
      lo=t;
      // (short steps among the trees and under the crag, where the land is all edges)
      float cap=(p.x>112.0&&h<34.0)||(abs(p.x-CC.x)<150.0&&abs(p.y-CC.y)<70.0&&h<30.0)?1.0+0.004*t:60.0;
      t+=clamp(h*0.45,0.004+0.004*t,cap);
      if(t>tmax||(rd.y>0.0&&p.y>150.0))break;
    }
  }
  return closing>0?lo:-1.0;
}

// ---------------- what's built
// (each returns how far off its surface is, what it's made of, and which one it is)
// 2 tower wall  3 slate  4 great hall  5 a lower range  6 curtain wall  7 clock tower  8 viaduct
// 9 boathouse  10 hut  11 thatch  12 jetty  13 boat  14 rope
vec3 castle(vec3 p){
  vec3 c=p-vec3(CC.x,0.0,CC.y);
  vec3 r=vec3(1.0e9,0.0,0.0);
  for(int i=0;i<NT+uZ;i++){
    vec4 a=TW_A[i];
    float d2=length(c.xz-a.xy);
    if(d2-a.z-1.5>r.x)continue;
    float wall=max(d2-a.z,c.y-a.w);
    wall=min(wall,max(d2-a.z-0.6,abs(c.y-a.w+1.3)-1.3));                 // its top steps out on corbels
    float H=TW_R[i]-a.w,R=a.z+1.2;
    float roof=max(dot(vec2(d2-R,c.y-a.w),normalize(vec2(H,R))),a.w-c.y);     // a cone, its eaves a little wider than the wall
    r=un(r,vec3(wall,2.0,float(i)));
    r=un(r,vec3(roof,3.0,float(i)));
  }
  // the great hall: a long box under a steep roof, buttresses along its lake side
  vec3 h=c-vec3(HALLC.x,0.0,HALLC.y);
  r=un(r,vec3(sdBox(h-vec3(0.0,56.0,0.0),vec3(33.0,21.0,10.5)),4.0,0.0));
  r=un(r,vec3(max(max(dot(vec2(abs(h.z)-11.4,h.y-77.0),vec2(0.7962,0.6051)),77.0-h.y),abs(h.x)-33.7),3.0,20.0));
  r=un(r,vec3(max(sdBox(vec3(mod(h.x+3.4,6.8)-3.4,h.y-57.0,h.z+11.3),vec3(0.55,16.0,0.8)),abs(h.x)-32.0),4.0,1.0));
  // the clock tower: square, with a spire
  vec3 k=c-vec3(CLK.x,0.0,CLK.y);
  r=un(r,vec3(sdBox(k-vec3(0.0,70.0,0.0),vec3(6.5,34.0,6.5)),7.0,0.0));
  r=un(r,vec3(max(dot(vec2(max(abs(k.x),abs(k.z))-7.2,k.y-104.0),vec2(0.9637,0.2669)),104.0-k.y),3.0,21.0));
  // two lower ranges: one east of the keep (its ridge along the castle), one by the west gate (its ridge across)
  vec3 b=c-vec3(64.0,0.0,6.0);
  r=un(r,vec3(sdBox(b-vec3(0.0,61.0,0.0),vec3(16.0,21.0,9.0)),5.0,0.0));
  r=un(r,vec3(max(max(dot(vec2(abs(b.z)-9.8,b.y-82.0),vec2(0.7143,0.6999)),82.0-b.y),abs(b.x)-16.6),3.0,22.0));
  b=c-vec3(-63.0,0.0,0.0);
  r=un(r,vec3(sdBox(b-vec3(0.0,60.0,0.0),vec3(9.0,20.0,13.0)),5.0,1.0));
  r=un(r,vec3(max(max(dot(vec2(abs(b.x)-9.8,b.y-80.0),vec2(0.7143,0.6999)),80.0-b.y),abs(b.z)-13.6),3.0,23.0));
  // curtain walls between the towers on the lake side, with battlements
  for(int i=0;i<${WALLS.length}+uZ;i++){
    vec4 s=WALL[i];
    vec2 ab=s.zw-s.xy;float L=length(ab);vec2 dir=ab/L,q=c.xz-s.xy;
    float al=dot(q,dir),ac=abs(dot(q,vec2(dir.y,-dir.x)));
    float d=max(max(ac-1.2,c.y-70.0-1.3*step(0.5,fract(al/2.6))),max(-al,al-L));
    r=un(r,vec3(d,6.0,float(i)));
  }
  return r;
}
// the viaduct: a wall with arches cut through it, a road along its top between two parapets
vec3 viaduct(vec3 p){
  vec2 q=p.xz-VA;
  float u=dot(q,VD),v=dot(q,vec2(VD.y,-VD.x));
  float d=max(max(abs(v)-3.4,p.y-DECK-0.9),max(-u-6.0,u-VL));
  d=max(d,6.2-length(vec2(mod(u,16.0)-8.0,max(p.y-DECK+13.0,0.0))));     // the arches spring 13 m under the road
  d=max(d,min(2.8-abs(v),p.y-DECK));                                      // the road between the parapets
  return vec3(d,8.0,0.0);
}
vec3 hut(vec3 p){
  vec3 q=p-HUT;float d2=length(q.xz);
  vec3 r=vec3(max(d2-3.2,q.y-2.9),10.0,0.0);
  r=un(r,vec3(max(dot(vec2(d2-4.1,q.y-2.6),vec2(0.7465,0.6654)),2.6-q.y),11.0,0.0));      // a steep cap of thatch, its eaves well out
  return un(r,vec3(sdBox(q-vec3(-1.6,5.7,1.0),vec3(0.45,2.2,0.45)),10.0,1.0));             // the chimney
}
vec3 boathouse(vec3 p){
  vec3 q=p-BH;
  float d=sdBox(q-vec3(0.0,2.4,0.0),vec3(6.5,2.8,5.0));
  d=max(d,-sdBox(q-vec3(0.0,1.2,-4.0),vec3(2.3,2.3,3.2)));               // open to the lake
  vec3 r=vec3(d,9.0,0.0);
  return un(r,vec3(max(max(dot(vec2(abs(q.x)-7.1,q.y-5.2),vec2(0.4110,0.9116)),5.2-q.y),abs(q.z)-5.6),3.0,24.0));
}
// what stands by us on the shore: the jetty on its posts, the boat, its rope
vec3 mooring(vec3 p){
  vec2 q=p.xz-J0;
  float u=dot(q,JDIR),v=dot(q,vec2(JDIR.y,-JDIR.x));
  vec3 r=vec3(sdBox(vec3(u-JLEN*0.5,p.y-JY,v),vec3(JLEN*0.5,0.045,0.72)),12.0,0.0);          // the deck
  r=un(r,vec3(sdBox(vec3(u-JLEN*0.5,p.y-JY+0.14,abs(v)-0.6),vec3(JLEN*0.5,0.09,0.05)),12.0,1.0));   // the beams under it
  float pu=mod(JLEN-0.35-u+1.15,2.3)-1.15;                               // posts in pairs, the last pair standing tall
  float top=JY+(u>JLEN-1.0?0.75:0.32);
  r=un(r,vec3(max(max(length(vec2(pu,abs(v)-0.78))-0.085,p.y-top),max(0.2-u,u-JLEN-0.3)),12.0,2.0));
  // the boat: a shell, cut off level at the gunwale, two thwarts across
  vec3 b=p-BOAT;b=vec3(dot(b.xz,BDIR),b.y,dot(b.xz,vec2(BDIR.y,-BDIR.x)));
  float o=(length(b/vec3(1.8,0.48,0.62))-1.0)*0.48,in_=(length((b-vec3(0.0,0.05,0.0))/vec3(1.72,0.42,0.55))-1.0)*0.42;
  float hull=max(max(o,-in_),b.y-0.16);
  hull=min(hull,max(sdBox(vec3(abs(b.x)-0.55,b.y-0.06,b.z),vec3(0.09,0.015,0.6)),o));
  r=un(r,vec3(hull,13.0,0.0));
  // and its rope, from the bow to the tall post
  vec3 a=BOAT-vec3(BDIR.x*1.75,-0.16,BDIR.y*1.75);
  vec3 e=vec3(J0.x+JDIR.x*(JLEN-0.35)-JDIR.y*0.78,JY+0.6,J0.y+JDIR.y*(JLEN-0.35)+JDIR.x*0.78)-a;
  vec3 pa=p-a;
  r=un(r,vec3(length(pa-e*clamp(dot(pa,e)/dot(e,e),0.0,1.0))-0.012,14.0,0.0));
  return r;
}
// all of it. Each is only looked at closely from inside a box round it; from outside, the box will do.
vec3 objects(vec3 p){
  vec3 r=vec3(1.0e9,0.0,0.0);
  float d=sdBox(p-vec3(CC.x+11.0,90.0,CC.y),vec3(102.0,58.0,36.0));
  if(d<3.0)r=castle(p);else r.x=d;
  vec2 q=p.xz-VA;
  d=sdBox(vec3(dot(q,VD)-VL*0.5+3.0,p.y-15.0,dot(q,vec2(VD.y,-VD.x))),vec3(VL*0.5+4.0,46.0,4.5));
  if(d<3.0)r=un(r,viaduct(p));else r.x=min(r.x,d);
  d=sdBox(p-HUT-vec3(0.0,4.0,0.0),vec3(4.6,4.6,4.6));
  if(d<2.0)r=un(r,hut(p));else r.x=min(r.x,d);
  d=sdBox(p-BH-vec3(0.0,4.0,0.0),vec3(7.6,4.6,6.0));
  if(d<2.0)r=un(r,boathouse(p));else r.x=min(r.x,d);
  d=sdBox(p-vec3(2.2,0.4,10.8),vec3(3.6,1.2,7.6));
  if(d<1.0)r=un(r,mooring(p));else r.x=min(r.x,d);
  return r;
}
float marchObj(vec3 ro,vec3 rd,float tmax,out vec3 m,inout float gz){
  float t=0.02;
  for(int i=0;i<170+uZ;i++){
    vec3 r=objects(ro+rd*t);
    if(r.x<0.0006*t+0.0012){m=r;return t;}
    if(r.y>0.5)gz=min(gz,r.x/t);
    t+=r.x*0.9;
    if(t>tmax)break;
  }
  m=vec3(0.0);
  return -1.0;
}

// ---------------- what a surface is like
// a window: where we are from its middle, and its half-size (metres). Pointed at the top. Negative inside.
float lancet(vec2 m,vec2 hw){return max(max(abs(m.x)-hw.x,abs(m.y)-hw.y),(abs(m.x)*1.7+m.y-hw.y)*0.507);}
// put a window in a wall. d: how far from its edge. num: its number (which decides when it goes out).
void window(float d,float num,float px,inout Hit h){
  if(d>1.6*px)return;
  float g=smoothstep(px,-px,d);
  if(g>=h.glass)h.id=num/255.0;
  h.glass=max(h.glass,g);
}
Hit landHit(vec3 p,float t,float px){
  Hit h;
  float e=max(0.03,px*1.2),r=max(1.5,3.0*px);
  float hs[8];vec3 l0=vec3(0.0);
  for(int i=0;i<8+uZ;i++){
    vec3 l=lie(p.xz+NEAR[i]*(i<3?e:r));
    if(i==0)l0=l;
    hs[i]=l.x;
  }
  vec3 n=normalize(vec3(hs[0]-hs[1],e,hs[0]-hs[2]));
  float w=l0.z;
  float n1=nv(p.xz*0.7),n2=nv(p.xz*2.9+4.0),n3=nv(p.xz*0.06+9.0);
  vec3 alb=mix(vec3(0.026,0.040,0.018),vec3(0.050,0.060,0.026),n1*0.6+n3*0.4);                 // grass, cropped short
  alb=mix(alb,vec3(0.060,0.045,0.040),smoothstep(60.0,160.0,-w)*smoothstep(0.35,0.7,n3));     // heather and bracken on the hills
  // rock, wherever it's steep: in beds, some darker
  float lay=fract(p.y/1.9+0.35*n1);
  vec3 ra=mix(vec3(0.095,0.090,0.088),vec3(0.215,0.200,0.180),nv(vec2(p.x*0.23+p.z*0.19,p.y*0.8)))*(0.62+0.38*smoothstep(0.0,0.25,lay));
  alb=mix(alb,ra,smoothstep(0.80,0.55,n.y));
  float gloss=0.0;
  // the stair cut up the face of the crag, from the boathouse to the top, turning back on itself
  vec2 c=p.xz-CC;
  if(c.y<-28.0&&c.y>-62.0&&p.y>3.5&&p.y<55.0){
    float xs=mix(-12.0,30.0,abs(fract((p.y-3.5)/26.0)*2.0-1.0));
    float st=smoothstep(1.5,0.7,abs(c.x-xs));
    alb=mix(alb,vec3(0.19,0.18,0.16),st*0.85);n=normalize(mix(n,vec3(0.0,1.0,0.0),st*0.7));
  }
  // the shore we stand on: pebbles, dark and shining where the water reaches
  float beach=(1.0-smoothstep(5.0,9.0,-w))*step(p.y,40.0)*(1.0-smoothstep(1.2,2.2,p.y));
  if(beach>0.0&&p.y<60.0){
    vec2 q=p.xz*13.0,id=floor(q);vec4 rr=tx(id+19.0);
    vec2 dq=q-id-0.5-0.55*(rr.xy-0.5);
    float stone=smoothstep(0.46,0.30,length(dq*vec2(1.0,1.0+0.6*rr.w))/(0.55+0.5*rr.z));
    vec3 pa=mix(vec3(0.035,0.035,0.038),vec3(0.145,0.140,0.135),rr.z*rr.z)*mix(vec3(1.0),vec3(1.10,0.97,0.88),rr.w);
    alb=mix(alb,mix(vec3(0.018),pa,stone),beach);
    n=normalize(n+vec3(dq.x,0.0,dq.y)*0.6*stone*beach*(1.0-smoothstep(0.02,0.06,px)));
    float wet=1.0-smoothstep(0.06,0.32,p.y);
    alb*=mix(1.0,0.5,wet*beach);gloss=(0.02+0.12*wet)*beach;
  }
  // trees: dark, and rough to the light
  // (a ray that goes in at a pine's steep flank can end a hair outside it, where the ground is bare: ask round about as well)
  float tr=smoothstep(0.3,1.5,(p.x>118.0?max(hs[0],max(max(hs[4],hs[5]),max(hs[6],hs[7]))-0.5*r):hs[0])-l0.y);
  alb=mix(alb,vec3(0.010,0.019,0.011)*(0.7+0.6*n2),tr);
  n=normalize(mix(n,vec3(0.0,1.0,0.0),0.35*tr));
  h.alb=alb;h.n=n;h.dist=t;h.id=0.0;h.glass=0.0;h.gloss=gloss;h.solid=1.0;h.mat=1.0;
  h.ao=1.0/(1.0+0.9*(max(hs[4]-p.y,0.0)+max(hs[5]-p.y,0.0)+max(hs[6]-p.y,0.0)+max(hs[7]-p.y,0.0))/r);
  return h;
}
Hit builtHit(vec3 p,float t,float px,vec3 m){
  Hit h;
  // which way it faces, and how hemmed in it is, from the shape itself
  float e=max(0.012,0.5*px);
  vec3 n=vec3(0.0);float open=0.0;
  for(int i=0;i<6+uZ;i++){
    if(i<4)n+=TET[i]*objects(p+TET[i]*e).x;
    else{float s=i==4?1.2:4.0;open+=0.5*clamp(objects(p+normalize(n)*s).x/s,0.0,1.0);}
  }
  n=normalize(n);
  int mat=int(m.y+0.5),ix=int(m.z+0.5);
  vec3 c=p-vec3(CC.x,0.0,CC.y);
  float u=p.x+p.z;                                                        // along the wall, near enough
  vec3 alb=vec3(0.165,0.150,0.134);                                       // the castle's stone
  float gloss=0.0;bool stone=true;
  h.id=0.0;h.glass=0.0;
  if(mat==2){
    // a round tower: windows up it in rings, here and there
    vec4 a=TW_A[ix];vec2 q=c.xz-a.xy;
    float th=atan(q.y,q.x);u=th*a.z;
    float nc=floor(6.2832*a.z/4.6+0.5),cw=6.2832*a.z/nc;
    float cu=th/6.2832*nc,cv=(c.y-57.5)/4.7;
    vec4 r=tx(floor(vec2(cu,cv))+vec2(float(ix)*17.0+3.0,float(ix)*29.0));
    if(r.x<0.34&&c.y>58.0&&c.y<a.w-3.2)
      window(lancet((fract(vec2(cu,cv))-0.5)*vec2(cw,4.7),vec2(0.42+0.22*r.z,0.95+0.45*r.w)),41.0+floor(r.y*209.0),px,h);
    // the one that stays lit: high in the keep, looking down the lake
    if(ix==0)window(lancet(vec2((th+1.5708)*a.z,c.y-a.w+6.5),vec2(0.75,1.5)),255.0,px,h);
  }else if(mat==3){
    alb=vec3(0.040,0.050,0.066)*(0.75+0.5*nv(vec2(u*0.9,p.y*0.6)));gloss=0.6;stone=false;      // slate
  }else if(mat==4){
    vec3 q=c-vec3(HALLC.x,0.0,HALLC.y);
    if(n.z<-0.7&&ix==0&&abs(q.x)<30.5){
      // the great hall's wall on the lake side: nine tall windows between the buttresses, stone bars across them
      vec2 w=vec2(mod(q.x+3.4,6.8)-3.4,q.y-65.0);
      float d=lancet(w,vec2(1.35,6.2));
      d=max(d,0.11-abs(w.x));
      d=max(d,0.09-abs(mod(w.y+1.6,3.2)-1.6));
      window(d,1.0+floor(tx(vec2(floor((q.x+3.4)/6.8)+40.0,77.0)).y*39.0),px,h);
    }else if(abs(n.x)>0.7&&ix==0){
      // and one great window in each gable end
      vec2 w=vec2(q.z,q.y-67.0);
      window(max(lancet(w,vec2(2.6,7.5)),0.1-abs(mod(w.x+0.9,1.8)-0.9)),q.x>0.0?22.0:9.0,px,h);
    }
  }else if(mat==5){
    // the lower ranges: plain square-headed windows in rows
    vec2 w=vec2(abs(n.z)>0.7?c.x:c.z,c.y-58.0);
    vec4 r=tx(floor(w/vec2(3.9,4.3))+vec2(float(ix)*41.0+9.0,55.0));
    if(r.x<0.5&&w.y>0.5&&abs(n.y)<0.5)window(lancet((fract(w/vec2(3.9,4.3))-0.5)*vec2(3.9,4.3),vec2(0.5,0.8)),41.0+floor(r.y*209.0),px,h);
  }else if(mat==7){
    vec3 q=c-vec3(CLK.x,0.0,CLK.y);
    vec2 w=vec2(abs(n.z)>0.7?q.x:q.z,q.y);
    if(abs(n.y)<0.5){
      // slits up the clock tower, and a clock on each face
      vec4 r=tx(floor(vec2(w.x/4.3+0.5,w.y/5.2))+vec2(13.0,91.0));
      if(r.x<0.4&&w.y>58.0&&w.y<90.0)window(lancet(vec2(mod(w.x+2.15,4.3)-2.15,mod(w.y,5.2)-2.6),vec2(0.28,1.1)),41.0+floor(r.y*209.0),px,h);
      float cr=length(w-vec2(0.0,97.5));
      alb=mix(alb,vec3(0.40,0.38,0.32),smoothstep(3.1+px,3.1-px,cr));                         // its face: pale, ringed, two hands
      alb=mix(alb,vec3(0.05),smoothstep(px,-px,abs(cr-3.25)-0.18));
      vec2 hd=w-vec2(0.0,97.5);
      float hands=min(length(hd-vec2(-0.5,0.866)*clamp(dot(hd,vec2(-0.5,0.866)),0.0,1.7))-0.13,length(hd-vec2(0.866,0.5)*clamp(dot(hd,vec2(0.866,0.5)),0.0,2.6))-0.09);
      alb=mix(alb,vec3(0.03),smoothstep(px,-px,hands)*step(cr,3.1));
    }
  }else if(mat==8){
    vec2 q=p.xz-VA;u=dot(q,VD);
    if(n.y>0.7){                                                          // the road along its top: worn setts
      vec2 g=vec2(u,dot(q,vec2(VD.y,-VD.x)))*6.0;g.x+=0.5*mod(floor(g.y),2.0);
      alb=vec3(0.105,0.100,0.094)*(0.88+0.24*tx(floor(g)).x)*(1.0-0.35*smoothstep(0.38,0.5,max(abs(fract(g.x)-0.5),abs(fract(g.y)-0.5)))*(1.0-smoothstep(0.01,0.05,px)));
      stone=false;
    }
  }else if(mat==9){
    vec3 q=p-BH;
    // a lantern left burning inside the boathouse: its light on the walls within
    if(q.z<-0.9&&abs(q.x)<2.35&&q.y<3.55){h.glass=0.55;h.id=150.0/255.0;}
  }else if(mat==10){
    vec3 q=p-HUT;
    alb=vec3(0.21,0.20,0.18);
    // the hut's one window, looking out over the lake (and turned a little toward the knoll, to be seen from there too)
    if(ix==0)window(lancet(vec2((atan(q.z,q.x)+0.804)*3.2,q.y-1.55),vec2(0.42,0.5)),254.0,px,h);
  }else if(mat==11){
    alb=vec3(0.085,0.070,0.042)*(0.7+0.6*nv(vec2(u*3.0,p.y*5.0)));stone=false;               // thatch
  }else if(mat==12){
    // the jetty: planks across, weathered grey, darker and damp toward the water
    float ju=dot(p.xz-J0,JDIR);
    alb=vec3(0.070,0.062,0.050)*(0.65+0.6*tx(vec2(floor(ju/0.2),5.0)).x);
    if(n.y>0.7)alb*=1.0-0.7*(1.0-smoothstep(0.0,0.015+px,min(fract(ju/0.2),1.0-fract(ju/0.2))*0.2));
    alb*=mix(0.5,1.0,smoothstep(0.05,0.4,p.y));
    gloss=0.08;stone=false;
  }else if(mat==13){
    // the boat: dark green paint outside, bare wood within, a pale gunwale
    vec3 b=p-BOAT;b=vec3(dot(b.xz,BDIR),b.y,dot(b.xz,vec2(BDIR.y,-BDIR.x)));
    float inside=step(length((b-vec3(0.0,0.05,0.0))/vec3(1.72,0.42,0.55)),1.04);
    alb=mix(vec3(0.020,0.046,0.040),vec3(0.115,0.095,0.068),inside);
    alb=mix(alb,vec3(0.19,0.18,0.15),smoothstep(0.11,0.15,b.y)*(1.0-inside));
    gloss=0.35;stone=false;
  }else if(mat==14){
    alb=vec3(0.17,0.15,0.11);stone=false;
  }
  if(stone){
    // stone in courses, each block its own shade; weathered in great patches; damp and moss down the walls
    vec2 bc=vec2(u/1.2,p.y/0.6);bc.x+=0.5*mod(floor(bc.y),2.0);
    alb*=(0.90+0.20*tx(floor(bc)).x)*(0.85+0.3*nv(vec2(u*0.11,p.y*0.05)));
    alb=mix(alb,alb*vec3(0.55,0.62,0.50),0.6*smoothstep(0.55,0.8,nv(vec2(u*0.7,p.y*0.13)+5.0)));
  }
  h.alb=alb;h.n=n;h.ao=0.4+0.6*open;h.dist=t;h.gloss=gloss;h.solid=1.0;h.mat=m.y;
  return h;
}
// far off, beyond where the land is surveyed: hills, more hills, and mountains with snow on them, each a line against the sky
Hit farHit(vec3 rd){
  Hit h;
  float az=atan(rd.x,rd.z),el=rd.y/max(length(rd.xz),1.0e-4),px=uPix*1.5;
  float r1=0.026+0.050*(nv(vec2(az*6.0+3.0,0.5))*0.65+nv(vec2(az*17.0,2.5))*0.35);
  float r2=0.050+0.075*(nv(vec2(az*3.3+9.0,4.5))*0.7+nv(vec2(az*9.0,6.5))*0.3);
  float n3=nv(vec2(az*2.1+1.0,8.5))*0.6+nv(vec2(az*6.3,9.5))*0.4;
  float r3=0.060+0.115*(1.0-abs(2.0*n3-1.0));
  float c1=smoothstep(-px,px,r1-el),c2=smoothstep(-px,px,r2-el),c3=smoothstep(-px,px,r3-el);
  vec3 a3=mix(vec3(0.050,0.052,0.056),vec3(0.20,0.21,0.24),smoothstep(r3-0.030,r3-0.004,el)*smoothstep(0.125,0.150,r3));     // snow along the highest crests
  float a=c1;vec3 alb=vec3(0.030,0.036,0.024)*c1;float d=1800.0*c1;
  alb+=(1.0-a)*c2*vec3(0.036,0.040,0.034);d+=(1.0-a)*c2*4000.0;a+=(1.0-a)*c2;
  alb+=(1.0-a)*c3*a3;d+=(1.0-a)*c3*9000.0;a+=(1.0-a)*c3;
  h.solid=a;h.alb=a>0.0?alb/a:vec3(0.0);h.dist=a>0.0?d/a:FAR;
  h.n=normalize(vec3(-rd.x,0.9,-rd.z));h.ao=1.0;h.id=0.0;h.glass=0.0;h.gloss=0.0;h.mat=0.0;
  return h;
}

// ---------------- reeds
// blades standing in the shallows on sheets across the view. How much of the pixel they cover; fld: how freely that part of the view moves
float reeds(vec3 ro,vec3 rd,float tmax,out float fld){
  float cov=0.0;fld=0.0;
  for(int k=0;k<${REEDS.length}+uZ;k++){
    float t=(REED[k]-ro.z)/rd.z;
    if(t<=0.0||t>tmax)continue;
    vec3 p=ro+rd*t;
    // two clumps: one to the left of where we stand, one to the right beyond the jetty
    float tall=max(smoothstep(-2.4,-3.4,p.x)*smoothstep(-9.5,-7.0,p.x),smoothstep(4.6,5.5,p.x)*smoothstep(10.0,8.0,p.x));
    float cl=max(tall,0.8*step(REED[k],4.6))*(0.25+0.8*nv(vec2(p.x*0.9,float(k)*3.7)));
    float hg=p.y-max((4.0-p.z)*0.1,0.0);                                 // how far up from the blade's foot
    if(cl<=0.05||hg<0.0||hg>2.5)continue;
    fld=max(fld,cl*clamp(hg/2.2,0.0,1.0)*mix(0.5,1.0,tall));
    float px=uPix*t,id0=floor(p.x/0.12),a=0.0;
    for(int j=0;j<10+uZ;j++){                                             // two blades to each of the five cells round about
      float id=id0+float(j/2)-2.0;
      vec4 r=tx(vec2(id+float(j&1)*47.0,float(k)*13.0+5.0));
      if(r.x>cl)continue;
      float H=(0.7+1.3*r.y)*mix(0.30,1.0,tall),v=hg/H;
      if(v>1.0)continue;
      float x=(id+0.5+0.8*(r.w-0.5))*0.12+(r.z-0.5)*0.20*hg*(0.35+0.65*v);     // it leans, and bows over as it rises
      a=max(a,smoothstep(px,-px,abs(p.x-x)-0.0025-0.006*(1.0-v)));
      if(r.z>0.72)a=max(a,smoothstep(px,-px,length((vec2(p.x-x,hg-H*0.93))/vec2(0.014,0.085))*0.014-0.014));   // some carry a seed head
    }
    cov+=(1.0-cov)*a;
  }
  return cov;
}

void main(){
  vec3 aAlb[2],aN[2];float aAo[2],aD[2],aS[2],aG[2],aGl[2],aCnt[2],aId[2],aBest[2],aSh=0.0,aSw=0.0;
  for(int k=0;k<2;k++){aAlb[k]=vec3(0.0);aN[k]=vec3(0.0);aAo[k]=0.0;aD[k]=0.0;aS[k]=0.0;aG[k]=0.0;aGl[k]=0.0;aCnt[k]=0.0;aId[k]=0.0;aBest[k]=-1.0;}
  float reedC=0.0,reedF=0.0;
  vec3 boatDir=BOAT-uCam;
  for(int s=0;s<uSS+uZ;s++){
    vec2 uv=(vP+(uSS>1?SUB[s]:vec2(0.0))*uTexel)*uAsp;
    vec3 ro=uCam,rd=normalize(uv.x*uR+uv.y*uU+uFl*uF);
    float gz=1.0e9,pre=0.0,shore=0.0,sway=0.0;
    int wet=0;
    Hit H;
    for(int pass=0;pass<2+uZ;pass++){
      // ---- where the ray ends: on the land, on something built, on the lake, or nowhere
      float tw=rd.y<-1.0e-4?-ro.y/rd.y:1.0e9;
      float tmax=pass==0?min(tw,1300.0):1300.0;
      float tl=rd.y/max(length(rd.xz),1.0e-4)<uTop?marchLand(ro,rd,tmax,gz):-1.0;
      vec3 m;
      float to=marchObj(ro,rd,tl>0.0?tl:tmax,m,gz);
      if(to>0.0)H=builtHit(ro+rd*to,to,uPix*(pre+to),m);
      else if(tl>0.0)H=landHit(ro+rd*tl,tl,uPix*(pre+tl));
      else if(pass==0&&tw<1300.0){
        // the lake: keep what it mirrors, and go round again for that
        wet=1;pre=tw;
        ro=ro+rd*tw;ro.y=0.002;
        shore=clamp(1.0-lakeIn(ro.xz)/6.0,0.0,1.0);
        rd.y=-rd.y;
        continue;
      }else H=farHit(rd);
      break;
    }
    // the boat rides the swell, and what's mirrored under it with it: how freely this pixel moves
    if(wet==1||H.mat>12.5){
      vec3 rd0=normalize(uv.x*uR+uv.y*uU+uFl*uF);
      sway=smoothstep(2.9,2.0,length(cross(rd0,boatDir)))*(wet==1?step(pre,length(boatDir)+3.5):1.0);
    }
    aAlb[wet]+=H.alb*H.solid;aN[wet]+=H.n*H.solid;aAo[wet]+=H.ao*H.solid;aD[wet]+=H.dist*H.solid;aGl[wet]+=H.gloss*H.solid;
    aS[wet]+=H.solid;aG[wet]+=H.glass;aCnt[wet]+=1.0;
    if(H.glass>aBest[wet]&&H.id>0.0){aBest[wet]=H.glass;aId[wet]=H.id;}
    aSh+=shore;aSw+=sway;
    if(s==0){
      float fl;
      reedC=reeds(uCam,rd=normalize(uv.x*uR+uv.y*uU+uFl*uF),wet==1?pre:H.dist,fl);
      reedF=fl;
      // nothing with an edge anywhere near this pixel: one ray is enough
      if(gz>3.0*uPix&&H.solid<0.001)break;
      if(gz>3.0*uPix&&wet==0&&H.mat<0.5)break;
    }
  }
  // most of the pixel's rays decide whether it is lake or not; what it keeps is the average of those
  int k=aCnt[1]>aCnt[0]?1:0;
  float cnt=aCnt[k],so=aS[k];
  vec3 alb=so>0.0?aAlb[k]/so:vec3(0.0);
  vec3 n=so>0.0?normalize(aN[k]):vec3(0.0,1.0,0.0);
  float dq=clamp((so>0.0?aD[k]/so:FAR)/FAR,0.0,1.0)*255.0;
  float tot=aCnt[0]+aCnt[1];
  o0=vec4(sqrt(clamp(alb,0.0,1.0)),so/cnt);
  o1=vec4(octEnc(n),so>0.0?aAo[k]/so:1.0,aId[k]);
  o2=vec4(floor(dq)/255.0,fract(dq),aG[k]/cnt,k==1?0.75+0.25*aSh/tot:0.0);
  o3=vec4(aSw/tot,reedF,reedC,so>0.0?aGl[k]/so:0.0);
}`;

// ---------------------------------------------------------------------------------------------
// The lights alone, a quarter the size: every lit window in each little block of the survey, added
// up. The chip then blurs this into ever smaller copies of itself (mip-maps), and the picture lays
// those back over: the glow round each window, and wider in rain.
const LIGHTS = `
uniform float uNight,uT;
// is the window with this number lit, now? The hall's go first, tower rooms one by one, and one never does.
float litOf(float id){
  if(id<0.002)return 0.0;
  float out_=id>0.985?2.0:id<0.16?0.03+id*1.1:0.19+0.77*pow((id-0.16)/0.82,1.5);
  return 1.0-smoothstep(out_-0.0008,out_+0.0008,uNight);
}
// its light: candles and firelight, no two rooms quite the same, never quite steady
vec3 lamp(float id){
  float h=fract(id*71.37),h2=fract(id*193.1);
  vec3 c=mix(vec3(1.0,0.50,0.16),vec3(1.0,0.74,0.36),h);
  return c*(1.3+2.4*h2*h2)*(1.0+0.05*sin(uT*(4.0+7.0*h)+h2*40.0)+0.035*sin(uT*(9.0+8.0*h2)+h*70.0));
}
`;
const FS_LIGHTS = `varying vec2 vP;
uniform sampler2D uT1,uT2;
uniform vec2 uSize;
uniform int uZ;
${LIGHTS}
void main(){
  ivec2 at=ivec2((vP*0.5+0.5)*uSize)-2;
  vec3 acc=vec3(0.0);
  for(int i=0;i<16+uZ;i++){
    ivec2 tc=at+ivec2(i&3,i>>2);
    float g=texelFetch(uT2,tc,0).b;
    if(g<0.004)continue;
    float id=texelFetch(uT1,tc,0).a;
    acc+=g*litOf(id)*lamp(id);
  }
  gl_FragColor=vec4(sqrt(clamp(acc/64.0,0.0,1.0)),1.0);
}`;

// ---------------------------------------------------------------------------------------------
// The picture, thirty times a second: the survey, lit, with everything that moves put back.
const FS_SHOW = `varying vec2 vP;
uniform sampler2D uT0,uT1,uT2,uT3,uL;
uniform vec3 uCam,uR,uU,uF;
uniform vec2 uAsp,uSize;
uniform float uFl,uPix,uJit,uExp,uDbg,uRain,uWind,uMoonVis,uMist;
uniform vec3 uMoon,uMoonC,uAmb,uTwi;
uniform vec2 uGrade,uCloudO,uCover,uBob,uSwayV;
uniform vec4 uRip,uWake,uSmoke,uStar,uFly;
uniform vec4 uBird[8];                      // owls (the first two) and bats: where on the screen, how big, how its wings are
${NOISE_GLSL}
${SHARED}
${LIGHTS}
const vec3 TWL=vec3(-0.2747,0.3205,-0.9066);      // where the last of the daylight comes from: low, behind us
const float MR=0.0125;                             // how big the moon looks (a little bigger than it is)
const float MH=4.5;                                // how high the mist lies (metres)

// ---------------- the sky
vec3 sky(vec3 rd){
  float el=max(rd.y,0.0),d=1.0-uNight;
  vec3 c=mix(mix(vec3(0.010,0.017,0.040),vec3(0.105,0.115,0.190),d),mix(vec3(0.0025,0.0045,0.014),vec3(0.020,0.035,0.090),d*d),pow(el,0.45));
  c+=vec3(0.10,0.045,0.030)*d*d*exp(-el*9.0)*(0.6-0.4*rd.x);                 // the last warmth, low down, more to the west
  float md=max(dot(rd,uMoon),0.0);
  c+=uMoonC*(0.006*pow(md,8.0)+0.04*pow(md,90.0)+0.22*pow(md,900.0))*(0.4+0.6*uMoonVis);     // the moon's light in the air round it
  // stars: one to a cell of the sky, a few bright and most faint, never still
  float sv=0.0;vec3 st=vec3(0.0);
  // the Milky Way: a band across the top of the sky, where there are more of them
  float b=dot(rd,vec3(0.4208,0.6212,-0.6613));
  float mw=exp(-b*b/0.022)*(0.45+0.9*nv(rd.xz/(1.0+rd.y)*9.0+3.0))*smoothstep(0.25,0.85,uNight);
  for(int k=0;k<2;k++){
    float sc=k==0?130.0:52.0;
    vec2 q=rd.xz/(1.0+rd.y)*sc,id=floor(q);
    vec4 r=tx(id+vec2(37.0,11.0)+float(k)*91.0);
    float have=step(k==0?0.70-0.35*mw:0.90,r.z);
    vec2 dl=q-id-0.15-0.7*r.xy;
    float s=uPix*sc/(1.0+rd.y)*0.9+0.012;
    float core=exp(-dot(dl,dl)/(s*s));
    float mag=k==0?0.06+0.9*pow(r.w,6.0):0.5+1.5*r.w*r.w;
    float tw=0.72+0.28*sin(uT*(1.3+4.0*r.x)+r.y*50.0)*mix(1.0,0.35,smoothstep(0.1,0.6,el));
    st+=have*core*mag*tw*mix(vec3(1.0,0.86,0.70),vec3(0.80,0.88,1.0),r.x);
  }
  float out_=smoothstep(0.0,0.5,uNight+0.25)*smoothstep(0.015,0.20,el)*(1.0-0.9*pow(md,6.0)*uMoonVis)*(1.0-uRain);   // they come out as the light goes; fewer low down and near the moon
  c+=st*0.5*out_+vec3(0.022,0.025,0.038)*mw*out_;
  // thin cloud, high up, going over: it hides the stars and catches the moon
  vec2 q=rd.xz/(rd.y+0.16)*1.3+uCloudO;
  float cl=smoothstep(uCover.x,uCover.y,nv(q)*0.55+nv(q*2.3+7.0)*0.30+nv(q*5.1+3.0)*0.15)*smoothstep(0.0,0.08,rd.y+0.02);
  vec3 cc=uAmb*0.55+uMoonC*uMoonVis*(0.016+0.10*pow(md,10.0)+0.5*pow(md,160.0));
  c=mix(c,cc,cl*mix(0.80,0.97,uRain));
  // the moon itself: seas on it, darker toward its edge; soft through cloud
  vec3 mx=normalize(cross(vec3(0.0,1.0,0.0),uMoon)),my=cross(uMoon,mx);
  vec2 mp=vec2(dot(rd,mx),dot(rd,my))/MR;
  float mr=length(mp);
  if(mr<1.6){
    float disc=smoothstep(1.0+uPix/MR,1.0-uPix/MR,mr);
    float seas=smoothstep(0.42,0.62,nv(mp*1.7+vec2(3.3,1.1))*0.6+nv(mp*4.1+7.0)*0.4);
    c=mix(c,uMoonC*(7.5-2.6*seas)*pow(max(1.0-mr*mr,0.0),0.18),disc*mix(1.0,0.25,cl)*(1.0-0.75*uRain));
  }
  return c;
}

// ---------------- the air
// how much mist a ray goes through: starting y0 up, climbing dy for every metre, L metres long
float mist(float y0,float dy,float L){
  float k=dy/MH;
  return uMist*exp(-max(y0,0.0)/MH)*(abs(k*L)<1.0e-3?L:(1.0-exp(-k*L))/k);
}
vec3 aired(vec3 c,vec3 rd,float tau,float d){
  float md=max(dot(rd,uMoon),0.0);
  vec3 m=uAmb*1.1+uMoonC*uMoonVis*(0.02+0.16*pow(md,6.0));              // mist is lit: by the sky, and more toward the moon
  c=mix(m,c,exp(-tau));
  // and far things sink into the colour of the sky low down
  vec3 a=mix(vec3(0.010,0.017,0.040),vec3(0.105,0.115,0.190),1.0-uNight)+uMoonC*(0.006*pow(md,8.0)+0.03*pow(md,60.0));
  a=mix(a,uAmb*0.6,uRain);                                              // (under cloud, the colour of the cloud)
  return mix(a,c,exp(-(0.00010+0.0016*uRain)*d));
}

// ---------------- what the survey kept, lit as it is now
vec3 lit(vec4 t0,vec4 t1,vec4 t2,float gloss,vec2 uv,vec3 rd){
  vec3 alb=t0.rgb*t0.rgb,n=octDec(t1.rg);
  float ao=t1.b;
  vec3 c=alb*(uAmb*(0.45+0.55*n.y)*ao+uTwi*max(dot(n,TWL),0.0)*ao+uMoonC*uMoonVis*max(dot(n,uMoon),0.0)*mix(1.0,ao,0.7));
  c+=uMoonC*uMoonVis*gloss*(0.30*pow(max(dot(reflect(rd,n),uMoon),0.0),24.0)+0.02*pow(1.0-abs(dot(n,rd)),3.0));     // slate and wet stone catch the moon
  if(t2.b>0.003){
    float id=texelFetch(uT1,ivec2(uv*uSize),0).a;
    c=mix(c,mix(vec3(0.004,0.006,0.012),lamp(id),litOf(id)),t2.b);
  }
  return c;
}
float far_(vec4 t2){return (t2.r+t2.g/255.0)*FAR;}
// a bird, or a bat, seen small against the sky: a body and two wings bowed up or down. p: from its middle, in its own size
float bird(vec2 p,float flap){
  float ax=abs(p.x);
  return min(length(p*vec2(1.0,2.0))-0.24,max(abs(p.y-ax*flap*0.75+ax*ax*0.30*flap)-0.085*(1.0-ax/2.3),ax-2.2));
}
// rain close to us: sheets of streaks, each column its own
float streaks(vec2 p,float cols,float speed,float seed){
  p.x+=p.y*0.10;
  float c=floor(p.x*cols);
  vec4 r=tx(vec2(c,seed));
  float y=fract(p.y*(1.2+r.w)+uT*speed*(0.75+0.5*r.y)+r.z*9.0);
  return smoothstep(0.10,0.0,abs(fract(p.x*cols)-0.2-0.6*r.x))*smoothstep(0.0,0.05,y)*smoothstep(0.34,0.05,y)*step(0.35,r.z);
}

void main(){
  vec2 uv=vP*0.5+0.5+uSwayV;
  vec4 t3=texture2D(uT3,uv);
  uv+=t3.r*uBob;                                                         // the boat on the swell
  vec4 t0=texture2D(uT0,uv),t1=texture2D(uT1,uv),t2=texture2D(uT2,uv);
  // The survey's neighbours are blended where the picture falls between them, which is right within a
  // surface and wrong across the line where the lake meets anything else: a water pixel keeps what it
  // mirrors (the sky, as often as not, and very far away), the post beside it keeps itself, and a blend
  // of the two is neither. So how far off a pixel is, and whether it is lake, are always read whole from
  // the nearest one; and on that line, so is everything else.
  vec4 w2=texelFetch(uT2,ivec2(uv*uSize),0);
  bool lake=w2.a>0.5;
  if(lake?t2.a<0.74:t2.a>0.02){t0=texelFetch(uT0,ivec2(uv*uSize),0);t1=texelFetch(uT1,ivec2(uv*uSize),0);t2=w2;}
  t2.rg=w2.rg;
  vec2 sp=(uv*2.0-1.0)*uAsp;
  vec3 rd=normalize(sp.x*uR+sp.y*uU+uFl*uF);
  vec3 col;
  if(!lake){
    // ---- sky, or land, or something built
    float d=far_(t2);
    col=sky(rd);
    col=aired(col,rd,mist(uCam.y,rd.y,700.0),0.0);
    if(t0.a>0.003){
      vec3 s=lit(t0,t1,t2,texture2D(uT3,uv).a,uv,rd);
      s=aired(s,rd,mist(uCam.y,rd.y,min(d,700.0)),d);
      col=mix(col,s,t0.a);
    }
  }else{
    // ---- the lake
    float tw=-uCam.y/min(rd.y,-1.0e-4);
    vec3 pw=uCam+rd*tw;
    float fp=uPix*tw/max(-rd.y,0.02);                                    // how much water one pixel takes in
    // swell, ripples and finer ripples, each going its own way; the finer ones fade out where a pixel holds many of them
    float k2=clamp(1.0-fp/1.6,0.0,1.0),k3=clamp(1.0-fp/0.32,0.0,1.0),amp=0.55+0.9*uWind;
    vec2 slope=nz(pw.xz*0.11+uRip.xy).yz*0.0066+amp*(nz(pw.xz*0.43+uRip.zw).yz*0.0085*k2+nz(pw.xz*vec2(1.9,2.7)+uRip.xy*9.0).yz*0.0210*k3);
    // rain: rings spreading where drops land, near us
    if(uRain>0.01&&tw<40.0){
      vec2 g=pw.xz*1.7,id=floor(g-0.5);
      for(int k=0;k<4;k++){
        vec2 c=id+vec2(float(k&1),float(k>>1));
        vec4 r=tx(c+151.0);
        float age=fract(uT*(0.45+0.3*r.z)+r.w*7.0);
        vec2 dv=g-c-0.25-0.5*r.xy;
        float rl=length(dv),ring=rl-age*0.6;
        slope+=dv/max(rl,0.01)*sin(ring*42.0)*exp(-ring*ring*110.0)*(1.0-age)*(1.0-age)*0.09*step(r.z,uRain*1.1)*smoothstep(40.0,18.0,tw);
      }
    }
    // something big going along under the surface, far out: a long slow V behind it
    if(uWake.w>0.001){
      vec2 q=pw.xz-uWake.xy,hd=vec2(sin(uWake.z),cos(uWake.z));
      float al=-dot(q,hd),ac=dot(q,vec2(hd.y,-hd.x));
      if(al>0.0&&al<160.0){
        float arm=exp(-pow((abs(ac)-0.36*al)/(0.7+0.035*al),2.0))*sin(al*1.1-uT*1.3)+0.45*exp(-pow(ac/(0.30*al+0.5),2.0))*sin(al*0.7-uT*0.9);
        slope+=vec2(hd.y,-hd.x)*sign(ac)*arm*0.045*uWake.w*exp(-al/70.0)*smoothstep(0.0,4.0,al);
      }
    }
    // what's too fine to see still scatters the light, more with distance: it is put back as a shimmer,
    // which is what draws each lamp, and the moon, down the water in a broken streak
    float rough=amp*amp*(0.00030+0.0022*smoothstep(6.0,220.0,tw)+0.00012*(1.0-k2*k2)+0.00030*(1.0-k3*k3))*(1.0+2.5*uRain);
    float lg=log2(max(6.0*tw*uPix,0.004)),ko=floor(lg);                 // (wavelets a few pixels across, whatever the distance: two sizes, blended)
    slope+=sqrt(rough)*0.9*smoothstep(3.0,14.0,tw)*mix(nz(pw.xz/exp2(ko)+uRip.zw*3.0+ko*vec2(17.3,9.1)).yz,nz(pw.xz/exp2(ko+1.0)+uRip.zw*3.0+(ko+1.0)*vec2(17.3,9.1)).yz,lg-ko);
    rough*=0.45;
    vec3 n=normalize(vec3(-slope.x,1.0,-slope.y));
    vec3 rr=reflect(rd,n);
    rr.y=max(rr.y,0.004);
    // what's mirrored: the survey holds it at the pixel whose own mirror looks that way
    vec3 qd=vec3(rr.x,-rr.y,rr.z);
    vec2 uq=vec2(dot(qd,uR),dot(qd,uU))*uFl/max(dot(qd,uF),0.05)/uAsp*0.5+0.5;
    vec4 m0=t0,m1=t1,m2=t2;
    vec3 refl=sky(rr);
    refl=aired(refl,rr,mist(0.0,rr.y,700.0),0.0);
    if(uq.y>0.0&&uq.x>0.0&&uq.x<1.0){
      vec4 n2=texelFetch(uT2,ivec2(uq*uSize),0);
      if(n2.a<0.5){uq=uv;rr=vec3(rd.x,-rd.y,rd.z);}                     // (it looked past the water's edge: keep to our own)
      else{
        m2=texture2D(uT2,uq);
        if(m2.a<0.74){m0=texelFetch(uT0,ivec2(uq*uSize),0);m1=texelFetch(uT1,ivec2(uq*uSize),0);m2=n2;}
        else{m0=texture2D(uT0,uq);m1=texture2D(uT1,uq);}
        m2.rg=n2.rg;
      }
      if(m0.a>0.003){
        float d=far_(m2);
        vec3 s=lit(m0,m1,m2,texture2D(uT3,uq).a,uq,rr);
        s=aired(s,rr,mist(0.0,rr.y,min(d,700.0)),d);
        refl=mix(refl,s,m0.a);
      }
    }
    float fr=0.02+0.98*pow(1.0-max(dot(n,-rd),0.0),5.0);
    col=mix(uAmb*vec3(0.05,0.09,0.10),refl,fr);
    // the moon's road across the water: every ripple tilted just so shows a piece of it
    vec3 hv=normalize(uMoon-rd);
    vec2 dl=-hv.xz/max(hv.y,0.05)-slope;
    col+=uMoonC*uMoonVis*(1.0-0.8*uRain)*0.00055*min(exp(-dot(dl,dl)/(2.0*rough))/rough,2500.0);
    // the water's edge on the stones: a pale line that comes and goes
    float edge=(t2.a-0.75)*4.0;
    col+=(uAmb*0.22+uMoonC*uMoonVis*0.02)*smoothstep(0.982,0.996,edge+0.008*sin(uT*0.7+pw.x*1.7)+0.005*sin(uT*1.9+pw.x*5.3));
    col=aired(col,rd,mist(uCam.y,rd.y,min(tw,700.0)),tw);
  }
  // ---- the glow round the lights
  vec3 g1=textureLod(uL,vP*0.5+0.5,1.5).rgb,g2=textureLod(uL,vP*0.5+0.5,3.0).rgb,g3=textureLod(uL,vP*0.5+0.5,5.0).rgb;
  col+=(g1*g1*mix(0.55,0.5,uRain)+g2*g2*mix(0.30,1.2,uRain)+g3*g3*mix(0.15,2.0,uRain))*64.0*0.075;
  // ---- what goes over: owls by the moon, bats round the towers, a shooting star, someone flying
  if(!lake&&(t0.a<0.5||far_(t2)>120.0)){
    for(int i=0;i<8;i++){
      vec4 b=uBird[i];
      if(b.z<=0.0)continue;
      vec2 q=(sp-b.xy)/b.z;
      if(abs(q.x)<2.4&&abs(q.y)<1.6)col=mix(col,uAmb*0.05,smoothstep(1.2*uPix*uFl/b.z,-1.2*uPix*uFl/b.z,bird(q,b.w))*(i<2?0.95:0.8));
    }
    if(uFly.z>0.0){
      // a rider on a broom, far too small to make out: a dark fleck with a wisp of cloak behind
      vec2 q=(sp-uFly.xy)/uFly.z;q.x*=uFly.w;
      float d=min(length(q*vec2(0.55,1.6))-0.5,max(abs(q.y+0.25)-0.10,abs(q.x+0.2)-1.5));
      col=mix(col,uAmb*0.05,smoothstep(1.5*uPix*uFl/uFly.z,-1.5*uPix*uFl/uFly.z,d)*0.85);
    }
    if(uStar.w>0.0&&t0.a<0.5){
      vec2 dir=vec2(cos(uStar.z),sin(uStar.z)),q=sp-uStar.xy;
      float al=-dot(q,dir),ac=dot(q,vec2(-dir.y,dir.x));
      col+=vec3(0.9,0.95,1.0)*uStar.w*step(0.0,al)*exp(-al*26.0)*exp(-ac*ac/(1.6*uPix*uFl*uPix*uFl))*0.8*(1.0-uRain);
    }
  }
  // ---- the hut's smoke: a thread going up, bending with the air
  if(uSmoke.z>0.0){
    vec2 q=(sp-uSmoke.xy)/uSmoke.z;                                     // metres from the chimney's top, as seen
    if(q.y>0.0&&q.y<18.0&&abs(q.x)<9.0&&far_(t2)>uSmoke.w-6.0&&!lake){
      float cx=(0.10+0.25*uWind)*pow(q.y,1.25)+0.22*sin(q.y*0.8-uT*0.45)*min(q.y/5.0,1.0);
      float wd=0.14+0.10*q.y;
      float sm=exp(-pow((q.x-cx)/wd,2.0))*(1.0-q.y/18.0)*(0.35+0.65*nv(vec2(q.x*0.9,q.y*0.6-uT*0.3)))*min(q.y*2.0,1.0);
      col=mix(col,uAmb*1.6+uMoonC*uMoonVis*0.05,sm*0.5);
    }
  }
  // ---- rain falling close to us
  if(uRain>0.01){
    vec2 q=vP*uAsp;
    float rs=streaks(q*1.0,46.0,2.6,7.0)*0.55+streaks(q*1.0+3.0,83.0,3.3,31.0)*0.35+streaks(q*1.0+7.0,140.0,4.1,59.0)*0.22;
    col+=(uAmb*1.4+uMoonC*uMoonVis*0.03)*rs*uRain*0.55;
  }
  // ---- reeds in front of it all, stirring
  float fld=t3.g;
  if(fld>0.003){
    vec2 ru=vP*0.5+0.5+uSwayV+vec2(sin(uT*1.1+vP.x*9.0)+0.5*sin(uT*2.3+vP.y*7.0),0.0)*fld*fld*(0.0012+0.0045*uWind)/uAsp.x;
    float rc=texture2D(uT3,ru).b;
    col=mix(col,uAmb*vec3(0.05,0.07,0.03)+uMoonC*uMoonVis*vec3(0.004,0.005,0.003),rc);
  }
  // (for looking into the survey: one of its layers on its own)
  if(uDbg>0.5)col=uDbg<1.5?t0.rgb*t0.rgb*3.0:uDbg<2.5?octDec(t1.rg)*0.5+0.5:uDbg<3.5?vec3(t1.b):uDbg<4.5?vec3(fract(far_(t2)*0.1),far_(t2)/1000.0,t0.a):uDbg<5.5?vec3(t2.b,t1.a,t2.a):t3.rgb;
  else{
    col*=uExp;
    col=max(mix(vec3(dot(col,vec3(0.2126,0.7152,0.0722))),col,uGrade.x),0.0);
    col=col*(2.51*col+0.03)/(col*(2.43*col+0.59)+0.14);
    col=pow(clamp(col,0.0,1.0),vec3(0.4545));
    col=mix(col,col*col*(3.0-2.0*col),uGrade.y);
    col*=1.0-0.14*dot(vP,vP);
    col+=(fract(52.9829189*fract(dot(gl_FragCoord.xy,vec2(0.06711056,0.00583715)))+uJit)-0.5)*(1.6/255.0);
  }
  gl_FragColor=vec4(col,1.0);
}`;

// How high the ground stands at a place, away from the crag: the same rule the survey's shader has
// (its lakeIn and rise), worked out here to stand the eye on it.
function lakeIn(x, z) {
  let w = (1 - ((Math.abs(x + 10) / 270) ** 2.6 + (Math.abs(z - 240) / 236) ** 2.6) ** 0.3846) * 236;
  const al = (x + 215) * -0.5 + (z - 430) * 0.866;
  const ac = Math.abs((x + 215) * 0.866 + (z - 430) * 0.5);
  w = Math.max(w, Math.min(95 - ac - 0.02 * Math.max(al, 0), al + 80));
  w = Math.min(w, (Math.hypot((x - 160) / 115, (z - 465) / 70) - 1) * 70);
  return w + 1.4 * (nzv(x * 0.13, z * 0.13) - 0.5) + 0.5 * (nzv(x * 0.47 + 3, z * 0.47 + 3) - 0.5);
}
function groundAt(x, z) {
  const d = -lakeIn(x, z);
  const west = sstep(-230, -290, x) * (1 - sstep(330, 420, z));
  const east = sstep(150, 230, x);
  const ours = (1 - sstep(30, 90, z)) * (1 - west) * (1 - east);
  const sl = lerp(lerp(lerp(0.075, 0.3, east), 1.15, west), 0.105, ours);
  let h = d * sl + sstep(25, 260, d) * (18 + 70 * nzv(x * 0.0045 + 2, z * 0.0045 + 2));
  h += 30 * Math.exp(-((x - 215) ** 2 + (z - 452) ** 2) / 2300) * sstep(0, 14, d);
  h = h * (0.85 + 0.3 * nzv(x * 0.03, z * 0.03)) + 0.25 * (nzv(x * 0.9, z * 0.9) - 0.5) * sstep(1, 6, d);
  return lerp(h, HUT[1], sstep(13, 7, Math.hypot(x - HUT[0], z - HUT[2])));
}

// Where the picture can be looked at from. Each: where you stand (with no height given, on the
// ground there), which way you look (degrees east of north) and how far up the screen the horizon
// lies, on a wide screen and on an upright one; the lens for each; and how steeply land can stand
// above the eye from there.
const VIA = PLACE.viaduct;
const VIEWS = {
  // on the pebbles by the jetty: the castle across the water, the moon over the viaduct
  shore: { cam: [0, 2.0, 0], az: [-5, -1], horizon: [0.4, 0.41], fl: [2.2, 2.6], top: 0.3 },
  // from the knoll's bare shoulder above the hut: down on its roof and its smoke, and across the bay to the castle, end-on, and the viaduct
  hut: { cam: [190, null, 440], az: [-86, -84], horizon: [0.44, 0.42], fl: [1.9, 2.2], top: 4 },
  // out on the viaduct, the road running on to the castle's gate, the lake's long arm to the left under the moon
  viaduct: { cam: [VIA.from[0] + VIA.dir[0] * 250 - VIA.dir[1] * 0.5, VIA.deck + 1.7, VIA.from[1] + VIA.dir[1] * 250 + VIA.dir[0] * 0.5], az: [16, 40], horizon: [0.4, 0.31], fl: [2.0, 2.4], top: 0.9 },
};
export const VIEW_IDS = Object.keys(VIEWS);

// Where you stand and where you look, from a vantage, for a screen w by h: the eye, the three
// directions of the view (ahead, right, up), the lens, and the screen's shape
export function frameOf(id, w, h, over) {
  const asp = w >= h ? [w / h, 1] : [1, h / w];
  const tall = clamp(asp[1] - 1, 0, 1);
  const V = { ...VIEWS[id], ...(over || {}) };
  const two = (v) => (Array.isArray(v) ? lerp(v[0], v[1], tall) : v);
  const fl = two(V.fl);
  const az = two(V.az) * RAD;
  const pitch = Math.atan(((1 - 2 * two(V.horizon)) * asp[1]) / fl); // the horizon below the middle of the screen: look up
  const F = [Math.sin(az) * Math.cos(pitch), Math.sin(pitch), Math.cos(az) * Math.cos(pitch)];
  const R = norm(cross([0, 1, 0], F));
  const U = cross(F, R);
  const cam = V.cam[1] == null ? [V.cam[0], groundAt(V.cam[0], V.cam[2]) + 1.7, V.cam[2]] : V.cam;
  return { asp, fl, cam, F, R, U, top: V.top };
}

export class Grounds3D extends World {
  constructor(stage, engine, makeFallback) {
    const coarse = !!(window.matchMedia && matchMedia('(pointer:coarse)').matches);
    super(stage, engine, makeFallback, { needs2: true, maxPixels: coarse ? 1300000 : 4200000 });
    this.t = rand(0, 500);
    // hold a value still, for tests and stills: { night, rain, wind, exposure, cloud, mist, rays, layer (1..6: one layer of the survey) }
    this.tune = {};
    this.live = false; // is there a survey to make pictures from?
    this.want = null; // a survey asked for: { id, at }
    this.job = null; // a survey under way
    // The vantages. `mode` is the one asked for, or 'auto' to wander between them. A survey of a
    // vantage is a "set" of textures; `cur` is the one being shown, `next` one it is dissolving
    // to, `held` one that's ready and waiting for its time.
    this.mode = store.get('view:grounds', 'auto');
    if (this.mode !== 'auto' && !VIEWS[this.mode]) this.mode = 'auto';
    this.cur = this.next = this.held = null;
    this.mix = 0;
    this.changeAt = this.t + rand(600, 900);
    this.night = 0; // the night's own clock, for when no sound is playing to keep it
    this.cloudO = [rand(0, 60), rand(0, 60)];
    this.rip = [rand(0, 200), rand(0, 200), rand(0, 200), rand(0, 200)];
    this.cover = null; // the painting, shown while the first survey is made if that takes a while
    // what goes over, and under: owls (when one calls), bats, a shooting star, a flyer, the wake
    this.owls = [];
    this.bats = Array.from({ length: 6 }, () => ({ a: rand(0, 6.28), b: rand(0, 6.28), f: rand(0.5, 1.1), g: rand(0.7, 1.6), tw: Math.floor(rand(0, TOWERS.length)), r: rand(0.6, 1.6) }));
    this.birds = new Float32Array(32);
    this.meteor = this.flyer = this.wake = null;
    this.nextMeteor = this.t + rand(40, 120);
    this.nextFlyer = this.t + rand(240, 700);
    this.nextWake = this.t + rand(120, 300);
    // how big a picture to draw each frame (the survey is always the screen's full size): as big as
    // arrives on time, remembered from last time on this device
    const saved = Number(store.get('grounds3d:px', 0)) || 0;
    this.pacer = new Pacer(saved > 100000 ? saved : coarse ? 700000 : 4200000, saved > 100000);
    this.born = performance.now();
    this.boot();
  }

  // ---- the painting stands in while the place is first surveyed, and then gives way to it (as the waterfall's does)
  resize() {
    super.resize();
    this.cover?.resize();
  }
  start() {
    super.start();
    this.cover?.start();
  }
  stop() {
    super.stop();
    this.cover?.stop();
  }
  uncover() {
    if (!this.cover) return this.reveal();
    const st = this.stage.style;
    this.cv.style.transition = 'none';
    this.reveal();
    st.transition = 'opacity 1.5s ease';
    st.opacity = '0';
    this.later(() => this.dropCover(), 1600);
  }
  dropCover() {
    if (!this.cover) return;
    this.cover.stop();
    this.cover = null;
    this.stage.width = this.stage.height = 2;
    this.stage.style.transition = '';
    this.stage.style.opacity = '';
  }
  dispose() {
    this.dropCover();
    super.dispose();
  }
  giveUp() {
    if (this.gone) return;
    if (!this.cover) return super.giveUp();
    this.stage.style.transition = '';
    this.stage.style.opacity = '';
    this.fallback = this.cover;
    this.cover = null;
    this.running = false;
    cancelAnimationFrame(this.raf);
    super.dispose();
  }

  setup() {
    const gl = this.gl;
    this.pSurvey = this.compile(VS, FS_SURVEY, { outs: 4 }); // a long shader: it's built in the background
    this.pLights = this.program(VS, FS_LIGHTS);
    this.pShow = this.program(VS, FS_SHOW);
    this.noiseTex = this.noiseTexture();
    this.tri = this.screenTriangle();
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.BLEND);
    // (the context came back, or this is the beginning: nothing surveyed is left)
    const had = this.cur?.id;
    this.cur = this.next = this.held = this.job = null;
    this.live = false;
    this.dw = 0;
    if (this.full) this.ask(had || this.startView(), 0);
  }
  startView() {
    return this.mode === 'auto' ? 'shore' : this.mode;
  }

  // ---- sets: the survey of one vantage
  makeSet(id, w, h) {
    const gl = this.gl;
    const set = { id, w, h, lw: Math.max(2, w >> 2), lh: Math.max(2, h >> 2), tex: [0, 1, 2, 3].map(() => gl.createTexture()), texL: gl.createTexture(), fbo: gl.createFramebuffer(), fboL: gl.createFramebuffer(), v: null };
    gl.activeTexture(gl.TEXTURE1);
    const plain = (tex, tw, th, min) => {
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, tw, th, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, min);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    };
    set.tex.forEach((tex) => plain(tex, w, h, gl.LINEAR));
    // the lights: a quarter the size each way, with smaller copies of itself under it
    plain(set.texL, set.lw, set.lh, gl.LINEAR_MIPMAP_LINEAR);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.bindFramebuffer(gl.FRAMEBUFFER, set.fbo);
    set.tex.forEach((tex, i) => gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0 + i, gl.TEXTURE_2D, tex, 0));
    gl.bindFramebuffer(gl.FRAMEBUFFER, set.fboL);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, set.texL, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return set;
  }
  dropSet(set) {
    if (!set || this.lost || this.gone) return;
    const gl = this.gl;
    set.tex.forEach((tex) => gl.deleteTexture(tex));
    gl.deleteTexture(set.texL);
    gl.deleteFramebuffer(set.fbo);
    gl.deleteFramebuffer(set.fboL);
  }
  ask(id, wait) {
    this.want = { id, at: performance.now() + wait };
  }

  // a new size: survey again for it, once the size has stopped changing. Until that's done the
  // last picture stays up (stretched to fit), so nothing goes black.
  sized(w, h) {
    this.full = [w, h];
    this.pacer.max = w * h;
    this.pacer.min = Math.min(120000, w * h);
    if (this.next) this.settle(); // (mid-dissolve: have done with it)
    this.dropSet(this.held);
    this.held = null;
    this.ask(this.cur ? this.cur.id : this.startView(), this.cur ? 220 : 0);
  }
  again() {
    if (this.full) this.ask(this.cur ? this.cur.id : this.startView(), 0);
  }

  // ---- looking from somewhere else: 'auto' to wander, or one vantage to stay at
  get views() {
    return VIEW_IDS;
  }
  setView(mode) {
    if (mode !== 'auto' && !VIEWS[mode]) return;
    this.mode = mode;
    store.set('view:grounds', mode);
    this.changeAt = this.t + rand(600, 900);
    this.dropSet(this.held);
    this.held = null;
    if (mode !== 'auto' && (this.next || this.cur)?.id !== mode) this.ask(mode, 0);
  }
  // a survey is finished: show it, or dissolve to it, or keep it until it's time
  arrived(set) {
    if (!this.cur) {
      this.cur = set;
      this.live = true;
      this.pacer.buf = [];
    } else if (set.id === this.cur.id && !this.next) {
      this.dropSet(this.cur); // the same view, surveyed afresh (a new size)
      this.cur = set;
    } else if (this.mode !== 'auto' && set.id !== this.mode) this.dropSet(set); // (asked for before a change of mind)
    else if (this.mode === 'auto' && this.t < this.changeAt) this.held = set;
    else this.dissolveTo(set);
  }
  dissolveTo(set) {
    if (this.next) this.settle();
    this.next = set;
    this.mix = 0;
  }
  settle() {
    this.dropSet(this.cur);
    this.cur = this.next;
    this.next = null;
    this.changeAt = this.t + rand(600, 900);
  }
  // on its own, the view changes every ten to fifteen minutes: the next is surveyed a little before, then dissolved to
  wander(dt) {
    if (this.next) {
      this.mix += dt / 10;
      this.pacer.deaf = Math.max(this.pacer.deaf, performance.now() + 1500); // (two pictures a frame for a while: not a measure of anything)
      if (this.mix >= 1) this.settle();
      return;
    }
    if (this.mode !== 'auto' || this.tune.stay) return;
    if (this.held) {
      if (this.t >= this.changeAt) {
        this.dissolveTo(this.held);
        this.held = null;
      }
    } else if (!this.job && !this.want && this.t > this.changeAt - 90) this.ask(VIEW_IDS[(VIEW_IDS.indexOf(this.cur.id) + 1) % VIEW_IDS.length], 0);
  }

  aim(u, v) {
    const gl = this.gl;
    gl.uniform3fv(u.uCam, v.cam);
    gl.uniform3fv(u.uR, v.R);
    gl.uniform3fv(u.uU, v.U);
    gl.uniform3fv(u.uF, v.F);
    gl.uniform2fv(u.uAsp, v.asp);
    gl.uniform1f(u.uFl, v.fl);
  }

  // ---- the survey, a strip at a time so the chip is never asked for more than it can do in a frame
  // (and so the picture can go on being drawn while the next vantage is surveyed behind it)
  survey(now) {
    const gl = this.gl;
    if (!this.pSurvey.done()) return; // still being built
    if (this.want && now >= this.want.at && !this.job) {
      const [w, h] = this.full;
      const id = this.want.id;
      this.want = null;
      const set = this.makeSet(id, w, h);
      // (first an empty order, to learn how long this browser takes to say that anything at all is done)
      this.job = { set, row: 0, rows: Math.max(8, Math.ceil(h / (this.cur ? 48 : 16))), out: [], lag: 0, probe: gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0), calm: 0, began: now, v: frameOf(id, w, h, this.tune.view) };
      gl.flush();
    }
    const job = this.job;
    if (!job) return;
    const over = (sync) => {
      if (gl.clientWaitSync(sync, 0, 0) === gl.TIMEOUT_EXPIRED) return false;
      gl.deleteSync(sync);
      return true;
    };
    if (job.probe) {
      job.lag++;
      if (!over(job.probe)) return;
      job.probe = null;
    }
    while (job.out.length && over(job.out[0])) job.out.shift();
    const { set } = job;
    if (job.row >= set.h) {
      if (job.out.length) return; // the last strips are still being worked out
      this.job = null;
      set.v = job.v;
      this.took = now - job.began;
      this.pacer.deaf = Math.max(this.pacer.deaf, now + 1500);
      return this.arrived(set);
    }
    // More strips out than the browser's own lag accounts for means the chip is behind: wait, and
    // ask for less at a time. Keeping up two frames running means it could take more.
    if (job.out.length > job.lag) {
      job.rows = Math.max(2, Math.round(job.rows * 0.6));
      job.calm = 0;
      return;
    }
    if (++job.calm >= 2) job.rows = Math.min(set.h, job.rows * 2);
    if (this.cur) {
      job.rows = Math.min(job.rows, Math.ceil(set.h / 24)); // behind a picture that's being watched, never much at once
      this.pacer.deaf = Math.max(this.pacer.deaf, now + 1500);
    }
    const n = Math.min(job.rows, set.h - job.row);
    const u = this.pSurvey.u;
    gl.bindFramebuffer(gl.FRAMEBUFFER, set.fbo);
    gl.drawBuffers([gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1, gl.COLOR_ATTACHMENT2, gl.COLOR_ATTACHMENT3]);
    gl.viewport(0, 0, set.w, set.h);
    gl.enable(gl.SCISSOR_TEST);
    gl.scissor(0, job.row, set.w, n);
    gl.useProgram(this.pSurvey.p);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.noiseTex);
    gl.uniform1i(u.uN, 0);
    this.aim(u, job.v);
    gl.uniform1f(u.uPix, (2 * job.v.asp[1]) / (set.h * job.v.fl));
    gl.uniform2f(u.uTexel, 2 / set.w, 2 / set.h);
    gl.uniform1f(u.uTop, job.v.top);
    gl.uniform1i(u.uZ, 0);
    gl.uniform1i(u.uSS, this.tune.rays ?? 4);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.disable(gl.SCISSOR_TEST);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    job.row += n;
    job.out.push(gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0));
    gl.flush();
  }

  began(now) {
    this.pacer.deaf = Math.max(this.pacer.deaf, now + 1500); // the first frames are slow for reasons of their own
  }
  step(dt, now, ms) {
    try {
      this.survey(now);
    } catch (e) {
      console.warn('Across the Lake: painting it instead.', e.message || e);
      return this.giveUp();
    }
    if (this.live) {
      if (this.pacer.frame(ms, now)) store.set('grounds3d:px', Math.round(this.pacer.size));
      if (this.pacer.stuck >= 4) return this.giveUp(); // can't keep up however small: paint it instead
      this.wander(dt);
      this.draw(dt);
    } else if (!this.cover && now - this.born > (query.get('gl') === 'cover' ? 0 : 900)) {
      this.cover = this.makeFallback();
      this.cover.start();
    }
  }

  // ---- what the engine tells us: when an owl calls, one goes over, by the moon
  heard(e) {
    if (e.type === 'shot' && e.layer === 'owls') this.at(e.at, () => this.owlGoes());
  }
  owlGoes() {
    if (this.owls.length >= 2) return;
    const dir = Math.random() < 0.5 ? 1 : -1;
    this.owls.push({ t0: this.t, dur: rand(11, 17), dir, y: rand(-0.1, 0.07), rise: rand(-0.05, 0.05), ph: rand(0, 6.28) });
  }
  // (for tests and stills: everything that comes and goes, all at once)
  demo() {
    this.owls = [];
    this.owlGoes();
    this.owlGoes();
    this.owls.forEach((o, i) => (o.t0 = this.t - o.dur * (0.3 + 0.25 * i)));
    this.nextMeteor = this.nextFlyer = this.nextWake = 0;
    this.later(() => this.flyer && (this.flyer.t0 = this.t - this.flyer.dur * 0.4), 100);
    this.later(() => this.wake && (this.wake.t0 = this.t - this.wake.dur * 0.5), 100);
  }
  // where a direction in the sky, or a place, falls on the screen from a vantage (in the units the shader's sp is in), and how far off
  onScreen(v, d, place) {
    const q = place ? [d[0] - v.cam[0], d[1] - v.cam[1], d[2] - v.cam[2]] : d;
    const fwd = q[0] * v.F[0] + q[1] * v.F[1] + q[2] * v.F[2];
    if (fwd <= 0.01) return null;
    return [((q[0] * v.R[0] + q[1] * v.R[1] + q[2] * v.R[2]) * v.fl) / fwd, ((q[0] * v.U[0] + q[1] * v.U[1] + q[2] * v.U[2]) * v.fl) / fwd, fwd];
  }
  // what comes and goes: bring each on when it's time, and say where each is now, as seen from a vantage
  movers(v, night, rain, moon) {
    const t = this.t;
    const B = this.birds.fill(0);
    const M = this.onScreen(v, moon);
    // owls: across the sky near the moon, on slow wings
    this.owls = this.owls.filter((o) => t - o.t0 < o.dur);
    this.owls.forEach((o, i) => {
      const p = (t - o.t0) / o.dur;
      if (!M) return;
      B[i * 4] = M[0] + o.dir * (p - 0.5) * 1.5;
      B[i * 4 + 1] = M[1] + o.y + o.rise * (p - 0.5) + 0.012 * Math.sin(t * 0.9 + o.ph);
      B[i * 4 + 2] = 0.0085 * v.fl * Math.min(1, Math.min(p, 1 - p) * 8);
      B[i * 4 + 3] = Math.sin(t * 5.2 + o.ph);
    });
    // bats: round the towers while there's light left, never still
    const out = clamp(1 - night / 0.28, 0, 1) * (1 - rain);
    if (out > 0) {
      this.bats.forEach((b, i) => {
        const tw = TOWERS[b.tw];
        const c = this.onScreen(v, [CASTLE[0] + tw[0], tw[4] + 4, CASTLE[1] + tw[1]], true);
        if (!c) return;
        const k = (v.fl * 30) / c[2]; // thirty metres, as seen from here
        B[8 + i * 4] = c[0] + k * b.r * (Math.sin(t * b.f + b.a) + 0.5 * Math.sin(t * b.g * 2.3 + b.b));
        B[8 + i * 4 + 1] = c[1] + k * 0.5 * b.r * (Math.sin(t * b.g + b.b) + 0.4 * Math.sin(t * b.f * 3.1 + b.a));
        B[8 + i * 4 + 2] = ((v.fl * 0.55) / c[2]) * out;
        B[8 + i * 4 + 3] = Math.sin(t * 19 + b.a);
      });
    }
    // a shooting star now and then, when the sky's clear
    if (!this.meteor && t > this.nextMeteor) {
      this.nextMeteor = t + rand(70, 220);
      if (rain < 0.3 && night > 0.15) this.meteor = { t0: t, dur: rand(0.7, 1.1), x: rand(-0.8, 0.8), y: rand(0.3, 0.85), a: rand(-0.6, -0.15) - (Math.random() < 0.5 ? 0 : 1.9), len: rand(0.25, 0.45) };
    }
    let star = [0, 0, 0, 0];
    if (this.meteor) {
      const m = this.meteor;
      const p = (t - m.t0) / m.dur;
      if (p >= 1) this.meteor = null;
      else star = [m.x * v.asp[0] + Math.cos(m.a) * m.len * p, m.y * v.asp[1] + Math.sin(m.a) * m.len * p, m.a, Math.sin(p * Math.PI) ** 1.5];
    }
    // once in a long while, someone flying, high over the towers
    if (!this.flyer && t > this.nextFlyer) {
      this.nextFlyer = t + rand(400, 900);
      if (rain < 0.5) this.flyer = { t0: t, dur: rand(9, 13), dir: Math.random() < 0.5 ? 1 : -1, h: rand(18, 60) };
    }
    let fly = [0, 0, 0, 1];
    if (this.flyer) {
      const fl = this.flyer;
      const p = (t - fl.t0) / fl.dur;
      if (p >= 1) this.flyer = null;
      else {
        const c = this.onScreen(v, [CASTLE[0] + fl.dir * (p - 0.5) * 260, 142 + fl.h + 14 * Math.sin(p * 3.1), CASTLE[1] + 20], true);
        if (c) fly = [c[0], c[1], ((v.fl * 1.3) / c[2]) * Math.min(1, Math.min(p, 1 - p) * 10), fl.dir];
      }
    }
    // and now and then something big going along under the lake, far out
    if (!this.wake && t > this.nextWake) {
      this.nextWake = t + rand(260, 560);
      const dir = Math.random() < 0.5 ? 1 : -1;
      this.wake = { t0: t, dur: rand(70, 100), x: -dir * rand(70, 110), z: rand(150, 260), hd: dir * rand(1.2, 1.9) };
    }
    let wake = [0, 0, 0, 0];
    if (this.wake) {
      const k = this.wake;
      const p = (t - k.t0) / k.dur;
      if (p >= 1) this.wake = null;
      else wake = [k.x + Math.sin(k.hd) * 1.3 * (t - k.t0), k.z + Math.cos(k.hd) * 1.3 * (t - k.t0), k.hd, Math.sin(p * Math.PI) ** 0.7];
    }
    // the hut's smoke starts at its chimney's top
    const c = this.onScreen(v, CHIMNEY, true);
    return { star, fly, wake, smoke: c ? [c[0], c[1], v.fl / c[2], c[2]] : [0, 0, 0, 0] };
  }

  // how far on the night is, 0 (dusk) to 1 (deep night): the sound's own clock while it plays, ours when it doesn't
  nightNow(dt) {
    const d = this.drivers.night;
    if (d != null) this.night = d;
    else this.night = Math.min(1, this.night + dt / 2700);
    return this.tune.night ?? this.night;
  }

  draw(dt) {
    if (this.fallback || this.lost || this.gone || !this.live) return;
    const gl = this.gl;
    const t = this.t;
    // the picture's size: the survey's own, or less on a device that can't draw that much in time
    const k = Math.sqrt(Math.min(1, this.pacer.size / (this.cur.w * this.cur.h)));
    const dw = Math.max(16, Math.round(this.cur.w * k));
    const dh = Math.max(16, Math.round(this.cur.h * k));
    if (dw !== this.dw || dh !== this.dh) {
      this.cv.width = this.dw = dw;
      this.cv.height = this.dh = dh;
    }
    this.size = [dw, dh];
    const night = this.nightNow(dt);
    const rain = this.tune.rain ?? clamp(this.level('rain', 0) / 0.5, 0, 1);
    const wind = this.tune.wind ?? clamp((this.level('wind', 0.4) / 0.4) * 0.5 + (this.level('reeds', 0.35) / 0.35) * 0.2, 0, 1.4) * lerp(0.6, 1.2, this.drivers.wind ?? 0.5);
    // the moon: up from the hills on the left, climbing and drifting right, warm when it's low
    const { dir: moon, low: lowness } = moonAt(night);
    const mk = lerp(1.0, 0.6, lowness) * (1 - 0.55 * rain);
    const moonC = [lerp(0.8, 1.0, lowness) * mk, lerp(0.88, 0.74, lowness) * mk, lerp(1.0, 0.5, lowness) * mk];
    // cloud going over; how much of the moon it hides is asked of the same noise the shader draws it with
    const wrap = (v) => ((v % 256) + 256) % 256;
    this.cloudO[0] = wrap(this.cloudO[0] + dt * 0.006 * (0.5 + wind));
    this.cloudO[1] = wrap(this.cloudO[1] + dt * 0.0025 * (0.5 + wind));
    const cover = this.tune.cloud ?? [lerp(0.6, 0.22, rain), lerp(0.95, 0.62, rain)];
    const qx = (moon[0] / (moon[1] + 0.16)) * 1.3 + this.cloudO[0];
    const qz = (moon[2] / (moon[1] + 0.16)) * 1.3 + this.cloudO[1];
    const cn = nzv(qx, qz) * 0.55 + nzv(qx * 2.3 + 7, qz * 2.3 + 7) * 0.3 + nzv(qx * 5.1 + 3, qz * 5.1 + 3) * 0.15;
    const moonVis = 1 - 0.8 * clamp((cn - cover[0]) / (cover[1] - cover[0]), 0, 1);
    [0.004, 0.011, -0.016, 0.027].forEach((s, i) => (this.rip[i] = wrap(this.rip[i] + dt * s * (0.6 + wind))));
    const dusk = 1 - night;
    const amb = [0.011, 0.016, 0.032].map((lo, i) => lerp(lo, [0.085, 0.1, 0.16][i], dusk * dusk) * (1 - 0.3 * rain));
    const tk = clamp(1 - night / 0.35, 0, 1) ** 2 * (1 - 0.7 * rain);
    const light = { night, rain, wind, moon, moonC, moonVis, amb, twi: [0.34 * tk, 0.27 * tk, 0.25 * tk], cover };

    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.noiseTex);
    this.show(this.cur, light, 1);
    // dissolving to another vantage: the same again from there, laid over as much as the dissolve has gone
    if (this.next) this.show(this.next, light, this.mix * this.mix * (3 - 2 * this.mix));
    if (!this.shown) this.uncover();
  }

  // one vantage's picture: its lights on their own first (and blurred), then the whole
  show(set, L, alpha) {
    const gl = this.gl;
    const t = this.t;
    const v = set.v;
    set.tex.forEach((tex, i) => {
      gl.activeTexture(gl.TEXTURE1 + i);
      gl.bindTexture(gl.TEXTURE_2D, tex);
    });
    gl.activeTexture(gl.TEXTURE5);
    gl.bindTexture(gl.TEXTURE_2D, set.texL);
    let u = this.pLights.u;
    gl.bindFramebuffer(gl.FRAMEBUFFER, set.fboL);
    gl.viewport(0, 0, set.lw, set.lh);
    gl.useProgram(this.pLights.p);
    gl.uniform1i(u.uT1, 2);
    gl.uniform1i(u.uT2, 3);
    gl.uniform2f(u.uSize, set.w, set.h);
    gl.uniform1f(u.uNight, L.night);
    gl.uniform1f(u.uT, t % 1000);
    gl.uniform1i(u.uZ, 0);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.generateMipmap(gl.TEXTURE_2D);

    u = this.pShow.u;
    const [dw, dh] = this.size;
    gl.viewport(0, 0, dw, dh);
    gl.useProgram(this.pShow.p);
    if (alpha < 1) {
      gl.enable(gl.BLEND);
      gl.blendColor(0, 0, 0, alpha);
      gl.blendFunc(gl.CONSTANT_ALPHA, gl.ONE_MINUS_CONSTANT_ALPHA);
    }
    gl.uniform1i(u.uN, 0);
    for (let i = 0; i < 4; i++) gl.uniform1i(u['uT' + i], 1 + i);
    gl.uniform1i(u.uL, 5);
    this.aim(u, v);
    gl.uniform2f(u.uSize, set.w, set.h);
    gl.uniform1f(u.uPix, (2 * v.asp[1]) / (dh * v.fl));
    gl.uniform1f(u.uT, t % 1000);
    gl.uniform1f(u.uNight, L.night);
    gl.uniform1f(u.uRain, L.rain);
    gl.uniform1f(u.uWind, L.wind);
    gl.uniform3fv(u.uMoon, L.moon);
    gl.uniform3fv(u.uMoonC, L.moonC);
    gl.uniform1f(u.uMoonVis, L.moonVis);
    gl.uniform3fv(u.uAmb, L.amb);
    gl.uniform3fv(u.uTwi, L.twi);
    gl.uniform1f(u.uMist, (this.tune.mist ?? 1) * 0.0016 * (0.8 + 0.4 * Math.sin(t * 0.011)) * (1 + 0.8 * L.rain));
    gl.uniform2fv(u.uCloudO, this.cloudO);
    gl.uniform2fv(u.uCover, L.cover);
    gl.uniform4fv(u.uRip, this.rip);
    // the boat rides the swell; and the whole view breathes, by less than a pixel
    gl.uniform2f(u.uBob, (0.9 * Math.sin(t * 0.61) + 0.5 * Math.sin(t * 1.07 + 1)) / set.w, (2.2 * Math.sin(t * 0.83) + 0.9 * Math.sin(t * 1.31 + 2)) / set.h);
    gl.uniform2f(u.uSwayV, (0.4 * Math.sin(t * 0.05)) / set.w, (0.4 * Math.sin(t * 0.037 + 1)) / set.h);
    const mv = this.movers(v, L.night, L.rain, L.moon);
    gl.uniform4fv(u.uBird, this.birds);
    gl.uniform4fv(u.uStar, mv.star);
    gl.uniform4fv(u.uFly, mv.fly);
    gl.uniform4fv(u.uWake, mv.wake);
    gl.uniform4fv(u.uSmoke, mv.smoke);
    gl.uniform1f(u.uJit, Math.random());
    gl.uniform1f(u.uExp, this.tune.exposure ?? 2.4);
    gl.uniform2f(u.uGrade, this.tune.colour ?? 1.15, this.tune.contrast ?? 0.3);
    gl.uniform1f(u.uDbg, this.tune.layer ?? 0);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    if (alpha < 1) gl.disable(gl.BLEND);
  }
}

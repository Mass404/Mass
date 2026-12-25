// 桌面球的身体：一个真的压在桌面上的黑洞（用户 12-25 定的「走引力」，Mass = 质量；后来说小的时候「就是一张图，不是一个桌面上的黑洞」）。
// 没有圆边：只有洞、光，和被它折弯的桌面（behind.js 给画面）。光真的按黑洞弯：每个点放一条光，沿史瓦西的弯法走，打到吸积盘上就亮。
// 小的时候从侧面看，拖着走、手靠近时盘会歪；点开时翻到正上方，光环退到边上，中间的黑就是页面。
// 光只说三件事：冷、慢 = 没人干活；白、在流 = 有人干活；橙 = 等你（开着时只在那一类的方向上橙）。最亮的那一边指着现在这一类。
// 人不在跟前、后面也没变的时候，一帧都不画。
(() => {
  const FRAG = `precision highp float;
uniform vec2 R, BEAM, LEAN, MID, STEP; uniform vec4 SIDE; uniform float T, OPEN, WORK, YOU, M, SEE, REACH, MARK[8]; uniform sampler2D SKY;
float h1(vec3 p){p=fract(p*.3183099+vec3(.1,.2,.3));p*=17.;return fract(p.x*p.y*p.z*(p.x+p.y+p.z));}
float vn(vec3 x){vec3 i=floor(x),f=fract(x);f=f*f*(3.-2.*f);
 return mix(mix(mix(h1(i),h1(i+vec3(1,0,0)),f.x),mix(h1(i+vec3(0,1,0)),h1(i+vec3(1,1,0)),f.x),f.y),mix(mix(h1(i+vec3(0,0,1)),h1(i+vec3(1,0,1)),f.x),mix(h1(i+vec3(0,1,1)),h1(i+vec3(1,1,1)),f.x),f.y),f.z);}
float fbm(vec3 p){float s=0.,a=.5;for(int i=0;i<4;i++){s+=a*vn(p);p=p*2.03+7.1;a*=.5;}return s;}
const vec3 COOL=vec3(.80,.88,1.), WARM=vec3(1.,.89,.76), CALL=vec3(1.,.40,.17);
// 盘上一点：rgb 是光，a 是它挡住后面多少。r、phi 是盘上的位置，dop 是迎面那边更亮，you 是橙几分
vec4 disk(float r,float phi,float rin,float rout,float dop,float you){
  float wd=rout-rin,x=(r-rin)/wd,thin=1.-smoothstep(.5,3.,wd);
  float w=3.3*pow(rin/r,1.5),P=9.,t1=mod(T,P),t2=mod(T+P*.5,P),k=abs(t1/P*2.-1.),f=mix(5.,17.,thin);
  float a1=phi-w*t1,a2=phi-w*t2;
  float n=smoothstep(.22,.78,mix(fbm(vec3(cos(a1)*1.3,sin(a1)*1.3,r*f+3.)),fbm(vec3(cos(a2)*1.3,sin(a2)*1.3,r*f+11.)),k));
  float edge=smoothstep(0.,mix(.055,.10,thin),x)*(1.-smoothstep(mix(.30,.12,thin),1.,x)),fall=mix(pow(rin/r,2.6),exp(-x*5.2),thin);
  vec3 c=mix(mix(COOL*.62,WARM*1.55,WORK),CALL*1.8,you);
  return vec4(c*edge*fall*(mix(.28,.10,thin)+mix(1.5,2.1,thin)*n)*pow(max(dop,mix(.05,.95,you*thin)),mix(3.,4.2,thin)),min(1.,edge*(.86+.3*n)));
}
void main(){
  vec2 p=(gl_FragCoord.xy-.5*R)/(.5*R.x)*M; float rr=length(p),px=2.*M/R.x,o=OPEN,grow=smoothstep(.04,.55,o),rim=mix(.5,1.,grow),body=(1.-smoothstep(rim-max(px*1.5,.4*(1.-grow)),rim,rr))*step(.001,o);   // 黑是从洞里往外长的，不能整片淡进来：那样洞外面会套着一层透明的圆
  float side=smoothstep(0.,.55,min(min(p.x+SIDE.x,SIDE.y-p.x),min(p.y+SIDE.w,SIDE.z-p.y)));   // 窗口的边：弯到这儿正好弯完，看不出接缝
  float S=mix(4.95,3.77,o),b=rr*S,out_=mix(REACH,1.6,o); if((rr>out_||side<=0.)&&body<=0.){gl_FragColor=vec4(0.);return;}
  float sa=atan(p.y,p.x),mark=0.;
  for(int i=0;i<8;i++){float d=abs(mod(sa-1.5707963+float(i)*.7853982+3.1415927,6.2831853)-3.1415927);mark=max(mark,MARK[i]*(1.-smoothstep(.05,.20,d)));}
  float you=mix(YOU,mark,o),lit=1.+dot(p/max(rr,1e-4),BEAM);
  float rin=mix(2.5,3.,o),rout=mix(6.1,3.285,o); vec3 col=vec3(0.); float pass=1.;   // pass：后面的光还能过来几分
  if(o>.9995){                                       // 正上方：光不用一步步走，离中心多远就是盘上多远
    if(b>3.40) col=disk(b-.4497,sa,rin,rout,lit,you).rgb;
  }else if(b<7.6){
    float inc=mix(.20+LEAN.y,1.5707963,smoothstep(0.,1.,o)),tilt=mix(-.36+LEAN.x,0.,o); vec2 q2=mat2(cos(tilt),sin(tilt),-sin(tilt),cos(tilt))*p;
    vec3 f=vec3(0.,-sin(inc),cos(inc)),u=vec3(0.,cos(inc),sin(inc)),pos=vec3(1,0,0)*q2.x*S+u*q2.y*S-f*13.,v=f,hh=cross(pos,v); float h2=dot(hh,hh),hit=0.;
    for(int i=0;i<150;i++){
      float r=length(pos); if(r<1.02||(r>15.&&dot(pos,v)>0.)) break;
      float dt=clamp(r*.09,.03,1.1); vec3 a=-1.5*h2*pos/pow(r,5.),q=pos+v*dt+.5*a*dt*dt; v+=a*dt;
      if(pos.y*q.y<0.){
        vec3 c=mix(pos,q,pos.y/(pos.y-q.y)); float cr=length(c);
        if(cr>rin&&cr<rout){ float dop=mix(1.+.42*dot(normalize(vec3(-c.z,0.,c.x)),-normalize(v)),lit,o); vec4 d=disk(cr,atan(c.z,c.x),rin,rout,dop,you); col+=d.rgb*(hit<.5?1.:mix(1.15,0.,min(1.,o*1.25))); pass*=1.-d.a; }
        hit+=1.; if(hit>1.5) break;   // 再往里绕的那几圈细得画不准，只会闪
      }
      pos=q;
    }
  }
  float g=exp(-abs(b-mix(2.62,3.47,o))*mix(1.5,5.5,o));
  vec3 hue=mix(mix(vec3(.18,.21,.28),vec3(.80,.66,.50),WORK),vec3(1.,.36,.14),you); col+=hue*(g*mix(.10,.07,o)*mix(smoothstep(2.35,2.62,b),1.,o)+.075*smoothstep(2.4,2.75,b)*exp(-max(b-2.6,0.)*.55)*(1.-smoothstep(0.,.3,o)));
  col=1.-exp(-col*mix(2.5,1.7,o)); col*=1.-smoothstep(.972,1.,rr)*o;
  col+=vec3(.105,.11,.12)*smoothstep(1.-px*3.2,1.-px*2.,rr)*step(rr,1.)*o;   // 开着时贴边一丝亮：深色桌面上也看得出边
  // 洞里什么都出不来；紧贴着洞吃掉一点光。不能散得太开：空白的桌面上会看出一个灰圈（用户 12-25：「边上还有一圈明显的透明环」）
  pass*=smoothstep(2.52,2.66,b)*(1.-.62*(1.-smoothstep(0.,.3,o))*exp(-max(b-2.6,0.)*1.5)); pass=mix(pass,1.,step(1.,rr)*smoothstep(.0,.5,o)); pass*=1.-body;
  // 折弯：离得越近弯得越狠，到洞边正好收成一点，弯到外沿正好是零。真黑洞还会把对面的翻过来再绕一圈，压在字上是一圈圈细线，像套了个环，所以不要
  float x=min(rr/out_,1.),w=(1.-x*x)*(1.-x*x)*side*(1.-smoothstep(.45,.88,o)),cover=SEE*(1.-smoothstep(.86,1.,x))*smoothstep(0.,.6,side)*(1.-smoothstep(.88,.99,o));   // 开到最后：先弯平，再淡掉，不然字有重影
  vec2 from=p*(1.-.56*w/max(rr,.1)); vec3 sky=texture2D(SKY,MID+vec2(from.x,-from.y)*STEP).rgb;
  col+=((h1(vec3(gl_FragCoord.xy,1.))-.5)/255.)*max(body,min(1.,(1.-pass)*12.));
  gl_FragColor=vec4(max(col,0.)+sky*pass*cover,mix(1.-pass,1.,cover));
}`;
  // 把截到的一屏抄进来，只是不要鼠标：它盖过的地方用它来之前的画面。后面的东西同时变了（在滚页面），旧画面对不上，才用四周的底色补上。
  // 不能拿边上的颜色横着拉过去：压着字就是一道道黑线（用户 12-25：「鼠标移过去有黑线」）
  const TRAIL = 18, COPY = `precision highp float; uniform vec2 WH, PATH[18]; uniform vec4 RECT; uniform float Q, HAVE; uniform sampler2D FROM, OLD;
bool under(vec2 c){
  for(int i=0;i<17;i++){ vec2 a=PATH[i],d=PATH[i+1]-a+1e-3,s=(c-vec2(20.,25.)*Q-a)/d,e=(c+13.*Q-a)/d,lo=min(s,e),hi=max(s,e); if(max(max(lo.x,lo.y),0.)<=min(min(hi.x,hi.y),1.)) return true; }
  return false; }
vec2 rim(float t){ float k=fract(t)*2.-1.; vec2 e=t<1.?vec2(k,-1.):t<2.?vec2(1.,k):t<3.?vec2(-k,1.):vec2(-1.,-k); return clamp((RECT.xy+RECT.zw)*.5+e*((RECT.zw-RECT.xy)*.5+2.),vec2(.5),WH-.5); }   // 盖过的那一片外面一圈
void main(){
  vec2 c=gl_FragCoord.xy; vec3 now=texture2D(FROM,c/WH).rgb; gl_FragColor=vec4(now,1.);
  if(RECT.z<=RECT.x||c.x<RECT.x||c.x>RECT.z||c.y<RECT.y||c.y>RECT.w||!under(c)) return;
  float gone=0.; vec3 fill=vec3(0.);
  for(int n=0;n<4;n++){ float all=0.; vec3 sum=vec3(0.);   // 头一遍是平均，后面几遍往占多数的颜色靠：补上去的是底色，不掺字的黑
    for(int i=0;i<40;i++){ vec2 q=rim(float(i)/10.); vec3 k=texture2D(FROM,q/WH).rgb,d=k-fill; float w=(n==0?1.:exp(-dot(d,d)*(n==1?6.:40.)))/(dot(q-c,q-c)+900.); sum+=k*w; all+=w; if(n==0) gone+=step(.08,distance(k,texture2D(OLD,q/WH).rgb)); }
    if(HAVE>.5&&gone<3.){ gl_FragColor=vec4(texture2D(OLD,c/WH).rgb,1.); return; } fill=sum/max(all,1e-9); }
  gl_FragColor=vec4(fill,1.); }`;
  // 球后面那一块缩成 24×24，拿来比变了没有
  const TINY = `precision highp float; uniform vec4 BOX; uniform sampler2D FROM;
void main(){ vec3 s=vec3(0.); for(int y=0;y<4;y++) for(int x=0;x<4;x++) s+=texture2D(FROM,mix(BOX.xy,BOX.zw,(gl_FragCoord.xy-.5+(vec2(x,y)+.5)/4.)/24.)).rgb; gl_FragColor=vec4(s/16.,1.); }`;
  const FULL = 540, REST = 64 / FULL, WIN = 620, FAR = 2.6, TIGHT = 1.45;   // FAR、TIGHT：桌面弯到球半径的几倍远；在动的时候收紧
  const still = matchMedia('(prefers-reduced-motion: reduce)');

  window.Hole = canvas => {
    // now 在哪、to 去哪、v 多快；c 是硬、阻
    const spring = (at, k, c) => ({ now: at, to: at, v: 0, k, c });
    const open = spring(0, 92, 16), size = spring(1, 240, 20), lx = spring(0, 60, 9), ly = spring(0, 60, 9);
    const soft = { work: [0, 0], you: [0, 0], bx: [0, 0], by: [.46, .46], t: [.35, .35], see: [0, 0], reach: [FAR, FAR] }, marks = new Float32Array(8), want = new Float32Array(8);
    const disc = canvas.parentNode;
    let gl = null, P = null, tex = null, got = null, small = null, was = null, stirred = false, here = true, clock = 20, z = 1, riding = null, last = 0, timer = 0, frame = 0, off = { x: 0, y: 0 }, drawn = 0;
    function start() {
      gl = canvas.getContext('webgl', { alpha: true, premultipliedAlpha: true, antialias: false, powerPreference: 'low-power' }); disc.classList.toggle('flat', !gl); if (!gl) return;   // 没有显卡：给一块黑的圆，照样能用
      const add = (type, text) => { const s = gl.createShader(type); gl.shaderSource(s, text); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS) && !gl.isContextLost()) console.error('黑洞没画成', gl.getShaderInfoLog(s)); return s; };
      const make = text => {
        const p = gl.createProgram(); gl.attachShader(p, add(gl.VERTEX_SHADER, 'attribute vec2 v;void main(){gl_Position=vec4(v,0,1);}')); gl.attachShader(p, add(gl.FRAGMENT_SHADER, text)); gl.bindAttribLocation(p, 0, 'v'); gl.linkProgram(p);
        const u = {}; for (let i = 0, n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS) || 0; i < n; i++) { const name = gl.getActiveUniform(p, i).name.replace('[0]', ''); u[name] = gl.getUniformLocation(p, name); } return { p, u };
      };
      P = { hole: make(FRAG), copy: make(COPY), tiny: make(TINY) };
      gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
      const sheet = () => { const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t); for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v); return t; };
      const board = (t, w, h) => { gl.bindTexture(gl.TEXTURE_2D, t); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null); const f = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, f); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0); gl.bindFramebuffer(gl.FRAMEBUFFER, null); return f; };
      tex = sheet(); got = { t: sheet(), w: 0, h: 0, f: null, spare: { t: sheet(), f: null }, board }; small = { t: sheet(), px: new Uint8Array(24 * 24 * 4) }; small.f = board(small.t, 24, 24); was = null; soft.see[0] = soft.see[1] = 0;
      gl.bindTexture(gl.TEXTURE_2D, got.t); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
    }
    canvas.addEventListener('webglcontextlost', e => { e.preventDefault(); gl = null; }); canvas.addEventListener('webglcontextrestored', () => { start(); kick(); });

    const moving = s => s.now !== s.to || s.v !== 0, going = () => Object.values(soft).some(p => p[0] !== p[1]) || marks.some((m, i) => m !== want[i]);
    function step(s, dt) { const n = 4, h = dt / n; for (let i = 0; i < n; i++) { s.v += ((s.to - s.now) * s.k - s.v * s.c) * h; s.now += s.v * h; } if (Math.abs(s.to - s.now) < .0008 && Math.abs(s.v) < .01) { s.now = s.to; s.v = 0; } }
    /** 球心在这块屏的哪儿（0–1），球的半径是屏的几分之几。拖着走的时候按手算，窗口报回来的位置慢一拍 */
    const onScreen = r => { const w = screen.width, h = screen.height, p = riding || { x: screenX, y: screenY }; return { x: (p.x - home.x + (WIN / 2 + off.x) * z) / w, y: (p.y - home.y + (WIN / 2 + off.y) * z) / h, rx: r * z / w, ry: r * z / h }; };
    let home = { x: 0, y: 0 };   // 这块屏的左上角在哪（几块屏拼着的时候）
    function draw() {
      const o = Math.max(0, Math.min(1, open.now)), k = (REST * size.now) + (1 - REST * size.now) * open.now;
      disc.style.transform = open.now === 1 ? '' : `translate(${(off.x * (1 - o)).toFixed(2)}px, ${(off.y * (1 - o)).toFixed(2)}px) scale(${k.toFixed(5)})`;   // 影子、黑洞、字是一体的，一起走
      if (!gl) return;
      // 画布比圆大：外面那圈是折弯的桌面。平时画细一倍，正好是整数个屏幕像素（差半个像素，字就糊出一个圈来）；翻的时候画粗一点，停稳了再画细
      const dpr = (devicePixelRatio || 1) * z, box = 2 * Math.ceil(92 * dpr), M = o === 0 ? box / (FULL * k * dpr) : 2.8 - 1.8 * o, px = o === 0 ? box * 2 : o === 1 ? Math.round(FULL * dpr) : Math.round(660 * z);
      canvas.style.transform = o === 1 ? '' : `scale(${M.toFixed(5)})`;
      if (canvas.width !== px) canvas.width = canvas.height = px;
      const r = FULL / 2 * k, s = onScreen(r), cx = WIN / 2 + off.x * (1 - o), cy = WIN / 2 + off.y * (1 - o), u = P.hole.u, mid = onScreen(0);
      gl.useProgram(P.hole.p); gl.viewport(0, 0, px, px); gl.bindTexture(gl.TEXTURE_2D, got.t);
      gl.uniform2f(u.R, px, px); gl.uniform1f(u.M, M); gl.uniform2f(u.BEAM, soft.bx[0], soft.by[0]); gl.uniform2f(u.LEAN, lx.now, ly.now);
      gl.uniform2f(u.MID, mid.x - off.x * o / screen.width, mid.y - off.y * o / screen.height); gl.uniform2f(u.STEP, s.rx, s.ry); gl.uniform4f(u.SIDE, cx / r, (WIN - cx) / r, cy / r, (WIN - cy) / r);
      gl.uniform1f(u.T, clock); gl.uniform1f(u.OPEN, o); gl.uniform1f(u.WORK, soft.work[0]); gl.uniform1f(u.YOU, soft.you[0]); gl.uniform1f(u.SEE, soft.see[0]); gl.uniform1f(u.REACH, soft.reach[0]); gl.uniform1fv(u.MARK, marks);
      gl.drawArrays(gl.TRIANGLES, 0, 3); drawn++;
    }
    function tick(t) {
      frame = 0; const dt = Math.min(.05, Math.max(0, (t - last) / 1000)); last = t;
      const jump = still.matches;
      for (const s of [open, size, lx, ly]) if (jump) { s.now = s.to; s.v = 0; } else if (moving(s)) step(s, dt);
      const f = jump ? 1 : 1 - Math.exp(-dt * 7);
      for (const p of Object.values(soft)) { p[0] += (p[1] - p[0]) * (p === soft.reach && p[1] < p[0] && !jump ? 1 - Math.exp(-dt * 26) : f); if (Math.abs(p[1] - p[0]) < .003) p[0] = p[1]; }
      for (let i = 0; i < 8; i++) { marks[i] += (want[i] - marks[i]) * f; if (Math.abs(want[i] - marks[i]) < .003) marks[i] = want[i]; }
      if (!jump) clock = (clock + dt * soft.t[0]) % 9000;
      draw();
      const quick = moving(open) || moving(size) || moving(lx) || moving(ly) || going(), flow = !jump && (open.to || here || stirred);
      if (quick) next(open.now || open.to ? 0 : 14);   // 小的时候一秒 60 格就够顺，不用跟着高刷屏跑
      else if (flow) next(open.to || stirred ? 33 : soft.work[1] ? 66 : 100);   // 小球干活时一秒 15 格、闲着 10 格就够
    }
    function next(ms) { clearTimeout(timer); if (document.hidden) return; if (ms) timer = setTimeout(() => { frame ||= requestAnimationFrame(tick); }, ms); else frame ||= requestAnimationFrame(tick); }
    /** 有东西变了：从现在起接着画，画到停稳 */
    function kick() { next(0); }
    document.addEventListener('visibilitychange', () => { if (!document.hidden) kick(); });
    const set = (p, v) => { if (p[1] === v) return false; p[1] = v; return true; };

    start(); kick();
    return {
      /** 球在窗口里离正中多远；这块屏的左上角；整个放大了几倍 */
      at(x, y, h, big) { z = big || z; const d = (devicePixelRatio || 1) * z, fit = v => Math.round((WIN / 2 + v) * d) / d - WIN / 2; off = { x: fit(x), y: fit(y) }; if (h) home = h; riding = null; draw(); },
      /** 拖着走：窗口这会儿该在哪；null = 放手了，按窗口自己报的 */
      follow(p) { riding = p; kick(); },
      /** 在动、后面在变：外圈总会慢半拍，慢了就看得出一个环。这时只弯紧贴洞的那一点，稳了再展开 */
      tight(on) { if (set(soft.reach, on ? TIGHT : FAR)) kick(); },
      open(on) { open.to = on ? 1 : 0; open.k = on ? 92 : 300; open.c = on ? 16 : 34; if (on) lx.to = ly.to = 0; kick(); },
      /** 收回以后窗口就要剪小了：没收完的直接到位 */
      land() { if (open.to === 0 && open.now !== 0) { open.now = 0; open.v = 0; kick(); } },
      /** 鼠标在上面：光流起来 */
      stir(on) { stirred = on; if (on) kick(); },
      /** 人在不在跟前：不在就停着不画 */
      here(on) { if (here !== on) { here = on; if (on) kick(); } },
      /** 盘歪过去一点：拖着走时往后甩，手靠近时朝着手 */
      lean(x, y) { const c = v => Math.max(-1, Math.min(1, v)); const a = c(x) * .5, b = y > 0 ? c(y) * .32 : c(y) * .07; if (lx.to !== a || ly.to !== b) { lx.to = a; ly.to = b; kick(); } },
      size(k) { if (size.to !== k) { size.to = k; kick(); } },
      /** work 几个人在干；you 有没有等你的；marks 八类里哪几类等你 */
      state(work, you, list) {
        let c = set(soft.work, work ? Math.min(1, .7 + work * .1) : 0); c = set(soft.t, work ? Math.min(1.4, .8 + work * .15) : .35) || c; c = set(soft.you, you ? 1 : 0) || c;
        for (let i = 0; i < 8; i++) { const v = list[i] ? 1 : 0; if (want[i] !== v) { want[i] = v; c = true; } }
        if (c) kick();
      },
      /** 亮的那一边朝哪：弧度，屏幕上的方向（往下是正） */
      beam(a, k = .46) { const x = set(soft.bx, Math.cos(a) * k), y = set(soft.by, -Math.sin(a) * k); if (x || y) kick(); },
      /** 来了一帧桌面：抄进来，看看球后面变了没有。trail 是鼠标刚才这一小会儿走过的地方，最后一个是现在：画面比鼠标慢一点，所以这一路都算 */
      sky(pic, trail) {
        const w = pic.displayWidth, h = pic.displayHeight; if (!gl || !w) return false;
        gl.bindTexture(gl.TEXTURE_2D, tex); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, pic);
        const have = got.w === w && got.h === h && !!was; if (got.w !== w || got.h !== h) { for (const b of [got, got.spare]) { if (b.f) gl.deleteFramebuffer(b.f); b.f = got.board(b.t, w, h); } got.w = w; got.h = h; }
        const q = w / screen.width, way = (trail || []).slice(-TRAIL).map(p => [(p.x - home.x) * q, (p.y - home.y) * q]), xs = way.map(p => p[0]), ys = way.map(p => p[1]), u = P.copy.u;
        const old = got.t, next = got.spare; got.spare = { t: old, f: got.f }; got.t = next.t; got.f = next.f;   // 两张换着用：抄这一张的时候要看上一张
        gl.useProgram(P.copy.p); gl.uniform1i(u.FROM, 0); gl.uniform1i(u.OLD, 1); gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, old); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, tex);
        gl.uniform2f(u.WH, w, h); gl.uniform1f(u.Q, q); gl.uniform1f(u.HAVE, have ? 1 : 0); gl.uniform4f(u.RECT, ...(way.length ? [Math.min(...xs) - 13 * q, Math.min(...ys) - 13 * q, Math.max(...xs) + 20 * q, Math.max(...ys) + 25 * q] : [0, 0, 0, 0]));
        gl.uniform2fv(u.PATH, new Float32Array(Array.from({ length: TRAIL }, (_, i) => way[i] || way.at(-1) || [0, 0]).flat()));
        gl.bindFramebuffer(gl.FRAMEBUFFER, got.f); gl.viewport(0, 0, w, h); gl.drawArrays(gl.TRIANGLES, 0, 3); gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, null); gl.activeTexture(gl.TEXTURE0);
        const s = onScreen(88); gl.bindTexture(gl.TEXTURE_2D, got.t); gl.useProgram(P.tiny.p); gl.bindFramebuffer(gl.FRAMEBUFFER, small.f); gl.viewport(0, 0, 24, 24); gl.uniform4f(P.tiny.u.BOX, s.x - s.rx, s.y - s.ry, s.x + s.rx, s.y + s.ry); gl.drawArrays(gl.TRIANGLES, 0, 3);
        gl.readPixels(0, 0, 24, 24, gl.RGBA, gl.UNSIGNED_BYTE, small.px); gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        let d = 0; if (was) for (let i = 0; i < small.px.length; i++) d += Math.abs(small.px[i] - was[i]) > 3; const changed = !was || d > 0; was = small.px.slice();
        if (set(soft.see, 1) || changed) kick(); return changed;
      },
      /** 看不到桌面了：不折弯，只剩洞和光 */
      blind() { was = null; if (set(soft.see, 0)) kick(); },
      get frames() { return drawn; }, get resting() { return !moving(open) && !moving(size); }, get see() { return soft.see[0]; },
    };
  };
})();

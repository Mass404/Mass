# bot 的头像：十二颗星球。地形、云带、光照都是算出来的，出 256 的透明 PNG，同一束光从左上来。
# 在仓库根目录跑：py scripts/planets.py [第几颗 …]，要 numpy 和 Pillow，全部重画约 40 秒
import numpy as np, sys
from multiprocessing import Pool
from PIL import Image
DIR='assets/team/planet'; OUT=256; SS=3; N=OUT*SS
rng=np.random.default_rng(7); PERM=np.concatenate([rng.permutation(256)]*3); G=rng.normal(size=(256,3)); G/=np.linalg.norm(G,axis=1,keepdims=True)
def noise(p):
    i=np.floor(p).astype(int); f=p-i; i&=255; u=f*f*f*(f*(f*6-15)+10); r=0
    for dx in(0,1):
        for dy in(0,1):
            for dz in(0,1):
                h=PERM[PERM[PERM[(i[:,0]+dx)&255]+((i[:,1]+dy)&255)]+((i[:,2]+dz)&255)]
                d=((f-np.array([dx,dy,dz]))*G[h]).sum(1)
                r=r+d*(u[:,0] if dx else 1-u[:,0])*(u[:,1] if dy else 1-u[:,1])*(u[:,2] if dz else 1-u[:,2])
    return r*1.6
def fbm(p,o=5,g=.5,l=2.03):
    a=1;s=0;t=0
    for k in range(o): s=s+a*noise(p*l**k+k*17.3); t+=a; a*=g
    return s/t
def ridge(p,o=5):
    a=1;s=0;t=0
    for k in range(o): s=s+a*(1-np.abs(noise(p*2.05**k+k*9.1))*2.2); t+=a; a*=.5
    return s/t
sm=lambda a,b,x:(lambda t:t*t*(3-2*t))(np.clip((x-a)/(b-a),0,1))
mix=lambda a,b,t:a+(b-a)*(t[:,None] if np.ndim(t) else t)
C=lambda h:(np.array([int(h[i:i+2],16) for i in(0,2,4)])/255)**2.2
def ramp(x,stops):
    xs=[s[0] for s in stops]; cs=np.array([C(s[1]) for s in stops]); return np.stack([np.interp(x,xs,cs[:,k]) for k in range(3)],1)
def craters(p,n,seed,lo,hi):
    r=np.random.default_rng(seed); c=r.normal(size=(n,3)); c/=np.linalg.norm(c,axis=1,keepdims=True); R=lo*(hi/lo)**(r.random(n)**2.2); h=np.zeros(len(p))
    for k in range(n):
        d=np.arccos(np.clip(p@c[k],-1,1))/R[k]; m=d<1.6
        h[m]+=R[k]*(np.where(d[m]<1,(d[m]**2-1)*.55,0)+.28*np.exp(-((d[m]-1)/.16)**2))
    return h
def bands(p,warp,freq,seed,stops,turb=.10):
    q=p*warp; w=fbm(p*np.array([1.4,4.5,1.4])+seed,5); s=fbm(p*np.array([2.2,9,2.2])+seed+w[:,None]*.8,5)
    y=p[:,1]+w*turb+s*turb*.35; b=noise(np.stack([y*0+seed,y*freq,y*0],1))*.62+noise(np.stack([y*0+seed+5,y*freq*2.7,y*0],1))*.34
    return ramp(np.clip(.5+b*.95+s*.10,0,1),stops)
def spot(p,col,at,size,c,to):
    a=np.array(at,float); a/=np.linalg.norm(a); d=p-a; r=np.sqrt((d[:,0]/size)**2+(d[:,1]/(size*.52))**2+(d[:,2]/size)**2)
    r=r+fbm(p*9+3,3)*.18; return mix(col,C(to)*np.ones((len(p),1)),(1-sm(.55,1.0,r))*c)
# 每颗：给球面上的点，回颜色、高低（起伏）、高光
def moon(p):
    h=craters(p,170,3,.035,.36)+fbm(p*3,6)*.05; m=sm(-.12,.2,fbm(p*1.5+4,4)); return mix(ramp(np.clip(.5+fbm(p*6,5)*.8,0,1),[(0,'8d9096'),(1,'dcdee2')]),C('6d7077')*np.ones((len(p),1)),(1-m)*.75),h*1.1,0
def jove(p):
    c=bands(p,1,5.2,2,[(0,'8a6a52'),(.3,'c09a78'),(.5,'ead9c0'),(.72,'f6efe2'),(1,'b78f73')],.11); return spot(p,c,(-.05,.36,.95),.27,.85,'a8674c'),None,0
def neptune(p):
    c=bands(p,1,3.0,8,[(0,'1c3f9e'),(.5,'3f74dc'),(1,'8fbaf5')],.07); s=sm(.16,.42,fbm(p*np.array([2.2,11,2.2])+20,5)); c=mix(c,C('eef5ff')*np.ones((len(p),1)),s*.75); return spot(p,c,(.12,.3,.92),.24,.75,'17317c'),None,0
def mars(p):
    a=fbm(p*1.7+2,6); c=ramp(np.clip(.5+a*1.25,0,1),[(0,'4b2a25'),(.38,'8b4a3a'),(.62,'bd7a5c'),(1,'dba98a')]); cap=sm(.80,.86,-p[:,1]+fbm(p*5,5)*.10); return mix(c,C('f7f4f1')*np.ones((len(p),1)),cap),fbm(p*2.4,7)*.16+craters(p,60,5,.03,.16)*.6,0
def saturn(p): return bands(p,1,6.4,31,[(0,'b79a6c'),(.45,'dcc79a'),(1,'f5e9cb')],.03),None,0
def ocean(p):
    a=fbm(p*1.55+7.7,7); land=sm(.17,.21,a); c=mix(ramp(np.clip(.5+a*1.6,0,1),[(0,'071f4a'),(.55,'12508c'),(1,'2f8fb0')]),ramp(np.clip(.5+fbm(p*5+3,5),0,1),[(0,'3e5a37'),(.55,'7c8352'),(1,'b9a577')]),land)
    w=fbm(p*1.9+40,4); cl=sm(.06,.46,fbm(p*np.array([1.9,3.6,1.9])+w[:,None]*1.1+11,6)); return mix(c,np.ones((len(p),3))*.95,cl*.95),np.where(land>.5,a*.12,0)+cl*.004,(1-land)*(1-cl)*.7
def violet(p):
    w=np.stack([fbm(p*1.6+k*13,4) for k in range(3)],1); s=fbm(p*np.array([1.5,2.6,1.5])+w*2.1,6); return ramp(np.clip(.5+s*1.35,0,1),[(0,'2a1f55'),(.35,'5b48a6'),(.62,'9b86dc'),(1,'e6dcfb')]),None,0
def europa(p):
    a=ridge(p*1.7+3,4); b=ridge(p*3.1+30,4); l=np.maximum(sm(.80,.93,a),sm(.82,.95,b)*.7); base=ramp(np.clip(.5+fbm(p*2.2,5),0,1),[(0,'c9d3dc'),(1,'fbfcfd')]); return mix(base,C('9a6f58')*np.ones((len(p),1)),l*.8),-l*.02+fbm(p*7,4)*.012,.18
def uranus(p): return bands(p,1,1.7,55,[(0,'5fb7b9'),(.5,'9ee0dc'),(1,'d5f6f0')],.03),None,0
def basalt(p):
    a=fbm(p*2.1+15,7); c=ramp(np.clip(.5+a*1.2,0,1),[(0,'17191d'),(.5,'33373e'),(1,'6c727c')]); return c,ridge(p*2.2+6,6)*.11+craters(p,70,11,.03,.2)*.5,.35
def moss(p):
    w=fbm(p*1.7+60,4); s=fbm(p*np.array([1.8,3.4,1.8])+w[:,None]*1.7+70,7); return ramp(np.clip(.5+s*1.25,0,1),[(0,'1d3b2c'),(.4,'4f7a55'),(.65,'98b583'),(1,'e6eed3')]),s*.03,0
def rose(p):
    c=bands(p,1,4.0,91,[(0,'8a3f5e'),(.38,'c9788f'),(.62,'eeb7bd'),(1,'fdeae6')],.15); return c,None,0
KINDS=[  # 名字、画法、倾斜（度）、自转（度）、球占多大、环（内、外、压扁角、颜色）
 ('月岩',moon,8,20,.94,None),('木带',jove,-14,0,.94,None),('深蓝',neptune,20,0,.94,None),('锈原',mars,-18,70,.94,None),
 ('金环',saturn,0,0,.60,(1.22,1.70,24,-26,'e9d7ad')),('海洋',ocean,16,205,.94,None),('紫雾',violet,24,40,.94,None),('冰裂',europa,-10,120,.94,None),
 ('青环',uranus,0,0,.74,(1.24,1.36,18,58,'cfeeea')),('玄武',basalt,12,10,.94,None),('苔云',moss,-22,150,.94,None),('绯带',rose,28,60,.94,None)]
L=np.array([-.56,-.58,.60]); L/=np.linalg.norm(L)
def rot(t,s):
    t,s=np.radians(t),np.radians(s); return np.array([[np.cos(s),0,np.sin(s)],[0,1,0],[-np.sin(s),0,np.cos(s)]])@np.array([[np.cos(t),np.sin(t),0],[-np.sin(t),np.cos(t),0],[0,0,1]])
def render(k):
    name,fn,tilt,spin,size,ring=KINDS[k]; g=(np.arange(N)+.5)/N*2-1; X,Y=np.meshgrid(g/size,g/size); r2=X*X+Y*Y; ins=r2<1
    n=np.stack([X[ins],Y[ins],np.sqrt(1-r2[ins])],1); M=rot(ring[3] if ring else tilt,spin)
    if ring: a=np.radians(ring[2]); M=np.array([[1,0,0],[0,np.cos(a),-np.sin(a)],[0,np.sin(a),np.cos(a)]])@M
    f=lambda q:fn(q@M.T); col,h,spec=f(n); nn=n
    if h is not None:
        e=.006; t1=np.cross(n,[0,1,0]); t1/=np.linalg.norm(t1,axis=1,keepdims=True)+1e-9; t2=np.cross(n,t1); un=lambda v:v/np.linalg.norm(v,axis=1,keepdims=True)
        g1=(f(un(n+t1*e))[1]-h)/e; g2=(f(un(n+t2*e))[1]-h)/e; nn=un(n-t1*g1[:,None]*.9-t2*g2[:,None]*.9)
    d=n@L; lit=np.clip(nn@L,0,None)*sm(-.06,.22,d); shade=1.0
    if ring:   # 环投在球上的影子
        ax=M.T@np.array([0,1.,0]); den=L@ax; tt=-(n@ax)/den; hit=n+tt[:,None]*L; rr=np.linalg.norm(hit,axis=1); shade=1-.55*((tt>0)&(rr>ring[0])&(rr<ring[1]))
    fres=(1-n[:,2])**3; out=col*(lit*shade)[:,None]*1.65+col*.018
    out+=(np.clip(d,0,1)*fres)[:,None]*np.array([.62,.75,1.0])*.42                       # 亮边那一侧的薄气
    out+=(np.clip(-d+.15,0,1)*(1-n[:,2])**5)[:,None]*np.array([.45,.60,.95])*.16         # 背光面一丝边，黑底上认得出是圆的
    H=un_(L+np.array([0,0,1.])); out+=(np.clip(nn@H,0,1)**60*np.asarray(spec)*np.clip(d,0,1))[:,None]*.9
    out=out/(1+out*.22)
    img=np.zeros((N,N,4)); edge=np.ones(ins.sum()); img[ins]=np.concatenate([out,edge[:,None]],1)
    if ring:
        ax=M.T@np.array([0,1.,0]); z=-(X*ax[0]+Y*ax[1])/ax[2]; R=np.sqrt(X*X+Y*Y+z*z); inr=(R>ring[0])&(R<ring[1]); t=(R-ring[0])/(ring[1]-ring[0]); rg=t*0
        q=t[inr]; prof=np.clip(.72+noise(np.stack([q*13,q*0+k,q*0],1))*.75+noise(np.stack([q*41,q*0+k,q*0],1))*.35,.12,1)*sm(0,.06,q)*sm(0,.05,1-q)
        if ring[1]-ring[0]>.5: prof*=1-.92*np.exp(-((q-.66)/.035)**2)
        else: prof=sm(0,.25,q)*sm(0,.25,1-q)
        P=np.stack([X[inr],Y[inr],z[inr]],1); b=P@L; dist=np.linalg.norm(P-b[:,None]*L,axis=1); sh=np.where((b<0)&(dist<1),.10,1.)
        front=(z[inr]>0)|(r2[inr]>1); c=C(ring[4])*(sh*(.95+noise(np.stack([q*22,q*0+3,q*0],1))*.3))[:,None]; a=prof*front; base=img[inr]; o=a[:,None]
        na=o+base[:,3:]*(1-o); img[inr]=np.concatenate([(c*o+base[:,:3]*base[:,3:]*(1-o))/np.maximum(na,1e-6),na],1)
    pre=img.copy(); pre[...,:3]*=pre[...,3:]; pre=pre.reshape(OUT,SS,OUT,SS,4).mean((1,3)); a=pre[...,3:]; rgb=np.clip(pre[...,:3]/np.maximum(a,1e-6),0,1)**(1/2.2)
    Image.fromarray((np.concatenate([rgb,a],2)*255+.5).astype(np.uint8),'RGBA').save(f'{DIR}/{k}.png',optimize=True); return name
un_=lambda v:v/np.linalg.norm(v)
if __name__=='__main__':
    import os,time; os.makedirs(DIR,exist_ok=True); t=time.time(); ks=[int(x) for x in sys.argv[1:]] or range(12)
    with Pool(6) as p: print(p.map(render,ks,1),round(time.time()-t,1),'秒',sum(os.path.getsize(f'{DIR}/{k}.png') for k in range(12) if os.path.exists(f'{DIR}/{k}.png'))//1024,'KB')

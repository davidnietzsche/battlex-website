import * as THREE from 'three';
import {EffectComposer} from 'three/addons/postprocessing/EffectComposer.js';
import {RenderPass} from 'three/addons/postprocessing/RenderPass.js';
import {UnrealBloomPass} from 'three/addons/postprocessing/UnrealBloomPass.js';
import {OutputPass} from 'three/addons/postprocessing/OutputPass.js';
const canvas=document.getElementById('gl'),hero=canvas.parentElement;
const renderer=new THREE.WebGLRenderer({canvas,antialias:true,powerPreference:'high-performance'});
renderer.setClearColor(0x050204,1);
const scene=new THREE.Scene();const cam=new THREE.PerspectiveCamera(32,1,.1,80);cam.position.set(0,0,13);
const TL=new THREE.TextureLoader();const tex=f=>{const t=TL.load('img/'+f);t.colorSpace=THREE.SRGBColorSpace;t.anisotropy=8;return t};
const U={t:{value:0}};
const reduce=matchMedia('(prefers-reduced-motion:reduce)').matches;
const bg=new THREE.Mesh(new THREE.PlaneGeometry(46,30.7),new THREE.MeshBasicMaterial({map:tex('hero-bg.webp'),toneMapped:false}));bg.position.z=-14;scene.add(bg);
const rig=new THREE.Group();scene.add(rig);
// A small alpha map keeps transparent image margins from intercepting the pointer.
function alphaMask(image){
  const c=document.createElement('canvas');
  const ratio=96/Math.max(image.width,image.height);
  c.width=Math.ceil(image.width*ratio);c.height=Math.ceil(image.height*ratio);
  const ctx=c.getContext('2d',{willReadFrequently:true});
  ctx.drawImage(image,0,0,c.width,c.height);
  const pixels=ctx.getImageData(0,0,c.width,c.height).data;
  return ({x,y})=>pixels[(Math.min(c.height-1,Math.floor((1-y)*c.height))*c.width+Math.min(c.width-1,Math.floor(x*c.width)))*4+3]>38;
}
function sizeDevice(mesh,h,image){
  mesh.userData.restScale=new THREE.Vector3(h*image.width/image.height,h,1);
  mesh.scale.copy(mesh.userData.restScale);
}
// photoreal gpt-image-2 objects as depth layers, with a travelling light sweep and float/parallax motion
function layer(f,h,x,y,z,sw){
  const mat=new THREE.ShaderMaterial({transparent:true,depthWrite:false,uniforms:{map:{value:tex(f)},t:U.t,ph:{value:sw||0},amp:{value:.0}},
   vertexShader:'varying vec2 v;void main(){v=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
   fragmentShader:`precision highp float;varying vec2 v;uniform sampler2D map;uniform float t,ph,amp;
    void main(){vec4 c=texture2D(map,v);if(c.a<.01)discard;
     float lum=dot(c.rgb,vec3(.3,.5,.2));
     float d=v.x*.75+(1.-v.y)*.45;float band=smoothstep(.09,.0,abs(fract(d*.9-t*.16-ph)-.5)-.38)*0.;
     float s=fract(t*.14+ph);float w=abs(d*.62-(s*1.9-.35));float sweep=smoothstep(.1,.0,w);
     c.rgb+=vec3(1.,.55,.5)*sweep*(.25+lum*1.6)*.9;
     c.rgb*=1.+amp*.15;gl_FragColor=vec4(c.rgb*c.a,c.a);}`});
  const img=new Image();const m=new THREE.Mesh(new THREE.PlaneGeometry(1,1),mat);
  img.onload=()=>{sizeDevice(m,h,img);m.userData.hit=alphaMask(img)};img.src='img/'+f;
  m.position.set(x,y,z);m.userData={bx:x,by:y,bz:z,depth:z};rig.add(m);return m}
function halo(x,y,z,s,a){const c=document.createElement('canvas');c.width=c.height=256;const g=c.getContext('2d');const r=g.createRadialGradient(128,128,0,128,128,128);r.addColorStop(0,`rgba(255,40,50,${a})`);r.addColorStop(.45,`rgba(215,0,15,${a*.3})`);r.addColorStop(1,'rgba(215,0,15,0)');g.fillStyle=r;g.fillRect(0,0,256,256);
  const m=new THREE.Mesh(new THREE.PlaneGeometry(s,s),new THREE.MeshBasicMaterial({map:new THREE.CanvasTexture(c),transparent:true,blending:THREE.AdditiveBlending,depthWrite:false}));m.position.set(x,y,z);m.userData={bx:x,by:y,bz:z,depth:z};rig.add(m);return m}
function centerStack(h){
  const start={value:0};
  const motion={value:reduce?0:1};
  // Coordinates are bottom to top on a shared plane, with actual gaps between the sprites.
  const left=.015,width=.97,overscan=1.18,low=[.016,.271,.528,.785],high=[.212,.462,.713,.974];
  const masks=[];
  const zoom=new THREE.Vector4(1,1,1,1);
  const uniforms={t:U.t,start,motion,plateX:{value:new THREE.Vector2(left,width)},
    low:{value:new THREE.Vector4(...low)},high:{value:new THREE.Vector4(...high)},zoom:{value:zoom},overscan:{value:overscan}};
  const mat=new THREE.ShaderMaterial({transparent:true,premultipliedAlpha:true,depthWrite:false,uniforms,
    vertexShader:'varying vec2 v;uniform float overscan;void main(){v=(uv-.5)*overscan+.5;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
    fragmentShader:`varying vec2 v;
      uniform sampler2D tier1,tier2,tier3,tier4;
      uniform float t,start,motion;
      uniform vec2 plateX;
      uniform vec4 low,high,zoom;
      vec4 plate(sampler2D image,float bottom,float top,float scale){
        float mid=(top+bottom)*.5;
        float center=plateX.x+plateX.y*.5;
        vec2 uv=vec2((v.x-center)/(plateX.y*scale)+.5,(v.y-mid)/((top-bottom)*scale)+.5);
        if(any(lessThan(uv,vec2(0.)))||any(greaterThan(uv,vec2(1.))))return vec4(0.);
        return texture2D(image,uv);
      }
      float falloff(float x){return exp(-x*x);}
      vec4 gapBeam(float x,float base,float tip,float age,float lowerAlpha,float upperAlpha){
        float dx=v.x-x;
        float y=v.y-base;
        float progress=y/(tip-base);
        // The head travels up from the lower plate, leaving a short-lived trail.
        float head=age/.68;
        float envelope=smoothstep(0.,.09,age)*(1.-smoothstep(.68,.94,age));
        float pulse=falloff((progress-head)/.20);
        float tail=smoothstep(head-.72,head-.20,progress)*(1.-smoothstep(head-.12,head,progress));
        float energy=mix(.25,.10+envelope*(pulse+tail*.48),motion);

        float span=smoothstep(-.004,.005,y)*(1.-smoothstep(tip-.017,tip,v.y));
        float hot=falloff(dx/.005);
        float shaft=falloff(dx/.016);
        float halo=falloff(dx/.045);
        float filaments=falloff((abs(dx)-.024)/.004)*(.78+motion*.22*sin(t*11.-v.y*92.));
        // Only the upper plate occludes this shaft. Its foot sits in front of the lower plate.
        float intensity=energy*span*(1.-upperAlpha);
        float alpha=clamp((hot*.55+shaft*.42+halo*.18+filaments*.15)*intensity,0.,1.);
        vec3 light=(vec3(1.72,.91,.63)*hot+vec3(1.52,.075,.029)*(shaft*.7+halo*.40+filaments*.26))*intensity;

        // A narrow pool of light anchors the beam to the lower plate's circuit hub.
        float contactEnergy=mix(.30,.17+envelope*(.84*pulse+.36*tail),motion);
        float contact=falloff(dx/.036)*falloff(y/.008)*contactEnergy*lowerAlpha;
        float contactCore=falloff(dx/.012)*falloff(y/.0035)*contactEnergy*lowerAlpha;
        light+=vec3(.75,.075,.033)*contact+vec3(1.0,.48,.22)*contactCore;
        return vec4(light,alpha);
      }
      void main(){
        vec4 a=plate(tier1,low.x,high.x,zoom.x),b=plate(tier2,low.y,high.y,zoom.y);
        vec4 c=plate(tier3,low.z,high.z,zoom.z),d=plate(tier4,low.w,high.w,zoom.w);
        vec4 stack=a+b+c+d;
        vec3 srgb=clamp(stack.rgb/max(stack.a,.001),0.,1.);
        vec3 rgb=mix(srgb/12.92,pow((srgb+.055)/1.055,vec3(2.4)),step(vec3(.04045),srgb));

        float phase=mod(t-start,3.4);
        // Launch from the cloud socket, the top of the AI chip and the apps socket.
        vec4 mid=(high+low)*.5;
        vec4 edge=mid+(low-mid)*zoom;
        vec3 socket=mid.xyz+(vec3(.124,.427,.628)-mid.xyz)*zoom.xyz;
        vec4 beam=gapBeam(.5+.002*zoom.x,socket.x,edge.y+.038,phase,a.a,b.a)
                 +gapBeam(.5+.002*zoom.y,socket.y,edge.z+.038,phase-.68,b.a,c.a)
                 +gapBeam(.5-.004*zoom.z,socket.z,edge.w+.038,phase-1.36,c.a,d.a);
        float alpha=stack.a+beam.a*(1.-stack.a);
        if(alpha<.004)discard;
        gl_FragColor=vec4(rgb*stack.a+beam.rgb,alpha);
      }`});
  const mesh=new THREE.Mesh(new THREE.PlaneGeometry(overscan,overscan),mat);
  mesh.visible=false;
  mesh.userData={bx:0,by:0,bz:0,depth:0};
  mesh.userData.hitTier=({x,y})=>masks.findIndex((mask,i)=>{
    if(!mask)return false;
    const scale=zoom.getComponent(i);
    const px=(x-.5)*overscan/(width*scale)+.5;
    const py=((y-.5)*overscan+.5-(low[i]+high[i])*.5)/((high[i]-low[i])*scale)+.5;
    return px>=0&&px<=1&&py>=0&&py<=1&&mask({x:px,y:py});
  });
  let lastHover=-Infinity;
  mesh.userData.animateTiers=(time,hovered,ease)=>{
    if(reduce||!mesh.visible)return;
    if(hovered>=0)lastHover=time;
    const phase=(time-Math.max(start.value,lastHover))%3.4;
    for(let i=0;i<4;i++){
      const age=phase-i*.68;
      const pulse=THREE.MathUtils.smoothstep(age,0,.22)*(1-THREE.MathUtils.smoothstep(age,.28,.66));
      const target=1+(hovered<0?.085*pulse:hovered===i?.15:0);
      zoom.setComponent(i,THREE.MathUtils.lerp(zoom.getComponent(i),target,ease));
    }
  };
  rig.add(mesh);
  let loaded=0;
  for(let i=1;i<=4;i++){
    const texture=TL.load(`img/o-hero-service-${i}.webp`,({image})=>{
      masks[i-1]=alphaMask(image);
      if(++loaded===4){
        sizeDevice(mesh,h,{width:809,height:962});
        start.value=U.t.value;
        mesh.visible=true;
      }
    });
    texture.premultiplyAlpha=true;
    texture.anisotropy=8;
    uniforms['tier'+i]={value:texture};
  }
  return mesh;
}
const hl=halo(0,-.2,-1.2,10,.42);
const tablet=layer('o-card1.webp',3.1,-2.7,1.7,-.8,.3);
const stack=centerStack(7.2);
const phone=layer('o-card2.webp',4.3,2.7,-1.25,1.4,.6);
phone.renderOrder=1; // Keep the phone in front even as it follows the camera's scroll zoom.
const devices=[tablet,stack,phone];
const focusX=[-.45,0,-1.05]; // Pull the phone's right edge back into the frame as it grows.
const ray=new THREE.Raycaster(),cursor=new THREE.Vector2(),hits=[];
// Try the exact pointer position first, then look a little outside each silhouette.
const probes=[[0,0],[-16,0],[16,0],[0,-16],[0,16],[-24,-24],[-24,24],[24,-24],[24,24],[-34,0],[34,0],[0,-34],[0,34]];
let pointer=null;
hero.addEventListener('pointermove',e=>{
  if(e.pointerType==='mouse'||e.pointerType==='pen')pointer=e.target.closest('a,button')?null:{x:e.clientX,y:e.clientY};
},{passive:true});
hero.addEventListener('pointerleave',()=>{pointer=null;});
window.addEventListener('blur',()=>{pointer=null;});
function focusedDevice(){
  if(reduce||!pointer)return null;
  const rect=canvas.getBoundingClientRect();
  if(pointer.x<rect.left||pointer.x>rect.right||pointer.y<rect.top||pointer.y>rect.bottom)return null;
  for(const [dx,dy] of probes){
    cursor.set((pointer.x+dx-rect.left)/rect.width*2-1,1-(pointer.y+dy-rect.top)/rect.height*2);
    ray.setFromCamera(cursor,cam);
    hits.length=0;
    ray.intersectObjects(devices,false,hits);
    let hit;
    for(const candidate of hits){
      const object=candidate.object;
      if(!object.visible||(hit&&object.renderOrder<=hit.object.renderOrder))continue;
      if(object===stack){
        if(dx||dy)continue;
        const tier=object.userData.hitTier(candidate.uv);
        if(tier>=0)hit={object,tier};
      }else if(object.userData.hit?.(candidate.uv))hit={object};
    }
    if(hit)return hit;
  }
  return null;
}
// embers
const N=320,pa=new Float32Array(N*3),sp=new Float32Array(N);for(let i=0;i<N;i++){pa[i*3]=(Math.random()-.5)*14;pa[i*3+1]=(Math.random()-.5)*9;pa[i*3+2]=(Math.random()-.5)*5;sp[i]=.3+Math.random()}
const pg=new THREE.BufferGeometry();pg.setAttribute('position',new THREE.BufferAttribute(pa,3));const pts=new THREE.Points(pg,new THREE.PointsMaterial({color:0xff4a52,size:.045,transparent:true,opacity:.85,depthWrite:false,blending:THREE.AdditiveBlending}));rig.add(pts);
const comp=new EffectComposer(renderer);comp.addPass(new RenderPass(scene,cam));comp.addPass(new UnrealBloomPass(new THREE.Vector2(1,1),.5,.6,.78));comp.addPass(new OutputPass());
let vis=true,ex=0;const t0=performance.now();let lastFrame=t0;
function size(){const w=hero.clientWidth,h=hero.clientHeight,d=Math.min(devicePixelRatio,1.75);renderer.setPixelRatio(d);renderer.setSize(w,h,false);comp.setPixelRatio(d);comp.setSize(w,h);cam.aspect=w/h;
  const wide=w/h>1.15;rig.position.set(wide?2.9:0,wide?-.1:1.3,0);rig.scale.setScalar(wide?.72:.5);cam.updateProjectionMatrix()}
size();addEventListener('resize',size);new IntersectionObserver(([e])=>vis=e.isIntersecting).observe(hero);
function frame(now){requestAnimationFrame(frame);if(!vis)return;const t=(now-t0)/1000;U.t.value=t;const sc=Math.min(scrollY/innerHeight,1);ex+=(sc-ex)*.08;
  const ease=1-Math.exp(-Math.min(.15,(now-lastFrame)/1000)*12);lastFrame=now;
  const intro=Math.min(1,t/1.8),ie=1-Math.pow(1-intro,3);
  const cameraTravel=-ex*2.2;
  rig.children.forEach(m=>{const u=m.userData;if(u.depth===undefined)return;
    const scroll=m===phone?0:ex;
    m.position.x=u.bx*(1+scroll*.9*Math.abs(u.depth+1));m.position.y=u.by+Math.sin(t*.8+u.bx)*.09*(reduce?0:1)+scroll*u.depth*.4-(1-ie)*(u.depth+1.5)*.6;
    // Match the camera's travel in world units to keep the phone's projected size and position steady.
    m.position.z=u.bz+scroll*u.depth*1.2+(m===phone?cameraTravel/rig.scale.z:0);
    if(u.restScale)m.scale.copy(u.restScale);
    if(m.material.uniforms)m.rotation.y=reduce?0:Math.sin(t*.5+u.bx)*.05;
  });
  cam.position.z=13+cameraTravel;
  cam.updateMatrixWorld();rig.updateMatrixWorld();
  // Pick the current plate silhouette, or the resting silhouette of the side devices.
  const target=focusedDevice();
  stack.userData.animateTiers(t,target?.tier??-1,ease);
  devices.forEach((m,i)=>{
    const u=m.userData;if(m===stack||!u.restScale)return;
    u.focus=THREE.MathUtils.lerp(u.focus||0,m===target?.object?1:0,ease);
    m.scale.multiplyScalar(1+u.focus*.15);
    m.position.x+=focusX[i]*u.focus;
    m.position.z+=.68*u.focus;
  });
  hl.scale.setScalar(1+Math.sin(t*1.6)*.05+ex*.4);
  const a=pg.attributes.position;for(let i=0;i<N;i++){let y=a.array[i*3+1]+sp[i]*.012;if(y>4.5)y=-4.5;a.array[i*3+1]=y}a.needsUpdate=true;
  comp.render();window.__ready=true}
requestAnimationFrame(frame);

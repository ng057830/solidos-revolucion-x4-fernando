import * as THREE from 'three';
import { OrbitControls } from 'three/addons/OrbitControls.js';
import { EXACT_VOLUME, partition, sumPieces } from './math.js';

const $ = id => document.getElementById(id);
const fmt = (n, d = 2) => n.toLocaleString('es-CO', { minimumFractionDigits: d, maximumFractionDigits: d });
const state = { method: 'shells', angle: 270, n: 10, index: 4, solid: true, sample: true, pieces: false, isolated: false, playing: false, scanning: false, unrolling: false, unroll: 0 };
const isShell = () => state.method === 'shells';
const current = () => partition(state.method, state.n)[state.index];
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
let renderer, scene, camera, controls, meshRoot, lastTime = 0, scanTime = 0;

function renderMath() {
  if (!window.katex) return;
  document.querySelectorAll('.math-tex').forEach(el => {
    const source = el.dataset.tex || el.textContent;
    el.dataset.tex = source;
    window.katex.render(source, el, { displayMode: el.dataset.display === 'true', throwOnError: false });
  });
}

function setMethod(method) {
  state.method = method;
  const shells = isShell();
  ['shells', 'disks'].forEach(m => {
    $('tab-' + m).classList.toggle('active', method === m);
    $('tab-' + m).setAttribute('aria-selected', String(method === m));
    $('tab-' + m).tabIndex = method === m ? 0 : -1;
    $('solution-' + m).classList.toggle('active-solution', method === m);
  });
  $('explorer').setAttribute('aria-labelledby', 'tab-' + method);
  $('method-title').textContent = shells ? 'Capas cilíndricas · dx' : 'Arandelas / discos · dy';
  $('method-pill').textContent = shells ? 'Franja paralela al eje' : 'Franja perpendicular al eje';
  $('method-pill').className = 'pill ' + (shells ? 'pill-blue' : 'pill-violet');
  $('method-desc').innerHTML = shells
    ? 'Una franja <strong>vertical</strong> gira y forma un tubo. Su radio se mide desde x = 4: <strong>r = 4 − x</strong>; su altura es <strong>h = √x</strong>.'
    : 'Una franja <strong>horizontal</strong> va de x = y² hasta x = 4. Al girar forma un disco con <strong>R = 4 − y²</strong> y <strong>radio interior = 0</strong>.';
  const formula = shells ? String.raw`V=2\pi\int_0^4(4-x)\sqrt{x}\,dx` : String.raw`V=\pi\int_0^2(4-y^2)^2\,dy`;
  $('method-formula').dataset.tex = formula;
  $('position-title').textContent = shells ? 'Posición de la capa' : 'Altura del disco';
  $('sum-label').textContent = shells ? 'Suma de N capas' : 'Suma de N discos';
  $('region-title').textContent = shells ? 'Región 2D · franja vertical' : 'Región 2D · franja horizontal';
  $('strip-label').textContent = shells ? 'Franja dx' : 'Franja dy';
  $('piece-badge').textContent = shells ? 'Tubo vertical' : 'Disco horizontal';
  $('region-caption').textContent = shells
    ? 'Arrastra la franja para elegir una capa. El radio es la distancia horizontal desde la franja hasta x = 4.'
    : 'Arrastra hacia arriba o abajo. La franja horizontal llega hasta x = 4: al girar, llena un disco sin agujero.';
  $('anatomy-title').textContent = shells ? 'Del tubo a la fórmula' : 'Del disco a la fórmula';
  $('anatomy-desc').textContent = shells
    ? 'Corta y despliega la pared de la capa: queda una placa con largo 2πr, altura h y grosor Δx.'
    : 'El área de la cara circular es πR². Al multiplicarla por el espesor Δy obtenemos el volumen de la rebanada.';
  $('unroll').hidden = !shells;
  state.unrolling = false;
  renderMath();
  refresh();
}

// Revolve an (r,y) polygon around the vertical line x=4.
// theta=0 reproduces the original region in the XY plane, to the LEFT of x=4.
function revolve(loop, angle, segments = 80) {
  const count = Math.max(1, Math.ceil(segments * angle / (2 * Math.PI)));
  const vertices = [], indices = [];
  for (let s = 0; s <= count; s++) {
    const a = s * angle / count;
    for (const [r, y] of loop) vertices.push(4 - r * Math.cos(a), y, r * Math.sin(a));
  }
  for (let s = 0; s < count; s++) for (let j = 0; j < loop.length - 1; j++) {
    const a = s * loop.length + j, b = a + loop.length;
    indices.push(a, b, a + 1, b, b + 1, a + 1);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
  g.setIndex(indices); g.computeVertexNormals(); return g;
}

function cap(loop, theta) {
  const shape = new THREE.Shape();
  loop.forEach(([r, y], i) => i ? shape.lineTo(-r, y) : shape.moveTo(-r, y));
  shape.closePath();
  const geom = new THREE.ShapeGeometry(shape);
  geom.rotateY(theta); geom.translate(4, 0, 0); return geom;
}

const solidLoop = [[0, 0], [4, 0], ...Array.from({ length: 121 }, (_, i) => {
  const x = 4 * (i / 120) ** 2; // extra samples near the square-root endpoint
  return [4 - x, Math.sqrt(x)];
}), [0, 0]];

function pieceLoop(p) {
  return isShell()
    ? [[4-p.right,0],[4-p.left,0],[4-p.left,p.height],[4-p.right,p.height],[4-p.right,0]]
    : [[0,p.left],[p.radius,p.left],[p.radius,p.right],[0,p.right],[0,p.left]];
}

function addRevolved(loop, color, opacity, angle) {
  const mat = new THREE.MeshStandardMaterial({ color, side: THREE.DoubleSide, roughness: .36, metalness: .03, transparent: opacity < 1, opacity, depthWrite: opacity >= .95 });
  meshRoot.add(new THREE.Mesh(revolve(loop, angle), mat));
  if (angle < Math.PI * 2 - .001) {
    meshRoot.add(new THREE.Mesh(cap(loop, 0), mat.clone()));
    meshRoot.add(new THREE.Mesh(cap(loop, angle), mat.clone()));
  }
}

function disposeChildren(group) {
  for (const obj of [...group.children]) {
    group.remove(obj);
    obj.traverse(child => { child.geometry?.dispose(); if(child.material) (Array.isArray(child.material) ? child.material : [child.material]).forEach(m => m.dispose()); });
  }
}

function rebuild() {
  if (!renderer) return;
  disposeChildren(meshRoot);
  const theta = state.angle * Math.PI / 180;
  if (!state.isolated) {
    const profile = new THREE.Mesh(cap(solidLoop, 0), new THREE.MeshBasicMaterial({ color: 0x60a5fa, opacity: theta ? .12 : .6, transparent: true, side: THREE.DoubleSide, depthWrite: false }));
    meshRoot.add(profile);
    const outline = solidLoop.map(([r,y]) => new THREE.Vector3(4-r,y,0));
    meshRoot.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(outline),new THREE.LineBasicMaterial({color:0x93c5fd,transparent:true,opacity:.7})));
  }
  if (theta > 0) {
    if (state.solid && !state.isolated) addRevolved(solidLoop, 0x3b82f6, state.sample || state.pieces ? .23 : .85, theta);
    if (state.pieces && !state.isolated) partition(state.method, state.n).forEach((p, i) => {
      if (i === state.index && state.sample) return;
      addRevolved(pieceLoop(p), new THREE.Color().setHSL(.51 + .16*i/state.n,.72,.5), .48, theta);
    });
    if (state.sample) addRevolved(pieceLoop(current()), 0xf59e0b, .98, theta);
  }
  if (state.sample) {
    const p = current();
    meshRoot.add(new THREE.Mesh(cap(pieceLoop(p),0), new THREE.MeshBasicMaterial({ color:0xfbbf24,side:THREE.DoubleSide })));
    const y = isShell() ? p.height*.5 : p.mid;
    const points = [new THREE.Vector3(4,y,.012), new THREE.Vector3(4-p.radius,y,.012)];
    meshRoot.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(points),new THREE.LineBasicMaterial({color:0xfde68a})));
  }
}

function resetCamera() {
  if (!renderer) return;
  camera.position.set(-3, 5.2, 10.4); controls.target.set(3.7,.9,0); controls.update();
}

function init3D() {
  try {
    scene = new THREE.Scene();
    camera = new THREE.PerspectiveCamera(40,1,.1,100);
    renderer = new THREE.WebGLRenderer({antialias:true,alpha:true});
    renderer.setPixelRatio(Math.min(devicePixelRatio,2));
    $('scene').appendChild(renderer.domElement);
    renderer.domElement.setAttribute('aria-label','Sólido que gira alrededor de x igual a cuatro; pieza muestra naranja');
    controls = new OrbitControls(camera,renderer.domElement);
    controls.enableDamping=true; controls.autoRotateSpeed=.7; controls.minDistance=5; controls.maxDistance=30;
    scene.add(new THREE.AmbientLight(0xffffff,1.3));
    for (const [x,y,z,color,intensity] of [[-5,12,10,0xffffff,2],[10,5,-5,0x93c5fd,1.3]]) {
      const l = new THREE.DirectionalLight(color,intensity); l.position.set(x,y,z);scene.add(l);
    }
    const grid = new THREE.GridHelper(12,12,0x475569,0x26364c);grid.position.set(4,-.035,0);scene.add(grid);
    const axis = new THREE.Mesh(new THREE.CylinderGeometry(.028,.028,3.5,16),new THREE.MeshBasicMaterial({color:0x22c55e}));
    axis.position.set(4,1.3,0);scene.add(axis);
    const cone = new THREE.Mesh(new THREE.ConeGeometry(.09,.24,16),new THREE.MeshBasicMaterial({color:0x22c55e}));cone.position.set(4,3.1,0);scene.add(cone);
    // Label attached to the actual displaced rotation axis.
    const c=document.createElement('canvas');c.width=256;c.height=64;
    const ctx=c.getContext('2d');ctx.font='bold 34px sans-serif';ctx.fillStyle='#86efac';ctx.textAlign='center';ctx.fillText('x = 4',128,44);
    const texture=new THREE.CanvasTexture(c), label=new THREE.Sprite(new THREE.SpriteMaterial({map:texture,transparent:true,depthTest:false}));label.position.set(4,3.45,0);label.scale.set(1.5,.375,1);scene.add(label);
    meshRoot = new THREE.Group();scene.add(meshRoot);resetCamera();
  } catch(error) {
    renderer = null;
    $('scene-error').hidden=false;
    $('scene-error').textContent='La vista 3D requiere WebGL. La región 2D, las piezas y las soluciones siguen disponibles.';
    console.error(error);
  }
}

function canvasContext(id) {
  const c=$(id), rect=c.parentElement.getBoundingClientRect(), dpr=Math.min(devicePixelRatio||1,2);
  const w=rect.width,h=rect.height;
  if(c.width!==Math.round(w*dpr)||c.height!==Math.round(h*dpr)){c.width=Math.round(w*dpr);c.height=Math.round(h*dpr);}
  const ctx=c.getContext('2d');ctx.setTransform(dpr,0,0,dpr,0,0);ctx.clearRect(0,0,w,h);return {ctx,w,h};
}

function plotMap(w,h) {
  const left=44,right=25,top=45,bottom=45;
  return {X:x=>left+x/4.65*(w-left-right),Y:y=>h-bottom-y/2.65*(h-top-bottom),left,right,top,bottom};
}

function drawRegion() {
  const {ctx,w,h}=canvasContext('region'),{X,Y,top,bottom}=plotMap(w,h);
  const line=(x1,y1,x2,y2,color,width=1)=>{ctx.strokeStyle=color;ctx.lineWidth=width;ctx.beginPath();ctx.moveTo(x1,y1);ctx.lineTo(x2,y2);ctx.stroke();};
  ctx.font='14px system-ui';ctx.textAlign='center';ctx.fillStyle='#52637a';
  for(let x=0;x<=4;x++){line(X(x),Y(0),X(x),Y(2.5),'#e2e8f0');ctx.fillText(x,X(x),Y(0)+23);}
  ctx.textAlign='right';for(let y=.5;y<=2.5;y+=.5){line(X(0),Y(y),X(4.5),Y(y),'#e2e8f0');ctx.fillText(fmt(y,1),X(0)-8,Y(y)+5);}
  ctx.beginPath();ctx.moveTo(X(0),Y(0));for(let i=0;i<=160;i++){const x=4*(i/160)**2;ctx.lineTo(X(x),Y(Math.sqrt(x)));}ctx.lineTo(X(4),Y(0));ctx.closePath();ctx.fillStyle='rgba(37,99,235,.13)';ctx.fill();
  if(!state.isolated) partition(state.method,state.n).forEach(p=>{
    ctx.fillStyle=state.pieces?'rgba(13,148,136,.18)':'rgba(148,163,184,.08)';ctx.strokeStyle=state.pieces?'#0d948888':'#94a3b866';ctx.lineWidth=1;
    const x=isShell()?p.left:p.mid*p.mid,y=isShell()?p.height:p.right;
    const pw=isShell()?X(p.right)-X(p.left):X(4)-X(x),ph=isShell()?Y(0)-Y(y):Y(p.left)-Y(p.right);
    ctx.fillRect(X(x),Y(y),pw,ph);ctx.strokeRect(X(x),Y(y),pw,ph);
  });
  line(X(0)-8,Y(0),X(4.55),Y(0),'#475569',1.6);line(X(0),Y(0)+6,X(0),Y(2.5),'#475569',1.6);
  line(X(4),Y(0)+8,X(4),top-13,'#16a34a',3);
  ctx.fillStyle='#15803d';ctx.font='bold 15px system-ui';ctx.textAlign='right';ctx.fillText('x = 4 · eje de giro',X(4)+12,top-22);
  ctx.strokeStyle='#2563eb';ctx.lineWidth=3;ctx.beginPath();for(let i=0;i<=160;i++){const x=4*(i/160)**2;i?ctx.lineTo(X(x),Y(Math.sqrt(x))):ctx.moveTo(X(x),Y(Math.sqrt(x)));}ctx.stroke();
  ctx.fillStyle='#1d4ed8';ctx.font='bold 15px system-ui';ctx.textAlign='left';ctx.fillText('y = √x',X(.85),Y(1.38));
  ctx.font='14px system-ui';ctx.fillStyle='#475569';ctx.fillText('x',X(4.52),Y(0)+23);ctx.fillText('y',X(0)-4,top-8);ctx.fillText('(4, 2)',X(4)+7,Y(2)-6);
  if(state.sample){
    const p=current();ctx.fillStyle='rgba(245,158,11,.65)';ctx.strokeStyle='#b45309';ctx.lineWidth=2;
    const x=isShell()?p.left:p.mid*p.mid, y=isShell()?p.height:p.right;
    const pw=isShell()?X(p.right)-X(p.left):X(4)-X(x),ph=isShell()?Y(0)-Y(y):Y(p.left)-Y(p.right);
    ctx.fillRect(X(x),Y(y),pw,ph);ctx.strokeRect(X(x),Y(y),pw,ph);
    const yy=isShell()?p.height*.52:p.mid;
    line(X(4-p.radius),Y(yy),X(4),Y(yy),'#92400e',2.3);
    ctx.fillStyle='#78350f';ctx.font='bold 14px system-ui';ctx.textAlign='center';
    const label=isShell()?`r = 4 − x = ${fmt(p.radius)}`:`R = 4 − y² = ${fmt(p.radius)}`;
    // Put long radius labels below the plot when the radius becomes short.
    if(p.radius>1.5)ctx.fillText(label,(X(4-p.radius)+X(4))/2,Y(yy)-12);
    ctx.textAlign='left';ctx.font='bold 14px system-ui';
    if(isShell()){ctx.fillText(`h = ${fmt(p.height)}`,X(p.mid)+8,Y(p.height)-12);}
    ctx.fillStyle='#92400e';ctx.textAlign='center';
    ctx.fillText(`${isShell()?'Δx':'Δy'} = ${fmt(p.step)} · ${label}`,w/2,h-9);
  }
}

function drawAnatomy() {
  const {ctx,w,h}=canvasContext('anatomy'),p=current();
  ctx.lineWidth=2;ctx.strokeStyle='#b45309';ctx.fillStyle='#fbbf24';
  const text=(s,x,y,color='#78350f',align='center')=>{ctx.fillStyle=color;ctx.font='bold 14px system-ui';ctx.textAlign=align;ctx.fillText(s,x,y);};
  if(isShell()){
    // Continuously flatten a cut cylindrical wall into a rectangular plate.
    const t=state.unroll,r=p.radius,hh=p.height;
    const totalLength=2*Math.PI*r, scale=Math.min((w-60)/(totalLength+1.5),65);
    const endAngle=2*Math.PI*(1-t), yTop=h*.37, wallHeight=42+hh*22;
    const curvature=Math.max(.0001,1-t), effectiveR=r/curvature;
    const samples=100,points=[];
    for(let i=0;i<=samples;i++){
      const a=endAngle*i/samples;
      // Arc length stays 2πr as curvature approaches zero.
      const xx=t>.9999?totalLength*i/samples:effectiveR*Math.sin(a);
      const zz=t>.9999?0:effectiveR*(1-Math.cos(a));
      points.push([xx,zz]);
    }
    const minX=Math.min(...points.map(v=>v[0])),maxX=Math.max(...points.map(v=>v[0]));
    const offset=(w-(maxX-minX)*scale)/2-minX*scale;
    for(let i=0;i<samples;i++){
      const a=points[i],b=points[i+1],ax=offset+a[0]*scale,bx=offset+b[0]*scale,ay=yTop-a[1]*scale*.23,by=yTop-b[1]*scale*.23;
      ctx.fillStyle=`hsl(38 94% ${55+12*i/samples}%)`;ctx.strokeStyle='#b45309';ctx.lineWidth=.5;
      ctx.beginPath();ctx.moveTo(ax,ay);ctx.lineTo(bx,by);ctx.lineTo(bx,by+wallHeight);ctx.lineTo(ax,ay+wallHeight);ctx.closePath();ctx.fill();ctx.stroke();
    }
    text(t>.99?'Placa extendida':t<.01?'Pared cilíndrica cortada':'Desplegando la pared…',w/2,25);
    text(`Largo = 2πr = ${fmt(2*Math.PI*r)}`,w/2,h-51);
    text(`Altura h = ${fmt(hh)} · Grosor Δx = ${fmt(p.step)}`,w/2,h-26);
  }else{
    const cx=w*.27,cy=h*.43,rr=Math.min(h*.25,w*.17)*(p.radius/4);
    ctx.beginPath();ctx.arc(cx,cy,Math.max(1,rr),0,Math.PI*2);ctx.fillStyle='#fbbf24';ctx.fill();ctx.strokeStyle='#b45309';ctx.lineWidth=2;ctx.stroke();
    ctx.beginPath();ctx.moveTo(cx,cy);ctx.lineTo(cx+rr,cy);ctx.stroke();
    text(`R = ${fmt(p.radius)}`,cx,cy+rr+26);text('Radio interior = 0',cx,24,'#15803d');
    const edgeX=w*.7,dy=Math.min(38,12+p.step*45),ww=Math.max(3,rr*2);
    ctx.fillStyle='#fbbf24';ctx.strokeStyle='#b45309';ctx.fillRect(edgeX-ww/2,cy-dy/2,ww,dy);ctx.strokeRect(edgeX-ww/2,cy-dy/2,ww,dy);
    ctx.strokeStyle='#16a34a';ctx.beginPath();ctx.moveTo(edgeX,cy-70);ctx.lineTo(edgeX,cy+70);ctx.stroke();
    text(`Espesor Δy = ${fmt(p.step)}`,edgeX,24);text('Disco de canto',edgeX,cy+rr+26);text('x = 4',edgeX,cy+88,'#15803d');
    text(`Área de la cara = πR² = ${fmt(Math.PI*p.radius**2)} u²`,w/2,h-26);
  }
}

function refresh(rebuildMeshes=true) {
  const p=current(),sum=sumPieces(state.method,state.n),err=100*Math.abs(sum-EXACT_VOLUME)/EXACT_VOLUME;
  $('angle').value=state.angle;$('angle-label').textContent=`${Math.round(state.angle)}°`;
  $('position').max=state.n-1;$('position').value=state.index;
  $('position-label').textContent=`${isShell()?'x₀':'y₀'} = ${fmt(p.mid)}`;
  $('position').setAttribute('aria-valuetext',`${isShell()?'x':'y'} igual a ${fmt(p.mid)}`);
  $('pieces-label').textContent=`N = ${state.n}`;
  $('sum-value').textContent=`${fmt(sum)} u³`;$('sum-error').textContent=`Error: ${fmt(err,3)} %`;
  $('swept-value').textContent=`${fmt(EXACT_VOLUME*state.angle/360)} u³`;$('swept-sub').textContent=`${Math.round(state.angle)}° · ${fmt(state.angle/3.6,0)} % del giro`;
  $('scene-caption').textContent=`x = 4 · ${Math.round(state.angle)}° · ${isShell()?'Capa':'Disco'} ${state.index+1} de ${state.n}`;
  $('sample-caption').textContent=isShell()?`Capa ${state.index+1}: x₀ = ${fmt(p.mid)}, r = ${fmt(p.radius)}, h = ${fmt(p.height)}, Δx = ${fmt(p.step)}.`:`Disco ${state.index+1}: y₀ = ${fmt(p.mid)}, R = ${fmt(p.radius)}, radio interior = 0, Δy = ${fmt(p.step)}.`;
  $('live-piece').innerHTML=isShell()?`<span>ΔV = 2π · ${fmt(p.radius)} · ${fmt(p.height)} · ${fmt(p.step)}</span><strong>≈ ${fmt(p.volume,3)} u³</strong>`:`<span>ΔV = π · ${fmt(p.radius)}² · ${fmt(p.step)}</span><strong>≈ ${fmt(p.volume,3)} u³</strong>`;
  $('compare-n').textContent=state.n;
  for(const method of ['shells','disks']){const v=sumPieces(method,state.n);$('compare-'+method).textContent=`${fmt(v,5)} u³`;$('error-'+method).textContent=`Error: ${fmt(Math.abs(v-EXACT_VOLUME)/EXACT_VOLUME*100,4)} %`;}
  $('play').textContent=state.playing?'Pausar giro':'Animar giro';$('scan').textContent=state.scanning?'Pausar recorrido':'Recorrer las piezas';
  $('isolate').textContent=state.isolated?'Mostrar contexto':'Aislar pieza';$('isolate').setAttribute('aria-pressed',state.isolated);
  $('show-pieces').textContent=state.pieces?'Ocultar N piezas':'Ver N piezas en 3D';$('show-pieces').setAttribute('aria-pressed',state.pieces);
  $('unroll').textContent=state.unroll>=1?'Enrollar tubo':'Cortar y extender tubo';
  drawRegion();drawAnatomy();if(rebuildMeshes)rebuild();
}

function bindEvents() {
  for(const method of ['shells','disks'])$('tab-'+method).addEventListener('click',()=>setMethod(method));
  document.querySelector('.case-tabs').addEventListener('keydown',e=>{if(['ArrowLeft','ArrowRight','Home','End'].includes(e.key)){e.preventDefault();const method=e.key==='Home'?'shells':e.key==='End'?'disks':isShell()?'disks':'shells';setMethod(method);$('tab-'+method).focus();}});
  $('angle').addEventListener('input',e=>{state.playing=false;state.angle=+e.target.value;refresh();});
  $('position').addEventListener('input',e=>{state.scanning=false;state.index=+e.target.value;refresh();});
  $('pieces').addEventListener('input',e=>{const t=(state.index+.5)/state.n;state.n=+e.target.value;state.index=Math.min(state.n-1,Math.floor(t*state.n));refresh();});
  $('play').addEventListener('click',()=>{if(state.angle>=360)state.angle=0;state.playing=!state.playing;refresh();});
  $('cut').addEventListener('click',()=>{state.angle=270;state.playing=false;refresh();});
  $('full').addEventListener('click',()=>{state.angle=360;state.playing=false;refresh();});
  $('scan').addEventListener('click',()=>{state.scanning=!state.scanning;scanTime=0;refresh(false);});
  $('show-pieces').addEventListener('click',()=>{state.pieces=!state.pieces;state.isolated=false;refresh();});
  $('isolate').addEventListener('click',()=>{state.isolated=!state.isolated;if(state.isolated){state.sample=true;$('sample').checked=true;}refresh();});
  for(const id of ['solid','sample'])$(id).addEventListener('change',e=>{state[id]=e.target.checked;refresh();});
  $('autorotate').addEventListener('change',e=>{if(controls)controls.autoRotate=e.target.checked;});
  $('reset').addEventListener('click',resetCamera);
  $('unroll').addEventListener('click',()=>{if(state.unrolling)return;if(reducedMotion){state.unroll=state.unroll>=1?0:1;refresh(false);}else{state.unrollTarget=state.unroll>=1?0:1;state.unrolling=true;}});
  let dragging=false;
  const move=e=>{const rect=$('region').getBoundingClientRect(),{left,right,top,bottom}=plotMap(rect.width,rect.height);
    const value=isShell()?(e.clientX-rect.left-left)/(rect.width-left-right)*4.65:(rect.height-bottom-(e.clientY-rect.top))/(rect.height-top-bottom)*2.65;
    state.index=Math.max(0,Math.min(state.n-1,Math.floor(value/(isShell()?4:2)*state.n)));state.scanning=false;refresh();};
  $('region').addEventListener('pointerdown',e=>{dragging=true;$('region').setPointerCapture(e.pointerId);move(e);});
  $('region').addEventListener('pointermove',e=>{if(dragging)move(e);});
  for(const event of ['pointerup','pointercancel','lostpointercapture'])$('region').addEventListener(event,()=>{dragging=false;});
  new ResizeObserver(()=>{if(renderer){const r=$('scene').getBoundingClientRect();renderer.setSize(r.width,r.height);camera.aspect=r.width/r.height;camera.updateProjectionMatrix();}drawRegion();drawAnatomy();}).observe($('scene'));
  new ResizeObserver(()=>{drawRegion();drawAnatomy();}).observe($('region').parentElement);
}

function animate(time) {
  requestAnimationFrame(animate);
  const dt=Math.min((time-lastTime)/1000,.06);lastTime=time;
  if(document.hidden)return;
  let dirty=false;
  if(state.playing){state.angle=Math.min(360,state.angle+dt*72);if(state.angle>=360)state.playing=false;dirty=true;}
  if(state.scanning){scanTime+=dt;if(scanTime>.35){state.index=(state.index+1)%state.n;scanTime=0;dirty=true;}}
  if(state.unrolling){state.unroll+=Math.sign(state.unrollTarget-state.unroll)*dt*.65;if(Math.abs(state.unroll-state.unrollTarget)<dt*.7){state.unroll=state.unrollTarget;state.unrolling=false;}drawAnatomy();$('unroll').textContent=state.unroll>=1?'Enrollar tubo':'Cortar y extender tubo';}
  if(dirty)refresh();
  if(renderer){controls.update();renderer.render(scene,camera);}
}

init3D();bindEvents();setMethod('shells');requestAnimationFrame(animate);
if(document.readyState!=='complete')window.addEventListener('load',renderMath,{once:true});

import * as T from '../vrgames/vendor/three.module.min.js';
import {criarClube} from './clube.js';
import {criarAtleta} from './atleta.js';
import {andar,caminho,inicio,pontos,quadras,arvores,limites} from './percurso.js';

const $=id=>document.getElementById(id);
const {sin,cos,hypot,atan2,PI}=Math;
const clamp=T.MathUtils.clamp;
const aproximar=(a,b,f)=>a+atan2(sin(b-a),cos(b-a))*f;
const distancia=(a,b)=>hypot(a.x-b.x,a.z-b.z);
const reduzido=matchMedia('(prefers-reduced-motion: reduce)').matches;
function erro(){
  $('interface').hidden=true;
  $('carga').hidden=false;
  $('estado').textContent='O tour precisa de WebGL 2. Tente abrir no Safari ou Chrome com aceleração gráfica ativada.';
  $('tentar').hidden=false;
  $('tentar').onclick=()=>location.reload();
}

function iniciar(){
  const tela=$('mundo'),hud=$('interface'),menu=$('roteiro');
  const cena=new T.Scene(),camera=new T.PerspectiveCamera(54,1,.06,175);
  const render=new T.WebGLRenderer({canvas:tela,antialias:true,alpha:false,powerPreference:'high-performance'});
  render.shadowMap.enabled=true;
  render.shadowMap.type=T.PCFSoftShadowMap;
  render.shadowMap.autoUpdate=false;
  tela.addEventListener('webglcontextlost',erro);
  const ceu=new T.Mesh(new T.SphereGeometry(132,32,20),new T.ShaderMaterial({
    side:T.BackSide,depthWrite:false,
    uniforms:{alto:{value:new T.Color()},baixo:{value:new T.Color()},sol:{value:new T.Color()}},
    vertexShader:'varying vec3 dir; void main(){dir=position; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
    fragmentShader:`uniform vec3 alto,baixo,sol;varying vec3 dir;
      void main(){vec3 d=normalize(dir);float ang=max(0.,dot(d,normalize(vec3(.76,.4,-.75))));
      vec3 c=mix(baixo,alto,pow(clamp(d.y*1.32,0.,1.),.46))+sol*(pow(ang,20.)*.28+smoothstep(.997,.998,ang));
      gl_FragColor=vec4(c,1.);
      #include <colorspace_fragment>
      }`
  }));
  const ambiente=new T.HemisphereLight(0xfffdea,0xf4d4bb,1.85);
  const luz=new T.DirectionalLight(0xffefca,2.22);
  luz.position.set(23,30,-9);
  luz.castShadow=true;
  Object.assign(luz.shadow.camera,{left:-33,right:33,top:32,bottom:-32,near:.5,far:99});
  luz.shadow.camera.updateProjectionMatrix();
  luz.shadow.mapSize.setScalar(Math.min(2048,render.capabilities.maxTextureSize));
  luz.shadow.normalBias=.036;luz.shadow.bias=-.00022;
  cena.add(ceu,ambiente,luz);
  cena.fog=new T.FogExp2(0xffedbc,.012);
  let tarde=false;
  function iluminar(){
    const u=ceu.material.uniforms;
    u.alto.value.set(tarde?0x5458bc:0x0570ea);
    u.baixo.value.set(tarde?0xffb653:0xc0edff);
    u.sol.value.set(tarde?0xffb03c:0xfffbda);
    luz.color.set(tarde?0xffae61:0xfff0ce);
    luz.position.y=tarde?13:29;
    luz.intensity=tarde?3.3:2.46;
    ambiente.color.set(tarde?0xffe5ff:0xf4fbff);
    ambiente.groundColor.set(tarde?0xafa5dc:0xffdfc2);
    ambiente.intensity=tarde?1.12:1.36;
    cena.fog.color.set(tarde?0xffbf97:0xaad7fc);
    render.shadowMap.needsUpdate=true;
    $('luz').setAttribute('aria-pressed',tarde);
  }
  iluminar();
  $('luz').onclick=()=>{tarde=!tarde;iluminar();};
  criarClube(cena);
  const heroi=criarAtleta(),felipe=criarAtleta('felipe'),jogador=heroi.grupo;
  cena.add(jogador,felipe.grupo);
  jogador.position.set(inicio.x,.028,inicio.z);
  jogador.rotation.y=PI;
  felipe.grupo.position.set(pontos[0].x,.023,pontos[0].z);
  // A sombra do cenário é estática. Uma sombra de contato acompanha cada atleta.
  function sombra(grupo){
    grupo.traverse(m=>{if(m.isMesh)m.castShadow=false;});
    const piso=new T.Mesh(new T.CircleGeometry(1,28),new T.MeshBasicMaterial({color:0x19271c,transparent:true,opacity:.29,depthWrite:false}));
    piso.rotation.x=-PI/2;piso.scale.set(.39,.25,1);
    cena.add(piso);
    return piso;
  }
  const pe=sombra(jogador),base=sombra(felipe.grupo);
  base.position.set(pontos[0].x,.043,pontos[0].z);
  const pos=jogador.position;
  const teclas=new Set(),visitados=new Set();
  let tempo=0,rumo=-.082,inclinacao=.175,vel=0,rota=[],alvo=0,conversa=false,anterior=0;
  let focar=false,mao=null,arraste=null,joyX=0,joyY=0,escala=1,automatico=false,parado=0;
  const tVector=new T.Vector3(),ray=new T.Raycaster(),chao=new T.Plane(new T.Vector3(0,1,0),0);
  function tamanho(){
    camera.aspect=innerWidth/innerHeight;
    camera.fov=camera.aspect<1?66:54;
    camera.updateProjectionMatrix();
    render.setPixelRatio(Math.min(devicePixelRatio,1.65,Math.sqrt(2200000/(innerWidth*innerHeight)))*escala);
    render.setSize(innerWidth,innerHeight,false);
  }
  tamanho();
  window.addEventListener('resize',tamanho);
  function orientar(){
    const dist=camera.aspect<1?4.55:3.95;
    const dx=sin(rumo),dz=-cos(rumo);
    let recuo=dist;
    // Evita enfiar a câmera na fachada ou nas árvores ao virar.
    for(let d=.22;d<=dist;d+=.15){
      const x=pos.x-dx*d,z=pos.z-dz*d;
      const painel=quadras.some(q=>Math.abs(x-q.x)<q.largura/2&&Math.abs(Math.abs(z-q.z)-q.comprimento/2+.05)<.12);
      if(painel||(x>-7.12&&x<9.12&&z<-9.88)||arvores.some(([a,b])=>hypot(x-a,z-b)<.45)){
        recuo=Math.max(.17,d-.18);
        break;
      }
    }
    const altura=1.12+recuo*Math.tan(inclinacao)+Math.max(0,dist-recuo)*.34;
    camera.position.set(pos.x-dx*recuo,altura,pos.z-dz*recuo);
    camera.lookAt(pos.x+dx*.42,1.03,pos.z+dz*.42);
    ceu.position.copy(camera.position);
    camera.updateMatrixWorld();
  }
  function esconderDica(){$('dica').style.opacity='0';}
  function atualizar(){
    const completo=alvo<0,p=pontos[alvo];
    $('progresso').textContent='Tour do clube · '+visitados.size+'/3';
    $('missao').textContent=completo?'Tour completo':conversa?p.nome:alvo===0?'Encontre o Felipe':p.nome;
    $('ir').hidden=conversa;
    $('ir').setAttribute('aria-pressed',!!rota.length);
    $('ir').querySelector('span').textContent=rota.length?'Parar':completo?'Explorar':'Ir até lá';
    $('fala').hidden=!conversa;
    hud.classList.toggle('conversa',conversa);
    $('destino').hidden=completo||conversa;
  }
  function apontar(){
    if(alvo<0||conversa)return;
    const p=pontos[alvo],m=$('destino'),d=distancia(p,pos);
    tVector.set(p.x,alvo===0?2.03:1.36,p.z).project(camera);
    const costas=tVector.z>1;
    const dir=atan2(p.x-pos.x,pos.z-p.z)-rumo;
    const lado=costas?(sin(dir)>=0?2:-2):tVector.x;
    m.style.left=clamp((lado+1)*innerWidth*.5,47,innerWidth-47)+'px';
    const y=costas||Math.abs(lado)>1?innerHeight*.51:clamp((1-tVector.y)*innerHeight*.5,132,innerHeight-69);
    m.style.top=(y+(reduzido?0:4*sin(tempo*2.4)))+'px';
    m.classList.toggle('felipe',alvo===0&&Math.abs(lado)<.95);
    const metros=(lado<-.95?'‹ ':'')+Math.ceil(d)+' m'+(lado>.95?' ›':'');
    if($('metros').textContent!==metros)$('metros').textContent=metros;
  }
  const ctx=$('radar').getContext('2d');
  function mapa(){
    ctx.fillStyle='#79a958';ctx.fillRect(0,0,300,300);
    ctx.save();ctx.translate(150,150);ctx.rotate(-rumo);ctx.scale(6,6);ctx.translate(-pos.x,-pos.z);
    ctx.fillStyle='#e4ca96';ctx.fillRect(-.5,-10,2,29);ctx.fillRect(-6,3.5,16,2.2);
    ctx.fillStyle='#283e38';ctx.fillRect(-7,-17,16,7);
    ctx.fillStyle='#d1a972';ctx.fillRect(-7,-11,16,1.5);
    for(const [x,z] of arvores){
      ctx.fillStyle='#357343';ctx.beginPath();ctx.arc(x,z,1.7,0,PI*2);ctx.fill();
    }
    for(const [i,{x,z,largura:w,comprimento:h}] of quadras.entries()){
      ctx.fillStyle=i?'#337cb1':'#d86a36';ctx.fillRect(x-w/2,z-h/2,w,h);
      ctx.lineWidth=.21;ctx.strokeStyle='#fffad8';ctx.strokeRect(x-w*.35,z-h*.37,w*.7,h*.74);
      ctx.beginPath();ctx.moveTo(x-w*.42,z);ctx.lineTo(x+w*.42,z);ctx.stroke();
    }
    pontos.forEach((p,i)=>{
      ctx.save();ctx.translate(p.x,p.z);ctx.rotate(PI/4);
      ctx.fillStyle=i===alvo?'#ffda36':visitados.has(i)?'#98fa62':'#fffbed';
      ctx.strokeStyle='#2b3120';ctx.lineWidth=.4;ctx.fillRect(-1,-1,2,2);ctx.strokeRect(-1,-1,2,2);ctx.restore();
    });
    ctx.restore();ctx.fillStyle='white';ctx.strokeStyle='#10312f';ctx.lineWidth=4;
    ctx.beginPath();ctx.moveTo(150,131);ctx.lineTo(164,164);ctx.lineTo(150,158);ctx.lineTo(136,164);ctx.closePath();ctx.stroke();ctx.fill();
  }
  function parar(){rota=[];automatico=false;parado=0;atualizar();}
  function ir(p,guiar=false){
    limpar();
    esconderDica();
    conversa=false;rota=caminho(pos,p);automatico=guiar;parado=0;atualizar();
  }
  function visitar(){
    if(alvo===-1||conversa)return;
    const p=pontos[alvo];
    if(distancia(pos,p)>(alvo===0?2.35:1.55))return;
    visitados.add(alvo);
    conversa=true;focar=true;
    parar();limpar();esconderDica();
    $('fala').querySelector('small').textContent=p.fala+' · '+visitados.size+' de 3';
    $('fala').querySelector('p').textContent=p.texto;
    $('seguir').textContent=visitados.size===3?'Passear livre':'Continuar';
  }
  function seguir(){
    if(!conversa)return;
    conversa=false;
    alvo=pontos.findIndex((_,i)=>!visitados.has(i));atualizar();
  }
  $('seguir').onclick=seguir;
  function abrir(){
    if(menu.open)return;
    limpar();
    $('paradas').replaceChildren(...pontos.map((p,i)=>{
      const b=document.createElement('button');b.type='button';
      const ordem=document.createElement('b'),d=document.createElement('span');
      ordem.textContent=visitados.has(i)?'✓':'0'+(i+1);
      d.textContent=Math.ceil(distancia(p,pos))+' m ↗';
      b.append(ordem,p.nome,d);
      b.onclick=()=>{menu.close();alvo=i;ir(p,true);};
      return b;
    }));
    menu.showModal();
  }
  $('menu').onclick=$('mapa').onclick=$('objetivo').onclick=abrir;
  $('voltar').onclick=()=>menu.close();
  $('reiniciar').onclick=()=>{
    menu.close();visitados.clear();alvo=0;conversa=false;rumo=-.082;inclinacao=.175;
    pos.set(inicio.x,.028,inicio.z);jogador.rotation.y=PI;vel=0;parar();limpar();
    $('dica').style.opacity='1';
  };
  $('ir').onclick=()=>{if(rota.length)parar();else if(alvo<0)abrir();else ir(pontos[alvo],true);};
  const joy=$('joy');
  function moverJoy(e){
    const r=joy.getBoundingClientRect();
    let x=e.clientX-r.left-r.width/2,y=e.clientY-r.top-r.height/2;
    const maior=Math.max(36,hypot(x,y));joyX=x/maior;joyY=y/maior;
    joy.firstElementChild.style.transform='translate('+joyX*32+'px,'+joyY*32+'px)';
  }
  function soltar(){
    mao=null;joyX=joyY=0;joy.firstElementChild.style.transform='';
  }
  function limpar(){teclas.clear();arraste=null;soltar();}
  joy.onpointerdown=e=>{
    if(mao!==null)return;
    mao=e.pointerId;joy.setPointerCapture(mao);moverJoy(e);parar();esconderDica();
  };
  joy.onpointermove=e=>{if(e.pointerId===mao)moverJoy(e);};
  joy.onpointerup=joy.onpointercancel=joy.onlostpointercapture=e=>{if(e.pointerId===mao)soltar();};
  tela.onpointerdown=e=>{
    if(arraste||menu.open||e.button!==0)return;
    arraste={x:e.clientX,y:e.clientY,id:e.pointerId,moveu:false};
    tela.setPointerCapture(e.pointerId);
  };
  tela.onpointermove=e=>{
    if(arraste?.id!==e.pointerId)return;
    const x=e.clientX-arraste.x,y=e.clientY-arraste.y;
    if(!arraste.moveu&&hypot(x,y)<4)return;
    arraste.moveu=true;focar=false;arraste.x=e.clientX;arraste.y=e.clientY;automatico=false;
    rumo-=x*.006;inclinacao=clamp(inclinacao-y*.004,.075,.8);
    esconderDica();
  };
  tela.onpointerup=e=>{
    if(arraste?.id!==e.pointerId)return;
    if(!arraste.moveu&&!conversa){
      ray.setFromCamera({x:2*e.clientX/innerWidth-1,y:1-2*e.clientY/innerHeight},camera);
      if(ray.ray.intersectPlane(chao,tVector)){
        const {x0,x1,z0,z1}=limites;
        ir({x:clamp(tVector.x,x0,x1),z:clamp(tVector.z,z0,z1)});
      }
    }
    arraste=null;
  };
  tela.onpointercancel=tela.onlostpointercapture=e=>{if(arraste?.id===e.pointerId)arraste=null;};
  addEventListener('keydown',e=>{
    if(e.code==='KeyM'&&!e.repeat){if(menu.open)menu.close();else abrir();return;}
    if(menu.open||e.altKey||e.metaKey||e.ctrlKey)return;
    if(conversa&&(e.code==='Enter'||e.code==='Space')){e.preventDefault();seguir();return;}
    if(!/^(Key[WASDQE]|Arrow(Left|Up|Right|Down)|Shift(Left|Right))$/.test(e.code))return;
    e.preventDefault();teclas.add(e.code);esconderDica();
    if(rota.length)parar();
  });
  addEventListener('keyup',e=>teclas.delete(e.code));
  addEventListener('blur',limpar);
  document.addEventListener('visibilitychange',()=>{anterior=0;limpar();});
  function atualizarJogador(dt){
    if(conversa){
      vel=0;
      if(focar){
        const ang=alvo===0?atan2(pontos[0].x-pos.x,pos.z-pontos[0].z)-.38:atan2(quadras[alvo-1].x-pos.x,pos.z-quadras[alvo-1].z);
        const ganho=reduzido?1:1-Math.exp(-5*dt);
        rumo=aproximar(rumo,ang,ganho);
        jogador.rotation.y=aproximar(jogador.rotation.y,PI-ang-(alvo===0?.38:0),ganho);
        inclinacao+=((alvo===0?.098:.19)-inclinacao)*ganho;
      }
      return;
    }
    const tecla=(a,b)=>Number(teclas.has(a)||teclas.has(b));
    rumo+=(tecla('KeyE')-tecla('KeyQ'))*dt*2.1;
    const x=joyX+tecla('KeyD','ArrowRight')-tecla('KeyA','ArrowLeft');
    const z=joyY+tecla('KeyS','ArrowDown')-tecla('KeyW','ArrowUp');
    let dx=0,dz=0;
    if(hypot(x,z)>.09){
      const v=(mao!==null?4.15:tecla('ShiftLeft','ShiftRight')?5:2.8)/Math.max(1,hypot(x,z));
      dx=(x*cos(rumo)-z*sin(rumo))*v;dz=(x*sin(rumo)+z*cos(rumo))*v;
    }else if(rota.length){
      const passo=rota[0],d=Math.max(.0001,distancia(pos,passo)),v=Math.min(3.55,d/dt);
      dx=(passo.x-pos.x)*v/d;dz=(passo.z-pos.z)*v/d;
      if(automatico&&!reduzido){
        const mira=rota[Math.min(5,rota.length-1)];
        rumo=aproximar(rumo,atan2(mira.x-pos.x,pos.z-mira.z),1-Math.exp(-4*dt));
        inclinacao+=(.24-inclinacao)*dt*3;
      }
    }
    const ax=pos.x,az=pos.z;
    andar(pos,dx*dt,dz*dt);
    const real=hypot(pos.x-ax,pos.z-az)/dt;
    if(real>.01)jogador.rotation.y=aproximar(jogador.rotation.y,atan2(dx,dz),1-Math.exp(-17*dt));
    vel+=(real-vel)*(1-Math.exp(-15*dt));
    if(rota.length){
      parado=real<.001?parado+dt:0;
      if(distancia(pos,rota[0])<.01)rota.shift();
      if(!rota.length||parado>.6)parar();
    }
    visitar();
  }
  let quadros=0,acumulo=0;
  function quadro(ms){
    if(menu.open||document.hidden){anterior=0;return;}
    const dt=anterior?clamp((ms-anterior)/1000,.001,.05):.016;
    anterior=ms;tempo+=dt;
    atualizarJogador(dt);
    heroi.animar(tempo,vel);felipe.animar(tempo,0);
    felipe.grupo.rotation.y=atan2(pos.x-pontos[0].x,pos.z-pontos[0].z);
    pe.position.set(pos.x,.043,pos.z);
    orientar();apontar();mapa();
    render.render(cena,camera);
    if(tempo>1&&escala>.71){
      acumulo+=dt;
      if(++quadros===60){
        if(acumulo>2.05){escala*=.84;tamanho();}
        quadros=0;acumulo=0;
      }
    }
  }
  atualizar();quadro(0);
  $('carga').hidden=true;hud.hidden=false;
  render.setAnimationLoop(quadro);
}
try{iniciar();}catch(e){console.error(e);erro();}

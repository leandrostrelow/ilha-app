import * as T from '../vrgames/vendor/three.module.min.js';
import {criarBar} from './bar.js';
import {mangueira,palmeira,jardim} from './jardim.js';
import {quadras,cercas,arvores} from './percurso.js';

// Junta a geometria estática por tipo de superfície. As texturas mantêm o material original.
function compactar(raiz) {
  const lotes=new Map(), resultado=new T.Group();
  raiz.updateMatrixWorld(true);
  raiz.traverse(o=>{
    if(!o.isMesh || Array.isArray(o.material) || o.material.map || o.material.transparent || o.material.emissive?.getHex()>0){
      if(o.isMesh||o.isLine||o.isPoints){
        const copia=o.clone(false);
        o.matrixWorld.decompose(copia.position,copia.quaternion,copia.scale);
        resultado.add(copia);
      }
      return;
    }
    const tipo=o.material.isMeshBasicMaterial?'luz':'fosco';
    const chave=tipo+o.castShadow+o.material.side;
    if(!lotes.has(chave)) lotes.set(chave,{tipo,lista:[],quantidade:0,side:o.material.side,sombra:o.castShadow});
    const lote=lotes.get(chave);
    lote.quantidade+=o.geometry.index?.count??o.geometry.attributes.position.count;
    lote.lista.push(o);
  });
  for(const {lista,tipo,quantidade,side,sombra} of lotes.values()){
    const g=new T.BufferGeometry();
    const vertices=new Float32Array(quantidade*3),normais=new Float32Array(quantidade*3),cores=new Float32Array(quantidade*3);
    const v=new T.Vector3(),cor=new T.Color(),tinta=new T.Color(),nm=new T.Matrix3();
    let n=0;
    for(const obj of lista) {
      const {index,attributes:a}=obj.geometry;
      nm.getNormalMatrix(obj.matrixWorld);
      const tam=index?.count??a.position.count;
      for(let i=0;i<tam;i++){
        const j=index?index.getX(i):i;
        v.fromBufferAttribute(a.position,j).applyMatrix4(obj.matrixWorld).toArray(vertices,n);
        if(a.normal) v.fromBufferAttribute(a.normal,j).applyNormalMatrix(nm).toArray(normais,n);
        cor.copy(obj.material.color);
        if(a.color) cor.multiply(tinta.fromBufferAttribute(a.color,j));
        cor.toArray(cores,n);
        n+=3;
      }
    }
    g.setAttribute('position',new T.BufferAttribute(vertices,3));
    g.setAttribute('normal',new T.BufferAttribute(normais,3));
    g.setAttribute('color',new T.BufferAttribute(cores,3));
    const mat=tipo==='luz'?T.MeshBasicMaterial:T.MeshLambertMaterial;
    const malha=new T.Mesh(g,new mat({vertexColors:true,side}));
    malha.castShadow=sombra;
    malha.receiveShadow=true;
    resultado.add(malha);
  }
  return resultado;
}

function textura(desenhar,tam=512) {
  const tela=document.createElement('canvas');
  tela.width=tela.height=tam;
  desenhar(tela.getContext('2d'),tam);
  const tex=new T.CanvasTexture(tela);
  tex.wrapS=tex.wrapT=T.RepeatWrapping;
  tex.colorSpace=T.SRGBColorSpace;
  tex.anisotropy=4;
  return tex;
}
export function criarClube(cena) {
  const mundo=new T.Group(),caixa=new T.BoxGeometry(),pedra=new T.DodecahedronGeometry(1);
  const materiais=new Map();
  let estado=451;
  const aleatorio=()=>((estado=Math.imul(estado,1664525)+1013904223>>>0)/4294967296);
  function por(o,x,y,z){
    o.position.set(x,y,z);mundo.add(o);return o;
  }
  function peca(geo,cor,x,y,z,l,a,p,sombra=true) {
    if(typeof cor==='number'&&!materiais.has(cor)) materiais.set(cor,new T.MeshLambertMaterial({color:cor}));
    const obj=por(new T.Mesh(geo,materiais.get(cor)??cor),x,y,z);
    obj.scale.set(l,a,p);
    obj.castShadow=sombra;obj.receiveShadow=true;
    return obj;
  }
  const bloco=(...args)=>peca(caixa,...args);
  const tufo=(...args)=>peca(pedra,...args);
  function piso(x,z,w,h,fundo,rugosidade,y){
    const mapa=textura((ctx,s)=>{
      ctx.fillStyle=fundo;ctx.fillRect(0,0,s,s);
      for(let i=0;i<16000;i++){
        ctx.fillStyle=aleatorio()<.48?'#4c251227':'#fff5ac2a';
        ctx.fillRect(aleatorio()*s,aleatorio()*s,1+aleatorio()*rugosidade,aleatorio()*3);
      }
    });
    mapa.repeat.set(w/5,h/5);
    peca(new T.PlaneGeometry(w,h),new T.MeshLambertMaterial({map:mapa}),x,y,z,1,1,1,false).rotation.x=-Math.PI/2;
  }
  piso(0,0,140,140,'#72b943',6,-.025);
  const malha=textura((ctx,s)=>{
    ctx.lineWidth=1.7;ctx.strokeStyle='#213833';ctx.beginPath();
    for(const i of [-.5,.5,1.5]){
      ctx.moveTo(i*s,0);ctx.lineTo((i+1)*s,s);
      ctx.moveTo(i*s,0);ctx.lineTo((i-1)*s,s);
    }
    ctx.stroke();
  },64);
  const telaRede=textura((ctx,s)=>{
    ctx.fillStyle='#152c2b';ctx.fillRect(0,0,4,s);ctx.fillRect(0,0,s,4);
  },64);
  const metal=0x244139,branco=0xfff9da;
  function tela(x,z,width,height,rot,rede){
    const mapa=(rede?telaRede:malha).clone();
    mapa.repeat.set(width*(rede?17:6),height*(rede?17:6));
    const mat=new T.MeshBasicMaterial({map:mapa,side:T.DoubleSide,transparent:true,opacity:rede?.88:.48,depthWrite:false});
    const o=peca(new T.PlaneGeometry(width,height),mat,x,height/2,z,1,1,1,false);
    o.rotation.y=rot;
    const dx=Math.abs(Math.cos(rot)),dz=Math.abs(Math.sin(rot));
    bloco(rede?branco:metal,x,height,z,width*dx+.04,rede?.052:.038,width*dz+.04,false);
    const num=rede?1:Math.ceil(width/3.5);
    for(let j=0;j<=num;j++){
      const b=width*(j/num-.5);
      bloco(metal,x+b*dx,height/2,z+b*dz,.075,height+.08,.075);
    }
  }
  for(const [x,z,a,b] of cercas){
    const transversal=z===b;
    tela((x+a)/2,(z+b)/2,Math.hypot(a-x,b-z),transversal?2.85:1.42,transversal?0:Math.PI/2,false);
  }
  for(const [i,q] of quadras.entries()){
    const {x,z,largura,comprimento,rede}=q;
    piso(x,z,largura,comprimento,i?'#22968d':'#e07744',i?1:4,.004);
    const w=i?6.1:10.97,h=i?13.41:23.77,saque=i?2.13:6.4;
    if(i) piso(x,z,w,h,'#348ad0',1,.012);
    const linha=(a,b,c,d)=>bloco(branco,x+a,.024,z+b,c,.012,d,false);
    for(const lado of [-1,1]){
      linha(0,lado*h/2,w,.064);
      linha(lado*w/2,0,.055,h);
      if(!i)linha(lado*4.115,0,.055,h);
      linha(0,lado*saque,i?w:8.23,.055);
      if(i) linha(0,lado*(h/2+saque)/2,.05,h/2-saque);
      else linha(0,lado*(h/2-.1),.05,.2);
    }
    if(!i)linha(0,0,.05,saque*2);
    tela(x,z,rede,i?.87:.96,0,true);
    for(const lado of [-1,1]){
      const fim=z+lado*(comprimento/2-.05);
      bloco(0x165643,x,1.05,fim,largura-.2,2.1,.05,false);
      const marca=textura((ctx,s)=>{
        ctx.fillStyle='#fffad9';ctx.font='italic 900 82px Arial';ctx.textAlign='center';
        ctx.fillText(i?'PICKLEBALL':'ILHA TÊNIS',s/2,280);
      });
      peca(new T.PlaneGeometry(4.3,4.3),new T.MeshBasicMaterial({map:marca,transparent:true,depthWrite:false}),x,1.04,fim-lado*.04,1,1,1,false).rotation.y=lado>0?Math.PI:0;
      for(const dir of [-1,1]){
        const px=x+dir*(largura/2+.08),pz=z+lado*comprimento*.32;
        bloco(metal,px,3.8,pz,.12,7.65,.12);
        bloco(metal,px,7.5,pz,.21,.49,1.84);
        for(let k=-1;k<2;k++)bloco(new T.MeshBasicMaterial({color:0xfff3c2}),px-dir*.11,7.5,pz+k*.6,.08,.4,.51);
      }
    }
  }
  for(const [a,b] of [[-9,1],[7,16]]){
    for(let j=0;j<3;j++)bloco(0xe0cbaa,-5.6+j*.58,.125*(j+1),(a+b)/2,.6,.25*(j+1),b-a);
  }
  for(let i=0;i<28;i++){
    const z=18-i*1.02;
    const x=0.33+.56*Math.sin(z*.31);
    const piso=bloco(i%3===0?0xdbbf96:0xe9d1a7,x,.001,z,2.12+aleatorio()*.19,.049,.885,false);
    piso.rotation.y=(aleatorio()-.5)*.09;
  }
  for(let i=-5;i<=8;i++){
    if(i<0||i>=3)passoLateral(i);
  }
  function passoLateral(i){
    bloco(0xe9caa5,i,-.002,i<0?4:5,.88,.047,1.51,false);
  }
  por(criarBar(),1,0,-10);
  for(const [j,[x,z]] of arvores.entries())por(j%3===0?mangueira(23+j):palmeira(17+j),x,0,z);
  for(let i=0;i<16;i++){
    const x=i<8?-26:24,z=-14+i%8*5.3;
    const arvore=i%4===1?mangueira(76+i):palmeira(53+i);
    por(arvore,x,0,z).scale.setScalar(.65+aleatorio()*.72);
  }
  for(let i=0;i<9;i++)por(palmeira(i+97),-21+i*5.5,0,-19-aleatorio()*5).scale.setScalar(.74+aleatorio()*.54);
  for(let i=0;i<32;i++){
    const x=i<16?-26:24,z=-16+i%16*2.7;
    tufo(0x3a863b,x,.22,z,2.6,.72+aleatorio(),2.1);
    tufo(0x438939,z-7,.4,24,3,1+aleatorio(),2.2);
    tufo(0x337939,z-7,.4,-18,3,1.45+aleatorio(),2.2);
  }
  const parterres=[[-4,-8,5],[5.4,3.5,4],[7.6,-8.8,4],[-3.4,14,4],[7.7,13,3],[8,0,3],[-4.6,17.1,4],[-5,-10.8,4]];
  for(const [x,z,n] of parterres){
    for(let j=0;j<n;j++)por(jardim(j+5),x+(j-n/2)*.84,0,z+.45*aleatorio()).rotation.y=j*2;
  }
  const brin=new T.ConeGeometry(.025,.17,3);
  for(let i=0;i<500;i++){
    const x=aleatorio()*15-6,z=aleatorio()*29-8;
    if(Math.abs(x-.33-.56*Math.sin(z*.31))<1.3||Math.abs(z-4.5)<1.6)continue;
    for(let j=0;j<4;j++){
      const o=peca(brin,j%2?0x91c038:0x579736,x+j*.047,.025,z+aleatorio()*.12,1,.46+aleatorio()*.76,1,false);
      o.rotation.z=(aleatorio()-.5)*1.27;
    }
  }
  // Montanhas em camadas e nuvens em volta de todo o clube.
  for(let i=0;i<64;i++){
    const a=Math.PI*2*i/64,dist=55+aleatorio()*32;
    const x=Math.sin(a)*dist,z=Math.cos(a)*dist;
    tufo(i%2?0x3f856a:0x5e8a6b,x,-7,z,21,12+aleatorio()*13,20,false).rotation.z=aleatorio()*.56;
    for(let j=0;j<3;j++)tufo(j%2?0x347955:0x418344,x*.68+aleatorio()*6,-1,z*.68+aleatorio()*6,5,3+aleatorio()*6,5,false).rotation.z=aleatorio()*.94;
  }
  for(let i=0;i<115;i++){
    const a=i*2.4,x=30*Math.sin(a),z=29*Math.cos(a),y=1+aleatorio()*4;
    const largura=1.65+aleatorio()*2.4;
    for(let k=0;k<6;k++)tufo([0x1b5f37,0x31823f,0x3d9641,0x6fa332][k%4],x+aleatorio()*3,y+k*.41,z+aleatorio()*3,largura,.88+aleatorio(),largura,false).rotation.y=k;
  }
  const brancoNuvem=new T.MeshBasicMaterial({color:0xfffbeb,fog:false});
  for(let i=0;i<15;i++){
    const a=i*2.4;
    for(let j=0;j<6;j++){
      tufo(brancoNuvem,Math.sin(a)*85+j*3,14+i%5*4,Math.cos(a)*85,9,1+aleatorio()*4.5,8,false);
    }
  }
  cena.add(compactar(mundo));
}

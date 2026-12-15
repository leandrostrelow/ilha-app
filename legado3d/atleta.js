import * as T from '../vrgames/vendor/three.module.min.js';

const { sin, cos, PI } = Math;
const volta = 2 * PI;
const branco = 0xfffbee, preto = 0x162032, ouro = 0xffdb57;
const v = (x,y,z) => new T.Vector3(x,y,z);

function junta(pai,x=0,y=0,z=0) {
  const grupo = new T.Group();
  grupo.position.set(x,y,z);
  pai.add(grupo);
  return grupo;
}

// Cada osso recebe uma única malha colorida, inclusive os detalhes da roupa.
// Unidades locais em milímetros. O grupo externo usa metros.
function malha(pai,material,desenhar) {
  const pontos = [], cores = [], indices = [];
  function ponto(cor,x,y,z) {
    pontos.push(x,y,z);
    cores.push(cor.r,cor.g,cor.b);
  }
  function unir(inicio,linhas,n) {
    for(let i=0;i<linhas-1;i++) {
      for(let j=0;j<n;j++) {
        const a=inicio+i*n+j, b=inicio+i*n+(j+1)%n;
        indices.push(a,a+n,b,b,a+n,b+n);
      }
    }
  }
  // Perfis horizontais [altura, raio lateral, raio frontal, avanço, desvio].
  function perfil(tinta,aneis,n=12) {
    const inicio=pontos.length/3, cor=new T.Color(tinta);
    for(const [y,rx,rz=rx,z=0,x=0] of aneis) {
      for(let i=0;i<n;i++) ponto(cor,x+rx*cos(i*volta/n),y,z+rz*sin(i*volta/n));
    }
    unir(inicio,aneis.length,n);
    const fim=inicio+(aneis.length-1)*n;
    for(let i=1;i<n-1;i++) indices.push(inicio,inicio+i,inicio+i+1,fim,fim+i+1,fim+i);
  }
  function bola(tinta,x,y,z,rx,ry=rx,rz=rx,n=10) {
    const aneis=[];
    for(let i=-3;i<=3;i++) {
      const a=i*PI/6;
      aneis.push([y+sin(a)*ry,rx*cos(a),rz*cos(a),z,x]);
    }
    perfil(tinta,aneis,n);
  }
  // Curvas 3D afiladas: [x,y,z,raio]. Mantém o referencial entre seções.
  function curva(tinta,lista,n=7) {
    const inicio=pontos.length/3, cor=new T.Color(tinta);
    const pts=lista.map(([x,y,z])=>v(x,y,z));
    let lado;
    pts.forEach((p,i)=>{
      const tangente=pts[Math.min(i+1,pts.length-1)].clone().sub(pts[Math.max(0,i-1)]).normalize();
      lado ??= Math.abs(tangente.y)>.94 ? v(1,0,0) : v(0,1,0);
      const eixo=lado.clone().cross(tangente).normalize();
      lado=tangente.clone().cross(eixo).normalize();
      const raio=lista[i][3];
      for(let j=0;j<n;j++) {
        const a=volta*j/n;
        const o=p.clone().addScaledVector(lado,raio*cos(a)).addScaledVector(eixo,raio*sin(a));
        ponto(cor,o.x,o.y,o.z);
      }
    });
    unir(inicio,pts.length,n);
  }
  desenhar({perfil,bola,curva});
  const geo=new T.BufferGeometry();
  geo.setAttribute('position',new T.Float32BufferAttribute(pontos,3));
  geo.setAttribute('color',new T.Float32BufferAttribute(cores,3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  const obj=new T.Mesh(geo,material);
  obj.castShadow=true;
  pai.add(obj);
}

function cabelo({bola,curva},felipe) {
  const castanho=felipe?0x241b20:0x532417;
  bola(castanho,0,57,-26,167,151,159,16);
  if(felipe) {
    for(let i=0;i<14;i++) {
      const a=i*volta/14;
      bola(i%3?castanho:0x37252a,127*cos(a),101+12*cos(3*a),-13+121*sin(a),51,64,48);
    }
    return;
  }
  // Mechas dispostas em três coroas, com pontas curvas e reflexos acobreados.
  const tons=[0x813113,0x642712,0x993f18,0x753015,0xa3481c];
  for(let i=0;i<13;i++) {
    const a=i*volta/13, frente=Math.max(0,sin(a));
    const fio=(giro,r,h,l)=>[r*cos(a+giro),h,-13+r*sin(a+giro),l];
    curva(tons[(i+3)%5],[
      fio(.36,103,77,30),fio(.18,135,49,44),
      fio(.03,150,-13+frente*74,31),fio(-.09,151+22*cos(3*a),-88+frente*129+19*cos(5*a),1)
    ]);
    curva(tons[i%5],[
      fio(-.22,57,162,30),fio(-.12,113,136,52),
      fio(.1,163,100+18*sin(4*a),37),fio(.26,214+12*sin(5*a),89+45*cos(3*a),1)
    ]);
  }
  for(let i=0;i<8;i++) {
    const a=i*volta/8;
    curva(tons[(i+2)%5],[[0,147,-15,43],[46*cos(a),181,50*sin(a),46],
      [95*cos(a),186+9*sin(i),89*sin(a),28],[163*cos(a+.16),211+28*cos(3*a),150*sin(a),1]]);
  }
  for(const s of [-1,1]) {
    curva(0x853311,[[s*117,135,79,26],[s*126,89,119,31],[s*128,9,102,1]]);
  }
  curva(0x9e421b,[[64,156,90,31],[23,111,146,44],[-57,38,153,1]],9);
  curva(0x7c3015,[[77,130,109,31],[69,90,143,30],[49,58,155,1]]);
}

function rosto(pecas,felipe,pele) {
  const {perfil,bola,curva}=pecas, escuro=0x301823;
  perfil(pele,[[-134,30,56,34],[-114,82,90,23],[-71,119,122,14],
    [-15,139,138,9],[56,143,141,6],[121,118,107],[164,44,51]],20);
  for(const s of [-1,1]) {
    bola(pele,s*138,-26,-3,27,43,25);
    bola(0xcb6940,s*148,-27,12,13,26,9);
    if(felipe) {
      curva(escuro,[[s*130,24,52,17],[s*110,-73,53,29],[s*64,-118,83,37],[-s*12,-132,77,41]]);
      curva(escuro,[[s*24,0,148,5],[s*55,16,141,7],[s*88,0,124,4]]);
      curva(escuro,[[-s*5,-53,145,12],[s*37,-58,138,11],[s*71,-77,121,5]]);
    } else {
      bola(branco,s*56,1,133,38,34,14);
      bola(escuro,s*53,4,145,23,32,9);
      bola(0xa14818,s*53,-5,150,18,20,5);
      bola(0x230f1d,s*52,7,154,13,21,5);
      bola(branco,s*52-7,17,159,7);
      curva(escuro,[[s*20,16,151,3],[s*44,32,147,7],[s*75,33,133,7],[s*100,16,118,1]]);
    }
    curva(escuro,[[s*20,46,146,5],[s*66,60,132,10],[s*101,54,109,2]]);
  }
  bola(pele,0,-29,140,12,11,15);
  curva(0x7a342c,[[-51,-67,131,2],[-27,-78,135,felipe?14:5],[0,-81,136,felipe?18:5],[31,-76,134,felipe?14:5],[51,-63,133,2]]);
  if(felipe) curva(branco,[[-40,-69,144,3],[0,-75,150,10],[40,-69,144,3]]);
  cabelo(pecas,felipe);
}

function palmeira(curva,x,y,z,tam) {
  const ponto=(a,b,r)=>[x+a*tam,y+b*tam,z,r*tam];
  curva(ouro,[ponto(2,-39,5),ponto(4,-20,5),ponto(0,0,3)]);
  for(const s of [-1,1]) {
    for(const [a,b,h] of [[45,-9,13],[32,18,22],[26,-27,-4]]) {
      curva(ouro,[ponto(0,0,3),ponto(s*a*.42,h,7),ponto(s*a*.8,(h+b)/2,5),ponto(s*a,b,.7)]);
    }
  }
}

function raquete({curva,perfil}) {
  const lima=0xd2ef24;
  perfil(preto,[[-162,8],[-118,15],[57,16],[58,20],[77,20]]);
  perfil(0x48444a,[[40,17],[47,17]]);
  for(const s of [-1,1]) {
    curva(preto,[[0,-124,0,12],[s*9,-171,0,11],[s*82,-305,0,10]]);
  }
  for(let i=0;i<3;i++) {
    const angulo=(i-1)*2*PI/3;
    const arco=[];
    for(let j=0;j<=15;j++) {
      const a=angulo+j*PI/22.5;
      arco.push([134*cos(a),-436+170*sin(a),0,10]);
    }
    curva(i===2?preto:lima,arco,6);
  }
  for(let i=-9;i<=9;i++) {
    const d=i*17,r=131*Math.sqrt(1-(d/170)**2);
    curva(branco,[[-r,-436+d,0,1.2],[r,-436+d,0,1.2]],3);
  }
  for(let i=-7;i<=7;i++) {
    const d=i*17,r=168*Math.sqrt(1-(d/134)**2);
    curva(branco,[[d,-436-r,0,1.2],[d,-436+r,0,1.2]],3);
  }
}

function tenis({perfil,curva,bola},s,verde) {
  perfil(preto,[[-100,55,114,51],[-87,65,133,55],[-77,65,134,54]]);
  perfil(branco,[[-85,66,133,54],[-59,66,134,55],[-48,64,123,52]]);
  perfil(verde,[[-59,65,126,50],[-39,64,118,42],[5,52,68,-4],[15,48,60,-7]]);
  for(let i=0;i<3;i++) {
    const y=2-i*11,z=54+i*27;
    curva(branco,[[-37,y,z-8,5],[0,y+1,z+10,4],[37,y,z-8,5]],5);
  }
  curva(branco,[[s*55,-9,2,6],[s*63,-43,48,11],[s*49,-49,120,2]]);
  bola(branco,0,0,0,48,46,48);
}

export function criarAtleta(tipo='heroi') {
  const felipe=tipo==='felipe';
  const verde=felipe?0x8e1d32:0x087345, sombra=felipe?0x5b1424:0x034b38;
  const pele=felipe?0xd88b5a:0xf6a56a, shorts=felipe?0xffe4b6:branco;
  const material=new T.MeshLambertMaterial({vertexColors:true});
  const grupo=new T.Group();
  const corpo=junta(grupo);
  corpo.scale.setScalar(.001);
  const peito=junta(corpo), cabeca=junta(peito,0,681,0);
  const desenhar=(pai,fn)=>malha(pai,material,fn);
  desenhar(cabeca,pecas=>rosto(pecas,felipe,pele));
  desenhar(peito,({perfil,curva,bola})=>{
    perfil(pele,[[402,73,76],[550,63,65],[595,81,83]]);
    perfil(verde,[[-14,208,164],[22,202,156],[68,170,125],[92,163,120,5],
      [165,159,119],[280,190,129],[376,220,138],[412,222,126],[455,134,99],[470,90,93]],16);
    perfil(sombra,[[-16,211,167],[4,210,166]],16);
    perfil(verde,[[439,122,108],[478,96,92],[494,94,92]]);
    perfil(branco,[[451,119,109],[465,110,105]]);
    for(const s of [-1,1]) {
      curva(branco,[[s*95,471,48,8],[s*82,451,90,13],[s*31,396,127,2]]);
    }
    curva(sombra,[[0,449,110,15],[0,403,123,12],[0,353,136,8]]);
    for(const y of [367,393]) bola(branco,0,y,143,4);
    palmeira(curva,0,365,-139,1.3);
    palmeira(curva,94,341,124,.7);
  });
  desenhar(corpo,({bola})=>bola(shorts,0,-26,0,173,79,111));

  const lados=[-1,1].map(s=>{
    const quadril=junta(corpo,s*91), joelho=junta(quadril,0,-410), pe=junta(joelho,0,-410);
    const ombro=junta(peito,215*s,382), cotovelo=junta(ombro,0,-279), mao=junta(cotovelo,0,-275);
    desenhar(quadril,({perfil,curva})=>{
      perfil(pele,[[-411,54,56],[-358,57,62],[-326,67,70],[-210,81,85],[-74,89,101]]);
      perfil(shorts,[[-238,97,116],[-186,99,118],[-100,102,119],[-41,91,106],[5,77,93]]);
      curva(verde,[[s*89,7,0,8],[s*102,-95,0,7],[s*94,-235,0,7]]);
      curva(verde,[[s*86,7,18,4],[s*103,-90,18,3],[s*96,-235,18,3]]);
    });
    desenhar(joelho,({perfil,bola})=>{
      bola(pele,0,0,0,58,76,64);
      perfil(branco,[[-415,45,49],[-348,47,48,-3],[-305,54,54,-5],[-256,57,57,-7]]);
      for(const y of [-288,-273]) perfil(verde,[[y,58,58,-7],[y+8,58,58,-7]]);
      perfil(pele,[[-365,36,39,-3],[-272,44,43,-6],[-242,49,47,-7],[-148,59,63,-14],[-82,55,55,-12],[-38,51,50,-3],[3,49,52]]);
    });
    desenhar(pe,p=>tenis(p,s,verde));
    desenhar(ombro,({perfil,bola})=>{
      perfil(pele,[[-280,43,42],[-214,52,56],[-142,63,61],[-55,64,68]]);
      bola(verde,0,-6,0,81,64,82);
      perfil(verde,[[-139,77,81],[-14,80,84],[30,68,71]]);
      perfil(branco,[[-128,79,83],[-111,79,83]]);
      perfil(sombra,[[-140,79,83],[-132,79,83]]);
    });
    desenhar(cotovelo,({perfil,bola})=>{
      bola(pele,0,0,0,48,62,50);
      perfil(pele,[[-252,37,36],[-167,41,40],[-72,53,54],[-33,45,47],[1,43,45]]);
      perfil(preto,[[-221,43,45],[-166,47,47]]);
    });
    desenhar(mao,({perfil,bola,curva})=>{
      bola(pele,0,8,0,39,62,48);
      for(let i=0;i<4;i++) bola(pele,-s*17,-18,24-i*17,32,25-i*2,13,6);
      bola(pele,-s*31,12,28,21,31,23);
      if(felipe&&s===1) {
        perfil(0xff9f0d,[[-77,33,33,18,-36],[85,46,46,18,-36]]);
        perfil(branco,[[84,47,47,18,-36],[93,47,47,18,-36]]);
        curva(0x99ef63,[[-49,86,3,4],[-68,146,-8,4],[-100,160,-8,4]]);
        bola(0xffc414,-74,93,18,27,28,9);
      }
      if(!felipe&&s===-1) raquete({perfil,curva});
    });
    return {s,quadril,joelho,pe,ombro,cotovelo,mao};
  });

  let ciclo=0, ultimo, intensidade=0;
  function animar(t,velocidade=0) {
    const dt=T.MathUtils.clamp(t-(ultimo??t),0,.1);
    ultimo=t;
    const correr=T.MathUtils.smoothstep(velocidade,2.2,4.8);
    intensidade=T.MathUtils.damp(intensidade,Math.min(1,velocidade/.85),17,dt);
    const passo=.77+velocidade*.21;
    ciclo=(ciclo+dt*passo*intensidade)%1;
    const respiracao=sin(t*2.45);
    const balanco=sin(ciclo*volta)*intensidade;
    const altura=906+intensidade*(-44-56*correr+(15+36*correr)*cos(volta*(2*ciclo+.1)));
    corpo.position.set(.027*balanco,altura*.001,0);
    peito.rotation.set(.022+intensidade*(.058+.16*correr)+respiracao*.01,-.125*balanco,.026*balanco);
    peito.scale.y=1+.008*respiracao;
    cabeca.rotation.set(-peito.rotation.x*.82+.023*sin(t*2),.073*sin(t*1.29)+.09*balanco,.024*cos(t*.89));
    for(const {s,quadril,joelho,pe,ombro,cotovelo,mao} of lados) {
      const fase=(ciclo+(s>0?.5:0))%1;
      const apoio=.55-.23*correr;
      const ar=Math.max(0,(fase-apoio)/(1-apoio));
      const meioPasso=Math.min(445,velocidade*500*apoio/passo);
      const z=meioPasso*(ar>0?-cos(PI*ar):1-2*fase/apoio);
      const levantar=sin(PI*ar)*intensidade;
      const y=altura-100-(120+190*correr)*(1+.32*cos(PI*ar))*levantar;
      // Cinemática inversa: o pé vai para trás à velocidade do chão durante o apoio.
      const dobra=Math.acos(Math.min(1,Math.hypot(y,z)/820));
      quadril.rotation.x=-Math.atan2(z,y)-dobra;
      joelho.rotation.x=dobra*2;
      pe.rotation.set((.45+.55*correr)*levantar-quadril.rotation.x-joelho.rotation.x,.07*s,0);
      const frente=cos(volta*fase)*intensidade;
      ombro.rotation.z=s*(.15+.05*intensidade+.025*respiracao);
      ombro.rotation.x=.18+frente*(s<0?.29:.47)+.016*respiracao;
      cotovelo.rotation.x=-.39-intensidade*(s<0?.15:.52)-.1*frente;
      if(felipe) {
        ombro.rotation.z=s>0?.15:-1.08+.1*sin(2*t);
        ombro.rotation.x=s>0?.11:-.36;
        cotovelo.rotation.x=s>0?-1.55:-.65;
        mao.rotation.set(-cotovelo.rotation.x-ombro.rotation.x,0,-ombro.rotation.z,'XZY');
      } else if(s<0) {
        mao.rotation.set(.31+.12*frente-ombro.rotation.x-cotovelo.rotation.x,.68,-.12);
      }
    }
  }
  animar(0);
  return {grupo,animar};
}

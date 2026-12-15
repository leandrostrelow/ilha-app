// Metros. O deck fica ao norte, a quadra de saibro a oeste.
export const pontos = [
  { nome: 'Ilha Bar', x: 1.6, z: -8.4, fala: 'Felipe', texto: 'Um Suco do Tenista pra viagem! Se encontrar o Evandro, fala que o dele está pronto.' },
  { nome: 'Quadra de saibro', x: -11.5, z: 10.6, fala: 'Quadra 1', texto: 'É aqui que o Rômulo disputa a final da Copa do Legado. Cuidado com o slice dele!' },
  { nome: 'Pickleball', x: 14, z: 9.3, fala: 'Quadra azul', texto: 'O Gael manda nesta quadra. Pra jogar com ele, só falta trocar a raquete pela de pickleball.' }
];
export const quadras = [
  { x: -14, z: 4, largura: 16, comprimento: 32, rede: 12.8, lado: 1 },
  { x: 14, z: 5, largura: 10, comprimento: 19, rede: 6.72, lado: -1 }
];
export const inicio = { x: 0, z: 6.7 };
export const arvores = [[5.4,3.6],[-3.5,-6.4],[7.1,-7.6],[-3.3,14.1],[6.3,16.8],[21.4,2],[21.4,12],[-12,-14.8]];
export const limites = {x0:-24,x1:22,z0:-15,z1:22};
export const cercas = [];
for (const q of quadras) {
  const x0=q.x-q.largura/2, x1=q.x+q.largura/2, z0=q.z-q.comprimento/2, z1=q.z+q.comprimento/2;
  cercas.push([x0,z0,x1,z0],[x0,z1,x1,z1]);
  for(const lado of [-1,1]){
    const x=lado<0?x0:x1;
    if(q.lado===lado) cercas.push([x,z0,x,q.z-1.7],[x,q.z+1.7,x,z1]);
    else cercas.push([x,z0,x,z1]);
  }
}
const obstaculos = [
  [-7,-18,9,-10], [-5.9,-9,-4.1,1], [-5.9,7,-4.1,16],
  ...cercas, ...quadras.map(q=>[q.x-q.rede/2,q.z,q.x+q.rede/2,q.z]),
  ...arvores.map(([x,z])=>[x-.36,z-.36,x+.36,z+.36]),
  [1.35,-8.6,1.85,-8.2]
];
export function livre(x,z){
  const {x0,x1,z0,z1}=limites;
  return x>=x0&&x<=x1&&z>=z0&&z<=z1&&!obstaculos.some(([a,b,c,d])=>x>a-.34&&x<c+.34&&z>b-.34&&z<d+.34);
}
export function andar(pos,dx,dz){
  if(livre(pos.x+dx,pos.z)) pos.x+=dx;
  if(livre(pos.x,pos.z+dz)) pos.z+=dz;
}

// A busca só roda quando o visitante toca no chão ou escolhe uma parada.
export function caminho(origem,alvo) {
  const {x0:baseX,z0:baseZ}=limites;
  const n=1+2*(limites.x1-baseX),m=1+2*(limites.z1-baseZ);
  const id=(p)=>Math.round((p.x-baseX)*2)+n*Math.round((p.z-baseZ)*2);
  const pos=i=>({x:baseX+(i%n)*.5,z:baseZ+Math.floor(i/n)*.5});
  const distancia=(a,b)=>Math.hypot(a.x-b.x,a.z-b.z);
  const fila=[id(origem)], anterior=new Int32Array(m*n).fill(-1);
  anterior[fila[0]]=fila[0];
  let fim=fila[0], menor=Infinity;
  for(let k=0;k<fila.length;k++){
    const atual=fila[k],a=pos(atual),d=distancia(a,alvo);
    if(d<menor){fim=atual;menor=d;}
    if(d<.28) break;
    for(const [dx,dz] of [[1,0],[-1,0],[0,1],[0,-1],[1,1],[1,-1],[-1,1],[-1,-1]]){
      const novo=atual+dx+n*dz, x=a.x+dx*.5,z=a.z+dz*.5;
      if(anterior[novo]!==-1||!livre(x,z)|| (dx&&dz&&(!livre(a.x,z)||!livre(x,a.z)))) continue;
      fila.push(novo);
      anterior[novo]=atual;
    }
  }
  const passos=[];
  for(let i=fim;i!==fila[0];i=anterior[i]) passos.push(pos(i));
  return passos.reverse();
}

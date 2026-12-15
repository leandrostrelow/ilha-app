import test from 'node:test';
import assert from 'node:assert/strict';
import {andar, livre, caminho, pontos, inicio, quadras} from '../legado3d/percurso.js';
import {criarAtleta} from '../legado3d/atleta.js';

test('O passeio conecta todas as paradas pelos portões, nos dois sentidos', () => {
  for(const origem of [inicio,...pontos.map(p=>({...p,...(p===pontos[0]?{z:-7.5}:{})}))]){
    assert.ok(livre(origem.x,origem.z));
    for(const alvo of pontos){
      const pos={...origem};
      for(const passo of caminho(pos,alvo)){
        const dx=passo.x-pos.x,dz=passo.z-pos.z;
        assert.ok(Math.hypot(dx,dz)<1);
        for(let i=0;i<6;i++)andar(pos,dx/6,dz/6);
        assert.ok(Math.hypot(pos.x-passo.x,pos.z-passo.z)<.001);
      }
      assert.ok(Math.hypot(pos.x-alvo.x,pos.z-alvo.z)<1);
    }
  }
});

test('As duas quadras têm portão lateral e bloqueiam passagem pela rede e cerca',()=>{
  for(const q of quadras){
    const x=q.x+q.lado*q.largura/2;
    assert.ok(livre(x,q.z));
    assert.ok(!livre(x,q.z+3));
    assert.ok(!livre(q.x,q.z));
  }
});

test('Herói e Felipe mantêm a animação em 3D sem valores inválidos',()=>{
  for(const tipo of ['heroi','felipe']){
    const {animar,grupo}=criarAtleta(tipo);
    for(let i=0;i<30;i++){
      animar(i/24,i%6);
      grupo.updateMatrixWorld();
      grupo.traverse(p=>assert.ok(p.matrixWorld.elements.every(Number.isFinite)));
    }
  }
});

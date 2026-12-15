import * as T from '../vrgames/vendor/three.module.min.js';

const volta = 2 * Math.PI;
const ponto = (x, y, z) => new T.Vector3(x, y, z);
const deslocar = (p, a, r, h) => ponto(p.x + Math.cos(a) * r, p.y + h, p.z + Math.sin(a) * r);
const material = new T.MeshLambertMaterial({ vertexColors: true, side: T.DoubleSide });

// Uma malha por planta. As cores por vértice permitem agrupar todas numa só chamada.
function planta(seed) {
  const pos = [], cor = [];
  let estado = seed >>> 0;
  const rnd = () => {
    estado = (Math.imul(estado, 1664525) + 1013904223) >>> 0;
    return estado / 4294967296;
  };
  const tom = (paleta) => paleta[Math.floor(rnd() * paleta.length)];
  function face(a, b, c, tinta, luz = 1) {
    const rgb = new T.Color(tinta).multiplyScalar(luz);
    for (const v of [a, b, c]) {
      pos.push(v.x, Math.max(0, v.y), v.z);
      cor.push(rgb.r, rgb.g, rgb.b);
    }
  }
  // Cada seção tem centro e raio próprios, para curvar os ramos e afinar as pontas.
  function ramo(secoes, lados, tinta) {
    let anterior;
    for (let i = 0; i < secoes.length; i++) {
      const [centro, raio] = secoes[i];
      const eixo = secoes[Math.min(i + 1, secoes.length - 1)][0].clone()
        .sub(secoes[Math.max(0, i - 1)][0]).normalize();
      const u = ponto(0, 0, 1).cross(eixo).normalize();
      const v = eixo.clone().cross(u);
      const anel = [];
      for (let j = 0; j < lados; j++) {
        const a = j * volta / lados + 0.15 * (i % 2);
        const r = raio * (0.95 + rnd() * 0.1);
        anel.push(centro.clone().addScaledVector(u, Math.cos(a) * r).addScaledVector(v, Math.sin(a) * r));
      }
      if (anterior) {
        for (let j = 0; j < lados; j++) {
          const k = (j + 1) % lados;
          const luz = (secoes[i][2] ?? 1) * (0.78 + rnd() * 0.35);
          face(anterior[j], anterior[k], anel[j], tinta, luz);
          face(anel[j], anterior[k], anel[k], tinta, luz * (0.86 + rnd() * 0.25));
        }
      }
      anterior = anel;
    }
  }
  function fruto(p, raio, altura, tinta) {
    const acima = deslocar(p, 0, 0, altura);
    const abaixo = deslocar(p, 0, 0, -altura);
    const borda = Array.from({length: 6}, (_, i) => deslocar(p, volta * i / 6, raio, 0));
    for (let i = 0; i < 6; i++) {
      const a = borda[i], b = borda[(i + 1) % 6];
      face(acima, b, a, tinta, 1.1);
      face(abaixo, a, b, tinta, 0.74);
    }
  }
  // Lâminas dobradas no eixo central. A nervura recebe uma faixa de luz.
  function folha(base, ponta, angulo, largura, arco, tinta) {
    const meio = base.clone().lerp(ponta, 0.47);
    meio.y += arco;
    const d = deslocar(meio, angulo + Math.PI / 2, largura, -largura * 0.42);
    const e = deslocar(meio, angulo - Math.PI / 2, largura, -largura * 0.42);
    face(base, d, meio, tinta, 0.74);
    face(base, meio, e, tinta, 0.64);
    face(meio, d, ponta, tinta, 1.17);
    face(meio, ponta, e, tinta, 0.94);
  }
  function grupo() {
    const geometria = new T.BufferGeometry();
    geometria.setAttribute('position', new T.Float32BufferAttribute(pos, 3));
    geometria.setAttribute('color', new T.Float32BufferAttribute(cor, 3));
    geometria.computeVertexNormals();
    const malha = new T.Mesh(geometria, material);
    malha.castShadow = malha.receiveShadow = true;
    const raiz = new T.Group();
    raiz.add(malha);
    return raiz;
  }
  return { rnd, tom, face, ramo, fruto, folha, grupo };
}

export function mangueira(seed = 1) {
  const { rnd, tom, face, ramo, fruto, folha, grupo } = planta(seed);
  const sombra = [0x205636, 0x325e25, 0x3c7129, 0x22613a];
  const copa = [0x599132, 0x428430, 0x638f28, 0x55852a];
  const sol = [0x8cbd32, 0xa0c338, 0x6dab39, 0x82af27];
  const a0 = rnd() * volta;
  const forquilha = deslocar(ponto(0, 0, 0), a0, 0.33, 2.8);
  const topo = deslocar(forquilha, a0 + 2.2, 0.48, 3.8);
  ramo([[ponto(0, 0, 0), 0.68], [ponto(0, 0.44, 0), 0.49],
    [deslocar(forquilha, a0 + 2.6, 0.31, -1.2), 0.38],
    [forquilha, 0.4], [deslocar(forquilha, a0 + 2, 0.46, 1.5), 0.25], [topo, 0.11]], 10, 0x88502c);

  function tufo(p, r, alto) {
    const baixo = deslocar(p, 0, 0, -0.64 * r);
    const altoP = deslocar(p, 0, 0, 0.92 * r);
    const inferior = [], superior = [];
    const tinta = tom(alto ? sol : copa);
    for (let i = 0; i < 7; i++) {
      const a = i * volta / 7;
      inferior.push(deslocar(p, a, r * (0.8 + rnd() * 0.22), -r * (0.15 + rnd() * 0.2)));
      superior.push(deslocar(p, a + 0.32, r * (0.68 + rnd() * 0.27), r * (0.33 + rnd() * 0.3)));
    }
    for (let i = 0; i < 7; i++) {
      const j = (i + 1) % 7;
      face(baixo, inferior[i], inferior[j], tom(sombra));
      face(inferior[i], superior[i], inferior[j], tom(copa), 0.73);
      face(superior[i], superior[j], inferior[j], tinta, 0.85);
      face(superior[i], altoP, superior[j], tom(sol));
      for (let k = 0; k < 3; k++) {
        const a = (i + 0.27 + (k - 1) * 0.36) * volta / 7;
        const base = k ? superior[i] : inferior[i];
        const fim = deslocar(base, a, r * (0.26 + rnd() * 0.38), -r * (0.34 + rnd() * 0.22));
        folha(base, fim, a, r * (0.15 + rnd() * 0.1), r * 0.14, tom(k ? (alto ? sol : copa) : sombra));
      }
    }
    if (!alto) {
      for (let i = 1; i < 7; i += 3) {
        const manga = deslocar(inferior[i], 0, 0, -0.33);
        ramo([[inferior[i], 0.016], [manga, 0.01]], 3, 0x73572b);
        fruto(manga, 0.105, 0.18, tom([0xe8ae21, 0xff8e27, 0xbec824]));
      }
    }
  }
  for (let i = 0; i < 5; i++) {
    const a = a0 + i * volta / 5;
    const base = deslocar(forquilha, a, 0, 0.18 * i - 0.48);
    const cotovelo = deslocar(base, a, 1.18, 1.03);
    const ponta = deslocar(cotovelo, a + 0.15, 1.3, 1.55 - i * 0.07 + rnd() * 0.33);
    const bifurcacao = deslocar(cotovelo, a - 0.93, 1.45, 1.62 + rnd() * 0.36);
    ramo([[base, 0.23], [cotovelo, 0.16], [deslocar(ponta, a, -0.42, -0.9), 0.12], [ponta, 0.07]], 7, 0x84502f);
    ramo([[cotovelo, 0.12], [bifurcacao, 0.04]], 5, 0x764a2e);
    tufo(ponta, 1.19, false);
    tufo(bifurcacao, 1.08, false);
    tufo(deslocar(topo, a, 1.42, -0.43 + rnd() * 0.66), 1.31, true);
  }
  tufo(deslocar(topo, 0, 0, 0.22), 1.5, true);
  return grupo();
}

export function palmeira(seed = 1) {
  const { rnd, tom, face, ramo, fruto, folha, grupo } = planta(seed);
  const a0 = rnd() * volta;
  const largura = 0.43 + rnd() * 0.65;
  const eixo = t => deslocar(ponto(0, 0, 0), a0, Math.sin(t * 1.8) * largura, t * 8.6);
  const tronco = [[eixo(0), 0.39]];
  for (let i = 1; i <= 16; i++) {
    const raio = 0.28 - 0.09 * i / 16;
    tronco.push([eixo((i - 0.1) / 16), raio, 1.07], [eixo(i / 16), raio + 0.026, 0.64]);
  }
  ramo(tronco, 8, 0x9c704f);
  const centro = eixo(1);
  for (let i = 0; i < 17; i++) {
    const a = a0 + i * 2.4;
    const alto = i / 16;
    const comprimento = 3.23 - 1.14 * alto + rnd() * 0.38;
    const tinta = tom(alto > 0.6 ? [0x699f32, 0x81ac29, 0x70ad2b] : [0x287733, 0x226935, 0x428328]);
    const haste = t => deslocar(centro, a, comprimento * t, (1.4 + 3.35 * alto) * t - 3.57 * t * t);
    let ant = centro;
    for (let j = 1; j <= 10; j++) {
      const t = j / 10, p = haste(t);
      const d = deslocar(p, a + Math.PI / 2, 0.075, -0.038);
      const e = deslocar(p, a - Math.PI / 2, 0.075, -0.038);
      face(ant, d, e, 0xa6b443);
      for (const lado of [-1, 1]) {
        const ang = a + lado * (1.04 - t * 0.52);
        const r = 0.2 + 0.63 * Math.sin(t * Math.PI);
        const fim = deslocar(p, ang, r, -r * (0.52 + rnd() * 0.34));
        folha(ant, fim, ang, 0.162, 0.084, tinta);
      }
      ant = p;
    }
  }
  for (let i = 0; i < 8; i++) {
    fruto(deslocar(centro, i * volta / 8, 0.31, -0.1 - 0.22 * (i % 2)), 0.17, 0.23, tom([0x8ea124, 0xcfa328, 0x9e7422]));
  }
  return grupo();
}

export function jardim(seed = 1) {
  const { rnd, tom, ramo, folha, grupo } = planta(seed);
  const chao = ponto(0, 0, 0);
  const a0 = rnd() * volta;
  for (let i = 0; i < 22; i++) {
    const a = i * 2.4 + a0;
    const t = i / 22;
    const ponta = deslocar(chao, a, 0.7 - 0.5 * t + 0.07 * rnd(), 0.09 + 0.52 * t + rnd() * 0.13);
    folha(chao, ponta, a, 0.12 + rnd() * 0.095, 0.2, tom([0x38752a, 0x649f29, 0x318a48, 0x77b92a]));
  }
  for (let i = 0; i < 3; i++) {
    const a = a0 + i * volta / 3;
    const p = deslocar(chao, a, 0.26, 0.64 + rnd() * 0.1);
    ramo([[chao, 0.023], [p, 0.011]], 4, 0x729329);
    const rosa = rnd() > 0.55;
    for (let j = 0; j < 5; j++) {
      const ang = a + j * Math.PI;
      const base = chao.clone().lerp(p, 0.69 + j * 0.075);
      const ponta = deslocar(base, ang, 0.185 - j * 0.026, 0.107 + j * 0.012);
      folha(base, ponta, ang, 0.054, -0.028, rosa ? (j % 2 ? 0xfc4c92 : 0xe52b60) : (j % 2 ? 0xffb01a : 0xf45113));
    }
  }
  return grupo();
}

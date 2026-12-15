import * as T from '../vrgames/vendor/three.module.min.js';

// A placa frontal e a marca circular da varanda usam o mesmo desenho de palmeira.
function placa(redonda) {
  const tela = document.createElement('canvas');
  tela.width = redonda ? 256 : 1280;
  tela.height = 256;
  const c = tela.getContext('2d');
  c.fillStyle = '#16211f';
  c.fillRect(0, 0, tela.width, 256);
  c.save();
  c.translate(redonda ? 128 : 149, 128);
  c.strokeStyle = '#ffe3a3';
  c.lineWidth = 7;
  c.beginPath();
  c.arc(0, 0, 99, 0, 2 * Math.PI);
  c.stroke();
  c.fillStyle = '#cbec47';
  c.beginPath();
  c.ellipse(0, 60, 45, 10, 0, 0, Math.PI * 2);
  c.fill();
  c.fillStyle = '#ffeece';
  c.beginPath();
  c.moveTo(-13, 59);
  c.quadraticCurveTo(-12, 2, 9, -29);
  c.quadraticCurveTo(-1, 7, 4, 59);
  c.fill();
  c.translate(9, -29);
  for (const angle of [-1.92, -1.24, -.55, .53, 1.27, 2.05]) {
    c.save();
    c.rotate(angle);
    c.beginPath();
    c.moveTo(0, 0);
    c.quadraticCurveTo(-16, -45, 6, -57);
    c.quadraticCurveTo(-1, -37, 0, 0);
    c.fill();
    c.restore();
  }
  c.restore();
  if (!redonda) {
    c.font = '900 196px Arial, sans-serif';
    c.scale(1.04, 1);
    c.fillStyle = '#fff9e9';
    c.fillText('ILHA', 268, 196, 448);
    c.fillStyle = '#c5ef32';
    c.fillText('BAR', 753, 196, 424);
  }
  const mapa = new T.CanvasTexture(tela);
  mapa.colorSpace = T.SRGBColorSpace;
  mapa.anisotropy = 4;
  return new T.MeshBasicMaterial({ map: mapa });
}

export function criarBar() {
  const bar = new T.Group();
  bar.name = 'Ilha Bar';
  const formas = new Map();
  const materiais = new Map();
  const cubo = new T.BoxGeometry();
  const eixo = new T.Vector3(0, 1, 0);
  const angulo = Math.PI * 2;

  function material(cor) {
    if (cor.isMaterial) return cor;
    if (!materiais.has(cor)) materiais.set(cor, new T.MeshLambertMaterial({ color: cor, flatShading: true }));
    return materiais.get(cor);
  }
  function malha(forma, cor, x, y, z) {
    const objeto = new T.Mesh(forma, material(cor));
    objeto.position.set(x, y, z);
    objeto.castShadow = objeto.receiveShadow = !objeto.material.isMeshBasicMaterial;
    bar.add(objeto);
    return objeto;
  }
  function caixa(cor, x, y, z, w, h, d) {
    const parte = malha(cubo, cor, x, y, z);
    parte.scale.set(w, h, d);
    return parte;
  }
  function cilindro(cor, x, y, z, raio, altura, topo = 1, lados = 10) {
    const chave = topo + '/' + lados;
    if (!formas.has(chave)) formas.set(chave, new T.CylinderGeometry(topo, 1, 1, lados));
    const parte = malha(formas.get(chave), cor, x, y, z);
    parte.scale.set(raio, altura, raio);
    return parte;
  }
  function ripa(cor, x, y, z, dx, dy, dz, largura) {
    const direcao = new T.Vector3(dx, dy, dz);
    const madeira = caixa(cor, x + dx / 2, y + dy / 2, z + dz / 2, largura, direcao.length(), largura);
    madeira.quaternion.setFromUnitVectors(eixo, direcao.normalize());
  }

  const metal = 0x23252d, preto = 0x12191f, ouro = 0xe6a64c;
  const mogno = 0x60351f, madeira = 0x9a562f, mel = 0xc88449, areia = 0xe7d5b8;
  const luz = new T.MeshBasicMaterial({color: 0xffec97});
  const ambar = new T.MeshBasicMaterial({color: 0xe79536});

  // Plataforma contínua, piso de tábuas e acesso central.
  caixa(mogno, 0, .073, -3.6, 15.88, .146, 6.74);
  for (let i = 0; i < 32; i++) {
    caixa([0xb97540,0xbb7e4c,0xae693a,0xbd7946][i % 4], 0, .158, -.338 - i * .21, 15.88, .044, .205);
  }
  caixa(mel, 0, .145, -.232, 15.91, .076, .052);
  caixa(madeira, 0, .043, -.115, 3.65, .086, .23);
  for (const lado of [-1, 1]) {
    caixa(mel, lado * 4.88, 1.01, -.285, 6.11, .10, .12);
    caixa(madeira, lado * 4.88, .27, -.285, 6.11, .068, .09);
    for (let i = 0; i <= 4; i++) {
      const x = lado * (1.86 + i * 1.50);
      caixa(madeira, x, .64, -.285, .105, .977, .11);
      caixa(mel, x, 1.131, -.285, .137, .047, .136);
      if (i === 4) continue;
      ripa(mel, x, .28, -.288, lado * 1.5, .71, 0, .064);
      ripa(madeira, x, .99, -.272, lado * 1.5, -.71, 0, .064);
    }
    caixa(mel, lado * 7.86, 1.01, -1.825, .095, .10, 3.1);
    caixa(madeira, lado * 7.86, .60, -1.8, .092, .88, .1);
  }

  // Ala baixa à esquerda, protegida pela marquise de cor açafrão.
  caixa(metal, -5.59, 1.64, -5.21, 4.72, 3.07, 3.52);
  for (let i = 0; i < 17; i++) caixa(preto, -7.87 + i * .28, 1.71, -3.442, .022, 2.94, .022);
  caixa(ouro, -5.59, 3.22, -5.14, 4.74, .45, 3.69);
  caixa(preto, -5.59, 3.47, -5.14, 4.76, .07, 3.72);
  caixa(areia, -5.59, 2.96, -3.30, 4.74, .14, .64);
  malha(new T.CircleGeometry(.595, 32), placa(true), -5.63, 2.03, -3.418);

  // Cobertura independente e tesouras aparentes sobre a área aberta.
  caixa(metal, 2.35, 1.98, -6.89, 11.24, 3.77, .18);
  caixa(metal, 7.87, 1.98, -5.1, .15, 3.77, 3.65);
  caixa(mogno, 2.35, 3.932, -3.55, 11.24, .13, 6.86);
  caixa(metal, 2.35, 4.04, -3.55, 11.28, .125, 6.90);
  caixa(preto, 2.35, 3.88, -.189, 11.26, .22, .18);
  for (const x of [-3.13, 3.08, 7.75]) {
    caixa(areia, x, 2.02, -.7, .24, 3.68, .27);
    caixa(metal, x, .40, -.7, .257, .44, .288);
    ripa(metal, x, 3.05, -.7, 0, .75, -.95, .135);
  }
  for (let i = 0; i < 12; i++) caixa(preto, -3.10 + i * .99, 3.791, -3.54, .114, .157, 6.59);
  caixa(preto, 0, 3.446, -.156, 5.82, 1.20, .158);
  for (const y of [2.868,4.024]) caixa(mel, 0, y, -.071, 5.81, .04, .027);
  malha(new T.PlaneGeometry(5.55, 1.11), placa(false), 0, 3.446, -.065);

  // Balcão ripado, prateleiras e os sucos do Felipe.
  caixa(mogno, .92, .664, -4.72, 7.61, .98, .84);
  for (let i = 0; i < 45; i++) caixa(i%2 ? madeira : 0xae6842, -2.78 + i*.168, .664, -4.27, .142, .95, .058);
  caixa(mel, .92, 1.205, -4.71, 7.94, .116, 1.08);
  caixa(ambar, .92, 1.133, -4.25, 7.66, .027, .03);
  caixa(0x472b20, .91, 1.86, -6.728, 7.76, 2.92, .12);
  for (let linha = 0; linha < 3; linha++) {
    const y = 1.19 + .645 * linha;
    caixa(mel, .91, y, -6.53, 7.73, .07, .41);
    caixa(ambar, .91, y - .048, -6.423, 7.61, .026, .03);
    for (let i = 0; i < 24; i++) {
      if ((i + 4 * linha) % 7 < 2) continue;
      const h = .204 + .035 * (i % 3), x = -2.54 + i * .296;
      const cor = [0x45856f, 0xe5ae54, 0x9d4531, 0xc5d7bf][(i + linha) % 4];
      cilindro(cor, x, y + .034 + h/2, -6.514, .079, h, .80, 6);
      cilindro(cor, x, y + .082 + h, -6.514, .031, .105, .9, 6);
    }
  }
  for (let i = 0; i < 6; i++) {
    const x = -2.16 + 1.17 * i;
    cilindro(preto, x, .54, -3.72, .052, .74);
    cilindro(mel, x, .91, -3.72, .21, .09);
    cilindro(metal, x, .205, -3.72, .204, .05);
  }
  for (const x of [-6.5, -4.41, 4.22, 6.45]) {
    const z = x < 0 ? -1.80 : -1.69;
    caixa(mel, x, .948, z, .886, .073, .858);
    caixa(mogno, x, .55, z, .135, .77, .135);
    caixa(madeira, x, .216, z, .644, .082, .644);
    cilindro(ambar, x + .22, 1.101, z + .046, .069, .23, 1.23);
    cilindro(0xfcde91, x - .24, 1.089, z - .068, .064, .208, 1.24);
    for (const lado of [-1,1]) {
      const cx = x + lado * .702;
      caixa(madeira, cx, .647, z, .451, .067, .46);
      caixa(mel, cx + lado * .202, 1.014, z, .053, .169, .465);
      for (const dz of [-.187,.187]) {
        caixa(madeira, cx + lado*.20, .628, z + dz, .047, .90, .047);
        caixa(madeira, cx - lado*.18, .408, z + dz, .046, .458, .046);
      }
    }
  }

  // Luzes do terraço e pendentes de palha.
  for (const x of [-2.36, -1.04, .37, 1.79, 3.87, 5.33, 6.72]) {
    const z = x > 3 ? -1.58 : -2.79;
    caixa(preto, x, 3.42, z, .025, .94, .025);
    cilindro(mogno, x, 2.966, z, .069, .12);
    cilindro(ambar, x, 2.791, z, .221, .269, .46);
    cilindro(luz, x, 2.649, z, .201, .033);
    cilindro(ouro, x, 2.677, z, .231, .033);
    for (let i = 0; i < 8; i++) {
      const a = Math.cos(i * angulo/8), b = Math.sin(i * angulo/8);
      ripa(madeira, x + a * .108, 2.926, z + b * .108, .116 * a, -.25, .116 * b, .017);
    }
  }
  for (let i = 0; i <= 16; i++) {
    const x = -3.03 + .674*i, y = 3.61 - .54 * Math.abs(Math.sin(i * Math.PI/8));
    if (i) ripa(preto, x, y, -4.18, -.674, 3.61 - .54 * Math.abs(Math.sin((i-1) * Math.PI/8)) - y, 0, .017);
    cilindro(luz, x, y - .089, -4.18, .062, .136, .75, 7);
  }

  // Folhagens de folhas largas, marcando a entrada da varanda.
  const folha = new T.OctahedronGeometry(1);
  const cores = [0x316f39,0x82a835,0x418638,0x95be41,0x257348];
  for (const [x,z] of [[-7.42,-2.78],[-2.36,-.74],[2.36,-.74],[7.31,-2.63]]) {
    cilindro(areia, x, .456, z, .242, .556, 1.32);
    cilindro(0xd7b797, x, .718, z, .352, .094);
    cilindro(mogno, x, .768, z, .297, .017);
    for (let i = 0; i < 16; i++) {
      const a = i * 2.4, h = .335 + i * .055, r = .59 - i * .029;
      const dir = new T.Vector3(Math.cos(a)*r, h, Math.sin(a)*r);
      const ramo = malha(folha, cores[i%5], x + dir.x/2, .742+h/2, z + dir.z/2);
      ramo.scale.set(.11, dir.length()/2, .077);
      ramo.quaternion.setFromUnitVectors(eixo, dir.normalize());
    }
  }
  return bar;
}

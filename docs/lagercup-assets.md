# Marcas oficiais da Lager Cup

Os quatro PNGs em `lagercup/assets/` preservam os desenhos e a tipografia dos arquivos originais. Todos têm fundo transparente. Não houve geração de imagens, redesenho, alteração de cores, vetorização nem ampliação artificial.

## Origem

- Referência fornecida: `ILHA/03_EVENTOS_E_TORNEIOS/LAGER CUP/Lager Cup 2025 - Ilha Tenis.pdf`, capa (página 1).
- Marcas da competição e das equipes: camadas raster originais do arquivo `capa.psd`, na mesma pasta do PDF. A composição foi conferida visualmente com a capa do PDF.
- Marca do clube: arquivo já existente no repositório, `assets/branding/ilha-tenis-logo-light.png`.

A pasta original também contém bandeiras das equipes, mas elas utilizam outra tipografia. Foram usadas as camadas da capa para manter a identidade exibida no PDF.

## Extração e proporções

As coordenadas abaixo são em pixels, no formato `(esquerda, topo, direita, base)`, com os limites direito e inferior exclusivos. As imagens foram recortadas respeitando o canal alfa, sem redimensionamento. A única adição é uma margem transparente.

| Arquivo | Fonte e recorte | Margem | Dimensão final | Tamanho |
| --- | --- | --- | --- | --- |
| `lagercup-logo.png` | Camada `ChatGPT Image 22 de set. de 2025, 20_17_56 copiar` de `capa.psd`; região da capa `(490, 896, 1735, 1971)` | 24 px por lado | 1293 × 1123 | 108.656 bytes |
| `ressaca-logo.png` | Camada `CACHAÇA` de `capa.psd`; recorte local `(0, 0, 466, 376)`; região da capa `(574, 2465, 1040, 2841)` | 12 px por lado | 490 × 400 | 20.251 bytes |
| `cachaca-logo.png` | Camada `CACHAÇA` de `capa.psd`; recorte local `(610, 0, 1078, 402)`; região da capa `(1184, 2465, 1652, 2867)` | 12 px por lado | 492 × 426 | 21.864 bytes |
| `ilha-logo.png` | `assets/branding/ilha-tenis-logo-light.png`; recorte pelo alfa `(0, 17, 1364, 402)` | 16 px por lado | 1396 × 417 | 26.953 bytes |

O nome histórico de uma camada é apenas uma identificação dentro do PSD já existente. Nenhuma ferramenta de geração foi aplicada nesta entrega.

## Uso na página

- Usar as imagens completas com proporção natural (`object-fit: contain`). Não esticar, reconstruir ou recortar a caneca, as estrelas ou as letras.
- As marcas são claras e devem aparecer sobre fundos escuros. A edição atual define Ressaca em magenta/vermelho e Cachaça em azul, conforme o pedido. Essa atribuição prevalece sobre as cores das bandeiras históricas do acervo.
- A marca Lager Cup não contém ano. A edição atual e as datas (4 e 5 de dezembro de 2026) são conteúdo separado da página, editável pela organização.
- O ano 2025 pertence somente ao material de referência e não deve aparecer como edição vigente.
- Os arquivos originais do acervo, o PDF e as imagens de conferência não integram os recursos públicos da página.

## Conferência

Os PNGs foram comparados com os pixels RGBA das camadas/recortes de origem. A extração foi conferida em montagem sobre fundos escuros; caneca, estrelas, taças, acentos e tipografia permanecem completos. As marcas das equipes mantêm a resolução nativa disponível no PSD.

## Fontes locais

Barlow e Barlow Condensed são distribuídas sob SIL Open Font License 1.1. Os WOFF2 abaixo foram obtidos na API oficial do Google Fonts e servidos localmente para respeitar a política CSP do aplicativo. O subconjunto Latin inclui os caracteres acentuados do português. As licenças originais estão em `lagercup/assets/barlow-OFL.txt` e `lagercup/assets/barlow-condensed-OFL.txt`.

| Família | Peso | Arquivo | Origem |
| --- | --- | --- | --- |
| Barlow | 400 | `barlow-400-latin.woff2` | [Google Fonts](https://fonts.gstatic.com/s/barlow/v13/7cHpv4kjgoGqM7E_DMs5ynghnQ.woff2) |
| Barlow | 500 | `barlow-500-latin.woff2` | [Google Fonts](https://fonts.gstatic.com/s/barlow/v13/7cHqv4kjgoGqM7E3_-gs51ostz0rdg.woff2) |
| Barlow | 600 | `barlow-600-latin.woff2` | [Google Fonts](https://fonts.gstatic.com/s/barlow/v13/7cHqv4kjgoGqM7E30-8s51ostz0rdg.woff2) |
| Barlow | 700 | `barlow-700-latin.woff2` | [Google Fonts](https://fonts.gstatic.com/s/barlow/v13/7cHqv4kjgoGqM7E3t-4s51ostz0rdg.woff2) |
| Barlow | 800 | `barlow-800-latin.woff2` | [Google Fonts](https://fonts.gstatic.com/s/barlow/v13/7cHqv4kjgoGqM7E3q-0s51ostz0rdg.woff2) |
| Barlow Condensed | 600 | `barlow-condensed-600-latin.woff2` | [Google Fonts](https://fonts.gstatic.com/s/barlowcondensed/v13/HTxwL3I-JCGChYJ8VI-L6OO_au7B4873z3bWuYMBYro.woff2) |
| Barlow Condensed | 700 | `barlow-condensed-700-latin.woff2` | [Google Fonts](https://fonts.gstatic.com/s/barlowcondensed/v13/HTxwL3I-JCGChYJ8VI-L6OO_au7B46r2z3bWuYMBYro.woff2) |
| Barlow Condensed | 800 | `barlow-condensed-800-latin.woff2` | [Google Fonts](https://fonts.gstatic.com/s/barlowcondensed/v13/HTxwL3I-JCGChYJ8VI-L6OO_au7B47b1z3bWuYMBYro.woff2) |
| Barlow Condensed | 900 | `barlow-condensed-900-latin.woff2` | [Google Fonts](https://fonts.gstatic.com/s/barlowcondensed/v13/HTxwL3I-JCGChYJ8VI-L6OO_au7B45L0z3bWuYMBYro.woff2) |

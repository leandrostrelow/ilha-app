# Lager Cup 2026

## Acesso

- `/lagercup`: página pública, elenco, programação e resultados.
- `/lagercup?tv=1`: placar para TV horizontal, com atualização periódica e tela cheia mediante clique.
- O botão **Organizar** usa o acesso administrativo existente do Ilha e libera a edição na mesma página.
- `/lagercup/admin` é um atalho para `/lagercup?editar=1`, sem um painel separado.

O administrador edita evento, equipes e atletas, salva as duplas em rascunho, revela os confrontos e opera cada partida. A pontuação geral considera somente partidas encerradas. Correções e reaberturas exigem motivo e ficam registradas no banco.

## Verificação em ambiente descartável

Em 02/12/2026, a interface foi ligada a uma instância local PGlite com usuários sintéticos e as RPCs da migration desta entrega. O teste no navegador percorreu login, preenchimento das duas escalações, privacidade antes da revelação, revelação conjunta, início de partida, atualização de games sem pontuar a classificação, confirmação do resultado, atualização em outra aba e persistência após recarregar.

O layout foi conferido em 390×844, 1920×1080 e 3840×2160. A página pública não exige login, e o modo TV ocupa a tela horizontal sem rolagem. As marcas são recortes originais e as fontes estão hospedadas no próprio aplicativo.

O teste `test/supabase/lagercup.test.sql` cobre permissões, revisão concorrente, composição dos elencos, rascunhos privados, validação das duplas, conflitos nas quadras, título antecipado, conclusão dos jogos restantes, 12–12, desempate, correção, reabertura, auditoria imutável e seed idempotente. Ele entra na CI com PostgreSQL real. Os testes JavaScript verificam placares, tie-breaks, nomes históricos, horários e validações da interface.

## Implantação do banco

Alvo conferido: projeto Supabase `lkqtgptebkgfwguykxhv` (Ilha), usado pelo aplicativo existente. No preflight de 02/12/2026, não havia tabelas ou migrations Lager Cup. O schema `private` e a função administrativa `public.current_user_role()` já existiam. A função usa perfil ativo e a lista protegida de acessos; permanece inalterada.

O histórico remoto continha 253 migrations, terminando em `20261125180000_receipt_after_failed_issuance`. Há diferenças históricas de timestamps entre arquivos locais e registros remotos, como documentado no fluxo de publicação. Esta entrega deve aplicar **somente** `20261202145716_lagercup_live_competition.sql`, após revisão e CI, registrando sua aplicação no histórico remoto. Não executar `db push` da cadeia completa.

Não há mudanças em Edge Functions, pagamentos, reservas, Asaas ou notificações. A migration cria tabelas e funções exclusivas da Lager Cup e cadastra a edição autorizada com 24 atletas, 12 espaços sem duplas e placar 0–0. O seed não restaura nem apaga dados existentes.

A publicação do site segue `docs/publicacao.md`: PR revisado, CI aprovado, build Git da `main` e `release:publish` com SHA completo. A atribuição automática do domínio permanece desativada.


## Atualização do regulamento e da transmissão — 02/12/2026

A edição passa a ocorrer em 05/12/2026. O regulamento informa que as equipes foram sorteadas pelo ChatGPT e detalha as sete partes fornecidas pela organização. Nitz fica na categoria A e PP na B, ambos na Cachaça, mantendo seis jogadores por categoria.

A segunda janela é organizada em três rodadas de dois jogos. Cada rodada guarda duas duplas A+B por equipe em rascunho, revela as escolhas simultaneamente e só libera a próxima formação quando os dois jogos anteriores terminarem. Atletas já utilizados não podem ser escalados novamente nessa janela. As escolhas reveladas ficam bloqueadas para mudanças estratégicas. Reabrir um resultado anterior impede avanço até a conferência ser concluída, preservando os confrontos e o histórico existentes.

O modo TV traz os elencos nas laterais, Ressaca à esquerda e Cachaça à direita, com categorias A/B. O placar geral e as duas quadras ficam no centro, com as marcas das equipes. As orientações de aquecimento, descanso, tolerância, substituição, W.O., abandono e interrupções constam no regulamento para condução pela organização; não há relógio automático para aplicação de penalidades.

### Reconciliação da entrega anterior

A migration local `20261202145716_lagercup_live_competition.sql` foi aplicada no alvo `lkqtgptebkgfwguykxhv` em produção pelo MCP como `20261202152305_lagercup_live_competition`. O conteúdo aprovado tem SHA-256 `a9fd324ea894ad0fb9cb6c01bf59939516e03a92f716334e14599afd56d6fac1`. A atualização seguinte é exclusivamente `20261202162634_lagercup_rounds_and_rules.sql`; não reaplicar a migration anterior nem a cadeia histórica.

O preflight desta atualização encontrou a edição na revisão 1, placar 0–0, 24 atletas, nenhum confronto escalado e data inicial 04/12/2026. A nova migration confere o estado esperado antes de corrigir a data e as categorias, registra a alteração na auditoria e preserva os identificadores dos espaços de categoria. Ela deve ser revisada e testada antes da implantação separada.

### Validação da atualização

`pnpm run verify` aprovado. Testes independentes em PGlite descartável cobriram 22 cenários de rodadas, sigilo, auditoria, reabertura e migração protegida. Os 11 testes de modelo e a revisão de respostas assíncronas após sair da organização passaram. No navegador, a seleção de duas duplas por equipe foi salva e revelada conjuntamente, mantendo as próximas rodadas bloqueadas. Full HD e 4K exibiram os 24 nomes, duas logos e duas quadras sem rolagem; 390px não apresentou estouro horizontal. Todas as escritas de teste usaram banco local descartável.

## Escalação sigilosa por capitão — 04/12/2026

Esta atualização substitui o fluxo de escalação descrito acima; o contrato atual está em `docs/lagercup-api.md`.

As duas janelas passam a funcionar em três rodadas. Somente a primeira rodada de cada janela tem duas partidas às cegas. Cada conta de capitão controla sua equipe; rascunho, envio definitivo e revelação são etapas distintas. Nas rodadas seguintes, a vencedora da partida anterior de cada quadra anuncia primeiro e a adversária responde. O anúncio fica visível; a resposta segue protegida até a publicação conjunta dos confrontos.

O acesso de organização sem vínculo não dá leitura das escolhas privadas. O vínculo de capitão usa a identidade autenticada no servidor e é configurado separadamente, sem incluir contas reais no código. A tela tem saída e troca de conta para computador compartilhado. Regras, prontidão, ordem de escolha, repetição de atletas, permissões e revisão concorrente são conferidas no servidor.

### Preflight do alvo

Projeto Supabase `lkqtgptebkgfwguykxhv`, edição `lagercup-2026`. Consulta de 04/12 encontrou revisão 4, data 05/12/2026, nenhum jogo iniciado ou revelado e 12 confrontos aguardando escalação. Os 16 corpos de funções Lager Cup em produção coincidem com a base versionada após normalização de espaços. O histórico remoto completo foi consultado; as três migrations anteriores estão registradas como `20261202152305`, `20261202170109` e `20261202175332`.

Aplicar exclusivamente `20261204124003_lagercup_private_captain_rounds.sql` após revisão e CI. A adaptação preserva nomes, resultados, escolhas existentes e auditoria; não reenvia a cadeia antiga. Provisionar os dois vínculos de capitão com contas administrativas previamente conferidas. Banco e site são implantados e verificados em etapas separadas. Nenhum teste de escrita usa a edição real.

### Validação da escalação por capitão

O contrato SQL foi executado integralmente em PGlite descartável com papéis reais `anon`/`authenticated`, dois capitães, um organizador sem equipe e um usuário sem permissão. Foram cobertos os 12 jogos, isolamento das respostas, trava após envio, ordem por quadra, avanço entre rodadas, concorrência, tie-break, 12–12, desempate, correção de resultado, título antecipado e auditoria.

A conferência Chromium com banco local sintético testou duas sessões de capitães e público, envio parcial, revelação conjunta, anúncio/resposta da rodada seguinte e layout de 390px. A saída e troca de conta foram testadas com uma resposta privada atrasada da sessão anterior: o estado antigo não voltou à tela. Os testes de modelo também cobrem atualização de revisão preservando escolhas locais elegíveis, sem envio automático.

## Escalar na página e sortear substituições — 04/12/2026

Esta entrega substitui o vínculo obrigatório de capitão pelo envio fechado no modo organização: a mesma sessão pode usar **Escalar Ressaca** e **Escalar Cachaça**. Os nomes enviados permanecem ocultos inclusive para a conta que enviou. Não há rascunho compartilhado reabrível; os confrontos completos só aparecem após as duas equipes confirmarem e a organização revelar. A regra de vencedor por quadra a partir da segunda rodada permanece.

O seletor normal omite atletas já utilizados na janela ou retirados. A troca excepcional por lesão/desistência passa a existir em jogos revelados, agendados ou ao vivo, preservando o placar. A organização identifica quem sai e registra o motivo; o servidor sorteia alguém da mesma equipe/categoria, sem oferecer escolha manual do substituto. Quem está em quadra, indisponível, na própria dupla ou reservado em outro confronto futuro fica fora. Quem já jogou pode participar da exceção. Cada sorteio é efetivado uma única vez, com auditoria.

O sorteio de uma vaga por déficit durante a escalação é autorizado apenas quando há insuficiência comprovada de atletas normais. A confirmação permanece atômica e fechada quando necessário; esse recurso permite terminar a disputa após uma retirada sem liberar livre repetição.

### Base e alvo

Base Git `58f9af1fb6252ad94fe12f77642d59897957224e`, versão anterior `2026-12-04.0400`. Projeto Supabase `lkqtgptebkgfwguykxhv`, edição `lagercup-2026`. No preflight: revisão 5, protocolo 2, nenhum jogo ao vivo e nenhuma escalação confirmada. Rascunhos parciais antigos devem ser preservados, sem leitura pela nova sessão compartilhada.

A migration anterior `20261204124003_lagercup_private_captain_rounds.sql` foi aplicada como `20261204125257_lagercup_private_captain_rounds`. Os corpos das seis funções principais (`action`, `admin_snapshot`, `view`, `validate_lineup`, `round_ready`, `normalize_rounds`) foram comparados ao banco e coincidem após normalização de espaços. A nova migration é `20261204130602_lagercup_shared_lineups_and_draws.sql`, aplicada isoladamente após revisão e CI. Não reaplicar a cadeia histórica.

Nenhuma alteração em finanças, Asaas, notificações, contas administrativas ou Edge Functions. As tabelas privadas continuam fechadas e o histórico anterior permanece preservado.

### Validação do fluxo compartilhado

`pnpm run verify` aprovado, incluindo 22 testes do modelo/interface e 151 testes de Edge Functions. A conferência Chromium com PGlite descartável percorreu botão público, login/PIN, retorno à equipe solicitada, envio de ambas na mesma sessão, nomes fechados após envio, revelação, sorteio em jogo ao vivo e manutenção do placar. O layout de 390px não apresentou transbordamento.

A simulação independente concluiu os 12 jogos e o desempate após uma lesão na primeira rodada que sorteou um atleta ainda não utilizado. As vagas posteriores sem atletas suficientes foram completadas por sorteio auditado; a repetição manual e a tentativa de refazer o sorteio foram recusadas. O teste de atualização preservou rascunhos anteriores e não voltou a expô-los a um antigo capitão. Todas essas escritas ocorreram exclusivamente no banco local sintético.

## Próxima escalação por quadra — 04/12/2026

Esta atualização substitui a espera conjunta das rodadas 2 e 3 em ambas as janelas. **Confirmar resultado** encerra o jogo e libera a próxima escalação daquela quadra: a vencedora anuncia, a adversária responde, e **Revelar confronto · Quadra X** publica somente aquele jogo. **Salvar placar** continua sendo parcial e não libera a sequência. A outra quadra pode continuar jogando; a mais rápida pode avançar até sua terceira rodada.

A primeira rodada de cada janela permanece às cegas, com envio das duas duplas por equipe e revelação conjunta. A janela 2 só abre depois dos seis jogos da primeira. O sorteio por desfalque, a disponibilidade dos atletas, o sigilo das escolhas e a auditoria permanecem. Correções e reaberturas respeitam as escolhas dependentes na mesma quadra e nas janelas seguintes, sem bloquear por escolhas independentes da outra quadra.

### Base, alvo e preservação

Base Git `43364739e0cf9d42a05ed585b26f9df6eb24d0ba`, versão anterior `2026-12-04.0401`; entrega `2026-12-04.0402`. Alvo Supabase `lkqtgptebkgfwguykxhv`, edição `lagercup-2026`. O preflight encontrou revisão 9, jogos 1 e 2 escalados e dez confrontos aguardando escalação. Os 28 corpos de funções Lager Cup coincidem com a base versionada após normalização de espaços.

A migration local anterior `20261204130602_lagercup_shared_lineups_and_draws.sql` está registrada remotamente como `20261204132128_lagercup_shared_lineups_and_draws`. Aplicar isoladamente `20261204135206_lagercup_per_court_progression.sql` após revisão e CI, preservando confrontos, escolhas, resultados e histórico. A adaptação acrescenta a representação de revelação por quadra e registra sua própria revisão auditada; não reinicia a edição. Não reaplicar migrations históricas nem alterar Edge Functions.

### Validação por quadra

`pnpm run verify` aprovado, com 26 testes do modelo/interface e 151 de Edge Functions. A simulação independente em PGlite descartável concluiu os 12 jogos e o desempate, avançando a quadra 1 até a terceira rodada enquanto a quadra 2 ainda disputava a primeira, nas duas janelas. Conferiu placar parcial sem liberação, anúncio e resposta, revelação individual, correções dependentes, reserva de atletas, concorrência e preservação do estado anterior ao atualizar.

O Chromium percorreu os mesmos botões da página com banco sintético, incluindo a abertura inicial às cegas e a liberação por quadra; a tela de 390px não apresentou transbordamento. Regressões independentes cobriram sorteio que repete atleta de um jogo numericamente posterior já encerrado e a ocultação do histórico completo de candidatos enquanto houver reservas fechadas em outra quadra. Os testes usam o trigger real de provisionamento de acesso protegido; nenhuma partida ou escalação de produção foi usada para testar escrita.

## Escalação e placar no mesmo jogo — 04/12/2026

Cada partida apresenta os atalhos de escalação no lugar das duplas ainda não definidas e o botão **Editar jogo**. Esse painel reúne a escolha da equipe, os seletores de atletas, o início da partida e o placar. A confirmação da dupla retorna ao mesmo jogo. Nas rodadas 2 e 3, a vencedora anuncia primeiro e a adversária responde; o segundo envio publica o confronto automaticamente, em uma única revisão auditada. A abertura de cada janela continua com as duas duplas às cegas e a revelação conjunta. Os cards de escalação que duplicavam as partidas foram removidos.

O build identifica por conteúdo os endereços do JavaScript, do CSS e do modelo importado da Lager Cup. Uma página recém-carregada usa a mesma versão de interface e validação, mesmo se houver recursos antigos no cache. A mudança fica restrita a esses recursos; o build continua publicando somente o manifesto permitido.

### Base e operações autorizadas

Base Git `1fb6cb00eae3ef7dab4cffbff02b95ae9e7b695a`, entrega `2026-12-04.0403`. Alvo Supabase `lkqtgptebkgfwguykxhv`, edição `lagercup-2026`. O preflight encontrou revisão 12, 24 atletas, um jogo de teste encerrado, um escalado e dez aguardando escalação. Os 31 corpos de funções Lager Cup coincidem com a base integrada. A migration anterior local `20261204135206_lagercup_per_court_progression.sql` está registrada remotamente como `20261204140359_lagercup_per_court_progression`.

Aplicar somente `20261204141110_lagercup_match_editor_and_test_reset.sql` após revisão e CI. Ela altera a função de ação e não modifica os eventos existentes. O reinício dos testes foi solicitado explicitamente pela organização: após a implantação, executar uma única chamada auditada `reset_test_matches` com motivo, confirmação exata e revisão atual. A operação limpa escalações, jogos, resultados e retiradas de teste; preserva equipes, atletas, categorias, logos, configuração do evento e todo o histórico de auditoria. Nenhum botão público de reset é acrescentado.

### Validação do editor e reinício

`pnpm run verify` aprovado, incluindo 151 testes de Edge Functions; os 29 testes finais do modelo/interface passaram, com cobertura da projeção pública que preserva apenas o anúncio permitido da vencedora. O contrato SQL com o trigger real e a simulação independente de 13 jogos validaram a publicação automática, primeira rodada cega, ordem por vencedor, atletas indisponíveis e continuidade por quadra.

O teste de reset confirmou exigência de permissão, motivo, confirmação e revisão atual, além da preservação dos cadastros, da senha de organização e da auditoria. Uma disputa simultânea entre reset e atualização de placar com a mesma revisão permitiu somente uma operação. A migration isolada não alterou nenhum evento, revisão ou registro de auditoria.

O Chromium com banco sintético percorreu login retornando ao mesmo jogo, ambas as equipes no painel, revelação inicial, publicação automática posterior, início e salvamento do placar sem sair do editor. Desktop, celular e TV passaram; TV sem controles administrativos. O build foi conferido para que HTML, JavaScript e modelo importado apontem para os hashes exatos dos arquivos publicados.

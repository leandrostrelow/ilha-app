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

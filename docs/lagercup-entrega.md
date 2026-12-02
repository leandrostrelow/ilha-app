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

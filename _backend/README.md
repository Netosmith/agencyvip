# Agency VIP: base de homologação
Esta pasta fica fora da vitrine publicada pelo GitHub Pages. A primeira rodada usa **apenas capturas e contas de teste** em um projeto separado. Não há cobrança, criação automática de contas, migração de dados do navegador nem publicação de vídeo recortado neste passo.

## O que esta base cobre
- Supabase Auth como provedor de identidade do piloto por convite. O banco conhece os papéis de assinante e anunciante. Clientes não podem atribuir papéis, habilitar pagamento ou virar administradores.
- `av_session_access` retorna a visão autorizada para o usuário autenticado. Uma conta assinante não habilita as áreas pagas por si só. Uma sessão administrativa precisa estar na lista de revisores e ter segundo fator ativo (AAL2). A interface pública não é um mecanismo de autorização.
- A migração separa os três originais num bucket privado. O cliente só pode inserir no caminho previamente reservado para a própria conta. Leitura direta fica bloqueada, inclusive para admin: a função `av-review-capture` verifica a sessão, o segundo fator e o item pendente antes de devolver os bytes sem link público ou cache.
- O primeiro envio exige os três itens. Reenvios são por item recusado; os outros continuam no estado anterior. Cada decisão revoga o acesso ao item e entra numa fila de exclusão física; o job de exclusão ainda precisa ser implementado e verificado.
- A base registra aprovação da verificação, mas não libera assinatura paga, não publica mídia e não substitui validação de identidade ou maioridade.

## Conexão do piloto (ainda não executada)
1. Provisionar projeto dedicado. Manter cadastro público desligado; convidar contas de teste e usar um domínio de homologação separado. Aplicar a migração como proprietário do projeto, sem expor o esquema interno na API.
2. Para cada usuário já convidado, um operador autorizado registra o UUID em `public.av_accounts` com o papel adequado. O revisor entra em `av_internal.review_admins` e configura MFA. Nunca inserir chaves de serviço no site.
3. Publicar `av-review-capture` com verificação de JWT habilitada e definir `AV_PILOT_ORIGIN` como uma única origem HTTPS de homologação. Antes de abrir acesso, executar os testes também contra o projeto real de teste, incluindo Storage e expiração de sessão.
4. Conectar só a interface de homologação ao Auth e às funções. O painel administrativo deve remover URLs de objetos temporários ao sair, conferir repetição de decisões e não renderizar mais originais após concluir um item. A vitrine demonstrativa atual continua como está.

## Antes de qualquer documento real
Implementar e testar exclusão física via API de Storage (decisões, rascunhos abandonados e encerramento de conta), retenção e procedimento de acesso autorizado. Validar tamanho, tipo e conteúdo das capturas no servidor; a câmera do navegador não comprova por si só a autenticidade do arquivo. Definir aviso de privacidade, política de acesso, barreira entre privado e público e rotina de auditoria. Separar eventual publicação voluntária de recorte em outro fluxo de consentimento. Processar cobrança e repasse só em fase posterior.

## Teste isolado
`npm install && npm test` nesta pasta. O teste do banco roda Postgres em memória com os esquemas/Auth/Storage simulados: verifica as permissões, envio incompleto, MFA, decisão, reenvio e fila. O teste da função simula as respostas da nuvem. Não se conecta ao projeto de produção.

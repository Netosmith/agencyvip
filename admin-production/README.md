# Painel administrativo oficial
Base não publicada, exclusiva de um projeto Supabase separado. Desative cadastro público e anônimo antes de aplicar. Crie a primeira conta no fluxo seguro do Supabase e atribua owner pelo UUID somente no SQL Editor autorizado. Teste com autenticação em duas etapas antes de publicar.

Este SQL gerencia permissões de contas já confirmadas. Não cria contas, não envia convites, não inclui interface e não processa documentos ou pagamentos. O teste em PGlite simula campos do Supabase e não substitui a validação no projeto real. Execute node admin-baseline.test.mjs com @electric-sql/pglite instalado.

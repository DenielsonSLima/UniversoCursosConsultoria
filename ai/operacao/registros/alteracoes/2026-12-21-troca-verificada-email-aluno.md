# Correção do e-mail de acesso do aluno (rascunho)

- Acesso do gestor não apresenta confirmação antiga como sendo do novo endereço e não oferece senha temporária para endereço divergente.
- Correção explícita do primeiro acesso usa o coordenador e os bloqueios existentes, com releitura de cadastro e preflight de colisão.
- Aluno com sessão autenticada pode solicitar a troca para o endereço cadastrado no Perfil > Acesso e Google. A troca passa pela confirmação nativa do Supabase. O trigger de Auth existente reconcilia o login pelo mesmo UID; não troca senha ou matrícula.
- Quando o endereço está ocupado por outro UID, não há fusão, remoção ou transferência automática. O caso exige outro endereço disponível ou um procedimento de revisão com prova das duas identidades.
- O aluno sem acesso à caixa antiga também requer recuperação institucional separada. Não desabilitar Secure email change.
- Antes de publicar: verificar Secure email change habilitado, configurar o domínio de retorno já permitido e usar `VITE_STUDENT_VERIFIED_EMAIL_CHANGE=true` apenas após o teste end-to-end de ambos os links. Aplicar e validar as migrations primeiro.
- Testar com pessoas sintéticas: primeiro acesso elegível, cadastro alterado durante a correção, papel fora do polo, destinatário Google já registrado, as duas confirmações nativas, preservação de UID e senha, recuperação anterior inválida quando aplicável, reler perfil e fazer login com novo e-mail. Não salvar dados de produção como fixture.

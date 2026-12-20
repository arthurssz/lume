# Segurança — Lume

- Etapa 3 é **100% local e demo**: sem backend, sem contas, sem dados reais, sem segredos.
- Memória de cliente (perfil por telefone/nome e preferências) só é gravada com
  consentimento explícito no chat. Opt-out limpa preferências e registra apenas
  o mínimo para respeitar a recusa; “apaga minha memória” remove perfil e
  preferências do aparelho. Contato migrado de versões antigas fica com
  consentimento desconhecido e não é usado para reconhecer/personalizar.
- Reconhecimento de retorno não recita telefone, histórico nem preferências.
  Ainda assim, não há verificação de identidade: é demo local, proibido usar
  dados reais.
- Sugestões de aprendizado nunca entram na base sozinhas; exigem edição e
  aprovação humana no painel.
- Nunca coloque chaves/tokens em variáveis `VITE_*` (elas vão para o bundle público).
- `npm run lint` inclui `check:secrets`, que procura padrões comuns de segredo no repo.
- Dados locais ficam no `localStorage` do aparelho; use **Exportar JSON** / **Apagar
  dados locais** no painel do negócio.
- Antes de qualquer uso real (etapas futuras): autenticação, autorização por negócio,
  LGPD (base legal, consentimento, retenção, exclusão, canal do titular) e testes
  de ponta a ponta com contas reais são pré-requisitos — não opcionais.
- Encontrou algo? Como é um projeto de portfólio demo, abra uma issue no repositório sem incluir dados pessoais.

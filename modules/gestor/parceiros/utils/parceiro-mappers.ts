import { dateBrToDb, dateDbToBr } from './date-utils.ts';
import { ESTANCIA_LEGACY_POLO_ID, MATRIZ_POLO_ID, UUID_RE } from './parceiros.constants.ts';
import { uppercaseAlunoTextFields } from './aluno-formatters.ts';
import { normalizeTechnicalDocumentType } from '../../../shared/utils/technicalEnrollmentRequirements.ts';

const uniqueTruthy = <T,>(values: Array<T | null | undefined>) =>
  Array.from(new Set(values.filter(Boolean) as T[]));

export const normalizePartnerAccountType = (value?: string | null) => {
  const original = String(value || '').trim();
  if (!original) return null;

  const comparable = original
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase();

  if (comparable === 'CORRENTE') return 'CORRENTE';
  if (comparable === 'POUPANCA') return 'POUPANÇA';
  return original.toUpperCase();
};

const resolvePoloId = (data: any): string | null => {
  const directPoloId = data?.poloId || data?.polo_id;
  const normalizedPoloId = String(directPoloId || '').toLowerCase();
  if (
    normalizedPoloId
    && (
      UUID_RE.test(normalizedPoloId)
      || normalizedPoloId === MATRIZ_POLO_ID
      || normalizedPoloId === ESTANCIA_LEGACY_POLO_ID
    )
  ) return normalizedPoloId;
  if (data?.polo === 'matriz') return MATRIZ_POLO_ID;
  if (data?.polo === 'estancia') return ESTANCIA_LEGACY_POLO_ID;
  return null;
};

export const formatPoloNome = (polo: any, fallbackPoloId?: string | null) => {
  if (polo?.nome) {
    const cidadeUf = [polo.cidade, polo.estado || polo.uf].filter(Boolean).join('/');
    return cidadeUf ? `${polo.nome} - ${cidadeUf}` : polo.nome;
  }
  if (fallbackPoloId === MATRIZ_POLO_ID) return 'Matriz';
  if (fallbackPoloId === ESTANCIA_LEGACY_POLO_ID) return 'Polo Estância';
  return 'Geral (Todos os Polos)';
};

export const mapAlunoLookup = (row: any) => ({
  id: row.id,
  nome: row.nome,
  cpf: row.cpf_masked || null,
  email: null,
  status: row.status,
  poloId: row.polo_id,
  poloIds: row.polo_ids || [],
  tipo: 'Aluno',
  existingAluno: true,
  jaVinculadoPolo: Boolean(row.ja_vinculado_polo),
});

export function toCamel(s: any) {
  if (!s) return null;

  const poloNome = formatPoloNome(s.polos, s.polo_id);
  const categoria = Array.isArray(s.categoria) ? s.categoria[0] : s.categoria;
  const tipoParceria = Array.isArray(s.tipo_parceria) ? s.tipo_parceria[0] : s.tipo_parceria;

  const result = {
    id: s.id,
    tipo: s.tipo,
    nome: s.nome,
    nomeCompleto: s.nome,
    ...(s.tipo === 'PJ' ? { razaoSocial: s.nome, nomeFantasia: s.nome_fantasia || null } : {}),
    cpf: s.cpf_cnpj,
    cnpj: s.cpf_cnpj,
    email: s.email,
    matriculaAcesso: s.matricula_acesso,
    authUserId: s.auth_user_id || null,
    authLoginEmail: s.auth_login_email,
    primeiroAcessoInstitucionalPendente: s.primeiro_acesso_institucional_pendente,
    telefone: s.telefone,
    contato1: s.telefone,
    cep: s.cep,
    endereco: s.endereco,
    numero: s.numero,
    complemento: s.complemento,
    bairro: s.bairro,
    cidade: s.cidade,
    uf: s.uf,
    poloId: s.polo_id,
    polo: s.polo_id === MATRIZ_POLO_ID
      ? 'matriz'
      : (s.polo_id === ESTANCIA_LEGACY_POLO_ID ? 'estancia' : 'geral'),
    poloNome,
    status: s.status,
    observacao: s.observacao,
    foto: s.foto_url,
    dataNascimento: dateDbToBr(s.data_nascimento),
    sexo: s.sexo,
    racaCor: s.raca_cor,
    rg: s.rg,
    tipoDocumento: normalizeTechnicalDocumentType(s.tipo_documento),
    orgaoEmissor: s.orgao_emissor,
    rgUfEmissao: s.rg_uf_emissao,
    rgDataEmissao: dateDbToBr(s.rg_data_emissao),
    certidaoTipo: s.certidao_tipo,
    certidaoModelo: s.certidao_modelo,
    certidaoMatricula: s.certidao_matricula,
    certidaoTermo: s.certidao_termo,
    certidaoLivro: s.certidao_livro,
    certidaoFolha: s.certidao_folha,
    nacionalidade: s.nacionalidade,
    nacionalidadeCodigoIso3: s.nacionalidade_codigo_iso3,
    naturalidade: s.naturalidade,
    naturalidadeCodigoIbge: s.naturalidade_codigo_ibge
      ? String(s.naturalidade_codigo_ibge)
      : '',
    naturalidadeUf: s.naturalidade_uf,
    tituloEleitor: s.titulo_eleitor,
    tituloEleitorZona: s.titulo_eleitor_zona,
    tituloEleitorSecao: s.titulo_eleitor_secao,
    tituloEleitorDataEmissao: dateDbToBr(s.titulo_eleitor_data_emissao),
    tituloEleitorUf: s.titulo_eleitor_uf,
    reservista: s.reservista,
    nomeMae: s.nome_mae,
    nomePai: s.nome_pai,
    nomeSocial: s.nome_social,
    estadoCivil: s.estado_civil,
    pcd: s.pcd,
    pcdTipo: s.pcd_tipo,
    escolaridadeAnterior: s.escolaridade_anterior,
    instituicaoOrigem: s.instituicao_origem,
    anoConclusaoEnsinoMedio: s.ano_conclusao_ensino_medio,
    situacaoEnsinoMedio: s.situacao_ensino_medio,
    serieEnsinoMedioAtual: s.serie_ensino_medio_atual,
    escolaEnsinoMedio: s.escola_ensino_medio,
    anoPrevisaoConclusaoEnsinoMedio: s.ano_previsto_conclusao_ensino_medio,
    anoPrevistoConclusaoEnsinoMedio: s.ano_previsto_conclusao_ensino_medio,
    responsavelNome: s.responsavel_nome,
    responsavelCpf: s.responsavel_cpf,
    responsavelParentesco: s.responsavel_parentesco,
    responsavelTelefone: s.responsavel_telefone,
    responsavelEmail: s.responsavel_email,
    responsavelFinanceiro: s.responsavel_financeiro,
    responsavelCargo: s.responsavel_cargo,
    especialidade: s.especialidade,
    titulacao: s.titulacao,
    areaFormacao: s.area_formacao,
    registroProfissional: s.registro_profissional,
    numeroRegistro: s.numero_registro,
    instituicaoFormacao: s.instituicao_formacao,
    tipoVinculo: s.tipo_vinculo,
    chavePix: s.chave_pix,
    tipoChavePix: s.tipo_chave_pix || '',
    banco: s.banco,
    agencia: s.agencia,
    conta: s.conta,
    tipoConta: s.tipo_conta,
    tipoServico: s.tipo_servico,
    categoriaId: s.categoria_id,
    categoriaNome: categoria?.nome || null,
    tipoParceriaId: s.tipo_parceria_id,
    tipoParceriaNome: tipoParceria?.nome || s.tipo_convenio || null,
    classificacaoLegada: s.tipo_pj,
    tipoPj: categoria?.nome || s.tipo_pj,
    tipoConvenio: tipoParceria?.nome || s.tipo_convenio,
    aceitouTermosUso: s.aceitou_termos_uso,
    aceitouTermosUsoEm: s.aceitou_termos_uso_em,
    termosUsoVersao: s.termos_uso_versao,
    trocaSenhaObrigatoria: s.troca_senha_obrigatoria,
    senhaAtualizadaEm: s.senha_atualizada_em,
    senhaTemporariaPendente: s.senha_temporaria_pendente,
    senhaTemporariaEmitidaEm: s.senha_temporaria_emitida_em,
    senhaTemporariaEmissaoId: s.senha_temporaria_emissao_id,
    senhaTemporariaEmissaoIniciadaEm: s.senha_temporaria_emissao_iniciada_em,
    senhaTemporariaEmissaoSenhaAlteradaEm: s.senha_temporaria_emissao_senha_alterada_em,
    acessoStatus: s.acesso_status,
    acessoErro: s.acesso_erro,
    conviteEnviadoEm: s.convite_enviado_em,
    acessoAtivadoEm: s.acesso_ativado_em,
    poloIds: s.polo_ids || [],
    modalidadesAluno: s.modalidadesAluno || [],
    cursosAlunoIds: s.cursosAlunoIds || [],
    turmasAlunoIds: s.turmasAlunoIds || [],
    matriculasAluno: s.matriculasAluno || [],
    createdAt: s.created_at,
    updatedAt: s.updated_at
  };

  return s.tipo === 'Aluno' ? uppercaseAlunoTextFields(result) : result;
}

function mapInitialAccessState(source: any) {
  return {
    aceitou_termos_uso: source.aceitouTermosUso ?? source.aceitou_termos_uso ?? false,
    aceitou_termos_uso_em: source.aceitouTermosUsoEm || source.aceitou_termos_uso_em || null,
    termos_uso_versao: source.termosUsoVersao || source.termos_uso_versao || null,
    ...(Object.prototype.hasOwnProperty.call(source, 'trocaSenhaObrigatoria')
      || Object.prototype.hasOwnProperty.call(source, 'troca_senha_obrigatoria')
      ? {
        troca_senha_obrigatoria:
          source.trocaSenhaObrigatoria ?? source.troca_senha_obrigatoria ?? false,
      }
      : {}),
    ...(source.acessoStatus || source.acesso_status
      ? { acesso_status: source.acessoStatus || source.acesso_status }
      : {}),
    ...(Object.prototype.hasOwnProperty.call(source, 'acessoErro')
      || Object.prototype.hasOwnProperty.call(source, 'acesso_erro')
      ? { acesso_erro: source.acessoErro ?? source.acesso_erro ?? null }
      : {}),
  };
}

export function toSnake(c: any, operation: 'insert' | 'update' = 'insert') {
  if (!c) return null;

  const source = c.tipo === 'Aluno' ? uppercaseAlunoTextFields(c) : c;
  const documentType = normalizeTechnicalDocumentType(
    source.tipoDocumento || source.tipo_documento,
  );
  const nationality = source.nacionalidade || 'BRASILEIRA';
  const nationalityCode = source.nacionalidadeCodigoIso3
    || source.nacionalidade_codigo_iso3
    || (/^BRASILEIR(?:A|O(?:\s*\(A\))?)$/i.test(nationality.trim()) ? 'BRA' : null);

  const poloId = resolvePoloId(source);
  const poloIds = uniqueTruthy<string>([
    ...((Array.isArray(source.poloIds) ? source.poloIds : source.polo_ids) || []),
    poloId,
  ]);

  return {
    tipo: source.tipo,
    nome: source.nomeCompleto || source.nome,
    ...(source.tipo === 'PJ' && (Object.hasOwn(source, 'nomeFantasia') || Object.hasOwn(source, 'nome_fantasia'))
      ? { nome_fantasia: String(source.nomeFantasia ?? source.nome_fantasia ?? '').trim() || null }
      : {}),
    cpf_cnpj: source.cpf || source.cnpj || source.cpf_cnpj || null,
    email: source.email || null,
    telefone: source.contato1 || source.telefone || null,
    cep: source.cep || null,
    endereco: source.endereco || null,
    numero: source.numero || null,
    complemento: source.complemento || null,
    bairro: source.bairro || null,
    cidade: source.cidade || null,
    uf: source.uf || null,
    polo_id: poloId,
    status: source.status || 'ATIVO',
    observacao: source.observacao || null,
    foto_url: source.foto || null,
    data_nascimento: dateBrToDb(source.dataNascimento),
    sexo: source.sexo || null,
    raca_cor: source.racaCor || source.raca_cor || null,
    rg: source.rg || null,
    tipo_documento: documentType || null,
    orgao_emissor: source.orgaoEmissor || null,
    rg_uf_emissao: source.rgUfEmissao || null,
    rg_data_emissao: dateBrToDb(source.rgDataEmissao),
    certidao_tipo: source.certidaoTipo || source.certidao_tipo || null,
    certidao_modelo: source.certidaoModelo || source.certidao_modelo || null,
    certidao_matricula: source.certidaoMatricula || source.certidao_matricula || null,
    certidao_termo: source.certidaoTermo || source.certidao_termo || null,
    certidao_livro: source.certidaoLivro || source.certidao_livro || null,
    certidao_folha: source.certidaoFolha || source.certidao_folha || null,
    nacionalidade: nationality,
    nacionalidade_codigo_iso3: nationalityCode,
    naturalidade: source.naturalidade || null,
    naturalidade_codigo_ibge:
      source.naturalidadeCodigoIbge || source.naturalidade_codigo_ibge
        ? Number(source.naturalidadeCodigoIbge || source.naturalidade_codigo_ibge)
        : null,
    naturalidade_uf: source.naturalidadeUf || source.naturalidade_uf || null,
    titulo_eleitor: source.tituloEleitor || null,
    titulo_eleitor_zona: source.tituloEleitorZona || source.titulo_eleitor_zona || null,
    titulo_eleitor_secao: source.tituloEleitorSecao || source.titulo_eleitor_secao || null,
    titulo_eleitor_data_emissao: dateBrToDb(
      source.tituloEleitorDataEmissao || source.titulo_eleitor_data_emissao,
    ),
    titulo_eleitor_uf: source.tituloEleitorUf || source.titulo_eleitor_uf || null,
    reservista: source.reservista || null,
    nome_mae: source.nomeMae || null,
    nome_pai: source.nomePai || null,
    nome_social: source.nomeSocial || null,
    estado_civil: source.estadoCivil || null,
    pcd: source.pcd || false,
    pcd_tipo: source.pcdTipo || null,
    escolaridade_anterior: source.escolaridadeAnterior || null,
    instituicao_origem: source.instituicaoOrigem || null,
    ano_conclusao_ensino_medio: source.anoConclusaoEnsinoMedio || null,
    situacao_ensino_medio: source.situacaoEnsinoMedio || null,
    serie_ensino_medio_atual: source.serieEnsinoMedioAtual || null,
    escola_ensino_medio: source.escolaEnsinoMedio || null,
    ano_previsto_conclusao_ensino_medio: source.anoPrevisaoConclusaoEnsinoMedio || source.anoPrevistoConclusaoEnsinoMedio || null,
    responsavel_nome: source.responsavelNome || null,
    responsavel_cpf: source.responsavelCpf || null,
    responsavel_parentesco: source.responsavelParentesco || null,
    responsavel_telefone: source.responsavelTelefone || null,
    responsavel_email: source.responsavelEmail || null,
    responsavel_financeiro: source.responsavelFinanceiro || false,
    responsavel_cargo: source.responsavelCargo || null,
    especialidade: source.especialidade || null,
    titulacao: source.titulacao || null,
    area_formacao: source.areaFormacao || null,
    registro_profissional: source.registroProfissional || null,
    numero_registro: source.numeroRegistro || null,
    instituicao_formacao: source.instituicaoFormacao || null,
    tipo_vinculo: source.tipoVinculo || null,
    chave_pix: source.chavePix || null,
    ...(Object.hasOwn(source, 'tipoChavePix') || Object.hasOwn(source, 'tipo_chave_pix')
      ? { tipo_chave_pix: source.tipoChavePix || source.tipo_chave_pix || null }
      : {}),
    banco: source.banco || null,
    agencia: source.agencia || null,
    conta: source.conta || null,
    tipo_conta: normalizePartnerAccountType(source.tipoConta),
    tipo_servico: source.tipoServico || null,
    categoria_id: source.categoriaId || source.categoria_id || null,
    tipo_parceria_id: source.tipoParceriaId || source.tipo_parceria_id || null,
    tipo_pj: source.tipoPj || null,
    tipo_convenio: source.tipoConvenio || null,
    ...(operation === 'insert' ? mapInitialAccessState(source) : {}),
    polo_ids: poloIds,
  };
}

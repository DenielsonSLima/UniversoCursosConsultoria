// File: modules/gestor/parceiros/parceiros.service.ts

import { supabase } from '../../../lib/supabase';
import { portalActivationService } from './portal-activation.service';
import { errorMessage } from './utils/file-utils';
import { profilePhotoReference } from '../../../lib/profile-photo-transport';
import { mapAlunoLookup, toCamel, toSnake } from './utils/parceiro-mappers';
import { validateAlunoProfessorIdentity } from './utils/parceiro-validators';
import { parceirosMatriculasService } from './parceiros-matriculas.service';
import { documentosAlunoService } from './documentos-aluno.service';
import { academicosService } from '../configuracoes/academicos/academicos.service';
import { comparePrimaryEnrollments, formatAcademicEnrollment } from './utils/aluno-primary-enrollment';
import { createPartnerEmailUpdater } from './partner-email-update';

const ensureProfessorInstitutionalAccess = async (partner: any) => {
  if (partner?.tipo !== 'Professor' || !partner?.id) return partner;

  try {
    const result = await portalActivationService.ensureProfessorAccess(partner.id);
    return {
      ...partner,
      authUserId: result.userId || partner.authUserId || null,
      professorAccessInviteSent: Boolean(result.inviteSent),
      institutionalProfileLinked: Boolean(result.profileLinked),
      institutionalAccessPending: Boolean(result.institutionalAccessPending),
      institutionalProfileLinkState: result.profileLinkState || null,
      institutionalProfileLinkMessage: result.message || null,
      institutionalProfileLinkError: null,
    };
  } catch (error) {
    return {
      ...partner,
      institutionalProfileLinked: false,
      institutionalProfileLinkState: null,
      institutionalProfileLinkMessage: null,
      institutionalProfileLinkError: error instanceof Error
        ? error.message
        : 'Não foi possível preparar o vínculo de acesso institucional.',
    };
  }
};

const updatePartnerEmail = createPartnerEmailUpdater({
  getCurrent: async id => {
    const current = await parceirosService.getById(id);
    if (!current) throw new Error('O cadastro não foi encontrado para conferir o e-mail.');
    return current;
  },
  checkEmailConflict: async (id, email) => {
    const { data, error } = await supabase.rpc('portal_check_student_login_email', { p_partner_id: id, p_email: email });
    if (error || !data || typeof data !== 'object') throw new Error('Não foi possível conferir se o e-mail já está em uso. Nenhum dado foi alterado.');
    if (data.status === 'available') return;
    if (data.status === 'student_conflict' && typeof data.studentName === 'string' && data.studentName.trim()) {
      throw new Error(`Este e-mail já está em uso no cadastro de ${data.studentName}. Nenhum dado foi alterado.`);
    }
    if (data.status === 'occupied' || data.status === 'student_conflict') {
      throw new Error('Este e-mail já está em uso em outra conta. Nenhum dado foi alterado.');
    }
    throw new Error('Não foi possível confirmar a disponibilidade do e-mail. Nenhum dado foi alterado.');
  },
  getIdentity: id => portalActivationService.getPartnerGoogleIdentityStatus(id),
  correct: payload => portalActivationService.correctPartnerEmail(payload),
  save: async (id, data, omitEmail) => {
    const dbData = toSnake(data, 'update');
    if (omitEmail) delete dbData.email;
    const { data: updated, error } = await supabase.from('parceiros').update(dbData).eq('id', id).select().single();
    if (error) throw error;
    const partner = toCamel(updated);
    if (!partner) throw new Error('A atualização do cadastro não foi confirmada.');
    return partner;
  },
  ensureStudent: (partnerId, email) => portalActivationService.ensureStudentAccess({ partnerId, email }),
  ensureProfessor: ensureProfessorInstitutionalAccess,
});

export const parceirosService = {
  async getAll(tipo?: string, filters?: { poloId?: string; includeGlobal?: boolean }) {
    let query = supabase
      .from('parceiros')
      .select('*, polos(nome,cidade,estado), categoria:categorias!parceiros_categoria_id_fkey(id,nome,status), tipo_parceria:tipos_parceria!parceiros_tipo_parceria_id_fkey(id,nome,status)');
    let filterTipo: string | null = null;
    
    if (tipo && tipo !== 'todos') {
      filterTipo = tipo;
      if (tipo === 'professores') filterTipo = 'Professor';
      if (tipo === 'alunos') filterTipo = 'Aluno';
      if (tipo === 'pj') filterTipo = 'PJ';
      if (tipo === 'pf') filterTipo = 'PF';
      query = query.eq('tipo', filterTipo);
    }

    if (filters?.poloId && filters.poloId !== 'todos') {
      const scopedFilter = `polo_id.eq.${filters.poloId},polo_ids.cs.{${filters.poloId}}`;
      if (filters.includeGlobal && filterTipo !== 'Aluno') {
        query = filterTipo
          ? query.or(`${scopedFilter},polo_id.is.null`)
          : query.or(`${scopedFilter},and(polo_id.is.null,tipo.neq.Aluno)`);
      } else if (filterTipo === 'PJ') {
        query = query.or(`${scopedFilter},polo_id.is.null`);
      } else if (!filterTipo) {
        query = query.or(`${scopedFilter},and(polo_id.is.null,tipo.eq.PJ)`);
      } else {
        query = query.or(scopedFilter);
      }
    }
    
    const { data, error } = await query.order('nome', { ascending: true });
    
    if (error) {
      console.error('Erro ao buscar parceiros:', error);
      throw error;
    }
    
    const partners = (data || []).map(toCamel);
    const alunoIds = partners.filter((partner) => partner?.tipo === 'Aluno').map((partner) => partner.id).filter(Boolean);
    let enrichedPartners = partners;

    if (alunoIds.length > 0) {
      const [{ data: matriculas, error: matriculasError }, academicConfig] = await Promise.all([
        supabase
          .from('matriculas')
          .select('id, aluno_id, turma_id, status, data_matricula, turmas(id, nome, polo_id, curso_id, cursos(id, nome, modalidade))')
          .in('aluno_id', alunoIds),
        academicosService.getConfigsStrict(),
      ]);

      if (matriculasError) {
        console.error('Erro ao buscar modalidades dos alunos:', matriculasError);
        throw matriculasError;
      }

      const alunoCursos = new Map<string, {
        modalidades: Set<string>;
        cursos: Set<string>;
        turmas: Set<string>;
        matriculas: Array<{
          id: string;
          poloId: string | null;
          numero: string | null;
          turmaId: string;
          turmaNome: string;
          cursoId: string;
          cursoNome: string;
          modalidade: string;
          status: string;
          dataMatricula: string | null;
        }>;
      }>();

      (matriculas || []).forEach((matricula: any) => {
        const status = String(matricula.status || '').toUpperCase();
        const isVinculoAtual = !['CANCELADO', 'CANCELADA', 'DESISTENTE'].includes(status);

        const turma = Array.isArray(matricula.turmas) ? matricula.turmas[0] : matricula.turmas;
        const curso = turma && (Array.isArray(turma.cursos) ? turma.cursos[0] : turma.cursos);
        if (!matricula.aluno_id || !matricula.id) return;

        const current = alunoCursos.get(matricula.aluno_id) || {
          modalidades: new Set<string>(),
          cursos: new Set<string>(),
          turmas: new Set<string>(),
          matriculas: [],
        };

        if (isVinculoAtual) {
          if (curso?.modalidade) current.modalidades.add(String(curso.modalidade).toUpperCase());
          if (curso?.id) current.cursos.add(curso.id);
          if (matricula.turma_id) current.turmas.add(matricula.turma_id);
        }
        current.matriculas.push({
          id: matricula.id,
          poloId: turma?.polo_id || null,
          numero: formatAcademicEnrollment(matricula, academicConfig),
          turmaId: matricula.turma_id || turma?.id || '',
          turmaNome: turma?.nome || 'Turma sem nome',
          cursoId: curso?.id || '',
          cursoNome: curso?.nome || 'Curso não informado',
          modalidade: curso?.modalidade || '',
          status,
          dataMatricula: matricula.data_matricula || null,
        });
        alunoCursos.set(matricula.aluno_id, current);
      });

      enrichedPartners = partners.map((partner) => {
        const alunoInfo = alunoCursos.get(partner.id);
        if (!alunoInfo) return partner;
        const matriculasAluno = [...alunoInfo.matriculas].sort(comparePrimaryEnrollments);

        return {
          ...partner,
          modalidadesAluno: Array.from(alunoInfo.modalidades),
          cursosAlunoIds: Array.from(alunoInfo.cursos),
          turmasAlunoIds: Array.from(alunoInfo.turmas),
          matriculasAluno,
          matriculaPrincipal: matriculasAluno[0] || null,
        };
      });
    }

    try {
      const emailStatuses = await portalActivationService.getPartnerEmailStatuses(
        enrichedPartners.map((partner) => partner.id).filter(Boolean),
      );
      const statusByPartnerId = new Map(emailStatuses.map((status) => [status.partnerId, status]));

      return enrichedPartners.map((partner) => {
        const emailStatus = statusByPartnerId.get(partner.id);
        return emailStatus
          ? {
              ...partner,
              emailConfirmationStatus: emailStatus.status,
              authUserExists: emailStatus.authUserExists,
              emailConfirmed: emailStatus.emailConfirmed,
              emailValidatedByManager: emailStatus.emailValidatedByManager,
            }
          : partner;
      });
    } catch (statusError) {
      console.warn('Não foi possível consultar a confirmação dos e-mails:', statusError);
      return enrichedPartners.map((partner) => ({
        ...partner,
        emailConfirmationStatus: partner.email ? 'unknown' : 'no_email',
      }));
    }
  },

  async getById(id: string) {
    const { data, error } = await supabase
      .from('parceiros')
      .select('*, polos(nome), categoria:categorias!parceiros_categoria_id_fkey(id,nome,status), tipo_parceria:tipos_parceria!parceiros_tipo_parceria_id_fkey(id,nome,status)')
      .eq('id', id)
      .single();
      
    if (error) {
      console.error('Erro ao buscar parceiro por id:', error);
      throw error;
    }
    
    return toCamel(data);
  },

  async create(data: any) {
    validateAlunoProfessorIdentity(data, {
      requireAlunoCpf: true,
      requireProfessorCpf: true,
    });
    if (data?.tipo === 'Aluno') {
      const existingAluno = await this.findAlunoParaVinculo(data.cpf || data.cpf_cnpj || data.email);
      if (existingAluno) return existingAluno;
    }

    const dbData = toSnake(data);
    const { data: inserted, error } = await supabase
      .from('parceiros')
      .insert(dbData)
      .select()
      .single();
      
    if (error) {
      if (data?.tipo === 'Aluno') {
        const existingAluno = await this.findAlunoParaVinculo(data.cpf || data.cpf_cnpj || data.email);
        if (existingAluno) return existingAluno;
      }
      console.error('Erro ao criar parceiro:', error);
      throw error;
    }
    
    return ensureProfessorInstitutionalAccess(toCamel(inserted));
  },

  async repairPendingStudentLoginEmail(id: string, email: string) {
    return updatePartnerEmail(id, { id, email }, { repairOnly: true });
  },

  async update(id: string, data: any) {
    validateAlunoProfessorIdentity(data);
    return updatePartnerEmail(id, data);
  },

  async uploadProfilePhoto(profileId: string, _currentProfile: any, file: File) {
    if (!profileId) {
      throw new Error('Perfil não identificado para atualizar a foto.');
    }

    const extensions: Record<string, string> = {
      'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp',
    };
    if (!extensions[file.type]) {
      throw new Error('Envie uma imagem em JPG, PNG ou WEBP.');
    }
    if (file.size <= 0 || file.size > 5 * 1024 * 1024) {
      throw new Error('A foto deve ter até 5 MB.');
    }

    const filePath = `${profileId}/perfil/${crypto.randomUUID()}.${extensions[file.type]}`;
    const { data, error: uploadError } = await supabase.storage
      .from('fotos-perfil')
      .upload(filePath, file, {
        cacheControl: '300',
        contentType: file.type,
        upsert: false,
      });

    if (uploadError) {
      console.error('Erro no upload da foto do perfil:', uploadError);
      throw new Error(errorMessage(uploadError, 'Não foi possível enviar a foto para o storage'));
    }

    if (!data?.path) {
      throw new Error('Foto enviada, mas o storage não retornou o caminho do arquivo.');
    }

    const reference = profilePhotoReference(data.path);
    const { data: updatedPhoto, error: photoUpdateError } = await supabase
      .from('parceiros')
      .update({ foto_url: reference })
      .eq('id', profileId)
      .select('foto_url')
      .maybeSingle();

    if (photoUpdateError) {
      console.error('Erro ao atualizar foto do perfil:', photoUpdateError);
      throw new Error(errorMessage(photoUpdateError, 'Foto enviada, mas não foi possível atualizar foto_url'));
    }

    if (!updatedPhoto) {
      throw new Error('Foto enviada, mas nenhum cadastro foi atualizado. Verifique se o perfil existe e se o usuário tem permissão para alterar este cadastro.');
    }

    if (!updatedPhoto.foto_url || updatedPhoto.foto_url.startsWith('profile-photo://')) {
      throw new Error('Foto salva, mas não foi possível autorizar sua visualização. Atualize o perfil.');
    }
    return updatedPhoto.foto_url;
  },

  async delete(id: string) {
    return portalActivationService.deletePartner(id);
  },

  ...documentosAlunoService,

  ...parceirosMatriculasService,

  async getPolos() {
    const { data, error } = await supabase
      .from('polos')
      .select('*')
      .in('status', ['ativo', 'ATIVO'])
      .order('nome', { ascending: true });
    if (error) {
      console.error('Erro ao buscar polos:', error);
      throw error;
    }
    return data || [];
  },

  async findAlunoParaVinculo(identifier?: string | null) {
    const value = String(identifier || '').trim();
    if (!value) return null;

    const { data, error } = await supabase.rpc('buscar_aluno_global_para_vinculo', {
      p_identifier: value,
    });

    if (error) {
      console.error('Erro ao localizar aluno para vínculo:', error);
      return null;
    }

    const first = Array.isArray(data) ? data[0] : null;
    return first ? mapAlunoLookup(first) : null;
  },

  async getKpis() {
    const { data, error } = await supabase.rpc('get_parceiros_kpis');
    if (error) {
      console.error('Erro ao buscar KPIs dos parceiros:', error);
      throw error;
    }
    const kpi = data && data[0] ? data[0] : { 
      total_parceiros: 0, 
      total_parceiros_ativos: 0,
      total_alunos: 0, 
      total_alunos_ativos: 0, 
      total_alunos_inativos: 0, 
      total_professores: 0, 
      total_professores_ativos: 0, 
      total_professores_inativos: 0 
    };
    return {
      totalParceiros: Number(kpi.total_parceiros),
      totalParceirosAtivos: Number(kpi.total_parceiros_ativos),
      totalAlunosVinculados: Number(kpi.total_alunos),
      totalAlunosAtivos: Number(kpi.total_alunos_ativos),
      totalAlunosInativos: Number(kpi.total_alunos_inativos),
      totalProfessoresVinculados: Number(kpi.total_professores),
      totalProfessoresAtivos: Number(kpi.total_professores_ativos),
      totalProfessoresInativos: Number(kpi.total_professores_inativos)
    };
  }
};

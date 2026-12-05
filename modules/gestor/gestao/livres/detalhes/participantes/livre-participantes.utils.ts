import { LIMITE_PARTICIPANTES, type LinhaParticipanteLivre } from './livre-participantes.types.ts';

export const ocultarCpf = (cpf: string | null): string => {
  const digits = (cpf || '').replace(/\D/g, '');
  return digits.length === 11 ? '***.***.***-' + digits.slice(-2) : '';
};

export function lerListaParticipantes(texto: string): {
  linhas: LinhaParticipanteLivre[];
  erro: string;
} {
  const lines = texto.split(/\r?\n/).map((content, index) => ({
    content,
    lineNumber: index + 1,
  })).filter(line => line.content.trim());

  const separator = lines[0]?.content.includes('\t') ? '\t' : ';';
  const hasHeader = /^nome(?: completo)?[\t;]\s*cpf$/i.test(lines[0]?.content.trim() || '');
  const content = hasHeader ? lines.slice(1) : lines;
  if (!content.length) return { linhas: [], erro: 'Informe ao menos um participante.' };
  if (content.length > LIMITE_PARTICIPANTES) {
    return { linhas: [], erro: 'A lista aceita até ' + LIMITE_PARTICIPANTES + ' participantes por vez.' };
  }

  const linhas: LinhaParticipanteLivre[] = [];
  for (const line of content) {
    const parts = line.content.split(separator);
    const nome = parts[0].trim();
    if (parts.length !== 2 || !nome) {
      return { linhas: [], erro: 'Confira a linha ' + line.lineNumber + ' e use o formato Nome completo;CPF.' };
    }
    linhas.push({
      participante: { nome, cpf: parts[1].trim() },
      nomeExibicao: nome,
      linhaOrigem: line.lineNumber,
    });
  }

  return { linhas, erro: '' };
}

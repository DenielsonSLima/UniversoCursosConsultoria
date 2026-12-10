import { jsPDF } from 'jspdf';

export function createDemoCertificate(participant: string): Blob {
  const pdf = new jsPDF({ orientation: 'landscape', format: 'a5', unit: 'mm' });
  pdf.setProperties({ title: 'Velho Chico Run 2026 | Certificado de demonstração' });

  pdf.setFillColor('#f8f8f2');
  pdf.rect(0, 0, 210, 148, 'F');
  pdf.setFillColor('#122142');
  pdf.rect(0, 0, 210, 35, 'F');
  pdf.setFillColor('#25ac9c');
  pdf.rect(0, 35, 210, 1.5, 'F');
  pdf.setTextColor('#ffffff');
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(19);
  pdf.text('Velho Chico Run 2026', 105, 16, { align: 'center' });
  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(10);
  pdf.text('2ª edição  ·  Propriá, Sergipe', 105, 25, { align: 'center' });

  pdf.setFont('helvetica', 'bold');
  pdf.setTextColor('#0e6b61');
  pdf.setFontSize(10);
  pdf.text('CERTIFICADO DE PARTICIPAÇÃO', 105, 58, { align: 'center' });
  pdf.setTextColor('#122142');
  pdf.setFontSize(29);
  pdf.text(participant, 105, 77, { align: 'center' });
  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(11);
  pdf.text('Amostra da experiência de consulta e download do evento.', 105, 91, { align: 'center' });
  pdf.text('Universo Cursos e Consultoria  ·  Polo Propriá', 105, 99, { align: 'center' });

  pdf.setDrawColor('#c2d5d0');
  pdf.line(35, 114, 175, 114);
  pdf.setTextColor('#963e24');
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(12);
  pdf.text('DEMONSTRAÇÃO · SEM VALIDADE', 105, 126, { align: 'center' });

  return pdf.output('blob');
}

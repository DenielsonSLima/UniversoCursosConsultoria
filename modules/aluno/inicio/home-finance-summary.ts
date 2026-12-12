type HomeReceivable = {
  status: string | null;
  data_vencimento: string | null;
  descricao?: string | null;
  valor: string | number | null;
  student_banese_payment_under_review?: boolean;
};

export function summarizeHomeReceivables(rows: HomeReceivable[], today = new Date()) {
  const dayStart = new Date(today);
  dayStart.setHours(0, 0, 0, 0);
  const openItems = rows.filter(row =>
    !row.student_banese_payment_under_review &&
    ['PENDENTE', 'VENCIDO'].includes(String(row.status || '').toUpperCase())
  );
  const dueDate = (row: HomeReceivable) => row.data_vencimento ? new Date(`${row.data_vencimento}T00:00:00`) : null;
  const overdue = openItems.filter(row => {
    const due = dueDate(row);
    return String(row.status || '').toUpperCase() === 'VENCIDO' || (due && due < dayStart);
  });
  const nextPayment = openItems.find(row => {
    const due = dueDate(row);
    return due && due >= dayStart;
  }) || openItems[0] || null;
  const sum = (items: HomeReceivable[]) => items.reduce((total, row) => total + Number(row.valor || 0), 0);
  return {
    nextPayment, overdueCount: overdue.length, overdueTotal: sum(overdue), openTotal: sum(openItems),
    reviewCount: rows.filter(row => row.student_banese_payment_under_review).length,
  };
}

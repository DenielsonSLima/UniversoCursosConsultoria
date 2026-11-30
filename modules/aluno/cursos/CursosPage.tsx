import React, { useEffect, useState } from 'react';
import { EadCertificatePdfView, useEadCertificatePdf } from '../../gestor/secretaria/certificados/useEadCertificatePdf';
import { defaultEadCheckoutMethod, resolveEadCheckoutOptions } from './eadCheckoutOptions';
import CourseCatalogView from './components/CourseCatalogView';
import EadCourseRoom from './components/EadCourseRoom';
import { useAlunoCoursesCatalog } from './hooks/useAlunoCoursesCatalog';
import { useCourseCheckout } from './hooks/useCourseCheckout';
import { useEadLearning } from './hooks/useEadLearning';
import type { CursosPageProps } from './cursosPage.types';
import { hasEadAccess } from './cursosPage.utils';
import { getAlunoCertificateActions } from './eadCertificateModel';
import { useEadCertificateDelivery } from './hooks/useEadCertificateDelivery';
import { AlunoCertificateModelStatus } from './components/AlunoCertificateModelStatus';

const CursosPage: React.FC<CursosPageProps> = ({
  alunoId,
  initialCourseId,
  onExitCourse,
  onRequireTechnicalProfile,
  onOpenEnrollment,
}) => {
  const catalog = useAlunoCoursesCatalog(alunoId);
  const {
    queryClient,
    hasAlunoContext,
    courses,
    invalidateStudentCourseAccess,
    loadingTechnicalEnrollmentProfile,
    technicalEnrollmentMissingFields,
    setActiveTab,
  } = catalog;
  const selectedCourseOwnerId = alunoId || '';
  const [selectedCourseContext, setSelectedCourseContext] = useState<{
    alunoId: string;
    course: any;
  } | null>(null);
  const selectedCourse = selectedCourseContext?.alunoId === selectedCourseOwnerId
    ? selectedCourseContext.course
    : null;
  const setSelectedCourse = React.useCallback((course: any | null) => {
    setSelectedCourseContext(course ? { alunoId: selectedCourseOwnerId, course } : null);
  }, [selectedCourseOwnerId]);
  const [selectedTurmaByCourse, setSelectedTurmaByCourse] = useState<Record<string, string>>({});
  const initialCheckoutCourseRef = React.useRef<string | null>(null);

  useEffect(() => {
    setSelectedCourseContext(null);
    initialCheckoutCourseRef.current = null;
  }, [selectedCourseOwnerId]);

  const checkout = useCourseCheckout({
    alunoId,
    hasAlunoContext,
    queryClient,
    loadingTechnicalEnrollmentProfile,
    technicalEnrollmentMissingFields,
    invalidateStudentCourseAccess,
  });
  const {
    eadCheckoutReview,
    setEadCheckoutReview,
    setEadPaymentMethod,
    setEadInstallments,
  } = checkout;

  const eadLearning = useEadLearning({ alunoId, hasAlunoContext, selectedCourse, queryClient });
  const {
    activeLearningTab,
    setActiveLearningTab,
    quizError,
    flushActivityAnswerDrafts,
    showCompletedLessons,
    setShowCompletedLessons,
    conteudos,
    summary,
    quizPassed,
    progressPercent,
    completedAtDate,
    startedAtDate,
    completedLessonCount,
    alunoCertificado,
    certificateStatusTitle,
    certificateStatusMessage,
    eadCertificateModel,
    certificateModelLoading,
    certificateModelError,
    retryCertificateModel,
    isProgressReady,
    isProgressLoading,
    isProgressRefreshing,
    progressQueryError,
    retryProgress,
    isUpdatingProgress,
  } = eadLearning;
  const certificateModelUnavailable = certificateModelLoading || Boolean(certificateModelError);
  const delivery = useEadCertificateDelivery(alunoId, alunoCertificado?.id, alunoCertificado?.codigo_validacao || undefined,
    Boolean(alunoCertificado && isProgressReady));
  const certificatePdf = useEadCertificatePdf(alunoCertificado || null, eadCertificateModel,
    Boolean(alunoCertificado && !certificateModelUnavailable && delivery.allowed));
  const certificateActions = getAlunoCertificateActions({
    hasCertificate: Boolean(alunoCertificado), modelLoading: certificateModelLoading || delivery.loading || delivery.checking,
    modelError: certificateModelError || delivery.message, pdfReady: certificatePdf.ready,
    pdfLoading: certificatePdf.loading, pdfError: certificatePdf.error, printing: certificatePdf.printing,
  });
  const downloadCertificatePdf = async () => { if (await delivery.authorizeFresh()) certificatePdf.download(); };
  const printCertificate = async () => { if (await delivery.authorizeFresh()) await certificatePdf.print(); };


  useEffect(() => {
    if (!initialCourseId || courses.length === 0) return;
    const course = courses.find(item => item.id === initialCourseId);
    if (!course) return;

    const modality = String(course.modalidade || '').toUpperCase();
    if (modality === 'EAD') {
      setActiveTab('ead');
      if (hasEadAccess(course)) {
        if (selectedCourse?.id !== initialCourseId) setSelectedCourse(course);
        return;
      }
      if (initialCheckoutCourseRef.current !== initialCourseId && eadCheckoutReview?.course?.id !== initialCourseId) {
        const options = resolveEadCheckoutOptions(course);
        const initialMethod = defaultEadCheckoutMethod(options);
        setEadPaymentMethod(initialMethod);
        setEadInstallments(initialMethod === 'CREDIT_CARD' ? options.parcelasPadrao : 1);
        setEadCheckoutReview({ course });
        initialCheckoutCourseRef.current = initialCourseId;
      }
      return;
    }

    if (modality === 'LIVRE') setActiveTab('live');
    if (modality === 'ESPECIALIZACAO') setActiveTab('especializacao');
    if (modality === 'TECNICO') setActiveTab('tecnico');
  }, [courses, eadCheckoutReview?.course?.id, initialCourseId, selectedCourse?.id, setSelectedCourse]);

  useEffect(() => {
    if (!selectedCourse?.id || courses.length === 0) return;
    const updatedCourse = courses.find(item => item.id === selectedCourse.id);
    if (updatedCourse && String(updatedCourse.modalidade || '').toUpperCase() === 'EAD'
      && !hasEadAccess(updatedCourse)) {
      setSelectedCourse(null);
      return;
    }
    if (updatedCourse && updatedCourse !== selectedCourse) {
      setSelectedCourse(updatedCourse);
    }
  }, [courses, selectedCourse, setSelectedCourse]);

  const renderCertificatePdfSource = () => certificatePdf.source;
  const renderCertificatePreview = () => {
    if (!alunoCertificado) return null;
    if (delivery.message) return <p role="alert" className="mt-5 rounded-xl bg-amber-50 p-4 text-sm text-amber-800">{delivery.message}</p>;
    if (delivery.loading) return <p role="status" className="mt-5 text-sm text-slate-500">Conferindo a liberação do certificado...</p>;
    if (certificateModelUnavailable) return (
      <AlunoCertificateModelStatus error={certificateModelError} loading={certificateModelLoading}
        retry={retryCertificateModel} />
    );
    return <div className="mt-5"><EadCertificatePdfView {...certificatePdf} /></div>;
  };

  const closeSelectedCourse = async () => {
    if (isUpdatingProgress) return;
    if (!await flushActivityAnswerDrafts()) return;
    setSelectedCourse(null);
    onExitCourse?.();
  };

  if (selectedCourse) {
    const learningView = {
      ...eadLearning,
      selectedCourse,
      certificateActions,
      printCertificate,
      downloadCertificatePdf,
      renderCertificatePreview,
    };

    return (
      <EadCourseRoom view={{
        selectedCourse,
        alunoCertificado,
        startedAtDate,
        completedAtDate,
        quizPassed,
        showCompletedLessons,
        renderCertificatePdfSource,
        closeSelectedCourse,
        setActiveLearningTab,
        setShowCompletedLessons,
        summary,
        certificateStatusTitle,
        certificateStatusMessage,
        printCertificate,
        downloadCertificatePdf,
        certificateActions,
        renderCertificatePreview,
        progressPercent,
        completedLessonCount,
        conteudos,
        activeLearningTab,
        isProgressReady,
        isProgressLoading,
        isProgressRefreshing,
        progressQueryError,
        retryProgress,
        progressMutationError: quizError,
        isUpdatingProgress,
        learningView,
      }} />
    );
  }

  return (
    <CourseCatalogView alunoId={alunoId} view={{
      ...catalog,
      ...checkout,
      onRequireTechnicalProfile,
      selectedTurmaByCourse,
      setSelectedTurmaByCourse,
      setSelectedCourse,
      onOpenEnrollment,
    }} />
  );
};

export default CursosPage;


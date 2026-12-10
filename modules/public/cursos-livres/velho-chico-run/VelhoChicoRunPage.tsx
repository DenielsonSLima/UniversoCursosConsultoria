import { useEffect, useRef, useState, type ElementRef, type FormEvent } from 'react';
import { ArrowDown, ArrowDownToLine, ArrowRight, ArrowUpRight, CalendarDays, Clock3, FileCheck2, Instagram, MapPin, X } from 'lucide-react';
import { Link } from 'react-router';
import TurnstileWidget from '../../../shared/auth/TurnstileWidget';
import PdfPagePreview from '../../../shared/pdf/PdfPagePreview';
import { downloadPdfBlob } from '../../../shared/pdf/download-pdf-blob';
import { formatCpf, isValidCpf, onlyDigits } from '../../../shared/utils/identityValidation';
import eventLogo from './velho-chico-marca.png';
import racePhoto from './velho-chico-pelotao.webp';
import riverPhoto from './rio-sao-francisco-propria.webp';
import { fetchRaceCertificate } from './velho-chico-certificate.service';
import './velho-chico-run.css';

const demo = { firstName: 'Ana', cpf: '000.000.000-00', participant: 'Ana Exemplo' };
const normalizeName = (name: string) => name.trim().normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
type Certificate = { blob: Blob; pageRatios: string[] };
const eventInstagram = 'https://www.instagram.com/velhochicorun/';
const distances = [
  { distance: '2,5', label: 'Percurso recreativo', detail: 'Uma distância para estrear na corrida de rua e curtir a prova.' },
  { distance: '5', label: 'Percurso intermediário', detail: 'Uma prova para quem já corre e quer desafiar o próprio ritmo.' },
  { distance: '10', label: 'Percurso longo', detail: 'A maior distância da edição, para quem busca um desafio de resistência.' },
];

function EventDetails() {
  return (
    <section id="sobre-a-prova" className="vcr-shell vcr-about" aria-labelledby="vcr-about-title">
      <div className="vcr-about-intro">
        <div>
          <p className="vcr-kicker">Sobre a prova</p>
          <h2 id="vcr-about-title">Às margens do<br /> São Francisco.</h2>
          <p className="vcr-about-description">A segunda edição reuniu corredores e famílias em Propriá, no Baixo São Francisco. A prova teve como cenário o rio e a Ponte de Integração Sergipe–Alagoas.</p>
          <a className="vcr-about-link" href={eventInstagram} target="_blank" rel="noopener noreferrer"><Instagram size={16} aria-hidden="true" /> Instagram da Velho Chico Run <ArrowUpRight size={16} aria-hidden="true" /></a>
        </div>
        <figure className="vcr-river">
          <img src={riverPhoto} alt="Rio São Francisco próximo a Propriá, com a cidade no horizonte" width="1600" height="1200" loading="lazy" />
          <figcaption><a href="https://commons.wikimedia.org/wiki/File:Rio_S%C3%A3o_Francisco.JPG">LeRoc / Wikimedia Commons</a> · <a href="https://creativecommons.org/licenses/by-sa/3.0/">CC BY-SA 3.0</a> · Redimensionada</figcaption>
        </figure>
      </div>
      <dl className="vcr-facts">
        <div><dt><CalendarDays size={18} aria-hidden="true" /> Data da prova</dt><dd><time dateTime="2026-11-29">29 de novembro de 2026</time></dd></div>
        <div><dt><MapPin size={18} aria-hidden="true" /> Concentração</dt><dd>Varanda do Velho Chico · <time dateTime="05:30">5h30</time></dd></div>
        <div><dt><Clock3 size={18} aria-hidden="true" /> Largada</dt><dd><time dateTime="06:00">6h</time> · Propriá, Sergipe</dd></div>
      </dl>
      <section className="vcr-distances" aria-labelledby="vcr-distances-title">
        <h2 id="vcr-distances-title">Percursos da edição</h2>
        <ul>
          {distances.map(({ distance, label, detail }) => (
            <li key={distance}>
              <p className="vcr-distance">{distance}<span> km</span></p>
              <h3>{label}</h3>
              <p>{detail}</p>
            </li>
          ))}
        </ul>
      </section>
    </section>
  );
}

function CertificateDialog({ certificate, onClose }: { certificate: Certificate; onClose: () => void }) {
  const dialog = useRef<ElementRef<'dialog'>>(null);
  const [page, setPage] = useState(1);
  const { blob, pageRatios } = certificate;
  const caption = import.meta.env.DEV ? `${demo.participant} · Demonstração sem validade` : 'Velho Chico Run 2026 · Polo Propriá';

  useEffect(() => {
    dialog.current?.showModal();
  }, []);

  return (
    <dialog ref={dialog} className="vcr-dialog" aria-labelledby="vcr-dialog-title" aria-describedby="vcr-dialog-caption" onClose={onClose}>
      <header className="vcr-dialog-header">
        <div>
          <h2 id="vcr-dialog-title">Seu certificado</h2>
          <p id="vcr-dialog-caption">{caption}</p>
        </div>
        <button type="button" className="vcr-close" aria-label="Fechar certificado" onClick={() => dialog.current?.close()}>
          <X size={22} aria-hidden="true" />
        </button>
      </header>
      <div className="vcr-dialog-preview">
        <PdfPagePreview key={page} blob={blob} pageNumber={page} title="certificado da Velho Chico Run" aspectRatio={pageRatios[page - 1]} />
      </div>
      <footer className="vcr-dialog-footer">
        {pageRatios.length > 1 && (
          <nav className="vcr-pagination" aria-label="Páginas do certificado">
            <button type="button" disabled={page === 1} onClick={() => setPage(page - 1)} aria-label="Página anterior">‹</button>
            <span aria-live="polite">{page} de {pageRatios.length}</span>
            <button type="button" disabled={page === pageRatios.length} onClick={() => setPage(page + 1)} aria-label="Próxima página">›</button>
          </nav>
        )}
        <button type="button" className="vcr-primary" onClick={() => downloadPdfBlob(blob, import.meta.env.DEV ? 'velho-chico-run-2026-demonstracao.pdf' : 'certificado-velho-chico-run-2026.pdf')}>
          <ArrowDownToLine size={19} aria-hidden="true" /> Baixar PDF
        </button>
      </footer>
    </dialog>
  );
}

export default function VelhoChicoRunPage() {
  const [name, setName] = useState('');
  const [cpf, setCpf] = useState('');
  const [invalidField, setInvalidField] = useState<'name' | 'cpf' | null>(null);
  const [status, setStatus] = useState('');
  const [loading, setLoading] = useState(false);
  const [certificate, setCertificate] = useState<Certificate | null>(null);
  const [turnstileToken, setTurnstileToken] = useState('');
  const [resetChallenge, setResetChallenge] = useState(0);
  const nameInput = useRef<ElementRef<'input'>>(null);
  const cpfInput = useRef<ElementRef<'input'>>(null);
  const submitButton = useRef<ElementRef<'button'>>(null);

  function clearFeedback() {
    setInvalidField(null);
    setStatus('');
  }

  function fillDemo() {
    setName(demo.firstName);
    setCpf(demo.cpf);
    clearFeedback();
    submitButton.current?.focus();
  }

  async function findCertificate(event: FormEvent<ElementRef<'form'>>) {
    event.preventDefault();
    clearFeedback();
    if (!name.trim()) {
      setInvalidField('name');
      nameInput.current?.focus();
      return;
    }
    if (onlyDigits(cpf).length !== 11 || (!import.meta.env.DEV && !isValidCpf(cpf))) {
      setInvalidField('cpf');
      cpfInput.current?.focus();
      return;
    }
    if (import.meta.env.DEV && (normalizeName(name) !== normalizeName(demo.firstName) || cpf !== demo.cpf)) {
      setStatus('Não encontramos um certificado com esses dados. Confira o primeiro nome e o CPF.');
      return;
    }
    if (!import.meta.env.DEV && !turnstileToken) {
      setStatus('Aguarde a verificação de segurança para consultar.');
      return;
    }

    setLoading(true);
    try {
      if (import.meta.env.DEV) {
        const { createDemoCertificate } = await import('./velho-chico-demo-pdf');
        setCertificate({ blob: createDemoCertificate(demo.participant), pageRatios: ['210 / 148'] });
      } else {
        const blob = await fetchRaceCertificate(name.trim(), onlyDigits(cpf), turnstileToken);
        const { PDFDocument } = await import('pdf-lib');
        const pdf = await PDFDocument.load(await blob.arrayBuffer()).catch(() => null);
        if (!pdf?.getPageCount()) throw new Error('Não foi possível abrir o certificado. Tente novamente.');
        const pageRatios = pdf.getPages().map((page) => {
          const { width, height } = page.getSize();
          const rotated = page.getRotation().angle % 180 !== 0;
          return rotated ? `${height} / ${width}` : `${width} / ${height}`;
        });
        setCertificate({ blob, pageRatios });
      }
      setName('');
      setCpf('');
    } catch (error) {
      setStatus(error instanceof Error ? error.message : 'Não foi possível abrir o certificado. Tente novamente.');
    } finally {
      setLoading(false);
      setTurnstileToken('');
      setResetChallenge((count) => count + 1);
    }
  }

  function closeCertificate() {
    setCertificate(null);
    submitButton.current?.focus();
  }

  return (
    <div className="vcr-page">
      <header className="vcr-header">
        <div className="vcr-shell vcr-header-content">
          <div className="vcr-brand">
            <Link to="/" aria-label="Página inicial da Universo Cursos e Consultoria">
              <img src="/LogoUniverso.png" alt="Universo Cursos e Consultoria" width="154" height="43" />
            </Link>
            <span>Polo Propriá</span>
          </div>
          <a className="vcr-social" href={eventInstagram} target="_blank" rel="noopener noreferrer" aria-label="Instagram do evento (abre em nova aba)">
            <Instagram size={18} aria-hidden="true" /> <span>Instagram do evento</span> <ArrowUpRight size={15} aria-hidden="true" />
          </a>
        </div>
      </header>

      <main>
        <section className="vcr-hero" aria-labelledby="vcr-event-title">
          <img className="vcr-hero-photo" src={racePhoto} alt="" width="1400" height="935" fetchPriority="high" />
          <div className="vcr-shell vcr-main">
            <div className="vcr-event-heading">
              <p className="vcr-kicker">2ª edição <span aria-hidden="true">/</span> 2026</p>
              <h1 id="vcr-event-title"><img className="vcr-event-logo" src={eventLogo} alt="Velho Chico Run 2026" width="750" height="285" /></h1>
              <p className="vcr-tagline">O rio que une.<br /> A corrida que conecta.</p>
              <p className="vcr-location"><MapPin size={17} aria-hidden="true" /> Propriá, Sergipe</p>
              <a className="vcr-hero-link" href="#sobre-a-prova"><ArrowDown size={17} aria-hidden="true" /> Conheça a prova</a>
            </div>

            <section className="vcr-form-panel" aria-labelledby="vcr-title">
              <div className="vcr-form-icon"><FileCheck2 size={24} aria-hidden="true" /></div>
              <h2 id="vcr-title">Seu certificado</h2>
              <p className="vcr-intro">Informe o primeiro nome e o CPF usados na inscrição para consultar seu certificado de participação.</p>

              <form className="vcr-form" onSubmit={findCertificate} noValidate aria-busy={loading}>
                <div className="vcr-field">
                  <label htmlFor="vcr-name">Primeiro nome</label>
                  <input ref={nameInput} id="vcr-name" type="text" value={name} onChange={(event) => { setName(event.target.value); clearFeedback(); }}
                    autoComplete="off" autoCapitalize="words" spellCheck={false} placeholder="Ex.: Ana" maxLength={80} required
                    disabled={loading} aria-invalid={invalidField === 'name'} aria-describedby={invalidField === 'name' ? 'vcr-name-error' : undefined} />
                  {invalidField === 'name' && <p id="vcr-name-error" className="vcr-field-error" role="alert">Digite o primeiro nome.</p>}
                </div>
                <div className="vcr-field">
                  <label htmlFor="vcr-cpf">CPF</label>
                  <input ref={cpfInput} id="vcr-cpf" type="text" value={cpf} onChange={(event) => { setCpf(formatCpf(event.target.value)); clearFeedback(); }}
                    inputMode="numeric" autoComplete="off" spellCheck={false} placeholder="000.000.000-00" required
                    disabled={loading} aria-invalid={invalidField === 'cpf'} aria-describedby={invalidField === 'cpf' ? 'vcr-cpf-error' : undefined} />
                  {invalidField === 'cpf' && <p id="vcr-cpf-error" className="vcr-field-error" role="alert">{onlyDigits(cpf).length === 11 ? 'Confira os números do CPF.' : 'Digite os 11 números do CPF.'}</p>}
                </div>
                {status && <p className="vcr-query-error" role="alert">{status}</p>}
                <button ref={submitButton} type="submit" className="vcr-primary vcr-submit" disabled={loading}>
                  {loading ? 'Abrindo certificado…' : 'Consultar certificado'} <ArrowRight size={20} aria-hidden="true" />
                </button>
                {!import.meta.env.DEV && <TurnstileWidget action="velhochicorun26" resetSignal={resetChallenge} onTokenChange={setTurnstileToken} />}
              </form>

              {import.meta.env.DEV && <aside className="vcr-demo" aria-label="Dados de demonstração">
                <span>Demonstração local</span>
                <button type="button" onClick={fillDemo} disabled={loading}>Preencher teste <ArrowUpRight size={14} aria-hidden="true" /></button>
              </aside>}
            </section>
          </div>
          <div className="vcr-shell vcr-hero-credit">Foto da primeira edição</div>
        </section>
        <EventDetails />
      </main>

      <footer className="vcr-shell vcr-footer">
        <span>Universo Cursos e Consultoria</span>
        <nav aria-label="Informações da Universo">
          <Link to="/privacidade">Privacidade</Link>
          <Link to="/contato">Atendimento <ArrowUpRight size={14} aria-hidden="true" /></Link>
        </nav>
      </footer>

      {certificate && <CertificateDialog certificate={certificate} onClose={closeCertificate} />}
    </div>
  );
}

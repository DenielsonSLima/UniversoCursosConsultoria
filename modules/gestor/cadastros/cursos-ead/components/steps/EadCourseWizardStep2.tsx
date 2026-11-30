import { useEadCourseWizardContext } from "../EadCourseWizardContext";
import { parseBRLPrice } from "../eadCourseWizard.helpers";
import { EadCourseFinanceStep } from "./EadCourseFinanceStep";

const EadCourseWizardStep2 = () => {
  const { valorText, setValorText, cardSettings, setCardSettings } = useEadCourseWizardContext();

  const formatCoursePrice = () => {
    const parsed = parseBRLPrice(valorText);
    setValorText(
      parsed !== null && !Number.isNaN(parsed)
        ? parsed.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })
        : "",
    );
  };

  return <EadCourseFinanceStep valorText={valorText} setValorText={setValorText} onBlur={formatCoursePrice}
    courseCard={{ value: cardSettings, onChange: setCardSettings }} />;
};

export default EadCourseWizardStep2;

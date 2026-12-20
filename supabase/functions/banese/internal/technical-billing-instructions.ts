import { DEPENDENCY_BILLING_INSTRUCTION } from "./dependency-billing.ts";

export const DEFAULT_TECHNICAL_BILLING_INSTRUCTION =
  DEPENDENCY_BILLING_INSTRUCTION;

export type BaneseAcademicBillingContext = {
  modality: string;
  classCode: string;
  className: string;
  instruction: string;
};

type TechnicalBillingInstructionInput = {
  environment: "sandbox" | "production";
  documentKind: "boleto" | "carne";
  description?: unknown;
  lastPaymentDate?: string;
  academicContext?: BaneseAcademicBillingContext | null;
};

const singleLine = (value: unknown, maxLength?: number) => {
  const normalized = String(value ?? "")
    .replace(/\s+/g, " ")
    .trim();
  return typeof maxLength === "number"
    ? normalized.slice(0, maxLength)
    : normalized;
};

const carneLimit = (documentKind: "boleto" | "carne", maxLength: number) =>
  documentKind === "carne" ? maxLength : undefined;

export const buildBaneseTechnicalBillingInstructions = (
  input: TechnicalBillingInstructionInput,
) => {
  const instructions: string[] = [];
  if (input.environment === "sandbox") {
    instructions.push(
      `${
        input.documentKind === "carne" ? "CARNÊ" : "BOLETO"
      } DE HOMOLOGAÇÃO - NÃO REALIZAR PAGAMENTO.`,
    );
  }

  const description = singleLine(
    input.description,
    carneLimit(input.documentKind, 120),
  );
  if (description) instructions.push(description);

  const context = input.academicContext;
  if (
    singleLine(
      context?.modality,
      carneLimit(input.documentKind, 30),
    ).toUpperCase() !== "TECNICO"
  ) {
    return instructions;
  }

  const classIdentification = [
    singleLine(context?.classCode, carneLimit(input.documentKind, 40)),
    singleLine(context?.className, carneLimit(input.documentKind, 90)),
  ].filter(Boolean).join(" — ");
  if (classIdentification) {
    instructions.push(`TURMA: ${classIdentification}`);
  }

  // A pre-existing title can still have a shorter bank window than its class template.
  const limit = input.lastPaymentDate;
  const original = context?.instruction || DEFAULT_TECHNICAL_BILLING_INSTRUCTION;
  const hasDate = limit && /^\d{4}-\d{2}-\d{2}$/.test(limit);
  const exact = hasDate ? `RECEBER ATÉ ${limit.split("-").reverse().join("/")}` : "";
  const instruction = singleLine(
    exact ? original.replace(/N[ÃA]O RECEBER[^.\n]+?DIAS DO VENCIMENTO/i, exact) : original,
    carneLimit(input.documentKind, 180),
  );
  if (instruction) instructions.push(instruction);
  return instructions;
};

/** A disciplina refeita não expõe a turma de reoferta nem o motivo acadêmico. */
export const buildBaneseDependencyBillingInstructions = (
  input: Pick<
    TechnicalBillingInstructionInput,
    "environment" | "documentKind" | "description"
  >,
) => {
  const instructions: string[] = [];
  if (input.environment === "sandbox") {
    instructions.push(
      `${
        input.documentKind === "carne" ? "CARNÊ" : "BOLETO"
      } DE HOMOLOGAÇÃO - NÃO REALIZAR PAGAMENTO.`,
    );
  }

  const description = singleLine(
    input.description,
    carneLimit(input.documentKind, 120),
  );
  if (description) instructions.push(description);
  instructions.push(DEPENDENCY_BILLING_INSTRUCTION);
  return instructions;
};

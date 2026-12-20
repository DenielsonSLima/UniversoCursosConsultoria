export interface NfseFiscalCatalogOption {
  code: string;
  description: string;
}

/** Public national domain tables; they contain no tenant or financial data. */
export interface NfseFiscalCatalogs {
  nationalServices: readonly NfseFiscalCatalogOption[];
  nbs: readonly NfseFiscalCatalogOption[];
  operationIndicators: readonly NfseFiscalCatalogOption[];
  /** Read-only descriptions for saved codes outside the current NFS-e table. */
  retiredOperationIndicators?: readonly NfseFiscalCatalogOption[];
}

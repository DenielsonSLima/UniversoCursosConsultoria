import { mapNfseTransportError } from '../nfse.errors';
import { createNfseConfigurationService } from './configuration.service-core';

export class ConfigurationConflict extends Error {
  constructor(readonly pendingSignature: boolean) {
    super(pendingSignature
      ? 'Uma nota assinada aguarda envio. Consulte a operação antes de alterar os parâmetros.'
      : 'Outro gestor alterou estes parâmetros. Confira a versão atual antes de salvar.');
  }
}

// Enable only alongside the reviewed configuration migrations. This is not fiscal readiness.
export const NFSE_CONFIGURATION_ENABLED: boolean = true;
export const nfseConfigurationService=createNfseConfigurationService(async (name,args,signal) => {
  const { supabase }=await import('../../../../../lib/supabase');
  const request=supabase.rpc(name,args).retry(false);
  if (signal) request.abortSignal(signal);
  const { data,error }=await request;
  if (name === 'save_nfse_configuration_secure' && (error?.code === '40001' || error?.code === 'PFS05')) {
    throw new ConfigurationConflict(error.code === 'PFS05');
  }
  if (error) throw mapNfseTransportError(error);
  return data;
},NFSE_CONFIGURATION_ENABLED);

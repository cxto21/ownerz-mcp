import {
  VAULT_ALGORITHMS, decryptVaultSecret, encryptVaultSecret, generateVaultRecipient,
  negotiateVaultAlg, rewrapVaultEnvelope,
} from "../secret-vault-crypto";
import { channelCryptoBadge, decryptChannelJson, encryptChannelJson, parseChannelEnvelope } from "../channel-pqc-crypto";

declare global {
  interface Window { OwnerzSecretVault?: unknown; OwnerzChannelPqc?: unknown }
}
window.OwnerzSecretVault = {
  VAULT_ALGORITHMS, decryptVaultSecret, encryptVaultSecret, generateVaultRecipient,
  negotiateVaultAlg, rewrapVaultEnvelope,
};

window.OwnerzChannelPqc = { channelCryptoBadge, decryptChannelJson, encryptChannelJson, parseChannelEnvelope };

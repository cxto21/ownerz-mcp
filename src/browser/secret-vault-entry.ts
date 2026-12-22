import {
  VAULT_ALGORITHMS, decryptVaultSecret, encryptVaultSecret, generateVaultRecipient,
  negotiateVaultAlg, rewrapVaultEnvelope,
} from "../secret-vault-crypto";

declare global {
  interface Window { OwnerzSecretVault?: unknown }
}
window.OwnerzSecretVault = {
  VAULT_ALGORITHMS, decryptVaultSecret, encryptVaultSecret, generateVaultRecipient,
  negotiateVaultAlg, rewrapVaultEnvelope,
};

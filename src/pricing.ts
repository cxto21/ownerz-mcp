export const CREDITS_PER_USDC = 100;
export const USD_PER_CREDIT = 0.01;
export const TOPUP_PACKS = [
  { id: "starter", credits: 500, usdc: 5, usdReference: 5 },
  { id: "builder", credits: 1000, usdc: 10, usdReference: 10 },
  { id: "studio", credits: 5000, usdc: 50, usdReference: 50 },
] as const;
export const creditsToUsd = (credits:number) => Number((credits*USD_PER_CREDIT).toFixed(2));
export const formatUsd = (credits:number) => `$${creditsToUsd(credits).toFixed(2)}`;
export function pricingEquivalence() { return { creditsPerUsdc:100, usdPerCredit:0.01, reference:"100 credits = 1 USDC = USD 1 reference; 1 credit = USD 0.01", welcomeCredits:100, welcomeUsdReference:1, trialCredits:25, trialUsdReference:0.25, initialGrantCredits:125, initialGrantUsdReference:1.25, topupPacks:TOPUP_PACKS, customTopup:{minCredits:100,creditsPerUsdc:100} }; }
export function paymentDestination(env:{TREASURY_ADDRESS?:string;STARKNET_CHAIN_ID?:string}) { const configured=Boolean(env.TREASURY_ADDRESS); const network=env.STARKNET_CHAIN_ID??"SN_SEPOLIA"; const testnetOnly=network==="SN_SEPOLIA"; return { configured, status:configured?"configured":"treasury_pending", network, networkLabel:testnetOnly?"Starknet Sepolia testnet":"Starknet", testnetOnly, mainnetEnabled:false, asset:"USDC", treasuryAddress:configured?env.TREASURY_ADDRESS:null, paymentsEnabled:configured&&testnetOnly, message:configured?"Sepolia testnet top-up payments go to the configured Starknet treasury address shown in each payment intent. Mainnet payments are disabled pending explicit approval and legal review.":"Payments are disabled: no treasury wallet is configured, so no wallet receives funds. Mainnet payments are disabled pending explicit approval and legal review." }; }

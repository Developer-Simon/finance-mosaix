// Kennung des Vertrags aus einer Einlagebestätigung, verhindert doppeltes Anlegen.
export const DEPOSIT_CONTRACT_REF_SQL = `
ALTER TABLE deposits ADD COLUMN contract_ref TEXT;
CREATE UNIQUE INDEX deposits_contract_ref ON deposits(contract_ref) WHERE contract_ref IS NOT NULL;
`;

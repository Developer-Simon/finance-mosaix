export const SPLIT_TOTAL_SQL = `
ALTER TABLE transactions ADD COLUMN total_cents INTEGER;
`;

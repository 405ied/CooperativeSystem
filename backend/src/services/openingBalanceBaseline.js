// Imported opening balances are September 2026 snapshots even when staff
// uploaded them during the October 21–November 20 cooperative period.
// Therefore July–September stay historical, and October 2026 is chargeable.
const isBeforeOrInOpeningBalanceMonth = async (connection, memberId, year, month) => {
    const [rows] = await connection.query(`
        SELECT 1
        FROM member_opening_balances
        WHERE member_id = ?
          AND status IN ('draft', 'posted')
          AND (
              ? < 2026
              OR (? = 2026 AND ? <= 9)
          )
        LIMIT 1
    `, [memberId, Number(year), Number(year), Number(month)]);
    return rows.length > 0;
};

module.exports = { isBeforeOrInOpeningBalanceMonth };

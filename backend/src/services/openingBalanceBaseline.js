const isBeforeOrInOpeningBalanceMonth = async (connection, memberId, year, month) => {
    const [rows] = await connection.query(`
        SELECT 1
        FROM member_opening_balances
        WHERE member_id = ?
          AND status IN ('draft', 'posted')
          AND effective_date <= LAST_DAY(STR_TO_DATE(CONCAT(?, '-', LPAD(?, 2, '0'), '-01'), '%Y-%m-%d'))
          AND (
              ? < YEAR(CASE WHEN DAY(effective_date) = 1 THEN DATE_SUB(effective_date, INTERVAL 1 DAY) ELSE effective_date END)
              OR (? = YEAR(CASE WHEN DAY(effective_date) = 1 THEN DATE_SUB(effective_date, INTERVAL 1 DAY) ELSE effective_date END)
                  AND ? <= MONTH(CASE WHEN DAY(effective_date) = 1 THEN DATE_SUB(effective_date, INTERVAL 1 DAY) ELSE effective_date END))
          )
        LIMIT 1
    `, [memberId, Number(year), Number(month), Number(year), Number(year), Number(month)]);
    return rows.length > 0;
};

module.exports = { isBeforeOrInOpeningBalanceMonth };

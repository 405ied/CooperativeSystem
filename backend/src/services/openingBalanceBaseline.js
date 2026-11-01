const isBeforeOrInOpeningBalanceMonth = async (connection, memberId, year, month) => {
    const [rows] = await connection.query(`
        SELECT 1
        FROM member_opening_balances
        WHERE member_id = ?
          AND status IN ('draft', 'posted')
          AND effective_date <= LAST_DAY(STR_TO_DATE(CONCAT(?, '-', LPAD(?, 2, '0'), '-01'), '%Y-%m-%d'))
          AND (
              ? < YEAR(effective_date)
              OR (? = YEAR(effective_date) AND ? <= MONTH(effective_date))
          )
        LIMIT 1
    `, [memberId, Number(year), Number(month), Number(year), Number(year), Number(month)]);
    return rows.length > 0;
};

module.exports = { isBeforeOrInOpeningBalanceMonth };

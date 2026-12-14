async function lockDepositPeriod(connection,paymentDate) {
    const [rows]=await connection.query(`SELECT period_id,status,DATE_FORMAT(end_date,'%Y-%m-%d') AS end_date,
        DATE_FORMAT(${periodDeadlineSql('end_date')},'%Y-%m-%d %H:%i:%s') AS allocation_deadline
        FROM cooperative_periods WHERE ? BETWEEN start_date AND end_date FOR UPDATE`,[paymentDate]);
    if(rows.length!==1||rows[0].status!=='open'){
        const error=new Error(rows.length>1?'Multiple cooperative periods cover this payment date. Resolve the overlap before posting.':'The deposit payment period must be open before confirmation or posting.');error.code='ALLOCATION_PERIOD_CLOSED';error.status=409;throw error;
    }
    return rows[0];
}
async function pendingPeriodDeposits(connection,startDate,endDate,locking=false) {
    const [rows]=await connection.query(`SELECT pending_deposit_id,amount FROM pending_member_deposits
        WHERE payment_date BETWEEN ? AND ? AND status IN ('awaiting_member','ready_to_post','processing')
        ${locking?'FOR UPDATE':''}`,[startDate,endDate]);
    return {count:rows.length,amount:Number(rows.reduce((sum,row)=>sum+Number(row.amount),0).toFixed(2))};
}
// Period end is a Nigeria calendar date. Midnight Nigeria is 23:00 UTC on the preceding day.
// Shift the UTC value into the database session timezone without named timezone tables.
const periodDeadlineSql = endDate => `DATE_ADD(DATE_SUB(TIMESTAMP(${endDate}),INTERVAL 1 HOUR),INTERVAL TIMESTAMPDIFF(SECOND,UTC_TIMESTAMP(),NOW()) SECOND)`;
function periodAllocationDates(endDate) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(endDate)) throw new Error("A valid period end date is required.");
    const deadline = new Date(endDate+"T00:00:00+01:00");
    if (!Number.isFinite(deadline.getTime())) throw new Error("Invalid period end date.");
    return {periodDeadlineUtc:deadline.toISOString(),automaticCutoffUtc:new Date(deadline.getTime()-86400000).toISOString()};
}
module.exports={lockDepositPeriod,pendingPeriodDeposits,periodDeadlineSql,periodAllocationDates};

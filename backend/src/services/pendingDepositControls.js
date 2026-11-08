async function lockDepositPeriod(connection,paymentDate) {
    const [rows]=await connection.query('SELECT period_id,status FROM cooperative_periods WHERE ? BETWEEN start_date AND end_date LIMIT 1 FOR UPDATE',[paymentDate]);
    if(!rows.length||rows[0].status!=='open'){
        const error=new Error('The deposit payment period must be open before confirmation or posting.');error.code='ALLOCATION_PERIOD_CLOSED';error.status=409;throw error;
    }
    return rows[0];
}
async function pendingPeriodDeposits(connection,startDate,endDate,locking=false) {
    const [rows]=await connection.query(`SELECT pending_deposit_id,amount FROM pending_member_deposits
        WHERE payment_date BETWEEN ? AND ? AND status IN ('awaiting_member','ready_to_post','processing')
        ${locking?'FOR UPDATE':''}`,[startDate,endDate]);
    return {count:rows.length,amount:Number(rows.reduce((sum,row)=>sum+Number(row.amount),0).toFixed(2))};
}
module.exports={lockDepositPeriod,pendingPeriodDeposits};

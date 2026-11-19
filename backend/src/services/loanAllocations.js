const {kobo,naira,FinancialValidationError}=require('./shareCapital');
const ALLOCATION_FIELDS=['loanPayment','compassionLoanPayment','businessPayment','externalBusinessPayment','targetSavings','ordinarySavings'];
function loanMode(instructions={}) {
    if(instructions.loanAllocationMode && !['combined','separate'].includes(instructions.loanAllocationMode))throw new FinancialValidationError('Choose a valid loan allocation mode.','INVALID_ALLOCATION_MODE');
    if(instructions.loanAllocationMode==='combined'){if(kobo(instructions.compassionLoanPayment||0)>0n)throw new FinancialValidationError('A separate compassion amount requires separate loan allocation.','INVALID_ALLOCATION_MODE');return 'combined';}
    return instructions.loanAllocationMode==='separate'||Object.prototype.hasOwnProperty.call(instructions,'compassionLoanPayment')?'separate':'combined';
}
function allocationValues(body={}) {
    return Object.fromEntries(ALLOCATION_FIELDS.map(key=>[key,Number(naira(kobo(body[key]===''||body[key]==null?'0':body[key])))]));
}
function loanBudgets(instructions={}) {
    if(loanMode(instructions)==='combined')return [{keys:['normalLoan','compassionLoan'],products:['QH-001','CL-001'],requested:Number(instructions.loanPayment||0)}];
    return [
        {keys:['normalLoan'],products:['QH-001'],requested:Number(instructions.loanPayment||0)},
        {keys:['compassionLoan'],products:['CL-001'],requested:Number(instructions.compassionLoanPayment||0)}
    ];
}
function loanAllocationIssues(instructions,allocations) {
    return loanBudgets(instructions).flatMap(budget=>{
        const applied=budget.keys.reduce((sum,key)=>sum+Number(allocations[key]||0),0);
        const label=budget.keys.length===2?'Combined loan repayment':budget.keys[0]==='compassionLoan'?'Compassion loan repayment':'Normal loan repayment';
        return kobo(applied.toFixed(2))<kobo(budget.requested)?[`${label} requested ${budget.requested.toFixed(2)} but only ${applied.toFixed(2)} could be applied.`]:[];
    });
}
function pendingDepositInstructions(deposit,compulsory={}) {
    const mode=deposit.loan_allocation_mode||'combined';
    return {loanAllocationMode:mode,
        loanPayment:Number(deposit.loan_payment||0)+Number(compulsory.normalLoan||0)+(mode==='combined'?Number(compulsory.compassionLoan||0):0),
        compassionLoanPayment:Number(deposit.compassion_loan_payment||0)+(mode==='separate'?Number(compulsory.compassionLoan||0):0),
        businessPayment:Number(deposit.business_payment||0)+Number(compulsory.internalBusiness||0),
        externalBusinessPayment:Number(deposit.external_business_payment||0)+Number(compulsory.externalBusiness||0),
        targetSavings:Number(deposit.target_savings||0),ordinarySavings:Number(deposit.ordinary_savings||0)};
}
module.exports={ALLOCATION_FIELDS,loanMode,allocationValues,loanBudgets,loanAllocationIssues,pendingDepositInstructions};

// Reset optional fields only when present, so receipts remain reversible during rollout.
// No cached metadata: a completed or partial migration is recognized immediately.
async function pendingLoanResetSql(connection) {
    const [,fields]=await connection.query('SELECT * FROM pending_member_deposits LIMIT 0');
    const names=new Set(fields.map(field=>field.name));
    return [names.has('external_business_payment')?'external_business_payment = 0.00':null,names.has('compassion_loan_payment')?'compassion_loan_payment = 0.00':null,
        names.has('loan_allocation_mode')?"loan_allocation_mode = 'combined'":null]
        .filter(Boolean).map(fragment=>fragment+', ').join('');
}
module.exports.pendingLoanResetSql=pendingLoanResetSql;

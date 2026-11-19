export const allocationFields=['loanPayment','compassionLoanPayment','businessPayment','externalBusinessPayment','targetSavings','ordinarySavings'];
export const emptyAllocation=Object.fromEntries(allocationFields.map(key=>[key,'']));
export function formValues(instruction={},preserveLegacy=false) {
    const legacy=instruction.loanAllocationMode==='combined' && Number(instruction.loanPayment||0)>0;
    return Object.fromEntries(allocationFields.map(key=>[key,legacy&&!preserveLegacy&&['loanPayment','compassionLoanPayment'].includes(key)?'':Number(instruction[key]||0)?String(instruction[key]):'']));
}
export function fitInstructionToRemainder(instruction,remainder) {
    const fitted=Object.fromEntries(Object.entries(formValues(instruction)).map(([key,value])=>[key,Number(value||0)]));
    let excess=Math.max(0,Object.values(fitted).reduce((sum,value)=>sum+value,0)-Number(remainder||0));
    for(const field of ['ordinarySavings','targetSavings','externalBusinessPayment','businessPayment','compassionLoanPayment','loanPayment']) {
        const reduction=Math.min(fitted[field],excess);fitted[field]=Number((fitted[field]-reduction).toFixed(2));excess=Number((excess-reduction).toFixed(2));
    }
    return Object.fromEntries(Object.entries(fitted).map(([key,value])=>[key,value?String(value):'']));
}

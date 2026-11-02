function dateOnly(value) {
    if (!value) return null;
    const text = value instanceof Date ? value.toISOString().slice(0, 10) : String(value).slice(0, 10);
    return /^\d{4}-\d{2}-\d{2}$/.test(text) ? text : null;
}

function addMonths(dateText, months) {
    const [year, month, day] = dateText.split("-").map(Number);
    const first = new Date(Date.UTC(year, month - 1 + months, 1));
    const lastDay = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
    return new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth(), Math.min(day, lastDay))).toISOString().slice(0, 10);
}

function addYears(dateText, years) {
    return addMonths(dateText, years * 12);
}

function lagosToday() {
    const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Lagos", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date());
    const values = Object.fromEntries(parts.map(part => [part.type, part.value]));
    return `${values.year}-${values.month}-${values.day}`;
}

function evaluateRetirementEligibility({ dateOfBirth, firstAppointmentDate, isSpecialMember = false, today = lagosToday() }) {
    const dob = dateOnly(dateOfBirth);
    const appointment = dateOnly(firstAppointmentDate);
    const ageLimitDate = dob ? addYears(dob, 60) : null;
    const serviceLimitDate = appointment ? addYears(appointment, 35) : null;
    const candidates = [ageLimitDate, serviceLimitDate].filter(Boolean).sort();
    const retirementDate = candidates[0] || null;
    const datesComplete = Boolean(dob && appointment);
    const loanOpenDate = retirementDate ? addMonths(today, 18) : null;
    const businessOpenDate = retirementDate ? addMonths(today, 10) : null;
    const requestOpenDate = retirementDate ? addMonths(retirementDate, -3) : null;
    const active = !isSpecialMember;
    const canApplyForLoans = !active || (datesComplete && retirementDate >= loanOpenDate);
    const canApplyForInternalBusiness = !active || (datesComplete && retirementDate >= businessOpenDate);
    const canRequestRetirement = active && datesComplete && today >= requestOpenDate && today <= retirementDate;
    let message = "";
    if (active && !datesComplete) message = "Date of birth and first appointment date must be recorded before retirement eligibility can be confirmed.";
    else if (active && retirementDate < loanOpenDate) message = "New loans are unavailable within 18 months of the member's mandatory retirement date.";
    return {
        dateOfBirth: dob,
        firstAppointmentDate: appointment,
        ageLimitDate,
        serviceLimitDate,
        retirementDate,
        loanAccessOpensUntil: loanOpenDate,
        internalBusinessAccessOpensUntil: businessOpenDate,
        retirementRequestOpensOn: requestOpenDate,
        canApplyForLoans,
        canApplyForInternalBusiness,
        canRequestRetirement,
        datesComplete,
        isSpecialMember: Boolean(isSpecialMember),
        message
    };
}

module.exports = { evaluateRetirementEligibility };

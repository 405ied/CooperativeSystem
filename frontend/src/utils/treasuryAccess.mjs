
export function getStaffUser() {
    try {
        return JSON.parse(
            localStorage.getItem("user") || "null"
        );
    } catch {
        return null;
    }
}

export function getStaffRoles(user) {
    if (Array.isArray(user?.roles)) {
        return user.roles;
    }

    return typeof user?.role === "string"
        ? [user.role]
        : [];
}

function hasRole(user, allowedRoles) {
    return getStaffRoles(user).some(
        role => allowedRoles.includes(role)
    );
}

export function canViewTreasury(user) {
    return hasRole(user, [
        "Super Administrator",
        "Treasurer",
        "Financial Secretary",
        "President"
    ]);
}

export function canRecordTreasury(user) {
    return hasRole(user, ["Treasurer"]);
}

export function canReviewTreasury(user) {
    return hasRole(user, [
        "Financial Secretary",
        "President"
    ]);
}

export function canSubmitReconciliation(user) {
    return hasRole(user, ["Treasurer"]);
}

export function canVerifyReconciliation(user) {
    return hasRole(user, ["Financial Secretary"]);
}

// Treasury reversal permissions

export function canViewTreasuryReversals(user) {
    return hasRole(user, [
        "Super Administrator",
        "Treasurer",
        "Financial Secretary",
        "President"
    ]);
}

export function canRequestTreasuryReversal(user) {
    return hasRole(user, ["Treasurer"]);
}

export function canDecideTreasuryReversal(user) {
    return hasRole(user, ["Financial Secretary"]);
}


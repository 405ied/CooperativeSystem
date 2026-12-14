export function formatAllocationMoney(value) {
    if (value === null || value === undefined) return "Unavailable";

    const match = /^(-?)(\d+)(?:\.(\d{1,2}))?$/.exec(String(value));

    if (!match) return "Unavailable";

    const [, sign, whole, fraction = ""] = match;
    const formatted = BigInt(whole).toLocaleString("en-NG");

    return `${sign}\u20A6${formatted}.${fraction.padEnd(2, "0")}`;
}